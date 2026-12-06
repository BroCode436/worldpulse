# WorldPulse API Providers, Licensing & Transparency Guide

WorldPulse integrates **13 real-world telemetry layers** through modular backend adapters (`backend/app/adapters/`). No telemetry data is fabricated.

| Layer | Provider | Auth Required | Update Interval | Historical Support | License / Usage Terms |
| --- | --- | --- | --- | --- | --- |
| Earthquakes | USGS Earthquake Hazards Program (`all_day.geojson` + FDSN) | No | 120s | Yes (USGS FDSN Catalog) | Public Domain (US Government) |
| Global Weather | Open-Meteo Forecast API | No (Free Non-Commercial) | 600s | Local snapshots (+ Open-Meteo Archive) | CC BY 4.0; commercial license required for commercial use |
| Air Quality | Open-Meteo Air Quality (Copernicus CAMS) | No (Free Non-Commercial) | 900s | Local snapshots | CC BY 4.0 |
| Severe Warnings | NOAA National Weather Service (`api.weather.gov`) | No (`User-Agent` header) | 300s | Local snapshots | Public Domain (US & Territories only) |
| Live Aviation | OpenSky Network (`states/all`) | Optional (`OPENSKY_CLIENT_ID` / Basic) | 35s | Local snapshots | Non-commercial research/educational; anonymous 400 req/day, auth 4,000+ req/day |
| Thermal Detections | NASA FIRMS (VIIRS Suomi-NPP / MODIS) | Optional (`NASA_FIRMS_MAP_KEY`) | 600s | Local snapshots | Public Domain (NASA EOSDIS); **satellite thermal anomalies, not confirmed fire boundaries** |
| Natural Disasters | NASA EONET v3 | No | 600s | Open events | Public Domain (NASA Earthdata) |
| Volcano Activity | Smithsonian / USGS Weekly Volcanic RSS | No | 1800s | Weekly reports | Public Domain / Attribution |
| Global News | GDELT Project 2.0 (`lastupdate.txt` + 15m ZIP exports) | No | 300s | Yes (15-min archive files) | Open Data (Citation requested); **unverified automated news extraction** |
| Maritime Vessels | Fintraffic Digitraffic Marine AIS | No (`Digitraffic-User` + gzip) | 120s | Local snapshots | CC BY 4.0; **Nordic / Baltic waters coverage only** |
| Ocean Buoys | NOAA National Data Buoy Center (`latest_obs.txt`) | No | 300s | Local snapshots | Public Domain (NOAA) |
| ISS Live Orbit | WhereTheISS.at (NORAD 25544) | No | 15s | Predicted orbital track | Public API |
| Space Weather | NOAA Space Weather Prediction Center (Kp & 10.7cm Flux) | No | 300s | Recent 1-min window | Public Domain (NOAA SWPC) |
| Geocoding | Open-Meteo Geocoding + OSM Nominatim reverse | No | On-demand | — | CC BY 4.0 / ODbL (Nominatim capped at <= 1 req/s) |

## Maritime AIS Investigation Notes

1. **AISStream.io Discontinuation**: AISStream.io is officially shutting down on **December 31, 2026**, and new account registrations / API key generation have been disabled. WorldPulse intentionally does **not** depend on AISStream.io.
2. **Active Open Solution**: WorldPulse integrates **Fintraffic Digitraffic Marine AIS** (CC BY 4.0, no API key required, live REST/GeoJSON) for real Nordic/Baltic vessel positions alongside **NOAA NDBC Marine Buoys** for global ocean weather/wave telemetry.
3. **Commercial Global AIS**: For global terrestrial or satellite AIS (S-AIS), commercial providers such as **VesselAPI**, **Datalastic**, **VesselFinder**, or **MyShipTracking** offer credit-based or subscription APIs (satellite deep-ocean tracking is strictly commercial).
