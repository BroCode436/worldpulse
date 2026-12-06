"""Normalized telemetry event schema and layer metadata models."""

from __future__ import annotations

from datetime import datetime, timezone
from enum import Enum
from typing import Any, Literal, Optional
from pydantic import BaseModel, Field


class LayerCategory(str, Enum):
    ATMOSPHERE = "atmosphere"
    AVIATION = "aviation"
    SEISMIC = "seismic"
    ENVIRONMENT = "environment"
    MARITIME = "maritime"
    GLOBAL_EVENTS = "global_events"
    SPACE = "space"


class LayerId(str, Enum):
    WEATHER = "weather"
    WEATHER_ALERTS = "weather_alerts"
    AIR_QUALITY = "air_quality"
    AVIATION = "aviation"
    EARTHQUAKES = "earthquakes"
    VOLCANOES = "volcanoes"
    WILDFIRES = "wildfires"
    NATURAL_DISASTERS = "natural_disasters"
    MARITIME_AIS = "maritime_ais"
    OCEAN_BUOYS = "ocean_buoys"
    GLOBAL_NEWS = "global_news"
    ISS_ORBIT = "iss_orbit"
    SPACE_WEATHER = "space_weather"


FreshnessState = Literal["live", "delayed", "cached", "historical", "unavailable", "loading"]


class NormalizedEvent(BaseModel):
    """Canonical geospatial telemetry event normalized across all providers."""

    id: str
    layer: LayerId
    category: LayerCategory
    title: str
    subtitle: Optional[str] = None
    lat: float = Field(..., ge=-90.0, le=90.0)
    lon: float = Field(..., ge=-180.0, le=180.0)
    altitude_km: Optional[float] = None
    timestamp: datetime
    severity: float = Field(default=0.3, ge=0.0, le=1.0)
    magnitude: Optional[float] = None
    heading: Optional[float] = None
    velocity_kmh: Optional[float] = None
    provider: str
    freshness: FreshnessState = "live"
    verified: bool = True
    verification_note: Optional[str] = None
    source_url: Optional[str] = None
    country: Optional[str] = None
    region: Optional[str] = None
    metrics: dict[str, Any] = Field(default_factory=dict)
    trajectory: Optional[list[list[float]]] = None  # [[lat, lon, alt_km], ...]


class LayerStatus(BaseModel):
    """Transparent operational health and provenance for a data layer."""

    layer: LayerId
    name: str
    category: LayerCategory
    provider: str
    provider_url: str
    status: FreshnessState
    record_count: int = 0
    total_available: int = 0
    last_updated: Optional[datetime] = None
    data_timestamp: Optional[datetime] = None
    update_interval_sec: int = 120
    coverage_note: str
    license_note: str
    requires_key: bool = False
    has_historical: bool = False
    error_message: Optional[str] = None
    latency_ms: Optional[int] = None


class BoundingBox(BaseModel):
    lamin: float = -90.0
    lamax: float = 90.0
    lomin: float = -180.0
    lomax: float = 180.0


class LayerQueryResponse(BaseModel):
    layer: LayerId
    status: LayerStatus
    events: list[NormalizedEvent]
    clustered: bool = False
    returned_count: int = 0
    queried_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))


class SpaceWeatherSummary(BaseModel):
    kp_index: Optional[float] = None
    kp_timestamp: Optional[datetime] = None
    solar_flux_10cm: Optional[float] = None
    solar_flux_timestamp: Optional[datetime] = None
    geomagnetic_scale: str = "Quiet"
    provider: str = "NOAA Space Weather Prediction Center"
    last_updated: Optional[datetime] = None
    status: FreshnessState = "unavailable"
    error_message: Optional[str] = None


class AnalyticsSummary(BaseModel):
    generated_at: datetime
    tracked_aircraft: int = 0
    recent_earthquakes: int = 0
    active_fire_detections: int = 0
    weather_observations: int = 0
    geolocated_news_events: int = 0
    maritime_vessels: int = 0
    ocean_buoys: int = 0
    natural_disasters: int = 0
    volcano_reports: int = 0
    weather_alerts: int = 0
    space_weather: SpaceWeatherSummary
    layers: list[LayerStatus]
