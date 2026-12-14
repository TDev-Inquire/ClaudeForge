export type ThemeId = string
export type WindowModeName = string

declare module 'claude-code' {
  interface PluginState {
    nightforge: { isMenuOpen: boolean; activeId: ThemeId; windowMode: WindowModeName; fade: number; ctxPct: number; fivePct: number }
  }
}
