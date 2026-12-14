import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, ThemeResult, ThemeSetArgs } from 'claude-code'

import { buildLook, buildScene, DEFAULT_THEME, findTheme, THEMES, WINDOW_MODES, type ThemeDef, type WindowMode } from './themes'
import { meterBar, meterLabel, meterSvg } from './meter'

// Settings menu state: open/closed, and the active theme id so the band redraws on a switch.
const isMenuOpen = atom({ plugin: 'nightforge', key: 'isMenuOpen' } as const, false)
const activeId = atom({ plugin: 'nightforge', key: 'activeId' } as const, DEFAULT_THEME)
const windowAtom = atom({ plugin: 'nightforge', key: 'windowMode' } as const, 'solid')
const WINDOW_KEY = 'window'
let windowMode: WindowMode = 'solid'

const WINDOW_LABEL: Record<WindowMode, string> = { solid: 'Solid', glass: 'Glass' }
const WINDOW_HINT: Record<WindowMode, string> = {
  solid: 'Opaque messages and panels.',
  glass: 'Messages and panels go see-through over the backdrop.',
}

// See-through: the whole window faded by Windows, so the desktop shows through.
// 100 is off. Windows resets it when the app restarts; session.start puts it back.
const FADE_LEVELS = [100, 90, 80, 70] as const
const FADE_KEY = 'fade'
const ENGINE_PLUGINS = { plugin: 'engine', key: 'plugins' } as const
const fadeAtom = atom({ plugin: 'nightforge', key: 'fade' } as const, 100)
let fade = 100

// Token meter: context fill and the five-hour limit, -1 until the first reading.
const ctxAtom = atom({ plugin: 'nightforge', key: 'ctxPct' } as const, -1)
const fiveAtom = atom({ plugin: 'nightforge', key: 'fivePct' } as const, -1)
let usageNote = ''

type UsageLike = {
  context: { tokens?: number; window: number; percent?: number }
  rateLimits: readonly { kind: string; percentUsed: number; resetsAt?: string }[]
  cost?: { usd: number }
}

function shortTokens(n: number): string {
  return n >= 1_000_000 ? `${(n / 1_000_000).toFixed(n % 1_000_000 ? 1 : 0)}M` : `${Math.round(n / 1000)}k`
}

function whenReset(iso?: string): string {
  if (!iso) return ''
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : `, resets ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
}

async function takeUsage($: EngineInterface, u: UsageLike): Promise<void> {
  const ctx = typeof u.context.percent === 'number' ? u.context.percent : -1
  const five = u.rateLimits.find(r => r.kind === 'five_hour')
  const week = u.rateLimits.find(r => r.kind === 'seven_day')
  await update($, ctxAtom, () => ctx)
  await update($, fiveAtom, () => (five ? five.percentUsed : -1))
  const lines = [
    u.context.tokens !== undefined
      ? `Context ${Math.round(ctx)}%: ${shortTokens(u.context.tokens)} of ${shortTokens(u.context.window)}`
      : `Context window ${shortTokens(u.context.window)}, no reading yet`,
  ]
  if (five) lines.push(`5-hour limit ${five.percentUsed}%${whenReset(five.resetsAt)}`)
  if (week) lines.push(`Weekly limit ${week.percentUsed}%${whenReset(week.resetsAt)}`)
  if (u.cost) lines.push(`Session ≈ $${u.cost.usd.toFixed(2)} (estimate)`)
  usageNote = lines.join(' · ')
}

function asFade(v: unknown): number {
  return FADE_LEVELS.find(l => l === v) ?? 100
}

function asWindowMode(v: unknown): WindowMode {
  return WINDOW_MODES.find(m => m === v) ?? 'solid'
}

// Runs the mod's own tools/claude-glass.ps1 (Windows only).
async function windowTool($: EngineInterface, percent: number): Promise<string | undefined> {
  const script = `${$.plugin.root}/tools/claude-glass.ps1`
  const args = percent >= 100 ? ['-Off'] : ['-Opacity', String(percent)]
  try {
    // PowerShell by its full path, started in the plugin's own folder: a project folder
    // that holds its own powershell.exe must never be the one that runs.
    const root = (await $.env.get('SystemRoot').catch(() => undefined)) || 'C:\\Windows'
    const { exitCode, stdout, stderr } = await $.process.run(
      [`${root}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`, '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, ...args],
      { timeoutMs: 20000, cwd: $.plugin.root },
    )
    if (exitCode !== 0) return (stderr || stdout).trim() || `window tool exited ${exitCode}`
    return undefined
  } catch (error) {
    return String(error)
  }
}

// The chosen theme lives in the plugin's store, shared by every session on
// this machine: switch once, and new sessions open in that theme.
const STORE_KEY = 'theme'
const COMMAND = 'themes'

async function chosen($: EngineInterface): Promise<ThemeDef> {
  const id = await $.store.get(STORE_KEY).catch(() => undefined)
  return (typeof id === 'string' && findTheme(id)) || findTheme(DEFAULT_THEME)!
}

let current: ThemeDef = findTheme(DEFAULT_THEME)!

async function refreshStatus($: EngineInterface): Promise<void> {
  let model = ''
  try {
    model = await $.session.model()
  } catch {
    // no model yet: theme alone
  }
  const name = windowMode === 'solid' ? current.label : `${current.label} ${WINDOW_LABEL[windowMode]}`
  $.ui.status(model ? `◆ ${name} · ${model}` : `◆ ${name}`)
}

async function apply($: EngineInterface, theme: ThemeDef): Promise<string | undefined> {
  current = theme
  await update($, activeId, () => theme.id)
  await update($, windowAtom, () => windowMode)
  const { look, plain, problems } = buildLook(theme, { window: windowMode })
  const unpainted = problems.find(line => line.startsWith("Desktop won't paint"))
  if (unpainted !== undefined) $.ui.log(`${theme.label}: ${unpainted}`)
  // Newest first; an older build refuses attributes it doesn't know, so step down.
  const { overrideColorScheme: _mode, ...bare } = plain
  const tries: ThemeSetArgs[] = [look, plain, bare]
  let set: ThemeResult | undefined
  let lastError: unknown
  for (const args of tries) {
    try {
      set = await $.theme.set(args)
      break
    } catch (error) {
      lastError = error
    }
  }
  if (!set) {
    await refreshStatus($)
    return `refused: ${String(lastError)}`
  }
  await refreshStatus($)
  return set.isDrawn ? undefined : set.reason
}

async function setWindow($: EngineInterface, mode: WindowMode): Promise<string | undefined> {
  windowMode = mode
  await $.store.set(WINDOW_KEY, mode)
  return apply($, current)
}

// The fade runs a PowerShell script on the Claude windows, so ask once, saying
// exactly what it does, before the first time it runs on this machine.
const FADE_OK_KEY = 'fadeConsent'
export const FADE_QUESTION =
  'See-through runs a small PowerShell script that ships with this theme (tools/claude-glass.ps1). ' +
  "It calls Windows' own window-transparency setting (SetLayeredWindowAttributes) on the Claude app's windows only. " +
  "It doesn't install, download or change any files, and it doesn't touch other apps. " +
  'Windows puts the window back to solid when Claude restarts; this theme turns it on again at each start until you pick Off. ' +
  'Some antivirus tools flag PowerShell that calls Windows APIs, even harmless calls like this one. Turn it on?'
export const FADE_YES = 'Turn on see-through'
export const FADE_NO = 'Cancel'
export const DECLINED = 'declined'

async function fadeAllowed($: EngineInterface): Promise<boolean> {
  if ((await $.store.get(FADE_OK_KEY).catch(() => undefined)) === true) return true
  let answer = ''
  try {
    answer = await $.ui.ask(FADE_QUESTION, { header: 'See-through', options: [FADE_YES, FADE_NO] })
  } catch {
    return false
  }
  if (answer !== FADE_YES) return false
  await $.store.set(FADE_OK_KEY, true)
  return true
}

async function setFade($: EngineInterface, percent: number): Promise<string | undefined> {
  if (percent < 100 && !(await fadeAllowed($))) return DECLINED
  fade = percent
  await $.store.set(FADE_KEY, percent)
  await update($, fadeAtom, () => percent)
  return windowTool($, percent)
}

function listing(active: ThemeDef): string {
  return THEMES.map(t => `${t.id === active.id ? '▸' : ' '} ${t.id.padEnd(15)} ${t.blurb}`).join('\n')
}

async function switchTheme($: EngineInterface, args: string): Promise<{ text: string }> {
  const arg = args.trim().toLowerCase()
  const active = await chosen($)
  if (arg === 'menu' || arg === 'settings') {
    await update($, isMenuOpen, open => !open)
    return { text: 'Toggled the ⚙ settings menu above the prompt.' }
  }
  const fadeArg = /^fade\s*(\d+|off)?$/.exec(arg)
  if (fadeArg) {
    const level = fadeArg[1] === undefined ? (fade < 100 ? 100 : 85) : fadeArg[1] === 'off' ? 100 : Math.max(20, Math.min(100, Number(fadeArg[1])))
    const problem = await setFade($, level)
    return { text: problem === DECLINED ? 'See-through left off.' : problem ? `See-through failed: ${problem}` : level >= 100 ? 'See-through off.' : `See-through: window at ${level}%.` }
  }
  if (arg === 'glass' || arg === 'solid') {
    const problem = await setWindow($, arg)
    return { text: problem ? `${WINDOW_LABEL[arg]} set, but: ${problem}` : `Window: ${WINDOW_LABEL[arg]}. ${WINDOW_HINT[arg]}` }
  }
  if (arg === '' || arg === 'list') {
    return { text: `Themes (active: ${active.label}):\n${listing(active)}\n\n/${COMMAND} <name> to switch, /${COMMAND} next to cycle.` }
  }
  let pick: ThemeDef | undefined
  if (arg === 'next' || arg === 'prev') {
    const i = THEMES.findIndex(t => t.id === active.id)
    const step = arg === 'next' ? 1 : THEMES.length - 1
    pick = THEMES[(i + step) % THEMES.length]
  } else {
    pick = findTheme(arg)
  }
  if (!pick) {
    return { text: `No theme "${arg}". Pick one of:\n${listing(active)}` }
  }
  await $.store.set(STORE_KEY, pick.id)
  const notDrawn = await apply($, pick)
  return {
    text: notDrawn
      ? `Saved ${pick.label} as your theme (not drawn here: ${notDrawn}).`
      : `Theme: ${pick.label}. New sessions open in it too; other open sessions switch on their next restart.`,
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const result = await next(e)
    try {
      await $.command.register({
        name: COMMAND,
        description: 'Switch the theme: /themes [name|next|solid|glass|fade [70-100|off]|menu]; /themes alone lists them',
      })
    } catch (error) {
      $.ui.log(`/${COMMAND} not registered: ${String(error)}`)
    }
    windowMode = asWindowMode(await $.store.get(WINDOW_KEY).catch(() => undefined))
    await apply($, await chosen($))
    // Windows drops the fade when the app restarts: put it back.
    fade = asFade(await $.store.get(FADE_KEY).catch(() => undefined))
    await update($, fadeAtom, () => fade)
    if (fade < 100) {
      const failed = await windowTool($, fade)
      if (failed) $.ui.log(`see-through: ${failed}`)
    }
    try {
      await takeUsage($, await $.session.usage())
    } catch {
      // no reading yet: the meter idles until the first measure
    }
    return result
  })

  on('session.measure', async ($, e, next) => {
    const result = await next(e)
    await takeUsage($, e)
    return result
  })

  on('command.run', { command: COMMAND }, async ($, e) => {
    try {
      return await switchTheme($, e.args)
    } catch (error) {
      return { text: `Theme switch failed: ${String(error)}` }
    }
  })

  // ⚙ Settings above the prompt: one quiet chip when closed, a small card when open.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const { Box, Button, Text } = $.ui.resolve(e)
    const open = await read($, isMenuOpen)
    const active = findTheme(await read($, activeId)) ?? current
    const mode = asWindowMode(await read($, windowAtom))
    const pickWindow = async (m: WindowMode) => {
      if (m === mode) return
      const problem = await setWindow($, m)
      if (problem) $.ui.toast(`${WINDOW_LABEL[m]}: ${problem}`)
    }
    const fadeNow = await read($, fadeAtom)
    const pickFade = async (level: number) => {
      if (level === fadeNow) return
      const problem = await setFade($, level)
      if (problem === DECLINED) $.ui.toast('See-through left off.')
      else if (problem) $.ui.toast(`See-through: ${problem}`)
    }

    const pick = async (theme: ThemeDef) => {
      if (theme.id === active.id) return
      await $.store.set(STORE_KEY, theme.id)
      const notDrawn = await apply($, theme)
      if (notDrawn) $.ui.toast(`Saved ${theme.label} (not drawn here: ${notDrawn})`)
    }
    // Keys 1–9 then 0 reach the first ten; the rest are a click away.
    const themeButton = (theme: ThemeDef) => {
      const i = THEMES.indexOf(theme)
      const hotkey = i < 9 ? String(i + 1) : i === 9 ? '0' : undefined
      return (
        <Button
          key={`nf-theme-${theme.id}`}
          {...(hotkey !== undefined ? { hotkey } : {})}
          variant={theme.id === active.id ? 'primary' : 'secondary'}
          label={theme.label}
          onPress={() => pick(theme)}
        />
      )
    }

    const ctx = await read($, ctxAtom)
    const five = await read($, fiveAtom)
    const showUsage = () => $.ui.toast(usageNote || 'No usage reading yet: it fills in after the first reply.')
    // the forge-voice mod's /talk, as a 🎙 button in this bar when that mod is on
    const { value: loaded } = await $.state.get(ENGINE_PLUGINS)
    const hasVoice = loaded?.some(p => p.name === 'forge-voice' && p.state === 'enabled') === true
    // and forge-transcriber's /transcribe, so it sits on this row instead of a row of its own
    const hasTranscriber = loaded?.some(p => p.name === 'forge-transcriber' && p.state === 'enabled') === true
    // and forge-persist's ∞ Persist
    const hasPersist = loaded?.some(p => p.name === 'forge-persist' && p.state === 'enabled') === true
    let meter
    if (e.surface === 'desktop' || e.surface === 'mobile') {
      const { Svg } = $.ui.resolve(e)
      meter = <Svg key="nf-meter" source={meterSvg(active.tokens, ctx, five)} alt={meterLabel(ctx, five)} width={150} height={22} />
    } else {
      meter = <Text key="nf-meter" color={ctx >= 75 ? 'red' : ctx >= 50 ? 'yellow' : 'cyan'}>{meterBar(ctx)}</Text>
    }

    if (!open) {
      return (
        <Box columnGap={2} alignItems="center" flexWrap="wrap">
          <Button
            key="nf-settings"
            plain
            dimColor
            label={`⚙  ${active.label}${mode === 'solid' ? '' : ` · ${WINDOW_LABEL[mode]}`}${fadeNow < 100 ? ` · ${fadeNow}%` : ''}`}
            onPress={() => update($, isMenuOpen, () => true)}
          />
          <Box columnGap={1} alignItems="center">
            {meter}
            <Button key="nf-usage" plain dimColor label={meterLabel(ctx, five)} onPress={showUsage} />
          </Box>
          {hasVoice ? (
            <Button
              key="nf-voice"
              plain
              dimColor
              label="🎙  Talk"
              onPress={() => $.command.run({ command: 'talk' }).catch(err => $.ui.toast(`Voice: ${String(err)}`))}
            />
          ) : null}
          {hasTranscriber ? (
            <Button
              key="nf-transcribe"
              plain
              dimColor
              label="📝  Transcribe"
              onPress={() => $.command.run({ command: 'transcribe' }).catch(err => $.ui.toast(`Transcriber: ${String(err)}`))}
            />
          ) : null}
          {hasPersist ? (
            <Button
              key="nf-persist"
              plain
              dimColor
              label="∞  Persist"
              onPress={() => $.command.run({ command: 'persist' }).catch(err => $.ui.toast(`Persist: ${String(err)}`))}
            />
          ) : null}
        </Box>
      )
    }

    return (
      <Box flexDirection="column" borderStyle="round" borderDimColor paddingX={1} gap={1}>
        <Box justifyContent="space-between">
          <Text weight="semibold">⚙  Appearance</Text>
          <Button key="nf-close" plain dimColor hotkey="x" label="Done" onPress={() => update($, isMenuOpen, () => false)} />
        </Box>

        <Box flexDirection="column">
          <Text size="caption" dimColor>THEME</Text>
          <Box flexWrap="wrap" columnGap={1} rowGap={1}>
            {THEMES.filter(t => t.scene === undefined).map(theme => themeButton(theme))}
          </Box>
          <Text size="caption" dimColor>ANIMATED SCENE</Text>
          <Box flexWrap="wrap" columnGap={1} rowGap={1}>
            {THEMES.filter(t => t.scene !== undefined).map(theme => themeButton(theme))}
          </Box>
          <Text size="footnote" dimColor>{active.blurb}</Text>
        </Box>

        <Box flexDirection="column">
          <Text size="caption" dimColor>WINDOW</Text>
          <Box columnGap={1}>
            {WINDOW_MODES.map(m => (
              <Button
                key={`nf-window-${m}`}
                hotkey={m === 'solid' ? 's' : 'g'}
                variant={m === mode ? 'primary' : 'secondary'}
                label={WINDOW_LABEL[m]}
                onPress={() => pickWindow(m)}
              />
            ))}
          </Box>
          <Text size="footnote" dimColor>{WINDOW_HINT[mode]}</Text>
        </Box>

        <Box flexDirection="column">
          <Text size="caption" dimColor>SEE-THROUGH</Text>
          <Box columnGap={1}>
            {FADE_LEVELS.map(level => (
              <Button
                key={`nf-fade-${level}`}
                variant={level === fadeNow ? 'primary' : 'secondary'}
                label={level >= 100 ? 'Off' : `${level}%`}
                onPress={() => pickFade(level)}
              />
            ))}
          </Box>
          <Text size="footnote" dimColor>Fades the whole Claude window so your desktop shows through. Runs a PowerShell script on Windows; asks first.</Text>
        </Box>
      </Box>
    )
  })

  // Keep the model half of the status line current.
  on('turn.start', async ($, e, next) => {
    void refreshStatus($)
    return next(e)
  })

  on('ui.render', { component: 'Backdrop' }, ($, e, next) => {
    if (e.surface !== 'desktop' && e.surface !== 'mobile') return next(e)
    if (e.props.plugin !== undefined && e.props.plugin !== 'nightforge') return next(e)
    const theme = findTheme(String(e.props.scene ?? '')) ?? current
    const { Svg } = $.ui.resolve(e)
    return <Svg source={buildScene(theme)} alt={`${theme.label} backdrop`} />
  })
}
