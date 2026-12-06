"""Geocoding adapter using Open-Meteo Geocoding API with rate-limited Nominatim fallback."""

from __future__ import annotations

import asyncio
import time
from typing import Any

import httpx


class GeocodingService:
    OPEN_METEO_GEO_URL = "https://geocoding-api.open-meteo.com/v1/search"
    NOMINATIM_REVERSE_URL = "https://nominatim.openstreetmap.org/reverse"

    def __init__(self, client: httpx.AsyncClient) -> None:
        self.client = client
        self._cache: dict[str, list[dict[str, Any]]] = {}
        self._last_nominatim_ts: float = 0.0
        self._nominatim_lock = asyncio.Lock()

    async def search(self, query: str, count: int = 8) -> list[dict[str, Any]]:
        q = query.strip()
        if len(q) < 2:
            return []
        cache_key = f"{q.lower()}:{count}"
        if cache_key in self._cache:
            return self._cache[cache_key]

        resp = await self.client.get(
            self.OPEN_METEO_GEO_URL,
            params={"name": q, "count": count, "language": "en", "format": "json"},
            timeout=10.0,
        )
        resp.raise_for_status()
        data = resp.json()
        results = []
        for r in data.get("results") or []:
            results.append(
                {
                    "id": str(r.get("id")),
                    "name": r.get("name"),
                    "country": r.get("country"),
                    "country_code": r.get("country_code"),
                    "admin1": r.get("admin1"),
                    "lat": r.get("latitude"),
                    "lon": r.get("longitude"),
                    "population": r.get("population"),
                    "timezone": r.get("timezone"),
                    "provider": "Open-Meteo Geocoding",
                }
            )
        if len(self._cache) > 500:
            self._cache.clear()
        self._cache[cache_key] = results
        return results

    async def reverse(self, lat: float, lon: float) -> dict[str, Any]:
        """Respects Nominatim's 1 req/s usage policy and caches rounded coordinates."""
        key = f"rev:{round(lat, 2)}:{round(lon, 2)}"
        if key in self._cache:
            return self._cache[key][0]

        async with self._nominatim_lock:
            elapsed = time.monotonic() - self._last_nominatim_ts
            if elapsed < 1.1:
                await asyncio.sleep(1.1 - elapsed)
            self._last_nominatim_ts = time.monotonic()

            try:
                resp = await self.client.get(
                    self.NOMINATIM_REVERSE_URL,
                    params={"lat": f"{lat:.4f}", "lon": f"{lon:.4f}", "format": "jsonv2", "zoom": "10"},
                    headers={"User-Agent": "WorldPulse/1.0 (https://worldpulse.local)"},
                    timeout=8.0,
                )
                if resp.status_code == 200:
                    data = resp.json()
                    addr = data.get("address") or {}
                    info = {
                        "name": addr.get("city") or addr.get("town") or addr.get("state") or addr.get("country") or "Ocean / Remote Region",
                        "country": addr.get("country"),
                        "country_code": (addr.get("country_code") or "").upper() or None,
                        "display_name": data.get("display_name"),
                        "provider": "OpenStreetMap Nominatim",
                    }
                    self._cache[key] = [info]
                    return info
            except Exception:
                pass

        return {"name": f"{lat:.2f}°, {lon:.2f}°", "country": None, "display_name": None, "provider": "Coordinate"}
