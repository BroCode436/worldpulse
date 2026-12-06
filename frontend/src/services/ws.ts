import type { LayerId, LayerStatus, NormalizedEvent } from '../types/telemetry'

export type TelemetryWSMessage =
  | {
      type: 'status_snapshot'
      utc_time: string
      layers: LayerStatus[]
    }
  | {
      type: 'layer_update'
      layer: LayerId
      status: LayerStatus
      event_count: number
      events?: NormalizedEvent[] | null
    }
  | {
      type: 'pong'
      utc_time: string
    }

function resolveWsUrl(): string {
  const configured = import.meta.env.VITE_WS_URL as string | undefined
  if (configured && configured.trim().length > 0) return configured.trim()
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${proto}//${window.location.host}/ws/telemetry`
}

export class TelemetrySocketClient {
  private ws: WebSocket | null = null
  private reconnectTimer: number | null = null
  private pingTimer: number | null = null
  private closedManually = false
  private retryMs = 1500
  private onMessage: (msg: TelemetryWSMessage) => void
  private onConnectionChange: (connected: boolean) => void

  constructor(
    onMessage: (msg: TelemetryWSMessage) => void,
    onConnectionChange: (connected: boolean) => void
  ) {
    this.onMessage = onMessage
    this.onConnectionChange = onConnectionChange
  }

  connect(): void {
    this.closedManually = false
    const url = resolveWsUrl()
    try {
      this.ws = new WebSocket(url)
    } catch {
      this.scheduleReconnect()
      return
    }

    this.ws.onopen = () => {
      this.retryMs = 1500
      this.onConnectionChange(true)
      this.pingTimer = window.setInterval(() => {
        if (this.ws?.readyState === WebSocket.OPEN) {
          this.ws.send('ping')
        }
      }, 25000)
    }

    this.ws.onmessage = (ev) => {
      try {
        const parsed = JSON.parse(ev.data) as TelemetryWSMessage
        this.onMessage(parsed)
      } catch {
        // Ignore malformed frames
      }
    }

    this.ws.onclose = () => {
      this.onConnectionChange(false)
      this.clearTimers()
      if (!this.closedManually) {
        this.scheduleReconnect()
      }
    }

    this.ws.onerror = () => {
      this.ws?.close()
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer !== null) return
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null
      this.retryMs = Math.min(15000, this.retryMs * 1.5)
      this.connect()
    }, this.retryMs)
  }

  private clearTimers(): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer)
      this.pingTimer = null
    }
  }

  disconnect(): void {
    this.closedManually = true
    this.clearTimers()
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    if (this.ws) {
      this.ws.close()
      this.ws = null
    }
  }
}
