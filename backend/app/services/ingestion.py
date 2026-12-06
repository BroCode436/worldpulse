"""Background data ingestion coordinator with staggered scheduling and WebSocket push."""

from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timezone
from typing import Awaitable, Callable, Optional

import httpx

from app.adapters.base import BaseProviderAdapter
from app.adapters.digitraffic_maritime import DigitrafficMaritimeAdapter, NOAANDBCBuoyAdapter
from app.adapters.gdelt_events import GDELTEventsAdapter
from app.adapters.geocoding import GeocodingService
from app.adapters.iss_tracker import ISSTrackerAdapter, NOAASpaceWeatherAdapter
from app.adapters.nasa_eonet import NASAEONETAdapter, NWSWeatherAlertsAdapter, SmithsonianVolcanoAdapter
from app.adapters.nasa_firms import NASAFirmsAdapter
from app.adapters.open_meteo_weather import OpenMeteoAirQualityAdapter, OpenMeteoWeatherAdapter
from app.adapters.opensky_aviation import OpenSkyAviationAdapter
from app.adapters.usgs_earthquakes import USGSEarthquakeAdapter
from app.cache.store import TelemetryStore
from app.config import Settings
from app.models.event import LayerId, LayerStatus, NormalizedEvent

logger = logging.getLogger(__name__)

UpdateCallback = Callable[[LayerId, LayerStatus, list[NormalizedEvent]], Awaitable[None]]


class IngestionCoordinator:
    """Manages periodic ingestion loops across all modular geospatial adapters."""

    def __init__(self, settings: Settings, store: TelemetryStore) -> None:
        self.settings = settings
        self.store = store
        self.client = httpx.AsyncClient(follow_redirects=True)

        self.earthquakes = USGSEarthquakeAdapter(self.client)
        self.weather = OpenMeteoWeatherAdapter(self.client)
        self.air_quality = OpenMeteoAirQualityAdapter(self.client)
        self.aviation = OpenSkyAviationAdapter(self.client, settings)
        self.wildfires = NASAFirmsAdapter(self.client, settings)
        self.gdelt = GDELTEventsAdapter(self.client)
        self.maritime = DigitrafficMaritimeAdapter(self.client)
        self.ocean_buoys = NOAANDBCBuoyAdapter(self.client)
        self.eonet = NASAEONETAdapter(self.client)
        self.volcanoes = SmithsonianVolcanoAdapter(self.client)
        self.weather_alerts = NWSWeatherAlertsAdapter(self.client)
        self.iss = ISSTrackerAdapter(self.client)
        self.space_weather = NOAASpaceWeatherAdapter(self.client)
        self.geocoding = GeocodingService(self.client)

        self.adapters: dict[LayerId, BaseProviderAdapter] = {
            LayerId.EARTHQUAKES: self.earthquakes,
            LayerId.WEATHER: self.weather,
            LayerId.AIR_QUALITY: self.air_quality,
            LayerId.AVIATION: self.aviation,
            LayerId.WILDFIRES: self.wildfires,
            LayerId.GLOBAL_NEWS: self.gdelt,
            LayerId.MARITIME_AIS: self.maritime,
            LayerId.OCEAN_BUOYS: self.ocean_buoys,
            LayerId.NATURAL_DISASTERS: self.eonet,
            LayerId.VOLCANOES: self.volcanoes,
            LayerId.WEATHER_ALERTS: self.weather_alerts,
            LayerId.ISS_ORBIT: self.iss,
            LayerId.SPACE_WEATHER: self.space_weather,
        }

        self.intervals: dict[LayerId, int] = {
            LayerId.ISS_ORBIT: max(10, settings.refresh_interval_space),
            LayerId.AVIATION: max(25, settings.refresh_interval_aviation),
            LayerId.EARTHQUAKES: max(60, settings.refresh_interval_earthquakes),
            LayerId.MARITIME_AIS: max(60, settings.refresh_interval_maritime),
            LayerId.OCEAN_BUOYS: 300,
            LayerId.WEATHER: max(300, settings.refresh_interval_weather),
            LayerId.AIR_QUALITY: 900,
            LayerId.WEATHER_ALERTS: 300,
            LayerId.GLOBAL_NEWS: max(180, settings.refresh_interval_gdelt),
            LayerId.WILDFIRES: max(300, settings.refresh_interval_fires),
            LayerId.NATURAL_DISASTERS: max(300, settings.refresh_interval_eonet),
            LayerId.VOLCANOES: 1800,
            LayerId.SPACE_WEATHER: 300,
        }

        self._tasks: list[asyncio.Task] = []
        self._locks: dict[LayerId, asyncio.Lock] = {layer: asyncio.Lock() for layer in self.adapters}
        self._on_update: Optional[UpdateCallback] = None
        self._running = False

    def set_update_callback(self, cb: UpdateCallback) -> None:
        self._on_update = cb

    def _init_loading_statuses(self) -> None:
        for layer, adapter in self.adapters.items():
            self.store.set_status(
                adapter.build_status(status="loading", record_count=0)
            )

    async def refresh_layer(self, layer: LayerId) -> LayerStatus:
        adapter = self.adapters[layer]
        async with self._locks[layer]:
            try:
                if layer == LayerId.SPACE_WEATHER:
                    events, status, summary = await self.space_weather.fetch_with_summary()
                    self.store.set_space_weather(summary)
                else:
                    events, status = await adapter.fetch()

                # Avoid persisting every 15s ISS ping into SQLite history
                persist_hist = layer not in (LayerId.ISS_ORBIT, LayerId.SPACE_WEATHER)
                await self.store.replace_layer_events(layer, events, persist_history=persist_hist)
                self.store.set_status(status)

                if self._on_update is not None:
                    await self._on_update(layer, status, events)
                return status
            except Exception as exc:
                logger.warning("Layer %s ingestion failed: %s", layer.value, exc)
                existing_events = self.store.get_layer_events(layer)
                prev_status = self.store.get_status(layer)
                if existing_events:
                    fallback = adapter.build_status(
                        status="cached",
                        record_count=len(existing_events),
                        data_timestamp=prev_status.data_timestamp if prev_status else None,
                        error_message=f"Refresh failed ({type(exc).__name__}); showing last cached snapshot.",
                    )
                    if prev_status:
                        fallback.total_available = prev_status.total_available
                        fallback.last_updated = prev_status.last_updated
                else:
                    err_detail = str(exc).strip() or type(exc).__name__
                    fallback = adapter.build_status(
                        status="unavailable",
                        record_count=0,
                        error_message=f"Provider unavailable: {err_detail[:160]}",
                    )
                self.store.set_status(fallback)
                if self._on_update is not None:
                    await self._on_update(layer, fallback, existing_events)
                return fallback

    async def _loop_layer(self, layer: LayerId, initial_delay: float) -> None:
        if initial_delay > 0:
            await asyncio.sleep(initial_delay)
        interval = self.intervals[layer]
        while self._running:
            await self.refresh_layer(layer)
            await asyncio.sleep(interval)

    async def start(self) -> None:
        self._running = True
        self._init_loading_statuses()

        # Priority stagger: fast critical layers first, heavier CSV/zip feeds slightly staggered
        priority_delays: dict[LayerId, float] = {
            LayerId.EARTHQUAKES: 0.0,
            LayerId.ISS_ORBIT: 0.2,
            LayerId.WEATHER: 0.4,
            LayerId.SPACE_WEATHER: 0.6,
            LayerId.AVIATION: 0.8,
            LayerId.NATURAL_DISASTERS: 1.2,
            LayerId.MARITIME_AIS: 1.5,
            LayerId.GLOBAL_NEWS: 2.0,
            LayerId.WILDFIRES: 2.5,
            LayerId.OCEAN_BUOYS: 3.0,
            LayerId.AIR_QUALITY: 10.0,
            LayerId.WEATHER_ALERTS: 4.0,
            LayerId.VOLCANOES: 4.5,
        }
        for layer in self.adapters:
            delay = priority_delays.get(layer, 2.0)
            self._tasks.append(asyncio.create_task(self._loop_layer(layer, delay)))

    async def stop(self) -> None:
        self._running = False
        for t in self._tasks:
            t.cancel()
        if self._tasks:
            await asyncio.gather(*self._tasks, return_exceptions=True)
        self._tasks.clear()
        await self.client.aclose()
