"""Dual-tier telemetry cache: in-memory spatial index + optional Redis + SQLite/PostGIS persistence."""

from __future__ import annotations

import json
import logging
import sqlite3
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Optional

from app.models.event import LayerId, LayerStatus, NormalizedEvent, SpaceWeatherSummary

logger = logging.getLogger(__name__)


class TelemetryStore:
    """Stores deduplicated normalized events, layer health statuses, and historical snapshots."""

    def __init__(self, redis_url: str = "", database_url: str = "", sqlite_path: str = "worldpulse_cache.db") -> None:
        self.redis_url = redis_url.strip()
        self.database_url = database_url.strip()
        self.sqlite_path = Path(sqlite_path)
        self._redis = None
        self._pg_pool = None
        self._events: dict[LayerId, dict[str, NormalizedEvent]] = {layer: {} for layer in LayerId}
        self._statuses: dict[LayerId, LayerStatus] = {}
        self._space_weather: SpaceWeatherSummary = SpaceWeatherSummary()
        self._init_sqlite()

    def _init_sqlite(self) -> None:
        try:
            conn = sqlite3.connect(self.sqlite_path)
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS event_history (
                    event_id TEXT PRIMARY KEY,
                    layer TEXT NOT NULL,
                    lat REAL NOT NULL,
                    lon REAL NOT NULL,
                    ts_epoch INTEGER NOT NULL,
                    payload_json TEXT NOT NULL
                )
                """
            )
            conn.execute("CREATE INDEX IF NOT EXISTS idx_history_layer_ts ON event_history(layer, ts_epoch)")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_history_geo ON event_history(lat, lon)")
            conn.commit()
            conn.close()
        except Exception as exc:
            logger.warning("SQLite snapshot init failed: %s", exc)

    async def connect(self) -> None:
        if self.redis_url:
            try:
                import redis.asyncio as aioredis
                self._redis = aioredis.from_url(self.redis_url, decode_responses=True)
                await self._redis.ping()
                logger.info("Connected to Redis cache at %s", self.redis_url)
            except Exception as exc:
                logger.warning("Redis unavailable (%s); continuing with in-memory cache", exc)
                self._redis = None

        if self.database_url:
            try:
                import asyncpg
                self._pg_pool = await asyncpg.create_pool(self.database_url, min_size=1, max_size=5)
                async with self._pg_pool.acquire() as conn:
                    await conn.execute("CREATE EXTENSION IF NOT EXISTS postgis;")
                    await conn.execute(
                        """
                        CREATE TABLE IF NOT EXISTS telemetry_events (
                            event_id TEXT PRIMARY KEY,
                            layer TEXT NOT NULL,
                            ts TIMESTAMPTZ NOT NULL,
                            geom GEOGRAPHY(POINT, 4326) NOT NULL,
                            payload JSONB NOT NULL
                        );
                        CREATE INDEX IF NOT EXISTS idx_telemetry_geom ON telemetry_events USING GIST (geom);
                        CREATE INDEX IF NOT EXISTS idx_telemetry_layer_ts ON telemetry_events (layer, ts DESC);
                        """
                    )
                logger.info("Connected to PostgreSQL+PostGIS store")
            except Exception as exc:
                logger.warning("PostgreSQL+PostGIS unavailable (%s); continuing with SQLite fallback", exc)
                self._pg_pool = None

    async def close(self) -> None:
        if self._redis is not None:
            await self._redis.aclose()
        if self._pg_pool is not None:
            await self._pg_pool.close()

    def set_status(self, status: LayerStatus) -> None:
        self._statuses[status.layer] = status

    def get_status(self, layer: LayerId) -> Optional[LayerStatus]:
        return self._statuses.get(layer)

    def get_all_statuses(self) -> list[LayerStatus]:
        return list(self._statuses.values())

    def set_space_weather(self, summary: SpaceWeatherSummary) -> None:
        self._space_weather = summary

    def get_space_weather(self) -> SpaceWeatherSummary:
        return self._space_weather

    async def replace_layer_events(self, layer: LayerId, events: list[NormalizedEvent], persist_history: bool = True) -> int:
        """Deduplicate by event.id and replace active layer snapshot."""
        deduped: dict[str, NormalizedEvent] = {}
        for ev in events:
            deduped[ev.id] = ev
        self._events[layer] = deduped

        if self._redis is not None:
            try:
                serialized = json.dumps([e.model_dump(mode="json") for e in deduped.values()])
                await self._redis.set(f"worldpulse:layer:{layer.value}", serialized, ex=1800)
            except Exception as exc:
                logger.debug("Redis write failed for %s: %s", layer.value, exc)

        if persist_history and deduped:
            self._persist_sqlite_batch(layer, list(deduped.values()))
            if self._pg_pool is not None:
                await self._persist_pg_batch(layer, list(deduped.values()))

        return len(deduped)

    def _persist_sqlite_batch(self, layer: LayerId, events: list[NormalizedEvent]) -> None:
        """Keep bounded rolling historical snapshots in SQLite (up to 7 days)."""
        try:
            conn = sqlite3.connect(self.sqlite_path)
            rows = [
                (
                    f"{layer.value}:{e.id}:{int(e.timestamp.timestamp())}",
                    layer.value,
                    e.lat,
                    e.lon,
                    int(e.timestamp.timestamp()),
                    e.model_dump_json(),
                )
                for e in events[:2500]
            ]
            conn.executemany(
                "INSERT OR REPLACE INTO event_history (event_id, layer, lat, lon, ts_epoch, payload_json) VALUES (?, ?, ?, ?, ?, ?)",
                rows,
            )
            cutoff = int((datetime.now(timezone.utc) - timedelta(days=7)).timestamp())
            conn.execute("DELETE FROM event_history WHERE ts_epoch < ?", (cutoff,))
            conn.commit()
            conn.close()
        except Exception as exc:
            logger.debug("SQLite snapshot persist failed: %s", exc)

    async def _persist_pg_batch(self, layer: LayerId, events: list[NormalizedEvent]) -> None:
        if self._pg_pool is None:
            return
        try:
            async with self._pg_pool.acquire() as conn:
                records = [
                    (
                        f"{layer.value}:{e.id}:{int(e.timestamp.timestamp())}",
                        layer.value,
                        e.timestamp,
                        e.lon,
                        e.lat,
                        e.model_dump_json(),
                    )
                    for e in events[:2500]
                ]
                await conn.executemany(
                    """
                    INSERT INTO telemetry_events (event_id, layer, ts, geom, payload)
                    VALUES ($1, $2, $3, ST_SetSRID(ST_MakePoint($4, $5), 4326)::geography, $6::jsonb)
                    ON CONFLICT (event_id) DO UPDATE SET payload = EXCLUDED.payload
                    """,
                    records,
                )
        except Exception as exc:
            logger.debug("PostGIS persist failed: %s", exc)

    def get_layer_events(self, layer: LayerId) -> list[NormalizedEvent]:
        return list(self._events.get(layer, {}).values())

    def get_event_by_id(self, event_id: str) -> Optional[NormalizedEvent]:
        for layer_map in self._events.values():
            if event_id in layer_map:
                return layer_map[event_id]
        return None

    def query_cached_history(
        self,
        start_ts: datetime,
        end_ts: datetime,
        layers: Optional[list[LayerId]] = None,
        limit: int = 800,
    ) -> list[NormalizedEvent]:
        """Query locally captured historical snapshots within a UTC time window."""
        try:
            conn = sqlite3.connect(self.sqlite_path)
            s_ep = int(start_ts.timestamp())
            e_ep = int(end_ts.timestamp())
            if layers:
                placeholders = ",".join("?" for _ in layers)
                sql = f"SELECT payload_json FROM event_history WHERE ts_epoch BETWEEN ? AND ? AND layer IN ({placeholders}) ORDER BY ts_epoch DESC LIMIT ?"
                params = [s_ep, e_ep, *[l.value for l in layers], limit]
            else:
                sql = "SELECT payload_json FROM event_history WHERE ts_epoch BETWEEN ? AND ? ORDER BY ts_epoch DESC LIMIT ?"
                params = [s_ep, e_ep, limit]
            rows = conn.execute(sql, params).fetchall()
            conn.close()
            events: list[NormalizedEvent] = []
            for (payload,) in rows:
                ev = NormalizedEvent.model_validate_json(payload)
                ev.freshness = "historical"
                events.append(ev)
            return events
        except Exception as exc:
            logger.warning("Historical SQLite query failed: %s", exc)
            return []
