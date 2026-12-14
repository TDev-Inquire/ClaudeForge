// Pure logic for forge-persist: the goal record, the stop decision and the
// message that sends Claude back to work. No `$` here, so it tests directly.

export type Protected = { path: string; hash: string }

export type EndReason = 'met' | 'deadline' | 'cap' | 'stuck' | 'blocked' | 'stopped' | 'interrupted'

export type Goal = {
  outcome: string
  constraints: string
  verify: string
  startedAt: number
  deadline: number
  cap: number
  attempts: number
  fingerprints: string[]
  protect: Protected[]
  isActive: boolean
  endedAt?: number
  endReason?: EndReason
  endNote?: string
  lastOutput?: string
  lastExit?: number
}

export const STUCK_REPEATS = 3
export const MAX_HOURS = 24
export const OUTPUT_TAIL = 3000

/** FNV-1a, 32-bit, as hex: enough to tell a file or a failure changed. */
export function hash(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, '0')
}

/** The same failure reads the same: drop times, durations, hex ids and line numbers. */
export function fingerprint(output: string): string {
  const tail = output.slice(-1500)
  const norm = tail
    .replace(/\d{1,2}:\d{2}(:\d{2})?(\.\d+)?/g, 'T')
    .replace(/\b\d+(\.\d+)?\s*(ms|s|sec|seconds|m|min)\b/gi, 'D')
    .replace(/\b[0-9a-f]{7,}\b/gi, 'H')
    .replace(/:\d+(:\d+)?/g, ':N')
    .replace(/\s+/g, ' ')
    .trim()
  return hash(norm)
}

export function tail(text: string, max = OUTPUT_TAIL): string {
  const t = text.trim()
  return t.length <= max ? t : `…${t.slice(-max)}`
}

export function fmtLeft(ms: number): string {
  if (ms <= 0) return '0m'
  const m = Math.floor(ms / 60000)
  const h = Math.floor(m / 60)
  return h > 0 ? `${h}h${String(m % 60).padStart(2, '0')}m` : `${m}m`
}

export function clockLine(now: number): string {
  const d = new Date(now)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/** The last non-empty line of PROGRESS.md, if Claude marked itself blocked on the person. */
export function blockedNote(progress: string): string | undefined {
  const lines = progress.split(/\r?\n/).map(l => l.trim()).filter(l => l !== '')
  const last = lines[lines.length - 1]
  return last !== undefined && /^BLOCKED:/i.test(last) ? last.replace(/^BLOCKED:\s*/i, '') : undefined
}

export type Draft = {
  outcome: string
  constraints: string
  verify: string
  hours: string
  cap: string
  protect: string
}

export const EMPTY_DRAFT: Draft = { outcome: '', constraints: '', verify: '', hours: '24', cap: '25', protect: '' }

export type DraftCheck = { ok: true; hours: number; cap: number; protect: string[] } | { ok: false; problem: string }

export function checkDraft(d: Draft): DraftCheck {
  if (stripContext(d.outcome).trim() === '') return { ok: false, problem: 'Write the outcome: what done looks like.' }
  if (d.verify.trim() === '') return { ok: false, problem: 'Give a verify command that exits 0 only when the outcome is met.' }
  const hours = Number(d.hours.trim() === '' ? '24' : d.hours)
  if (!Number.isFinite(hours) || hours <= 0 || hours > MAX_HOURS) return { ok: false, problem: `Hours must be between 0 and ${MAX_HOURS}.` }
  const cap = Number(d.cap.trim() === '' ? '25' : d.cap)
  if (!Number.isInteger(cap) || cap < 1 || cap > 500) return { ok: false, problem: 'Attempt cap must be a whole number from 1 to 500.' }
  const protect = d.protect.split(/[,;\n]/).map(p => p.trim()).filter(p => p !== '')
  if (protect.some(p => p.includes('..'))) return { ok: false, problem: 'Protected paths must stay inside the project (no "..").' }
  return { ok: true, hours, cap, protect }
}

export function newGoal(d: Draft, now: number, hours: number, cap: number, protect: Protected[]): Goal {
  return {
    outcome: d.outcome.trim(),
    constraints: d.constraints.trim(),
    verify: d.verify.trim(),
    startedAt: now,
    deadline: now + Math.round(hours * 3600_000),
    cap,
    attempts: 0,
    fingerprints: [],
    protect,
    isActive: true,
  }
}

export type Verified = { exitCode: number; output: string }

export type Decision =
  | { kind: 'end'; reason: EndReason; note: string }
  | { kind: 'continue'; message: string; fingerprint: string }

/**
 * What the Stop hook does once verification ran. `changed` lists protected
 * files whose content no longer matches the start.
 */
export function decide(goal: Goal, now: number, v: Verified, changed: string[]): Decision {
  if (changed.length === 0 && v.exitCode === 0) {
    return { kind: 'end', reason: 'met', note: `Verify passed after ${goal.attempts + 1} check${goal.attempts === 0 ? '' : 's'}.` }
  }
  const fp = changed.length > 0 ? `protected:${changed.join(',')}` : fingerprint(v.output)
  const recent = [...goal.fingerprints, fp].slice(-STUCK_REPEATS)
  if (recent.length === STUCK_REPEATS && recent.every(f => f === fp)) {
    return {
      kind: 'end',
      reason: 'stuck',
      note: `The same failure came back ${STUCK_REPEATS} times in a row. Stopping so you can look.`,
    }
  }
  if (goal.attempts + 1 >= goal.cap) {
    return { kind: 'end', reason: 'cap', note: `Reached the attempt cap (${goal.cap}) without passing.` }
  }
  const repeats = goal.fingerprints.length > 0 && goal.fingerprints[goal.fingerprints.length - 1] === fp
  return { kind: 'continue', fingerprint: fp, message: blockMessage(goal, now, v, changed, repeats) }
}

export function blockMessage(goal: Goal, now: number, v: Verified, changed: string[], repeats: boolean): string {
  const attempt = goal.attempts + 1
  const lines = [
    `∞ Persist: not done yet. It's ${clockLine(now)}, ${fmtLeft(goal.deadline - now)} left, check ${attempt} of ${goal.cap}.`,
    '',
    `Goal: ${goal.outcome}`,
  ]
  if (goal.constraints !== '') lines.push(`Constraints: ${goal.constraints}`)
  lines.push('')
  if (changed.length > 0) {
    lines.push(
      `Protected files were changed: ${changed.join(', ')}. Those define success and must not be edited. Restore them exactly, then fix the real code.`,
    )
  } else {
    lines.push(`Verify \`${goal.verify}\` exited ${v.exitCode}. Its output ends with:`, '```', tail(v.output), '```')
  }
  lines.push('')
  if (repeats) {
    lines.push('This is the same failure as last time. Do not retry the same fix: step back, re-read the error, and try a different approach.')
  }
  lines.push(
    'Before you continue, add a line to .persist/PROGRESS.md: what you tried, what failed, and your next idea.',
    'Never edit tests, the verify command or protected files to make the check pass. Never work around a permission denial.',
    'If you are truly blocked on the person (a decision, access, a denied permission), make the last line of .persist/PROGRESS.md "BLOCKED: <what you need>" and stop.',
  )
  return lines.join('\n')
}

export function endText(goal: Goal): string {
  const what: Record<EndReason, string> = {
    met: 'Goal met',
    deadline: 'Deadline reached',
    cap: 'Attempt cap reached',
    stuck: 'Stuck on the same failure',
    blocked: 'Blocked, needs you',
    stopped: 'Stopped',
    interrupted: 'Paused because you interrupted',
  }
  const reason = goal.endReason ?? 'stopped'
  return `∞ Persist · ${what[reason]}${goal.endNote !== undefined && goal.endNote !== '' ? `: ${goal.endNote}` : ''}`
}

export function goalMarkdown(goal: Goal): string {
  const lines = [
    '# Persist goal',
    '',
    `- **Outcome:** ${goal.outcome}`,
    `- **Constraints:** ${goal.constraints === '' ? '(none)' : goal.constraints}`,
    `- **Verify:** \`${goal.verify}\` must exit 0`,
    `- **Started:** ${new Date(goal.startedAt).toLocaleString()}`,
    `- **Deadline:** ${new Date(goal.deadline).toLocaleString()}`,
    `- **Attempt cap:** ${goal.cap}`,
  ]
  if (goal.protect.length > 0) lines.push(`- **Protected (must not change):** ${goal.protect.map(p => p.path).join(', ')}`)
  lines.push('', 'Progress notes go in PROGRESS.md, one line per attempt. Its last line "BLOCKED: <reason>" ends the run.', '')
  return lines.join('\n')
}

export function kickoff(goal: Goal): string {
  return [
    `∞ Persist run started. Work on this until it is done; I check after each time you stop.`,
    '',
    `Outcome: ${goal.outcome}`,
    goal.constraints !== '' ? `Constraints: ${goal.constraints}` : '',
    `Done means \`${goal.verify}\` exits 0. You have until ${new Date(goal.deadline).toLocaleString()} and ${goal.cap} checks.`,
    goal.protect.length > 0 ? `Do not edit: ${goal.protect.map(p => p.path).join(', ')}.` : '',
    '',
    'The goal is in .persist/GOAL.md. Keep .persist/PROGRESS.md as a log: one line per attempt (tried, result, next idea), so nothing is lost if the context is compacted.',
    'Start by reading the code and planning, then work. When you believe it is done, stop: I will run the check.',
  ]
    .filter(l => l !== '')
    .join('\n')
}

export const CONTEXT_HEAD = 'Context from this chat:'

export const CONTEXT_PROMPT =
  'Summarize this conversation so far as the briefing for a long unattended run that continues it. ' +
  'Plain text, at most 180 words, no headings or bullets: what is being built and where, decisions made, ' +
  'what is done, what is left, and anything the person said must not change. Facts only; never include ' +
  'secrets, keys or passwords. Reply with the summary alone.'

/** The outcome without a context block an earlier press put in front of it. */
export function stripContext(outcome: string): string {
  if (!outcome.startsWith(CONTEXT_HEAD)) return outcome
  const cut = outcome.indexOf('\n\n')
  return cut === -1 ? '' : outcome.slice(cut + 2)
}

/** Puts the chat's summary in front of the outcome, replacing an older one. */
export function prefixContext(outcome: string, summary: string): string {
  const body = summary.replace(/\r/g, '').replace(/\n\s*\n+/g, '\n').trim()
  return `${CONTEXT_HEAD}\n${body}\n\n${stripContext(outcome)}`
}
