import type { LayerId, NormalizedEvent } from '../types/telemetry'

interface WorkerInput {
  requestId: number
  eventsByLayer: Partial<Record<LayerId, NormalizedEvent[]>>
  enabledLayers: LayerId[]
  zoom: number
  maxPerLayer: number
}

interface ProcessedResult {
  requestId: number
  markers: NormalizedEvent[]
  flightArcs: Array<{ id: string; trajectory: number[][]; severity: number }>
  issTrack: number[][] | null
}

/**
 * Web Worker performing off-main-thread spatial clustering, LOD capping,
 * and trajectory extraction so the 60fps Three.js loop never stalls.
 */
self.onmessage = (e: MessageEvent<WorkerInput>) => {
  const { requestId, eventsByLayer, enabledLayers, zoom, maxPerLayer } = e.data
  const markers: NormalizedEvent[] = []
  const flightArcs: Array<{ id: string; trajectory: number[][]; severity: number }> = []
  let issTrack: number[][] | null = null

  const cellDeg = Math.max(0.8, Math.min(10, 14 / Math.max(zoom, 0.6)))

  for (const layerId of enabledLayers) {
    const raw = eventsByLayer[layerId]
    if (!raw || raw.length === 0) continue

    if (layerId === 'iss_orbit') {
      for (const ev of raw) {
        markers.push(ev)
        if (ev.trajectory && ev.trajectory.length > 1) {
          issTrack = ev.trajectory
        }
      }
      continue
    }

    let selected = raw
    if (raw.length > maxPerLayer) {
      // Spatial grid thinning on worker thread
      const grid = new Map<string, NormalizedEvent>()
      for (const ev of raw) {
        const bx = Math.floor((ev.lon + 180) / cellDeg)
        const by = Math.floor((ev.lat + 90) / cellDeg)
        const key = `${bx}:${by}`
        const existing = grid.get(key)
        if (!existing || ev.severity > existing.severity) {
          grid.set(key, ev)
        }
      }
      selected = Array.from(grid.values())
      if (selected.length > maxPerLayer) {
        selected.sort((a, b) => b.severity - a.severity)
        selected = selected.slice(0, maxPerLayer)
      }
    }

    for (const ev of selected) {
      markers.push(ev)
      if (
        (layerId === 'aviation' || layerId === 'natural_disasters') &&
        ev.trajectory &&
        ev.trajectory.length >= 2 &&
        flightArcs.length < 260
      ) {
        flightArcs.push({
          id: ev.id,
          trajectory: ev.trajectory,
          severity: ev.severity,
        })
      }
    }
  }

  const out: ProcessedResult = { requestId, markers, flightArcs, issTrack }
  self.postMessage(out)
}
