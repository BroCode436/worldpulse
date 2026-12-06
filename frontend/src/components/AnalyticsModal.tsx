import React, { useEffect } from 'react'
import { Activity, ExternalLink, RefreshCw, Sun, X } from 'lucide-react'
import { fetchAnalytics } from '../services/api'
import { useWorldPulseStore } from '../store/useWorldPulseStore'
import { formatRelativeTime, freshnessColor, freshnessDotColor } from '../utils/format'

export const AnalyticsModal: React.FC = () => {
  const open = useWorldPulseStore((s) => s.analyticsOpen)
  const setOpen = useWorldPulseStore((s) => s.setAnalyticsOpen)
  const analytics = useWorldPulseStore((s) => s.analytics)
  const setAnalytics = useWorldPulseStore((s) => s.setAnalytics)

  const loadAnalytics = async (signal?: AbortSignal) => {
    try {
      const data = await fetchAnalytics(signal)
      setAnalytics(data)
    } catch {
      // Keep previous
    }
  }

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    loadAnalytics(controller.signal)
    return () => controller.abort()
  }, [open])

  if (!open) return null

  const metrics = [
    { label: 'Tracked Aircraft', value: analytics?.tracked_aircraft ?? 0, accent: 'text-cyan-400' },
    { label: 'Recent Earthquakes', value: analytics?.recent_earthquakes ?? 0, accent: 'text-amber-400' },
    { label: 'Thermal Detections', value: analytics?.active_fire_detections ?? 0, accent: 'text-rose-400' },
    { label: 'Weather Stations', value: analytics?.weather_observations ?? 0, accent: 'text-sky-400' },
    { label: 'Geolocated News', value: analytics?.geolocated_news_events ?? 0, accent: 'text-blue-400' },
    { label: 'Maritime Vessels', value: analytics?.maritime_vessels ?? 0, accent: 'text-emerald-400' },
  ]

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
      <div className="w-full max-w-4xl max-h-[88vh] hud-panel rounded border border-white/15 flex flex-col overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="px-5 py-3.5 border-b hud-divider flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Activity className="w-4 h-4 text-cyan-400" />
            <h2 className="text-xs font-semibold uppercase tracking-[0.14em] text-white">
              Global Telemetry Analytics & Provider Health
            </h2>
          </div>
          <div className="flex items-center gap-3">
            {analytics?.generated_at && (
              <span className="text-[11px] font-mono text-slate-400">
                Snapshot: {formatRelativeTime(analytics.generated_at)}
              </span>
            )}
            <button
              onClick={() => loadAnalytics()}
              className="p-1 text-slate-400 hover:text-white"
              title="Refresh Analytics"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => setOpen(false)}
              className="p-1 text-slate-400 hover:text-white"
              aria-label="Close analytics"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Live Telemetry Counters */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
            {metrics.map((m) => (
              <div
                key={m.label}
                className="p-3 rounded bg-white/[0.03] border border-white/[0.07]"
              >
                <div className="text-[10px] uppercase tracking-wider text-slate-400">{m.label}</div>
                <div className={`text-xl font-mono font-semibold mt-1 ${m.accent}`}>
                  {m.value.toLocaleString()}
                </div>
              </div>
            ))}
          </div>

          {/* Space Weather Strip */}
          {analytics?.space_weather && (
            <div className="p-3 rounded bg-white/[0.03] border border-white/[0.07] flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2">
                <Sun className="w-4 h-4 text-indigo-400" />
                <span className="font-medium text-white">Space Weather (NOAA SWPC)</span>
                <span className="text-slate-400">· {analytics.space_weather.geomagnetic_scale}</span>
              </div>
              <div className="flex items-center gap-4 font-mono text-slate-300">
                <span>Kp Index: {analytics.space_weather.kp_index ?? '—'}</span>
                <span>10.7cm Solar Flux: {analytics.space_weather.solar_flux_10cm ?? '—'} sfu</span>
              </div>
            </div>
          )}

          {/* Data Source Health & Transparency Table */}
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-400 mb-2">
              Data Source Health, Timestamps & Coverage Transparency
            </div>
            <div className="rounded border border-white/[0.08] overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-white/[0.08] bg-white/[0.03] text-[10px] uppercase tracking-wider text-slate-400">
                    <th className="py-2 px-3">Layer</th>
                    <th className="py-2 px-3">Provider</th>
                    <th className="py-2 px-3">Status</th>
                    <th className="py-2 px-3 text-right">Records</th>
                    <th className="py-2 px-3">Data Timestamp</th>
                    <th className="py-2 px-3">Updated</th>
                    <th className="py-2 px-3">Notes / Limitations</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {(analytics?.layers || []).map((layer) => (
                    <tr key={layer.layer} className="hover:bg-white/[0.02]">
                      <td className="py-2 px-3 font-medium text-white whitespace-nowrap">{layer.name}</td>
                      <td className="py-2 px-3 text-slate-300 whitespace-nowrap">
                        <a
                          href={layer.provider_url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 hover:text-cyan-300"
                        >
                          {layer.provider}
                          <ExternalLink className="w-2.5 h-2.5 opacity-60" />
                        </a>
                      </td>
                      <td className="py-2 px-3 whitespace-nowrap">
                        <span className={`inline-flex items-center gap-1.5 font-mono text-[11px] uppercase ${freshnessColor(layer.status)}`}>
                          <span className={`w-1.5 h-1.5 rounded-full ${freshnessDotColor(layer.status)}`} />
                          {layer.status}
                        </span>
                      </td>
                      <td className="py-2 px-3 text-right font-mono text-slate-200">
                        {(layer.total_available || layer.record_count).toLocaleString()}
                      </td>
                      <td className="py-2 px-3 font-mono text-[11px] text-slate-400 whitespace-nowrap">
                        {layer.data_timestamp ? layer.data_timestamp.slice(0, 19).replace('T', ' ') : '—'}
                      </td>
                      <td className="py-2 px-3 font-mono text-[11px] text-slate-400 whitespace-nowrap">
                        {formatRelativeTime(layer.last_updated)}
                      </td>
                      <td className="py-2 px-3 text-[11px] text-slate-400 max-w-xs">
                        {layer.error_message ? (
                          <span className="text-rose-400">{layer.error_message}</span>
                        ) : (
                          layer.coverage_note
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
