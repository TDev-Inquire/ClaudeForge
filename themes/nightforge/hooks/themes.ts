import type { ThemeColors, ThemeSetArgs, ThemeStyle } from 'claude-code'

import { makeColors } from './make-colors.js'
import { SCENE as SYNTHWAVE_SCENE } from './synthwave-scene'
import * as forge from './forge-scene'
import * as rainWindow from './rain-window-scene'
import * as deepSpace from './deep-space-scene'
import * as aurora from './aurora-scene'
import * as glyphRain from './glyph-rain-scene'
import * as lofiRoom from './lofi-room-scene'
import * as koiPond from './koi-pond-scene'
import * as vaporGrid from './vapor-grid-scene'

// One token set, shared by every theme in the pack. Each theme fills the same
// names; the look is built from them the same way, so switching swaps values only.
type Hex = `#${string}`

export type Tokens = {
  bgBase: Hex // page
  bgRaised: Hex // Claude's messages, cards
  bgOverlay: Hex // tool rows, menus, code
  border: Hex
  text: Hex
  textSecondary: Hex
  textMuted: Hex
  accent: Hex
  accent2: Hex
  success: Hex
  warn: Hex
  error: Hex
}

export type ThemeDef = {
  id: string
  label: string
  blurb: string
  mode: 'dark' | 'light'
  tokens: Tokens
  codeTheme?: string
  text?: ThemeStyle['Text'] // per-theme type (mono, larger, ...)
  pad?: number // message padding
  glow?: number // accent radial strength at the top corner, 0..1
  grain?: number // grain opacity, 0..1
  scene?: string // a hand-made scene instead of the built one
}

export const THEMES: readonly ThemeDef[] = [
  {
    id: 'nightforge',
    label: 'Nightforge',
    blurb: 'all-in-one: violet-black layers, cyan accent',
    mode: 'dark',
    tokens: {
      bgBase: '#0E0C14',
      bgRaised: '#16131F',
      bgOverlay: '#1E1A2A',
      border: '#2A2538',
      text: '#E6E3EE',
      textSecondary: '#C2BDCF',
      textMuted: '#9A94AB',
      accent: '#5CE1E6',
      accent2: '#B48CFF',
      success: '#6EE7A8',
      warn: '#F5C46B',
      error: '#FF6B81',
    },
    codeTheme: 'one-dark',
    text: { fontSize: 15, lineHeight: 23 },
    pad: 14,
    glow: 0.14,
    grain: 0.025,
  },
  {
    id: 'terminal-bloom',
    label: 'Terminal Bloom',
    blurb: 'code style: near-black, phosphor green, crisp mono',
    mode: 'dark',
    tokens: {
      bgBase: '#07090A',
      bgRaised: '#0D1112',
      bgOverlay: '#131819',
      border: '#1F2829',
      text: '#D9E8DD',
      textSecondary: '#AFC2B4',
      textMuted: '#82988A',
      accent: '#7CFF9B',
      accent2: '#FFB347',
      success: '#4FE0C0',
      warn: '#FFD166',
      error: '#FF6B6B',
    },
    codeTheme: 'github-dark',
    text: { fontFamily: ['code'], fontSize: 14, lineHeight: 21, letterSpacing: 0 },
    pad: 12,
    glow: 0.1,
    grain: 0.03,
  },
  {
    id: 'lumen',
    label: 'Lumen',
    blurb: 'chat style: soft slate, periwinkle, larger roomy text',
    mode: 'dark',
    tokens: {
      bgBase: '#1B1D24',
      bgRaised: '#22252E',
      bgOverlay: '#2A2D38',
      border: '#353946',
      text: '#E6EAF2',
      textSecondary: '#C1C8D6',
      textMuted: '#99A1B2',
      accent: '#8AB4FF',
      accent2: '#C3A6FF',
      success: '#7DD3A8',
      warn: '#E8C07A',
      error: '#FF8A8A',
    },
    codeTheme: 'nord',
    text: { fontSize: 16, lineHeight: 27 },
    pad: 18,
    glow: 0.12,
    grain: 0.02,
  },
  {
    id: 'daybreak',
    label: 'Daybreak',
    blurb: 'light: warm paper, ink blue',
    mode: 'light',
    tokens: {
      bgBase: '#F7F5F0',
      bgRaised: '#FBFAF7',
      bgOverlay: '#FEFDFB',
      border: '#E2DED4',
      text: '#1C1A22',
      textSecondary: '#3D3A45',
      textMuted: '#5D5967',
      accent: '#2B6CB0',
      accent2: '#7A5AC0',
      success: '#2F7D4F',
      warn: '#A0640F',
      error: '#B83A4B',
    },
    codeTheme: 'github-light',
    text: { fontSize: 15, lineHeight: 23 },
    pad: 14,
    glow: 0.1,
    grain: 0.03,
  },
  {
    id: 'synthwave',
    label: 'Synthwave',
    blurb: 'neon sunset, rolling grid, palms and shooting stars',
    mode: 'dark',
    tokens: {
      bgBase: '#120822',
      bgRaised: '#190D2E',
      bgOverlay: '#20123A',
      border: '#3A2160',
      text: '#F7ECFF',
      textSecondary: '#D7C4EF',
      textMuted: '#B39DD2',
      accent: '#FF3FA4',
      accent2: '#29D3FF',
      success: '#39E6B0',
      warn: '#FFB547',
      error: '#FF4D6D',
    },
    codeTheme: 'dracula',
    pad: 14,
    scene: SYNTHWAVE_SCENE,
  },
  ...[forge, rainWindow, deepSpace, aurora, glyphRain, lofiRoom, koiPond, vaporGrid].map(fromScene),
]

type SceneModule = {
  SCENE: string
  PALETTE: { id: string; label: string; blurb: string; codeTheme: string; tokens: { [K in keyof Tokens]: string } }
}

// Each animated scene ships its own palette beside it, so the look and the picture match.
function fromScene(m: SceneModule): ThemeDef {
  const p = m.PALETTE
  return { id: p.id, label: p.label, blurb: p.blurb, mode: 'dark', tokens: p.tokens as Tokens, codeTheme: p.codeTheme, pad: 14, scene: m.SCENE }
}

export const DEFAULT_THEME = 'nightforge'

export function findTheme(query: string): ThemeDef | undefined {
  const q = query.trim().toLowerCase().replace(/\s+/g, '-')
  if (q === '') return undefined
  return THEMES.find(t => t.id === q) ?? THEMES.find(t => t.id.startsWith(q) || t.label.toLowerCase().startsWith(q.replace(/-/g, ' ')))
}

function alpha(hex: Hex, a: number): `#${string}` {
  const byte = Math.round(Math.max(0, Math.min(1, a)) * 255)
  return `${hex}${byte.toString(16).padStart(2, '0')}`
}

// --- colors -----------------------------------------------------------------

export type WindowMode = 'solid' | 'glass'
export const WINDOW_MODES: readonly WindowMode[] = ['solid', 'glass']

export function buildColors(t: ThemeDef): { colors: ThemeColors; problems: string[] } {
  const k = t.tokens
  const half = {
    gray: {
      anchors: {
        'surface-0': k.bgBase,
        'surface-1': k.bgRaised,
        'surface-2': k.bgOverlay,
        // dark: menus one step up, kept close so muted text still reads;
        // light: surface-3 must match surface-2.
        ...(t.mode === 'dark' ? { 'surface-3': k.border } : { 'surface-3': k.bgOverlay }),
        'text-primary': k.text,
        'text-secondary': k.textSecondary,
        'text-muted': k.textMuted,
      },
    },
    git: { added: k.success, removed: k.error, modified: k.warn, merged: k.accent2 },
  }
  const { theme, problems } = makeColors({
    label: `ClaudeForge ${t.label}`,
    id: `claudeforge-${t.id}`,
    roles: { accent: k.accent, danger: k.error, success: k.success, warning: k.warn, pro: k.accent2 },
    only: t.mode,
    [t.mode]: half,
    ...(t.codeTheme ? { codeTheme: { [t.mode]: t.codeTheme } } : {}),
  })
  const inputs = theme.inputs[t.mode]
  if (inputs) {
    Object.assign(inputs, {
      'bg-user-message': k.bgBase,
      'text-user-message': k.text,
      'bg-assistant-message': k.bgRaised,
      'text-assistant-message': k.text,
    })
  }
  return { colors: theme, problems }
}

// --- backdrop: faint accent radial at the top-right + fine grain, still ----

export function buildScene(t: ThemeDef): string {
  if (t.scene) return t.scene
  const k = t.tokens
  const glow = t.glow ?? 0.12
  const grain = t.grain ?? 0.025
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice">',
    '<defs>',
    `<radialGradient id="glow" cx="1" cy="0" r="0.85" gradientUnits="objectBoundingBox">`,
    `<stop offset="0" stop-color="${k.accent}" stop-opacity="${glow}"/>`,
    `<stop offset="0.45" stop-color="${k.accent2}" stop-opacity="${(glow * 0.35).toFixed(3)}"/>`,
    `<stop offset="1" stop-color="${k.accent}" stop-opacity="0"/>`,
    '</radialGradient>',
    '<filter id="grain" x="0" y="0" width="100%" height="100%">',
    '<feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" stitchTiles="stitch"/>',
    '<feColorMatrix type="saturate" values="0"/>',
    '</filter>',
    '</defs>',
    `<rect width="1600" height="1000" fill="${k.bgBase}"/>`,
    '<rect width="1600" height="1000" fill="url(#glow)"/>',
    `<rect width="1600" height="1000" filter="url(#grain)" opacity="${grain}"/>`,
    '</svg>',
  ].join('')
}

// --- message rows ----------------------------------------------------------

export type LookOptions = { window?: WindowMode }

export function buildStyle(t: ThemeDef, opts: LookOptions = {}): ThemeStyle {
  const k = t.tokens
  const pad = t.pad ?? 14
  // Glass mode: every row goes see-through so the backdrop shows behind the words.
  const glass = opts.window === 'glass'
  const see = (hex: Hex, solid: number, clear: number) => alpha(hex, glass ? clear : solid)
  const userBg = k.bgBase
  return {
    ...(t.text ? { Text: t.text } : {}),
    Heading: { color: k.text, fontWeight: 'semibold', letterSpacing: 0.2 },
    // Person: on the page colour, a thin accent-2 edge down the left.
    UserMessage: {
      color: k.text,
      backgroundColor: see(userBg, 1, 0.35),
      paddingY: Math.round(pad * 0.75),
      paddingLeft: pad + 2,
      paddingRight: pad,
      fill: {
        vector: {
          viewBox: 32,
          slice: [10, 10, 10, 10],
          paths: [
            { d: 'M0 0H24A8 8 0 0 1 32 8V24A8 8 0 0 1 24 32H0Z', color: see(userBg, 1, 0.35) },
            { d: 'M0 0H2.5V32H0Z', color: k.accent2 },
          ],
        },
      },
    },
    // Claude: on bg-raised, 1pt border, 10pt corners.
    AssistantMessage: {
      color: k.text,
      backgroundColor: see(k.bgRaised, 1, 0.42),
      borderColor: see(k.border, 1, 0.6),
      borderWidth: 1,
      radius: 10,
      padding: pad,
      ...(glass ? { shadow: { y: 2, blur: 14, color: alpha(k.bgBase, 0.35) } } : {}),
    },
    // Tool rows: overlay surface, 8pt corners, muted words in the code font.
    ToolUse: {
      color: k.textSecondary,
      backgroundColor: see(k.bgOverlay, 1, 0.5),
      borderColor: see(k.border, 1, 0.55),
      borderWidth: 1,
      radius: 8,
      paddingX: 10,
      fontFamily: ['code'],
    },
  }
}

export function buildLook(t: ThemeDef, opts: LookOptions = {}): { look: ThemeSetArgs; plain: ThemeSetArgs; problems: string[] } {
  const { colors, problems } = buildColors(t)
  const plain: ThemeSetArgs = {
    colors,
    overrideColorScheme: t.mode,
    backdrop: {
      scene: t.id,
      glass: opts.window === 'glass'
        ? { blur: 12, tint: t.tokens.bgBase, opacity: 0.2 }
        : { blur: 24, tint: t.tokens.bgBase, opacity: t.scene ? 0.7 : 0.86 },
    },
  }
  return { look: { ...plain, style: buildStyle(t, opts) }, plain, problems }
}
