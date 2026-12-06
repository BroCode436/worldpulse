"""Base adapter with exponential backoff, throttling, and provenance tracking."""

from __future__ import annotations

import asyncio
import logging
import random
import time
from abc import ABC, abstractmethod
from datetime import datetime, timezone
from typing import Any, Optional

import httpx

from app.models.event import LayerCategory, LayerId, LayerStatus, NormalizedEvent

logger = logging.getLogger(__name__)


class BaseProviderAdapter(ABC):
    """Abstract base class for all external geospatial telemetry providers."""

    layer_id: LayerId
    layer_name: str
    category: LayerCategory
    provider_name: str
    provider_url: str
    coverage_note: str
    license_note: str
    update_interval_sec: int = 120
    requires_key: bool = False
    has_historical: bool = False

    def __init__(self, client: httpx.AsyncClient) -> None:
        self.client = client
        self._last_request_ts: float = 0.0
        self._min_request_gap_sec: float = 1.0
        self._lock = asyncio.Lock()

    async def _request_with_retry(
        self,
        method: str,
        url: str,
        *,
        params: Optional[dict[str, Any]] = None,
        headers: Optional[dict[str, str]] = None,
        auth: Optional[tuple[str, str]] = None,
        timeout: float = 18.0,
        max_retries: int = 2,
    ) -> httpx.Response:
        """Perform HTTP request with throttling and exponential backoff."""
        async with self._lock:
            elapsed = time.monotonic() - self._last_request_ts
            if elapsed < self._min_request_gap_sec:
                await asyncio.sleep(self._min_request_gap_sec - elapsed)

            merged_headers = {"User-Agent": "WorldPulse/1.0 (https://worldpulse.local)"}
            if headers:
                merged_headers.update(headers)

            last_exc: Optional[Exception] = None
            for attempt in range(max_retries + 1):
                try:
                    self._last_request_ts = time.monotonic()
                    resp = await self.client.request(
                        method,
                        url,
                        params=params,
                        headers=merged_headers,
                        auth=auth,
                        timeout=timeout,
                    )
                    if resp.status_code in (429, 502, 503, 504) and attempt < max_retries:
                        backoff = (2 ** attempt) + random.uniform(0.1, 0.6)
                        logger.warning(
                            "%s returned HTTP %s; retrying in %.2fs",
                            self.provider_name,
                            resp.status_code,
                            backoff,
                        )
                        await asyncio.sleep(backoff)
                        continue
                    resp.raise_for_status()
                    return resp
                except (httpx.TimeoutException, httpx.TransportError, httpx.HTTPStatusError) as exc:
                    last_exc = exc
                    if attempt < max_retries:
                        backoff = (2 ** attempt) + random.uniform(0.1, 0.5)
                        await asyncio.sleep(backoff)
                        continue
                    raise
            assert last_exc is not None
            raise last_exc

    def build_status(
        self,
        *,
        status: str,
        record_count: int = 0,
        data_timestamp: Optional[datetime] = None,
        error_message: Optional[str] = None,
        latency_ms: Optional[int] = None,
    ) -> LayerStatus:
        return LayerStatus(
            layer=self.layer_id,
            name=self.layer_name,
            category=self.category,
            provider=self.provider_name,
            provider_url=self.provider_url,
            status=status,  # type: ignore[arg-type]
            record_count=record_count,
            total_available=record_count,
            last_updated=datetime.now(timezone.utc) if status in ("live", "delayed", "cached") else None,
            data_timestamp=data_timestamp,
            update_interval_sec=self.update_interval_sec,
            coverage_note=self.coverage_note,
            license_note=self.license_note,
            requires_key=self.requires_key,
            has_historical=self.has_historical,
            error_message=error_message,
            latency_ms=latency_ms,
        )

    @abstractmethod
    async def fetch(self) -> tuple[list[NormalizedEvent], LayerStatus]:
        """Fetch and normalize live telemetry events plus transparent status."""
