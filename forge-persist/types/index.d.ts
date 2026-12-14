export type PersistDraft = {
  outcome: string
  constraints: string
  verify: string
  hours: string
  cap: string
  protect: string
}

export type PersistView = {
  isActive: boolean
  outcome: string
  verify: string
  attempts: number
  cap: number
  deadline: number
  lastExit: number | null
  lastOutput: string
  endText: string
}

declare module 'claude-code' {
  interface PluginState {
    'forge-persist': { draft: Shaped<PersistDraft>; view: Shaped<PersistView | null>; problem: Shaped<string>; busy: Shaped<boolean> }
  }
}
