// Deep space scene: soft violet and teal nebula clouds drifting slowly, three
// layered starfields sliding past at different speeds for parallax, a rare
// gentle comet, a faint far galaxy and a small dark planet with a thin rim of
// light near the lower right edge.
// Every moving part has a resting place in plain markup, so with reduced
// motion (animations stripped) it still looks like a finished picture.
// Motion is kept slow: nothing swings light/dark faster than every few seconds.

const W = 1600
const H = 900
const PX = 1350 // planet center
const PY = 735
const PR = 92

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

// One tile of a starfield, W wide, used as a pattern so a double-wide rect can
// slide left by one tile and loop seamlessly.
function starTile(seed: number, count: number, rMin: number, rMax: number, oMin: number, oMax: number): string {
  const rand = seeded(seed)
  let out = ''
  for (let i = 0; i < count; i++) {
    const x = Math.round(4 + rand() * (W - 8))
    const y = Math.round(rand() * H)
    const r = (rMin + rand() * (rMax - rMin)).toFixed(1)
    const o = (oMin + rand() * (oMax - oMin)).toFixed(2)
    const tint = rand()
    const fill = tint > 0.86 ? '#a9f0ff' : tint > 0.74 ? '#d6c4ff' : '#e6eaff'
    out += `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" opacity="${o}"/>`
  }
  return out
}

// Near stars: few, brighter, slowly twinkling. Drawn twice (second copy one
// width to the right) inside a group that slides left by one width.
function nearStars(): string {
  const rand = seeded(29)
  let one = ''
  for (let i = 0; i < 18; i++) {
    const x = Math.round(rand() * W)
    let y = Math.round(rand() * H)
    // keep the brightest stars out of the middle band where text sits
    if (y > 300 && y < 600) y = y < 450 ? y - 200 : y + 200
    const r = (1.3 + rand() * 0.8).toFixed(1)
    const dur = (7 + rand() * 6).toFixed(1)
    const delay = (-rand() * 12).toFixed(1)
    const fill = rand() > 0.7 ? '#bff4ff' : '#f2f0ff'
    one += `<circle class="tw" cx="${x}" cy="${y}" r="${r}" fill="${fill}" style="animation-duration:${dur}s;animation-delay:${delay}s"/>`
  }
  return `<g>${one}</g><g transform="translate(${W} 0)">${one}</g>`
}

// A comet: tapered tail behind a small head, flying along +x of its own frame.
function comet(x: number, y: number, angle: number, dur: number, delay: number): string {
  return (
    `<g transform="translate(${x} ${y}) rotate(${angle})"><g class="comet" style="animation-duration:${dur}s;animation-delay:${delay}s">` +
    `<path d="M0 -1.8 L-240 0 L0 1.8 Z" fill="url(#tail)"/>` +
    `<circle r="7" fill="#bff4ff" opacity=".18"/><circle r="2.2" fill="#effcff"/></g></g>`
  )
}

// Nebula clouds: big ellipses filled with soft radial gradients, each drifting
// on its own long, alternating cycle.
function cloud(cx: number, cy: number, rx: number, ry: number, rot: number, grad: string, dur: number, delay: number): string {
  return (
    `<g class="neb" style="animation-duration:${dur}s;animation-delay:${delay}s">` +
    `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" transform="rotate(${rot} ${cx} ${cy})" fill="url(#${grad})"/></g>`
  )
}

// Faint planet bands, clipped to the disc, drifting slowly sideways.
function bands(): string {
  let out = ''
  for (let i = 0; i < 6; i++) {
    const y = PY - PR + 22 + i * 28
    out += `<ellipse cx="${PX}" cy="${y}" rx="${PR + 40}" ry="${n(4 + (i % 3) * 2.5)}"/>`
  }
  return out
}

const FAR = starTile(3, 130, 0.4, 0.9, 0.25, 0.55)
const MID = starTile(17, 55, 0.8, 1.3, 0.45, 0.75)

export const SCENE = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice">
<style>
.bgA{stop-color:#03040a}.bgB{stop-color:#070918}.bgC{stop-color:#0a0c1e}
.vA{stop-color:#6b3fa0;stop-opacity:.42}.vB{stop-color:#4a2a7a;stop-opacity:.16}.vC{stop-color:#4a2a7a;stop-opacity:0}
.tA{stop-color:#1f8a8f;stop-opacity:.34}.tB{stop-color:#145a66;stop-opacity:.13}.tC{stop-color:#145a66;stop-opacity:0}
.mA{stop-color:#8a2d6e;stop-opacity:.28}.mB{stop-color:#5a1d50;stop-opacity:.1}.mC{stop-color:#5a1d50;stop-opacity:0}
.bA{stop-color:#2a4a9a;stop-opacity:.3}.bB{stop-color:#1c2f66;stop-opacity:.1}.bC{stop-color:#1c2f66;stop-opacity:0}
.gA{stop-color:#e6dcff;stop-opacity:.35}.gB{stop-color:#8a7acc;stop-opacity:.1}.gC{stop-color:#8a7acc;stop-opacity:0}
.atA{stop-color:#4fd1c5;stop-opacity:0}.atB{stop-color:#4fd1c5;stop-opacity:.28}.atC{stop-color:#4fd1c5;stop-opacity:0}
.plA{stop-color:#141a36}.plB{stop-color:#070912}
.tlA{stop-color:#dff8ff;stop-opacity:.7}.tlB{stop-color:#7fd6ff;stop-opacity:0}
.vigA{stop-color:#000;stop-opacity:0}.vigB{stop-color:#000;stop-opacity:.55}
.neb{animation:drift 90s ease-in-out infinite alternate}
.far{animation:slide 520s linear infinite}
.mid{animation:slide 300s linear infinite}
.near{animation:slide 170s linear infinite}
.tw{opacity:.8;animation:twinkle 9s ease-in-out infinite}
.comet{opacity:0;animation:comet 37s linear infinite}
.bands{fill:#1d2a4a;opacity:.35;animation:spin 80s ease-in-out infinite alternate}
.galaxy{animation:breathe 30s ease-in-out infinite;transform-origin:250px 150px}
@keyframes drift{from{transform:translate(-50px,-14px)}to{transform:translate(50px,16px)}}
@keyframes slide{from{transform:translate(0,0)}to{transform:translate(-${W}px,0)}}
@keyframes twinkle{0%,100%{opacity:.85}50%{opacity:.4}}
@keyframes comet{0%,90%{opacity:0;transform:translate(0,0)}91.5%{opacity:.9}98%{opacity:.6}100%{opacity:0;transform:translate(1100px,0)}}
@keyframes spin{from{transform:translate(-24px,0)}to{transform:translate(24px,0)}}
@keyframes breathe{0%,100%{opacity:.75}50%{opacity:1}}
</style>
<defs>
<linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="bgA"/><stop offset=".6" class="bgB"/><stop offset="1" class="bgC"/></linearGradient>
<radialGradient id="neV"><stop offset="0" class="vA"/><stop offset=".5" class="vB"/><stop offset="1" class="vC"/></radialGradient>
<radialGradient id="neT"><stop offset="0" class="tA"/><stop offset=".5" class="tB"/><stop offset="1" class="tC"/></radialGradient>
<radialGradient id="neM"><stop offset="0" class="mA"/><stop offset=".5" class="mB"/><stop offset="1" class="mC"/></radialGradient>
<radialGradient id="neB"><stop offset="0" class="bA"/><stop offset=".5" class="bB"/><stop offset="1" class="bC"/></radialGradient>
<radialGradient id="gal"><stop offset="0" class="gA"/><stop offset=".35" class="gB"/><stop offset="1" class="gC"/></radialGradient>
<radialGradient id="atmo"><stop offset=".68" class="atA"/><stop offset=".75" class="atB"/><stop offset="1" class="atC"/></radialGradient>
<radialGradient id="planet" cx=".35" cy=".3" r=".9"><stop offset="0" class="plA"/><stop offset="1" class="plB"/></radialGradient>
<linearGradient id="tail" x1="1" y1="0" x2="0" y2="0"><stop offset="0" class="tlA"/><stop offset="1" class="tlB"/></linearGradient>
<radialGradient id="vig" cx=".5" cy=".5" r=".75"><stop offset=".55" class="vigA"/><stop offset="1" class="vigB"/></radialGradient>
<pattern id="farStars" width="${W}" height="${H}" patternUnits="userSpaceOnUse">${FAR}</pattern>
<pattern id="midStars" width="${W}" height="${H}" patternUnits="userSpaceOnUse">${MID}</pattern>
<clipPath id="disc"><circle cx="${PX}" cy="${PY}" r="${PR}"/></clipPath>
</defs>
<rect width="${W}" height="${H}" fill="url(#bg)"/>
<g>
${cloud(330, 230, 560, 300, -15, 'neV', 95, -20)}
${cloud(1260, 600, 580, 270, 12, 'neT', 110, -70)}
${cloud(1180, 150, 400, 210, -8, 'neM', 80, -35)}
${cloud(260, 760, 480, 220, 8, 'neB', 120, -10)}
${cloud(820, 470, 700, 150, -6, 'neV', 140, -90)}
</g>
<ellipse class="galaxy" cx="250" cy="150" rx="46" ry="13" transform="rotate(-24 250 150)" fill="url(#gal)"/>
<rect class="far" x="0" y="0" width="${W * 2}" height="${H}" fill="url(#farStars)"/>
<rect class="mid" x="0" y="0" width="${W * 2}" height="${H}" fill="url(#midStars)"/>
<g class="near">${nearStars()}</g>
${comet(-120, 150, 11, 37, -12)}${comet(1720, 90, 166, 53, -40)}
<circle cx="${PX}" cy="${PY}" r="${Math.round(PR * 1.35)}" fill="url(#atmo)"/>
<g clip-path="url(#disc)">
<circle cx="${PX}" cy="${PY}" r="${PR}" fill="#6fe0d8" opacity=".75"/>
<circle cx="${PX + 5}" cy="${PY + 4}" r="${PR}" fill="url(#planet)"/>
<g class="bands">${bands()}</g>
</g>
<circle cx="${PX - 150}" cy="${PY - 95}" r="9" fill="#0c1022"/>
<path d="M${PX - 158} ${PY - 99} A9 9 0 0 1 ${PX - 146} ${PY - 103}" fill="none" stroke="#9ff0e8" stroke-width="1.2" opacity=".6"/>
<rect width="${W}" height="${H}" fill="url(#vig)"/>
</svg>`

export const PALETTE = {
  id: 'deep-space',
  label: 'Deep Space',
  blurb: 'drifting nebula, parallax stars and a rare comet',
  codeTheme: 'dracula',
  tokens: {
    bgBase: '#0a0b16',
    bgRaised: '#11142a',
    bgOverlay: '#191d38',
    border: '#2a2f52',
    text: '#e6e8f7',
    textSecondary: '#b4b8d8',
    textMuted: '#8d92ba',
    accent: '#a184ff',
    accent2: '#4fd1c5',
    success: '#5fd38d',
    warn: '#f2c66d',
    error: '#ff6b81',
  },
} as const
