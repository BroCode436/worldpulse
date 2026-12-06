import React, { useMemo, useRef, useState } from 'react'
import { useWorldPulseStore } from '../store/useWorldPulseStore'
import { LAYER_CONFIGS, type LayerId, type NormalizedEvent } from '../types/telemetry'

interface Map2DViewProps {
  onExplorePoint: (lat: number, lon: number) => void
}

/**
 * Interactive 2D Equirectangular Map Projection synchronized with all WorldPulse live layers,
 * NASA Blue Marble texture backdrop, click-to-inspect markers, and click-to-explore coordinates.
 */
export const Map2DView: React.FC<Map2DViewProps> = ({ onExplorePoint }) => {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [dragging, setDragging] = useState(false)
  const dragStartRef = useRef({ x: 0, y: 0, panX: 0, panY: 0, moved: false })

  const enabledLayers = useWorldPulseStore((s) => s.enabledLayers)
  const eventsByLayer = useWorldPulseStore((s) => s.eventsByLayer)
  const selectedEvent = useWorldPulseStore((s) => s.selectedEvent)
  const selectEvent = useWorldPulseStore((s) => s.selectEvent)
  const replayMode = useWorldPulseStore((s) => s.replayMode)
  const replayData = useWorldPulseStore((s) => s.replayData)

  const visibleEvents = useMemo(() => {
    const activeLayers = (Object.keys(enabledLayers) as LayerId[]).filter((l) => enabledLayers[l])
    const list: NormalizedEvent[] = []
    if (replayMode && replayData) {
      for (const ev of replayData.events) {
        if (enabledLayers[ev.layer]) list.push(ev)
      }
      return list.slice(0, 1200)
    }
    for (const l of activeLayers) {
      const evs = eventsByLayer[l] || []
      for (let i = 0; i < Math.min(evs.length, 450); i++) {
        list.push(evs[i])
      }
    }
    return list
  }, [enabledLayers, eventsByLayer, replayMode, replayData])

  const projectX = (lon: number) => ((lon + 180) / 360) * 1000
  const projectY = (lat: number) => ((90 - lat) / 180) * 500

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault()
    const nextZoom = Math.max(1, Math.min(6, zoom * (e.deltaY < 0 ? 1.15 : 0.87)))
    setZoom(nextZoom)
    if (nextZoom === 1) setPan({ x: 0, y: 0 })
  }

  const onPointerDown = (e: React.PointerEvent) => {
    setDragging(true)
    dragStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      panX: pan.x,
      panY: pan.y,
      moved: false,
    }
  }

  const onPointerMove = (e: React.PointerEvent) => {
    if (!dragging) return
    const dx = e.clientX - dragStartRef.current.x
    const dy = e.clientY - dragStartRef.current.y
    if (Math.hypot(dx, dy) > 4) dragStartRef.current.moved = true
    setPan({
      x: dragStartRef.current.panX + dx,
      y: dragStartRef.current.panY + dy,
    })
  }

  const onPointerUp = () => setDragging(false)

  const handleSvgClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (dragStartRef.current.moved) return
    const svg = e.currentTarget
    const rect = svg.getBoundingClientRect()
    const nx = (e.clientX - rect.left) / rect.width
    const ny = (e.clientY - rect.top) / rect.height
    const lon = nx * 360 - 180
    const lat = 90 - ny * 180
    if (lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) {
      onExplorePoint(lat, lon)
    }
  }

  return (
    <div
      ref={containerRef}
      onWheel={handleWheel}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      className="relative w-full h-full bg-[#04060A] flex items-center justify-center overflow-hidden cursor-grab active:cursor-grabbing select-none"
    >
      <div
        className="w-full max-w-[1440px] aspect-[2/1] transition-transform duration-75"
        style={{
          transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
        }}
      >
        <svg
          viewBox="0 0 1000 500"
          onClick={handleSvgClick}
          className="w-full h-full border border-white/10 bg-[#070B12] shadow-2xl"
        >
          <image
            href="/textures/earth_day.jpg"
            x="0"
            y="0"
            width="1000"
            height="500"
            opacity="0.58"
            preserveAspectRatio="none"
          />

          {/* Subtle lat/lon grid */}
          {[-60, -30, 0, 30, 60].map((lat) => (
            <line
              key={`lat_${lat}`}
              x1={0}
              x2={1000}
              y1={projectY(lat)}
              y2={projectY(lat)}
              stroke="rgba(56,189,248,0.12)"
              strokeWidth={0.5}
            />
          ))}
          {[-120, -60, 0, 60, 120].map((lon) => (
            <line
              key={`lon_${lon}`}
              y1={0}
              y2={500}
              x1={projectX(lon)}
              x2={projectX(lon)}
              stroke="rgba(56,189,248,0.12)"
              strokeWidth={0.5}
            />
          ))}

          {/* Trajectories */}
          {visibleEvents.map((ev) => {
            if (!ev.trajectory || ev.trajectory.length < 2) return null
            const pts = ev.trajectory.map((p) => `${projectX(p[1])},${projectY(p[0])}`).join(' ')
            return (
              <polyline
                key={`tr_${ev.id}`}
                points={pts}
                fill="none"
                stroke={LAYER_CONFIGS[ev.layer].color}
                strokeWidth={ev.layer === 'iss_orbit' ? 1.2 : 0.6}
                strokeOpacity={ev.layer === 'iss_orbit' ? 0.65 : 0.35}
              />
            )
          })}

          {/* Markers */}
          {visibleEvents.map((ev) => {
            const cx = projectX(ev.lon)
            const cy = projectY(ev.lat)
            const color = LAYER_CONFIGS[ev.layer].color
            const isSelected = selectedEvent?.id === ev.id
            const radius =
              ev.layer === 'earthquakes'
                ? Math.max(2, Math.min(7, (ev.magnitude || 2) * 0.9))
                : ev.layer === 'iss_orbit'
                  ? 5
                  : ev.layer === 'aviation'
                    ? 1.7
                    : 2.5

            return (
              <g
                key={ev.id}
                onClick={(e) => {
                  e.stopPropagation()
                  selectEvent(ev)
                }}
                className="cursor-pointer"
              >
                {isSelected && (
                  <circle cx={cx} cy={cy} r={radius + 4} fill="none" stroke="#22D3EE" strokeWidth={1.2} />
                )}
                <circle
                  cx={cx}
                  cy={cy}
                  r={radius / Math.sqrt(zoom)}
                  fill={color}
                  fillOpacity={0.88}
                />
              </g>
            )
          })}
        </svg>
      </div>

      <div className="absolute top-16 left-1/2 -translate-x-1/2 px-3 py-1 rounded bg-black/60 border border-white/10 text-[11px] text-slate-300 pointer-events-none">
        2D Equirectangular Projection · Scroll to zoom ({zoom.toFixed(1)}x) · Click anywhere to explore location
      </div>
    </div>
  )
}
