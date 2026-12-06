import { useCallback, useEffect, useRef } from 'react'
import { Compass, Globe2, Map as MapIcon, Minus, Plus, RotateCcw } from 'lucide-react'
import { AnalyticsModal } from './components/AnalyticsModal'
import { BottomTimeline } from './components/BottomTimeline'
import { GlobeView } from './components/GlobeView'
import { LeftSidebar } from './components/LeftSidebar'
import { Map2DView } from './components/Map2DView'
import { RightPanel } from './components/RightPanel'
import { SettingsModal } from './components/SettingsModal'
import { TopBar } from './components/TopBar'
import {
  exploreLocation,
  fetchLayerEvents,
  fetchLayerStatuses,
  fetchTimeline,
} from './services/api'
import { TelemetrySocketClient, type TelemetryWSMessage } from './services/ws'
import { useWorldPulseStore } from './store/useWorldPulseStore'
import type { GeocodeResult, LayerId } from './types/telemetry'

export function App() {
  const viewMode = useWorldPulseStore((s) => s.viewMode)
  const enabledLayers = useWorldPulseStore((s) => s.enabledLayers)
  const viewportBbox = useWorldPulseStore((s) => s.viewportBbox)
  const zoomLevel = useWorldPulseStore((s) => s.zoomLevel)
  const performanceTier = useWorldPulseStore((s) => s.performanceTier)
  const replayMode = useWorldPulseStore((s) => s.replayMode)

  const setViewMode = useWorldPulseStore((s) => s.setViewMode)
  const setWsConnected = useWorldPulseStore((s) => s.setWsConnected)
  const setLayerStatuses = useWorldPulseStore((s) => s.setLayerStatuses)
  const upsertLayerStatus = useWorldPulseStore((s) => s.upsertLayerStatus)
  const setLayerEvents = useWorldPulseStore((s) => s.setLayerEvents)
  const setTimelineEvents = useWorldPulseStore((s) => s.setTimelineEvents)
  const setLocationExploration = useWorldPulseStore((s) => s.setLocationExploration)
  const flyTo = useWorldPulseStore((s) => s.flyTo)

  const globeControlsRef = useRef<{
    zoomIn: () => void
    zoomOut: () => void
    resetView: () => void
  } | null>(null)
  const locationAbortRef = useRef<AbortController | null>(null)

  const maxFetchLimit = performanceTier === 'low' ? 400 : performanceTier === 'balanced' ? 900 : 1800

  const refreshTimeline = useCallback(async () => {
    try {
      const res = await fetchTimeline(undefined, 24, 100)
      setTimelineEvents(res.events)
    } catch {
      // Non-fatal
    }
  }, [setTimelineEvents])

  // Initial statuses + timeline load
  useEffect(() => {
    const controller = new AbortController()
    fetchLayerStatuses(controller.signal)
      .then((statuses) => setLayerStatuses(statuses))
      .catch(() => {})
    refreshTimeline()
    return () => controller.abort()
  }, [setLayerStatuses, refreshTimeline])

  // Lazy-load active layers on viewport change or layer toggle (with request cancellation)
  useEffect(() => {
    if (replayMode) return
    const controller = new AbortController()
    const activeIds = (Object.keys(enabledLayers) as LayerId[]).filter((id) => enabledLayers[id])

    const timer = window.setTimeout(() => {
      for (const layerId of activeIds) {
        fetchLayerEvents(layerId, viewportBbox, zoomLevel, maxFetchLimit, controller.signal)
          .then((res) => {
            upsertLayerStatus(res.status)
            setLayerEvents(layerId, res.events)
          })
          .catch((err) => {
            if ((err as Error).name !== 'AbortError') {
              // Layer status displays provider errors cleanly
            }
          })
      }
    }, 150)

    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [enabledLayers, viewportBbox, zoomLevel, maxFetchLimit, replayMode])

  // WebSocket real-time updates (throttled & auto-reconnecting)
  useEffect(() => {
    const client = new TelemetrySocketClient(
      (msg: TelemetryWSMessage) => {
        if (msg.type === 'status_snapshot') {
          setLayerStatuses(msg.layers)
        } else if (msg.type === 'layer_update') {
          upsertLayerStatus(msg.status)
          const store = useWorldPulseStore.getState()
          if (msg.events && msg.events.length > 0) {
            setLayerEvents(msg.layer, msg.events)
          } else if (store.enabledLayers[msg.layer] && !store.replayMode) {
            fetchLayerEvents(msg.layer, store.viewportBbox, store.zoomLevel, maxFetchLimit)
              .then((res) => setLayerEvents(msg.layer, res.events))
              .catch(() => {})
          }
          if (
            msg.layer === 'earthquakes' ||
            msg.layer === 'global_news' ||
            msg.layer === 'natural_disasters'
          ) {
            refreshTimeline()
          }
        }
      },
      (connected) => setWsConnected(connected)
    )
    client.connect()
    return () => client.disconnect()
  }, [maxFetchLimit, refreshTimeline])

  const handleExplorePoint = useCallback(
    async (lat: number, lon: number) => {
      locationAbortRef.current?.abort()
      const controller = new AbortController()
      locationAbortRef.current = controller
      setLocationExploration(null, true)
      try {
        const res = await exploreLocation(lat, lon, 450, controller.signal)
        setLocationExploration(res, false)
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          setLocationExploration(null, false)
        }
      }
    },
    [setLocationExploration]
  )

  const handleSelectCity = useCallback(
    (city: GeocodeResult) => {
      flyTo(city.lat, city.lon, 1.55)
      handleExplorePoint(city.lat, city.lon)
    },
    [flyTo, handleExplorePoint]
  )

  return (
    <div className="relative w-screen h-screen overflow-hidden bg-[#04060A]">
      {/* Central Planetary Canvas */}
      <main className="absolute inset-0">
        {viewMode === 'globe' ? (
          <GlobeView onExplorePoint={handleExplorePoint} controlsActionRef={globeControlsRef} />
        ) : (
          <Map2DView onExplorePoint={handleExplorePoint} />
        )}
      </main>

      {/* Top Navigation & Telemetry Bar */}
      <TopBar onSelectCity={handleSelectCity} />

      {/* Left Collapsible Data Layer Selector */}
      <LeftSidebar />

      {/* Right Contextual Intelligence Panel */}
      <RightPanel onExplorePoint={handleExplorePoint} />

      {/* Bottom Collapsible Timeline & Time Machine */}
      <BottomTimeline />

      {/* Minimal Floating Center-Right Camera & Projection Controls */}
      <div className="fixed right-3 top-1/2 -translate-y-1/2 z-10 flex flex-col gap-1.5">
        <button
          onClick={() => setViewMode(viewMode === 'globe' ? 'map2d' : 'globe')}
          className="hud-panel w-8 h-8 rounded flex items-center justify-center text-slate-300 hover:text-cyan-300 transition-colors"
          title={viewMode === 'globe' ? 'Switch to 2D Map View' : 'Switch to 3D Globe'}
        >
          {viewMode === 'globe' ? <MapIcon className="w-3.5 h-3.5" /> : <Globe2 className="w-3.5 h-3.5" />}
        </button>

        {viewMode === 'globe' && (
          <>
            <button
              onClick={() => globeControlsRef.current?.zoomIn()}
              className="hud-panel w-8 h-8 rounded flex items-center justify-center text-slate-300 hover:text-white transition-colors"
              title="Zoom In"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => globeControlsRef.current?.zoomOut()}
              className="hud-panel w-8 h-8 rounded flex items-center justify-center text-slate-300 hover:text-white transition-colors"
              title="Zoom Out"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => globeControlsRef.current?.resetView()}
              className="hud-panel w-8 h-8 rounded flex items-center justify-center text-slate-300 hover:text-white transition-colors"
              title="Reset Camera"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </>
        )}
      </div>

      {/* Subtle Bottom-Left Interaction Hint */}
      <div className="hidden xl:flex fixed bottom-3 left-3 z-10 pointer-events-none items-center gap-1.5 text-[10px] text-slate-500">
        <Compass className="w-3 h-3" />
        <span>Click any marker to inspect · Click globe surface to explore region</span>
      </div>

      {/* Modals */}
      <AnalyticsModal />
      <SettingsModal />
    </div>
  )
}

export default App
