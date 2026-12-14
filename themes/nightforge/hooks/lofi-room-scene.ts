// Lo-fi room scene: a dark indigo room at night. Up in the right corner a
// window shows a moon, a few stars, a distant skyline with lit windows and
// clouds drifting past. Down in the left corner a desk lamp throws a warm pool
// of light over a desk with a plant, a steaming mug and a stack of books, and
// dust motes drift slowly through the beam. The middle of the frame is bare wall.
// Every moving part has a resting place in plain markup, so with reduced
// motion (animations stripped) it still looks like a finished picture.
// Motion is slow: nothing swings light/dark faster than every several seconds.
// On tall boxes the two corner groups slide inward so both stay in view.

const W = 1600
const H = 900
const DESK_Y = 742
const LAMP_X = 230
const SHADE_Y = 560
const MUG_X = 450
const WIN_X = 1090
const WIN_Y = 110
const WIN_W = 380
const WIN_H = 420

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

function windowStars(): string {
  const rand = seeded(5)
  let out = ''
  for (let i = 0; i < 26; i++) {
    const x = WIN_X + 10 + rand() * (WIN_W - 20)
    const y = WIN_Y + 10 + rand() * 250
    const r = (0.6 + rand() * 1.1).toFixed(1)
    const dur = (7 + rand() * 7).toFixed(1)
    const delay = (-rand() * 14).toFixed(1)
    out += `<circle class="star" cx="${n(x)}" cy="${n(y)}" r="${r}" style="animation-duration:${dur}s;animation-delay:${delay}s"/>`
  }
  return out
}

// Distant skyline across the bottom of the window, with a few lit windows.
function skyline(): string {
  const rand = seeded(17)
  let d = `M${WIN_X} ${WIN_Y + WIN_H}`
  let lights = ''
  let x = WIN_X
  const end = WIN_X + WIN_W
  while (x < end) {
    const w = Math.min(end - x, 22 + rand() * 46)
    const top = WIN_Y + WIN_H - 30 - rand() * 80
    d += ` L${n(x)} ${n(top)} L${n(x + w)} ${n(top)}`
    const count = Math.floor(rand() * 4)
    for (let k = 0; k < count; k++) {
      const lx = x + 4 + rand() * Math.max(1, w - 10)
      const ly = top + 6 + rand() * (WIN_Y + WIN_H - top - 12)
      const slow = rand() < 0.3
      lights +=
        `<rect x="${n(lx)}" y="${n(ly)}" width="3" height="4" fill="#f2b15e" opacity="${(0.3 + rand() * 0.35).toFixed(2)}"` +
        (slow ? ` class="lit" style="animation-delay:${(-rand() * 20).toFixed(1)}s"` : '') +
        `/>`
    }
    x += w
  }
  d += ` L${end} ${WIN_Y + WIN_H} Z`
  return `<path d="${d}" fill="#0d0b22"/>${lights}`
}

// Soft clouds made of overlapping ellipses, drifting across the window.
function clouds(): string {
  const cloud = (x: number, y: number, s: number, dur: number, delay: number, o: number) =>
    `<g transform="translate(${x} ${y}) scale(${s})"><g class="cloud" style="animation-duration:${dur}s;animation-delay:${delay}s" opacity="${o}">` +
    `<ellipse cx="0" cy="0" rx="70" ry="16"/><ellipse cx="-30" cy="-10" rx="34" ry="16"/><ellipse cx="18" cy="-14" rx="40" ry="20"/><ellipse cx="55" cy="-4" rx="30" ry="12"/></g></g>`
  return (
    cloud(1180, 230, 1, 110, -30, 0.55) +
    cloud(1390, 300, 0.8, 140, -90, 0.45) +
    cloud(1260, 165, 0.65, 170, -10, 0.35)
  )
}

// Plant: leaves fanning out from the top of a pot standing on the desk.
const PLANT_X = 92
const PLANT_Y = 690
const LEAVES: readonly [number, number, number, number][] = [
  // tip x, tip y, bend x, bend y (relative to the pot top)
  [-70, -60, -50, -20],
  [-40, -120, -40, -60],
  [0, -150, 10, -80],
  [40, -125, 40, -70],
  [80, -70, 50, -30],
  [-90, -10, -55, 0],
  [95, -20, 60, 0],
  [20, -95, -5, -50],
]
function plant(): string {
  const leaves = LEAVES.map(([tx, ty, bx, by]) => {
    const x = (v: number) => n(PLANT_X + v)
    const y = (v: number) => n(PLANT_Y + v)
    return `<path d="M${x(0)} ${y(0)} Q${x(bx - 12)} ${y(by - 6)} ${x(tx)} ${y(ty)} Q${x(bx + 12)} ${y(by + 8)} ${x(0)} ${y(0)} Z"/>`
  }).join('')
  return (
    `<g class="plant" style="transform-origin:${PLANT_X}px ${PLANT_Y}px">${leaves}</g>` +
    `<path d="M${PLANT_X - 34} ${PLANT_Y - 4} H${PLANT_X + 34} L${PLANT_X + 26} ${DESK_Y} H${PLANT_X - 26} Z" fill="#2a1c22"/>` +
    `<rect x="${PLANT_X - 38}" y="${PLANT_Y - 8}" width="76" height="9" rx="3" fill="#33222a"/>`
  )
}

// Dust motes floating in the lamp beam.
function motes(): string {
  const rand = seeded(41)
  let out = ''
  for (let i = 0; i < 34; i++) {
    const t = rand()
    const y = SHADE_Y + 20 + t * (DESK_Y - SHADE_Y - 30)
    const spread = 50 + t * 190
    const x = LAMP_X + 70 + (rand() - 0.5) * 2 * spread
    const r = (0.8 + rand() * 1.4).toFixed(1)
    const o = (0.25 + rand() * 0.4).toFixed(2)
    const dur = (14 + rand() * 12).toFixed(1)
    const delay = (-rand() * 26).toFixed(1)
    const kind = rand() < 0.5 ? 'mA' : 'mB'
    out += `<circle class="${kind}" cx="${n(x)}" cy="${n(y)}" r="${r}" opacity="${o}" style="animation-duration:${dur}s;animation-delay:${delay}s"/>`
  }
  return out
}

// Steam: three thin wisps over the mug, rising and fading on offset cycles.
function steam(): string {
  const wisp = (dx: number, delay: number, o: number) => {
    const x = MUG_X + dx
    const y = 690
    return `<path class="wisp" opacity="${o}" style="animation-delay:${delay}s" d="M${x} ${y} c-8 -12 8 -22 0 -34 c-8 -12 8 -22 0 -34"/>`
  }
  return wisp(-10, 0, 0.28) + wisp(4, -2.7, 0.22) + wisp(14, -5.4, 0.18)
}

function books(): string {
  const stack: readonly [number, number, number, string][] = [
    // x offset, width, height, color
    [0, 130, 18, '#2c2244'],
    [8, 116, 15, '#3a2530'],
    [-4, 124, 17, '#24304a'],
    [12, 100, 14, '#3b2c22'],
  ]
  let y = DESK_Y
  let out = ''
  for (const [dx, w, h, c] of stack) {
    y -= h
    out += `<rect x="${560 + dx}" y="${y}" width="${w}" height="${h}" rx="2" fill="${c}"/>`
    out += `<rect x="${560 + dx}" y="${y}" width="${w}" height="2" fill="#f2b15e" opacity=".12"/>`
  }
  return out
}

export const SCENE = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice">
<style>
.star{fill:#e8e4ff;opacity:.6;animation:twinkle 9s ease-in-out infinite}
.lit{animation:lit 20s ease-in-out infinite}
.cloud ellipse{fill:#2c2852}
.cloud{animation:drift 120s linear infinite}
.glow{animation:breathe 11s ease-in-out infinite}
.plant path{fill:#16241d}
.plant{animation:sway 12s ease-in-out infinite}
.mA,.mB{fill:#ffd9a6}
.mA{animation:moteA 18s ease-in-out infinite}
.mB{animation:moteB 22s ease-in-out infinite}
.wisp{fill:none;stroke:#eadbc8;stroke-width:2.4;stroke-linecap:round;animation:rise 8.1s ease-in-out infinite}
.frame{fill:none;stroke:#08071a;stroke-width:16}
.mullion{stroke:#08071a;stroke-width:9}
.L,.R{transition:transform .4s}
@media (max-aspect-ratio: 1/1){.L{transform:translate(260px,0)}.R{transform:translate(-280px,0)}}
@media (max-aspect-ratio: 1/1){.poster{display:none}}
@media (max-aspect-ratio: 2/3){.L{transform:translate(510px,0)}.R{transform:translate(-560px,0)}}
@keyframes twinkle{0%,100%{opacity:.7}50%{opacity:.3}}
@keyframes lit{0%,40%,100%{fill-opacity:1}60%,80%{fill-opacity:.35}}
@keyframes drift{from{transform:translate(-520px,0)}to{transform:translate(520px,0)}}
@keyframes breathe{0%,100%{opacity:.88}50%{opacity:1}}
@keyframes sway{0%,100%{transform:rotate(-1.2deg)}50%{transform:rotate(1.4deg)}}
@keyframes moteA{0%,100%{transform:translate(0,0);fill-opacity:1}33%{transform:translate(14px,-22px);fill-opacity:.5}66%{transform:translate(-6px,-40px);fill-opacity:.9}}
@keyframes moteB{0%,100%{transform:translate(0,0);fill-opacity:.7}40%{transform:translate(-16px,-16px);fill-opacity:1}75%{transform:translate(8px,-34px);fill-opacity:.4}}
@keyframes rise{0%{transform:translate(0,8px);opacity:0}30%{opacity:.32}100%{transform:translate(0,-34px);opacity:0}}
</style>
<defs>
<linearGradient id="wall" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0c0a1c"/><stop offset=".6" stop-color="#131027"/><stop offset="1" stop-color="#0e0c1e"/></linearGradient>
<radialGradient id="warm" cx="${LAMP_X + 70}" cy="${SHADE_Y + 60}" r="520" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#f2a24e" stop-opacity=".26"/><stop offset=".45" stop-color="#b8643a" stop-opacity=".08"/><stop offset="1" stop-color="#b8643a" stop-opacity="0"/></radialGradient>
<radialGradient id="cool" cx="${WIN_X + WIN_W / 2}" cy="${WIN_Y + WIN_H / 2}" r="460" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#5a52b0" stop-opacity=".16"/><stop offset="1" stop-color="#5a52b0" stop-opacity="0"/></radialGradient>
<linearGradient id="night" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#110f30"/><stop offset=".65" stop-color="#231c4a"/><stop offset="1" stop-color="#4a2c55"/></linearGradient>
<radialGradient id="moonHalo"><stop offset=".25" stop-color="#e9e2c8" stop-opacity=".28"/><stop offset="1" stop-color="#e9e2c8" stop-opacity="0"/></radialGradient>
<linearGradient id="cone" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffcf8a" stop-opacity=".26"/><stop offset="1" stop-color="#ffcf8a" stop-opacity=".04"/></linearGradient>
<linearGradient id="deskTop" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#3a2622"/><stop offset=".45" stop-color="#4a3022"/><stop offset="1" stop-color="#1a1424"/></linearGradient>
<linearGradient id="mug" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#5a3a30"/><stop offset="1" stop-color="#241a26"/></linearGradient>
<radialGradient id="vig" cx=".5" cy=".5" r=".78"><stop offset=".55" stop-color="#05040c" stop-opacity="0"/><stop offset="1" stop-color="#05040c" stop-opacity=".7"/></radialGradient>
<filter id="soft" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="10"/></filter>
<filter id="wispBlur" x="-50%" y="-20%" width="200%" height="140%"><feGaussianBlur stdDeviation="1.2"/></filter>
<clipPath id="win"><rect x="${WIN_X}" y="${WIN_Y}" width="${WIN_W}" height="${WIN_H}"/></clipPath>
</defs>
<rect width="${W}" height="${H}" fill="url(#wall)"/>
<rect width="${W}" height="${H}" fill="url(#cool)"/>
<rect x="0" y="828" width="${W}" height="${H - 828}" fill="#0a0916"/>
<rect x="0" y="826" width="${W}" height="2" fill="#1c1836"/>
<g class="R">
<path d="M${WIN_X + 10} ${WIN_Y + WIN_H + 20} L${WIN_X + WIN_W - 10} ${WIN_Y + WIN_H + 20} L${WIN_X + WIN_W - 70} 826 L${WIN_X - 60} 826 Z" fill="#6e66b8" opacity=".05" filter="url(#soft)"/>
<g clip-path="url(#win)">
<rect x="${WIN_X}" y="${WIN_Y}" width="${WIN_W}" height="${WIN_H}" fill="url(#night)"/>
${windowStars()}
<circle cx="1385" cy="200" r="95" fill="url(#moonHalo)"/>
<circle cx="1385" cy="200" r="26" fill="#e3dcc4" opacity=".9"/>
<circle cx="1377" cy="193" r="5" fill="#c9c1a8" opacity=".5"/><circle cx="1393" cy="210" r="3.5" fill="#c9c1a8" opacity=".45"/>
${clouds()}
${skyline()}
</g>
<rect class="frame" x="${WIN_X}" y="${WIN_Y}" width="${WIN_W}" height="${WIN_H}"/>
<line class="mullion" x1="${WIN_X + WIN_W / 2}" y1="${WIN_Y}" x2="${WIN_X + WIN_W / 2}" y2="${WIN_Y + WIN_H}"/>
<line class="mullion" x1="${WIN_X}" y1="${WIN_Y + 200}" x2="${WIN_X + WIN_W}" y2="${WIN_Y + 200}"/>
<rect x="${WIN_X - 22}" y="${WIN_Y + WIN_H + 6}" width="${WIN_W + 44}" height="16" rx="2" fill="#0d0b20"/>
<rect x="${WIN_X - 22}" y="${WIN_Y + WIN_H + 6}" width="${WIN_W + 44}" height="1.5" fill="#3a3470" opacity=".6"/>
</g>
<g class="L">
<rect class="glow" x="0" y="0" width="900" height="${H}" fill="url(#warm)"/>
<g class="poster"><rect x="150" y="150" width="170" height="220" rx="3" fill="#15122a" stroke="#221d3d" stroke-width="6"/><circle cx="250" cy="235" r="30" fill="#5a3a52" opacity=".45"/><path d="M156 330 L205 270 L240 305 L275 260 L314 320 L314 364 L156 364 Z" fill="#241f44" opacity=".8"/></g>
<path class="glow" d="M${LAMP_X + 30} ${SHADE_Y} L${LAMP_X + 120} ${SHADE_Y} L${LAMP_X + 330} ${DESK_Y} L${LAMP_X - 150} ${DESK_Y} Z" fill="url(#cone)" filter="url(#soft)"/>
<rect x="-20" y="${DESK_Y + 14}" width="820" height="${H - DESK_Y}" fill="#0d0a16"/>
<rect x="740" y="${DESK_Y + 14}" width="26" height="${H - DESK_Y}" fill="#0a0812"/>
<rect x="-20" y="${DESK_Y}" width="820" height="14" fill="url(#deskTop)"/>
<rect x="-20" y="${DESK_Y}" width="820" height="1.5" fill="#f2b15e" opacity=".18"/>
<ellipse class="glow" cx="${LAMP_X + 90}" cy="${DESK_Y + 2}" rx="230" ry="10" fill="#ffc27a" opacity=".22" filter="url(#soft)"/>
${plant()}
${books()}
<ellipse cx="${LAMP_X}" cy="${DESK_Y - 4}" rx="48" ry="8" fill="#1d1620"/>
<path d="M${LAMP_X} ${DESK_Y - 8} L${LAMP_X - 34} 640 L${LAMP_X + 52} ${SHADE_Y - 18}" fill="none" stroke="#1d1620" stroke-width="7" stroke-linejoin="round" stroke-linecap="round"/>
<circle cx="${LAMP_X - 34}" cy="640" r="7" fill="#251c26"/>
<path d="M${LAMP_X + 34} ${SHADE_Y - 38} L${LAMP_X + 92} ${SHADE_Y - 30} L${LAMP_X + 128} ${SHADE_Y} L${LAMP_X + 22} ${SHADE_Y} Z" fill="#2a1d22"/>
<path d="M${LAMP_X + 34} ${SHADE_Y - 38} L${LAMP_X + 92} ${SHADE_Y - 30}" stroke="#f2b15e" stroke-width="1.5" opacity=".2"/>
<ellipse class="glow" cx="${LAMP_X + 75}" cy="${SHADE_Y + 2}" rx="50" ry="6" fill="#ffd9a0" opacity=".85"/>
<g>${motes()}</g>
<path d="M${MUG_X + 24} 708 q20 0 20 14 q0 14 -20 14" fill="none" stroke="#3a2a2c" stroke-width="6"/>
<path d="M${MUG_X - 26} 700 h52 v34 q0 8 -8 8 h-36 q-8 0 -8 -8 Z" fill="url(#mug)"/>
<ellipse cx="${MUG_X}" cy="700" rx="26" ry="4.5" fill="#140f18"/>
<path d="M${MUG_X - 26} 700 h52" stroke="#f2b15e" stroke-width="1" opacity=".25"/>
<g filter="url(#wispBlur)">${steam()}</g>
</g>
<rect width="${W}" height="${H}" fill="url(#vig)"/>
</svg>`

export const PALETTE = {
  id: 'lofi-room',
  label: 'Lo-fi Room',
  blurb: 'lamp-lit desk, steaming mug, moonlit window at night',
  codeTheme: 'dracula',
  tokens: {
    bgBase: '#110F1F',
    bgRaised: '#181530',
    bgOverlay: '#211D3B',
    border: '#312C52',
    text: '#ECE6F5',
    textSecondary: '#C6BEDA',
    textMuted: '#9C93B6',
    accent: '#F2B15E',
    accent2: '#9D8CFF',
    success: '#8FD6A3',
    warn: '#F5CF73',
    error: '#FF7F8A',
  },
} as const
