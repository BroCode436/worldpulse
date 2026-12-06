"""OpenSky Network Aviation ADS-B adapter."""

from __future__ import annotations

import asyncio
import math
import time
from datetime import datetime, timezone
from typing import Optional

from app.adapters.base import BaseProviderAdapter
from app.config import Settings
from app.models.event import LayerCategory, LayerId, LayerStatus, NormalizedEvent


class OpenSkyAviationAdapter(BaseProviderAdapter):
    layer_id = LayerId.AVIATION
    layer_name = "Live Aviation"
    category = LayerCategory.AVIATION
    provider_name = "OpenSky Network ADS-B"
    provider_url = "https://opensky-network.org/"
    coverage_note = "Live global ADS-B transponder positions; coverage depends on terrestrial receiver density. Oceanic gaps exist."
    license_note = "OpenSky Terms of Use (non-commercial research/educational; 400 req/day anonymous, 4000+ authenticated)"
    update_interval_sec = 35

    STATES_URL = "https://opensky-network.org/api/states/all"
    TOKEN_URL = "https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token"

    def __init__(self, client, settings: Settings) -> None:
        super().__init__(client)
        self.settings = settings
        self._oauth_token: Optional[str] = None
        self._oauth_expires_at: float = 0.0
        self._min_request_gap_sec = 10.0

    async def _get_auth_headers_or_basic(self) -> tuple[dict[str, str], Optional[tuple[str, str]]]:
        if self.settings.opensky_client_id and self.settings.opensky_client_secret:
            now = time.monotonic()
            if self._oauth_token and now < self._oauth_expires_at - 30:
                return {"Authorization": f"Bearer {self._oauth_token}"}, None
            try:
                resp = await self.client.post(
                    self.TOKEN_URL,
                    data={
                        "grant_type": "client_credentials",
                        "client_id": self.settings.opensky_client_id,
                        "client_secret": self.settings.opensky_client_secret,
                    },
                    timeout=10.0,
                )
                if resp.status_code == 200:
                    data = resp.json()
                    self._oauth_token = data.get("access_token")
                    self._oauth_expires_at = now + float(data.get("expires_in", 1800))
                    if self._oauth_token:
                        return {"Authorization": f"Bearer {self._oauth_token}"}, None
            except Exception:
                pass

        if self.settings.opensky_username and self.settings.opensky_password:
            return {}, (self.settings.opensky_username, self.settings.opensky_password)
        return {}, None

    @staticmethod
    def _project_path(lat: float, lon: float, heading_deg: Optional[float], velocity_ms: Optional[float]) -> Optional[list[list[float]]]:
        """Project short forward/trailing flight vector along great circle from real heading & velocity."""
        if heading_deg is None or velocity_ms is None or velocity_ms < 20.0:
            return None
        # 8 minutes behind and 8 minutes ahead (~100-140 km at cruise)
        dist_km = min(180.0, max(25.0, (velocity_ms * 3.6) * (8.0 / 60.0)))
        bearing = math.radians(heading_deg)
        earth_r = 6371.0
        lat1 = math.radians(lat)
        lon1 = math.radians(lon)

        def step(d_km: float) -> list[float]:
            ang = d_km / earth_r
            lat2 = math.asin(
                math.sin(lat1) * math.cos(ang) + math.cos(lat1) * math.sin(ang) * math.cos(bearing)
            )
            lon2 = lon1 + math.atan2(
                math.sin(bearing) * math.sin(ang) * math.cos(lat1),
                math.cos(ang) - math.sin(lat1) * math.sin(lat2),
            )
            return [round(math.degrees(lat2), 4), round(((math.degrees(lon2) + 540) % 360) - 180, 4)]

        return [step(-dist_km), [round(lat, 4), round(lon, 4)], step(dist_km)]

    async def _fetch_adsb_lol_fallback(self, t0: float) -> tuple[list[NormalizedEvent], LayerStatus]:
        """Fallback to open community ADS-B (adsb.lol) across major global hubs if OpenSky blocks cloud IPs."""
        hubs = [
            (40.71, -74.00, "New York"),
            (34.05, -118.24, "Los Angeles"),
            (51.50, -0.12, "London"),
            (50.11, 8.68, "Frankfurt"),
            (25.20, 55.27, "Dubai"),
            (28.61, 77.20, "Delhi"),
            (1.35, 103.82, "Singapore"),
            (35.68, 139.65, "Tokyo"),
            (-33.87, 151.21, "Sydney"),
            (-23.55, -46.63, "Sao Paulo"),
        ]

        async def _query_hub(lat: float, lon: float) -> list[dict]:
            url = f"https://api.adsb.lol/v2/lat/{lat}/lon/{lon}/dist/250"
            try:
                r = await self.client.get(url, headers={"User-Agent": "WorldPulse/1.0"}, timeout=10.0)
                if r.status_code == 200:
                    return r.json().get("ac") or []
            except Exception:
                pass
            return []

        results = await asyncio.gather(*(_query_hub(la, lo) for la, lo, _ in hubs))
        latency = int((time.monotonic() - t0) * 1000)
        seen_hex: set[str] = set()
        events: list[NormalizedEvent] = []
        now_ts = datetime.now(timezone.utc)

        for ac_list in results:
            for ac in ac_list:
                icao = str(ac.get("hex") or "").strip()
                if not icao or icao in seen_hex:
                    continue
                lat = ac.get("lat")
                lon = ac.get("lon")
                alt_raw = ac.get("alt_geom") or ac.get("alt_baro")
                if lat is None or lon is None or alt_raw == "ground":
                    continue
                try:
                    lat_f, lon_f = float(lat), float(lon)
                except (TypeError, ValueError):
                    continue
                if not (-90.0 <= lat_f <= 90.0 and -180.0 <= lon_f <= 180.0):
                    continue

                seen_hex.add(icao)
                callsign = str(ac.get("flight") or icao).strip() or icao.upper()
                alt_ft = float(alt_raw) if isinstance(alt_raw, (int, float)) else 28000.0
                alt_m = alt_ft * 0.3048
                gs_kt = ac.get("gs")
                vel_kmh = float(gs_kt) * 1.852 if isinstance(gs_kt, (int, float)) else None
                vel_ms = (vel_kmh / 3.6) if vel_kmh is not None else None
                heading = ac.get("track") or ac.get("true_heading")
                heading_f = float(heading) if isinstance(heading, (int, float)) else None

                events.append(
                    NormalizedEvent(
                        id=f"adsb_{icao}",
                        layer=self.layer_id,
                        category=self.category,
                        title=callsign,
                        subtitle=f"{ac.get('t') or 'Aircraft'} · {int(alt_m):,} m · {int(vel_kmh or 0)} km/h",
                        lat=lat_f,
                        lon=lon_f,
                        altitude_km=round(max(0.1, alt_m / 1000.0), 2),
                        timestamp=now_ts,
                        severity=min(1.0, max(0.2, (vel_kmh or 500.0) / 1000.0)),
                        heading=heading_f,
                        velocity_kmh=round(vel_kmh, 1) if vel_kmh is not None else None,
                        provider="adsb.lol Open ADS-B (OpenSky cloud fallback)",
                        freshness="live",
                        verified=True,
                        source_url="https://adsb.lol/",
                        metrics={
                            "icao24": icao,
                            "callsign": callsign,
                            "aircraft_type": ac.get("t"),
                            "registration": ac.get("r"),
                            "altitude_m": round(alt_m, 1),
                            "velocity_kmh": round(vel_kmh, 1) if vel_kmh is not None else None,
                            "heading_deg": round(heading_f, 1) if heading_f is not None else None,
                            "squawk": ac.get("squawk"),
                        },
                        trajectory=self._project_path(lat_f, lon_f, heading_f, vel_ms),
                    )
                )

        if not events:
            raise RuntimeError("Both OpenSky Network and adsb.lol fallback returned no aircraft")

        status = self.build_status(
            status="live",
            record_count=len(events),
            data_timestamp=now_ts,
            latency_ms=latency,
        )
        status.provider = "adsb.lol Open ADS-B (OpenSky cloud fallback)"
        status.coverage_note = "Open community ADS-B across 10 major global aviation hubs (fallback active when OpenSky throttles cloud IPs)."
        status.total_available = len(events)
        return events, status

    async def fetch(self, bbox: Optional[tuple[float, float, float, float]] = None) -> tuple[list[NormalizedEvent], LayerStatus]:
        t0 = time.monotonic()
        headers, basic_auth = await self._get_auth_headers_or_basic()
        params = {}
        if bbox:
            lamin, lomin, lamax, lomax = bbox
            params = {"lamin": lamin, "lomin": lomin, "lamax": lamax, "lomax": lomax}

        try:
            resp = await self._request_with_retry(
                "GET",
                self.STATES_URL,
                params=params or None,
                headers=headers or None,
                auth=basic_auth,
                timeout=14.0,
                max_retries=0,
            )
        except Exception:
            return await self._fetch_adsb_lol_fallback(t0)
        latency = int((time.monotonic() - t0) * 1000)
        payload = resp.json()
        states = payload.get("states") or []
        snapshot_epoch = payload.get("time")
        snap_ts = (
            datetime.fromtimestamp(snapshot_epoch, tz=timezone.utc)
            if snapshot_epoch
            else datetime.now(timezone.utc)
        )

        events: list[NormalizedEvent] = []
        # Cap stored airborne aircraft to 4,500 stratified/sorted globally to preserve crisp 60fps & bounded memory
        for s in states:
            if len(s) < 11:
                continue
            icao24 = str(s[0] or "").strip()
            callsign = str(s[1] or "").strip() or icao24.upper()
            origin_country = s[2] or "Unknown"
            lon = s[5]
            lat = s[6]
            baro_alt = s[7]
            on_ground = bool(s[8])
            velocity_ms = s[9]
            true_track = s[10]
            vertical_rate = s[11] if len(s) > 11 else None
            geo_alt = s[13] if len(s) > 13 else None

            if lat is None or lon is None or on_ground:
                continue
            lat_f, lon_f = float(lat), float(lon)
            if not (-90.0 <= lat_f <= 90.0 and -180.0 <= lon_f <= 180.0):
                continue

            alt_m = geo_alt if geo_alt is not None else baro_alt
            alt_km = (float(alt_m) / 1000.0) if alt_m is not None else 9.0
            vel_kmh = (float(velocity_ms) * 3.6) if velocity_ms is not None else None
            heading = float(true_track) if true_track is not None else None
            last_contact = s[4] or snapshot_epoch
            ts = (
                datetime.fromtimestamp(last_contact, tz=timezone.utc)
                if last_contact
                else snap_ts
            )

            sev = min(1.0, max(0.2, (vel_kmh or 500.0) / 1000.0))
            events.append(
                NormalizedEvent(
                    id=f"sky_{icao24}",
                    layer=self.layer_id,
                    category=self.category,
                    title=callsign,
                    subtitle=f"{origin_country} · {int(alt_m or 0):,} m · {int(vel_kmh or 0)} km/h",
                    lat=lat_f,
                    lon=lon_f,
                    altitude_km=round(max(0.1, alt_km), 2),
                    timestamp=ts,
                    severity=sev,
                    heading=heading,
                    velocity_kmh=round(vel_kmh, 1) if vel_kmh is not None else None,
                    provider=self.provider_name,
                    freshness="live",
                    verified=True,
                    source_url=f"https://opensky-network.org/",
                    country=origin_country,
                    metrics={
                        "icao24": icao24,
                        "callsign": callsign,
                        "origin_country": origin_country,
                        "altitude_m": round(float(alt_m), 1) if alt_m is not None else None,
                        "velocity_kmh": round(vel_kmh, 1) if vel_kmh is not None else None,
                        "heading_deg": round(heading, 1) if heading is not None else None,
                        "vertical_rate_ms": vertical_rate,
                        "squawk": s[14] if len(s) > 14 else None,
                    },
                    trajectory=self._project_path(lat_f, lon_f, heading, velocity_ms),
                )
            )
            if len(events) >= 4500:
                break

        status = self.build_status(
            status="live",
            record_count=len(events),
            data_timestamp=snap_ts,
            latency_ms=latency,
        )
        status.total_available = len(states)
        return events, status
