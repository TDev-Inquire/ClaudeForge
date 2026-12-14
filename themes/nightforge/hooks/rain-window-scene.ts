// Rain window scene: looking out through wet glass at night. A cool city glow
// sits low behind soft out-of-focus lights (amber, teal, rose), a few car lights
// creep along the street, beaded droplets cling to the glass and a handful of
// drops slide down in slow stick-and-slip runs, each dragging a faint trail.
// Every moving part has a resting place in plain markup, so with reduced
// motion (animations stripped) it still looks like a finished picture.
// Motion is slow and soft: no light swings faster than every several seconds.
// No filters on anything that moves; softness comes from radial gradients.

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

const BOKEH_FILLS = ['url(#bA)', 'url(#bT)', 'url(#bR)', 'url(#bW)', 'url(#bA)', 'url(#bT)']

// Out-of-focus city lights. Weighted toward the lower part of the frame and
// dimmed near the horizontal middle, where the chat column sits.
function bokeh(): string {
  const rand = seeded(11)
  let out = ''
  for (let i = 0; i < 58; i++) {
    const x = rand() * W
    const y = 480 + Math.pow(rand(), 0.85) * 420
    const depth = rand()
    const r = 10 + depth * 36
    const side = Math.min(1, Math.abs(x - W / 2) / 520)
    const o = (0.12 + rand() * 0.24) * (0.45 + 0.55 * side)
    const fill = BOKEH_FILLS[Math.floor(rand() * BOKEH_FILLS.length)]
    const breathe = rand() < 0.4
    const dur = (9 + rand() * 8).toFixed(1)
    const delay = (-rand() * 17).toFixed(1)
    out +=
      `<circle cx="${n(x)}" cy="${n(y)}" r="${n(r)}" fill="${fill}" opacity="${o.toFixed(2)}"` +
      (breathe ? ` class="br" style="animation-duration:${dur}s;animation-delay:${delay}s"` : '') +
      `/>`
  }
  // Smaller, fainter tower lights higher up, kept toward the sides.
  for (let i = 0; i < 18; i++) {
    const left = rand() < 0.5
    const x = left ? rand() * 430 : W - rand() * 430
    const y = 230 + rand() * 260
    const r = 4 + rand() * 9
    const o = 0.1 + rand() * 0.18
    const fill = BOKEH_FILLS[Math.floor(rand() * BOKEH_FILLS.length)]
    out += `<circle cx="${n(x)}" cy="${n(y)}" r="${n(r)}" fill="${fill}" opacity="${o.toFixed(2)}"/>`
  }
  return out
}

// Car lights crawling along the street: pairs of soft lights. Each rests at a
// spot in the frame; the animation carries it the whole width.
function cars(): string {
  const car = (x: number, y: number, fill: string, cls: string, dur: number, delay: number, o: number) =>
    `<g transform="translate(${x} ${y})"><g class="${cls}" style="animation-duration:${dur}s;animation-delay:${delay}s" opacity="${o}">` +
    `<circle cx="0" cy="0" r="16" fill="${fill}"/><circle cx="30" cy="1" r="16" fill="${fill}"/></g></g>`
  return (
    car(260, 818, 'url(#bW)', 'carR', 52, -14, 0.32) +
    car(1220, 836, 'url(#bR)', 'carL', 64, -40, 0.3) +
    car(980, 808, 'url(#bA)', 'carR', 70, -52, 0.26) +
    car(520, 846, 'url(#bR)', 'carL', 58, -9, 0.24)
  )
}

// A soft jagged skyline, darker than the glowing sky behind it.
function skyline(): string {
  const rand = seeded(3)
  let d = `M0 ${H} L0 560`
  let x = 0
  while (x < W) {
    const w = 40 + rand() * 110
    const top = 470 + rand() * 120 - (Math.abs(x - W / 2) < 300 ? 0 : rand() * 90)
    d += ` L${n(x)} ${n(top)} L${n(x + w)} ${n(top)}`
    x += w
  }
  d += ` L${W} ${H} Z`
  return d
}

// Beaded droplets clinging to the glass. The bigger ones get a glint.
function beads(): string {
  const rand = seeded(29)
  let out = ''
  for (let i = 0; i < 120; i++) {
    const x = rand() * W
    const y = rand() * H
    const r = 1.2 + Math.pow(rand(), 2) * 3.6
    const o = 0.5 + rand() * 0.4
    out += `<ellipse cx="${n(x)}" cy="${n(y)}" rx="${n(r)}" ry="${n(r * 1.12)}" fill="url(#dg)" opacity="${o.toFixed(2)}"/>`
    if (r > 3) out += `<circle class="hl" cx="${n(x - r * 0.35)}" cy="${n(y - r * 0.4)}" r="${n(r * 0.28)}"/>`
  }
  return out
}

// Drops sliding down the glass. Each sits at a resting height (the transform
// attribute); the animation overrides it and runs the drop from above the top
// edge to below the bottom in uneven, stick-and-slip steps.
function slidingDrops(): string {
  const rand = seeded(53)
  let out = ''
  for (let i = 0; i < 18; i++) {
    const x = 30 + rand() * (W - 60)
    const rest = 60 + rand() * 780
    const size = 2.6 + rand() * 2.8
    const trail = 60 + rand() * 170
    const tw = size * 0.75
    const dur = (18 + rand() * 20).toFixed(1)
    const delay = (-rand() * 38).toFixed(1)
    const kind = rand() < 0.5 ? 'sA' : 'sB'
    out +=
      `<g transform="translate(${n(x)} 0)"><g class="${kind}" transform="translate(0 ${n(rest)})" style="animation-duration:${dur}s;animation-delay:${delay}s">` +
      `<rect x="${n(-tw / 2)}" y="${n(-trail)}" width="${n(tw)}" height="${n(trail)}" rx="${n(tw / 2)}" fill="url(#tg)"/>` +
      `<ellipse cx="0" cy="0" rx="${n(size)}" ry="${n(size * 1.25)}" fill="url(#dg)"/>` +
      `<circle class="hl" cx="${n(-size * 0.35)}" cy="${n(-size * 0.45)}" r="${n(size * 0.3)}"/></g></g>`
  }
  return out
}

const bokehGrad = (id: string, c: string) =>
  `<radialGradient id="${id}"><stop offset="0" stop-color="${c}" stop-opacity="1"/><stop offset=".55" stop-color="${c}" stop-opacity=".8"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></radialGradient>`

export const SCENE = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice">
<style>
.br{animation:breathe 12s ease-in-out infinite}
.carR{animation:carR 60s linear infinite}
.carL{animation:carL 60s linear infinite}
.sA{animation:slideA 26s linear infinite}
.sB{animation:slideB 26s linear infinite}
.hl{fill:#eef4fb;opacity:.42}
.frame{fill:#06080c}
.frameEdge{fill:none;stroke:#2a3442;stroke-width:1.5;opacity:.5}
@keyframes breathe{0%,100%{fill-opacity:1}50%{fill-opacity:.55}}
@keyframes carR{from{transform:translate(-400px,0)}to{transform:translate(1800px,0)}}
@keyframes carL{from{transform:translate(400px,0)}to{transform:translate(-1800px,0)}}
@keyframes slideA{0%{transform:translate(0,-260px)}18%{transform:translate(0,60px)}30%{transform:translate(0,78px)}52%{transform:translate(0,420px)}63%{transform:translate(0,436px)}100%{transform:translate(0,1160px)}}
@keyframes slideB{0%{transform:translate(0,-260px)}10%{transform:translate(0,-20px)}26%{transform:translate(0,8px)}44%{transform:translate(0,300px)}58%{transform:translate(0,322px)}80%{transform:translate(0,700px)}88%{transform:translate(0,716px)}100%{transform:translate(0,1160px)}}
</style>
<defs>
<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#080b11"/><stop offset=".45" stop-color="#101722"/><stop offset=".62" stop-color="#1a2331"/><stop offset="1" stop-color="#0d1219"/></linearGradient>
<radialGradient id="cityGlow" cx=".5" cy="1" r=".75"><stop offset="0" stop-color="#3b3a4a" stop-opacity=".55"/><stop offset=".5" stop-color="#2a3646" stop-opacity=".25"/><stop offset="1" stop-color="#1a2331" stop-opacity="0"/></radialGradient>
${bokehGrad('bA', '#d9a25f')}${bokehGrad('bT', '#5fb3ae')}${bokehGrad('bR', '#c97a8e')}${bokehGrad('bW', '#b9c7d8')}
<radialGradient id="dg" cx=".45" cy=".62" r=".6"><stop offset="0" stop-color="#9fb4ca" stop-opacity=".06"/><stop offset=".65" stop-color="#b9cadc" stop-opacity=".2"/><stop offset="1" stop-color="#dfe9f4" stop-opacity=".55"/></radialGradient>
<linearGradient id="tg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#b9cadc" stop-opacity="0"/><stop offset="1" stop-color="#c9d8e8" stop-opacity=".2"/></linearGradient>
<linearGradient id="fog" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#9db0c4" stop-opacity="0"/><stop offset="1" stop-color="#9db0c4" stop-opacity=".09"/></linearGradient>
<radialGradient id="vig" cx=".5" cy=".5" r=".75"><stop offset=".55" stop-color="#030508" stop-opacity="0"/><stop offset="1" stop-color="#030508" stop-opacity=".75"/></radialGradient>
<filter id="soft" x="-5%" y="-10%" width="110%" height="120%"><feGaussianBlur stdDeviation="9"/></filter>
</defs>
<rect width="${W}" height="${H}" fill="url(#sky)"/>
<rect x="0" y="300" width="${W}" height="${H - 300}" fill="url(#cityGlow)"/>
<path d="${skyline()}" fill="#0b1017" opacity=".85" filter="url(#soft)"/>
<g>${bokeh()}</g>
<g>${cars()}</g>
<rect width="${W}" height="${H}" fill="#7f93a8" opacity=".035"/>
<rect x="0" y="560" width="${W}" height="${H - 560}" fill="url(#fog)"/>
<g>${beads()}</g>
<g>${slidingDrops()}</g>
<rect width="${W}" height="${H}" fill="url(#vig)"/>
<rect class="frame" x="0" y="0" width="26" height="${H}"/><rect class="frame" x="${W - 26}" y="0" width="26" height="${H}"/>
<rect class="frame" x="0" y="${H - 22}" width="${W}" height="22"/>
<path class="frameEdge" d="M26 0 V${H - 22} H${W - 26} V0"/>
</svg>`

export const PALETTE = {
  id: 'rain-window',
  label: 'Rain Window',
  blurb: 'rain on glass, blurred city lights, cool blue night',
  codeTheme: 'nord',
  tokens: {
    bgBase: '#0F141B',
    bgRaised: '#151C25',
    bgOverlay: '#1C2530',
    border: '#2A3542',
    text: '#E3E9F0',
    textSecondary: '#BAC5D2',
    textMuted: '#8F9CAC',
    accent: '#7FB8D8',
    accent2: '#E0A96D',
    success: '#7CCFA8',
    warn: '#E8C27A',
    error: '#EE8A93',
  },
} as const
