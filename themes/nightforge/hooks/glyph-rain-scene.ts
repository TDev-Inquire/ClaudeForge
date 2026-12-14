// Glyph rain scene: slow columns of abstract block glyphs falling through a
// near-black phosphor field, in three depths (far ones smaller, dimmer and
// slower). Each column is one path filled with a gradient, so it brightens
// smoothly from a faded tail to a pale head; nothing blinks. A soft dark band
// keeps the middle third quiet for the chat text, under a CRT vignette,
// faint scanlines and one very slow, very faint roll bar.
// Every column has a resting place in plain markup, so with reduced motion
// (animations stripped) it still reads as a finished picture of frozen rain.

const W = 1600
const H = 900
const PITCH = 16 // vertical step between glyphs, glyph cell is 10 x 14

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

// Strokes a glyph can be built from, in a 10 x 14 cell: x, y, w, h.
const PRIMS: readonly (readonly [number, number, number, number])[] = [
  [0, 0, 10, 2], [0, 6, 10, 2], [0, 12, 10, 2],
  [0, 0, 2, 14], [8, 0, 2, 14], [4, 0, 2, 14],
  [0, 0, 2, 7], [8, 7, 2, 7], [8, 0, 2, 7], [0, 7, 2, 7],
  [4, 6, 2, 2], [5, 0, 5, 2], [0, 12, 5, 2], [3, 3, 4, 2], [3, 9, 4, 2],
]

// A fixed alphabet of invented glyphs: each is 2 or 3 strokes.
const rand = seeded(11)
const GLYPHS: (readonly (readonly [number, number, number, number])[])[] = []
for (let g = 0; g < 28; g++) {
  const count = rand() > 0.45 ? 3 : 2
  const picked: number[] = []
  while (picked.length < count) {
    const i = Math.floor(rand() * PRIMS.length)
    if (!picked.includes(i)) picked.push(i)
  }
  GLYPHS.push(picked.map((i) => PRIMS[i]!))
}

function glyph(index: number, oy: number): string {
  let d = ''
  for (const [x, y, w, h] of GLYPHS[index]!) d += `M${x} ${y + oy}h${w}v${h}h-${w}z`
  return d
}

type Layer = {
  name: string
  count: number
  scale: number
  opacity: number
  minLen: number
  maxLen: number
  minDur: number
  maxDur: number
  edgesOnly: boolean
}

const LAYERS: readonly Layer[] = [
  { name: 'far', count: 26, scale: 0.6, opacity: 0.42, minLen: 7, maxLen: 13, minDur: 75, maxDur: 105, edgesOnly: false },
  { name: 'mid', count: 16, scale: 0.85, opacity: 0.6, minLen: 9, maxLen: 15, minDur: 55, maxDur: 75, edgesOnly: false },
  { name: 'near', count: 9, scale: 1.15, opacity: 0.78, minLen: 11, maxLen: 17, minDur: 40, maxDur: 54, edgesOnly: true },
]

// One column: a trail path (gradient) plus a head glyph. The inner group's
// transform attribute is its resting place; the animation, delayed to start
// from that same spot, carries it from above the top edge to below the bottom.
function column(layer: Layer, x: number): string {
  const len = layer.minLen + Math.floor(rand() * (layer.maxLen - layer.minLen + 1))
  let trail = ''
  for (let i = 0; i < len - 1; i++) trail += glyph(Math.floor(rand() * GLYPHS.length), i * PITCH)
  const head = glyph(Math.floor(rand() * GLYPHS.length), (len - 1) * PITCH)
  const span = layer.maxLen * PITCH
  const travel = H / layer.scale + span
  const rest = rand() * travel - span
  const dur = layer.minDur + rand() * (layer.maxDur - layer.minDur)
  const delay = -(dur * (rest + span)) / travel
  return (
    `<g transform="translate(${n(x)} 0) scale(${layer.scale})">` +
    `<g class="fall ${layer.name}" transform="translate(0 ${n(rest)})" style="animation-duration:${n(dur)}s;animation-delay:${n(delay)}s">` +
    `<path class="trail" d="${trail}"/><path class="head" d="${head}"/></g></g>`
  )
}

function layer(l: Layer): string {
  let out = `<g opacity="${l.opacity}">`
  const slot = W / l.count
  for (let i = 0; i < l.count; i++) {
    let x = i * slot + rand() * (slot - 12)
    if (l.edgesOnly) {
      // Near columns stay in the outer thirds, away from the chat text.
      const side = i % 2 === 0 ? 0 : 1
      const k = Math.floor(i / 2) / Math.ceil(l.count / 2)
      x = side === 0 ? 20 + k * 440 + rand() * 30 : W - 40 - k * 440 - rand() * 30
    }
    out += column(l, x)
  }
  return out + '</g>'
}

function fallKeyframes(): string {
  let out = ''
  for (const l of LAYERS) {
    const span = l.maxLen * PITCH
    out += `@keyframes fall-${l.name}{from{transform:translate(0,-${span}px)}to{transform:translate(0,${n(H / l.scale)}px)}}`
    out += `.${l.name}{animation-name:fall-${l.name}}`
  }
  return out
}

const RAIN = LAYERS.map(layer).join('')

export const SCENE = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice">
<style>
.bg0{stop-color:#08160d}.bg1{stop-color:#020503}
.tr0{stop-color:#2bd86a;stop-opacity:0}.tr1{stop-color:#38f07c;stop-opacity:.45}.tr2{stop-color:#6dff9e;stop-opacity:.9}
.trail{fill:url(#trail)}
.head{fill:#c6ffd6}
.fall{animation-timing-function:linear;animation-iteration-count:infinite}
.dim0{stop-color:#020503;stop-opacity:0}.dim1{stop-color:#020503;stop-opacity:.5}
.vig0{stop-color:#000000;stop-opacity:0}.vig1{stop-color:#000000;stop-opacity:.75}
.roll0{stop-color:#5dff94;stop-opacity:0}.roll1{stop-color:#5dff94;stop-opacity:.035}
.scan{stroke:#000000;stroke-width:1;opacity:.35}
.rollbar{animation:roll 24s linear infinite}
${fallKeyframes()}
@keyframes roll{from{transform:translate(0,-220px)}to{transform:translate(0,${H}px)}}
</style>
<defs>
<radialGradient id="bg" cx=".5" cy=".45" r=".75"><stop offset="0" class="bg0"/><stop offset="1" class="bg1"/></radialGradient>
<linearGradient id="trail" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="tr0"/><stop offset=".65" class="tr1"/><stop offset="1" class="tr2"/></linearGradient>
<linearGradient id="dim" x1="0" y1="0" x2="1" y2="0"><stop offset=".12" class="dim0"/><stop offset=".34" class="dim1"/><stop offset=".66" class="dim1"/><stop offset=".88" class="dim0"/></linearGradient>
<radialGradient id="vig" cx=".5" cy=".5" r=".72"><stop offset=".55" class="vig0"/><stop offset="1" class="vig1"/></radialGradient>
<linearGradient id="rollG" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="roll0"/><stop offset=".5" class="roll1"/><stop offset="1" class="roll0"/></linearGradient>
<pattern id="scanlines" width="3" height="3" patternUnits="userSpaceOnUse"><line class="scan" x1="0" y1="0.5" x2="3" y2="0.5"/></pattern>
</defs>
<rect width="${W}" height="${H}" fill="url(#bg)"/>
${RAIN}
<rect width="${W}" height="${H}" fill="url(#dim)"/>
<rect class="rollbar" x="0" y="0" width="${W}" height="220" fill="url(#rollG)" transform="translate(0 300)"/>
<rect width="${W}" height="${H}" fill="url(#scanlines)"/>
<rect width="${W}" height="${H}" fill="url(#vig)"/>
</svg>`

export const PALETTE = {
  id: 'glyph-rain',
  label: 'Glyph Rain',
  blurb: 'phosphor glyphs falling slow through the dark',
  codeTheme: 'github-dark',
  tokens: {
    bgBase: '#050A07',
    bgRaised: '#0A120D',
    bgOverlay: '#101A14',
    border: '#1C2C22',
    text: '#D6F5DF',
    textSecondary: '#A9D2B5',
    textMuted: '#82AA8E',
    accent: '#4DFF88',
    accent2: '#E8C55C',
    success: '#5CF2A6',
    warn: '#F2D45C',
    error: '#FF6E6E',
  },
} as const
