"""ISS live orbital position + ground track and NOAA SWPC Space Weather adapters."""

from __future__ import annotations

import time
from datetime import datetime, timezone
from typing import Optional

from app.adapters.base import BaseProviderAdapter
from app.models.event import LayerCategory, LayerId, LayerStatus, NormalizedEvent, SpaceWeatherSummary


class ISSTrackerAdapter(BaseProviderAdapter):
    layer_id = LayerId.ISS_ORBIT
    layer_name = "ISS Live Orbit"
    category = LayerCategory.SPACE
    provider_name = "WhereTheISS.at (NORAD 25544)"
    provider_url = "https://wheretheiss.at/"
    coverage_note = "Real-time International Space Station orbital state vector & ±45 min predicted ground track."
    license_note = "Public API (WhereTheISS.at / Celestrak TLE)"
    update_interval_sec = 15

    ISS_URL = "https://api.wheretheiss.at/v1/satellites/25544"
    POSITIONS_URL = "https://api.wheretheiss.at/v1/satellites/25544/positions"

    def __init__(self, client) -> None:
        super().__init__(client)
        self._cached_track: list[list[float]] = []
        self._last_track_ts: float = 0.0

    async def fetch(self) -> tuple[list[NormalizedEvent], LayerStatus]:
        t0 = time.monotonic()
        resp = await self._request_with_retry("GET", self.ISS_URL, timeout=10.0)
        latency = int((time.monotonic() - t0) * 1000)
        d = resp.json()

        lat = float(d["latitude"])
        lon = float(d["longitude"])
        alt_km = float(d["altitude"])
        vel_kmh = float(d["velocity"])
        ts_epoch = int(d.get("timestamp", time.time()))
        ts = datetime.fromtimestamp(ts_epoch, tz=timezone.utc)

        # Refresh predicted 90-minute orbital ground track every 3 minutes
        now_mono = time.monotonic()
        if not self._cached_track or (now_mono - self._last_track_ts) > 180:
            try:
                timestamps = ",".join(str(ts_epoch + offset) for offset in range(-1800, 2701, 180))
                track_resp = await self._request_with_retry(
                    "GET",
                    self.POSITIONS_URL,
                    params={"timestamps": timestamps},
                    timeout=10.0,
                    max_retries=1,
                )
                track_points = track_resp.json()
                self._cached_track = [
                    [round(float(p["latitude"]), 3), round(float(p["longitude"]), 3), round(float(p["altitude"]), 1)]
                    for p in track_points
                    if "latitude" in p and "longitude" in p
                ]
                self._last_track_ts = now_mono
            except Exception:
                pass

        event = NormalizedEvent(
            id="iss_25544",
            layer=self.layer_id,
            category=self.category,
            title="International Space Station (ISS)",
            subtitle=f"Alt {alt_km:.1f} km · {vel_kmh:,.0f} km/h · {d.get('visibility', 'orbit')}",
            lat=lat,
            lon=lon,
            altitude_km=round(alt_km, 2),
            timestamp=ts,
            severity=0.9,
            velocity_kmh=round(vel_kmh, 1),
            provider=self.provider_name,
            freshness="live",
            verified=True,
            source_url="https://www.nasa.gov/international-space-station/",
            metrics={
                "norad_id": 25544,
                "altitude_km": round(alt_km, 2),
                "velocity_kmh": round(vel_kmh, 1),
                "visibility": d.get("visibility"),
                "footprint_km": round(float(d.get("footprint", 0)), 1),
                "solar_lat": round(float(d.get("solar_lat", 0)), 2),
                "solar_lon": round(float(d.get("solar_lon", 0)), 2),
            },
            trajectory=self._cached_track or None,
        )

        status = self.build_status(
            status="live",
            record_count=1,
            data_timestamp=ts,
            latency_ms=latency,
        )
        return [event], status


class NOAASpaceWeatherAdapter(BaseProviderAdapter):
    layer_id = LayerId.SPACE_WEATHER
    layer_name = "Space Weather & Solar"
    category = LayerCategory.SPACE
    provider_name = "NOAA Space Weather Prediction Center"
    provider_url = "https://www.swpc.noaa.gov/"
    coverage_note = "Planetary Kp geomagnetic index (1-min) & 10.7cm solar radio flux; mapped to auroral oval indicators."
    license_note = "Public Domain (NOAA SWPC)"
    update_interval_sec = 300

    KP_URL = "https://services.swpc.noaa.gov/json/planetary_k_index_1m.json"
    FLUX_URL = "https://services.swpc.noaa.gov/products/summary/10cm-flux.json"

    @staticmethod
    def _kp_scale(kp: float) -> str:
        if kp >= 9:
            return "G5 Extreme Storm"
        if kp >= 8:
            return "G4 Severe Storm"
        if kp >= 7:
            return "G3 Strong Storm"
        if kp >= 6:
            return "G2 Moderate Storm"
        if kp >= 5:
            return "G1 Minor Storm"
        if kp >= 4:
            return "Active Geomagnetic"
        return "Quiet"

    async def fetch(self) -> tuple[list[NormalizedEvent], LayerStatus]:
        events, status, _ = await self.fetch_with_summary()
        return events, status

    async def fetch_with_summary(self) -> tuple[list[NormalizedEvent], LayerStatus, SpaceWeatherSummary]:
        t0 = time.monotonic()
        kp_resp = await self._request_with_retry("GET", self.KP_URL, timeout=12.0)
        flux_resp = await self._request_with_retry("GET", self.FLUX_URL, timeout=12.0)
        latency = int((time.monotonic() - t0) * 1000)

        kp_data = kp_resp.json()
        latest_kp = kp_data[-1] if kp_data else {}
        kp_val = float(latest_kp.get("estimated_kp") or latest_kp.get("kp_index") or 0.0)
        kp_ts_str = latest_kp.get("time_tag")
        kp_ts = datetime.now(timezone.utc)
        if kp_ts_str:
            try:
                kp_ts = datetime.fromisoformat(kp_ts_str).replace(tzinfo=timezone.utc)
            except ValueError:
                pass

        flux_data = flux_resp.json()
        latest_flux = flux_data[-1] if flux_data else {}
        flux_val: Optional[float] = None
        flux_ts: Optional[datetime] = None
        if "Flux" in latest_flux or "flux" in latest_flux:
            flux_val = float(latest_flux.get("Flux") or latest_flux.get("flux"))
        if latest_flux.get("TimeStamp") or latest_flux.get("time_tag"):
            raw_ft = latest_flux.get("TimeStamp") or latest_flux.get("time_tag")
            try:
                flux_ts = datetime.fromisoformat(str(raw_ft).replace(" ", "T")).replace(tzinfo=timezone.utc)
            except ValueError:
                pass

        scale = self._kp_scale(kp_val)
        sev = min(1.0, max(0.2, kp_val / 8.0))

        # Place representative geomagnetic observatory indicators at high-latitude auroral ovals (North & South)
        observatories = [
            ("Tromsø Auroral Oval", "NO", 69.6492, 18.9553),
            ("Fairbanks Geomagnetic", "US", 64.8378, -147.7164),
            ("South Magnetic Pole Zone", "AQ", -66.28, 110.52),
        ]
        events = [
            NormalizedEvent(
                id=f"swpc_{idx}",
                layer=self.layer_id,
                category=self.category,
                title=f"{name} · Kp {kp_val:.1f} ({scale})",
                subtitle=f"Solar 10.7cm Flux: {int(flux_val)} sfu" if flux_val is not None else scale,
                lat=lat,
                lon=lon,
                altitude_km=120.0,
                timestamp=kp_ts,
                severity=sev,
                magnitude=kp_val,
                provider=self.provider_name,
                freshness="live",
                verified=True,
                source_url=self.provider_url,
                country=cc,
                metrics={
                    "kp_index": kp_val,
                    "geomagnetic_scale": scale,
                    "solar_flux_10cm_sfu": flux_val,
                },
            )
            for idx, (name, cc, lat, lon) in enumerate(observatories)
        ]

        summary = SpaceWeatherSummary(
            kp_index=round(kp_val, 2),
            kp_timestamp=kp_ts,
            solar_flux_10cm=flux_val,
            solar_flux_timestamp=flux_ts,
            geomagnetic_scale=scale,
            provider=self.provider_name,
            last_updated=datetime.now(timezone.utc),
            status="live",
        )
        status = self.build_status(
            status="live",
            record_count=len(events),
            data_timestamp=kp_ts,
            latency_ms=latency,
        )
        return events, status, summary
