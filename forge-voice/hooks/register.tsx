import { atom, read, update } from 'claude-code'
import type { Child, EngineInterface, Register } from 'claude-code'

import type { VoicePhase, VoiceSettings, VoiceStatus } from '../types'
import { isEcho, remember } from './echo'

type Engine = EngineInterface

const DEFAULTS: VoiceSettings = {
  duck: true,
  duckLevel: 0.2,
  aec: false,
  voice: 'af_heart',
  speed: 1.0,
  hotkey: 'ctrl+alt+v',
  autostart: false,
}

const OFF: VoiceStatus = { phase: 'off', detail: '', heard: '' }

const status = atom({ plugin: 'forge-voice', key: 'status' } as const, OFF)
const settings = atom({ plugin: 'forge-voice', key: 'settings' } as const, DEFAULTS)

const STORE_KEY = 'settings'

const ENGINE_PLUGINS = { plugin: 'engine', key: 'plugins' } as const

// How Claude should talk while its words are read aloud.
const SPOKEN_STYLE = [
  'Voice mode is on: the user is talking to you by voice (their words are a speech-to-text',
  'transcript and may contain recognition mistakes) and your text replies are read aloud.',
  'Open every reply with one or two short, natural spoken sentences that answer or say what',
  'you are doing. Keep prose conversational and brief; skip preambles and lists where a',
  'sentence will do. Code, tables and long detail still belong in the reply, but after the',
  'spoken part, since code blocks and tables are not read aloud.',
  'A transcript can also pick up other audio in the room, so confirm out loud before acting on a',
  'spoken request to delete, overwrite, send or publish anything.',
].join(' ')

// Words that only mean "be quiet", never a prompt.
const STOP_WORDS = /^(stop|stop talking|cancel|never ?mind|quiet|be quiet|shut up|hold on|wait)[.!]*$/i

// Speech per turn is capped; the rest stays on screen.
const MAX_SPOKEN_CHARS = 1400

const LABEL: Record<VoicePhase, string> = {
  off: 'Voice off',
  setup: 'Setting up voice',
  starting: 'Starting voice',
  listening: 'Listening',
  muted: 'Mic muted',
  hearing: 'Hearing you',
  transcribing: 'Got it',
  thinking: 'Thinking',
  speaking: 'Speaking (talk to interrupt)',
  error: 'Voice problem',
}

// Module state: the helper process and the turn being spoken. A reload ends
// the helper, so starting these over on a reload is right.
const V = {
  child: null as Child | null,
  mainTurn: null as string | null,
  silencedTurn: null as string | null,
  home: null as string | null,
  lastError: '',
  line: '',
  lineTaken: 0,
  pending: '',
  inFence: false,
  spokenChars: 0,
  saidCodeNote: false,
  spoken: [] as string[],
}

// ------------------------------------------------------------ speech text

function resetSpeech() {
  V.line = ''
  V.lineTaken = 0
  V.pending = ''
  V.inFence = false
  V.spokenChars = 0
  V.saidCodeNote = false
}

function clean(s: string) {
  return s
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/g, 'a link')
    .replace(/^\s*#{1,6}\s*/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/[*_~`]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function send($: Engine, msg: Record<string, unknown>) {
  const token = V.child
  if (token === null) return
  void $.process.send({ token, text: JSON.stringify(msg) + '\n' }).catch(() => undefined)
}

function say($: Engine, text: string) {
  const words = clean(text)
  if (!/[a-z0-9]/i.test(words) || V.spokenChars >= MAX_SPOKEN_CHARS) return
  V.spokenChars += words.length
  V.spoken = remember(V.spoken, words)
  send($, { cmd: 'say', text: words })
  if (V.spokenChars >= MAX_SPOKEN_CHARS) send($, { cmd: 'say', text: 'The rest is on screen.' })
}

function flush($: Engine, isFinal: boolean) {
  if (isFinal) {
    say($, V.pending)
    V.pending = ''
    return
  }
  const re = /[.!?]["')\]]*(?=\s)|\n/g
  let cut = -1
  for (let m = re.exec(V.pending); m !== null; m = re.exec(V.pending)) cut = m.index + m[0].length
  if (cut < 0) return
  say($, V.pending.slice(0, cut))
  V.pending = V.pending.slice(cut)
}

function isHeld(l: string) {
  const t = l.trimStart()
  return t.startsWith('`') || t.startsWith('|') || t.startsWith('~')
}

function endLine($: Engine) {
  const t = V.line.trimStart()
  if (t.startsWith('```') || t.startsWith('~~~')) {
    V.inFence = !V.inFence
    if (V.inFence) {
      flush($, true)
      if (!V.saidCodeNote) say($, 'The code is on screen.')
      V.saidCodeNote = true
    }
  } else if (!V.inFence && !t.startsWith('|')) {
    V.pending += V.line.slice(V.lineTaken) + '\n'
  }
  V.line = ''
  V.lineTaken = 0
}

function feed($: Engine, text: string) {
  for (const ch of text) {
    if (ch === '\n') endLine($)
    else V.line += ch
  }
  if (!V.inFence && !isHeld(V.line) && V.line.length > V.lineTaken) {
    V.pending += V.line.slice(V.lineTaken)
    V.lineTaken = V.line.length
  }
  flush($, false)
}

// ------------------------------------------------------------ state

function setPhase($: Engine, phase: VoicePhase, detail = '') {
  return update($, status, s => ({ ...(s ?? OFF), phase, detail }))
}

async function saveSettings($: Engine, patch: Partial<VoiceSettings>) {
  const next = { ...(await read($, settings)), ...patch }
  await update($, settings, () => next)
  await $.store.set(STORE_KEY, next)
  send($, {
    cmd: 'config',
    duck: next.duck,
    duck_level: next.duckLevel,
    aec: next.aec,
    voice: next.voice,
    speed: next.speed,
  })
  return next
}

// Windows' own folder. hookEnv() carries only the CLAUDE_* variables, so this is fixed;
// a bare 'cmd' or 'powershell' could resolve to a planted copy in the project folder.
const WINDOWS = 'C:\\Windows'
const CMD = `${WINDOWS}\\System32\\cmd.exe`
const POWERSHELL = `${WINDOWS}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`

async function userHome($: Engine) {
  if (V.home !== null) return V.home
  // the plugin's data folder sits under the user's ~\.claude
  const env = await $.process.hookEnv()
  const data = env.CLAUDE_PLUGIN_DATA ?? ''
  const at = data.toLowerCase().indexOf('\\.claude\\')
  if (at > 0) {
    V.home = data.slice(0, at)
  } else {
    // a custom CLAUDE_CONFIG_DIR: ask Windows, by its full path, from our own folder
    const { stdout } = await $.process.run([CMD, '/d', '/c', 'echo %USERPROFILE%'], { cwd: $.plugin.root })
    V.home = stdout.trim()
  }
  return V.home
}

async function paths($: Engine) {
  const root = `${await userHome($)}\\.claudeforge\\voice`
  const env = await $.process.hookEnv()
  const plugin = $.plugin.root
  return {
    python: `${root}\\venv\\Scripts\\python.exe`,
    models: `${root}\\models`,
    helper: `${plugin}\\helper\\voice_helper.py`,
    claudePid: env.CLAUDE_PID ?? '',
    setup: `${plugin}\\helper\\setup.ps1`,
  }
}

// ------------------------------------------------------------ helper process

async function handle($: Engine, ev: Record<string, unknown>) {
  const text = typeof ev.text === 'string' ? ev.text : ''
  switch (ev.ev) {
    case 'ready': {
      const s = await read($, settings)
      await setPhase($, 'listening', `Whisper on ${String(ev.whisper).toUpperCase()}`)
      $.ui.toast(`Voice on. Talk any time; ${s.hotkey} mutes the mic from anywhere.`)
      return
    }
    case 'state':
      if (ev.state === 'listening' || ev.state === 'muted' || ev.state === 'transcribing') {
        await setPhase($, ev.state)
      }
      return
    case 'speech_start':
      await setPhase($, 'hearing')
      return
    case 'barge_in':
      V.silencedTurn = V.mainTurn
      return
    case 'transcript':
      if (isEcho(text, V.spoken)) {
        // Claude's own voice came back through the mic: never submit it as the person's words
        $.ui.log(`forge-voice: ignored a transcript that matched Claude's own speech: ${text}`, { to: 'debug' })
        await setPhase($, 'listening', 'ignored an echo of Claude')
        return
      }
      await update($, status, s => ({ ...(s ?? OFF), heard: text }))
      await onUtterance($, text)
      return
    case 'speaking':
      if (text !== '') await setPhase($, 'speaking')
      return
    case 'spoken':
      await setPhase($, V.mainTurn === null ? 'listening' : 'thinking')
      return
    case 'hotkey':
      await setPhase($, ev.listening === true ? 'listening' : 'muted')
      return
    case 'error':
      V.lastError = text
      await setPhase($, (await read($, status)).phase, text)
      $.ui.log(`forge-voice: ${text}`, { to: 'debug' })
      return
    case 'log':
      $.ui.log(`forge-voice: ${text}`, { to: 'debug' })
      return
  }
}

async function pump($: Engine, token: Child) {
  let out = ''
  let err = ''
  for (;;) {
    let piece
    try {
      piece = await $.process.read({ token })
    } catch {
      break
    }
    if ('exit' in piece) break
    if (!('text' in piece)) continue
    if (piece.stream === 'stderr') {
      err = (err + piece.text).slice(-2000)
      continue
    }
    out += piece.text
    let nl = out.indexOf('\n')
    while (nl >= 0) {
      const raw = out.slice(0, nl).trim()
      out = out.slice(nl + 1)
      nl = out.indexOf('\n')
      if (raw === '') continue
      let ev: Record<string, unknown> | null = null
      try {
        ev = JSON.parse(raw) as Record<string, unknown>
      } catch {
        // a line that is not ours (a library printing) is ignored
      }
      if (ev !== null) await handle($, ev).catch(() => undefined)
    }
  }
  if (V.child === token) {
    V.child = null
    const last = V.lastError || (err.trim().split('\n').pop() ?? '')
    await update($, status, () => (last !== '' ? { ...OFF, phase: 'error', detail: last } : OFF))
  }
}

async function start($: Engine): Promise<string> {
  if (V.child !== null) return 'Voice mode is already on.'
  const p = await paths($)
  const isInstalled = await $.fs.stat(p.python).then(
    () => true,
    () => false,
  )
  if (!isInstalled) {
    await setPhase($, 'error', 'Not set up yet: run /talk setup')
    return 'The local speech engine is not installed yet. Run /talk setup (one time, about 3 GB).'
  }
  const s = await read($, settings)
  const config = {
    duck: s.duck,
    duck_level: s.duckLevel,
    aec: s.aec,
    voice: s.voice,
    speed: s.speed,
    listening: true,
  }
  await update($, status, () => ({ ...OFF, phase: 'starting', detail: 'Loading Whisper and the voice' }))
  const { token } = await $.process.open({
    // -I: isolated, so nothing in the working folder or PYTHON* variables reaches the helper
    argv: [p.python, '-I', '-X', 'utf8', '-u', p.helper, '--models', p.models, '--hotkey', s.hotkey, '--config', JSON.stringify(config)],
    // CLAUDE_PID: the helper exits with this session's process, never left behind
    cwd: $.plugin.root,
    env: { CLAUDE_PID: p.claudePid },
  })
  V.lastError = ''
  V.child = token
  void pump($, token)
  return `Starting voice mode. Talk any time; talk over Claude or say "stop" to interrupt; ${s.hotkey} mutes from anywhere.`
}

async function stop($: Engine) {
  V.spoken = []
  const token = V.child
  V.child = null
  if (token !== null) {
    await $.process.send({ token, text: JSON.stringify({ cmd: 'quit' }) + '\n' }).catch(() => undefined)
    await $.clock.sleep(700)
    await $.process.close({ token }).catch(() => undefined)
  }
  await update($, status, () => OFF)
}

async function onUtterance($: Engine, text: string) {
  send($, { cmd: 'stop' })
  V.silencedTurn = V.mainTurn
  if (STOP_WORDS.test(text.trim())) {
    if (V.mainTurn !== null) await $.turn.abort({ turnId: V.mainTurn }).catch(() => undefined)
    await setPhase($, 'listening')
    return
  }
  await setPhase($, 'thinking')
  if (V.mainTurn !== null) {
    // Claude is mid-task: the words join the running turn instead of killing its work
    await $.prompt.submit({ text, asUser: true, wait: false })
  } else {
    await $.prompt.submit({ text, asUser: true })
  }
}

async function runSetup($: Engine) {
  const p = await paths($)
  await setPhase($, 'setup', 'Starting setup')
  const run = $.process.spawn({
    argv: [POWERSHELL, '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', p.setup],
    cwd: $.plugin.root,
  })
  let isDone = false
  let lastErr = ''
  for await (const { stream, text } of run) {
    for (const l of text.split(/\r?\n/)) {
      const t = l.trim()
      if (t === '') continue
      if (t === 'SETUP DONE') isDone = true
      else if (stream === 'stdout') await setPhase($, 'setup', t)
      else lastErr = t
    }
  }
  if (isDone) {
    await update($, status, () => OFF)
    $.ui.toast('Voice setup finished. Run /talk to start talking.')
  } else {
    await setPhase($, 'error', `Setup failed: ${lastErr}`)
  }
}

async function runCommand($: Engine, args: string): Promise<string> {
  const [word = '', arg = ''] = args.trim().toLowerCase().split(/\s+/)
  const isOn = (v: string) => v === 'on' || v === 'true' || v === 'yes'
  switch (word) {
    case '':
      if (V.child !== null) {
        await stop($)
        return 'Voice mode off.'
      }
      return start($)
    case 'on':
    case 'start':
      return start($)
    case 'off':
    case 'stop':
      await stop($)
      return 'Voice mode off.'
    case 'mute':
      send($, { cmd: 'listen', on: false })
      return 'Mic muted.'
    case 'unmute':
      send($, { cmd: 'listen', on: true })
      return 'Mic on.'
    case 'setup':
      void runSetup($).catch(err => setPhase($, 'error', `Setup failed: ${String(err)}`))
      return 'Setting up the local speech engine (Python packages, Whisper and the Kokoro voice). Progress shows above the prompt.'
    case 'duck': {
      const pct = /^(\d{1,3})%?$/.exec(arg)
      const current = await read($, settings)
      const s = pct
        ? await saveSettings($, { duck: true, duckLevel: Math.min(100, Number(pct[1])) / 100 })
        : await saveSettings($, { duck: arg === '' ? !current.duck : isOn(arg) })
      return s.duck ? `Other apps drop to ${Math.round(s.duckLevel * 100)}% while either of you talks.` : 'Ducking off.'
    }
    case 'echo':
    case 'aec': {
      const current = await read($, settings)
      const s = await saveSettings($, { aec: arg === '' ? !current.aec : isOn(arg) })
      return s.aec
        ? "Echo filter on: Claude's own voice is filtered out of the mic, so you can talk over it on speakers. It can clip the start of your words while Claude talks; what you hear is unchanged."
        : 'Echo filter off: talking over Claude needs a louder voice, or headphones.'
    }
    case 'voice': {
      if (arg === '') {
        const s = await read($, settings)
        return `Voice: ${s.voice}. Try af_heart, af_bella, af_nicole, am_michael, am_fenrir, bf_emma, bm_george.`
      }
      await saveSettings($, { voice: arg })
      return `Voice set to ${arg}.`
    }
    case 'speed': {
      const n = Number(arg)
      if (!(n >= 0.5 && n <= 2)) return 'Speed is a number from 0.5 to 2.'
      await saveSettings($, { speed: n })
      return `Speaking speed ${n}.`
    }
    case 'autostart': {
      const s = await saveSettings($, { autostart: isOn(arg) })
      return s.autostart ? 'Voice starts with every new session.' : 'Voice starts only with /talk.'
    }
    case 'hotkey': {
      if (!/^((ctrl|alt|shift|win)\+)+([a-z0-9]|space|f8|f9|f10|f12)$/.test(arg)) {
        return 'Hotkey looks like ctrl+alt+v: ctrl, alt, shift or win, then a letter, digit, space, f8, f9, f10 or f12.'
      }
      await saveSettings($, { hotkey: arg })
      const wasOn = V.child !== null
      if (wasOn) {
        await stop($)
        await start($)
      }
      return `Hotkey set to ${arg}${wasOn ? ' (voice restarted to pick it up)' : ''}.`
    }
    case 'status': {
      const st = await read($, status)
      const s = await read($, settings)
      const duck = s.duck ? `${Math.round(s.duckLevel * 100)}%` : 'off'
      return `Voice ${st.phase}${st.detail ? ` (${st.detail})` : ''}. Ducking ${duck}, echo filter ${s.aec ? 'on' : 'off'}, voice ${s.voice}, speed ${s.speed}, hotkey ${s.hotkey}, autostart ${s.autostart ? 'on' : 'off'}.`
    }
    default:
      return 'Usage: /talk [on|off|mute|unmute|setup|status|duck on|off|20%|echo on|off|voice <name>|speed <n>|hotkey <combo>|autostart on|off]'
  }
}

// ------------------------------------------------------------ hooks

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    const saved = (await $.store.get(STORE_KEY)) as Partial<VoiceSettings> | undefined
    await update($, settings, () => ({ ...DEFAULTS, ...(saved ?? {}) }))
    await $.command.register({
      name: 'talk',
      description: 'Voice mode: /talk starts or stops it; also mute, duck on|off|20%, echo on|off, voice <name>, speed <n>, autostart on|off, setup, status',
    })
    if ((await read($, settings)).autostart) void start($).catch(() => undefined)
    return started
  })

  on('session.end', async ($, e, next) => {
    await stop($)
    return next(e)
  })

  on('command.run', { command: 'talk' }, async ($, e) => ({
    text: await runCommand($, e.args).catch(err => `Voice mode hit a problem: ${String(err)}`),
    isTextDisplayOnly: true as const,
  }))

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      V.mainTurn = e.turnId
      V.silencedTurn = null
      resetSpeech()
    }
    return next(e)
  })

  on('turn.step', async function* ($, e, next) {
    const stream = next(e)
    for await (const chunk of stream) {
      if (V.child !== null && chunk.kind === 'text' && e.turnId === V.mainTurn && V.silencedTurn !== e.turnId) {
        feed($, chunk.text)
      }
      yield chunk
    }
    return stream.result
  })

  on('turn.complete', async ($, e, next) => {
    if (e.turnId === V.mainTurn) {
      if (V.child !== null && V.silencedTurn !== e.turnId) {
        if (V.line !== '') endLine($)
        flush($, true)
      }
      V.mainTurn = null
      if (V.child !== null && (await read($, status)).phase === 'thinking') await setPhase($, 'listening')
    }
    return next(e)
  })

  on('prompt.compose', async ($, e, next) => {
    const composed = await next(e)
    if (V.child === null) return composed
    return {
      sections: [...composed.sections, { id: 'forge-voice:spoken', text: SPOKEN_STYLE, scope: 'session' as const }],
    }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const st = await read($, status)
    const { Box, Button, Text } = $.ui.resolve(e)
    if (st.phase === 'off') {
      // nightforge's ⚙ bar carries the 🎙 button; without it, a one-button row of our own
      const { value: loaded } = await $.state.get(ENGINE_PLUGINS)
      const hasBar = loaded?.some(p => p.name === 'nightforge' && p.state === 'enabled') === true
      if (hasBar || e.props.hasSurvey) return next(e)
      return (
        <Box>
          <Button key="talk" plain dimColor label="🎙  Talk" onPress={() => start($)} />
        </Box>
      )
    }
    const s = await read($, settings)
    const isRunning = V.child !== null
    const isMuted = st.phase === 'muted'
    return (
      <Box flexDirection="column">
        <Box>
          <Text color={st.phase === 'error' ? 'danger' : 'accent'}>● </Text>
          <Text bold>{LABEL[st.phase]}</Text>
          {st.detail !== '' ? <Text dimColor> · {st.detail}</Text> : null}
          {isRunning ? <Text dimColor> · {s.hotkey} mutes</Text> : null}
        </Box>
        {st.heard !== '' && isRunning ? (
          <Text dimColor maxLines={1}>
            heard: “{st.heard}”
          </Text>
        ) : null}
        {isRunning ? (
          <Box>
            <Button key="mute" label={isMuted ? 'Unmute' : 'Mute'} onPress={() => send($, { cmd: 'listen', on: isMuted })} />
            <Button
              key="duck"
              label={s.duck ? `Ducking ${Math.round(s.duckLevel * 100)}%: on` : 'Ducking: off'}
              onPress={() => saveSettings($, { duck: !s.duck })}
            />
            <Button
              key="aec"
              label={s.aec ? 'Echo filter: on' : 'Echo filter: off'}
              onPress={() => saveSettings($, { aec: !s.aec })}
            />
            <Button key="stop" label="Stop voice" onPress={() => stop($)} />
          </Box>
        ) : (
          <Box>
            <Button key="close" label="Dismiss" onPress={() => update($, status, () => OFF)} />
          </Box>
        )}
      </Box>
    )
  })
}
