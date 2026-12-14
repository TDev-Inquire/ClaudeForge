// Koi pond scene: a top-down look into a dark pond at night. Deep teal-black
// water with a faint caustic shimmer, a few muted koi (orange, white, gold)
// gliding along slow curved loops with gently waving tails, the odd slow
// ripple ring spreading and fading, and lily pads (one with a pale blossom)
// resting near the edges.
// Every moving part has a resting place in plain markup, so with reduced
// motion (animations stripped) it still looks like a finished picture.
// Motion is kept slow: rings fade out over many seconds, nothing flashes.
// The fish loop around the edges and corners, away from the middle where the
// chat text sits.

const W = 1600
const H = 900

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

// A koi seen from above, facing +x, centred on the origin, about 125 long.
const BODY =
  'M56 0 C54 -9 44 -16 26 -17 C6 -18 -16 -14 -34 -8 C-44 -5 -52 -3 -58 -1.5 L-58 1.5 ' +
  'C-52 3 -44 5 -34 8 C-16 14 6 18 26 17 C44 16 54 9 56 0 Z'
const TAIL = 'M0 0 C-10 -5 -22 -18 -36 -22 C-30 -10 -29 8 -36 22 C-22 18 -10 5 0 0 Z'
const FINS =
  'M22 -14 C16 -24 4 -32 -6 -32 C0 -24 6 -18 12 -13 Z M22 14 C16 24 4 32 -6 32 C0 24 6 18 12 13 Z' +
  ' M-30 -6 C-36 -12 -44 -15 -50 -14 C-46 -10 -40 -7 -36 -5 Z M-30 6 C-36 12 -44 15 -50 14 C-46 10 -40 7 -36 5 Z'

type Koi = 'kohaku' | 'ogon' | 'sanke' | 'orange'
const KOI_COLORS: Record<Koi, { body: string; patch: string; fin: string }> = {
  kohaku: { body: '#cfc8bb', patch: '#c4602f', fin: '#bdb5a6' },
  ogon: { body: '#c39a45', patch: '#d9b35c', fin: '#a8833a' },
  sanke: { body: '#cbc5b8', patch: '#b8552c', fin: '#b0a998' },
  orange: { body: '#c96a32', patch: '#dd8a4c', fin: '#b05a2a' },
}
const PATCHES: Record<Koi, string> = {
  kohaku: '<ellipse cx="34" cy="-2" rx="15" ry="9"/><ellipse cx="0" cy="3" rx="17" ry="10"/><ellipse cx="-30" cy="-2" rx="9" ry="5"/>',
  ogon: '<ellipse cx="18" cy="0" rx="26" ry="5"/>',
  sanke: '<ellipse cx="38" cy="0" rx="11" ry="8"/><ellipse cx="-8" cy="-4" rx="16" ry="8"/><ellipse cx="-22" cy="5" rx="4" ry="3" class="ink"/><ellipse cx="12" cy="7" rx="5" ry="3" class="ink"/>',
  orange: '<ellipse cx="22" cy="0" rx="22" ry="6"/>',
}

function koi(kind: Koi, scale: number, wiggle: number): string {
  const c = KOI_COLORS[kind]
  return (
    `<g transform="scale(${scale})">` +
    // soft shadow on the pond floor
    `<g class="shadow" transform="translate(5 7)"><path d="${BODY}"/><path d="${TAIL}" transform="translate(-55 0)"/></g>` +
    `<path d="${FINS}" fill="${c.fin}" opacity=".55"/>` +
    `<g transform="translate(-55 0)"><path class="tail" d="${TAIL}" fill="${c.fin}" opacity=".7" style="animation-duration:${wiggle}s"/></g>` +
    `<path d="${BODY}" fill="${c.body}"/>` +
    `<g fill="${c.patch}">${PATCHES[kind]}</g>` +
    `<path class="spine" d="M40 0 L-40 0"/>` +
    `</g>`
  )
}

// A fish on a circular loop: the loop centre is (cx, cy), radius r. The outer
// group holds the resting angle; the inner one turns for the swim.
function swimmer(
  kind: Koi,
  cx: number,
  cy: number,
  r: number,
  start: number,
  secs: number,
  clockwise: boolean,
  scale: number,
): string {
  const cls = clockwise ? 'orbit' : 'orbit ccw'
  const face = clockwise ? 90 : -90
  return (
    `<g transform="translate(${cx} ${cy}) rotate(${start})">` +
    `<g class="${cls}" style="animation-duration:${secs}s">` +
    `<g transform="translate(${r} 0) rotate(${face})">${koi(kind, scale, 2.2 + (secs % 7) * 0.15)}</g>` +
    `</g></g>`
  )
}

function fish(): string {
  return (
    // top-left corner loop
    swimmer('kohaku', 230, 210, 190, 200, 60, true, 0.9) +
    // bottom-right corner loop
    swimmer('ogon', 1380, 690, 210, 40, 70, false, 0.95) +
    // top-right
    swimmer('orange', 1400, 170, 170, 130, 52, true, 0.8) +
    // bottom-left
    swimmer('sanke', 260, 720, 175, 300, 64, false, 0.85) +
    // one wide slow loop that rings the middle, dimmer
    `<g opacity=".7">${swimmer('kohaku', 800, 450, 400, 250, 150, true, 0.75)}</g>`
  )
}

// Ripple rings: each site sends out a few rings in turn, each growing from a
// point and fading over many seconds. Resting markup is one faint ring.
function ripples(): string {
  const sites: readonly [number, number, number, number][] = [
    // x, y, max radius, delay
    [330, 150, 120, -2],
    [1260, 760, 140, -9],
    [1480, 330, 100, -15],
    [170, 560, 110, -21],
    [980, 120, 90, -5],
  ]
  let out = ''
  for (const [x, y, r, d] of sites) {
    for (let k = 0; k < 2; k++) {
      out +=
        `<circle class="ring" cx="${x}" cy="${y}" r="${r}" opacity=".08" transform="translate(${x} ${y}) scale(${k ? 0.3 : 0.6}) translate(${-x} ${-y})"` +
        ` style="transform-origin:${x}px ${y}px;animation-delay:${d - k * 3.5}s"/>`
    }
  }
  return out
}

// Caustic shimmer: two layers of faint wavy light lines drifting past each other.
function caustics(seed: number, count: number): string {
  const rand = seeded(seed)
  let d = ''
  for (let i = 0; i < count; i++) {
    const y0 = -60 + (i / count) * (H + 120) + rand() * 30
    const len = 140 + rand() * 120
    const amp = 10 + rand() * 18
    const ph = rand() * 400
    d += `M${n(-200 - ph)} ${n(y0)}`
    for (let x = -200 - ph; x < W + 200; x += len) {
      d += ` q${n(len / 4)} ${n(-amp)} ${n(len / 2)} 0 t${n(len / 2)} 0`
    }
  }
  return d
}

// A lily pad: a disc with a wedge cut to the centre, a few veins.
function pad(x: number, y: number, r: number, rot: number, dur: number, flower: boolean): string {
  const a = 0.32 // half the notch angle, radians
  const x1 = n(Math.cos(a) * r)
  const y1 = n(Math.sin(a) * r)
  let veins = ''
  for (let k = 0; k < 6; k++) {
    const t = a + 0.35 + k * ((2 * Math.PI - 2 * a - 0.7) / 5)
    veins += `M0 0 L${n(Math.cos(t) * r * 0.85)} ${n(Math.sin(t) * r * 0.85)} `
  }
  const bloom = flower
    ? `<g class="bloom" transform="translate(${n(-r * 0.25)} ${n(r * 0.1)})">` +
      `<ellipse rx="16" ry="7" transform="rotate(0)"/><ellipse rx="16" ry="7" transform="rotate(60)"/><ellipse rx="16" ry="7" transform="rotate(120)"/>` +
      `<ellipse rx="10" ry="5" transform="rotate(30)" class="inner"/><ellipse rx="10" ry="5" transform="rotate(90)" class="inner"/><ellipse rx="10" ry="5" transform="rotate(150)" class="inner"/>` +
      `<circle r="3.5" class="heart"/></g>`
    : ''
  return (
    `<g transform="translate(${x} ${y}) rotate(${rot})">` +
    `<g class="bob" style="animation-duration:${dur}s">` +
    `<ellipse class="padShadow" cx="7" cy="9" rx="${r}" ry="${r}"/>` +
    `<path class="pad" d="M0 0 L${x1} ${y1} A${r} ${r} 0 1 1 ${x1} ${n(-Number(y1))} Z"/>` +
    `<path class="vein" d="${veins}"/>` +
    bloom +
    `</g></g>`
  )
}

function pads(): string {
  return (
    pad(70, 90, 70, 20, 17, false) +
    pad(170, 30, 48, 140, 21, false) +
    pad(1540, 840, 80, 200, 19, true) +
    pad(1420, 880, 52, 80, 23, false) +
    pad(1555, 60, 58, 250, 18, false) +
    pad(60, 850, 62, 310, 20, true) +
    pad(190, 880, 40, 170, 16, false)
  )
}

export const SCENE = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice">
<style>
.w0{stop-color:#0a2226}.w1{stop-color:#061518}.w2{stop-color:#020809}
.v0{stop-color:#000000;stop-opacity:0}.v1{stop-color:#000000;stop-opacity:.55}
.caus{fill:none;stroke:#7fe6d6;stroke-width:3;stroke-linecap:round}
.causA{opacity:.05;animation:driftA 38s ease-in-out infinite alternate}
.causB{opacity:.04;animation:driftB 46s ease-in-out infinite alternate}
.shadow{fill:#000000;opacity:.35}
.spine{stroke:#000000;stroke-width:1.5;opacity:.12;stroke-linecap:round}
.ink{fill:#15191c}
.koi{opacity:.62}
.orbit{animation:orbit 60s linear infinite}
.orbit.ccw{animation-name:orbitCcw}
.tail{animation:tail 2.4s ease-in-out infinite alternate}
.ring{fill:none;stroke:#9fe3d8;stroke-width:1.6;animation:ring 14s ease-out infinite}
.pad{fill:#123222}.vein{fill:none;stroke:#1d4a33;stroke-width:1.4;opacity:.8}
.padShadow{fill:#000000;opacity:.3}
.bob{animation:bob 18s ease-in-out infinite alternate}
.bloom ellipse{fill:#c9a7b3;opacity:.75}.bloom .inner{fill:#e0c8cf;opacity:.8}.bloom .heart{fill:#d9b65c}
@keyframes orbit{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}
@keyframes orbitCcw{from{transform:rotate(0deg)}to{transform:rotate(-360deg)}}
@keyframes tail{from{transform:rotate(-12deg)}to{transform:rotate(12deg)}}
@keyframes ring{0%{transform:scale(.05);opacity:0}8%{opacity:.16}100%{transform:scale(1);opacity:0}}
@keyframes bob{from{transform:rotate(-3deg) translate(-2px,1px)}to{transform:rotate(3deg) translate(2px,-1px)}}
@keyframes driftA{from{transform:translate(-40px,-10px)}to{transform:translate(40px,10px)}}
@keyframes driftB{from{transform:translate(30px,12px)}to{transform:translate(-30px,-12px)}}
</style>
<defs>
<radialGradient id="water" cx=".5" cy=".45" r=".75"><stop offset="0" class="w0"/><stop offset=".55" class="w1"/><stop offset="1" class="w2"/></radialGradient>
<radialGradient id="vignette" cx=".5" cy=".5" r=".72"><stop offset=".55" class="v0"/><stop offset="1" class="v1"/></radialGradient>
<filter id="soft" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="2.5"/></filter>
<filter id="under" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="1.1"/></filter>
</defs>
<rect width="${W}" height="${H}" fill="url(#water)"/>
<g filter="url(#soft)">
<path class="caus causA" d="${caustics(5, 16)}"/>
<path class="caus causB" d="${caustics(9, 12)}" transform="rotate(8 800 450)"/>
</g>
<g class="koi" filter="url(#under)">${fish()}</g>
<g>${ripples()}</g>
<rect width="${W}" height="${H}" fill="url(#vignette)"/>
<g>${pads()}</g>
</svg>`

export const PALETTE = {
  id: 'koi-pond',
  label: 'Koi Pond',
  blurb: 'dark night pond, drifting koi, ripples and lily pads',
  codeTheme: 'one-dark',
  tokens: {
    bgBase: '#071416',
    bgRaised: '#0C1D20',
    bgOverlay: '#12282B',
    border: '#1E3A3D',
    text: '#E4EEEA',
    textSecondary: '#BACBC6',
    textMuted: '#8EA6A1',
    accent: '#F08A4B',
    accent2: '#5FD1C4',
    success: '#7DD69B',
    warn: '#E8C060',
    error: '#FF7070',
  },
} as const
