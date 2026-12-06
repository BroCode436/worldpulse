import { create } from 'zustand'
import {
  LAYER_CONFIGS,
  type AnalyticsSummary,
  type BoundingBox,
  type LayerId,
  type LayerStatus,
  type LocationExploration,
  type NormalizedEvent,
  type PerformanceTier,
  type ReplayResult,
} from '../types/telemetry'

interface CameraTarget {
  lat: number
  lon: number
  distance?: number
  nonce: number
}

interface WorldPulseState {
  // UI layout state
  viewMode: 'globe' | 'map2d'
  leftSidebarOpen: boolean
  bottomTimelineOpen: boolean
  analyticsOpen: boolean
  settingsOpen: boolean
  immersiveMode: boolean

  // Globe visual & performance settings
  autoRotate: boolean
  showDayNight: boolean
  showClouds: boolean
  showAtmosphere: boolean
  showFlightArcs: boolean
  performanceTier: PerformanceTier

  // Connection & Time
  wsConnected: boolean
  zoomLevel: number
  viewportBbox: BoundingBox

  // Layers & telemetry data
  enabledLayers: Record<LayerId, boolean>
  layerStatuses: Partial<Record<LayerId, LayerStatus>>
  eventsByLayer: Partial<Record<LayerId, NormalizedEvent[]>>
  timelineEvents: NormalizedEvent[]
  analytics: AnalyticsSummary | null

  // Selection & Smart Location Exploration
  selectedEvent: NormalizedEvent | null
  selectedLocation: LocationExploration | null
  locationLoading: boolean
  cameraTarget: CameraTarget | null

  // Time Machine (Historical Replay)
  replayMode: boolean
  replayPlaying: boolean
  replayTimestamp: string
  replayWindowHours: number
  replayData: ReplayResult | null
  replayLoading: boolean

  // Actions
  setViewMode: (mode: 'globe' | 'map2d') => void
  toggleLeftSidebar: () => void
  toggleBottomTimeline: () => void
  setAnalyticsOpen: (open: boolean) => void
  setSettingsOpen: (open: boolean) => void
  toggleImmersiveMode: () => void
  setAutoRotate: (v: boolean) => void
  setShowDayNight: (v: boolean) => void
  setShowClouds: (v: boolean) => void
  setShowAtmosphere: (v: boolean) => void
  setShowFlightArcs: (v: boolean) => void
  setPerformanceTier: (tier: PerformanceTier) => void
  setWsConnected: (connected: boolean) => void
  setViewport: (bbox: BoundingBox, zoom: number) => void
  toggleLayer: (layer: LayerId) => void
  setLayerStatuses: (statuses: LayerStatus[]) => void
  upsertLayerStatus: (status: LayerStatus) => void
  setLayerEvents: (layer: LayerId, events: NormalizedEvent[]) => void
  setTimelineEvents: (events: NormalizedEvent[]) => void
  setAnalytics: (summary: AnalyticsSummary) => void
  selectEvent: (event: NormalizedEvent | null) => void
  setLocationExploration: (loc: LocationExploration | null, loading?: boolean) => void
  flyTo: (lat: number, lon: number, distance?: number) => void
  setReplayMode: (enabled: boolean) => void
  setReplayPlaying: (playing: boolean) => void
  setReplayTimestamp: (iso: string) => void
  setReplayWindowHours: (hours: number) => void
  setReplayData: (data: ReplayResult | null, loading?: boolean) => void
}

const initialEnabled: Record<LayerId, boolean> = Object.fromEntries(
  Object.values(LAYER_CONFIGS).map((cfg) => [cfg.id, cfg.defaultEnabled])
) as Record<LayerId, boolean>

export const useWorldPulseStore = create<WorldPulseState>((set) => ({
  viewMode: 'globe',
  leftSidebarOpen: true,
  bottomTimelineOpen: true,
  analyticsOpen: false,
  settingsOpen: false,
  immersiveMode: false,

  autoRotate: false,
  showDayNight: true,
  showClouds: true,
  showAtmosphere: true,
  showFlightArcs: true,
  performanceTier: 'high',

  wsConnected: false,
  zoomLevel: 2.2,
  viewportBbox: { lamin: -90, lamax: 90, lomin: -180, lomax: 180 },

  enabledLayers: initialEnabled,
  layerStatuses: {},
  eventsByLayer: {},
  timelineEvents: [],
  analytics: null,

  selectedEvent: null,
  selectedLocation: null,
  locationLoading: false,
  cameraTarget: null,

  replayMode: false,
  replayPlaying: false,
  replayTimestamp: new Date(Date.now() - 3600 * 1000).toISOString(),
  replayWindowHours: 12,
  replayData: null,
  replayLoading: false,

  setViewMode: (viewMode) => set({ viewMode }),
  toggleLeftSidebar: () => set((s) => ({ leftSidebarOpen: !s.leftSidebarOpen })),
  toggleBottomTimeline: () => set((s) => ({ bottomTimelineOpen: !s.bottomTimelineOpen })),
  setAnalyticsOpen: (analyticsOpen) => set({ analyticsOpen }),
  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
  toggleImmersiveMode: () =>
    set((s) => ({
      immersiveMode: !s.immersiveMode,
      leftSidebarOpen: s.immersiveMode ? true : false,
      bottomTimelineOpen: s.immersiveMode ? true : false,
    })),

  setAutoRotate: (autoRotate) => set({ autoRotate }),
  setShowDayNight: (showDayNight) => set({ showDayNight }),
  setShowClouds: (showClouds) => set({ showClouds }),
  setShowAtmosphere: (showAtmosphere) => set({ showAtmosphere }),
  setShowFlightArcs: (showFlightArcs) => set({ showFlightArcs }),
  setPerformanceTier: (performanceTier) => set({ performanceTier }),
  setWsConnected: (wsConnected) => set({ wsConnected }),
  setViewport: (viewportBbox, zoomLevel) => set({ viewportBbox, zoomLevel }),

  toggleLayer: (layer) =>
    set((s) => ({
      enabledLayers: { ...s.enabledLayers, [layer]: !s.enabledLayers[layer] },
    })),

  setLayerStatuses: (statuses) =>
    set(() => {
      const next: Partial<Record<LayerId, LayerStatus>> = {}
      for (const st of statuses) next[st.layer] = st
      return { layerStatuses: next }
    }),

  upsertLayerStatus: (status) =>
    set((s) => ({
      layerStatuses: { ...s.layerStatuses, [status.layer]: status },
    })),

  setLayerEvents: (layer, events) =>
    set((s) => ({
      eventsByLayer: { ...s.eventsByLayer, [layer]: events },
    })),

  setTimelineEvents: (timelineEvents) => set({ timelineEvents }),
  setAnalytics: (analytics) => set({ analytics }),

  selectEvent: (selectedEvent) =>
    set((s) => ({
      selectedEvent,
      selectedLocation: selectedEvent ? null : s.selectedLocation,
    })),

  setLocationExploration: (selectedLocation, loading = false) =>
    set({
      selectedLocation,
      locationLoading: loading,
      selectedEvent: null,
    }),

  flyTo: (lat, lon, distance = 2.05) =>
    set({
      cameraTarget: { lat, lon, distance, nonce: Date.now() },
    }),

  setReplayMode: (replayMode) =>
    set((s) => ({
      replayMode,
      replayPlaying: replayMode ? s.replayPlaying : false,
    })),
  setReplayPlaying: (replayPlaying) => set({ replayPlaying }),
  setReplayTimestamp: (replayTimestamp) => set({ replayTimestamp }),
  setReplayWindowHours: (replayWindowHours) => set({ replayWindowHours }),
  setReplayData: (replayData, replayLoading = false) => set({ replayData, replayLoading }),
}))
