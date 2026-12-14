import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { PersistDraft, PersistView } from '../types'
import {
  CONTEXT_PROMPT,
  EMPTY_DRAFT,
  blockedNote,
  checkDraft,
  decide,
  endText,
  fmtLeft,
  goalMarkdown,
  hash,
  kickoff,
  newGoal,
  prefixContext,
  tail,
  type EndReason,
  type Goal,
} from './persist'

const PANE = 'forge-persist'
const ENGINE_PLUGINS = { plugin: 'engine', key: 'plugins' } as const

const draftAtom = atom({ plugin: 'forge-persist', key: 'draft' } as const, EMPTY_DRAFT as PersistDraft, { shape: 'draft-1' })
const viewAtom = atom({ plugin: 'forge-persist', key: 'view' } as const, null as PersistView | null, { shape: 'view-1' })
const problemAtom = atom({ plugin: 'forge-persist', key: 'problem' } as const, '', { shape: 'problem-1' })
const busyAtom = atom({ plugin: 'forge-persist', key: 'busy' } as const, false, { shape: 'busy-1' })

const isWin = (cwd: string) => /^[A-Za-z]:[\\/]/.test(cwd)
const sep = (cwd: string) => (isWin(cwd) ? '\\' : '/')
const dirOf = (cwd: string) => `${cwd.replace(/[\\/]+$/, '')}${sep(cwd)}.persist`
const fileOf = (cwd: string, name: string) => `${dirOf(cwd)}${sep(cwd)}${name}`

// PowerShell by its full path: the verify command runs in the project folder, and a
// powershell.exe planted there must never be the one that starts.
async function shellFor($: any, cwd: string, command: string): Promise<string[]> {
  if (!isWin(cwd)) return ['/bin/sh', '-c', command]
  const root = (await $.env.get('SystemRoot').catch(() => undefined)) || 'C:\\Windows'
  return [`${root}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`, '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', command]
}

async function cwdOf($: any): Promise<string> {
  return String(await $.session.cwd())
}

// The run's record (verify command, limits, protected hashes) lives in this plugin's own
// store, never in the project folder: a goal file committed to a repo, or one the model
// edits mid-run, must not be able to choose what command runs or move the limits.
const goalKey = (cwd: string) => {
  const dir = cwd.replace(/[\\/]+$/, '')
  return `goal:${isWin(dir) ? dir.replace(/\//g, '\\').toLowerCase() : dir}`
}

async function loadGoal($: any, cwd: string): Promise<Goal | undefined> {
  const stored = await $.store.get(goalKey(cwd)).catch(() => undefined)
  return stored !== null && typeof stored === 'object' ? (stored as Goal) : undefined
}

async function saveGoal($: any, cwd: string, goal: Goal): Promise<void> {
  await $.store.set(goalKey(cwd), goal)
  await setView($, goal)
}

async function setView($: any, goal: Goal | undefined): Promise<void> {
  const view: PersistView | null =
    goal === undefined
      ? null
      : {
          isActive: goal.isActive,
          outcome: goal.outcome,
          verify: goal.verify,
          attempts: goal.attempts,
          cap: goal.cap,
          deadline: goal.deadline,
          lastExit: goal.lastExit ?? null,
          lastOutput: goal.lastOutput ?? '',
          endText: goal.isActive ? '' : endText(goal),
        }
  await update($, viewAtom, () => view)
  $.ui.status(goal?.isActive === true ? `∞ ${goal.attempts}/${goal.cap} · ${fmtLeft(goal.deadline - Date.now())} left` : undefined)
}

async function finish($: any, cwd: string, goal: Goal, reason: EndReason, note: string): Promise<void> {
  const ended: Goal = { ...goal, isActive: false, endedAt: Date.now(), endReason: reason, endNote: note }
  await saveGoal($, cwd, ended)
  const text = endText(ended)
  void $.ui.toast(text)
  void $.ui.notify(text, { title: '∞ Persist' }).catch(() => undefined)
}

async function changedProtected($: any, cwd: string, goal: Goal): Promise<string[]> {
  const changed: string[] = []
  for (const p of goal.protect) {
    const now = await $.fs.read(`${cwd.replace(/[\\/]+$/, '')}${sep(cwd)}${p.path}`).catch(() => '\u0000missing')
    if (hash(now) !== p.hash) changed.push(p.path)
  }
  return changed
}

async function start($: any): Promise<void> {
  const cwd = await cwdOf($)
  const current = await loadGoal($, cwd)
  if (current?.isActive === true) {
    await update($, problemAtom, () => 'A run is already going. Stop it first.')
    return
  }
  const draft = await read($, draftAtom)
  const check = checkDraft(draft)
  if (!check.ok) {
    await update($, problemAtom, () => check.problem)
    return
  }
  const protect = []
  for (const path of check.protect) {
    const text = await $.fs.read(`${cwd.replace(/[\\/]+$/, '')}${sep(cwd)}${path}`).catch(() => undefined)
    if (text === undefined) {
      await update($, problemAtom, () => `Protected file not found: ${path}`)
      return
    }
    protect.push({ path, hash: hash(text) })
  }
  const goal = newGoal(draft, Date.now(), check.hours, check.cap, protect)
  await $.fs.write(fileOf(cwd, 'GOAL.md'), goalMarkdown(goal))
  const progress = await $.fs.read(fileOf(cwd, 'PROGRESS.md')).catch(() => '')
  if (progress === '' || blockedNote(progress) !== undefined) {
    await $.fs.write(fileOf(cwd, 'PROGRESS.md'), `# Progress\n\n- ${new Date().toLocaleString()}: run started\n`)
  }
  await saveGoal($, cwd, goal)
  await update($, problemAtom, () => '')
  void $.prompt.submit({ text: kickoff(goal) })
}

// Asks a fork of this chat (the real conversation is untouched) for a short briefing,
// and puts it in front of the outcome so the run carries the chat's context.
async function addChatContext($: any): Promise<void> {
  if (await read($, busyAtom)) return
  await update($, busyAtom, () => true)
  await update($, problemAtom, () => '')
  try {
    const r = await $.model.fork({ prompt: CONTEXT_PROMPT, effort: 'low' })
    if (!r.isAnswered) {
      const why =
        r.reason === 'nothing-to-fork'
          ? 'Nothing to summarize yet: send a message in this chat first, and wait for the reply to finish.'
          : `Could not summarize this chat (${r.reason}).`
      await update($, problemAtom, () => why)
      return
    }
    await update($, draftAtom, d => ({ ...d, outcome: prefixContext(d.outcome, r.text) }))
  } finally {
    await update($, busyAtom, () => false)
  }
}

async function stopRun($: any, reason: EndReason, note: string): Promise<string> {
  const cwd = await cwdOf($)
  const goal = await loadGoal($, cwd)
  if (goal?.isActive !== true) return 'No persist run is going.'
  await finish($, cwd, goal, reason, note)
  return 'Persist run stopped. Claude can finish its turn normally now.'
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await $.command.register({
      name: 'persist',
      description: 'Keep Claude working until a verify command passes (∞ Persist). /persist stop ends a run.',
    })
    await setView($, await loadGoal($, await cwdOf($)))
    return started
  })

  on('command.run', { command: 'persist' }, async ($, e) => {
    const arg = e.args.trim().toLowerCase()
    if (arg === 'stop') return { text: await stopRun($, 'stopped', 'stopped with /persist stop') }
    if (arg === 'status') {
      const goal = await loadGoal($, await cwdOf($))
      if (goal === undefined) return { text: 'No persist goal in this folder.' }
      return {
        text: goal.isActive
          ? `∞ Persist running: check ${goal.attempts}/${goal.cap}, ${fmtLeft(goal.deadline - Date.now())} left. Goal: ${goal.outcome}`
          : endText(goal),
      }
    }
    await $.ui.open({ id: PANE, title: '∞ Persist', focus: true })
    return { text: 'Persist pane opened.' }
  })

  // The person's Stop (Esc, the stop button) pauses the run: they want the wheel.
  // A denied permission ends it too: persisting never pushes past a denial.
  on('classic.Interrupt', async ($, e, next) => {
    const result = await next(e)
    const isDenied = e.reason === 'permission_denied'
    if ((e.source === 'user' && e.reason === 'stop') || isDenied) {
      const cwd = String(e.cwd ?? (await cwdOf($)))
      const goal = await loadGoal($, cwd)
      if (goal?.isActive === true) {
        await finish(
          $,
          cwd,
          goal,
          isDenied ? 'blocked' : 'interrupted',
          isDenied ? 'a permission was denied; persisting will not work around it' : 'press ∞ Persist and Start to go again',
        )
      }
    }
    return result
  })

  on('classic.Stop', async ($, e, next) => {
    const cwd = String(e.cwd ?? (await cwdOf($)))
    const goal = await loadGoal($, cwd)
    if (goal?.isActive !== true) return next(e)

    const now = Date.now()
    if (now >= goal.deadline) {
      await finish($, cwd, goal, 'deadline', `${fmtLeft(now - goal.startedAt)} used`)
      return next(e)
    }
    const progress = await $.fs.read(fileOf(cwd, 'PROGRESS.md')).catch(() => '')
    const blocked = blockedNote(progress)
    if (blocked !== undefined) {
      await finish($, cwd, goal, 'blocked', blocked)
      return next(e)
    }

    const changed = await changedProtected($, cwd, goal)
    let exitCode = 1
    let output = ''
    try {
      const r = await $.process.run(await shellFor($, cwd, goal.verify), { cwd, timeoutMs: 600_000 })
      exitCode = r.exitCode
      output = `${r.stdout}\n${r.stderr}`
    } catch (err) {
      output = `The verify command could not run or timed out: ${String(err)}`
    }

    const decision = decide(goal, now, { exitCode, output }, changed)
    const recorded: Goal = { ...goal, lastExit: exitCode, lastOutput: tail(output, 600) }
    if (decision.kind === 'end') {
      await finish($, cwd, recorded, decision.reason, decision.note)
      return next(e)
    }
    await saveGoal($, cwd, {
      ...recorded,
      attempts: goal.attempts + 1,
      fingerprints: [...goal.fingerprints, decision.fingerprint].slice(-10),
    })
    return { block: decision.message }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Input } = $.ui.resolve(e)
    const view = await read($, viewAtom)
    const draft = await read($, draftAtom)
    const problem = await read($, problemAtom)
    const busy = await read($, busyAtom)
    const set = (k: keyof PersistDraft) => (v: string) => void update($, draftAtom, d => ({ ...d, [k]: v }))

    if (view?.isActive === true) {
      return (
        <Box flexDirection="column" rowGap={1} padding={1}>
          <Text bold>∞ Persisting</Text>
          <Text>{view.outcome}</Text>
          <Text dimColor>
            Check {view.attempts} of {view.cap} · {fmtLeft(view.deadline - Date.now())} left · verify: {view.verify}
          </Text>
          {view.lastExit !== null ? (
            <Box flexDirection="column">
              <Text dimColor>Last check exited {view.lastExit}:</Text>
              <Text dimColor>{view.lastOutput}</Text>
            </Box>
          ) : null}
          <Button key="pst-stop" label="Stop persisting" onPress={() => void stopRun($, 'stopped', 'stopped from the pane')} />
        </Box>
      )
    }

    return (
      <Box flexDirection="column" rowGap={1} padding={1}>
        <Text bold>∞ Persist</Text>
        <Text dimColor>
          Claude keeps working until your verify command passes, the deadline hits, or the attempt cap runs out. Esc pauses it any time.
        </Text>
        {view !== null && view.endText !== '' ? <Text dimColor>Last run: {view.endText}</Text> : null}
        <Button
          key="pst-context"
          plain
          dimColor={busy}
          label={busy ? '⧉  Summarizing this chat…' : '⧉  Prefix with this chat\'s context'}
          onPress={() => void addChatContext($)}
        />
        <Input key="pst-outcome" label="Outcome" rows={6} placeholder="What done looks like" value={draft.outcome} onInput={set('outcome')} onSubmit={set('outcome')} />
        <Input key="pst-constraints" label="Constraints" rows={2} placeholder="Rules to keep (optional)" value={draft.constraints} onInput={set('constraints')} onSubmit={set('constraints')} />
        <Input key="pst-verify" label="Verify" placeholder="npm test   (must exit 0 when done)" value={draft.verify} onInput={set('verify')} onSubmit={set('verify')} />
        <Box columnGap={2}>
          <Input key="pst-hours" label="Hours" value={draft.hours} onInput={set('hours')} onSubmit={set('hours')} />
          <Input key="pst-cap" label="Max checks" value={draft.cap} onInput={set('cap')} onSubmit={set('cap')} />
        </Box>
        <Input key="pst-protect" label="Protected" placeholder="tests/a.test.ts, tests/b.test.ts (optional)" value={draft.protect} onInput={set('protect')} onSubmit={set('protect')} />
        {problem !== '' ? <Text color="red">{problem}</Text> : null}
        <Button key="pst-start" label="∞  Start persisting" onPress={() => void start($)} />
      </Box>
    )
  })

  // nightforge's band carries the ∞ Persist button; without nightforge, this one-button row does.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const { value: loaded } = await $.state.get(ENGINE_PLUGINS)
    if (loaded?.some(p => p.name === 'nightforge' && p.state === 'enabled') === true) return next(e)
    const { Box, Button } = $.ui.resolve(e)
    const view = await read($, viewAtom)
    const label = view?.isActive === true ? `∞  ${view.attempts}/${view.cap} · ${fmtLeft(view.deadline - Date.now())}` : '∞  Persist'
    return (
      <Box>
        <Button key="pst-band" plain dimColor label={label} onPress={() => void $.command.run({ command: 'persist' })} />
      </Box>
    )
  })
}
