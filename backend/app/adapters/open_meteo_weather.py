"""Open-Meteo Weather & Air Quality adapters (live global grid + point queries + archive)."""

from __future__ import annotations

import time
from datetime import datetime, timezone
from typing import Any, Optional

from app.adapters.base import BaseProviderAdapter
from app.models.event import LayerCategory, LayerId, LayerStatus, NormalizedEvent

# Distributed global meteorological observation reference grid (60 representative cities/regions)
GLOBAL_WEATHER_STATIONS: list[tuple[str, str, float, float]] = [
    ("New York", "US", 40.7128, -74.0060),
    ("Los Angeles", "US", 34.0522, -118.2437),
    ("Chicago", "US", 41.8781, -87.6298),
    ("Miami", "US", 25.7617, -80.1918),
    ("Anchorage", "US", 61.2181, -149.9003),
    ("Mexico City", "MX", 19.4326, -99.1332),
    ("Bogota", "CO", 4.7110, -74.0721),
    ("Lima", "PE", -12.0464, -77.0428),
    ("Sao Paulo", "BR", -23.5505, -46.6333),
    ("Buenos Aires", "AR", -34.6037, -58.3816),
    ("Santiago", "CL", -33.4489, -70.6693),
    ("Reykjavik", "IS", 64.1466, -21.9426),
    ("London", "GB", 51.5074, -0.1278),
    ("Paris", "FR", 48.8566, 2.3522),
    ("Madrid", "ES", 40.4168, -3.7038),
    ("Berlin", "DE", 52.5200, 13.4050),
    ("Rome", "IT", 41.9028, 12.4964),
    ("Stockholm", "SE", 59.3293, 18.0686),
    ("Athens", "GR", 37.9838, 23.7275),
    ("Kyiv", "UA", 50.4501, 30.5234),
    ("Istanbul", "TR", 41.0082, 28.9784),
    ("Cairo", "EG", 30.0444, 31.2357),
    ("Casablanca", "MA", 33.5731, -7.5898),
    ("Lagos", "NG", 6.5244, 3.3792),
    ("Nairobi", "KE", -1.2921, 36.8219),
    ("Kinshasa", "CD", -4.4419, 15.2663),
    ("Johannesburg", "ZA", -26.2041, 28.0473),
    ("Riyadh", "SA", 24.7136, 46.6753),
    ("Dubai", "AE", 25.2048, 55.2708),
    ("Tehran", "IR", 35.6892, 51.3890),
    ("Moscow", "RU", 55.7558, 37.6173),
    ("Novosibirsk", "RU", 55.0084, 82.9357),
    ("Tashkent", "UZ", 41.2995, 69.2401),
    ("Karachi", "PK", 24.8607, 67.0011),
    ("New Delhi", "IN", 28.6139, 77.2090),
    ("Mumbai", "IN", 19.0760, 72.8777),
    ("Bengaluru", "IN", 12.9716, 77.5946),
    ("Dhaka", "BD", 23.8103, 90.4125),
    ("Bangkok", "TH", 13.7563, 100.5018),
    ("Singapore", "SG", 1.3521, 103.8198),
    ("Jakarta", "ID", -6.2088, 106.8456),
    ("Manila", "PH", 14.5995, 120.9842),
    ("Beijing", "CN", 39.9042, 116.4074),
    ("Shanghai", "CN", 31.2304, 121.4737),
    ("Hong Kong", "HK", 22.3193, 114.1694),
    ("Taipei", "TW", 25.0330, 121.5654),
    ("Seoul", "KR", 37.5665, 126.9780),
    ("Tokyo", "JP", 35.6762, 139.6503),
    ("Sydney", "AU", -33.8688, 151.2093),
    ("Perth", "AU", -31.9505, 115.8605),
    ("Auckland", "NZ", -36.8485, 174.7633),
    ("Honolulu", "US", 21.3069, -157.8583),
    ("Nuuk", "GL", 64.1814, -51.6941),
    ("Svalbard", "NO", 78.2232, 15.6267),
    ("McMurdo", "AQ", -77.8419, 166.6863),
]

WMO_WEATHER_CODES: dict[int, str] = {
    0: "Clear sky",
    1: "Mainly clear",
    2: "Partly cloudy",
    3: "Overcast",
    45: "Fog",
    48: "Rime fog",
    51: "Light drizzle",
    53: "Moderate drizzle",
    55: "Dense drizzle",
    61: "Slight rain",
    63: "Moderate rain",
    65: "Heavy rain",
    66: "Freezing rain",
    67: "Heavy freezing rain",
    71: "Slight snow",
    73: "Moderate snow",
    75: "Heavy snow",
    77: "Snow grains",
    80: "Rain showers",
    81: "Moderate rain showers",
    82: "Violent rain showers",
    85: "Snow showers",
    86: "Heavy snow showers",
    95: "Thunderstorm",
    96: "Thunderstorm w/ hail",
    99: "Severe thunderstorm w/ hail",
}


class OpenMeteoWeatherAdapter(BaseProviderAdapter):
    layer_id = LayerId.WEATHER
    layer_name = "Global Weather"
    category = LayerCategory.ATMOSPHERE
    provider_name = "Open-Meteo Weather API"
    provider_url = "https://open-meteo.com/"
    coverage_note = "55 global synoptic reference coordinates (batch-queried); click any point on Earth for live local forecast."
    license_note = "CC BY 4.0 (Non-commercial free tier; commercial license required for paid products)"
    update_interval_sec = 600
    has_historical = True

    FORECAST_URL = "https://api.open-meteo.com/v1/forecast"
    ARCHIVE_URL = "https://archive-api.open-meteo.com/v1/archive"

    async def fetch(self) -> tuple[list[NormalizedEvent], LayerStatus]:
        t0 = time.monotonic()
        lats = ",".join(str(s[2]) for s in GLOBAL_WEATHER_STATIONS)
        lons = ",".join(str(s[3]) for s in GLOBAL_WEATHER_STATIONS)

        params = {
            "latitude": lats,
            "longitude": lons,
            "current": "temperature_2m,relative_humidity_2m,precipitation,weather_code,cloud_cover,wind_speed_10m,wind_direction_10m,pressure_msl",
            "wind_speed_unit": "kmh",
        }
        resp = await self._request_with_retry("GET", self.FORECAST_URL, params=params, timeout=20.0)
        latency = int((time.monotonic() - t0) * 1000)
        payload = resp.json()
        items = payload if isinstance(payload, list) else [payload]

        events: list[NormalizedEvent] = []
        newest_ts: Optional[datetime] = None

        for station, entry in zip(GLOBAL_WEATHER_STATIONS, items):
            city, country, lat, lon = station
            cur = entry.get("current") or {}
            temp = cur.get("temperature_2m")
            wind_spd = cur.get("wind_speed_10m")
            wind_dir = cur.get("wind_direction_10m")
            precip = cur.get("precipitation")
            clouds = cur.get("cloud_cover")
            wcode = cur.get("weather_code")
            humidity = cur.get("relative_humidity_2m")
            pressure = cur.get("pressure_msl")
            time_str = cur.get("time")

            ts = datetime.now(timezone.utc)
            if time_str:
                try:
                    ts = datetime.fromisoformat(time_str).replace(tzinfo=timezone.utc)
                except ValueError:
                    pass
            if newest_ts is None or ts > newest_ts:
                newest_ts = ts

            condition = WMO_WEATHER_CODES.get(int(wcode), "Observed") if wcode is not None else "Observed"
            is_severe = (
                (wcode is not None and int(wcode) >= 82)
                or (wind_spd is not None and float(wind_spd) >= 55.0)
                or (precip is not None and float(precip) >= 12.0)
            )
            severity = 0.85 if is_severe else min(0.75, max(0.15, (float(wind_spd or 10.0) / 80.0)))

            events.append(
                NormalizedEvent(
                    id=f"om_wx_{city.lower().replace(' ', '_')}",
                    layer=self.layer_id,
                    category=self.category,
                    title=f"{city} · {temp:.1f}°C · {condition}" if temp is not None else f"{city} · {condition}",
                    subtitle=f"Wind {wind_spd:.0f} km/h · Clouds {clouds}%" if wind_spd is not None else None,
                    lat=lat,
                    lon=lon,
                    timestamp=ts,
                    severity=severity,
                    heading=float(wind_dir) if wind_dir is not None else None,
                    velocity_kmh=float(wind_spd) if wind_spd is not None else None,
                    provider=self.provider_name,
                    freshness="live",
                    verified=True,
                    source_url=self.provider_url,
                    country=country,
                    region=city,
                    metrics={
                        "temperature_c": temp,
                        "wind_speed_kmh": wind_spd,
                        "wind_direction_deg": wind_dir,
                        "precipitation_mm": precip,
                        "cloud_cover_pct": clouds,
                        "humidity_pct": humidity,
                        "pressure_hpa": pressure,
                        "weather_code": wcode,
                        "condition": condition,
                        "severe_indicator": is_severe,
                    },
                )
            )

        status = self.build_status(
            status="live",
            record_count=len(events),
            data_timestamp=newest_ts or datetime.now(timezone.utc),
            latency_ms=latency,
        )
        return events, status

    async def fetch_point(self, lat: float, lon: float) -> dict[str, Any]:
        """Fetch live detailed weather + air quality for any clicked/searched coordinate."""
        params = {
            "latitude": f"{lat:.4f}",
            "longitude": f"{lon:.4f}",
            "current": "temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,weather_code,cloud_cover,wind_speed_10m,wind_direction_10m,pressure_msl",
            "wind_speed_unit": "kmh",
        }
        resp = await self._request_with_retry("GET", self.FORECAST_URL, params=params, timeout=12.0)
        data = resp.json()
        cur = data.get("current") or {}
        wcode = cur.get("weather_code")
        return {
            "provider": self.provider_name,
            "lat": data.get("latitude", lat),
            "lon": data.get("longitude", lon),
            "elevation_m": data.get("elevation"),
            "timestamp": cur.get("time"),
            "temperature_c": cur.get("temperature_2m"),
            "apparent_temperature_c": cur.get("apparent_temperature"),
            "humidity_pct": cur.get("relative_humidity_2m"),
            "precipitation_mm": cur.get("precipitation"),
            "cloud_cover_pct": cur.get("cloud_cover"),
            "wind_speed_kmh": cur.get("wind_speed_10m"),
            "wind_direction_deg": cur.get("wind_direction_10m"),
            "pressure_hpa": cur.get("pressure_msl"),
            "weather_code": wcode,
            "condition": WMO_WEATHER_CODES.get(int(wcode), "Observed") if wcode is not None else "Observed",
        }


class OpenMeteoAirQualityAdapter(BaseProviderAdapter):
    layer_id = LayerId.AIR_QUALITY
    layer_name = "Air Quality"
    category = LayerCategory.ATMOSPHERE
    provider_name = "Open-Meteo Air Quality (CAMS)"
    provider_url = "https://open-meteo.com/en/docs/air-quality-api"
    coverage_note = "55 global synoptic reference points via Copernicus CAMS atmospheric reanalysis."
    license_note = "CC BY 4.0 (Copernicus Atmosphere Monitoring Service)"
    update_interval_sec = 900

    AQ_URL = "https://air-quality-api.open-meteo.com/v1/air-quality"

    async def fetch(self) -> tuple[list[NormalizedEvent], LayerStatus]:
        t0 = time.monotonic()
        lats = ",".join(str(s[2]) for s in GLOBAL_WEATHER_STATIONS)
        lons = ",".join(str(s[3]) for s in GLOBAL_WEATHER_STATIONS)
        params = {
            "latitude": lats,
            "longitude": lons,
            "current": "pm10,pm2_5,us_aqi,european_aqi,ozone",
        }
        resp = await self._request_with_retry("GET", self.AQ_URL, params=params, timeout=20.0)
        latency = int((time.monotonic() - t0) * 1000)
        payload = resp.json()
        items = payload if isinstance(payload, list) else [payload]

        events: list[NormalizedEvent] = []
        newest_ts: Optional[datetime] = None

        for station, entry in zip(GLOBAL_WEATHER_STATIONS, items):
            city, country, lat, lon = station
            cur = entry.get("current") or {}
            us_aqi = cur.get("us_aqi")
            pm25 = cur.get("pm2_5")
            pm10 = cur.get("pm10")
            ozone = cur.get("ozone")
            time_str = cur.get("time")

            ts = datetime.now(timezone.utc)
            if time_str:
                try:
                    ts = datetime.fromisoformat(time_str).replace(tzinfo=timezone.utc)
                except ValueError:
                    pass
            if newest_ts is None or ts > newest_ts:
                newest_ts = ts

            aqi_val = float(us_aqi or 30.0)
            sev = min(1.0, max(0.1, aqi_val / 250.0))

            events.append(
                NormalizedEvent(
                    id=f"om_aq_{city.lower().replace(' ', '_')}",
                    layer=self.layer_id,
                    category=self.category,
                    title=f"{city} · US AQI {int(us_aqi)}" if us_aqi is not None else f"{city} · Air Quality",
                    subtitle=f"PM2.5 {pm25} µg/m³ · PM10 {pm10} µg/m³" if pm25 is not None else None,
                    lat=lat,
                    lon=lon,
                    timestamp=ts,
                    severity=sev,
                    magnitude=aqi_val,
                    provider=self.provider_name,
                    freshness="live",
                    verified=True,
                    source_url=self.provider_url,
                    country=country,
                    region=city,
                    metrics={
                        "us_aqi": us_aqi,
                        "european_aqi": cur.get("european_aqi"),
                        "pm2_5": pm25,
                        "pm10": pm10,
                        "ozone": ozone,
                    },
                )
            )

        status = self.build_status(
            status="live",
            record_count=len(events),
            data_timestamp=newest_ts or datetime.now(timezone.utc),
            latency_ms=latency,
        )
        return events, status
