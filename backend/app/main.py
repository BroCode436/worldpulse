"""WorldPulse FastAPI Backend — Unified Telemetry API & WebSocket Hub."""

from __future__ import annotations

import asyncio
import json
import logging
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

from fastapi import FastAPI, HTTPException, Query, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.cache.store import TelemetryStore
from app.config import get_settings
from app.models.event import (
    AnalyticsSummary,
    BoundingBox,
    LayerId,
    LayerQueryResponse,
    LayerStatus,
    NormalizedEvent,
)
from app.services.ingestion import IngestionCoordinator
from app.services.replay import HistoricalReplayService
from app.services.spatial import aggregate_or_limit, filter_by_bbox, haversine_km

settings = get_settings()
logging.basicConfig(
    level=getattr(logging, settings.worldpulse_log_level.upper(), logging.INFO),
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("worldpulse")


class ConnectionManager:
    """Manages active WebSocket clients with throttled per-layer broadcasts."""

    def __init__(self) -> None:
        self.clients: set[WebSocket] = set()
        self._last_broadcast: dict[LayerId, float] = {}

    async def connect(self, ws: WebSocket) -> None:
        await ws.accept()
        self.clients.add(ws)

    def disconnect(self, ws: WebSocket) -> None:
        self.clients.discard(ws)

    async def broadcast_layer_update(self, layer: LayerId, status: LayerStatus, events: list[NormalizedEvent]) -> None:
        if not self.clients:
            return
        # Throttle frequent layer pushes to avoid saturating client render queues
        now = asyncio.get_running_loop().time()
        min_gap = 4.0 if layer == LayerId.ISS_ORBIT else 8.0
        if now - self._last_broadcast.get(layer, 0.0) < min_gap:
            return
        self._last_broadcast[layer] = now

        payload = json.dumps(
            {
                "type": "layer_update",
                "layer": layer.value,
                "status": status.model_dump(mode="json"),
                "event_count": len(events),
                # Push lightweight inline batch for fast live layers (ISS / Space Weather)
                "events": [e.model_dump(mode="json") for e in events] if len(events) <= 20 else None,
            }
        )
        stale: list[WebSocket] = []
        for ws in list(self.clients):
            try:
                await ws.send_text(payload)
            except Exception:
                stale.append(ws)
        for ws in stale:
            self.clients.discard(ws)


store = TelemetryStore(redis_url=settings.redis_url, database_url=settings.database_url)
coordinator = IngestionCoordinator(settings=settings, store=store)
replay_service = HistoricalReplayService(coordinator)
ws_manager = ConnectionManager()


@asynccontextmanager
async def lifespan(_: FastAPI):
    await store.connect()
    coordinator.set_update_callback(ws_manager.broadcast_layer_update)
    await coordinator.start()
    logger.info("WorldPulse backend ingestion started across %d adapters", len(coordinator.adapters))
    try:
        yield
    finally:
        await coordinator.stop()
        await store.close()
        logger.info("WorldPulse backend shutdown complete")


app = FastAPI(
    title="WorldPulse Global Intelligence API",
    version="1.0.0",
    description="Real-time multi-layer geospatial telemetry normalization & streaming API.",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list or ["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health")
async def health() -> dict[str, Any]:
    statuses = store.get_all_statuses()
    live_count = sum(1 for s in statuses if s.status == "live")
    return {
        "status": "ok",
        "utc_time": datetime.now(timezone.utc).isoformat(),
        "layers_total": len(statuses),
        "layers_live": live_count,
        "redis_connected": store._redis is not None,
        "postgis_connected": store._pg_pool is not None,
    }


@app.get("/api/layers", response_model=list[LayerStatus])
async def list_layers() -> list[LayerStatus]:
    return store.get_all_statuses()


@app.post("/api/layers/{layer_id}/refresh", response_model=LayerStatus)
async def refresh_layer(layer_id: LayerId) -> LayerStatus:
    return await coordinator.refresh_layer(layer_id)


@app.get("/api/layers/{layer_id}/events", response_model=LayerQueryResponse)
async def get_layer_events(
    layer_id: LayerId,
    lamin: float = Query(-90.0, ge=-90.0, le=90.0),
    lamax: float = Query(90.0, ge=-90.0, le=90.0),
    lomin: float = Query(-180.0, ge=-180.0, le=180.0),
    lomax: float = Query(180.0, ge=-180.0, le=180.0),
    zoom: float = Query(2.0, ge=0.3, le=20.0),
    limit: int = Query(1200, ge=10, le=4500),
) -> LayerQueryResponse:
    status = store.get_status(layer_id)
    if status is None:
        raise HTTPException(status_code=404, detail=f"Unknown layer {layer_id}")

    all_events = store.get_layer_events(layer_id)
    bbox = BoundingBox(lamin=lamin, lamax=lamax, lomin=lomin, lomax=lomax)
    filtered = filter_by_bbox(all_events, bbox)
    rendered, clustered = aggregate_or_limit(filtered, max_points=limit, zoom=zoom)

    return LayerQueryResponse(
        layer=layer_id,
        status=status,
        events=rendered,
        clustered=clustered,
        returned_count=len(rendered),
    )


@app.get("/api/events/timeline")
async def get_timeline_events(
    layers: Optional[str] = Query(None, description="Comma-separated layer IDs"),
    hours: int = Query(24, ge=1, le=168),
    limit: int = Query(150, ge=10, le=500),
) -> dict[str, Any]:
    requested: list[LayerId]
    if layers:
        requested = []
        for token in layers.split(","):
            token = token.strip()
            if token:
                try:
                    requested.append(LayerId(token))
                except ValueError:
                    pass
    else:
        requested = [
            LayerId.EARTHQUAKES,
            LayerId.GLOBAL_NEWS,
            LayerId.NATURAL_DISASTERS,
            LayerId.VOLCANOES,
            LayerId.WEATHER_ALERTS,
            LayerId.WILDFIRES,
        ]

    cutoff = datetime.now(timezone.utc).timestamp() - (hours * 3600)
    combined: list[NormalizedEvent] = []
    for l_id in requested:
        for ev in store.get_layer_events(l_id):
            if ev.timestamp.timestamp() >= cutoff:
                combined.append(ev)

    combined.sort(key=lambda e: (e.timestamp.timestamp(), e.severity), reverse=True)
    return {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "total_matched": len(combined),
        "events": combined[:limit],
    }


@app.get("/api/analytics", response_model=AnalyticsSummary)
async def get_analytics() -> AnalyticsSummary:
    def _count(l_id: LayerId) -> int:
        st = store.get_status(l_id)
        if st and st.total_available > 0:
            return st.total_available
        return len(store.get_layer_events(l_id))

    return AnalyticsSummary(
        generated_at=datetime.now(timezone.utc),
        tracked_aircraft=_count(LayerId.AVIATION),
        recent_earthquakes=_count(LayerId.EARTHQUAKES),
        active_fire_detections=_count(LayerId.WILDFIRES),
        weather_observations=_count(LayerId.WEATHER),
        geolocated_news_events=_count(LayerId.GLOBAL_NEWS),
        maritime_vessels=_count(LayerId.MARITIME_AIS),
        ocean_buoys=_count(LayerId.OCEAN_BUOYS),
        natural_disasters=_count(LayerId.NATURAL_DISASTERS),
        volcano_reports=_count(LayerId.VOLCANOES),
        weather_alerts=_count(LayerId.WEATHER_ALERTS),
        space_weather=store.get_space_weather(),
        layers=store.get_all_statuses(),
    )


@app.get("/api/geocode/search")
async def geocode_search(q: str = Query(..., min_length=2, max_length=100)) -> dict[str, Any]:
    try:
        results = await coordinator.geocoding.search(q, count=8)
        return {"query": q, "results": results}
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Geocoding lookup failed: {exc}") from exc


@app.get("/api/location/explore")
async def explore_location(
    lat: float = Query(..., ge=-90.0, le=90.0),
    lon: float = Query(..., ge=-180.0, le=180.0),
    radius_km: float = Query(450.0, ge=25.0, le=2500.0),
) -> dict[str, Any]:
    """Smart Location Exploration: reverse geocode, live local Open-Meteo weather, and nearby events."""
    place_task = coordinator.geocoding.reverse(lat, lon)
    weather_task = coordinator.weather.fetch_point(lat, lon)

    place_info, local_weather = await asyncio.gather(place_task, weather_task, return_exceptions=True)

    nearby_by_layer: dict[str, list[dict[str, Any]]] = {}
    nearby_events: list[tuple[float, NormalizedEvent]] = []

    for l_id in LayerId:
        if l_id in (LayerId.WEATHER, LayerId.AIR_QUALITY, LayerId.SPACE_WEATHER):
            continue
        for ev in store.get_layer_events(l_id):
            d_km = haversine_km(lat, lon, ev.lat, ev.lon)
            if d_km <= radius_km:
                nearby_events.append((d_km, ev))

    nearby_events.sort(key=lambda item: (item[0], -item[1].severity))
    for d_km, ev in nearby_events[:80]:
        bucket = nearby_by_layer.setdefault(ev.layer.value, [])
        bucket.append({"distance_km": round(d_km, 1), "event": ev.model_dump(mode="json")})

    aircraft_nearby = sum(1 for _, e in nearby_events if e.layer == LayerId.AVIATION)
    return {
        "lat": lat,
        "lon": lon,
        "radius_km": radius_km,
        "location": place_info if not isinstance(place_info, Exception) else {"name": f"{lat:.2f}°, {lon:.2f}°"},
        "weather": local_weather if not isinstance(local_weather, Exception) else {"error": str(local_weather)},
        "aircraft_in_region": aircraft_nearby,
        "nearby_total": len(nearby_events),
        "nearby_by_layer": nearby_by_layer,
        "nearby_events": [{"distance_km": round(d, 1), **e.model_dump(mode="json")} for d, e in nearby_events[:40]],
    }


@app.get("/api/replay")
async def historical_replay(
    timestamp: str = Query(..., description="ISO-8601 UTC timestamp"),
    window_hours: int = Query(12, ge=1, le=72),
    layers: Optional[str] = Query(None),
) -> dict[str, Any]:
    try:
        dt = datetime.fromisoformat(timestamp.replace("Z", "+00:00"))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid ISO-8601 timestamp") from exc

    parsed_layers: Optional[list[LayerId]] = None
    if layers:
        parsed_layers = []
        for tok in layers.split(","):
            tok = tok.strip()
            if tok:
                try:
                    parsed_layers.append(LayerId(tok))
                except ValueError:
                    pass

    return await replay_service.query_at_time(dt, window_hours=window_hours, layers=parsed_layers)


@app.websocket("/ws/telemetry")
async def websocket_telemetry(ws: WebSocket) -> None:
    await ws_manager.connect(ws)
    try:
        # Send initial status snapshot immediately on connect
        await ws.send_text(
            json.dumps(
                {
                    "type": "status_snapshot",
                    "utc_time": datetime.now(timezone.utc).isoformat(),
                    "layers": [s.model_dump(mode="json") for s in store.get_all_statuses()],
                }
            )
        )
        while True:
            # Keep socket alive and allow client pings
            msg = await ws.receive_text()
            if msg == "ping":
                await ws.send_text(json.dumps({"type": "pong", "utc_time": datetime.now(timezone.utc).isoformat()}))
    except WebSocketDisconnect:
        ws_manager.disconnect(ws)
    except Exception:
        ws_manager.disconnect(ws)


# Serve compiled React SPA in single-container production deployments (e.g. Render)
_FRONTEND_DIST = Path(__file__).resolve().parents[2] / "frontend" / "dist"
if _FRONTEND_DIST.is_dir():
    _assets_dir = _FRONTEND_DIST / "assets"
    _textures_dir = _FRONTEND_DIST / "textures"
    if _assets_dir.is_dir():
        app.mount("/assets", StaticFiles(directory=str(_assets_dir)), name="assets")
    if _textures_dir.is_dir():
        app.mount("/textures", StaticFiles(directory=str(_textures_dir)), name="textures")

    @app.get("/{full_path:path}", include_in_schema=False)
    async def serve_spa(full_path: str) -> FileResponse:
        if full_path.startswith(("api/", "ws/")):
            raise HTTPException(status_code=404, detail="Not found")
        candidate = _FRONTEND_DIST / full_path
        if full_path and candidate.is_file():
            return FileResponse(str(candidate))
        return FileResponse(str(_FRONTEND_DIST / "index.html"))
