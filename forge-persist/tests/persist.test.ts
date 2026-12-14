import { expect, test } from 'claude-code/testing'

import { CONTEXT_HEAD, EMPTY_DRAFT, blockedNote, checkDraft, prefixContext, decide, fingerprint, fmtLeft, newGoal } from '../hooks/persist'

const H = 3600_000

function goal(over: Partial<ReturnType<typeof newGoal>> = {}) {
  return { ...newGoal({ ...EMPTY_DRAFT, outcome: 'tests pass', verify: 'npm test' }, 0, 24, 5, []), ...over }
}

test('a passing verify ends the run as met', () => {
  const d = decide(goal(), H, { exitCode: 0, output: 'ok' }, [])
  expect(d.kind).toBe('end')
  if (d.kind === 'end') expect(d.reason).toBe('met')
})

test('a failing verify sends Claude back with the clock and the output', () => {
  const d = decide(goal(), H, { exitCode: 1, output: 'FAIL auth.test.ts expected 2 got 3' }, [])
  expect(d.kind).toBe('continue')
  if (d.kind === 'continue') {
    expect(d.message).toContain('23h00m left')
    expect(d.message).toContain('check 1 of 5')
    expect(d.message).toContain('expected 2 got 3')
    expect(d.message).toContain('BLOCKED:')
  }
})

test('changed protected files never count as a pass', () => {
  const d = decide(goal(), H, { exitCode: 0, output: 'ok' }, ['tests/auth.test.ts'])
  expect(d.kind).toBe('continue')
  if (d.kind === 'continue') expect(d.message).toContain('Protected files were changed: tests/auth.test.ts')
})

test('the same failure three times in a row ends the run as stuck', () => {
  const out = 'Error at 12:01:02 in foo.ts:10:4 took 33ms'
  const fp = fingerprint('Error at 09:59:59 in foo.ts:12:1 took 51ms')
  expect(fingerprint(out)).toBe(fp)
  const d = decide(goal({ attempts: 2, fingerprints: [fp, fp] }), H, { exitCode: 1, output: out }, [])
  expect(d.kind).toBe('end')
  if (d.kind === 'end') expect(d.reason).toBe('stuck')
})

test('a repeat of the last failure asks for a different approach', () => {
  const out = 'TypeError: x is undefined'
  const d = decide(goal({ attempts: 1, fingerprints: [fingerprint(out)] }), H, { exitCode: 1, output: out }, [])
  expect(d.kind).toBe('continue')
  if (d.kind === 'continue') expect(d.message).toContain('different approach')
})

test('the attempt cap ends the run', () => {
  const d = decide(goal({ attempts: 4 }), H, { exitCode: 1, output: 'nope' }, [])
  expect(d.kind).toBe('end')
  if (d.kind === 'end') expect(d.reason).toBe('cap')
})

test('BLOCKED on the last line is read, earlier ones are not', () => {
  expect(blockedNote('# Progress\n- tried x\nBLOCKED: need the API key\n')).toBe('need the API key')
  expect(blockedNote('BLOCKED: old\n- tried y, fixed it')).toBe(undefined)
})

test('the draft is checked before a run starts', () => {
  expect(checkDraft(EMPTY_DRAFT).ok).toBe(false)
  expect(checkDraft({ ...EMPTY_DRAFT, outcome: 'x', verify: 'npm test', hours: '30' }).ok).toBe(false)
  expect(checkDraft({ ...EMPTY_DRAFT, outcome: 'x', verify: 'npm test', protect: '../secret' }).ok).toBe(false)
  const ok = checkDraft({ ...EMPTY_DRAFT, outcome: 'x', verify: 'npm test', protect: 'a.ts, b.ts' })
  expect(ok.ok).toBe(true)
  if (ok.ok) expect(ok.protect).toEqual(['a.ts', 'b.ts'])
})

test('time left reads as hours and minutes', () => {
  expect(fmtLeft(23 * H + 40 * 60_000)).toBe('23h40m')
  expect(fmtLeft(5 * 60_000)).toBe('5m')
  expect(fmtLeft(-1)).toBe('0m')
})

test('the chat summary goes in front of the outcome and replaces an older one', () => {
  const once = prefixContext('All tests pass', 'We are fixing the parser.\n\nTwo bugs left.')
  expect(once).toBe(`${CONTEXT_HEAD}\nWe are fixing the parser.\nTwo bugs left.\n\nAll tests pass`)
  const twice = prefixContext(once, 'One bug left.')
  expect(twice).toBe(`${CONTEXT_HEAD}\nOne bug left.\n\nAll tests pass`)
  expect(checkDraft({ ...EMPTY_DRAFT, outcome: prefixContext('', 'ctx'), verify: 'npm test' }).ok).toBe(false)
})
