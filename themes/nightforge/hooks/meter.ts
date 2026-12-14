import type { Tokens } from './themes'

// The token meter beside the ⚙ chip: context fill as a glowing capsule, the
// five-hour limit as a thin rail under it. Colours come from the active theme;
// it runs faster and hotter as the context fills.

export type Heat = 'cool' | 'warm' | 'hot'

export function heatOf(ctx: number): Heat {
  if (ctx >= 75) return 'hot'
  if (ctx >= 50) return 'warm'
  return 'cool'
}

const W = 150
const H = 22
const PAD = 2
const TRACK_Y = 4
const TRACK_H = 10
const RAIL_Y = 17
const RAIL_H = 3

function clamp(v: number): number {
  return Math.max(0, Math.min(100, v))
}

// ctx and five are 0..100, or below 0 when not known yet.
export function meterSvg(t: Tokens, ctx: number, five: number): string {
  const heat = heatOf(ctx)
  const inner = W - PAD * 2
  const fillW = ctx < 0 ? 0 : Math.max(TRACK_H, (inner * clamp(ctx)) / 100)
  const railW = five < 0 ? 0 : (inner * clamp(five)) / 100
  const end = heat === 'hot' ? t.error : heat === 'warm' ? t.warn : t.accent2
  const railColor = five >= 80 ? t.error : five >= 50 ? t.warn : t.success
  const dur = heat === 'hot' ? 1.1 : heat === 'warm' ? 2.2 : 3.6
  const sparkX = PAD + fillW - TRACK_H / 2
  const cy = TRACK_Y + TRACK_H / 2
  const flicker = heat === 'hot'
    ? `<animate attributeName="opacity" values="1;0.72;1;0.86;1" dur="0.9s" repeatCount="indefinite"/>`
    : ''
  const known = ctx >= 0
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<defs>
<linearGradient id="nfm-fill" x1="0" x2="1" y1="0" y2="0">
<stop offset="0" stop-color="${t.accent}"/>
<stop offset="1" stop-color="${end}"/>
</linearGradient>
<linearGradient id="nfm-shine" x1="0" x2="1" y1="0" y2="0">
<stop offset="0" stop-color="#FFFFFF" stop-opacity="0"/>
<stop offset="0.5" stop-color="#FFFFFF" stop-opacity="0.55"/>
<stop offset="1" stop-color="#FFFFFF" stop-opacity="0"/>
</linearGradient>
<radialGradient id="nfm-spark">
<stop offset="0" stop-color="#FFFFFF"/>
<stop offset="0.4" stop-color="${end}"/>
<stop offset="1" stop-color="${end}" stop-opacity="0"/>
</radialGradient>
<clipPath id="nfm-clip"><rect x="${PAD}" y="${TRACK_Y}" width="${fillW.toFixed(1)}" height="${TRACK_H}" rx="${TRACK_H / 2}"/></clipPath>
</defs>
<rect x="${PAD}" y="${TRACK_Y}" width="${inner}" height="${TRACK_H}" rx="${TRACK_H / 2}" fill="${t.bgOverlay}" stroke="${t.border}" stroke-width="1"/>
${known ? `<g clip-path="url(#nfm-clip)">${flicker}
<rect x="${PAD}" y="${TRACK_Y}" width="${inner}" height="${TRACK_H}" fill="url(#nfm-fill)"/>
<rect y="${TRACK_Y}" width="40" height="${TRACK_H}" fill="url(#nfm-shine)">
<animate attributeName="x" from="${PAD - 40}" to="${(PAD + fillW).toFixed(1)}" dur="${dur}s" repeatCount="indefinite"/>
</rect>
</g>
<circle cx="${sparkX.toFixed(1)}" cy="${cy}" r="7" fill="url(#nfm-spark)">
<animate attributeName="r" values="5;8;5" dur="${(dur / 2).toFixed(2)}s" repeatCount="indefinite"/>
<animate attributeName="opacity" values="0.6;1;0.6" dur="${(dur / 2).toFixed(2)}s" repeatCount="indefinite"/>
</circle>` : `<rect x="${PAD}" y="${TRACK_Y}" width="30" height="${TRACK_H}" rx="${TRACK_H / 2}" fill="${t.accent}" opacity="0.35">
<animate attributeName="x" from="${PAD}" to="${PAD + inner - 30}" dur="1.6s" repeatCount="indefinite"/>
</rect>`}
<rect x="${PAD}" y="${RAIL_Y}" width="${inner}" height="${RAIL_H}" rx="1.5" fill="${t.bgOverlay}"/>
${railW > 0 ? `<rect x="${PAD}" y="${RAIL_Y}" width="${railW.toFixed(1)}" height="${RAIL_H}" rx="1.5" fill="${railColor}" opacity="0.9"/>` : ''}
</svg>`
}

// Terminal stand-in: ▰▰▰▱▱▱▱▱
export function meterBar(ctx: number): string {
  if (ctx < 0) return '▱▱▱▱▱▱▱▱'
  const n = Math.round((clamp(ctx) / 100) * 8)
  return '▰'.repeat(n) + '▱'.repeat(8 - n)
}

export function meterLabel(ctx: number, five: number): string {
  const c = ctx < 0 ? 'ctx …' : `ctx ${Math.round(ctx)}%`
  return five < 0 ? c : `${c} · 5h ${Math.round(five)}%`
}
