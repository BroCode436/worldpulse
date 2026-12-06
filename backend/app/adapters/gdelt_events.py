"""GDELT Project 2.0 Global Events adapter (live 15-min stream + historical replay)."""

from __future__ import annotations

import io
import time
import zipfile
from datetime import datetime, timezone
from typing import Optional

from app.adapters.base import BaseProviderAdapter
from app.models.event import LayerCategory, LayerId, LayerStatus, NormalizedEvent

CAMEO_ROOT_LABELS: dict[str, str] = {
    "01": "Public Statement",
    "02": "Appeal / Request",
    "03": "Express Intent to Cooperate",
    "04": "Consult / Diplomatic Visit",
    "05": "Diplomatic Cooperation",
    "06": "Material Cooperation",
    "07": "Provide Aid / Assistance",
    "08": "Yield / Concede",
    "09": "Investigate",
    "10": "Demand",
    "11": "Disapprove / Criticize",
    "12": "Reject",
    "13": "Threaten",
    "14": "Protest / Demonstration",
    "15": "Exhibit Military Posture",
    "16": "Reduce Relations",
    "17": "Coerce / Sanction",
    "18": "Assault",
    "19": "Armed Conflict / Fight",
    "20": "Mass Violence",
}


class GDELTEventsAdapter(BaseProviderAdapter):
    layer_id = LayerId.GLOBAL_NEWS
    layer_name = "Global News & Events"
    category = LayerCategory.GLOBAL_EVENTS
    provider_name = "GDELT Project 2.0"
    provider_url = "https://www.gdeltproject.org/"
    coverage_note = (
        "15-minute automated global news event extraction (CAMEO). "
        "Events reflect media reports and are NOT independently verified facts."
    )
    license_note = "Open Data (GDELT Project; citation requested)"
    update_interval_sec = 300
    has_historical = True

    LASTUPDATE_URL = "http://data.gdeltproject.org/gdeltv2/lastupdate.txt"

    def _parse_export_zip(self, content: bytes, freshness: str = "live") -> tuple[list[NormalizedEvent], Optional[datetime]]:
        events: list[NormalizedEvent] = []
        newest_ts: Optional[datetime] = None
        seen_coords: set[tuple[str, float, float]] = set()

        with zipfile.ZipFile(io.BytesIO(content)) as zf:
            csv_name = zf.namelist()[0]
            with zf.open(csv_name) as f:
                for raw_line in f:
                    line = raw_line.decode("utf-8", errors="replace").rstrip("\r\n")
                    cols = line.split("\t")
                    if len(cols) < 61:
                        continue

                    try:
                        lat = float(cols[56])
                        lon = float(cols[57])
                    except ValueError:
                        continue

                    if not (-90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0):
                        continue
                    if lat == 0.0 and lon == 0.0:
                        continue

                    event_id = cols[0]
                    actor1 = cols[6].strip()
                    actor2 = cols[16].strip()
                    root_code = cols[28].strip()
                    root_label = CAMEO_ROOT_LABELS.get(root_code, "Reported Event")
                    geo_name = cols[52].strip() or "Unknown Location"
                    country_code = cols[53].strip()
                    source_url = cols[60].strip()

                    try:
                        goldstein = float(cols[30])
                    except ValueError:
                        goldstein = 0.0
                    try:
                        mentions = int(cols[31])
                    except ValueError:
                        mentions = 1
                    try:
                        avg_tone = float(cols[34])
                    except ValueError:
                        avg_tone = 0.0

                    # Deduplicate identical story clusters at the exact same coordinate
                    dedup_key = (source_url or root_label, round(lat, 2), round(lon, 2))
                    if dedup_key in seen_coords:
                        continue
                    seen_coords.add(dedup_key)

                    ts = datetime.now(timezone.utc)
                    date_added = cols[59].strip()
                    if len(date_added) == 14:
                        try:
                            ts = datetime.strptime(date_added, "%Y%m%d%H%M%S").replace(tzinfo=timezone.utc)
                        except ValueError:
                            pass
                    if newest_ts is None or ts > newest_ts:
                        newest_ts = ts

                    actors = " → ".join(a for a in (actor1, actor2) if a)
                    title = f"{root_label}: {actors}" if actors else f"{root_label} — {geo_name}"
                    # Conflict / protest / negative Goldstein receives higher visual severity
                    sev = min(1.0, max(0.15, (10.0 - goldstein) / 20.0 + min(0.25, mentions / 80.0)))

                    events.append(
                        NormalizedEvent(
                            id=f"gdelt_{event_id}",
                            layer=self.layer_id,
                            category=self.category,
                            title=title[:140],
                            subtitle=f"{geo_name} · Media Report ({mentions} mentions)",
                            lat=lat,
                            lon=lon,
                            timestamp=ts,
                            severity=sev,
                            magnitude=float(mentions),
                            provider=self.provider_name,
                            freshness=freshness,  # type: ignore[arg-type]
                            verified=False,
                            verification_note="Reported via automated news extraction (GDELT); not independently verified.",
                            source_url=source_url or self.provider_url,
                            country=country_code or None,
                            region=geo_name,
                            metrics={
                                "cameo_code": cols[26],
                                "event_category": root_label,
                                "goldstein_scale": goldstein,
                                "avg_tone": round(avg_tone, 2),
                                "num_mentions": mentions,
                                "actor1": actor1 or None,
                                "actor2": actor2 or None,
                                "classification": "Unverified Media Report",
                            },
                        )
                    )

        # Prioritize most-mentioned & highest-impact events
        events.sort(key=lambda e: (e.metrics.get("num_mentions", 1), e.severity), reverse=True)
        return events, newest_ts

    async def fetch(self) -> tuple[list[NormalizedEvent], LayerStatus]:
        t0 = time.monotonic()
        manifest_resp = await self._request_with_retry("GET", self.LASTUPDATE_URL, timeout=12.0)
        export_url: Optional[str] = None
        for line in manifest_resp.text.splitlines():
            parts = line.split()
            if len(parts) >= 3 and parts[2].endswith(".export.CSV.zip"):
                export_url = parts[2]
                break

        if not export_url:
            raise RuntimeError("GDELT manifest did not contain an export.CSV.zip URL")

        zip_resp = await self._request_with_retry("GET", export_url, timeout=25.0)
        latency = int((time.monotonic() - t0) * 1000)
        events, newest_ts = self._parse_export_zip(zip_resp.content, freshness="live")
        total = len(events)
        events = events[:600]

        status = self.build_status(
            status="live",
            record_count=len(events),
            data_timestamp=newest_ts or datetime.now(timezone.utc),
            latency_ms=latency,
        )
        status.total_available = total
        return events, status

    async def fetch_historical_slot(self, target_utc: datetime) -> list[NormalizedEvent]:
        """Fetch historical 15-minute GDELT export archive closest to target_utc."""
        minute_slot = (target_utc.minute // 15) * 15
        aligned = target_utc.replace(minute=minute_slot, second=0, microsecond=0)
        stamp = aligned.strftime("%Y%m%d%H%M00")
        url = f"http://data.gdeltproject.org/gdeltv2/{stamp}.export.CSV.zip"
        resp = await self._request_with_retry("GET", url, timeout=20.0, max_retries=1)
        events, _ = self._parse_export_zip(resp.content, freshness="historical")
        return events[:400]
