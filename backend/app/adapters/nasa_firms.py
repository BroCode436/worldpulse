"""NASA FIRMS Active Fire / Thermal Anomaly adapter."""

from __future__ import annotations

import csv
import io
import time
from datetime import datetime, timezone
from typing import Optional

from app.adapters.base import BaseProviderAdapter
from app.config import Settings
from app.models.event import LayerCategory, LayerId, LayerStatus, NormalizedEvent


class NASAFirmsAdapter(BaseProviderAdapter):
    layer_id = LayerId.WILDFIRES
    layer_name = "Satellite Thermal Detections"
    category = LayerCategory.ENVIRONMENT
    provider_name = "NASA FIRMS (VIIRS Suomi-NPP)"
    provider_url = "https://firms.modaps.eosdis.nasa.gov/"
    coverage_note = (
        "Satellite thermal anomaly detections (375m VIIRS), NOT confirmed fire boundaries or burned perimeters. "
        "Includes wildfires, agricultural burns, and industrial flares."
    )
    license_note = "Public Domain (NASA EOSDIS / LANCE FIRMS; free MAP_KEY for area API)"
    update_interval_sec = 600
    requires_key = False

    OPEN_NOAA20_VIIRS_24H_URL = (
        "https://firms.modaps.eosdis.nasa.gov/data/active_fire/noaa-20-viirs-c2/csv/J1_VIIRS_C2_Global_24h.csv"
    )
    OPEN_SUOMI_VIIRS_24H_URL = (
        "https://firms.modaps.eosdis.nasa.gov/data/active_fire/suomi-npp-viirs-c2/csv/SUOMI_VIIRS_C2_Global_24h.csv"
    )
    OPEN_MODIS_24H_URL = (
        "https://firms.modaps.eosdis.nasa.gov/data/active_fire/modis-c6.1/csv/MODIS_C6_1_Global_24h.csv"
    )

    def __init__(self, client, settings: Settings) -> None:
        super().__init__(client)
        self.settings = settings

    @staticmethod
    def _parse_acq_datetime(acq_date: str, acq_time: str) -> datetime:
        try:
            padded = acq_time.strip().zfill(4)
            return datetime.strptime(f"{acq_date.strip()} {padded}", "%Y-%m-%d %H%M").replace(tzinfo=timezone.utc)
        except Exception:
            return datetime.now(timezone.utc)

    async def _stream_csv_lines(self, url: str, max_lines: int = 12000, timeout_sec: float = 18.0) -> list[str]:
        """Stream FIRMS CSV up to max_lines to prevent multi-megabyte stalls."""
        lines: list[str] = []
        async with self.client.stream(
            "GET",
            url,
            headers={"User-Agent": "WorldPulse/1.0 (https://worldpulse.local)"},
            timeout=timeout_sec,
        ) as resp:
            resp.raise_for_status()
            async for line in resp.aiter_lines():
                if line.strip():
                    lines.append(line)
                    if len(lines) >= max_lines:
                        break
        return lines

    async def fetch(self) -> tuple[list[NormalizedEvent], LayerStatus]:
        t0 = time.monotonic()
        candidates: list[tuple[str, str]] = []
        if self.settings.nasa_firms_map_key:
            candidates.append(
                (
                    f"https://firms.modaps.eosdis.nasa.gov/api/area/csv/{self.settings.nasa_firms_map_key}/VIIRS_SNPP_NRT/world/1",
                    "NASA FIRMS API (VIIRS SNPP NRT)",
                )
            )
        candidates.extend(
            [
                (self.OPEN_MODIS_24H_URL, "NASA FIRMS Open 24h Feed (MODIS C6.1)"),
                (self.OPEN_NOAA20_VIIRS_24H_URL, "NASA FIRMS Open 24h Feed (VIIRS NOAA-20 C2)"),
                (self.OPEN_SUOMI_VIIRS_24H_URL, "NASA FIRMS Open 24h Feed (VIIRS Suomi-NPP C2)"),
            ]
        )

        csv_lines: list[str] = []
        source_label = self.provider_name
        last_err: Optional[Exception] = None
        for url, label in candidates:
            try:
                lines = await self._stream_csv_lines(url, max_lines=12000, timeout_sec=18.0)
                if len(lines) > 1:
                    csv_lines = lines
                    source_label = label
                    break
            except Exception as exc:
                last_err = exc
                continue

        if len(csv_lines) <= 1 and last_err is not None:
            raise last_err

        latency = int((time.monotonic() - t0) * 1000)
        reader = csv.DictReader(csv_lines)

        parsed: list[tuple[float, NormalizedEvent]] = []
        newest_ts: Optional[datetime] = None

        for idx, row in enumerate(reader):
            try:
                lat = float(row["latitude"])
                lon = float(row["longitude"])
            except (KeyError, TypeError, ValueError):
                continue

            if not (-90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0):
                continue

            frp_raw = row.get("frp")
            frp = float(frp_raw) if frp_raw not in (None, "") else 0.0
            bright = row.get("bright_ti4") or row.get("brightness")
            bright_val = float(bright) if bright not in (None, "") else None
            conf = str(row.get("confidence") or "nominal")
            sat = str(row.get("satellite") or "Suomi-NPP")
            acq_date = row.get("acq_date") or ""
            acq_time = row.get("acq_time") or "0000"
            ts = self._parse_acq_datetime(acq_date, acq_time)
            if newest_ts is None or ts > newest_ts:
                newest_ts = ts

            sev = min(1.0, max(0.2, frp / 120.0))
            ev = NormalizedEvent(
                id=f"firms_{lat:.4f}_{lon:.4f}_{acq_date}_{acq_time}_{idx}",
                layer=self.layer_id,
                category=self.category,
                title=f"Thermal Anomaly ({sat})",
                subtitle=f"FRP {frp:.1f} MW · Confidence: {conf} · Satellite detection",
                lat=lat,
                lon=lon,
                timestamp=ts,
                severity=sev,
                magnitude=frp,
                provider=source_label,
                freshness="live",
                verified=False,
                verification_note="Satellite thermal infrared anomaly detection — NOT a confirmed wildfire perimeter.",
                source_url=self.provider_url,
                metrics={
                    "detection_type": "Satellite Thermal Anomaly",
                    "frp_mw": frp,
                    "brightness_k": bright_val,
                    "confidence": conf,
                    "satellite": sat,
                    "day_night": row.get("daynight"),
                    "scan_km": row.get("scan"),
                    "track_km": row.get("track"),
                },
            )
            parsed.append((frp, ev))

        # Sort by Fire Radiative Power so highest-intensity thermal anomalies stay prioritized under LOD caps
        parsed.sort(key=lambda item: item[0], reverse=True)
        total_count = len(parsed)
        events = [item[1] for item in parsed[:3500]]

        status = self.build_status(
            status="live",
            record_count=len(events),
            data_timestamp=newest_ts or datetime.now(timezone.utc),
            latency_ms=latency,
        )
        status.provider = source_label
        status.total_available = total_count
        return events, status
