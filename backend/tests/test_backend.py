"""Backend unit & integration tests for spatial filtering, clustering, normalization, and FastAPI."""

from datetime import datetime, timezone
import httpx
from fastapi.testclient import TestClient

from app.adapters.nasa_eonet import NWSWeatherAlertsAdapter
from app.adapters.usgs_earthquakes import USGSEarthquakeAdapter
from app.main import app
from app.models.event import BoundingBox, LayerCategory, LayerId, NormalizedEvent
from app.services.spatial import aggregate_or_limit, filter_by_bbox, haversine_km


def _sample_event(idx: int, lat: float, lon: float, sev: float = 0.5) -> NormalizedEvent:
    return NormalizedEvent(
        id=f"ev_{idx}",
        layer=LayerId.EARTHQUAKES,
        category=LayerCategory.SEISMIC,
        title=f"Event {idx}",
        lat=lat,
        lon=lon,
        timestamp=datetime.now(timezone.utc),
        severity=sev,
        provider="USGS",
    )


def test_haversine_distance() -> None:
    dist = haversine_km(51.5074, -0.1278, 48.8566, 2.3522)
    assert 330.0 < dist < 360.0


def test_bbox_filter_antimeridian() -> None:
    e_tokyo = _sample_event(1, 35.67, 139.65)
    e_fiji = _sample_event(2, -18.14, 178.44)
    e_honolulu = _sample_event(3, 21.30, -157.85)
    e_london = _sample_event(4, 51.50, -0.12)

    pacific_bbox = BoundingBox(lamin=-30, lamax=45, lomin=130, lomax=-140)
    res = filter_by_bbox([e_tokyo, e_fiji, e_honolulu, e_london], pacific_bbox)
    ids = {e.id for e in res}
    assert ids == {"ev_1", "ev_2", "ev_3"}


def test_clustering_caps_dense_points() -> None:
    dense = [_sample_event(i, 40.0 + (i % 10) * 0.05, -74.0 + (i // 10) * 0.05, sev=(i % 5) * 0.2) for i in range(150)]
    clustered, did_cluster = aggregate_or_limit(dense, max_points=40, zoom=1.5)
    assert did_cluster is True
    assert len(clustered) <= 40
    assert any(e.metrics.get("cluster_count", 1) > 1 for e in clustered)


def test_usgs_geojson_normalization() -> None:
    adapter = USGSEarthquakeAdapter(httpx.AsyncClient())
    sample = {
        "features": [
            {
                "id": "us7000abc",
                "geometry": {"coordinates": [140.5, 36.2, 32.5]},
                "properties": {
                    "mag": 5.4,
                    "magType": "mww",
                    "place": "45 km E of Mito, Japan",
                    "time": 1765000000000,
                    "title": "M 5.4 - 45 km E of Mito, Japan",
                    "url": "https://earthquake.usgs.gov/earthquakes/eventpage/us7000abc",
                    "tsunami": 0,
                    "status": "reviewed",
                },
            }
        ]
    }
    events, newest = adapter._parse_geojson(sample)
    assert len(events) == 1
    ev = events[0]
    assert ev.id == "usgs_us7000abc"
    assert ev.magnitude == 5.4
    assert ev.lat == 36.2 and ev.lon == 140.5
    assert ev.metrics["depth_km"] == 32.5
    assert newest is not None


def test_nws_polygon_centroid_extraction() -> None:
    centroid = NWSWeatherAlertsAdapter._extract_centroid(
        {"type": "Polygon", "coordinates": [[[-90.0, 30.0], [-88.0, 30.0], [-88.0, 32.0], [-90.0, 32.0]]]}
    )
    assert centroid == (31.0, -89.0)


def test_fastapi_routes_smoke() -> None:
    with TestClient(app) as client:
        r_health = client.get("/api/health")
        assert r_health.status_code == 200
        body = r_health.json()
        assert body["status"] == "ok"
        assert body["layers_total"] == 13

        r_layers = client.get("/api/layers")
        assert r_layers.status_code == 200
        assert len(r_layers.json()) == 13

        r_analytics = client.get("/api/analytics")
        assert r_analytics.status_code == 200
