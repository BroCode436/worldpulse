import type { FreshnessState } from '../types/telemetry'

export function formatUtcClock(date: Date): string {
  return date.toISOString().replace('T', ' ').slice(0, 19) + ' UTC'
}

export function formatRelativeTime(iso?: string | null): string {
  if (!iso) return '—'
  const ts = Date.parse(iso)
  if (Number.isNaN(ts)) return '—'
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000))
  if (diffSec < 60) return `${diffSec}s ago`
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin}m ago`
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 48) return `${diffHr}h ago`
  return `${Math.floor(diffHr / 24)}d ago`
}

export function formatCoords(lat: number, lon: number): string {
  const latHem = lat >= 0 ? 'N' : 'S'
  const lonHem = lon >= 0 ? 'E' : 'W'
  return `${Math.abs(lat).toFixed(2)}°${latHem}, ${Math.abs(lon).toFixed(2)}°${lonHem}`
}

export function freshnessColor(state: FreshnessState): string {
  switch (state) {
    case 'live':
      return 'text-emerald-400'
    case 'delayed':
    case 'cached':
      return 'text-amber-400'
    case 'historical':
      return 'text-cyan-400'
    case 'loading':
      return 'text-blue-400'
    case 'unavailable':
    default:
      return 'text-rose-400'
  }
}

export function freshnessDotColor(state: FreshnessState): string {
  switch (state) {
    case 'live':
      return 'bg-emerald-400'
    case 'delayed':
    case 'cached':
      return 'bg-amber-400'
    case 'historical':
      return 'bg-cyan-400'
    case 'loading':
      return 'bg-blue-400 animate-pulse'
    case 'unavailable':
    default:
      return 'bg-rose-500'
  }
}
