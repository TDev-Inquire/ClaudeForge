// Forge scene: a dark smithy at night. A brick hearth sits low and centered
// with a glowing forge mouth and flickering flames, under a plain chimney hood.
// Embers rise from the fire, drift and fade; a soft heat haze breathes above
// it. An anvil (with the odd spark burst) and a quench barrel flank the hearth,
// and tongs, hammers and a poker hang from racks in the upper corners.
// Every moving part has a resting place in plain markup, so with reduced
// motion (animations stripped) it still looks like a finished picture.
// Motion is kept slow: nothing swings light/dark faster than every few seconds.

const W = 1600
const H = 900
const FX = 800 // forge mouth center x
const FY = 830 // forge mouth center y (fire bed)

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

// Each rise variant's full travel (must match the keyframes below).
const RISE: readonly [number, number][] = [
  [-40, -470],
  [36, -420],
  [70, -520],
  [-80, -400],
]
const EMBER_COLORS = ['#ffb04a', '#ff7a2a', '#ffd27a', '#ff9440']

// Embers start at the top of the forge mouth. The resting transform freezes
// each one somewhere along its path, dimmer the higher it is, so the still
// picture shows a column of sparks; the animation loops each from the fire up.
function embers(): string {
  const rand = seeded(11)
  let out = ''
  for (let i = 0; i < 42; i++) {
    const v = i % RISE.length
    const x = Math.round(FX - 90 + rand() * 180)
    const y = Math.round(FY - 50 + rand() * 20)
    const r = (0.9 + rand() * 1.3).toFixed(1)
    const dur = (7 + rand() * 6).toFixed(1)
    const p = rand()
    const delay = (-p * Number(dur)).toFixed(1)
    const [dx, dy] = RISE[v]!
    const o = (0.15 + (1 - p) * 0.65).toFixed(2)
    const c = EMBER_COLORS[Math.floor(rand() * EMBER_COLORS.length)]
    out +=
      `<circle class="ember e${v}" cx="${x}" cy="${y}" r="${r}" fill="${c}" opacity="${o}" ` +
      `transform="translate(${n(dx * p)} ${n(dy * p)})" style="animation-duration:${dur}s;animation-delay:${delay}s"/>`
  }
  return out
}

// Flames inside the mouth: tongues rooted on the fire bed, each flickering on
// its own slow cycle by stretching from its base.
function flames(): string {
  const tongues: readonly [number, number, number, number][] = [
    // base x, half width, height, delay
    [742, 22, 52, -1],
    [778, 26, 70, -3.2],
    [812, 28, 78, -0.4],
    [848, 24, 60, -2.1],
    [872, 18, 44, -4],
  ]
  let out = ''
  for (const [x, w, h, d] of tongues) {
    const b = FY + 26
    out +=
      `<path class="flame" d="M${x - w} ${b} Q${x - w * 0.6} ${b - h * 0.55} ${x} ${b - h} Q${x + w * 0.6} ${b - h * 0.55} ${x + w} ${b} Z" ` +
      `style="transform-origin:${x}px ${b}px;animation-delay:${d}s"/>`
  }
  return out
}

// Brick courses on the hearth face, staggered, skipping the mouth.
function bricks(): string {
  let out = ''
  const left = 560
  const right = 1040
  for (let row = 0; row < 7; row++) {
    const y = 712 + row * 28
    out += `<line x1="${left}" y1="${y}" x2="${right}" y2="${y}"/>`
    const off = row % 2 === 0 ? 0 : 30
    for (let x = left + off + 60; x < right; x += 60) {
      if (x > 680 && x < 920 && y > 740) continue
      out += `<line x1="${x}" y1="${y}" x2="${x}" y2="${y + 28}"/>`
    }
  }
  return out
}

// Spark burst where the hammer would strike, once every so often.
function sparkBurst(): string {
  const cx = 1262
  const cy = 748
  let out = ''
  for (let i = 0; i < 9; i++) {
    const a = Math.PI * (1.08 + (i / 8) * 0.84)
    const r1 = 8
    const r2 = 26 + (i % 3) * 10
    out += `<line x1="${n(cx + Math.cos(a) * r1)}" y1="${n(cy + Math.sin(a) * r1)}" x2="${n(cx + Math.cos(a) * r2)}" y2="${n(cy + Math.sin(a) * r2)}"/>`
  }
  return `<g class="burst" style="transform-origin:${cx}px ${cy}px">${out}</g>`
}

// Hanging tools, each drawn hanging from (0, 0) down the +y axis.
const TONGS =
  '<path d="M-3 0 L-6 150 L-16 230 L-10 232 L0 152 L10 232 L16 230 L6 150 L3 0 Z"/><circle cx="0" cy="150" r="5"/>'
const HAMMER =
  '<rect x="-3" y="0" width="6" height="170" rx="2"/><rect x="-26" y="164" width="52" height="22" rx="3"/>'
const POKER =
  '<path d="M-2 0 L-2 250 Q-2 268 14 268 L14 262 Q4 262 4 250 L4 0 Z"/><circle cx="1" cy="-4" r="7" fill="none" stroke-width="3"/>'
const FLATTER =
  '<rect x="-3" y="0" width="6" height="140" rx="2"/><rect x="-18" y="136" width="36" height="30" rx="2"/>'

function tool(shape: string, x: number, y: number, s: number, delay: number): string {
  return (
    `<g transform="translate(${x} ${y}) scale(${s})"><g class="tool" style="animation-delay:${delay}s">` +
    `${shape}</g></g>`
  )
}

function rack(x1: number, x2: number, y: number): string {
  return (
    `<line class="chain" x1="${x1 + 20}" y1="0" x2="${x1 + 20}" y2="${y}"/>` +
    `<line class="chain" x1="${x2 - 20}" y1="0" x2="${x2 - 20}" y2="${y}"/>` +
    `<rect class="bar" x="${x1}" y="${y - 4}" width="${x2 - x1}" height="8" rx="3"/>`
  )
}

const ANVIL =
  'M1112 762 Q1150 754 1196 752 L1384 752 L1384 782 L1340 788 Q1314 796 1308 816 L1304 842 ' +
  'L1346 862 L1350 884 L1168 884 L1172 862 L1214 842 L1210 816 Q1204 798 1186 790 Q1146 784 1112 762 Z'

const HOOD = 'M560 704 L652 470 L742 424 L742 -10 L858 -10 L858 424 L948 470 L1040 704 Z'

export const SCENE = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice">
<style>
.bgA{stop-color:#050404}.bgB{stop-color:#0c0908}.bgC{stop-color:#1a0f0a}
.glowA{stop-color:#ff7a2a;stop-opacity:.34}.glowB{stop-color:#c2410c;stop-opacity:.12}.glowC{stop-color:#c2410c;stop-opacity:0}
.mouthA{stop-color:#ffd27a}.mouthB{stop-color:#ff7a1f}.mouthC{stop-color:#6e1a06}
.hoodA{stop-color:#0a0807}.hoodB{stop-color:#140e0b}.hoodC{stop-color:#2b1a12}
.hearthA{stop-color:#24160f}.hearthB{stop-color:#0d0908}
.flameA{stop-color:#ffe39a;stop-opacity:.95}.flameB{stop-color:#ff8a2a;stop-opacity:.7}.flameC{stop-color:#ff5a14;stop-opacity:0}
.vigA{stop-color:#000;stop-opacity:0}.vigB{stop-color:#000;stop-opacity:.7}
.floorA{stop-color:#ff7a2a;stop-opacity:.22}.floorB{stop-color:#ff7a2a;stop-opacity:0}
.hood{fill:url(#hoodFill)}
.lip{fill:#1c120d;stroke:#ff8a3d;stroke-opacity:.22;stroke-width:1.5}
.hearth{fill:url(#hearthFill)}
.bricks line{stroke:#050302;stroke-width:2;opacity:.55}
.mouthRim{fill:none;stroke:#ff9a4a;stroke-width:2;opacity:.35}
.coal{fill:#1a0c07}
.flame{fill:url(#flameFill);animation:flick 4.6s ease-in-out infinite}
.glow{animation:breathe 8s ease-in-out infinite;transform-origin:${FX}px ${FY}px}
.haze{fill:#ff8a3d;opacity:.07;animation:shimmer 9s ease-in-out infinite alternate;transform-origin:${FX}px 640px}
.haze2{animation-duration:12s;animation-delay:-5s}
.ember{animation:e0 9s linear infinite}
.e1{animation-name:e1}.e2{animation-name:e2}.e3{animation-name:e3}
.anvil{fill:#0f0b0a}
.anvilRim{fill:none;stroke:#ff8a3d;stroke-width:2;opacity:.4;stroke-linecap:round}
.burst line{stroke:#ffcf7a;stroke-width:1.6;stroke-linecap:round}
.burst{opacity:0;animation:burst 11s linear infinite;animation-delay:-4s}
.barrel{fill:#100b09}
.hoop{stroke:#3a2a20;stroke-width:3;fill:none}
.water{fill:#2a120a}
.waterGlint{fill:none;stroke:#ff8a3d;stroke-width:1.5;opacity:.25}
.floor{fill:#070504}
.tools{fill:#140f0d;stroke:#3a2419;stroke-width:1.5}
.tool{animation:sway 11s ease-in-out infinite;transform-origin:0 0}
.chain{stroke:#1d1512;stroke-width:3;stroke-dasharray:6 4}
.bar{fill:#1a1311;stroke:#3a2419;stroke-width:1}
@keyframes flick{0%,100%{transform:scale(1,1)}50%{transform:scale(.94,1.1)}}
@keyframes breathe{0%,100%{opacity:.82;transform:scale(1)}50%{opacity:1;transform:scale(1.04)}}
@keyframes shimmer{from{transform:translate(0,0) scale(1,1)}to{transform:translate(0,-26px) scale(1.12,1.18)}}
@keyframes e0{0%{transform:translate(0,0);opacity:0}8%{opacity:.85}50%{transform:translate(-30px,-235px)}100%{transform:translate(${RISE[0]![0]}px,${RISE[0]![1]}px);opacity:0}}
@keyframes e1{0%{transform:translate(0,0);opacity:0}8%{opacity:.85}50%{transform:translate(30px,-210px)}100%{transform:translate(${RISE[1]![0]}px,${RISE[1]![1]}px);opacity:0}}
@keyframes e2{0%{transform:translate(0,0);opacity:0}8%{opacity:.85}50%{transform:translate(18px,-260px)}100%{transform:translate(${RISE[2]![0]}px,${RISE[2]![1]}px);opacity:0}}
@keyframes e3{0%{transform:translate(0,0);opacity:0}8%{opacity:.85}50%{transform:translate(-20px,-200px)}100%{transform:translate(${RISE[3]![0]}px,${RISE[3]![1]}px);opacity:0}}
@keyframes burst{0%,90%{opacity:0;transform:scale(.4)}91%{opacity:.85}100%{opacity:0;transform:scale(1.5)}}
@keyframes sway{0%,100%{transform:rotate(-1.2deg)}50%{transform:rotate(1.2deg)}}
</style>
<defs>
<linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="bgA"/><stop offset=".6" class="bgB"/><stop offset="1" class="bgC"/></linearGradient>
<radialGradient id="glowFill"><stop offset="0" class="glowA"/><stop offset=".45" class="glowB"/><stop offset="1" class="glowC"/></radialGradient>
<radialGradient id="mouthFill" cx=".5" cy=".85" r=".8"><stop offset="0" class="mouthA"/><stop offset=".45" class="mouthB"/><stop offset="1" class="mouthC"/></radialGradient>
<linearGradient id="hoodFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="hoodA"/><stop offset=".7" class="hoodB"/><stop offset="1" class="hoodC"/></linearGradient>
<linearGradient id="hearthFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="hearthA"/><stop offset="1" class="hearthB"/></linearGradient>
<linearGradient id="flameFill" x1="0" y1="1" x2="0" y2="0"><stop offset="0" class="flameA"/><stop offset=".55" class="flameB"/><stop offset="1" class="flameC"/></linearGradient>
<radialGradient id="vig" cx=".5" cy=".75" r=".85"><stop offset=".45" class="vigA"/><stop offset="1" class="vigB"/></radialGradient>
<radialGradient id="floorGlow"><stop offset="0" class="floorA"/><stop offset="1" class="floorB"/></radialGradient>
<filter id="soft" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="28"/></filter>
<filter id="glowF" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="2.5" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
</defs>
<rect width="${W}" height="${H}" fill="url(#bg)"/>
<path class="hood" d="${HOOD}"/>
<rect class="lip" x="548" y="694" width="504" height="16" rx="3"/>
<g class="tools">
${rack(40, 470, 120)}
${tool(TONGS, 110, 124, 1, -1)}${tool(HAMMER, 190, 124, 1, -6)}${tool(POKER, 270, 124, 1, -3)}${tool(FLATTER, 350, 124, 1, -8)}${tool(TONGS, 420, 124, 0.85, -4.5)}
${rack(1130, 1560, 150)}
${tool(HAMMER, 1200, 154, 0.9, -2.5)}${tool(TONGS, 1280, 154, 1.05, -7)}${tool(FLATTER, 1360, 154, 1, -0.5)}${tool(POKER, 1440, 154, 0.95, -5)}${tool(HAMMER, 1510, 154, 1.1, -9)}
</g>
<rect class="hearth" x="560" y="710" width="480" height="${H - 710}"/>
<g class="bricks">${bricks()}</g>
<path d="M690 872 L690 806 Q${FX} 724 910 806 L910 872 Z" fill="url(#mouthFill)"/>
<g filter="url(#glowF)">${flames()}</g>
<path class="coal" d="M694 872 Q712 850 734 858 Q752 846 772 856 Q792 844 812 855 Q834 846 852 857 Q874 848 906 872 Z"/>
<path class="mouthRim" d="M690 872 L690 806 Q${FX} 724 910 806 L910 872"/>
<circle class="glow" cx="${FX}" cy="${FY}" r="560" fill="url(#glowFill)"/>
<ellipse cx="${FX}" cy="${H}" rx="640" ry="70" fill="url(#floorGlow)"/>
<rect class="floor" x="0" y="884" width="${W}" height="${H - 884}"/>
<g class="barrel">
<path d="M262 800 Q252 842 262 884 L398 884 Q408 842 398 800 Z"/>
<ellipse class="water" cx="330" cy="800" rx="68" ry="9"/>
<path class="waterGlint" d="M290 800 Q330 806 372 800"/>
<path class="hoop" d="M258 820 Q330 828 402 820 M258 864 Q330 872 402 864"/>
</g>
<path class="anvil" d="${ANVIL}"/>
<path class="anvilRim" d="M1116 761 Q1150 754 1196 752 L1384 752"/>
<g filter="url(#glowF)">${sparkBurst()}</g>
<g filter="url(#soft)"><ellipse class="haze" cx="${FX}" cy="640" rx="170" ry="110"/><ellipse class="haze haze2" cx="${FX + 30}" cy="560" rx="120" ry="90"/></g>
<g>${embers()}</g>
<rect width="${W}" height="${H}" fill="url(#vig)"/>
</svg>`

export const PALETTE = {
  id: 'forge',
  label: 'Forge',
  blurb: 'midnight smithy, glowing forge, rising embers',
  codeTheme: 'one-dark',
  tokens: {
    bgBase: '#0e0b0a',
    bgRaised: '#171210',
    bgOverlay: '#211915',
    border: '#3a2c24',
    text: '#f1e6dc',
    textSecondary: '#c9b8a8',
    textMuted: '#9e8b7a',
    accent: '#ff8a3d',
    accent2: '#7fa7d9',
    success: '#8fc46a',
    warn: '#f5c04a',
    error: '#ff5a4e',
  },
} as const
