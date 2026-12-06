"""Maritime AIS (Fintraffic Digitraffic) and Global Ocean Buoys (NOAA NDBC) adapters."""

from __future__ import annotations

import time
from datetime import datetime, timezone
from typing import Optional

from app.adapters.base import BaseProviderAdapter
from app.models.event import LayerCategory, LayerId, LayerStatus, NormalizedEvent


class DigitrafficMaritimeAdapter(BaseProviderAdapter):
    layer_id = LayerId.MARITIME_AIS
    layer_name = "Maritime Vessels (AIS)"
    category = LayerCategory.MARITIME
    provider_name = "Fintraffic Digitraffic Marine AIS"
    provider_url = "https://www.digitraffic.fi/en/marine-traffic/"
    coverage_note = (
        "Live terrestrial AIS vessel tracking limited to Baltic Sea / Nordic waters. "
        "Note: Global free AISStream.io is sunsetting Dec 31, 2026 with new signups closed."
    )
    license_note = "CC BY 4.0 (Fintraffic / Digitraffic — Open Data, no API key required)"
    update_interval_sec = 120

    LOCATIONS_URL = "https://meri.digitraffic.fi/api/ais/v1/locations"

    async def fetch(self) -> tuple[list[NormalizedEvent], LayerStatus]:
        t0 = time.monotonic()
        resp = await self._request_with_retry(
            "GET",
            self.LOCATIONS_URL,
            headers={
                "Digitraffic-User": "WorldPulse/1.0",
                "Accept-Encoding": "gzip",
                "Accept": "application/json",
            },
            timeout=20.0,
        )
        latency = int((time.monotonic() - t0) * 1000)
        payload = resp.json()
        features = payload.get("features") or []

        data_updated_str = payload.get("dataUpdatedTime")
        snap_ts = datetime.now(timezone.utc)
        if data_updated_str:
            try:
                snap_ts = datetime.fromisoformat(data_updated_str.replace("Z", "+00:00"))
            except ValueError:
                pass

        events: list[NormalizedEvent] = []
        for feat in features:
            geom = feat.get("geometry") or {}
            coords = geom.get("coordinates") or []
            props = feat.get("properties") or {}
            if len(coords) < 2:
                continue

            lon, lat = float(coords[0]), float(coords[1])
            if not (-90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0):
                continue

            mmsi = feat.get("mmsi") or props.get("mmsi")
            sog = props.get("sog")  # knots
            cog = props.get("cog")
            heading = props.get("heading")
            if heading == 511:
                heading = cog

            vel_kmh = round(float(sog) * 1.852, 1) if sog is not None else None
            ts_ext = props.get("timestampExternal")
            ts = snap_ts
            if isinstance(ts_ext, (int, float)) and ts_ext > 1_000_000_000_000:
                ts = datetime.fromtimestamp(ts_ext / 1000.0, tz=timezone.utc)

            # Prioritize moving vessels first
            is_moving = sog is not None and float(sog) > 0.5
            sev = min(0.85, 0.25 + (float(sog or 0.0) / 30.0)) if is_moving else 0.15

            events.append(
                NormalizedEvent(
                    id=f"ais_{mmsi}",
                    layer=self.layer_id,
                    category=self.category,
                    title=f"Vessel MMSI {mmsi}",
                    subtitle=f"{sog:.1f} kn · Heading {int(heading)}°" if sog is not None and heading is not None else "Anchored / Moored",
                    lat=lat,
                    lon=lon,
                    timestamp=ts,
                    severity=sev,
                    heading=float(heading) if heading is not None else None,
                    velocity_kmh=vel_kmh,
                    provider=self.provider_name,
                    freshness="live",
                    verified=True,
                    source_url=f"https://www.marinetraffic.com/en/ais/details/ships/mmsi:{mmsi}",
                    region="Baltic / Nordic Waters",
                    metrics={
                        "mmsi": mmsi,
                        "sog_knots": sog,
                        "cog_deg": cog,
                        "heading_deg": heading,
                        "nav_status": props.get("navStat"),
                    },
                )
            )

        events.sort(key=lambda e: e.velocity_kmh or 0.0, reverse=True)
        total = len(events)
        events = events[:1500]

        status = self.build_status(
            status="live",
            record_count=len(events),
            data_timestamp=snap_ts,
            latency_ms=latency,
        )
        status.total_available = total
        return events, status


class NOAANDBCBuoyAdapter(BaseProviderAdapter):
    layer_id = LayerId.OCEAN_BUOYS
    layer_name = "Ocean & Marine Buoys"
    category = LayerCategory.MARITIME
    provider_name = "NOAA National Data Buoy Center"
    provider_url = "https://www.ndbc.noaa.gov/"
    coverage_note = "Global moored buoys & coastal marine stations reporting live wave height, sea temp, and wind."
    license_note = "Public Domain (U.S. NOAA)"
    update_interval_sec = 300

    LATEST_OBS_URL = "https://www.ndbc.noaa.gov/data/latest_obs/latest_obs.txt"

    @staticmethod
    def _opt_float(val: str) -> Optional[float]:
        if val in ("MM", "999", "999.0", "99.0", ""):
            return None
        try:
            return float(val)
        except ValueError:
            return None

    async def fetch(self) -> tuple[list[NormalizedEvent], LayerStatus]:
        t0 = time.monotonic()
        resp = await self._request_with_retry("GET", self.LATEST_OBS_URL, timeout=18.0)
        latency = int((time.monotonic() - t0) * 1000)

        events: list[NormalizedEvent] = []
        newest_ts: Optional[datetime] = None

        for line in resp.text.splitlines():
            if not line or line.startswith("#"):
                continue
            parts = line.split()
            if len(parts) < 18:
                continue
            stn = parts[0]
            try:
                lat = float(parts[1])
                lon = float(parts[2])
                yr, mo, dy, hr, mn = int(parts[3]), int(parts[4]), int(parts[5]), int(parts[6]), int(parts[7])
                ts = datetime(yr, mo, dy, hr, mn, tzinfo=timezone.utc)
            except ValueError:
                continue

            if newest_ts is None or ts > newest_ts:
                newest_ts = ts

            wdir = self._opt_float(parts[8])
            wspd = self._opt_float(parts[9])  # m/s
            wvht = self._opt_float(parts[11]) # wave height m
            pres = self._opt_float(parts[15]) # hPa
            atmp = self._opt_float(parts[17]) # C
            wtmp = self._opt_float(parts[18]) if len(parts) > 18 else None

            wind_kmh = round(wspd * 3.6, 1) if wspd is not None else None
            sev = min(1.0, max(0.15, ((wvht or 1.0) / 7.0)))

            summary_bits = []
            if wvht is not None:
                summary_bits.append(f"Waves {wvht:.1f}m")
            if wind_kmh is not None:
                summary_bits.append(f"Wind {wind_kmh:.0f} km/h")
            if wtmp is not None:
                summary_bits.append(f"Sea {wtmp:.1f}°C")

            events.append(
                NormalizedEvent(
                    id=f"ndbc_{stn}",
                    layer=self.layer_id,
                    category=self.category,
                    title=f"Buoy {stn}",
                    subtitle=" · ".join(summary_bits) if summary_bits else "Marine telemetry active",
                    lat=lat,
                    lon=lon,
                    timestamp=ts,
                    severity=sev,
                    heading=wdir,
                    velocity_kmh=wind_kmh,
                    provider=self.provider_name,
                    freshness="live",
                    verified=True,
                    source_url=f"https://www.ndbc.noaa.gov/station_page.php?station={stn}",
                    metrics={
                        "station_id": stn,
                        "wave_height_m": wvht,
                        "wind_speed_kmh": wind_kmh,
                        "wind_dir_deg": wdir,
                        "sea_temp_c": wtmp,
                        "air_temp_c": atmp,
                        "pressure_hpa": pres,
                    },
                )
            )

        total = len(events)
        events = events[:1000]
        status = self.build_status(
            status="live",
            record_count=len(events),
            data_timestamp=newest_ts or datetime.now(timezone.utc),
            latency_ms=latency,
        )
        status.total_available = total
        return events, status
