import React, { useEffect, useMemo, useState } from 'react'
import {
  ChevronDown,
  ChevronUp,
  Clock,
  History,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
} from 'lucide-react'
import { fetchHistoricalReplay } from '../services/api'
import { useWorldPulseStore } from '../store/useWorldPulseStore'
import { LAYER_CONFIGS, type LayerId } from '../types/telemetry'
import { formatRelativeTime } from '../utils/format'

const FILTER_OPTIONS: Array<{ id: 'all' | LayerId; label: string }> = [
  { id: 'all', label: 'All Activity' },
  { id: 'earthquakes', label: 'Seismic' },
  { id: 'global_news', label: 'Global News' },
  { id: 'wildfires', label: 'Thermal' },
  { id: 'natural_disasters', label: 'Hazards' },
  { id: 'volcanoes', label: 'Volcanoes' },
  { id: 'weather_alerts', label: 'Warnings' },
]

export const BottomTimeline: React.FC = () => {
  const bottomTimelineOpen = useWorldPulseStore((s) => s.bottomTimelineOpen)
  const toggleBottomTimeline = useWorldPulseStore((s) => s.toggleBottomTimeline)
  const timelineEvents = useWorldPulseStore((s) => s.timelineEvents)
  const selectEvent = useWorldPulseStore((s) => s.selectEvent)
  const flyTo = useWorldPulseStore((s) => s.flyTo)

  const replayMode = useWorldPulseStore((s) => s.replayMode)
  const replayPlaying = useWorldPulseStore((s) => s.replayPlaying)
  const replayTimestamp = useWorldPulseStore((s) => s.replayTimestamp)
  const replayData = useWorldPulseStore((s) => s.replayData)
  const replayLoading = useWorldPulseStore((s) => s.replayLoading)

  const setReplayMode = useWorldPulseStore((s) => s.setReplayMode)
  const setReplayPlaying = useWorldPulseStore((s) => s.setReplayPlaying)
  const setReplayTimestamp = useWorldPulseStore((s) => s.setReplayTimestamp)
  const setReplayData = useWorldPulseStore((s) => s.setReplayData)

  const [categoryFilter, setCategoryFilter] = useState<'all' | LayerId>('all')
  const [hoursFilter, setHoursFilter] = useState<1 | 6 | 24>(24)

  // Query backend historical replay whenever replayMode + replayTimestamp changes
  useEffect(() => {
    if (!replayMode) return
    const controller = new AbortController()
    const load = async () => {
      setReplayData(replayData, true)
      try {
        const res = await fetchHistoricalReplay(replayTimestamp, 12, undefined, controller.signal)
        setReplayData(res, false)
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          setReplayData(null, false)
        }
      }
    }
    const timer = window.setTimeout(load, 200)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [replayMode, replayTimestamp])

  // Historical playback advance loop (+1 hour per 4 seconds)
  useEffect(() => {
    if (!replayMode || !replayPlaying) return
    const id = window.setInterval(() => {
      const current = new Date(replayTimestamp).getTime()
      const next = current + 60 * 60 * 1000
      if (next >= Date.now()) {
        setReplayPlaying(false)
        return
      }
      setReplayTimestamp(new Date(next).toISOString())
    }, 4000)
    return () => window.clearInterval(id)
  }, [replayMode, replayPlaying, replayTimestamp])

  const stepHours = (delta: number) => {
    if (!replayMode) setReplayMode(true)
    const base = new Date(replayTimestamp).getTime() || Date.now()
    const next = Math.min(Date.now(), base + delta * 3600 * 1000)
    setReplayTimestamp(new Date(next).toISOString())
  }

  const displayedEvents = useMemo(() => {
    const source = replayMode && replayData ? replayData.events : timelineEvents
    const cutoff = (replayMode ? new Date(replayTimestamp).getTime() : Date.now()) - hoursFilter * 3600 * 1000
    return source
      .filter((ev) => {
        if (categoryFilter !== 'all' && ev.layer !== categoryFilter) return false
        const t = Date.parse(ev.timestamp)
        return Number.isNaN(t) || t >= cutoff
      })
      .slice(0, 40)
  }, [replayMode, replayData, timelineEvents, categoryFilter, hoursFilter, replayTimestamp])

  const localInputVal = useMemo(() => {
    // Format ISO UTC YYYY-MM-DDTHH:MM for datetime-local input in UTC
    return replayTimestamp.slice(0, 16)
  }, [replayTimestamp])

  if (!bottomTimelineOpen) {
    return (
      <div className="fixed bottom-3 left-1/2 -translate-x-1/2 z-20">
        <button
          onClick={toggleBottomTimeline}
          className="hud-panel h-8 px-3.5 rounded flex items-center gap-2 text-xs text-slate-300 hover:text-white transition-colors"
        >
          <Clock className="w-3.5 h-3.5 text-cyan-400" />
          <span>Activity Timeline & Time Machine</span>
          <ChevronUp className="w-3.5 h-3.5" />
        </button>
      </div>
    )
  }

  return (
    <section className="fixed bottom-3 left-3 right-3 lg:left-[290px] lg:right-[336px] z-20 hud-panel rounded flex flex-col overflow-hidden">
      {/* Control Header */}
      <div className="px-3 py-2 border-b hud-divider flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={() => {
              const next = !replayMode
              setReplayMode(next)
              if (!next) setReplayPlaying(false)
            }}
            className={`h-6 px-2 rounded text-[11px] font-medium flex items-center gap-1.5 border transition-colors ${
              replayMode
                ? 'bg-cyan-500/20 border-cyan-400/40 text-cyan-300'
                : 'bg-white/[0.04] border-white/[0.08] text-slate-300 hover:text-white'
            }`}
          >
            <History className="w-3 h-3" />
            <span>{replayMode ? 'Time Machine Active' : 'Time Machine'}</span>
          </button>

          {/* Time Machine Playback Controls */}
          <div className="flex items-center gap-1 bg-white/[0.03] border border-white/[0.07] rounded px-1.5 py-0.5">
            <button
              onClick={() => stepHours(-6)}
              className="p-1 text-slate-400 hover:text-white"
              title="Back 6 hours"
            >
              <SkipBack className="w-3 h-3" />
            </button>
            <button
              onClick={() => {
                if (!replayMode) setReplayMode(true)
                setReplayPlaying(!replayPlaying)
              }}
              className="p-1 text-cyan-400 hover:text-cyan-300"
              title={replayPlaying ? 'Pause Replay' : 'Play Historical Replay'}
            >
              {replayPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            </button>
            <button
              onClick={() => stepHours(6)}
              className="p-1 text-slate-400 hover:text-white"
              title="Forward 6 hours"
            >
              <SkipForward className="w-3 h-3" />
            </button>
            {replayMode && (
              <button
                onClick={() => {
                  setReplayMode(false)
                  setReplayPlaying(false)
                }}
                className="p-1 text-amber-400 hover:text-amber-300 ml-0.5"
                title="Reset to Live"
              >
                <RotateCcw className="w-3 h-3" />
              </button>
            )}
          </div>

          {replayMode && (
            <div className="flex items-center gap-1.5">
              <input
                type="datetime-local"
                value={localInputVal}
                max={new Date().toISOString().slice(0, 16)}
                onChange={(e) => {
                  if (e.target.value) {
                    setReplayTimestamp(new Date(e.target.value + ':00Z').toISOString())
                  }
                }}
                className="h-6 px-2 rounded bg-[#0A0E16] border border-white/15 text-[11px] font-mono text-cyan-200 focus:outline-none focus:border-cyan-400"
              />
              {replayLoading && <Loader2 className="w-3.5 h-3.5 text-cyan-400 animate-spin" />}
            </div>
          )}

          {/* Category Filters */}
          <div className="hidden md:flex items-center gap-1 ml-1">
            {FILTER_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                onClick={() => setCategoryFilter(opt.id)}
                className={`h-6 px-2 rounded text-[11px] transition-colors ${
                  categoryFilter === opt.id
                    ? 'bg-white/15 text-white font-medium'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-white/[0.04]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center rounded border border-white/[0.08] overflow-hidden text-[10px] font-mono">
            {([1, 6, 24] as const).map((h) => (
              <button
                key={h}
                onClick={() => setHoursFilter(h)}
                className={`px-2 py-0.5 ${
                  hoursFilter === h ? 'bg-white/15 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                {h}H
              </button>
            ))}
          </div>

          <button
            onClick={toggleBottomTimeline}
            className="text-slate-400 hover:text-white p-0.5"
            title="Collapse Timeline"
          >
            <ChevronDown className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Historical Provider Coverage Banner */}
      {replayMode && replayData && (
        <div className="px-3 py-1 bg-cyan-950/30 border-b border-cyan-500/20 text-[10px] text-cyan-200/80 flex items-center justify-between gap-2 overflow-x-auto whitespace-nowrap">
          <span>
            Historical Window: {replayData.window_start.slice(0, 16).replace('T', ' ')} →{' '}
            {replayData.window_end.slice(0, 16).replace('T', ' ')} UTC ({replayData.event_count} records)
          </span>
          <span className="text-slate-400">
            Archives: USGS FDSN Seismic · GDELT 15-min Archive · Captured Local Snapshots
          </span>
        </div>
      )}

      {/* Horizontal Event Stream */}
      <div className="px-3 py-2 flex items-center gap-2 overflow-x-auto">
        {displayedEvents.length === 0 ? (
          <div className="text-xs text-slate-500 py-2 px-1">
            {replayMode
              ? 'No historical records matched this timestamp window.'
              : 'Waiting for live telemetry events in selected filter…'}
          </div>
        ) : (
          displayedEvents.map((ev) => {
            const cfg = LAYER_CONFIGS[ev.layer]
            return (
              <button
                key={ev.id}
                onClick={() => {
                  selectEvent(ev)
                  flyTo(ev.lat, ev.lon, 1.7)
                }}
                className="shrink-0 w-56 p-2 rounded bg-white/[0.03] hover:bg-white/[0.07] border border-white/[0.07] text-left transition-colors"
              >
                <div className="flex items-center justify-between gap-1.5">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      className="w-1.5 h-1.5 rounded-full shrink-0"
                      style={{ backgroundColor: cfg.color }}
                    />
                    <span className="text-[10px] font-mono uppercase text-slate-400 truncate">
                      {cfg.label}
                    </span>
                  </div>
                  <span className="text-[10px] font-mono text-slate-500 shrink-0">
                    {formatRelativeTime(ev.timestamp)}
                  </span>
                </div>
                <div className="text-xs font-medium text-white truncate mt-1">{ev.title}</div>
                {ev.subtitle && (
                  <div className="text-[10px] text-slate-400 truncate mt-0.5">{ev.subtitle}</div>
                )}
              </button>
            )
          })
        )}
      </div>
    </section>
  )
}
