"""Configuration management for WorldPulse backend."""

from functools import lru_cache
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Application settings loaded from environment variables or .env."""

    model_config = SettingsConfigDict(
        env_file=(".env", "../.env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    worldpulse_host: str = "0.0.0.0"
    worldpulse_port: int = 8000
    worldpulse_cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"
    worldpulse_log_level: str = "INFO"

    # Optional Redis & PostgreSQL+PostGIS URLs (graceful fallback to SQLite + memory)
    redis_url: str = ""
    database_url: str = ""

    # Ingestion intervals (seconds)
    refresh_interval_earthquakes: int = 120
    refresh_interval_weather: int = 600
    refresh_interval_aviation: int = 35
    refresh_interval_fires: int = 600
    refresh_interval_gdelt: int = 300
    refresh_interval_maritime: int = 120
    refresh_interval_space: int = 15
    refresh_interval_eonet: int = 600

    # Optional provider credentials
    nasa_firms_map_key: str = ""
    opensky_client_id: str = ""
    opensky_client_secret: str = ""
    opensky_username: str = ""
    opensky_password: str = ""
    maritime_ais_provider: str = "digitraffic"
    vessel_api_key: str = ""

    @property
    def cors_origins_list(self) -> list[str]:
        return [o.strip() for o in self.worldpulse_cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
