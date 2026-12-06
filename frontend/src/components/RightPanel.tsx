import React from 'react'
import {
  AlertCircle,
  CheckCircle2,
  Compass,
  ExternalLink,
  Loader2,
  MapPin,
  Plane,
  Radar,
  ShieldAlert,
  Thermometer,
  Wind,
  X,
} from 'lucide-react'
import { useWorldPulseStore } from '../store/useWorldPulseStore'
import { LAYER_CONFIGS } from '../types/telemetry'
import { formatCoords, formatRelativeTime } from '../utils/format'

interface RightPanelProps {
  onExplorePoint: (lat: number, lon: number) => void
}

export const RightPanel: React.FC<RightPanelProps> = ({ onExplorePoint }) => {
  const selectedEvent = useWorldPulseStore((s) => s.selectedEvent)
  const selectedLocation = useWorldPulseStore((s) => s.selectedLocation)
  const locationLoading = useWorldPulseStore((s) => s.locationLoading)
  const selectEvent = useWorldPulseStore((s) => s.selectEvent)
  const setLocationExploration = useWorldPulseStore((s) => s.setLocationExploration)
  const flyTo = useWorldPulseStore((s) => s.flyTo)

  if (!selectedEvent && !selectedLocation && !locationLoading) {
    return null
  }

  return (
    <aside className="fixed right-3 top-16 bottom-16 w-[320px] z-20 hud-panel rounded flex flex-col overflow-hidden">
      {/* Header */}
      <div className="px-3.5 py-2.5 border-b hud-divider flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          {selectedEvent ? (
            <>
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{ backgroundColor: LAYER_CONFIGS[selectedEvent.layer].color }}
              />
              <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-300 truncate">
                {LAYER_CONFIGS[selectedEvent.layer].label}
              </span>
            </>
          ) : (
            <>
              <Radar className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
              <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-300">
                Location Intelligence
              </span>
            </>
          )}
        </div>
        <button
          onClick={() => {
            selectEvent(null)
            setLocationExploration(null, false)
          }}
          className="text-slate-400 hover:text-white p-0.5 rounded"
          aria-label="Close details panel"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
        {locationLoading && (
          <div className="py-12 flex flex-col items-center justify-center gap-2 text-xs text-slate-400">
            <Loader2 className="w-5 h-5 text-cyan-400 animate-spin" />
            <span>Querying local weather & nearby telemetry…</span>
          </div>
        )}

        {selectedEvent && (
          <>
            <div>
              <h3 className="text-sm font-medium text-white leading-snug">{selectedEvent.title}</h3>
              {selectedEvent.subtitle && (
                <p className="text-xs text-slate-400 mt-1">{selectedEvent.subtitle}</p>
              )}
            </div>

            {/* Verification / Data Transparency Banner */}
            <div
              className={`px-2.5 py-2 rounded border text-[11px] flex items-start gap-2 ${
                selectedEvent.verified
                  ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-300'
                  : 'bg-amber-500/10 border-amber-500/25 text-amber-300'
              }`}
            >
              {selectedEvent.verified ? (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              ) : (
                <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              )}
              <div>
                <div className="font-medium">
                  {selectedEvent.verified ? 'Observed Telemetry' : 'Unverified / Satellite Inference'}
                </div>
                {selectedEvent.verification_note && (
                  <div className="text-[10px] opacity-85 mt-0.5">{selectedEvent.verification_note}</div>
                )}
              </div>
            </div>

            {/* Key Location & Timestamp */}
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="p-2 rounded bg-white/[0.03] border border-white/[0.06]">
                <div className="text-[10px] uppercase tracking-wider text-slate-500">Coordinates</div>
                <div className="font-mono text-slate-200 mt-0.5">
                  {formatCoords(selectedEvent.lat, selectedEvent.lon)}
                </div>
              </div>
              <div className="p-2 rounded bg-white/[0.03] border border-white/[0.06]">
                <div className="text-[10px] uppercase tracking-wider text-slate-500">Observed</div>
                <div className="font-mono text-slate-200 mt-0.5">
                  {formatRelativeTime(selectedEvent.timestamp)}
                </div>
              </div>
            </div>

            {/* Provider & Timestamp */}
            <div className="p-2.5 rounded bg-white/[0.03] border border-white/[0.06] space-y-1 text-[11px]">
              <div className="flex justify-between">
                <span className="text-slate-500">Provider</span>
                <span className="text-slate-200 font-medium text-right">{selectedEvent.provider}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Timestamp (UTC)</span>
                <span className="font-mono text-slate-300">
                  {selectedEvent.timestamp.replace('T', ' ').slice(0, 19)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Freshness</span>
                <span className="uppercase font-mono text-cyan-300">{selectedEvent.freshness}</span>
              </div>
              {selectedEvent.region && (
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500 shrink-0">Region</span>
                  <span className="text-slate-300 text-right truncate">{selectedEvent.region}</span>
                </div>
              )}
            </div>

            {/* Dynamic Measurements Table */}
            {Object.keys(selectedEvent.metrics || {}).length > 0 && (
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-500 mb-1.5">
                  Telemetry Measurements
                </div>
                <div className="divide-y divide-white/[0.06] rounded border border-white/[0.07] bg-white/[0.02]">
                  {Object.entries(selectedEvent.metrics).map(([k, v]) => {
                    if (v === null || v === undefined || v === '') return null
                    const label = k.replace(/_/g, ' ')
                    const formatted =
                      typeof v === 'boolean' ? (v ? 'Yes' : 'No') : Array.isArray(v) ? v.join(', ') : String(v)
                    return (
                      <div key={k} className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px]">
                        <span className="text-slate-400 capitalize">{label}</span>
                        <span className="font-mono text-slate-200 text-right truncate max-w-[165px]">
                          {formatted}
                        </span>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            {/* Actions */}
            <div className="flex flex-col gap-2 pt-1">
              <button
                onClick={() => {
                  flyTo(selectedEvent.lat, selectedEvent.lon, 1.55)
                  onExplorePoint(selectedEvent.lat, selectedEvent.lon)
                }}
                className="w-full h-8 rounded bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/30 text-xs font-medium text-cyan-300 flex items-center justify-center gap-1.5 transition-colors"
              >
                <Compass className="w-3.5 h-3.5" />
                Explore Surrounding Region
              </button>

              {selectedEvent.source_url && (
                <a
                  href={selectedEvent.source_url}
                  target="_blank"
                  rel="noreferrer"
                  className="w-full h-8 rounded bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-xs text-slate-300 flex items-center justify-center gap-1.5 transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Open Original Source
                </a>
              )}
            </div>
          </>
        )}

        {!locationLoading && selectedLocation && (
          <>
            <div>
              <div className="flex items-center gap-1.5 text-cyan-400 text-[11px] font-mono">
                <MapPin className="w-3.5 h-3.5" />
                <span>{formatCoords(selectedLocation.lat, selectedLocation.lon)}</span>
              </div>
              <h3 className="text-sm font-medium text-white mt-1">
                {selectedLocation.location.name || 'Selected Coordinate'}
              </h3>
              {selectedLocation.location.display_name && (
                <p className="text-[11px] text-slate-400 mt-0.5 line-clamp-2">
                  {selectedLocation.location.display_name}
                </p>
              )}
            </div>

            {/* Live Point Weather */}
            <div className="p-2.5 rounded bg-white/[0.03] border border-white/[0.08] space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[10px] uppercase tracking-wider text-slate-400">
                  Live Atmospheric Conditions
                </span>
                <span className="text-[10px] text-slate-500">Open-Meteo</span>
              </div>
              {selectedLocation.weather.error ? (
                <div className="text-xs text-rose-400 flex items-center gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5" />
                  Weather unavailable
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="flex items-center gap-1.5">
                    <Thermometer className="w-3.5 h-3.5 text-amber-400" />
                    <span className="font-mono text-white">
                      {selectedLocation.weather.temperature_c != null
                        ? `${selectedLocation.weather.temperature_c.toFixed(1)}°C`
                        : '—'}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Wind className="w-3.5 h-3.5 text-cyan-400" />
                    <span className="font-mono text-white">
                      {selectedLocation.weather.wind_speed_kmh != null
                        ? `${Math.round(selectedLocation.weather.wind_speed_kmh)} km/h`
                        : '—'}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-400 col-span-2">
                    {selectedLocation.weather.condition} · Clouds {selectedLocation.weather.cloud_cover_pct ?? '—'}% ·
                    Precip {selectedLocation.weather.precipitation_mm ?? 0} mm
                  </div>
                </div>
              )}
            </div>

            {/* Regional Summary */}
            <div className="grid grid-cols-2 gap-2">
              <div className="p-2 rounded bg-white/[0.03] border border-white/[0.06]">
                <div className="text-[10px] text-slate-500 flex items-center gap-1">
                  <Plane className="w-3 h-3 text-cyan-400" /> Aircraft ({selectedLocation.radius_km}km)
                </div>
                <div className="text-base font-mono text-white mt-0.5">
                  {selectedLocation.aircraft_in_region}
                </div>
              </div>
              <div className="p-2 rounded bg-white/[0.03] border border-white/[0.06]">
                <div className="text-[10px] text-slate-500">Nearby Events</div>
                <div className="text-base font-mono text-white mt-0.5">
                  {selectedLocation.nearby_total}
                </div>
              </div>
            </div>

            {/* Nearby Events Feed */}
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-500 mb-1.5">
                Nearest Telemetry ({selectedLocation.radius_km} km radius)
              </div>
              {selectedLocation.nearby_events.length === 0 ? (
                <div className="text-xs text-slate-500 py-4 text-center border border-white/[0.06] rounded">
                  No active telemetry events recorded within {selectedLocation.radius_km} km.
                </div>
              ) : (
                <div className="space-y-1.5">
                  {selectedLocation.nearby_events.slice(0, 18).map((ev) => (
                    <button
                      key={ev.id}
                      onClick={() => {
                        selectEvent(ev)
                        flyTo(ev.lat, ev.lon, 1.7)
                      }}
                      className="w-full p-2 rounded bg-white/[0.03] hover:bg-white/[0.06] border border-white/[0.06] text-left transition-colors"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            className="w-1.5 h-1.5 rounded-full shrink-0"
                            style={{ backgroundColor: LAYER_CONFIGS[ev.layer].color }}
                          />
                          <span className="text-xs font-medium text-white truncate">{ev.title}</span>
                        </div>
                        <span className="text-[10px] font-mono text-slate-400 shrink-0">
                          {ev.distance_km} km
                        </span>
                      </div>
                      {ev.subtitle && (
                        <div className="text-[10px] text-slate-400 truncate mt-0.5 pl-3">
                          {ev.subtitle}
                        </div>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </aside>
  )
}
