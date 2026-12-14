// Aurora scene: a deep winter night sky with soft green and teal curtains of
// light (and a hint of violet) swaying slowly across the upper sky, faint
// twinkling stars, a far snowy ridge and a dark spruce treeline along the
// bottom, and a cool glow of the aurora reflected on the snow.
// Every moving part has a resting place in plain markup, so with reduced
// motion (animations stripped) it still looks like a finished picture.
// Motion is kept slow: opacity only breathes over many seconds, never flashes.

const W = 1600
const H = 900
const SNOW_Y = 800 // where the treeline meets the snowfield

function n(v: number): string {
  return (Math.round(v * 10) / 10).toString()
}

// Deterministic randomness, so every redraw is identical.
function seeded(start: number): () => number {
  let seed = start
  return () => {
    seed = (seed * 9301 + 49297) % 233280
    return seed / 233280
  }
}

// A curtain of light: a wavy band from x -300 to 1900 (wide enough to sway and
// still cover an ultrawide crop). The lower edge is the bright hem; the upper
// edge rises higher and fades out through the gradient.
type Band = { base: number; amp: number; len: number; tall: number; phase: number }
function bandPath(b: Band): string {
  const top: string[] = []
  const bottom: string[] = []
  for (let x = -300; x <= 1900; x += 50) {
    const w = Math.sin(x / b.len + b.phase) * b.amp + Math.sin(x / (b.len * 0.43) + b.phase * 2.1) * b.amp * 0.35
    const y = b.base + w
    bottom.push(`${x} ${n(y)}`)
    const t = y - b.tall - Math.sin(x / (b.len * 0.7) + b.phase * 1.3) * b.tall * 0.35
    top.push(`${x} ${n(t)}`)
  }
  return `M${bottom.join(' L')} L${top.reverse().join(' L')} Z`
}
// Just the bright hem, stroked with short dashes so the dashes read as rays.
function hemPath(b: Band): string {
  const pts: string[] = []
  for (let x = -300; x <= 1900; x += 50) {
    const w = Math.sin(x / b.len + b.phase) * b.amp + Math.sin(x / (b.len * 0.43) + b.phase * 2.1) * b.amp * 0.35
    pts.push(`${x} ${n(b.base + w - 26)}`)
  }
  return `M${pts.join(' L')}`
}

const BANDS: readonly { b: Band; fill: string; sway: number; breathe: number; delay: number }[] = [
  { b: { base: 250, amp: 55, len: 260, tall: 190, phase: 0.4 }, fill: 'curtV', sway: 46, breathe: 17, delay: -6 },
  { b: { base: 300, amp: 48, len: 230, tall: 170, phase: 2.2 }, fill: 'curtG', sway: 38, breathe: 13, delay: -2 },
  { b: { base: 360, amp: 40, len: 300, tall: 150, phase: 4.1 }, fill: 'curtT', sway: 52, breathe: 15, delay: -9 },
  { b: { base: 215, amp: 35, len: 190, tall: 120, phase: 5.3 }, fill: 'curtG', sway: 44, breathe: 19, delay: -12 },
]

function curtains(): string {
  let out = ''
  for (const { b, fill, sway, breathe, delay } of BANDS) {
    out +=
      `<g class="sway" style="animation-duration:${sway}s;animation-delay:${delay}s">` +
      `<g class="breathe" opacity=".8" style="animation-duration:${breathe}s;animation-delay:${delay}s">` +
      `<path d="${bandPath(b)}" fill="url(#${fill})" filter="url(#blurBig)"/>` +
      `</g></g>`
  }
  return out
}

// Rays along the two brightest hems.
function rays(): string {
  return [BANDS[1]!, BANDS[2]!]
    .map(
      ({ b, sway, delay }, i) =>
        `<g class="sway" style="animation-duration:${sway}s;animation-delay:${delay}s">` +
        `<path class="ray" filter="url(#blurRay)" d="${hemPath(b)}" style="animation-delay:${-i * 30}s"/></g>`,
    )
    .join('')
}

function stars(): string {
  const rand = seeded(11)
  let out = ''
  for (let i = 0; i < 110; i++) {
    const x = Math.round(rand() * W)
    const y = Math.round(Math.pow(rand(), 1.3) * 600)
    const r = (0.5 + rand() * 1.1).toFixed(1)
    const dur = (7 + rand() * 7).toFixed(1)
    const delay = (-rand() * 14).toFixed(1)
    const cls = rand() > 0.85 ? 'star cool' : 'star'
    out += `<circle class="${cls}" cx="${x}" cy="${y}" r="${r}" style="animation-duration:${dur}s;animation-delay:${delay}s"/>`
  }
  return out
}

// Ridge heights as a sum of a few sines, sampled across the width.
function ridge(base: number, a: number, seed: number, step: number): number[] {
  const rand = seeded(seed)
  const p1 = rand() * 6
  const p2 = rand() * 6
  const p3 = rand() * 6
  const ys: number[] = []
  for (let x = 0; x <= W; x += step) {
    const jag = (rand() - 0.5) * a * 0.25
    ys.push(base - a * (0.55 * Math.sin(x / 210 + p1) + 0.3 * Math.sin(x / 97 + p2) + 0.15 * Math.sin(x / 41 + p3)) + jag)
  }
  return ys
}
function ridgeFill(ys: number[], step: number): string {
  let d = `M0 ${H} L0 ${n(ys[0]!)}`
  for (let i = 1; i < ys.length; i++) d += ` L${i * step} ${n(ys[i]!)}`
  return `${d} L${W} ${H} Z`
}
function ridgeLine(ys: number[], step: number): string {
  let d = `M0 ${n(ys[0]!)}`
  for (let i = 1; i < ys.length; i++) d += ` L${i * step} ${n(ys[i]!)}`
  return d
}

const FAR_STEP = 40
const FAR = ridge(655, 60, 3, FAR_STEP)
const NEAR_STEP = 50
const NEAR = ridge(760, 28, 5, NEAR_STEP)

function nearAt(x: number): number {
  const i = Math.min(NEAR.length - 2, Math.max(0, Math.floor(x / NEAR_STEP)))
  const f = x / NEAR_STEP - i
  return NEAR[i]! * (1 - f) + NEAR[i + 1]! * f
}

// A spruce: a narrow stepped triangle, all trees merged into one path.
function spruce(x: number, y: number, h: number): string {
  const w = h * 0.42
  const p = (dx: number, dy: number) => `${n(x + dx * w)} ${n(y - dy * h)}`
  return (
    `M${p(0, 1)} L${p(0.2, 0.68)} L${p(0.1, 0.68)} L${p(0.34, 0.38)} L${p(0.2, 0.38)} L${p(0.5, 0.04)}` +
    ` L${p(0.06, 0.04)} L${p(0.06, -0.05)} L${p(-0.06, -0.05)} L${p(-0.06, 0.04)} L${p(-0.5, 0.04)}` +
    ` L${p(-0.2, 0.38)} L${p(-0.34, 0.38)} L${p(-0.1, 0.68)} L${p(-0.2, 0.68)} Z`
  )
}
function treeline(): string {
  const rand = seeded(23)
  let d = ''
  let x = -10
  while (x < W + 10) {
    // Taller and denser toward the edges, low in the middle.
    const edge = Math.abs(x - W / 2) / (W / 2) // 0 centre .. 1 edge
    const h = 18 + edge * edge * 70 + rand() * 22
    const y = nearAt(Math.max(0, Math.min(W, x))) + 6 + rand() * 6
    d += spruce(x, y, h)
    x += 9 + (1 - edge) * 16 + rand() * 12
  }
  return d
}

export const SCENE = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice">
<style>
.sky0{stop-color:#02050b}.sky1{stop-color:#06101b}.sky2{stop-color:#0a1a25}
.cg0{stop-color:#2fe0a0;stop-opacity:0}.cg1{stop-color:#2fe0a0;stop-opacity:.16}.cg2{stop-color:#5af0b4;stop-opacity:.42}
.ct0{stop-color:#2bc6c0;stop-opacity:0}.ct1{stop-color:#2bc6c0;stop-opacity:.14}.ct2{stop-color:#55e2d6;stop-opacity:.34}
.cv0{stop-color:#8a6cff;stop-opacity:0}.cv1{stop-color:#8a6cff;stop-opacity:.14}.cv2{stop-color:#3ad7a8;stop-opacity:.26}
.gl0{stop-color:#2fd8b0;stop-opacity:.16}.gl1{stop-color:#2fd8b0;stop-opacity:0}
.rf0{stop-color:#46e0c0;stop-opacity:.13}.rf1{stop-color:#46e0c0;stop-opacity:0}
.sn0{stop-color:#14232f}.sn1{stop-color:#0b151d}
.far{fill:#0d1822}.cap{fill:none;stroke:#3b5566;stroke-width:1.5;opacity:.45;stroke-linejoin:round}
.near{fill:#070e14}.trees{fill:#04090d}
.sway{animation:sway 40s ease-in-out infinite alternate}
.breathe{animation:breathe 15s ease-in-out infinite alternate}
.ray{fill:none;stroke:#7af5c8;stroke-width:70;stroke-dasharray:3 11 6 17 2 9;opacity:.09;animation:rays 90s linear infinite}
.star{fill:#e8f2ff;opacity:.55;animation:twinkle 9s ease-in-out infinite}
.star.cool{fill:#a8f0e0}
.glow{animation:breathe 15s ease-in-out infinite alternate}
@keyframes sway{from{transform:translate(-50px,0) skewX(-2.5deg)}to{transform:translate(50px,6px) skewX(2.5deg)}}
@keyframes breathe{from{opacity:.6}to{opacity:1}}
@keyframes rays{from{stroke-dashoffset:0}to{stroke-dashoffset:-480}}
@keyframes twinkle{0%,100%{opacity:.6}50%{opacity:.25}}
</style>
<defs>
<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="sky0"/><stop offset=".45" class="sky1"/><stop offset="1" class="sky2"/></linearGradient>
<linearGradient id="curtG" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="cg0"/><stop offset=".55" class="cg1"/><stop offset=".92" class="cg2"/><stop offset="1" class="cg0"/></linearGradient>
<linearGradient id="curtT" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="ct0"/><stop offset=".55" class="ct1"/><stop offset=".92" class="ct2"/><stop offset="1" class="ct0"/></linearGradient>
<linearGradient id="curtV" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="cv0"/><stop offset=".5" class="cv1"/><stop offset=".9" class="cv2"/><stop offset="1" class="cg0"/></linearGradient>
<linearGradient id="horizonGlow" x1="0" y1="1" x2="0" y2="0"><stop offset="0" class="gl0"/><stop offset="1" class="gl1"/></linearGradient>
<radialGradient id="refl" cx=".5" cy=".5" r=".5"><stop offset="0" class="rf0"/><stop offset="1" class="rf1"/></radialGradient>
<linearGradient id="snow" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="sn0"/><stop offset="1" class="sn1"/></linearGradient>
<filter id="blurBig" x="-10%" y="-60%" width="120%" height="220%"><feGaussianBlur stdDeviation="22"/></filter>
<filter id="blurRay" x="-5%" y="-100%" width="110%" height="300%"><feGaussianBlur stdDeviation="5"/></filter>
</defs>
<rect width="${W}" height="${H}" fill="url(#sky)"/>
<g>${stars()}</g>
<g>${curtains()}</g>
<g>${rays()}</g>
<rect class="glow" x="0" y="480" width="${W}" height="200" fill="url(#horizonGlow)" opacity=".8"/>
<path class="far" d="${ridgeFill(FAR, FAR_STEP)}"/>
<path class="cap" d="${ridgeLine(FAR, FAR_STEP)}"/>
<path class="near" d="${ridgeFill(NEAR, NEAR_STEP)}"/>
<rect x="0" y="${SNOW_Y}" width="${W}" height="${H - SNOW_Y}" fill="url(#snow)"/>
<ellipse class="glow" cx="${W / 2}" cy="${SNOW_Y + 45}" rx="760" ry="60" fill="url(#refl)" opacity=".8"/>
<path class="trees" d="${treeline()}"/>
</svg>`

export const PALETTE = {
  id: 'aurora',
  label: 'Aurora',
  blurb: 'northern lights over a snowy ridge and quiet spruce',
  codeTheme: 'nord',
  tokens: {
    bgBase: '#0A1118',
    bgRaised: '#101A23',
    bgOverlay: '#17232E',
    border: '#243442',
    text: '#E3EEF0',
    textSecondary: '#B9CAD0',
    textMuted: '#8FA3AC',
    accent: '#5EE6B0',
    accent2: '#A08CFF',
    success: '#7FDB9C',
    warn: '#F2C46D',
    error: '#FF7A8A',
  },
} as const
