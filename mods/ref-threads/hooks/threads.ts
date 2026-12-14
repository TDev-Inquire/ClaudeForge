// Which transcript rows mention which references. Filled by the row render
// hooks as rows draw; a reload starts it empty and the redraw refills it.

import type { Ref, RefType } from './refs'

export type Thread = {
  ref: Ref
  /** requestIds of the rows that mention it, in transcript order. */
  rows: string[]
}

export class ThreadIndex {
  private seq = 0
  private order = new Map<string, number>()
  private rowKeys = new Map<string, string[]>()
  private rowKind = new Map<string, string>()
  private rowText = new Map<string, string>()
  private threads = new Map<string, Thread>()

  /** Record a row's refs; true when any thread gained or lost a row. */
  record(requestId: string, component: string, refs: readonly Ref[], text = ''): boolean {
    if (!this.order.has(requestId)) this.order.set(requestId, this.seq++)
    this.rowKind.set(requestId, component)
    if (text) this.rowText.set(requestId, text)
    const before = this.rowKeys.get(requestId) ?? []
    const after = refs.map(r => r.key)
    if (before.length === after.length && before.every((k, i) => k === after[i])) {
      return false
    }
    let changed = false
    for (const key of before) {
      if (after.includes(key)) continue
      const t = this.threads.get(key)
      if (!t) continue
      t.rows = t.rows.filter(r => r !== requestId)
      if (t.rows.length === 0) this.threads.delete(key)
      changed = true
    }
    for (const ref of refs) {
      let t = this.threads.get(ref.key)
      if (!t) {
        t = { ref, rows: [] }
        this.threads.set(ref.key, t)
      }
      if (!t.rows.includes(requestId)) {
        t.rows.push(requestId)
        t.rows.sort((a, b) => this.pos(a) - this.pos(b))
        changed = true
      }
      // Prefer the most specific spelling (a file with a line, a full SHA).
      if ((ref.raw.length > t.ref.raw.length && ref.type !== 'url') || (!t.ref.repo && ref.repo)) {
        t.ref = { ...ref, line: t.ref.line ?? ref.line }
      }
    }
    this.rowKeys.set(requestId, after)
    return changed
  }

  pos(requestId: string): number {
    return this.order.get(requestId) ?? Number.MAX_SAFE_INTEGER
  }

  kindOf(requestId: string): string | undefined {
    return this.rowKind.get(requestId)
  }

  get(key: string): Thread | undefined {
    return this.threads.get(key)
  }

  /** How many rows have been recorded. */
  rowCount(): number {
    return this.order.size
  }

  /**
   * A reference in most rows (the folder being worked in, the project's own
   * name) is background, not a thread: once there are 4+ rows, one that is in
   * more than half of them is noise.
   */
  isNoise(t: Thread): boolean {
    const n = this.rowCount()
    return n >= 4 && t.rows.length * 2 > n
  }

  /** Threads this row is part of that repeat elsewhere, most mentions first. */
  repeatsIn(requestId: string, min = 2): Thread[] {
    return (this.rowKeys.get(requestId) ?? [])
      .map(k => this.threads.get(k))
      .filter((t): t is Thread => !!t && t.rows.length >= min && !this.isNoise(t))
      .sort((a, b) => b.rows.length - a.rows.length)
  }

  /** The row's place among recorded rows, from 1: "message #3". */
  numberOf(requestId: string): number {
    const p = this.pos(requestId)
    let n = 1
    for (const q of this.order.values()) if (q < p) n++
    return n
  }

  /** A short line of the row's text around the reference. */
  snippet(requestId: string, ref: Ref, width = 70): string {
    const text = (this.rowText.get(requestId) ?? '').replace(/\s+/g, ' ').trim()
    if (!text) return ''
    const needles = [ref.raw, ref.path, ref.label, ref.sha?.slice(0, 7)].filter(Boolean) as string[]
    const low = text.toLowerCase()
    let at = -1
    for (const n of needles) {
      at = low.indexOf(n.toLowerCase())
      if (at >= 0) break
    }
    if (at < 0) return text.length > width ? `${text.slice(0, width - 1)}…` : text
    const start = Math.max(0, at - Math.floor(width / 3))
    const end = Math.min(text.length, start + width)
    return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`
  }

  /** The mention after (or before) `from`, wrapping around. */
  step(key: string, from: string | undefined, dir: 1 | -1): string | undefined {
    const t = this.threads.get(key)
    if (!t || t.rows.length === 0) return undefined
    const i = from === undefined ? -1 : t.rows.indexOf(from)
    if (i < 0) {
      // Not a mention row: go by transcript position.
      const p = from === undefined ? -1 : this.pos(from)
      const later = t.rows.find(r => this.pos(r) > p)
      if (dir === 1) return later ?? t.rows[0]
      const earlier = [...t.rows].reverse().find(r => this.pos(r) < p)
      return earlier ?? t.rows[t.rows.length - 1]
    }
    const n = t.rows.length
    return t.rows[(i + dir + n) % n]
  }

  all(): Thread[] {
    return [...this.threads.values()]
  }

  byType(): Map<RefType, Thread[]> {
    const groups = new Map<RefType, Thread[]>()
    for (const t of this.threads.values()) {
      const list = groups.get(t.ref.type) ?? []
      list.push(t)
      groups.set(t.ref.type, list)
    }
    for (const list of groups.values()) {
      list.sort((a, b) => b.rows.length - a.rows.length || this.pos(a.rows[0]!) - this.pos(b.rows[0]!))
    }
    return groups
  }

  clear(): void {
    this.seq = 0
    this.order.clear()
    this.rowKeys.clear()
    this.rowKind.clear()
    this.rowText.clear()
    this.threads.clear()
  }
}
