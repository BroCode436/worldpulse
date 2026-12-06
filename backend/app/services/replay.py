"""Time Machine historical replay service combining provider archives and captured snapshots."""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
from typing import Any

from app.models.event import LayerId, NormalizedEvent
from app.services.ingestion import IngestionCoordinator


class HistoricalReplayService:
    """Queries historical telemetry for a requested UTC timestamp and window."""

    def __init__(self, coordinator: IngestionCoordinator) -> None:
        self.coordinator = coordinator

    async def query_at_time(
        self,
        target_utc: datetime,
        window_hours: int = 12,
        layers: list[LayerId] | None = None,
    ) -> dict[str, Any]:
        if target_utc.tzinfo is None:
            target_utc = target_utc.replace(tzinfo=timezone.utc)

        active_layers = layers or [LayerId.EARTHQUAKES, LayerId.GLOBAL_NEWS, LayerId.WILDFIRES, LayerId.AVIATION]
        start_ts = target_utc - timedelta(hours=window_hours)
        end_ts = target_utc

        results: list[NormalizedEvent] = []
        provider_notes: dict[str, str] = {}
        tasks = []

        # 1. USGS FDSN historical catalog (true global historical earthquake archive)
        if LayerId.EARTHQUAKES in active_layers:
            async def _fetch_usgs() -> None:
                try:
                    eqs = await self.coordinator.earthquakes.fetch_historical(start_ts, end_ts, min_magnitude=2.5)
                    results.extend(eqs)
                    provider_notes[LayerId.EARTHQUAKES.value] = "USGS FDSN Historical Catalog (M2.5+)"
                except Exception as exc:
                    provider_notes[LayerId.EARTHQUAKES.value] = f"USGS archive error: {exc}"
            tasks.append(_fetch_usgs())

        # 2. GDELT 15-minute historical export archive
        if LayerId.GLOBAL_NEWS in active_layers:
            async def _fetch_gdelt() -> None:
                try:
                    g_events = await self.coordinator.gdelt.fetch_historical_slot(target_utc)
                    results.extend(g_events)
                    provider_notes[LayerId.GLOBAL_NEWS.value] = "GDELT 2.0 15-min Historical Archive (Media Reports)"
                except Exception as exc:
                    provider_notes[LayerId.GLOBAL_NEWS.value] = f"GDELT archive unavailable for slot: {exc}"
            tasks.append(_fetch_gdelt())

        if tasks:
            await asyncio.gather(*tasks)

        # 3. Local captured snapshots for layers without free public historical APIs (OpenSky, FIRMS, Weather, Maritime)
        snapshot_layers = [l for l in active_layers if l not in (LayerId.EARTHQUAKES, LayerId.GLOBAL_NEWS)]
        if snapshot_layers:
            cached_hist = self.coordinator.store.query_cached_history(start_ts, end_ts, layers=snapshot_layers, limit=700)
            results.extend(cached_hist)
            for sl in snapshot_layers:
                count_for_layer = sum(1 for e in cached_hist if e.layer == sl)
                if count_for_layer > 0:
                    provider_notes[sl.value] = f"Captured local snapshot ({count_for_layer} records)"
                else:
                    provider_notes[sl.value] = "No historical archive from provider; no local snapshot recorded for this window."

        results.sort(key=lambda e: e.timestamp, reverse=True)
        return {
            "target_timestamp": target_utc.isoformat(),
            "window_start": start_ts.isoformat(),
            "window_end": end_ts.isoformat(),
            "event_count": len(results),
            "provider_coverage": provider_notes,
            "events": results[:1200],
        }
