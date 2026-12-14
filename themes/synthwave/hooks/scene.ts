// Synthwave scene: deep gradient sky with a slow aurora, twinkling stars and
// the odd shooting star, a glowing striped sun whose bands scroll down, two
// mountain ridges (the near one with a neon rim), drifting cloud streaks,
// swaying palms at the edges and a glowing neon grid rolling toward the viewer,
// under faint scanlines.
// Every moving part has a resting place in plain markup, so with reduced
// motion (animations stripped) it still looks like a finished picture.
// Motion is kept slow: nothing swings light/dark faster than every few seconds.

const W = 1600
const H = 900
const HORIZON = 560
const DEPTH = H - HORIZON // 340
const LINES = 10
const GRID_SECONDS = 8 // one line's trip from horizon to the bottom edge
const SUN_X = 800
const SUN_Y = 452
const SUN_R = 210

function n(v: number): string {
  return (Math.round(v * 10) / 10).toString()
}

// Horizontal grid lines: each sits on the horizon and is pushed down by a
// transform. The resting transform spaces them like perspective; the animation
// (ease-in, so they speed up as they come closer) loops them seamlessly.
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
  for (let i = -16; i <= 16; i++) {
    out += `<line x1="${W / 2 + i * 30}" y1="${HORIZON}" x2="${W / 2 + i * 240}" y2="${H}"/>`
  }
  return out
}

// Deterministic randomness, so every redraw is identical.
function seeded(start: number): () => number {
  let seed = start
  return () => {
    seed = (seed * 9301 + 49297) % 233280
    return seed / 233280
  }
}

function stars(): string {
  const rand = seeded(7)
  let out = ''
  for (let i = 0; i < 70; i++) {
    const x = Math.round(rand() * W)
    const y = Math.round(Math.pow(rand(), 1.4) * (HORIZON - 150))
    const r = (0.6 + rand() * 1.5).toFixed(1)
    const dur = (5 + rand() * 6).toFixed(1)
    const delay = (-rand() * 11).toFixed(1)
    const cls = rand() > 0.82 ? 'star tint' : 'star'
    out += `<circle class="${cls}" cx="${x}" cy="${y}" r="${r}" style="animation-duration:${dur}s;animation-delay:${delay}s"/>`
  }
  return out
}

// Two shooting stars on long, offset cycles: each is visible about half a second.
function shootingStars(): string {
  const one = (x: number, y: number, dur: number, delay: number) =>
    `<g transform="translate(${x} ${y})"><g class="shoot" style="animation-duration:${dur}s;animation-delay:${delay}s">` +
    `<line x1="0" y1="0" x2="-150" y2="-46" class="trail"/>` +
    `<circle r="2.2" class="shootHead"/></g></g>`
  return one(1150, 120, 13, -3) + one(420, 70, 19, -11)
}

// Sun stripes: gaps thicken toward the bottom. The set scrolls down one
// stripe pitch per loop, so the sun reads as slowly sinking through its bands.
const STRIPE_PITCH = 22
function sunStripes(): string {
  let out = ''
  const top = SUN_Y - 40
  for (let i = -1; i < 11; i++) {
    const y = top + i * STRIPE_PITCH
    const hgt = Math.max(1, 1.5 + i * 1.7)
    out += `<rect x="${SUN_X - SUN_R - 10}" y="${n(y)}" width="${SUN_R * 2 + 20}" height="${n(hgt)}" fill="black"/>`
  }
  return out
}

// A palm: curved trunk and drooping fronds, rooted at (0, 0) before the
// transform, crown at (CX, CY). Each frond is a leaf from the crown out to a tip.
const CX = 26
const CY = -300
const FRONDS: readonly [number, number, number, number][] = [
  // tip x, tip y, bend x, bend y (all relative to the crown)
  [150, 50, 90, -40],
  [130, -60, 70, -70],
  [-130, -50, -70, -70],
  [-150, 60, -90, -36],
  [-30, -130, 10, -110],
  [120, 110, 100, 0],
  [-120, 110, -100, 0],
]
function frond([tx, ty, bx, by]: readonly [number, number, number, number]): string {
  const x = (v: number) => n(CX + v)
  const y = (v: number) => n(CY + v)
  // Upper edge out to the tip, lower edge back, thinner toward the tip.
  return `<path d="M${x(0)} ${y(0)} Q${x(bx)} ${y(by - 14)} ${x(tx)} ${y(ty)} Q${x(bx * 0.9)} ${y(by + 12)} ${x(0)} ${y(6)} Z"/>`
}
const PALM_BODY =
  `<path d="M-9 0 C-2 -90 4 -190 ${CX - 6} ${CY} L${CX + 6} ${CY + 2} C16 -190 9 -90 9 0 Z"/>`
const PALM_LEAVES = FRONDS.map(frond).join('')

function palm(x: number, y: number, s: number, flip: boolean, delay: number): string {
  const flipT = flip ? ' scale(-1 1)' : ''
  return (
    `<g class="palm" transform="translate(${x} ${y}) scale(${s})${flipT}">${PALM_BODY}` +
    `<g class="fronds" style="transform-origin:${CX}px ${CY}px;animation-delay:${delay}s">${PALM_LEAVES}</g></g>`
  )
}

const RIDGE_FAR =
  'M0 560 L70 512 L150 530 L240 470 L320 500 L400 452 L480 505 L560 480 L620 520 L690 540 L750 560 ' +
  'L850 560 L910 540 L980 522 L1050 476 L1130 500 L1210 440 L1290 494 L1370 458 L1450 500 L1530 470 L1600 498 L1600 560 Z'
const RIDGE_NEAR =
  'M0 560 L90 528 L170 544 L260 500 L330 522 L420 486 L500 536 L560 516 L640 548 L700 556 L740 560 ' +
  'L860 560 L900 556 L960 550 L1040 512 L1110 534 L1190 478 L1270 520 L1350 492 L1430 532 L1520 504 L1600 536 L1600 560 Z'
const RIDGE_RIM =
  'M0 560 L90 528 L170 544 L260 500 L330 522 L420 486 L500 536 L560 516 L640 548 L700 556 L740 560 ' +
  'M860 560 L900 556 L960 550 L1040 512 L1110 534 L1190 478 L1270 520 L1350 492 L1430 532 L1520 504 L1600 536'

// Thin cloud streaks that drift across the sky and the sun.
function clouds(): string {
  const streak = (y: number, w: number, dur: number, delay: number, o: number) =>
    `<g class="cloud" style="animation-duration:${dur}s;animation-delay:${delay}s">` +
    `<rect x="0" y="${y}" width="${w}" height="5" rx="2.5" opacity="${o}"/>` +
    `<rect x="${n(w * 0.18)}" y="${y + 9}" width="${n(w * 0.62)}" height="3" rx="1.5" opacity="${(o * 0.7).toFixed(2)}"/></g>`
  return (
    streak(330, 420, 90, -20, 0.55) +
    streak(392, 300, 120, -75, 0.45) +
    streak(250, 520, 150, -40, 0.3) +
    streak(468, 260, 105, -5, 0.5)
  )
}

export const SCENE = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice">
<style>
:root{--sky0:#07011a;--sky1:#1f0844;--sky2:#6a1474;--sky3:#ff3f87;--haze:#ff5fa8;--ground:#0a021c;--grid:#ff3fa4;--grid2:#29d3ff;--sunA:#ffe66b;--sunB:#ff8a3d;--sunC:#ff2f8f;--far:#2a0b55;--near:#12042b;--rim:#29d3ff;--palm:#05010c;--star:#ffffff;--starTint:#9fe8ff;--cloud:#3a0f5c;--aur1:#29d3ff;--aur2:#b44cff;--scan:#000000}
@media (prefers-color-scheme: light){:root{--sky0:#4a2391;--sky1:#9a46c2;--sky2:#ff7fb6;--sky3:#ffc38a;--haze:#ffd0a0;--ground:#2e0f62;--grid:#ff5cb8;--grid2:#5fe3ff;--sunA:#fff3a0;--sunB:#ffb070;--sunC:#ff6fb0;--far:#6a3aa8;--near:#3c1678;--rim:#7ff0ff;--palm:#1c0740;--star:#fff6e0;--starTint:#ffffff;--cloud:#b45aa8;--aur1:#7ff0ff;--aur2:#ffb0ff;--scan:#1c0740}}
.sky0{stop-color:var(--sky0)}.sky1{stop-color:var(--sky1)}.sky2{stop-color:var(--sky2)}.sky3{stop-color:var(--sky3)}
.hazeA{stop-color:var(--haze);stop-opacity:.55}.hazeB{stop-color:var(--haze);stop-opacity:0}
.sunA{stop-color:var(--sunA)}.sunB{stop-color:var(--sunB)}.sunC{stop-color:var(--sunC)}
.haloA{stop-color:var(--sunC);stop-opacity:.5}.haloB{stop-color:var(--sunC);stop-opacity:0}
.aurA{stop-color:var(--aur1);stop-opacity:0}.aurB{stop-color:var(--aur1);stop-opacity:.22}.aurC{stop-color:var(--aur2);stop-opacity:.18}.aurD{stop-color:var(--aur2);stop-opacity:0}
.ground{fill:var(--ground)}.far{fill:var(--far)}.near{fill:var(--near)}
.rim{fill:none;stroke:var(--rim);stroke-width:2;opacity:.75;stroke-linejoin:round}
.fadeA{stop-color:var(--ground);stop-opacity:1}.fadeB{stop-color:var(--ground);stop-opacity:0}
.cols line{stroke:var(--grid);stroke-width:2;opacity:.6}
.row{stroke:var(--grid);stroke-width:2.5;animation:roll ${GRID_SECONDS}s cubic-bezier(.55,0,1,1) infinite}
.horizon{stroke:var(--grid2);stroke-width:3;opacity:.95}
.star{fill:var(--star);opacity:.75;animation:twinkle 7s ease-in-out infinite}
.star.tint{fill:var(--starTint)}
.shoot{opacity:0;animation:shoot 13s linear infinite}
.trail{stroke:var(--star);stroke-width:2;stroke-linecap:round;opacity:.6}
.shootHead{fill:var(--star)}
.halo{animation:breathe 10s ease-in-out infinite;transform-origin:${SUN_X}px ${SUN_Y}px}
.stripes{animation:sink 6s linear infinite}
.cloud rect{fill:var(--cloud)}
.cloud{animation:drift 100s linear infinite}
.palm{fill:var(--palm)}
.fronds{animation:sway 9s ease-in-out infinite}
.aurora{animation:aurora 40s ease-in-out infinite alternate}
.scan{stroke:var(--scan);stroke-width:1;opacity:.07}
@keyframes roll{from{transform:translate(0,0)}to{transform:translate(0,${DEPTH}px)}}
@keyframes twinkle{0%,100%{opacity:.85}50%{opacity:.3}}
@keyframes breathe{0%,100%{transform:scale(1);opacity:.9}50%{transform:scale(1.06);opacity:1}}
@keyframes sink{from{transform:translate(0,0)}to{transform:translate(0,${STRIPE_PITCH}px)}}
@keyframes drift{from{transform:translate(-600px,0)}to{transform:translate(${W + 100}px,0)}}
@keyframes sway{0%,100%{transform:rotate(-1.6deg)}50%{transform:rotate(1.8deg)}}
@keyframes aurora{from{transform:translate(-80px,0)}to{transform:translate(80px,10px)}}
@keyframes shoot{0%,93%{opacity:0;transform:translate(0,0)}94%{opacity:1}97%{opacity:.8}100%{opacity:0;transform:translate(260px,80px)}}
</style>
<defs>
<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
<stop offset="0" class="sky0"/><stop offset=".42" class="sky1"/><stop offset=".78" class="sky2"/><stop offset="1" class="sky3"/>
</linearGradient>
<linearGradient id="haze" x1="0" y1="1" x2="0" y2="0"><stop offset="0" class="hazeA"/><stop offset="1" class="hazeB"/></linearGradient>
<linearGradient id="sunFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="sunA"/><stop offset=".5" class="sunB"/><stop offset="1" class="sunC"/></linearGradient>
<radialGradient id="halo"><stop offset=".45" class="haloA"/><stop offset="1" class="haloB"/></radialGradient>
<linearGradient id="aur" x1="0" y1="0" x2="1" y2="0"><stop offset="0" class="aurA"/><stop offset=".35" class="aurB"/><stop offset=".7" class="aurC"/><stop offset="1" class="aurD"/></linearGradient>
<linearGradient id="fade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="fadeA"/><stop offset=".4" class="fadeB"/></linearGradient>
<filter id="glow" x="-10%" y="-50%" width="120%" height="200%"><feGaussianBlur stdDeviation="3" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
<filter id="soft" x="-20%" y="-100%" width="140%" height="300%"><feGaussianBlur stdDeviation="18"/></filter>
<pattern id="scanlines" width="4" height="4" patternUnits="userSpaceOnUse"><line class="scan" x1="0" y1="0.5" x2="4" y2="0.5"/></pattern>
<mask id="sunCut" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${HORIZON}">
<rect x="0" y="0" width="${W}" height="${HORIZON}" fill="white"/><g class="stripes">${sunStripes()}</g>
</mask>
</defs>
<rect width="${W}" height="${HORIZON}" fill="url(#sky)"/>
<g class="aurora" filter="url(#soft)"><path d="M-100 150 C300 60 600 220 900 130 C1200 40 1450 180 1700 110 L1700 190 C1450 250 1200 120 900 210 C600 300 300 150 -100 240 Z" fill="url(#aur)"/></g>
<g>${stars()}</g>
<g>${shootingStars()}</g>
<circle class="halo" cx="${SUN_X}" cy="${SUN_Y}" r="${SUN_R * 1.75}" fill="url(#halo)"/>
<g mask="url(#sunCut)"><circle cx="${SUN_X}" cy="${SUN_Y}" r="${SUN_R}" fill="url(#sunFill)"/></g>
<g>${clouds()}</g>
<rect x="0" y="${HORIZON - 200}" width="${W}" height="200" fill="url(#haze)"/>
<path class="far" d="${RIDGE_FAR}"/>
<path class="near" d="${RIDGE_NEAR}"/>
<path class="rim" d="${RIDGE_RIM}" filter="url(#glow)"/>
<rect class="ground" x="0" y="${HORIZON}" width="${W}" height="${DEPTH}"/>
<g filter="url(#glow)"><g class="cols">${gridColumns()}</g><g>${gridRows()}</g></g>
<rect x="0" y="${HORIZON}" width="${W}" height="${DEPTH}" fill="url(#fade)"/>
<line class="horizon" x1="0" y1="${HORIZON}" x2="${W}" y2="${HORIZON}" filter="url(#glow)"/>
${palm(70, H + 10, 1.05, false, -2)}${palm(190, H + 30, 0.78, false, -6)}${palm(W - 70, H + 10, 1.05, true, -4)}${palm(W - 200, H + 30, 0.72, true, -1)}
<rect width="${W}" height="${H}" fill="url(#scanlines)"/>
</svg>`
