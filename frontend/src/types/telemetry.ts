export type LayerCategory =
  | 'atmosphere'
  | 'aviation'
  | 'seismic'
  | 'environment'
  | 'maritime'
  | 'global_events'
  | 'space'

export type LayerId =
  | 'weather'
  | 'weather_alerts'
  | 'air_quality'
  | 'aviation'
  | 'earthquakes'
  | 'volcanoes'
  | 'wildfires'
  | 'natural_disasters'
  | 'maritime_ais'
  | 'ocean_buoys'
  | 'global_news'
  | 'iss_orbit'
  | 'space_weather'

export type FreshnessState =
  | 'live'
  | 'delayed'
  | 'cached'
  | 'historical'
  | 'unavailable'
  | 'loading'

export interface NormalizedEvent {
  id: string
  layer: LayerId
  category: LayerCategory
  title: string
  subtitle?: string | null
  lat: number
  lon: number
  altitude_km?: number | null
  timestamp: string
  severity: number
  magnitude?: number | null
  heading?: number | null
  velocity_kmh?: number | null
  provider: string
  freshness: FreshnessState
  verified: boolean
  verification_note?: string | null
  source_url?: string | null
  country?: string | null
  region?: string | null
  metrics: Record<string, unknown>
  trajectory?: number[][] | null
}

export interface LayerStatus {
  layer: LayerId
  name: string
  category: LayerCategory
  provider: string
  provider_url: string
  status: FreshnessState
  record_count: number
  total_available: number
  last_updated?: string | null
  data_timestamp?: string | null
  update_interval_sec: number
  coverage_note: string
  license_note: string
  requires_key: boolean
  has_historical: boolean
  error_message?: string | null
  latency_ms?: number | null
}

export interface SpaceWeatherSummary {
  kp_index?: number | null
  kp_timestamp?: string | null
  solar_flux_10cm?: number | null
  solar_flux_timestamp?: string | null
  geomagnetic_scale: string
  provider: string
  last_updated?: string | null
  status: FreshnessState
  error_message?: string | null
}

export interface AnalyticsSummary {
  generated_at: string
  tracked_aircraft: number
  recent_earthquakes: number
  active_fire_detections: number
  weather_observations: number
  geolocated_news_events: number
  maritime_vessels: number
  ocean_buoys: number
  natural_disasters: number
  volcano_reports: number
  weather_alerts: number
  space_weather: SpaceWeatherSummary
  layers: LayerStatus[]
}

export interface GeocodeResult {
  id: string
  name: string
  country?: string
  country_code?: string
  admin1?: string
  lat: number
  lon: number
  population?: number
  timezone?: string
  provider: string
}

export interface LocationExploration {
  lat: number
  lon: number
  radius_km: number
  location: {
    name?: string
    country?: string
    display_name?: string
    provider?: string
  }
  weather: {
    provider?: string
    temperature_c?: number
    apparent_temperature_c?: number
    humidity_pct?: number
    precipitation_mm?: number
    cloud_cover_pct?: number
    wind_speed_kmh?: number
    wind_direction_deg?: number
    pressure_hpa?: number
    condition?: string
    timestamp?: string
    error?: string
  }
  aircraft_in_region: number
  nearby_total: number
  nearby_by_layer: Record<string, Array<{ distance_km: number; event: NormalizedEvent }>>
  nearby_events: Array<NormalizedEvent & { distance_km: number }>
}

export interface BoundingBox {
  lamin: number
  lamax: number
  lomin: number
  lomax: number
}

export interface ReplayResult {
  target_timestamp: string
  window_start: string
  window_end: string
  event_count: number
  provider_coverage: Record<string, string>
  events: NormalizedEvent[]
}

export type PerformanceTier = 'high' | 'balanced' | 'low'

export interface LayerVisualConfig {
  id: LayerId
  label: string
  category: LayerCategory
  color: string
  glowColor: string
  defaultEnabled: boolean
}

export const LAYER_CONFIGS: Record<LayerId, LayerVisualConfig> = {
  earthquakes: {
    id: 'earthquakes',
    label: 'Earthquakes',
    category: 'seismic',
    color: '#F59E0B',
    glowColor: 'rgba(245, 158, 11, 0.55)',
    defaultEnabled: true,
  },
  volcanoes: {
    id: 'volcanoes',
    label: 'Volcano Activity',
    category: 'seismic',
    color: '#FB7185',
    glowColor: 'rgba(251, 113, 133, 0.55)',
    defaultEnabled: false,
  },
  aviation: {
    id: 'aviation',
    label: 'Live Aviation',
    category: 'aviation',
    color: '#22D3EE',
    glowColor: 'rgba(34, 211, 238, 0.5)',
    defaultEnabled: true,
  },
  weather: {
    id: 'weather',
    label: 'Global Weather',
    category: 'atmosphere',
    color: '#38BDF8',
    glowColor: 'rgba(56, 189, 248, 0.45)',
    defaultEnabled: true,
  },
  weather_alerts: {
    id: 'weather_alerts',
    label: 'Severe Warnings (US)',
    category: 'atmosphere',
    color: '#FBBF24',
    glowColor: 'rgba(251, 191, 36, 0.5)',
    defaultEnabled: false,
  },
  air_quality: {
    id: 'air_quality',
    label: 'Air Quality (CAMS)',
    category: 'atmosphere',
    color: '#A78BFA',
    glowColor: 'rgba(167, 139, 250, 0.45)',
    defaultEnabled: false,
  },
  wildfires: {
    id: 'wildfires',
    label: 'Satellite Thermal',
    category: 'environment',
    color: '#EF4444',
    glowColor: 'rgba(239, 68, 68, 0.55)',
    defaultEnabled: true,
  },
  natural_disasters: {
    id: 'natural_disasters',
    label: 'Natural Hazards',
    category: 'environment',
    color: '#FB923C',
    glowColor: 'rgba(251, 146, 60, 0.5)',
    defaultEnabled: true,
  },
  maritime_ais: {
    id: 'maritime_ais',
    label: 'Maritime AIS (Nordic)',
    category: 'maritime',
    color: '#10B981',
    glowColor: 'rgba(16, 185, 129, 0.5)',
    defaultEnabled: false,
  },
  ocean_buoys: {
    id: 'ocean_buoys',
    label: 'Ocean Buoys (NOAA)',
    category: 'maritime',
    color: '#2DD4BF',
    glowColor: 'rgba(45, 212, 191, 0.45)',
    defaultEnabled: false,
  },
  global_news: {
    id: 'global_news',
    label: 'Global News (GDELT)',
    category: 'global_events',
    color: '#60A5FA',
    glowColor: 'rgba(96, 165, 250, 0.5)',
    defaultEnabled: true,
  },
  iss_orbit: {
    id: 'iss_orbit',
    label: 'ISS Live Orbit',
    category: 'space',
    color: '#E2E8F0',
    glowColor: 'rgba(226, 232, 240, 0.7)',
    defaultEnabled: true,
  },
  space_weather: {
    id: 'space_weather',
    label: 'Space Weather (Kp)',
    category: 'space',
    color: '#818CF8',
    glowColor: 'rgba(129, 140, 248, 0.55)',
    defaultEnabled: false,
  },
}

export const CATEGORY_LABELS: Record<LayerCategory, string> = {
  atmosphere: 'Atmosphere',
  aviation: 'Aviation',
  seismic: 'Seismic',
  environment: 'Environment',
  maritime: 'Maritime',
  global_events: 'Global Events',
  space: 'Space',
}
