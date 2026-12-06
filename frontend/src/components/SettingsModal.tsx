import React from 'react'
import { Sliders, X } from 'lucide-react'
import { useWorldPulseStore } from '../store/useWorldPulseStore'
import type { PerformanceTier } from '../types/telemetry'

export const SettingsModal: React.FC = () => {
  const open = useWorldPulseStore((s) => s.settingsOpen)
  const setOpen = useWorldPulseStore((s) => s.setSettingsOpen)
  const autoRotate = useWorldPulseStore((s) => s.autoRotate)
  const showDayNight = useWorldPulseStore((s) => s.showDayNight)
  const showClouds = useWorldPulseStore((s) => s.showClouds)
  const showAtmosphere = useWorldPulseStore((s) => s.showAtmosphere)
  const showFlightArcs = useWorldPulseStore((s) => s.showFlightArcs)
  const performanceTier = useWorldPulseStore((s) => s.performanceTier)

  const setAutoRotate = useWorldPulseStore((s) => s.setAutoRotate)
  const setShowDayNight = useWorldPulseStore((s) => s.setShowDayNight)
  const setShowClouds = useWorldPulseStore((s) => s.setShowClouds)
  const setShowAtmosphere = useWorldPulseStore((s) => s.setShowAtmosphere)
  const setShowFlightArcs = useWorldPulseStore((s) => s.setShowFlightArcs)
  const setPerformanceTier = useWorldPulseStore((s) => s.setPerformanceTier)

  if (!open) return null

  const toggles = [
    { label: 'Real-Time Solar Day / Night Terminator', value: showDayNight, set: setShowDayNight },
    { label: 'Atmospheric Cloud Layer', value: showClouds, set: setShowClouds },
    { label: 'Atmospheric Rayleigh Scattering Glow', value: showAtmosphere, set: setShowAtmosphere },
    { label: 'Flight & Storm Trajectory Arcs', value: showFlightArcs, set: setShowFlightArcs },
    { label: 'Gentle Globe Auto-Rotation', value: autoRotate, set: setAutoRotate },
  ]

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
      <div className="w-full max-w-md hud-panel rounded border border-white/15 overflow-hidden shadow-2xl">
        <div className="px-4 py-3 border-b hud-divider flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sliders className="w-4 h-4 text-cyan-400" />
            <h2 className="text-xs font-semibold uppercase tracking-[0.14em] text-white">
              Globe & Performance Settings
            </h2>
          </div>
          <button
            onClick={() => setOpen(false)}
            className="text-slate-400 hover:text-white p-1"
            aria-label="Close settings"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4">
          <div className="space-y-2.5">
            {toggles.map((item) => (
              <div
                key={item.label}
                onClick={() => item.set(!item.value)}
                className="flex items-center justify-between py-1 cursor-pointer select-none"
              >
                <span className="text-xs text-slate-200">{item.label}</span>
                <div
                  className={`w-8 h-4.5 rounded-full p-0.5 transition-colors ${
                    item.value ? 'bg-cyan-500/80' : 'bg-white/10'
                  }`}
                >
                  <div
                    className={`w-3.5 h-3.5 rounded-full bg-white transition-transform ${
                      item.value ? 'translate-x-3.5' : 'translate-x-0'
                    }`}
                  />
                </div>
              </div>
            ))}
          </div>

          <div className="pt-2 border-t hud-divider">
            <div className="text-[11px] font-medium text-slate-300 mb-2">
              Rendering Density / Device Performance Tier
            </div>
            <div className="grid grid-cols-3 gap-2">
              {(['high', 'balanced', 'low'] as PerformanceTier[]).map((tier) => (
                <button
                  key={tier}
                  onClick={() => setPerformanceTier(tier)}
                  className={`py-1.5 rounded border text-xs capitalize transition-colors ${
                    performanceTier === tier
                      ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200 font-medium'
                      : 'bg-white/[0.03] border-white/[0.08] text-slate-400 hover:text-white'
                  }`}
                >
                  {tier}
                </button>
              ))}
            </div>
            <p className="text-[10px] text-slate-500 mt-1.5">
              Adjusts marker level-of-detail cap, starfield density, and WebGL pixel ratio.
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}
