import React, { useEffect, useRef, useState } from 'react'
import {
  Activity,
  BarChart3,
  Eye,
  EyeOff,
  Loader2,
  MapPin,
  Search,
  Settings,
  X,
} from 'lucide-react'
import { searchLocations } from '../services/api'
import { useWorldPulseStore } from '../store/useWorldPulseStore'
import type { GeocodeResult } from '../types/telemetry'
import { formatUtcClock } from '../utils/format'

interface TopBarProps {
  onSelectCity: (city: GeocodeResult) => void
}

export const TopBar: React.FC<TopBarProps> = ({ onSelectCity }) => {
  const [utcNow, setUtcNow] = useState(() => new Date())
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<GeocodeResult[]>([])
  const [searching, setSearching] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)

  const wsConnected = useWorldPulseStore((s) => s.wsConnected)
  const layerStatuses = useWorldPulseStore((s) => s.layerStatuses)
  const replayMode = useWorldPulseStore((s) => s.replayMode)
  const replayTimestamp = useWorldPulseStore((s) => s.replayTimestamp)
  const immersiveMode = useWorldPulseStore((s) => s.immersiveMode)
  const setAnalyticsOpen = useWorldPulseStore((s) => s.setAnalyticsOpen)
  const setSettingsOpen = useWorldPulseStore((s) => s.setSettingsOpen)
  const toggleImmersiveMode = useWorldPulseStore((s) => s.toggleImmersiveMode)

  const searchBoxRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const id = window.setInterval(() => setUtcNow(new Date()), 1000)
    return () => window.clearInterval(id)
  }, [])

  // Debounced geocoding search with AbortController
  useEffect(() => {
    const trimmed = query.trim()
    if (trimmed.length < 2) {
      setResults([])
      setSearching(false)
      return
    }
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      setSearching(true)
      try {
        const res = await searchLocations(trimmed, controller.signal)
        setResults(res)
        setSearchOpen(true)
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          setResults([])
        }
      } finally {
        setSearching(false)
      }
    }, 320)

    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [query])

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setSearchOpen(false)
      }
    }
    document.addEventListener('mousedown', onDocClick)
    return () => document.removeEventListener('mousedown', onDocClick)
  }, [])

  const statusList = Object.values(layerStatuses)
  const liveCount = statusList.filter((s) => s?.status === 'live').length
  const totalCount = statusList.length || 13
  const cachedCount = statusList.filter((s) => s?.status === 'cached' || s?.status === 'delayed').length

  return (
    <header className="fixed top-0 left-0 right-0 z-30 h-12 px-4 flex items-center justify-between border-b border-white/[0.08] bg-[#06090F]/85 backdrop-blur-xl">
      {/* Left: Brand + Live / Historical Status */}
      <div className="flex items-center gap-4">
        <div className="flex items-center gap-2.5">
          <div className="w-6 h-6 rounded-full border border-cyan-400/50 flex items-center justify-center bg-cyan-500/10">
            <div className="w-2 h-2 rounded-full bg-cyan-400 shadow-[0_0_8px_#22d3ee]" />
          </div>
          <span className="text-sm font-semibold tracking-[0.12em] uppercase text-white">
            WorldPulse
          </span>
        </div>

        <div className="hidden sm:flex items-center gap-2 pl-3 border-l border-white/[0.08]">
          {replayMode ? (
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-cyan-500/15 border border-cyan-400/30 text-[11px] font-mono text-cyan-300">
              <span className="w-1.5 h-1.5 rounded-full bg-cyan-400" />
              HISTORICAL REPLAY · {replayTimestamp.slice(0, 16).replace('T', ' ')} UTC
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/25 text-[11px] font-mono text-emerald-300">
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  wsConnected ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'
                }`}
              />
              {wsConnected ? 'LIVE TELEMETRY' : 'RECONNECTING'}
            </span>
          )}
        </div>
      </div>

      {/* Center: Global Search */}
      <div ref={searchBoxRef} className="relative w-64 md:w-96 mx-3">
        <div className="flex items-center h-8 px-2.5 rounded bg-white/[0.04] border border-white/[0.09] focus-within:border-cyan-400/50 transition-colors">
          <Search className="w-3.5 h-3.5 text-slate-400 mr-2 shrink-0" />
          <input
            type="text"
            value={query}
            onFocus={() => results.length > 0 && setSearchOpen(true)}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search city, country, or region..."
            className="w-full bg-transparent text-xs text-white placeholder-slate-500 focus:outline-none"
          />
          {searching ? (
            <Loader2 className="w-3.5 h-3.5 text-cyan-400 animate-spin ml-1 shrink-0" />
          ) : query ? (
            <button
              onClick={() => {
                setQuery('')
                setResults([])
                setSearchOpen(false)
              }}
              className="text-slate-400 hover:text-white ml-1"
              aria-label="Clear search"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          ) : null}
        </div>

        {searchOpen && results.length > 0 && (
          <div className="absolute left-0 right-0 mt-1.5 rounded border border-white/10 bg-[#0A0E16]/95 backdrop-blur-xl shadow-2xl overflow-hidden z-50">
            {results.map((item) => (
              <button
                key={item.id}
                onClick={() => {
                  onSelectCity(item)
                  setSearchOpen(false)
                  setQuery(`${item.name}${item.country ? `, ${item.country}` : ''}`)
                }}
                className="w-full px-3 py-2 text-left hover:bg-white/[0.06] flex items-center justify-between border-b border-white/[0.05] last:border-b-0 transition-colors"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <MapPin className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                  <div className="truncate">
                    <span className="text-xs font-medium text-white">{item.name}</span>
                    <span className="text-[11px] text-slate-400 ml-1.5">
                      {[item.admin1, item.country].filter(Boolean).join(', ')}
                    </span>
                  </div>
                </div>
                <span className="text-[10px] font-mono text-slate-500 shrink-0 ml-2">
                  {item.lat.toFixed(2)}, {item.lon.toFixed(2)}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Right: UTC Clock, Freshness, Analytics, Settings, Immersive */}
      <div className="flex items-center gap-2">
        <div className="hidden lg:flex items-center gap-1.5 px-2.5 py-1 rounded bg-white/[0.03] border border-white/[0.06] text-[11px] font-mono text-slate-300">
          {formatUtcClock(utcNow)}
        </div>

        <button
          onClick={() => setAnalyticsOpen(true)}
          className="hidden md:flex items-center gap-1.5 h-8 px-2.5 rounded border border-white/[0.08] bg-white/[0.03] hover:bg-white/[0.07] text-[11px] text-slate-300 transition-colors"
          title="Global Analytics & Data Source Health"
        >
          <Activity className="w-3.5 h-3.5 text-cyan-400" />
          <span className="font-mono">
            {liveCount}/{totalCount} LIVE
          </span>
          {cachedCount > 0 && <span className="text-amber-400 font-mono">· {cachedCount} CACHED</span>}
        </button>

        <button
          onClick={() => setAnalyticsOpen(true)}
          className="md:hidden h-8 w-8 flex items-center justify-center rounded border border-white/[0.08] bg-white/[0.03] hover:bg-white/[0.07] text-slate-300"
          title="Global Analytics"
        >
          <BarChart3 className="w-3.5 h-3.5" />
        </button>

        <button
          onClick={toggleImmersiveMode}
          className="h-8 w-8 flex items-center justify-center rounded border border-white/[0.08] bg-white/[0.03] hover:bg-white/[0.07] text-slate-300 transition-colors"
          title={immersiveMode ? 'Show Panels' : 'Immersive Globe Mode'}
        >
          {immersiveMode ? <Eye className="w-3.5 h-3.5 text-cyan-400" /> : <EyeOff className="w-3.5 h-3.5" />}
        </button>

        <button
          onClick={() => setSettingsOpen(true)}
          className="h-8 w-8 flex items-center justify-center rounded border border-white/[0.08] bg-white/[0.03] hover:bg-white/[0.07] text-slate-300 transition-colors"
          title="Display & Performance Settings"
        >
          <Settings className="w-3.5 h-3.5" />
        </button>
      </div>
    </header>
  )
}
