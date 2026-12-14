export type VoicePhase =
  | 'off'
  | 'setup'
  | 'starting'
  | 'listening'
  | 'muted'
  | 'hearing'
  | 'transcribing'
  | 'thinking'
  | 'speaking'
  | 'error'

export type VoiceSettings = {
  duck: boolean
  duckLevel: number
  aec: boolean
  voice: string
  speed: number
  hotkey: string
  autostart: boolean
}

export type VoiceStatus = { phase: VoicePhase; detail: string; heard: string }

declare module 'claude-code' {
  interface PluginState {
    'forge-voice': { status: VoiceStatus; settings: VoiceSettings }
  }
}
