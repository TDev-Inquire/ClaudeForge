// Spotting Claude's own voice coming back through the mic.
//
// With the echo filter off, Claude's speech (or another app's audio) can reach the mic
// and be transcribed. A transcript is submitted as the person's words, so one that
// mostly repeats what Claude just said is dropped instead.

/** Lowercase words, punctuation and spacing ignored. */
export function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[’']/g, '')
    .split(/[^a-z0-9]+/)
    .filter(w => w !== '')
}

function pairs(ws: readonly string[]): string[] {
  const out: string[] = []
  for (let i = 0; i + 1 < ws.length; i++) out.push(`${ws[i]} ${ws[i + 1]}`)
  return out
}

/**
 * Whether `heard` is most likely an echo of `spoken` (recent sentences Claude said).
 * Three words or more: echo when at least 60% of its word pairs occur in what was said.
 * One or two words: echo only when they are exactly a whole sentence Claude said, so a
 * short "yes" or "stop" of the person's own still goes through.
 */
export function isEcho(heard: string, spoken: readonly string[]): boolean {
  const h = words(heard)
  if (h.length === 0 || spoken.length === 0) return false
  if (h.length < 3) {
    const said = h.join(' ')
    return spoken.some(s => words(s).join(' ') === said)
  }
  const known = new Set(spoken.flatMap(s => pairs(words(s))))
  const hp = pairs(h)
  const hits = hp.filter(p => known.has(p)).length
  return hits / hp.length >= 0.6
}

/** Keeps the last `max` spoken sentences. */
export function remember(spoken: readonly string[], text: string, max = 40): string[] {
  const next = [...spoken, text]
  return next.length > max ? next.slice(next.length - max) : next
}
