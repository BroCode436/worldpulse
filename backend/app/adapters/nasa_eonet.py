"""NASA EONET natural disasters, Smithsonian/USGS volcanoes, and NWS weather warnings adapters."""

from __future__ import annotations

import time
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from typing import Optional

from app.adapters.base import BaseProviderAdapter
from app.models.event import LayerCategory, LayerId, LayerStatus, NormalizedEvent


class NASAEONETAdapter(BaseProviderAdapter):
    layer_id = LayerId.NATURAL_DISASTERS
    layer_name = "Natural Disasters"
    category = LayerCategory.ENVIRONMENT
    provider_name = "NASA EONET v3"
    provider_url = "https://eonet.gsfc.nasa.gov/"
    coverage_note = "Open global natural hazards curated by NASA Earth Observatory (cyclones, floods, storms, icebergs)."
    license_note = "Public Domain (NASA Earthdata)"
    update_interval_sec = 600

    EONET_URL = "https://eonet.gsfc.nasa.gov/api/v3/events"

    async def fetch(self) -> tuple[list[NormalizedEvent], LayerStatus]:
        t0 = time.monotonic()
        resp = await self._request_with_retry("GET", self.EONET_URL, params={"status": "open", "limit": "120"}, timeout=18.0)
        latency = int((time.monotonic() - t0) * 1000)
        payload = resp.json()
        raw_events = payload.get("events") or []

        events: list[NormalizedEvent] = []
        newest_ts: Optional[datetime] = None

        for item in raw_events:
            geoms = item.get("geometry") or []
            if not geoms:
                continue
            latest = geoms[-1]
            coords = latest.get("coordinates") or []
            if len(coords) < 2 or not isinstance(coords[0], (int, float)):
                continue
            lon, lat = float(coords[0]), float(coords[1])
            if not (-90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0):
                continue

            date_str = latest.get("date")
            ts = datetime.now(timezone.utc)
            if date_str:
                try:
                    ts = datetime.fromisoformat(date_str.replace("Z", "+00:00"))
                except ValueError:
                    pass
            if newest_ts is None or ts > newest_ts:
                newest_ts = ts

            cats = [c.get("title") for c in (item.get("categories") or []) if c.get("title")]
            cat_label = ", ".join(cats) or "Natural Event"
            sources = item.get("sources") or []
            src_url = sources[0].get("url") if sources else item.get("link")

            # Build track trajectory if multi-point storm/cyclone track exists
            traj = None
            if len(geoms) > 1:
                pts = []
                for g in geoms:
                    gc = g.get("coordinates") or []
                    if len(gc) >= 2 and isinstance(gc[0], (int, float)):
                        pts.append([float(gc[1]), float(gc[0])])
                if len(pts) > 1:
                    traj = pts

            events.append(
                NormalizedEvent(
                    id=f"eonet_{item.get('id')}",
                    layer=self.layer_id,
                    category=self.category,
                    title=item.get("title") or cat_label,
                    subtitle=f"{cat_label} · {len(geoms)} track observations",
                    lat=lat,
                    lon=lon,
                    timestamp=ts,
                    severity=0.78 if any("Cyclone" in c or "Storm" in c or "Volcano" in c for c in cats) else 0.55,
                    provider=self.provider_name,
                    freshness="live",
                    verified=True,
                    source_url=src_url or self.provider_url,
                    metrics={
                        "eonet_categories": cats,
                        "magnitude_value": latest.get("magnitudeValue"),
                        "magnitude_unit": latest.get("magnitudeUnit"),
                        "observation_count": len(geoms),
                    },
                    trajectory=traj,
                )
            )

        status = self.build_status(
            status="live",
            record_count=len(events),
            data_timestamp=newest_ts or datetime.now(timezone.utc),
            latency_ms=latency,
        )
        return events, status


class SmithsonianVolcanoAdapter(BaseProviderAdapter):
    layer_id = LayerId.VOLCANOES
    layer_name = "Volcano Activity"
    category = LayerCategory.SEISMIC
    provider_name = "Smithsonian / USGS Weekly Volcanic Report"
    provider_url = "https://volcano.si.edu/"
    coverage_note = "Weekly global volcanic eruption & unrest bulletins curated by Smithsonian Global Volcanism Program."
    license_note = "Public Domain / Educational Attribution (Smithsonian GVP & USGS)"
    update_interval_sec = 1800

    RSS_URL = "https://volcano.si.edu/news/WeeklyVolcanoRSS.xml"

    async def fetch(self) -> tuple[list[NormalizedEvent], LayerStatus]:
        t0 = time.monotonic()
        resp = await self._request_with_retry("GET", self.RSS_URL, timeout=18.0)
        latency = int((time.monotonic() - t0) * 1000)

        root = ET.fromstring(resp.text)
        ns = {"georss": "http://www.georss.org/georss"}
        events: list[NormalizedEvent] = []
        newest_ts: Optional[datetime] = None

        for idx, item in enumerate(root.findall("./channel/item")):
            title_el = item.find("title")
            link_el = item.find("link")
            desc_el = item.find("description")
            pub_el = item.find("pubDate")
            point_el = item.find("georss:point", ns)

            if point_el is None or not point_el.text:
                continue
            coords = point_el.text.strip().split()
            if len(coords) < 2:
                continue
            try:
                lat, lon = float(coords[0]), float(coords[1])
            except ValueError:
                continue

            ts = datetime.now(timezone.utc)
            if pub_el is not None and pub_el.text:
                try:
                    ts = parsedate_to_datetime(pub_el.text).astimezone(timezone.utc)
                except Exception:
                    pass
            if newest_ts is None or ts > newest_ts:
                newest_ts = ts

            title = title_el.text.strip() if title_el is not None and title_el.text else f"Volcano Report #{idx}"
            desc = (desc_el.text or "").strip() if desc_el is not None else ""
            # Strip basic HTML tags cleanly
            import re
            clean_desc = re.sub(r"<[^>]+>", " ", desc).strip()
            clean_desc = re.sub(r"\s+", " ", clean_desc)

            events.append(
                NormalizedEvent(
                    id=f"volc_{idx}_{lat:.2f}_{lon:.2f}",
                    layer=self.layer_id,
                    category=self.category,
                    title=title,
                    subtitle=clean_desc[:110] + ("…" if len(clean_desc) > 110 else ""),
                    lat=lat,
                    lon=lon,
                    timestamp=ts,
                    severity=0.72,
                    provider=self.provider_name,
                    freshness="live",
                    verified=True,
                    source_url=link_el.text.strip() if link_el is not None and link_el.text else self.provider_url,
                    metrics={"bulletin_summary": clean_desc[:400]},
                )
            )

        status = self.build_status(
            status="live",
            record_count=len(events),
            data_timestamp=newest_ts or datetime.now(timezone.utc),
            latency_ms=latency,
        )
        return events, status


class NWSWeatherAlertsAdapter(BaseProviderAdapter):
    layer_id = LayerId.WEATHER_ALERTS
    layer_name = "Severe Weather Warnings"
    category = LayerCategory.ATMOSPHERE
    provider_name = "NOAA National Weather Service"
    provider_url = "https://www.weather.gov/"
    coverage_note = "Active official meteorological warnings & advisories (United States & Territories coverage only)."
    license_note = "Public Domain (U.S. National Weather Service)"
    update_interval_sec = 300

    ALERTS_URL = "https://api.weather.gov/alerts/active?status=actual"

    @staticmethod
    def _extract_centroid(geometry: Optional[dict]) -> Optional[tuple[float, float]]:
        if not geometry:
            return None
        gtype = geometry.get("type")
        coords = geometry.get("coordinates")
        if not coords:
            return None
        pts: list[list[float]] = []
        if gtype == "Point":
            return float(coords[1]), float(coords[0])
        if gtype == "Polygon" and coords:
            pts = coords[0]
        elif gtype == "MultiPolygon" and coords and coords[0]:
            pts = coords[0][0]
        if not pts:
            return None
        avg_lon = sum(p[0] for p in pts) / len(pts)
        avg_lat = sum(p[1] for p in pts) / len(pts)
        return avg_lat, avg_lon

    async def fetch(self) -> tuple[list[NormalizedEvent], LayerStatus]:
        t0 = time.monotonic()
        resp = await self._request_with_retry(
            "GET",
            self.ALERTS_URL,
            headers={"Accept": "application/geo+json", "User-Agent": "WorldPulse/1.0 (ops@worldpulse.local)"},
            timeout=18.0,
        )
        latency = int((time.monotonic() - t0) * 1000)
        payload = resp.json()
        features = payload.get("features") or []

        events: list[NormalizedEvent] = []
        newest_ts: Optional[datetime] = None

        severity_map = {"Extreme": 1.0, "Severe": 0.85, "Moderate": 0.55, "Minor": 0.35, "Unknown": 0.3}

        for feat in features:
            props = feat.get("properties") or {}
            centroid = self._extract_centroid(feat.get("geometry"))
            if not centroid:
                continue
            lat, lon = centroid
            if not (-90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0):
                continue

            sev_label = props.get("severity") or "Unknown"
            sev = severity_map.get(sev_label, 0.4)
            sent_str = props.get("sent") or props.get("effective")
            ts = datetime.now(timezone.utc)
            if sent_str:
                try:
                    ts = datetime.fromisoformat(sent_str.replace("Z", "+00:00"))
                except ValueError:
                    pass
            if newest_ts is None or ts > newest_ts:
                newest_ts = ts

            events.append(
                NormalizedEvent(
                    id=f"nws_{props.get('id') or feat.get('id')}",
                    layer=self.layer_id,
                    category=self.category,
                    title=props.get("event") or "Weather Alert",
                    subtitle=f"{sev_label} · {props.get('areaDesc', '')[:80]}",
                    lat=lat,
                    lon=lon,
                    timestamp=ts,
                    severity=sev,
                    provider=self.provider_name,
                    freshness="live",
                    verified=True,
                    source_url=props.get("@id") or self.provider_url,
                    country="US",
                    region=props.get("areaDesc"),
                    metrics={
                        "severity": sev_label,
                        "urgency": props.get("urgency"),
                        "certainty": props.get("certainty"),
                        "headline": props.get("headline"),
                        "expires": props.get("expires"),
                    },
                )
            )

        events.sort(key=lambda e: e.severity, reverse=True)
        events = events[:300]
        status = self.build_status(
            status="live",
            record_count=len(events),
            data_timestamp=newest_ts or datetime.now(timezone.utc),
            latency_ms=latency,
        )
        return events, status
