"""Spatial bounding-box filtering, haversine proximity, and LOD grid clustering."""

from __future__ import annotations

import math
from collections import defaultdict
from typing import Iterable

from app.models.event import BoundingBox, NormalizedEvent


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Great-circle distance between two coordinates in kilometers."""
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2.0) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2.0) ** 2
    return 2.0 * r * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))


def filter_by_bbox(events: Iterable[NormalizedEvent], bbox: BoundingBox) -> list[NormalizedEvent]:
    """Filter events inside a geographic bounding box, supporting antimeridian wraparound."""
    wraps = bbox.lomin > bbox.lomax
    result: list[NormalizedEvent] = []
    for ev in events:
        if not (bbox.lamin <= ev.lat <= bbox.lamax):
            continue
        if wraps:
            if ev.lon >= bbox.lomin or ev.lon <= bbox.lomax:
                result.append(ev)
        else:
            if bbox.lomin <= ev.lon <= bbox.lomax:
                result.append(ev)
    return result


def aggregate_or_limit(
    events: list[NormalizedEvent],
    max_points: int = 1200,
    zoom: float = 2.0,
) -> tuple[list[NormalizedEvent], bool]:
    """
    Maintain smooth rendering by clustering dense datasets at low zoom levels
    while preserving high-severity items directly.
    """
    if len(events) <= max_points:
        return events, False

    # Cell size scales inversely with zoom level
    cell_deg = max(1.0, min(14.0, 18.0 / max(zoom, 0.5)))
    buckets: dict[tuple[int, int], list[NormalizedEvent]] = defaultdict(list)

    for ev in events:
        b_lat = int(math.floor((ev.lat + 90.0) / cell_deg))
        b_lon = int(math.floor((ev.lon + 180.0) / cell_deg))
        buckets[(b_lat, b_lon)].append(ev)

    selected: list[NormalizedEvent] = []
    for bucket in buckets.values():
        # Pick highest-severity / highest-magnitude representative and attach cluster count
        bucket.sort(key=lambda e: (e.severity, e.magnitude or 0.0, e.timestamp.timestamp()), reverse=True)
        rep = bucket[0].model_copy(deep=True)
        if len(bucket) > 1:
            rep.metrics = {**rep.metrics, "cluster_count": len(bucket)}
        selected.append(rep)

    if len(selected) > max_points:
        selected.sort(key=lambda e: (e.severity, e.metrics.get("cluster_count", 1)), reverse=True)
        selected = selected[:max_points]

    return selected, True
