import type {
  AnalyticsSummary,
  BoundingBox,
  GeocodeResult,
  LayerId,
  LayerStatus,
  LocationExploration,
  NormalizedEvent,
  ReplayResult,
} from '../types/telemetry'

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, '') || ''

async function requestJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  const resp = await fetch(`${API_BASE}${path}`, { signal })
  if (!resp.ok) {
    const text = await resp.text().catch(() => resp.statusText)
    throw new Error(`API ${resp.status}: ${text}`)
  }
  return resp.json() as Promise<T>
}

export async function fetchLayerStatuses(signal?: AbortSignal): Promise<LayerStatus[]> {
  return requestJson<LayerStatus[]>('/api/layers', signal)
}

export async function fetchLayerEvents(
  layer: LayerId,
  bbox: BoundingBox,
  zoom: number,
  limit = 1200,
  signal?: AbortSignal
): Promise<{ layer: LayerId; status: LayerStatus; events: NormalizedEvent[]; clustered: boolean }> {
  const qs = new URLSearchParams({
    lamin: bbox.lamin.toFixed(2),
    lamax: bbox.lamax.toFixed(2),
    lomin: bbox.lomin.toFixed(2),
    lomax: bbox.lomax.toFixed(2),
    zoom: zoom.toFixed(2),
    limit: String(limit),
  })
  return requestJson(`/api/layers/${layer}/events?${qs.toString()}`, signal)
}

export async function refreshLayerOnServer(layer: LayerId): Promise<LayerStatus> {
  const resp = await fetch(`${API_BASE}/api/layers/${layer}/refresh`, { method: 'POST' })
  if (!resp.ok) throw new Error(`Refresh failed: ${resp.status}`)
  return resp.json() as Promise<LayerStatus>
}

export async function fetchTimeline(
  layers?: LayerId[],
  hours = 24,
  limit = 140,
  signal?: AbortSignal
): Promise<{ generated_at: string; total_matched: number; events: NormalizedEvent[] }> {
  const qs = new URLSearchParams({ hours: String(hours), limit: String(limit) })
  if (layers && layers.length > 0) {
    qs.set('layers', layers.join(','))
  }
  return requestJson(`/api/events/timeline?${qs.toString()}`, signal)
}

export async function fetchAnalytics(signal?: AbortSignal): Promise<AnalyticsSummary> {
  return requestJson<AnalyticsSummary>('/api/analytics', signal)
}

export async function searchLocations(query: string, signal?: AbortSignal): Promise<GeocodeResult[]> {
  const qs = new URLSearchParams({ q: query })
  const data = await requestJson<{ results: GeocodeResult[] }>(`/api/geocode/search?${qs.toString()}`, signal)
  return data.results
}

export async function exploreLocation(
  lat: number,
  lon: number,
  radiusKm = 450,
  signal?: AbortSignal
): Promise<LocationExploration> {
  const qs = new URLSearchParams({
    lat: lat.toFixed(4),
    lon: lon.toFixed(4),
    radius_km: String(radiusKm),
  })
  return requestJson<LocationExploration>(`/api/location/explore?${qs.toString()}`, signal)
}

export async function fetchHistoricalReplay(
  timestampIso: string,
  windowHours = 12,
  layers?: LayerId[],
  signal?: AbortSignal
): Promise<ReplayResult> {
  const qs = new URLSearchParams({
    timestamp: timestampIso,
    window_hours: String(windowHours),
  })
  if (layers && layers.length > 0) {
    qs.set('layers', layers.join(','))
  }
  return requestJson<ReplayResult>(`/api/replay?${qs.toString()}`, signal)
}
