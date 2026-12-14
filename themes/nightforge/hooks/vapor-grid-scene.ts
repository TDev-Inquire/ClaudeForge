// Vapor grid scene: a dusky pastel twilight. A lavender-to-peach sky with a
// thin mint haze at the horizon, a big soft sun cut by horizontal slits that
// drift slowly down, a pale perspective grid rolling gently toward the viewer,
// a wireframe cube, pyramid and sphere floating and turning slowly, and a
// classical column on a plinth (plus a broken stub) standing at the edges.
// Everything is kept dusky and low-contrast so chat text stays readable.
// Every moving part has a resting place in plain markup, so with reduced
// motion (animations stripped) it still looks like a finished picture.
// Motion is slow: nothing swings light/dark faster than every few seconds.

const W = 1600
const H = 900
const HORIZON = 600
const DEPTH = H - HORIZON // 300
const LINES = 9
const GRID_SECONDS = 14
const SUN_X = 800
const SUN_Y = 470
const SUN_R = 200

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

// Horizontal grid lines, spaced like perspective at rest and looped by the
// roll animation (ease-in, so they speed up as they come closer).
function gridRows(): string {
  let out = ''
  for (let i = 0; i < LINES; i++) {
    const p = i / LINES
    const rest = n(DEPTH * p * p)
    const delay = -(GRID_SECONDS * p).toFixed(2)
    out += `<line class="row" x1="0" y1="${HORIZON}" x2="${W}" y2="${HORIZON}" transform="translate(0 ${rest})" style="animation-delay:${delay}s"/>`
  }
  return out
}

// Vertical grid lines fan out from the vanishing point.
function gridColumns(): string {
  let out = ''
  for (let i = -14; i <= 14; i++) {
    out += `<line x1="${W / 2 + i * 34}" y1="${HORIZON}" x2="${W / 2 + i * 260}" y2="${H}"/>`
  }
  return out
}

function stars(): string {
  const rand = seeded(23)
  let out = ''
  for (let i = 0; i < 40; i++) {
    const x = Math.round(rand() * W)
    const y = Math.round(Math.pow(rand(), 1.5) * (HORIZON - 260))
    const r = (0.6 + rand() * 1.1).toFixed(1)
    const dur = (7 + rand() * 6).toFixed(1)
    const delay = (-rand() * 13).toFixed(1)
    out += `<circle class="star" cx="${x}" cy="${y}" r="${r}" style="animation-duration:${dur}s;animation-delay:${delay}s"/>`
  }
  return out
}

// Sun slits: gaps thicken toward the bottom, and the set drifts down one pitch
// per loop.
const SLIT_PITCH = 24
function sunSlits(): string {
  let out = ''
  const top = SUN_Y - 30
  for (let i = -1; i < 10; i++) {
    const y = top + i * SLIT_PITCH
    const hgt = Math.max(1, 1.5 + i * 1.9)
    out += `<rect x="${SUN_X - SUN_R - 10}" y="${n(y)}" width="${SUN_R * 2 + 20}" height="${n(hgt)}" fill="black"/>`
  }
  return out
}

// Floating shapes. Each sits in a positioning group; inside, a bob group moves
// it up and down and a spin group turns it. Both rest at their start values.
function floater(x: number, y: number, bobDur: number, bobDelay: number, inner: string): string {
  return (
    `<g transform="translate(${x} ${y})"><g class="bob" style="animation-duration:${bobDur}s;animation-delay:${bobDelay}s">` +
    `${inner}</g></g>`
  )
}

// Wireframe cube: a front and back square offset in depth, joined at corners.
// The spin turns it slowly about its centre in the picture plane.
const CUBE =
  `<g class="spin wire" style="animation-duration:70s">` +
  `<path d="M-40 -30 h60 v60 h-60 Z M-20 -50 h60 v60 h-60 Z M-40 -30 L-20 -50 M20 -30 L40 -50 M20 30 L40 10 M-40 30 L-20 10"/>` +
  `</g>`

// Pyramid: a square base seen from slightly above, apex over the middle. Its
// spin is a slow side-to-side sway.
const PYRAMID =
  `<g class="sway wire">` +
  `<path d="M-48 30 L8 44 L52 22 M-48 30 L-6 14 L52 22 M0 -54 L-48 30 M0 -54 L8 44 M0 -54 L52 22 M0 -54 L-6 14"/>` +
  `</g>`

// Sphere outline: a circle with a latitude ring and a meridian whose width
// breathes from full to thin, which reads as the sphere slowly turning.
const SPHERE =
  `<g class="wire"><circle r="34"/><ellipse rx="34" ry="9"/>` +
  `<ellipse class="meridian" rx="34" ry="34"/><ellipse rx="34" ry="20" opacity=".5"/></g>`

// A classical column: stepped plinth, fluted shaft, simple capital with two
// scroll ends. Drawn with its base at (0, 0), pointing up.
function column(h: number): string {
  const shaftTop = -h + 46
  let flutes = ''
  for (let i = -3; i <= 3; i++) {
    flutes += `M${i * 9} -40 L${i * 8.4} ${shaftTop + 6} `
  }
  return (
    `<path class="stone" d="M-74 0 h148 v-16 h-10 v-12 h-128 v12 h-10 Z"/>` + // plinth
    `<path class="stone" d="M-48 -28 h96 v-12 h-96 Z"/>` + // base torus
    `<path class="stone" d="M-34 -40 L-30 ${shaftTop} L30 ${shaftTop} L34 -40 Z"/>` + // shaft
    `<path class="flute" d="${flutes}"/>` +
    `<path class="stone" d="M-40 ${shaftTop} h80 v-10 h-80 Z M-56 ${shaftTop - 10} h112 v-14 h-112 Z"/>` + // echinus and abacus
    `<circle class="stone" cx="-50" cy="${shaftTop - 4}" r="9"/><circle class="stone" cx="50" cy="${shaftTop - 4}" r="9"/>` +
    `<circle class="volute" cx="-50" cy="${shaftTop - 4}" r="4"/><circle class="volute" cx="50" cy="${shaftTop - 4}" r="4"/>` +
    `<path class="rim" d="M-74 0 V-16 H-64 V-28 H-48 V-40 H-34 L-30 ${shaftTop} H-40 V${shaftTop - 10} H-56 V${shaftTop - 24} H56"/>`
  )
}

// A broken column stub: plinth and a short shaft with a jagged top.
const STUB =
  `<path class="stone" d="M-60 0 h120 v-14 h-8 v-10 h-104 v10 h-8 Z"/>` +
  `<path class="stone" d="M-30 -24 L-27 -120 L-14 -132 L-4 -118 L8 -140 L18 -124 L27 -128 L30 -24 Z"/>` +
  `<path class="flute" d="M-16 -30 L-15 -118 M0 -30 L0 -112 M16 -30 L15 -120"/>` +
  `<path class="rim" d="M-60 0 V-14 H-52 V-24 H-30 L-27 -120 L-14 -132 L-4 -118 L8 -140 L18 -124 L27 -128"/>`

export const SCENE = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice">
<style>
.sky0{stop-color:#120f24}.sky1{stop-color:#2a2148}.sky2{stop-color:#4a3566}.sky3{stop-color:#7a5070}
.hazeA{stop-color:#7fc9b0;stop-opacity:.22}.hazeB{stop-color:#7fc9b0;stop-opacity:0}
.sunA{stop-color:#f4c7a8}.sunB{stop-color:#e3a3b4}.sunC{stop-color:#a98ac8}
.haloA{stop-color:#e8a6b8;stop-opacity:.28}.haloB{stop-color:#e8a6b8;stop-opacity:0}
.fadeA{stop-color:#151129;stop-opacity:1}.fadeB{stop-color:#151129;stop-opacity:0}
.dimA{stop-color:#120f24;stop-opacity:0}.dimB{stop-color:#120f24;stop-opacity:.4}
.ground{fill:#151129}
.cols line{stroke:#a7e3cf;stroke-width:1.5;opacity:.32}
.row{stroke:#c6b3ec;stroke-width:2;opacity:.45;animation:roll ${GRID_SECONDS}s cubic-bezier(.5,0,1,1) infinite}
.horizon{stroke:#a7e3cf;stroke-width:2;opacity:.55}
.star{fill:#efe6ff;opacity:.55;animation:twinkle 9s ease-in-out infinite}
.halo{animation:breathe 14s ease-in-out infinite;transform-origin:${SUN_X}px ${SUN_Y}px}
.slits{animation:sink 9s linear infinite}
.wire{fill:none;stroke:#bfe9da;stroke-width:2;stroke-linejoin:round;opacity:.42}
.bob{animation:bob 11s ease-in-out infinite}
.spin{animation:spin 70s linear infinite}
.sway{animation:sway 16s ease-in-out infinite}
.meridian{animation:turn 12s ease-in-out infinite alternate}
.stone{fill:#221a3a}
.flute{fill:none;stroke:#30264f;stroke-width:3}
.volute{fill:#30264f}
.rim{fill:none;stroke:#e9b9c4;stroke-width:1.5;opacity:.35;stroke-linejoin:round}
.hill{fill:#1c1633}
@keyframes roll{from{transform:translate(0,0)}to{transform:translate(0,${DEPTH}px)}}
@keyframes twinkle{0%,100%{opacity:.6}50%{opacity:.25}}
@keyframes breathe{0%,100%{transform:scale(1);opacity:.9}50%{transform:scale(1.05);opacity:1}}
@keyframes sink{from{transform:translate(0,0)}to{transform:translate(0,${SLIT_PITCH}px)}}
@keyframes bob{0%,100%{transform:translate(0,0)}50%{transform:translate(0,-14px)}}
@keyframes spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}
@keyframes sway{0%,100%{transform:rotate(0deg) scale(1,1)}50%{transform:rotate(6deg) scale(.92,1)}}
@keyframes turn{from{transform:scale(1,1)}to{transform:scale(.12,1)}}
</style>
<defs>
<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="sky0"/><stop offset=".45" class="sky1"/><stop offset=".8" class="sky2"/><stop offset="1" class="sky3"/></linearGradient>
<linearGradient id="haze" x1="0" y1="1" x2="0" y2="0"><stop offset="0" class="hazeA"/><stop offset="1" class="hazeB"/></linearGradient>
<linearGradient id="sunFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="sunA"/><stop offset=".55" class="sunB"/><stop offset="1" class="sunC"/></linearGradient>
<radialGradient id="halo"><stop offset=".5" class="haloA"/><stop offset="1" class="haloB"/></radialGradient>
<linearGradient id="fade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="fadeA"/><stop offset=".35" class="fadeB"/></linearGradient>
<linearGradient id="dim" x1="0" y1="0" x2="1" y2="0"><stop offset=".15" class="dimA"/><stop offset=".38" class="dimB"/><stop offset=".62" class="dimB"/><stop offset=".85" class="dimA"/></linearGradient>
<mask id="sunCut" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${HORIZON}">
<rect x="0" y="0" width="${W}" height="${HORIZON}" fill="white"/><g class="slits">${sunSlits()}</g>
</mask>
</defs>
<rect width="${W}" height="${HORIZON}" fill="url(#sky)"/>
<g>${stars()}</g>
<circle class="halo" cx="${SUN_X}" cy="${SUN_Y}" r="${SUN_R * 1.7}" fill="url(#halo)"/>
<g mask="url(#sunCut)" opacity=".62"><circle cx="${SUN_X}" cy="${SUN_Y}" r="${SUN_R}" fill="url(#sunFill)"/></g>
<rect x="0" y="${HORIZON - 160}" width="${W}" height="160" fill="url(#haze)"/>
<path class="hill" d="M0 ${HORIZON} L0 560 C120 540 220 552 330 572 C420 586 520 590 600 ${HORIZON} Z M1000 ${HORIZON} C1100 588 1200 566 1300 556 C1420 546 1520 552 1600 566 L1600 ${HORIZON} Z"/>
<rect class="ground" x="0" y="${HORIZON}" width="${W}" height="${DEPTH}"/>
<g class="cols">${gridColumns()}</g>
<g>${gridRows()}</g>
<rect x="0" y="${HORIZON}" width="${W}" height="${DEPTH}" fill="url(#fade)"/>
<line class="horizon" x1="0" y1="${HORIZON}" x2="${W}" y2="${HORIZON}"/>
${floater(250, 210, 11, -2, CUBE)}
${floater(1350, 250, 13, -7, PYRAMID)}
${floater(930, 140, 12, -4, SPHERE)}
<g transform="translate(1440 ${H - 40}) scale(.95)">${column(470)}</g>
<g transform="translate(150 ${H - 30})">${STUB}</g>
<rect width="${W}" height="${H}" fill="url(#dim)"/>
</svg>`

export const PALETTE = {
  id: 'vapor-grid',
  label: 'Vapor Grid',
  blurb: 'dusky pastel vaporwave: lavender, peach, mint',
  codeTheme: 'dracula',
  tokens: {
    bgBase: '#151129',
    bgRaised: '#1D1834',
    bgOverlay: '#272044',
    border: '#3A3158',
    text: '#EEE8F8',
    textSecondary: '#CDC3E2',
    textMuted: '#A99FC6',
    accent: '#F4B8A6',
    accent2: '#9FE3C8',
    success: '#8FE3B0',
    warn: '#F5D08A',
    error: '#FF8FA3',
  },
} as const
