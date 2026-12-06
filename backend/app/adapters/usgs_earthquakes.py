"""USGS Earthquake API adapter (live 24h feed + historical FDSN queries)."""

from __future__ import annotations

import time
from datetime import datetime, timezone
from typing import Optional

from app.adapters.base import BaseProviderAdapter
from app.models.event import LayerCategory, LayerId, LayerStatus, NormalizedEvent


class USGSEarthquakeAdapter(BaseProviderAdapter):
    layer_id = LayerId.EARTHQUAKES
    layer_name = "Earthquakes"
    category = LayerCategory.SEISMIC
    provider_name = "USGS Earthquake Hazards Program"
    provider_url = "https://earthquake.usgs.gov/"
    coverage_note = "Global seismic detections (M1.0+ in past 24h; M2.5+ historical)."
    license_note = "Public Domain (U.S. Geological Survey)"
    update_interval_sec = 120
    has_historical = True

    FEED_URL = "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_day.geojson"
    FDSN_URL = "https://earthquake.usgs.gov/fdsnws/event/1/query"

    def _parse_geojson(self, payload: dict, freshness: str = "live") -> tuple[list[NormalizedEvent], Optional[datetime]]:
        features = payload.get("features") or []
        events: list[NormalizedEvent] = []
        newest_ts: Optional[datetime] = None

        for feat in features:
            geom = feat.get("geometry") or {}
            coords = geom.get("coordinates") or []
            props = feat.get("properties") or {}
            if len(coords) < 2:
                continue

            lon, lat = float(coords[0]), float(coords[1])
            depth_km = float(coords[2]) if len(coords) > 2 and coords[2] is not None else None
            if not (-90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0):
                continue

            mag = props.get("mag")
            mag_val = float(mag) if mag is not None else None
            ts_ms = props.get("time")
            ts = (
                datetime.fromtimestamp(ts_ms / 1000.0, tz=timezone.utc)
                if ts_ms is not None
                else datetime.now(timezone.utc)
            )
            if newest_ts is None or ts > newest_ts:
                newest_ts = ts

            # Map magnitude roughly [0, 8] -> severity [0.1, 1.0]
            sev = min(1.0, max(0.1, ((mag_val or 1.0) / 7.5)))
            place = props.get("place") or "Unknown location"
            title = props.get("title") or (f"M{mag_val:.1f} — {place}" if mag_val is not None else place)

            events.append(
                NormalizedEvent(
                    id=f"usgs_{feat.get('id', f'{lat}_{lon}_{ts_ms}')}",
                    layer=self.layer_id,
                    category=self.category,
                    title=title,
                    subtitle=f"Depth {depth_km:.1f} km" if depth_km is not None else None,
                    lat=lat,
                    lon=lon,
                    altitude_km=-(depth_km or 0.0),
                    timestamp=ts,
                    severity=sev,
                    magnitude=mag_val,
                    provider=self.provider_name,
                    freshness=freshness,  # type: ignore[arg-type]
                    verified=True,
                    verification_note=f"USGS status: {props.get('status', 'reviewed')}",
                    source_url=props.get("url") or self.provider_url,
                    region=place,
                    metrics={
                        "magnitude": mag_val,
                        "mag_type": props.get("magType"),
                        "depth_km": depth_km,
                        "tsunami_alert": bool(props.get("tsunami")),
                        "felt_reports": props.get("felt"),
                        "alert_level": props.get("alert"),
                        "significance": props.get("sig"),
                    },
                )
            )

        return events, newest_ts

    async def fetch(self) -> tuple[list[NormalizedEvent], LayerStatus]:
        t0 = time.monotonic()
        resp = await self._request_with_retry("GET", self.FEED_URL, timeout=15.0)
        latency = int((time.monotonic() - t0) * 1000)
        payload = resp.json()
        events, newest_ts = self._parse_geojson(payload, freshness="live")
        status = self.build_status(
            status="live",
            record_count=len(events),
            data_timestamp=newest_ts or datetime.now(timezone.utc),
            latency_ms=latency,
        )
        return events, status

    async def fetch_historical(self, start_time: datetime, end_time: datetime, min_magnitude: float = 2.5) -> list[NormalizedEvent]:
        """Query USGS FDSN historical catalog for Time Machine replay."""
        params = {
            "format": "geojson",
            "starttime": start_time.strftime("%Y-%m-%dT%H:%M:%S"),
            "endtime": end_time.strftime("%Y-%m-%dT%H:%M:%S"),
            "minmagnitude": str(min_magnitude),
            "limit": "400",
            "orderby": "time",
        }
        resp = await self._request_with_retry("GET", self.FDSN_URL, params=params, timeout=20.0)
        events, _ = self._parse_geojson(resp.json(), freshness="historical")
        return events
