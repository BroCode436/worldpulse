import React, { useState } from 'react'
import {
  AlertTriangle,
  Anchor,
  ChevronLeft,
  ChevronRight,
  Cloud,
  Flame,
  Globe2,
  Info,
  Newspaper,
  Orbit,
  Plane,
  RefreshCw,
  Sun,
  Waves,
  Wind,
  Zap,
} from 'lucide-react'
import { refreshLayerOnServer } from '../services/api'
import { useWorldPulseStore } from '../store/useWorldPulseStore'
import {
  CATEGORY_LABELS,
  LAYER_CONFIGS,
  type LayerCategory,
  type LayerId,
} from '../types/telemetry'
import { formatRelativeTime, freshnessDotColor } from '../utils/format'

const CATEGORY_ORDER: LayerCategory[] = [
  'atmosphere',
  'aviation',
  'seismic',
  'environment',
  'maritime',
  'global_events',
  'space',
]

const LAYER_ICONS: Record<LayerId, React.ReactNode> = {
  weather: <Cloud className="w-3.5 h-3.5" />,
  weather_alerts: <AlertTriangle className="w-3.5 h-3.5" />,
  air_quality: <Wind className="w-3.5 h-3.5" />,
  aviation: <Plane className="w-3.5 h-3.5" />,
  earthquakes: <Zap className="w-3.5 h-3.5" />,
  volcanoes: <Flame className="w-3.5 h-3.5" />,
  wildfires: <Flame className="w-3.5 h-3.5" />,
  natural_disasters: <Globe2 className="w-3.5 h-3.5" />,
  maritime_ais: <Anchor className="w-3.5 h-3.5" />,
  ocean_buoys: <Waves className="w-3.5 h-3.5" />,
  global_news: <Newspaper className="w-3.5 h-3.5" />,
  iss_orbit: <Orbit className="w-3.5 h-3.5" />,
  space_weather: <Sun className="w-3.5 h-3.5" />,
}

export const LeftSidebar: React.FC = () => {
  const leftSidebarOpen = useWorldPulseStore((s) => s.leftSidebarOpen)
  const toggleLeftSidebar = useWorldPulseStore((s) => s.toggleLeftSidebar)
  const enabledLayers = useWorldPulseStore((s) => s.enabledLayers)
  const toggleLayer = useWorldPulseStore((s) => s.toggleLayer)
  const layerStatuses = useWorldPulseStore((s) => s.layerStatuses)
  const upsertLayerStatus = useWorldPulseStore((s) => s.upsertLayerStatus)

  const [infoLayer, setInfoLayer] = useState<LayerId | null>(null)
  const [refreshing, setRefreshing] = useState<LayerId | null>(null)

  const handleRefresh = async (layer: LayerId, e: React.MouseEvent) => {
    e.stopPropagation()
    setRefreshing(layer)
    try {
      const updated = await refreshLayerOnServer(layer)
      upsertLayerStatus(updated)
    } catch {
      // Status remains unchanged
    } finally {
      setRefreshing(null)
    }
  }

  if (!leftSidebarOpen) {
    return (
      <button
        onClick={toggleLeftSidebar}
        className="fixed left-3 top-16 z-20 hud-panel h-9 px-2.5 rounded flex items-center gap-1.5 text-xs text-slate-300 hover:text-white transition-colors"
        title="Expand Data Layers"
      >
        <ChevronRight className="w-3.5 h-3.5 text-cyan-400" />
        <span className="font-medium tracking-wide">Layers</span>
      </button>
    )
  }

  const allConfigs = Object.values(LAYER_CONFIGS)

  return (
    <aside className="fixed left-3 top-16 bottom-16 w-[272px] z-20 hud-panel rounded flex flex-col overflow-hidden">
      <div className="px-3.5 py-2.5 border-b hud-divider flex items-center justify-between shrink-0">
        <div>
          <h2 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-300">
            Data Layers
          </h2>
        </div>
        <button
          onClick={toggleLeftSidebar}
          className="text-slate-400 hover:text-white p-0.5 rounded"
          title="Collapse Layer Selector"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-2.5 py-2 space-y-3">
        {CATEGORY_ORDER.map((category) => {
          const items = allConfigs.filter((c) => c.category === category)
          if (items.length === 0) return null

          return (
            <div key={category}>
              <div className="px-1.5 pb-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-500">
                {CATEGORY_LABELS[category]}
              </div>
              <div className="space-y-1">
                {items.map((cfg) => {
                  const enabled = enabledLayers[cfg.id]
                  const status = layerStatuses[cfg.id]
                  const state = status?.status || 'loading'
                  const count = status?.total_available || status?.record_count || 0
                  const showDetails = infoLayer === cfg.id

                  return (
                    <div
                      key={cfg.id}
                      className={`rounded border transition-colors ${
                        enabled
                          ? 'bg-white/[0.04] border-white/[0.09]'
                          : 'bg-transparent border-transparent hover:bg-white/[0.025]'
                      }`}
                    >
                      <div
                        onClick={() => toggleLayer(cfg.id)}
                        className="px-2 py-1.5 flex items-center justify-between cursor-pointer select-none"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="shrink-0 transition-opacity"
                            style={{ color: cfg.color, opacity: enabled ? 1 : 0.45 }}
                          >
                            {LAYER_ICONS[cfg.id]}
                          </span>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`text-xs truncate ${
                                  enabled ? 'text-white font-medium' : 'text-slate-400'
                                }`}
                              >
                                {cfg.label}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5 text-[10px] text-slate-500 font-mono">
                              <span className={`w-1.5 h-1.5 rounded-full ${freshnessDotColor(state)}`} />
                              <span className="uppercase">{state}</span>
                              {count > 0 && <span>· {count.toLocaleString()}</span>}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0 ml-1">
                          <button
                            onClick={(e) => {
                              e.stopPropagation()
                              setInfoLayer(showDetails ? null : cfg.id)
                            }}
                            className="p-1 text-slate-500 hover:text-slate-200"
                            title="Provider & Coverage Details"
                          >
                            <Info className="w-3 h-3" />
                          </button>

                          <div
                            className={`w-7 h-4 rounded-full p-0.5 transition-colors ${
                              enabled ? 'bg-cyan-500/80' : 'bg-white/10'
                            }`}
                          >
                            <div
                              className={`w-3 h-3 rounded-full bg-white transition-transform ${
                                enabled ? 'translate-x-3' : 'translate-x-0'
                              }`}
                            />
                          </div>
                        </div>
                      </div>

                      {showDetails && (
                        <div className="px-2.5 pb-2 pt-1 border-t border-white/[0.06] text-[11px] text-slate-400 space-y-1">
                          <div className="flex items-center justify-between text-slate-300">
                            <span className="font-medium truncate">{status?.provider || 'Initializing…'}</span>
                            <button
                              onClick={(e) => handleRefresh(cfg.id, e)}
                              className="text-cyan-400 hover:text-cyan-300 p-0.5"
                              title="Force Refresh Layer"
                            >
                              <RefreshCw
                                className={`w-3 h-3 ${refreshing === cfg.id ? 'animate-spin' : ''}`}
                              />
                            </button>
                          </div>
                          <div className="text-[10px] leading-relaxed text-slate-400">
                            {status?.coverage_note}
                          </div>
                          <div className="flex items-center justify-between text-[10px] font-mono text-slate-500">
                            <span>Updated: {formatRelativeTime(status?.last_updated)}</span>
                            {status?.latency_ms != null && <span>{status.latency_ms}ms</span>}
                          </div>
                          {status?.error_message && (
                            <div className="text-[10px] text-rose-400 bg-rose-500/10 border border-rose-500/20 rounded px-1.5 py-1">
                              {status.error_message}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          )
        })}
      </div>
    </aside>
  )
}
