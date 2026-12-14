import { atom, read, update } from 'claude-code'
import type { Child, EngineInterface, Register, RenderSurface } from 'claude-code'

import type { Devices, MeetingWindow, Names, Participant, Phase, Prefs, RecoveryFile, RecoveryInfo, Segment, Sighting, Span, SpeakerLog, Speaker, Status, Summary } from '../types'
import {
  addSegment,
  addSpan,
  calendarCalls,
  recordSvg,
  waveSvg,
  parseRecovery,
  shortWhen,
  discordLabels,
  mergeParticipants,
  speakerLogLine,
  talkingNow,
  loopVerdict,
  meetingTitle,
  OTHER_AUDIO,
  spanSightings,
  spanWho,
  calendarMeetings,
  cloudPrompt,
  fileName,
  firstLine,
  fmtTime,
  labeler,
  shortDevice,
  matchSpeakers,
  nameCandidates,
  parseArgs,
  seedPrompt,
  speakerLabel,
  suggestName,
  toBlocks,
  toMarkdown,
  toPlain,
  wordCount,
} from './transcript'

type Engine = EngineInterface

const ENGINE_PLUGINS = { plugin: 'engine', key: 'plugins' } as const
const PANE = 'transcriber'
const TITLE = 'The Transcriber'

const OFF: Status = {
  phase: 'off',
  detail: '',
  t: 0,
  offset: 0,
  levels: {},
  whisper: '',
  pending: 0,
  startedAt: 0,
  hasSpeakers: false,
  audioPaths: [],
  watching: '',
  installing: false,
  discordLive: false,
  discordOffset: 0,
}
const NO_DEVICES: Devices = { mics: [], outputs: [], docs: '', ollama: [] }
const DEFAULT_PREFS: Prefs = {
  mic: 'default',
  loop: 'default',
  chip: true,
  language: 'en',
  summaryModel: 'auto',
  saveDir: '',
  keepAudio: false,
  rememberVoices: false,
  keepCapture: false,
  autoSummary: true,
  screenNames: true,
  calendarNames: false,
  keepSpeakerLog: false,
}
const NO_NAMES: Names = { windows: [], candidates: [], from: '', error: '', isBusy: false }
const NO_SUMMARY: Summary = { phase: 'idle', model: '', text: '', error: '' }

const status = atom({ plugin: 'forge-transcriber', key: 'status' } as const, OFF, { shape: 'status-6' })
const segments = atom({ plugin: 'forge-transcriber', key: 'segments' } as const, [] as Segment[], { shape: 'segments-1' })
const devices = atom({ plugin: 'forge-transcriber', key: 'devices' } as const, NO_DEVICES, { shape: 'devices-1' })
const prefs = atom({ plugin: 'forge-transcriber', key: 'prefs' } as const, DEFAULT_PREFS, { shape: 'prefs-4' })
const summary = atom({ plugin: 'forge-transcriber', key: 'summary' } as const, NO_SUMMARY, { shape: 'summary-1' })
const confirmSend = atom({ plugin: 'forge-transcriber', key: 'confirmSend' } as const, false)
const showSettings = atom({ plugin: 'forge-transcriber', key: 'showSettings' } as const, false)
const savedPath = atom({ plugin: 'forge-transcriber', key: 'savedPath' } as const, '')
const speakers = atom({ plugin: 'forge-transcriber', key: 'speakers' } as const, [] as Speaker[], { shape: 'speakers-1' })
const names = atom({ plugin: 'forge-transcriber', key: 'names' } as const, NO_NAMES, { shape: 'names-1' })
const spans = atom({ plugin: 'forge-transcriber', key: 'spans' } as const, [] as Span[], { shape: 'spans-1' })
const NO_LOG: SpeakerLog = { path: '', events: [] }
const NO_RECOVERY: RecoveryInfo = { lines: 0, startedAt: 0, savedAt: 0 }
const recovery = atom({ plugin: 'forge-transcriber', key: 'recovery' } as const, NO_RECOVERY, { shape: 'recovery-1' })
const speakerLog = atom({ plugin: 'forge-transcriber', key: 'speakerLog' } as const, NO_LOG, { shape: 'speakerLog-1' })
const sightings = atom({ plugin: 'forge-transcriber', key: 'sightings' } as const, [] as Sighting[], { shape: 'sightings-1' })

const STORE_KEY = 'prefs'

const LABEL: Record<Phase, string> = {
  off: 'Not running',
  loading: 'Loading Whisper',
  ready: 'Ready',
  recording: 'Recording',
  paused: 'Paused',
  finishing: 'Finishing the last words',
  error: 'Problem',
}

// The helper process belongs to this copy of the module: a reload ends it.
const H = { child: null as Child | null, home: null as string | null, nextId: 1, logPending: false, relabelPending: false, ticks: 0, wave: [] as number[] }

// ------------------------------------------------------------ helper process

async function userHome($: Engine) {
  if (H.home !== null) return H.home
  const { stdout } = await $.process.run(['cmd', '/d', '/c', 'echo %USERPROFILE%'])
  H.home = stdout.trim()
  return H.home
}

async function paths($: Engine) {
  // forge-voice's environment and Whisper model, shared rather than installed twice
  const root = `${await userHome($)}\\.claudeforge\\voice`
  const env = await $.process.hookEnv()
  return {
    python: `${root}\\venv\\Scripts\\python.exe`,
    models: `${root}\\models`,
    helper: `${env.CLAUDE_PLUGIN_ROOT ?? ''}\\helper\\transcriber_helper.py`,
    names: `${env.CLAUDE_PLUGIN_ROOT ?? ''}\\helper\\names.ps1`,
    setupSpeakers: `${env.CLAUDE_PLUGIN_ROOT ?? ''}\\helper\\setup-speakers.ps1`,
  }
}

function send($: Engine, msg: Record<string, unknown>) {
  const token = H.child
  if (token === null) return
  void $.process.send({ token, text: JSON.stringify(msg) + '\n' }).catch(() => undefined)
}

const setStatus = ($: Engine, patch: Partial<Status>) => update($, status, s => ({ ...(s ?? OFF), ...patch }))

async function handle($: Engine, ev: Record<string, unknown>) {
  const text = typeof ev.text === 'string' ? ev.text : ''
  const num = (v: unknown) => (typeof v === 'number' ? v : 0)
  switch (ev.ev) {
    case 'devices':
      await update($, devices, d => ({
        ...(d ?? NO_DEVICES),
        mics: Array.isArray(ev.mics) ? (ev.mics as Devices['mics']) : [],
        outputs: Array.isArray(ev.outputs) ? (ev.outputs as Devices['outputs']) : [],
      }))
      return
    case 'loading':
      await setStatus($, { phase: 'loading', detail: '' })
      return
    case 'ready': {
      await update($, devices, d => ({
        ...(d ?? NO_DEVICES),
        docs: typeof ev.docs === 'string' ? ev.docs : '',
        ollama: Array.isArray(ev.ollama) ? (ev.ollama as string[]) : [],
        onedrive: Array.isArray(ev.onedrive) ? (ev.onedrive as unknown[]).filter((x): x is string => typeof x === 'string' && x !== '') : [],
      }))
      const st = await read($, status)
      await setStatus($, {
        whisper: String(ev.whisper ?? ''),
        hasSpeakers: ev.speakers === true,
        detail: '',
        phase: st.phase === 'loading' || st.phase === 'off' ? 'ready' : st.phase,
      })
      return
    }
    case 'state': {
      const s = String(ev.state)
      const st = await read($, status)
      const phase: Phase = s === 'recording' || s === 'paused' || s === 'finishing' ? s : 'ready'
      await setStatus($, { phase, detail: '', t: st.offset + num(ev.t), ...(phase === 'ready' || phase === 'finishing' ? { watching: '' } : {}) })
      if (s === 'stopped' && st.phase === 'finishing') await onFinished($)
      return
    }
    case 'tick': {
      const st = await read($, status)
      const lv = (ev.levels ?? {}) as Status['levels']
      await setStatus($, { t: st.offset + num(ev.t), levels: lv })
      H.wave.push(Math.max(lv.mic ?? 0, lv.loop ?? 0))
      if (H.wave.length > 120) H.wave.splice(0, H.wave.length - 120)
      // every 10 s while recording: a copy that outlives this chat
      if (++H.ticks % 10 === 0) await saveRecovery($)
      return
    }
    case 'segment': {
      const st = await read($, status)
      const seg: Segment = {
        id: H.nextId++,
        src: ev.src === 'loop' ? 'loop' : 'mic',
        t0: st.offset + num(ev.t0),
        t1: st.offset + num(ev.t1),
        text,
        ...(typeof ev.spk === 'string' && ev.spk !== '' ? { spk: ev.spk } : {}),
      }
      let who: string | undefined
      if (st.discordLive) {
        const v = loopVerdict(seg, await read($, spans), st.t + 1)
        if (v.drop) {
          await setStatus($, { pending: num(ev.pending) })
          return
        }
        who = v.who
      }
      await update($, segments, list => addSegment(list ?? [], who !== undefined ? { ...seg, who } : seg))
      await setStatus($, { pending: num(ev.pending) })
      if (st.discordLive) relabelSoon($)
      else if (seg.spk !== undefined) await autoName($)
      return
    }
    case 'discord_offset': {
      // Discord's flags measured against the audio: move what's known onto the audio's timeline
      const delta = num(ev.delta)
      await setStatus($, { discordOffset: num(ev.offset) })
      if (delta !== 0) await update($, spans, l => l.map(s => ({ ...s, t0: s.t0 + delta, ...(s.t1 !== undefined ? { t1: s.t1 + delta } : {}) })))
      relabelSoon($)
      return
    }
    case 'discord_link':
      await setStatus($, { discordLive: ev.on === true })
      if (ev.on === true) {
        const st = await read($, status)
        // the plugin says who speaks: no need to watch the window for green rings
        if (st.watching === 'Discord window') send($, { cmd: 'unwatch' })
      }
      return
    case 'discord_members': {
      const me = typeof ev.me === 'string' ? ev.me : ''
      const str = (v: unknown) => (typeof v === 'string' ? v : '')
      const seen = (Array.isArray(ev.members) ? (ev.members as Record<string, unknown>[]) : []).map(m => ({
        userId: str(m.userId),
        name: str(m.name),
        username: str(m.username),
        ...(str(m.name) === me && me !== '' ? { isSelf: true } : {}),
      }))
      const found = seen.map(p => p.name).filter(n => n !== '' && n !== me)
      const call = { channel: str(ev.channel), server: str(ev.server), channelId: str(ev.channelId), serverId: str(ev.serverId) }
      await noteParticipants($, seen)
      await update($, names, n => ({ ...n, candidates: [...new Set([...n.candidates, ...found])], from: 'Discord', call }))
      return
    }
    case 'discord': {
      const st = await read($, status)
      const t = st.offset + num(ev.t)
      const kind = ev.kind === 'stop' ? 'stop' : 'start'
      const name = String(ev.name ?? '')
      const isSelf = ev.isSelf === true
      const userId = String(ev.userId ?? '')
      await noteParticipants($, [{ userId, name, username: String(ev.username ?? ''), ...(isSelf ? { isSelf: true } : {}) }])
      const next = await update($, spans, list => addSpan(list, { kind, t, userId, name, isSelf }))
      await logSpeaker($, { at: Date.now(), t, kind, name, isSelf, userId })
      if (kind === 'stop' && next.length > 0) relabelSoon($)
      return
    }
    case 'active': {
      const st = await read($, status)
      const lit = Array.isArray(ev.names) ? (ev.names as unknown[]).filter((n): n is string => typeof n === 'string') : []
      if (lit.length === 0) return
      await update($, sightings, list => [...list, { t: st.offset + num(ev.t), names: lit }].slice(-3000))
      await update($, names, n => ({ ...n, candidates: [...new Set([...n.candidates, ...lit])] }))
      await autoName($)
      return
    }
    case 'watching': {
      if (ev.on !== true) await setStatus($, { watching: '' })
      return
    }
    case 'speaker': {
      const id = String(ev.id ?? '')
      const known = typeof ev.known === 'string' ? ev.known : ''
      await update($, speakers, (list): Speaker[] =>
        list.some(sp => sp.id === id) ? list : [...list, { id, src: ev.src === 'loop' ? 'loop' : 'mic', name: known, isKnown: known !== '' }],
      )
      if (known !== '') $.ui.toast(`Recognized ${known}'s voice (remembered on this PC).`)
      return
    }
    case 'audio_saved': {
      const saved = Array.isArray(ev.paths) ? (ev.paths as string[]) : []
      await setStatus($, { audioPaths: saved })
      if (saved.length > 0) $.ui.toast(`Audio kept at ${saved.join(' and ')}`)
      return
    }
    case 'remembered':
      $.ui.toast(ev.name === '' ? 'Forgot every remembered voice.' : `Will recognize ${String(ev.name)} in later meetings (kept on this PC).`)
      return
    case 'summary_chunk':
      await update($, summary, (s): Summary => ({
        ...(s ?? NO_SUMMARY),
        phase: 'running',
        model: typeof ev.model === 'string' ? ev.model : (s ?? NO_SUMMARY).model,
        text: (s ?? NO_SUMMARY).text + text,
        error: typeof ev.progress === 'string' ? ev.progress : '',
      }))
      return
    case 'summary_done':
      await update($, summary, (s): Summary => ({
        phase: ev.ok === true ? 'done' : 'error',
        model: typeof ev.model === 'string' ? ev.model : (s ?? NO_SUMMARY).model,
        text: ev.ok === true ? text : (s ?? NO_SUMMARY).text,
        error: typeof ev.error === 'string' ? ev.error : '',
      }))
      return
    case 'error':
      // never transcript words: helper errors name devices and causes only
      await setStatus($, { detail: text })
      $.ui.log(`forge-transcriber: ${text}`, { to: 'debug' })
      return
    case 'log':
      $.ui.log(`forge-transcriber: ${text}`, { to: 'debug' })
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
        // a library printing to stdout; not ours
      }
      if (ev !== null) await handle($, ev).catch(() => undefined)
    }
  }
  if (H.child === token) {
    H.child = null
    const last = err.trim().split('\n').pop() ?? ''
    await setStatus($, last !== '' ? { phase: 'error', detail: last } : { phase: 'off', detail: '' })
  }
}

async function ensureHelper($: Engine): Promise<string | null> {
  if (H.child !== null) return null
  const p = await paths($)
  const isInstalled = await $.fs.stat(p.python).then(
    () => true,
    () => false,
  )
  if (!isInstalled) {
    await setStatus($, { phase: 'error', detail: 'The local speech engine is missing: run /talk setup (forge-voice) once.' })
    return 'The Transcriber uses forge-voice\'s local Whisper, which is not installed yet. Run /talk setup once (about 3 GB), then /transcribe again.'
  }
  const pr = await read($, prefs)
  await setStatus($, { phase: 'loading', detail: '' })
  const { token } = await $.process.open({
    argv: [p.python, '-u', p.helper, '--models', p.models, '--language', pr.language],
    env: { PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1', HF_HUB_OFFLINE: '1' },
  })
  H.child = token
  void pump($, token)
  return null
}

async function quitHelper($: Engine) {
  const token = H.child
  H.child = null
  if (token === null) return
  await $.process.send({ token, text: JSON.stringify({ cmd: 'quit' }) + '\n' }).catch(() => undefined)
  await $.clock.sleep(800)
  await $.process.close({ token }).catch(() => undefined)
}

// ------------------------------------------------------------ actions

async function startRecording($: Engine): Promise<string> {
  const waiting = await read($, recovery)
  if (waiting.lines > 0 && (await read($, segments)).length === 0) {
    return 'The last meeting is waiting to be recovered. Press Recover (or Discard) in the pane first, so it is not overwritten.'
  }
  const problem = await ensureHelper($)
  if (problem !== null) return problem
  const pr = await read($, prefs)
  if (pr.mic === '' && pr.loop === '') return 'Pick a microphone, system audio, or both first.'
  const st = await read($, status)
  if (st.phase === 'recording') return 'Already recording.'
  if (st.phase === 'paused') {
    send($, { cmd: 'resume' })
    return 'Recording again.'
  }
  const list = await read($, segments)
  const last = list.reduce((m, s) => Math.max(m, s.t1), 0)
  await setStatus($, {
    offset: list.length > 0 ? Math.ceil(last) + 1 : 0,
    startedAt: list.length > 0 && st.startedAt > 0 ? st.startedAt : Date.now(),
  })
  const keep = pr.keepAudio ? `${await workDir($)}\\${fileName((await read($, status)).startedAt).replace(/\.md$/, '')}` : ''
  send($, { cmd: 'start', mic: pr.mic, loop: pr.loop, keep_audio: keep, voices: pr.rememberVoices })
  const live = await read($, status)
  if (pr.screenNames && !live.discordLive) void findCall($).catch(err => setStatus($, { detail: `Screen names: ${String(err)}` }))
  if (pr.calendarNames) void namesFromCalendar($).catch(() => undefined)
  return keep !== ''
    ? `Recording. The audio is also being kept, as WAV files at ${keep}-you.wav / -them.wav.`
    : 'Recording. Audio stays on this PC and is not kept; only the text is, in this session.'
}

function pauseRecording($: Engine) {
  send($, { cmd: 'pause' })
}

function resumeRecording($: Engine) {
  send($, { cmd: 'resume' })
}

function stopRecording($: Engine) {
  send($, { cmd: 'stop' })
}

async function onFinished($: Engine) {
  await saveRecovery($)
  const pr = await read($, prefs)
  const dev = await read($, devices)
  const list = await read($, segments)
  if (pr.autoSummary && dev.ollama.length > 0 && list.length >= 3) await localSummary($)
}

async function clearAll($: Engine) {
  stopRecording($)
  await dropSpeakerLog($)
  await dropRecovery($)
  send($, { cmd: 'reset_speakers' })
  await update($, speakers, () => [])
  await update($, names, () => NO_NAMES)
  await update($, sightings, () => [])
  await update($, spans, () => [])
  await setStatus($, { audioPaths: [] })
  await update($, segments, () => [])
  await update($, summary, () => NO_SUMMARY)
  await update($, savedPath, () => '')
  await setStatus($, { t: 0, offset: 0, startedAt: 0, pending: 0, levels: {} })
}

// ------------------------------------------------------------ recovery: a meeting outlives its chat

async function recoveryPath($: Engine) {
  return `${await userHome($)}\\.claudeforge\\transcriber\\recovery.json`
}

async function saveRecovery($: Engine) {
  const list = await read($, segments)
  if (list.length === 0) return
  const st = await read($, status)
  const nm = await read($, names)
  const sm = await read($, summary)
  const file: RecoveryFile = {
    v: 1,
    savedAt: Date.now(),
    startedAt: st.startedAt,
    t: st.t,
    segments: list,
    speakers: await read($, speakers),
    names: { candidates: nm.candidates, ...(nm.participants ? { participants: nm.participants } : {}), ...(nm.call ? { call: nm.call } : {}), ...(nm.meeting ? { meeting: nm.meeting } : {}) },
    spans: await read($, spans),
    speakerLog: await read($, speakerLog),
    summary: sm.phase === 'done' ? sm.text : '',
  }
  await $.fs.write(await recoveryPath($), JSON.stringify(file)).catch(() => undefined)
}

/** At start: a meeting left behind by a chat that ended, if this one has none of its own. */
async function findRecovery($: Engine) {
  if ((await read($, segments)).length > 0) return
  const text = await $.fs.read(await recoveryPath($)).catch(() => '')
  const r = text === '' ? null : parseRecovery(text)
  await update($, recovery, () => (r !== null && r.segments.length > 0 ? { lines: r.segments.length, startedAt: r.startedAt, savedAt: r.savedAt } : NO_RECOVERY))
}

async function recover($: Engine): Promise<string> {
  const r = parseRecovery(await $.fs.read(await recoveryPath($)).catch(() => ''))
  if (r === null || r.segments.length === 0) {
    await update($, recovery, () => NO_RECOVERY)
    return 'Nothing to recover.'
  }
  await update($, segments, () => r.segments)
  await update($, speakers, () => r.speakers)
  await update($, names, n => ({ ...n, ...r.names }))
  await update($, spans, () => r.spans)
  await update($, speakerLog, () => r.speakerLog)
  if (r.summary !== '') await update($, summary, () => ({ ...NO_SUMMARY, phase: 'done', text: r.summary }))
  // Record more carries on after it, on the same clock
  await setStatus($, { startedAt: r.startedAt, t: r.t, offset: r.t })
  H.nextId = r.segments.reduce((m, s) => Math.max(m, s.id), 0) + 1
  await update($, recovery, () => NO_RECOVERY)
  return `Recovered ${r.segments.length} lines of the meeting from ${shortWhen(r.startedAt || r.savedAt)}. Save .md keeps it; Clear deletes it.`
}

async function dropRecovery($: Engine) {
  await $.fs.remove(await recoveryPath($)).catch(() => undefined)
  await update($, recovery, () => NO_RECOVERY)
}

/** Discard: the recovered meeting and its speaker log go, as Clear does. */
async function discardRecovery($: Engine) {
  const r = parseRecovery(await $.fs.read(await recoveryPath($)).catch(() => ''))
  const pr = await read($, prefs)
  if (r !== null && r.speakerLog.path !== '' && !pr.keepSpeakerLog) await $.fs.remove(r.speakerLog.path).catch(() => undefined)
  await dropRecovery($)
}

// ------------------------------------------------------------ Discord labels

/** Relabels every computer-audio phrase from the Discord spans, at most twice a second. */
function relabelSoon($: Engine) {
  if (H.relabelPending) return
  H.relabelPending = true
  $.clock.after(500, () => void relabel($))
}

async function relabel($: Engine) {
  H.relabelPending = false
  const st = await read($, status)
  const found = discordLabels(await read($, segments), await read($, spans), st.t + 1)
  if (found.size === 0) return
  await update($, segments, list =>
    list.map(sg => {
      if (!found.has(sg.id)) return sg
      const who = found.get(sg.id) ?? (sg.who === OTHER_AUDIO ? OTHER_AUDIO : undefined)
      if (who === sg.who) return sg
      if (who === undefined) {
        const { who: _, ...rest } = sg
        return rest
      }
      return { ...sg, who }
    }),
  )
}

// ------------------------------------------------------------ Discord participants

/** Keeps everyone by user ID. A display name that changed is changed everywhere it was used. */
async function noteParticipants($: Engine, seen: Participant[]) {
  const before = await read($, names)
  const { list, renamed } = mergeParticipants(before.participants ?? [], seen)
  await update($, names, n => ({ ...n, participants: list }))
  for (const r of renamed) {
    await update($, spans, l => l.map(s => (s.name === r.from ? { ...s, name: r.to } : s)))
    await update($, segments, l => l.map(s => (s.who === r.from ? { ...s, who: r.to } : s)))
    await update($, speakers, l => l.map(s => (s.name === r.from && s.isAuto === true ? { ...s, name: r.to } : s)))
    await update($, names, n => ({ ...n, candidates: [...new Set([...n.candidates.filter(c => c !== r.from), r.to])] }))
  }
}

// ------------------------------------------------------------ the Discord speaker log

/** Keeps the event and writes this recording's …-speakers.log beside where the transcript saves, at most every 2 s. */
async function logSpeaker($: Engine, ev: SpeakerLog['events'][number]) {
  if ((await read($, speakerLog)).path === '') {
    const st = await read($, status)
    const path = `${await workDir($)}\\${fileName(st.startedAt > 0 ? st.startedAt : Date.now()).replace(/\.md$/, '')}-speakers.log`
    await update($, speakerLog, l => ({ ...l, path }))
  }
  await update($, speakerLog, l => ({ ...l, events: [...l.events, ev].slice(-20000) }))
  if (H.logPending) return
  H.logPending = true
  $.clock.after(2000, () => void writeSpeakerLog($))
}

async function writeSpeakerLog($: Engine) {
  H.logPending = false
  const log = await read($, speakerLog)
  if (log.path === '' || log.events.length === 0) return
  const head = '# Discord speaker events (ForgeSpeakers) · clock time, time into the recording, start/stop, who\n'
  await $.fs.write(log.path, head + log.events.map(speakerLogLine).join('\n') + '\n').catch(() => undefined)
}

/** Clear and leaving: the log goes unless you chose to keep it. */
async function dropSpeakerLog($: Engine) {
  const log = await read($, speakerLog)
  const pr = await read($, prefs)
  if (log.path !== '' && !pr.keepSpeakerLog) await $.fs.remove(log.path).catch(() => undefined)
  await update($, speakerLog, () => NO_LOG)
}

async function labelNow($: Engine) {
  return labeler(await read($, speakers))
}

/**
 * Where working files live while a meeting runs: kept audio, the speaker log,
 * kept captures. A private folder outside Documents, which OneDrive often
 * syncs; only Save writes to the save folder.
 */
async function workDir($: Engine) {
  return `${await userHome($)}\\.claudeforge\\transcriber\\work`
}

/** The OneDrive root a folder sits under, if any. */
async function syncedRoot($: Engine, dir: string) {
  const roots = (await read($, devices)).onedrive ?? []
  const d = dir.toLowerCase().replace(/\\+$/, '')
  return roots.find(r => d === r.toLowerCase() || d.startsWith(`${r.toLowerCase()}\\`))
}

async function saveDir($: Engine) {
  const pr = await read($, prefs)
  const dev = await read($, devices)
  return pr.saveDir !== '' ? pr.saveDir : `${dev.docs !== '' ? dev.docs : `${await userHome($)}\\Documents`}\\Transcripts`
}

async function copyText($: Engine, text: string, surface: RenderSurface | undefined, what: string) {
  const r = await $.ui.copy(surface === undefined ? { text } : { text, surface })
  $.ui.toast(r.isCopied ? `Copied ${what}.` : `Could not copy (${r.reason}).`)
}

async function copySelection($: Engine, surface: RenderSurface) {
  const sel = await $.ui.selection()
  if (sel === undefined || sel.text.trim() === '') {
    $.ui.toast('Select part of the transcript first, then press Copy selection.')
    return
  }
  await copyText($, sel.text, surface, 'the selection')
}

async function saveMarkdown($: Engine): Promise<string | null> {
  const list = await read($, segments)
  if (list.length === 0) {
    $.ui.toast('Nothing to save yet.')
    return null
  }
  const st = await read($, status)
  const sm = await read($, summary)
  const nm = await read($, names)
  const startedAt = st.startedAt > 0 ? st.startedAt : Date.now()
  const path = `${await saveDir($)}\\${fileName(startedAt)}`
  await $.fs.write(
    path,
    toMarkdown(list, {
      startedAt,
      summary: sm.phase === 'done' ? sm.text : undefined,
      label: await labelNow($),
      audio: st.audioPaths,
      ...(nm.call !== undefined ? { call: nm.call } : {}),
      participants: nm.participants ?? [],
    }),
  )
  await update($, savedPath, () => path)
  $.ui.toast(`Saved to ${path}`)
  return path
}

async function newChatSeed($: Engine, surface: RenderSurface) {
  const list = await read($, segments)
  if (list.length === 0) {
    $.ui.toast('Nothing transcribed yet.')
    return
  }
  const path = (await saveMarkdown($)) ?? ''
  const r = await $.ui.copy({ text: seedPrompt(list, path, 30000, await labelNow($)), surface })
  $.ui.toast(
    r.isCopied
      ? 'A starter prompt for this meeting is on your clipboard. Click + New in the sidebar and paste it. Nothing is sent until you press Enter.'
      : `Saved, but could not copy (${r.reason}).`,
  )
}

async function fillHere($: Engine) {
  const list = await read($, segments)
  if (list.length === 0) return
  const path = (await read($, savedPath)) || ((await saveMarkdown($)) ?? '')
  const r = await $.prompt.fill({ text: seedPrompt(list, path, 30000, await labelNow($)) })
  $.ui.toast(r.isFilled ? 'Put in the prompt box. Nothing is sent until you press Enter.' : 'There is no prompt box to fill here.')
}

async function localSummary($: Engine): Promise<string> {
  const list = await read($, segments)
  if (list.length === 0) return 'Nothing to summarize yet.'
  const problem = await ensureHelper($)
  if (problem !== null) return problem
  const pr = await read($, prefs)
  await update($, summary, () => ({ ...NO_SUMMARY, phase: 'running' }))
  send($, { cmd: 'summarize', text: toPlain(list, await labelNow($)), model: pr.summaryModel })
  return 'Summarizing on this PC with Ollama.'
}

/**
 * A new chat about the meeting. A mod can't open a chat or name one, so this
 * copies a ready prompt headed with the meeting's name; you start a new session
 * and paste it. Nothing is sent until you do.
 */
async function sendToClaude($: Engine, surface: RenderSurface | undefined) {
  const list = await read($, segments)
  if (list.length === 0) return
  const st = await read($, status)
  const title = meetingTitle(await read($, names), st.startedAt > 0 ? st.startedAt : Date.now())
  const text = `# ${title}\n\n${cloudPrompt(list, await labelNow($))}`
  const r = await $.ui.copy(surface === undefined ? { text } : { text, surface })
  $.ui.toast(
    r.isCopied
      ? `Copied “${title}” with the transcript (${wordCount(list)} words). Start a new session and paste it; the first line names the chat. Nothing is sent until you do.`
      : `Could not copy (${r.reason}).`,
  )
}

// ------------------------------------------------------------ naming speakers

async function runNames($: Engine, args: string[]): Promise<unknown> {
  const p = await paths($)
  // Windows PowerShell 5.1: it has the WinRT OCR the script uses
  const r = await $.process.run(['powershell', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', p.names, ...args])
  if (r.exitCode !== 0) {
    const why = (r.stderr.split('\n').find(l => l.trim() !== '' && !l.startsWith('At ')) ?? 'failed').trim()
    throw new Error(why)
  }
  return JSON.parse(r.stdout.trim() || 'null')
}

async function findWindows($: Engine) {
  await update($, names, n => ({ ...n, isBusy: true, error: '' }))
  try {
    const raw = (await runNames($, ['-List'])) as { hwnd: number; title: string; process: string }[] | null
    const windows: MeetingWindow[] = (raw ?? []).map(w => ({ hwnd: w.hwnd, title: w.title, process: w.process }))
    await update($, names, n => ({
      ...n,
      windows,
      isBusy: false,
      error: windows.length === 0 ? 'No Teams, Zoom or Meet window is open. Open the participants list, or use a screenshot or type the names.' : '',
    }))
  } catch (err) {
    await update($, names, n => ({ ...n, isBusy: false, error: `Could not list windows: ${String(err)}` }))
  }
}

async function readNames($: Engine, from: { hwnd: number; title: string } | { image: string }) {
  await update($, names, n => ({ ...n, isBusy: true, error: '' }))
  try {
    const pr = await read($, prefs)
    let args: string[]
    if ('hwnd' in from) {
      args = ['-Hwnd', String(from.hwnd)]
      if (pr.keepCapture) {
        const st = await read($, status)
        args.push('-Keep', `${await workDir($)}\\${fileName(st.startedAt > 0 ? st.startedAt : Date.now()).replace(/\.md$/, '')}-window.png`)
      }
    } else {
      args = ['-Image', from.image]
    }
    const r = (await runNames($, args)) as { lines?: string[]; kept?: string } | null
    const found = nameCandidates(r?.lines ?? [])
    await update($, names, n => ({
      ...n,
      candidates: [...new Set([...n.candidates, ...found])],
      from: 'hwnd' in from ? from.title : from.image,
      isBusy: false,
      error: found.length === 0 ? 'No names found there. Open the participants panel and try again, or type the names.' : '',
    }))
    const kept = r?.kept ?? ''
    $.ui.toast(
      `Read ${found.length} name${found.length === 1 ? '' : 's'}${'hwnd' in from ? (kept !== '' ? `; the capture is kept at ${kept}` : '; the capture was deleted') : ''}.`,
    )
  } catch (err) {
    await update($, names, n => ({
      ...n,
      isBusy: false,
      error: `Could not read the window (${String(err)}). Take a screenshot (Win+Shift+S, save it) and paste its path below, or type the names.`,
    }))
  }
}

async function addNames($: Engine, text: string) {
  const typed = text
    .split(/[,;\n]/)
    .map(t => t.trim())
    .filter(t => t !== '')
  await update($, names, n => ({ ...n, candidates: [...new Set([...n.candidates, ...typed])] }))
}

async function nameSpeaker($: Engine, id: string, name: string) {
  await update($, speakers, list => list.map(sp => (sp.id === id ? { ...sp, name, isAuto: false } : sp)))
  const pr = await read($, prefs)
  if (pr.rememberVoices && name !== '' && name !== 'You') send($, { cmd: 'remember', speaker: id, name })
}

async function setRememberVoices($: Engine, on: boolean) {
  await savePrefs($, { rememberVoices: on })
  if (on) {
    // the voices already named in this meeting join the book now
    for (const sp of await read($, speakers)) {
      if (sp.name !== '' && sp.name !== 'You') send($, { cmd: 'remember', speaker: sp.id, name: sp.name })
    }
  }
  $.ui.toast(
    on
      ? 'Voices you name are remembered on this PC (a voice fingerprint and the name; no audio). Takes full effect from the next recording.'
      : 'Voices are no longer remembered. Already remembered ones stay until you press Forget voices.',
  )
}

async function setupSpeakers($: Engine): Promise<string> {
  const p = await paths($)
  await setStatus($, { installing: true, detail: '' })
  const r = await $.process
    .run(['powershell', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', p.setupSpeakers])
    .finally(() => setStatus($, { installing: false }))
  if (!r.stdout.includes('SETUP DONE')) {
    await setStatus($, { detail: 'Speaker model setup failed.' })
    return `Speaker model setup failed: ${r.stderr.trim().split('\n')[0] ?? ''}`
  }
  await quitHelper($)
  await setStatus($, { phase: 'off', detail: '' })
  return 'Speaker separation installed. Press Start (or /transcribe) to use it.'
}

async function autoName($: Engine) {
  const spks = await read($, speakers)
  if (spks.length === 0) return
  const st = await read($, status)
  // while Discord is connected it names phrases itself; the voice model only breaks its ties
  const seen = st.discordLive ? await read($, sightings) : [...(await read($, sightings)), ...spanSightings(await read($, spans), st.t)]
  const found = matchSpeakers(await read($, segments), seen, spks)
  if (found.size === 0) return
  let named = ''
  await update($, speakers, list =>
    list.map(sp => {
      const n = found.get(sp.id)
      if (n === undefined || n === sp.name) return sp
      named = n
      return { ...sp, name: n, isAuto: true }
    }),
  )
  if (named !== '') $.ui.toast(`Named a voice ${named} from who lit up in the call window. Change it under Who is who if it's wrong.`)
}

/** One screenshot of every monitor at Start: the call windows on it, their names, and Discord to watch. */
async function findCall($: Engine) {
  const pr = await read($, prefs)
  const st = await read($, status)
  const args = ['-Screen']
  if (pr.keepCapture) args.push('-Keep', `${await workDir($)}\\${fileName(st.startedAt > 0 ? st.startedAt : Date.now()).replace(/\.md$/, '')}-screens.png`)
  await setStatus($, { watching: 'taking one screenshot to find the call' })
  const r = (await runNames($, args)) as {
    windows?: { hwnd: number; title: string; process: string; lines?: string[] }[]
    monitors?: number
    kept?: string
  } | null
  const wins = r?.windows ?? []
  const found = nameCandidates(wins.flatMap(w => w.lines ?? []))
  await update($, names, n => ({
    ...n,
    windows: wins.map(w => ({ hwnd: w.hwnd, title: w.title, process: w.process })),
    candidates: [...new Set([...n.candidates, ...found])],
    from: wins.map(w => w.process).join(', '),
  }))
  const discord = wins.find(w => /discord/i.test(w.process))
  const now = await read($, status)
  if (discord !== undefined && (now.phase === 'recording' || now.phase === 'paused')) {
    send($, { cmd: 'watch', hwnd: discord.hwnd })
    await setStatus($, { watching: 'Discord window' })
  } else {
    await setStatus($, { watching: '' })
  }
  const kept = r?.kept ?? ''
  $.ui.toast(
    `Took one screenshot of ${r?.monitors ?? 'your'} monitor${r?.monitors === 1 ? '' : 's'} (${kept !== '' ? `kept at ${kept}` : 'deleted'}): ` +
      (wins.length === 0
        ? 'no call window found.'
        : `found ${wins.map(w => w.process).join(', ')}, ${found.length} name${found.length === 1 ? '' : 's'}.${discord !== undefined ? ' Watching Discord for who is speaking.' : ''}`),
  )
}

/** The attendees of the meeting on now, from the connected calendars (Google, Outlook). Kept in this session only. */
async function namesFromCalendar($: Engine): Promise<string> {
  const { value: servers } = await $.state.get({ plugin: 'engine', key: 'servers' } as const)
  const up = (servers ?? []).filter(sv => sv.state === 'connected')
  const pad = (n: number) => String(n).padStart(2, '0')
  const local = (d: Date) =>
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:00`
  const now = Date.now()
  const from = local(new Date(now - 3 * 3600000))
  const to = local(new Date(now + 2 * 3600000))
  const texts: string[] = []
  const tried: string[] = []
  // only servers that offer a calendar tool by name: no probing of every connector
  const tools = (await $.tool.list().catch(() => [])).filter(t => t.mcp).map(t => t.name)
  const plan = calendarCalls(up.map(sv => sv.name), tools)
  for (const sv of up) {
    const want = plan.get(sv.name) ?? []
    const calls: [string, Record<string, unknown>][] = []
    if (want.includes('list_events')) calls.push(['list_events', { startTime: from, endTime: to, pageSize: 10 }])
    if (want.includes('outlook_calendar_search')) calls.push(['outlook_calendar_search', { query: '*', afterDateTime: from, beforeDateTime: to, limit: 10 }])
    for (const [tool, args] of calls) {
      try {
        const r = await $.mcp.call(sv.name, tool, args)
        if (r.isError) continue
        tried.push(sv.name)
        for (const c of r.content) if (c.type === 'text') texts.push(c.text ?? '')
      } catch {
        // not a calendar server, or not reachable
      }
    }
  }
  const meetings = calendarMeetings(texts, now)
  const found = [...new Set(meetings.flatMap(m => m.names))]
  await update($, names, n => ({
    ...n,
    candidates: [...new Set([...n.candidates, ...found])],
    ...(meetings[0] !== undefined ? { meeting: meetings[0].subject } : {}),
  }))
  const msg =
    tried.length === 0
      ? 'No calendar connector answered (connect Google Calendar or Microsoft 365 in Claude).'
      : meetings.length === 0
        ? 'No calendar meeting is on right now.'
        : `From your calendar (${meetings.map(m => m.subject).join('; ')}): ${found.length} attendee name${found.length === 1 ? '' : 's'} added.`
  $.ui.toast(msg)
  return msg
}

async function savePrefs($: Engine, patch: Partial<Prefs>) {
  const next = { ...(await read($, prefs)), ...patch }
  await update($, prefs, () => next)
  await $.store.set(STORE_KEY, next)
  return next
}

async function openPane($: Engine) {
  const problem = await ensureHelper($)
  await $.ui.open({ id: PANE, title: TITLE })
  if (problem === null) send($, { cmd: 'devices' })
  return problem
}

// ------------------------------------------------------------ /transcribe

const USAGE =
  'Usage: /transcribe [open|start|pause|resume|stop|save|copy|summary|clear|status|setup|names [<picture path>]|audio on|off|voices on|off|forget|screen on|off|calendar [on|off]|chip on|off|lang <code>|auto|model <ollama model>|auto|folder <path>|quit]'

async function runCommand($: Engine, args: string, surface: RenderSurface | undefined): Promise<string> {
  const { verb, rest } = parseArgs(args)
  switch (verb) {
    case '':
    case 'open':
      return (await openPane($)) ?? 'The Transcriber is open.'
    case 'start':
    case 'record': {
      await $.ui.open({ id: PANE, title: TITLE })
      return startRecording($)
    }
    case 'pause':
      pauseRecording($)
      return 'Paused.'
    case 'resume':
      resumeRecording($)
      return 'Recording again.'
    case 'stop':
      stopRecording($)
      return 'Stopped. The last words are still being written out.'
    case 'save':
      return (await saveMarkdown($)) !== null ? `Saved to ${await read($, savedPath)}` : 'Nothing to save yet.'
    case 'copy':
      await copyText($, toPlain(await read($, segments)), surface, 'the transcript')
      return 'Copied the transcript.'
    case 'summary':
    case 'summarize':
      return localSummary($)
    case 'clear':
      await clearAll($)
      return 'Cleared the transcript.'
    case 'recover':
      return recover($)
    case 'discard':
      await discardRecovery($)
      return 'Discarded the autosaved meeting.'
    case 'setup':
      return setupSpeakers($)
    case 'names':
      if (rest !== '') {
        await readNames($, { image: rest.replace(/^"|"$/g, '') })
        return 'Read the names from that picture. Pick who is who in the pane.'
      }
      await $.ui.open({ id: PANE, title: TITLE })
      await findWindows($)
      return 'Pick the meeting window in the pane.'
    case 'calendar':
      if (rest === 'on' || rest === 'off') {
        await savePrefs($, { calendarNames: rest === 'on' })
        return rest === 'on' ? 'At Start, attendee names come from your connected calendars.' : 'Calendars are not read at Start.'
      }
      return namesFromCalendar($)
    case 'screen': {
      const p = await savePrefs($, { screenNames: rest !== 'off' })
      return p.screenNames
        ? 'At Start: one screenshot of your monitors to find the call and read its names (deleted after), then the Discord window is watched for who is speaking (1 frame a second while someone talks).'
        : 'No screen capture at Start.'
    }
    case 'audio': {
      const p = await savePrefs($, { keepAudio: rest === 'on' || rest === 'keep' })
      return p.keepAudio ? `The audio is kept too, as WAV files in ${await workDir($)} (a private folder, not your save folder).` : 'Transcript only: the audio is not kept.'
    }
    case 'voices':
      if (rest === 'forget') {
        await ensureHelper($)
        send($, { cmd: 'forget_voices' })
        return 'Forgetting every remembered voice.'
      }
      await setRememberVoices($, rest === 'on')
      return rest === 'on' ? 'Remembering named voices on this PC.' : 'Not remembering voices.'
    case 'quit':
      await quitHelper($)
      await setStatus($, { phase: 'off', detail: '' })
      return 'The Transcriber stopped and released the GPU. The text stays until you clear it.'
    case 'chip': {
      const p = await savePrefs($, { chip: rest !== 'off' })
      return p.chip ? 'The Transcriber chip shows above the prompt.' : 'Chip hidden while idle (it still shows while recording).'
    }
    case 'lang':
    case 'language': {
      const lang = rest === '' ? 'en' : rest.toLowerCase()
      if (!/^(auto|[a-z]{2,3})$/.test(lang)) return 'A language is a code like en, de, es, or auto.'
      await savePrefs($, { language: lang })
      await quitHelper($)
      await setStatus($, { phase: 'off' })
      return `Language set to ${lang}; it takes effect when The Transcriber next starts.`
    }
    case 'model': {
      // Ollama cloud models run on ollama.com: the meeting would leave this PC
      if (/(-|:)cloud\b/i.test(rest)) return `${rest} is an Ollama cloud model, which would send the meeting to ollama.com. Pick a local model instead.`
      const p = await savePrefs($, { summaryModel: rest === '' ? 'auto' : rest })
      return `Local summary model: ${p.summaryModel}.`
    }
    case 'folder': {
      const p = await savePrefs($, { saveDir: rest })
      const dir = await saveDir($)
      const synced = await syncedRoot($, dir)
      return `Transcripts save to ${dir}.${synced !== undefined ? ' Note: OneDrive syncs that folder to the cloud.' : ''}`
    }
    case 'status': {
      const st = await read($, status)
      const pr = await read($, prefs)
      const list = await read($, segments)
      return `${LABEL[st.phase]}${st.detail !== '' ? ` (${st.detail})` : ''}. ${list.length} phrases, ${fmtTime(st.t)} recorded. Mic: ${pr.mic || 'off'}; system audio: ${pr.loop || 'off'}; language ${pr.language}; summary model ${pr.summaryModel}; Whisper on ${st.whisper || 'n/a'}.`
    }
    default:
      return USAGE
  }
}

// ------------------------------------------------------------ hooks

/** A 10-cell input level bar: "▮▮▮▯▯▯▯▯▯▯". */
const CHIP = ['claude', 'success', 'permission', 'warning', 'remember', 'planMode', 'autoAccept', 'ide'] as const
/** A steady colour per speaker: You in the suggestion colour, everyone else from the theme's accents. */
function chipColor(who: string, src: string): string {
  if (who === 'You') return 'suggestion'
  let h = 0
  for (const c of who) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return CHIP[h % CHIP.length]!
}

function meter(level: number | undefined) {
  const n = Math.round(Math.min(1, Math.max(0, level ?? 0)) * 10)
  return '▮'.repeat(n) + '▯'.repeat(10 - n)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    const saved = (await $.store.get(STORE_KEY)) as Partial<Prefs> | undefined
    await update($, prefs, () => ({ ...DEFAULT_PREFS, ...(saved ?? {}) }))
    // a reload ended the helper: say so rather than show a stale "Recording"
    await update($, status, (s): Status => ({ ...(s ?? OFF), phase: 'off', levels: {}, pending: 0 }))
    await update($, summary, s => ((s ?? NO_SUMMARY).phase === 'running' ? NO_SUMMARY : (s ?? NO_SUMMARY)))
    const list = await read($, segments)
    H.nextId = list.reduce((m, s) => Math.max(m, s.id), 0) + 1
    await findRecovery($)
    await $.command.register({
      name: 'transcribe',
      description: 'The Transcriber: local meeting transcription (mic and/or system audio). /transcribe opens it; also start, pause, stop, save, summary, clear, recover, discard, status',
    })
    return started
  })

  on('session.end', async ($, e, next) => {
    // the transcript and its speaker log stay for recovery: written now, deleted by Clear or Discard
    await saveRecovery($)
    await quitHelper($)
    return next(e)
  })

  on('command.run', { command: 'transcribe' }, async ($, e) => ({
    text: await runCommand($, e.args, undefined).catch(err => `The Transcriber hit a problem: ${String(err)}`),
    isTextDisplayOnly: true as const,
  }))

  // ---------------------------------------------------------- the pane
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const els = $.ui.resolve(e)
    const { Box, Text, Button, Select, Markdown, Input, Progress } = els
    // the terminal has no Svg: text stands in for the drawings there
    const Svg = e.surface !== 'terminal' && 'Svg' in els ? els.Svg : undefined
    const st = await read($, status)
    const list = await read($, segments)
    const dev = await read($, devices)
    const pr = await read($, prefs)
    const sm = await read($, summary)
    const saved = await read($, savedPath)
    const spks = await read($, speakers)
    const nm = await read($, names)
    const isOpen = await read($, showSettings)
    const slog = await read($, speakerLog)
    const spanList = await read($, spans)
    const label = labeler(spks)

    const isLive = st.phase === 'recording' || st.phase === 'paused'
    const hasText = list.length > 0
    const isSettingUp = st.installing || st.phase === 'loading'

    // one status pill: Ready / Setting up / Recording 00:12:34 / Paused
    const pill =
      st.phase === 'recording'
        ? { color: 'error', text: `● Recording ${fmtTime(st.t)}` }
        : st.phase === 'paused'
          ? { color: 'warning', text: `❚❚ Paused ${fmtTime(st.t)}` }
          : st.phase === 'finishing'
            ? { color: 'warning', text: '… Finishing' }
            : isSettingUp
              ? { color: 'subtle', text: '◌ Setting up' }
              : st.phase === 'error'
                ? { color: 'error', text: '! Problem' }
                : { color: 'success', text: hasText ? `✓ Ready · ${fmtTime(st.t)} recorded` : '✓ Ready' }
    const head = (
      <Box flexDirection="row" gap={2} alignItems="center">
        <Text bold size="heading">
          Transcriber
        </Text>
        <Text bold color={pill.color}>
          {pill.text}
        </Text>
        {st.pending > 0 ? <Text dimColor size="caption">writing {st.pending}…</Text> : null}
      </Box>
    )

    if (e.props.placement === 'widget') {
      return (
        <Box flexDirection="column">
          {head}
          <Text dimColor>
            {list.length} phrases · {wordCount(list)} words
          </Text>
        </Box>
      )
    }

    // setup: one bar, one caption; never a button beside a download already running
    const setupText = st.installing ? 'Installing speaker separation (26 MB, one time)' : st.phase === 'loading' ? 'Loading the speech model on this PC' : ''
    // this build's table may lack Progress though the types list it: a one-line bar of text then
    const hasProgress = (Progress as unknown) !== undefined
    const setup =
      setupText === '' ? null : hasProgress ? (
        <Progress key="setup" label={setupText} />
      ) : (
        <Box key="setup" flexDirection="row" gap={1}>
          <Text color="claude">▰▰▰▱▱▱</Text>
          <Text dimColor>{setupText}…</Text>
        </Box>
      )
    const problem = st.detail !== '' ? <Text color={st.phase === 'error' ? 'error' : 'subtle'}>{st.detail}</Text> : null

    // ---- sources
    const defaultMic = dev.mics.find(d => d.isDefault)
    const defaultOut = dev.outputs.find(d => d.isDefault)
    const micOptions = [
      { value: 'default', label: `Default${defaultMic !== undefined ? ` · ${shortDevice(defaultMic.name, 24)}` : ''}` },
      ...dev.mics.map(d => ({ value: d.id, label: shortDevice(d.name) })),
      { value: '', label: 'Off' },
    ]
    const loopOptions = [
      { value: 'default', label: `Default${defaultOut !== undefined ? ` · ${shortDevice(defaultOut.name, 24)}` : ''}` },
      ...dev.outputs.map(d => ({ value: d.id, label: shortDevice(d.name) })),
      { value: '', label: 'Off' },
    ]
    const discordLine = st.discordLive ? (
      <Text key="discord" color="success" size="caption">
        ✓ Discord speakers: live via plugin
      </Text>
    ) : st.phase === 'ready' || isLive ? (
      <Text key="discord" dimColor size="caption">
        Discord speakers: plugin not connected{pr.screenNames ? ' (reading the window instead)' : ''}
      </Text>
    ) : null
    const card = { borderStyle: 'round', borderDimColor: true, paddingX: 1, flexDirection: 'column' as const }
    const sources = (
      <Box key="sources" {...card}>
        <Box flexDirection="row" justifyContent="space-between">
          <Text bold>Sources</Text>
          <Button key="devices" plain dimColor label="↻" onPress={() => ensureHelper($).then(() => send($, { cmd: 'devices' }))} />
        </Box>
        <Text dimColor size="caption">
          Microphone
        </Text>
        <Select key="mic" options={micOptions} value={pr.mic} onSelect={v => savePrefs($, { mic: v })} />
        <Text dimColor size="caption">
          Computer audio
        </Text>
        <Select key="loop" options={loopOptions} value={pr.loop} onSelect={v => savePrefs($, { loop: v })} />
        {discordLine}
      </Box>
    )

    // ---- options: segmented buttons, the chosen one filled
    const seg2 = (key: string, caption: string, choices: { id: string; label: string }[], chosen: string, pick: (id: string) => unknown) => (
      <Box key={key} flexDirection="row" gap={1} alignItems="center">
        <Box width={16}>
          <Text dimColor size="caption">
            {caption}
          </Text>
        </Box>
        {choices.map(c => (
          <Button key={`${key}-${c.id}`} variant={c.id === chosen ? 'primary' : 'secondary'} label={c.label} onPress={() => pick(c.id)} />
        ))}
      </Box>
    )
    const autoNames = pr.screenNames || pr.calendarNames
    const options = (
      <Box key="options" {...card}>
        <Text bold>Options</Text>
        {seg2('keepaudio', 'Keep audio', [{ id: 'off', label: 'Off' }, { id: 'on', label: 'On' }], pr.keepAudio ? 'on' : 'off', id =>
          savePrefs($, { keepAudio: id === 'on' }),
        )}
        {seg2('autosum', 'Notes when done', [{ id: 'off', label: 'Off' }, { id: 'on', label: 'Local (Ollama)' }], pr.autoSummary ? 'on' : 'off', id =>
          savePrefs($, { autoSummary: id === 'on' }),
        )}
        {seg2('names', 'Speaker names', [{ id: 'auto', label: 'Auto' }, { id: 'ask', label: 'Ask me' }], autoNames ? 'auto' : 'ask', id =>
          savePrefs($, { screenNames: id === 'auto', calendarNames: id === 'auto' }),
        )}
        {seg2('voices', 'Remember voices', [{ id: 'off', label: 'Off' }, { id: 'on', label: 'On' }], pr.rememberVoices ? 'on' : 'off', id =>
          setRememberVoices($, id === 'on'),
        )}
        <Text dimColor size="footnote">
          {autoNames ? 'Auto: at Start, one screenshot finds the call (deleted), Discord is watched for who speaks, and your calendar lists who was invited.' : 'Ask me: you pick names after the meeting.'}
          {pr.keepAudio ? ' Audio is kept in %USERPROFILE%\\.claudeforge\\transcriber\\work, never in a synced folder.' : ''}
        </Text>
      </Box>
    )

    // a quiet control: this build draws a Button's own chrome and refuses a card inside one,
    // so quiet means plain and dim at rest (full strength under the pointer)
    const soft = (key: string, text: string, onPress: (p: { surface: RenderSurface }) => unknown, strong?: boolean) => (
      <Button key={key} plain dimColor={strong !== true} label={text} onPress={onPress} />
    )

    // ---- the record control: one round button, the clock, the level wave
    const recState = st.phase === 'recording' ? 'recording' : st.phase === 'paused' ? 'paused' : 'idle'
    const canStart = st.phase === 'ready' || st.phase === 'off' || st.phase === 'error'
    const onRecord = () => (isLive ? stopRecording($) : startRecording($).then(t => $.ui.toast(t)))
    const recordLabel = isLive ? 'Stop recording' : hasText ? 'Record more' : 'Start recording'
    // the round mark: a red dot at rest, a stop square with a soft pulse while recording
    const mark = Svg !== undefined ? <Svg key="mark" isInteractive source={recordSvg(recState)} alt={recordLabel} width={56} height={56} /> : null
    const recordButton =
      st.phase === 'finishing' || isSettingUp ? null : (
        <Button
          key="record"
          variant={isLive ? 'secondary' : 'primary'}
          label={isLive ? '■  Stop' : hasText ? '●  Record more' : '●  Start recording'}
          onPress={() => (isLive || canStart ? onRecord() : undefined)}
        />
      )
    const sourcesSaid = [pr.mic !== '' ? 'Mic' : '', pr.loop !== '' ? 'computer audio' : ''].filter(x => x !== '').join(' + ') || 'No source picked'
    const heroSub = isLive
      ? `${st.phase === 'paused' ? 'Paused' : 'Listening'} · ${sourcesSaid}${st.discordLive ? ' · Discord names live' : ''}${st.pending > 0 ? ` · writing ${st.pending}…` : ''}`
      : st.phase === 'finishing'
        ? 'Writing out the last words…'
        : isSettingUp
          ? `${setupText}…`
          : hasText
            ? `${fmtTime(st.t)} recorded · ${wordCount(list)} words`
            : `${sourcesSaid} · stays on this PC`
    const wave =
      isLive || H.wave.length > 0 ? (
        Svg !== undefined ? (
          <Svg key="wave" isInteractive source={waveSvg(H.wave, { live: st.phase === 'recording' })} alt="Sound level" width={300} height={36} />
        ) : (
          <Text dimColor size="caption">
            {pr.mic !== '' ? `Mic ${meter(st.levels.mic)}  ` : ''}
            {pr.loop !== '' ? `Computer ${meter(st.levels.loop)}` : ''}
          </Text>
        )
      ) : null
    const hero = (
      <Box key="hero" flexDirection="row" gap={2} alignItems="center" paddingY={1}>
        {mark}
        <Box flexDirection="column" flexGrow={1}>
          <Text bold size="heading" color={st.phase === 'recording' ? 'error' : undefined}>
            {isLive || hasText ? fmtTime(st.t) : 'Ready when you are'}
          </Text>
          {isLive ? wave : null}
          <Text dimColor size="caption">
            {heroSub}
          </Text>
        </Box>
        <Box flexDirection="row" gap={1} alignItems="center">
          {isLive ? (st.phase === 'recording' ? soft('pause', '❚❚ Pause', () => pauseRecording($)) : soft('resume', '▶ Resume', () => resumeRecording($), true)) : null}
          {recordButton}
        </Box>
      </Box>
    )

    // ---- the transcript: timestamp, a coloured speaker chip, the words; newest in view while live
    const room = Math.max(3, Math.floor(((e.props.scroll?.bodyRows ?? 30) - (isLive ? 12 : 16)) / 3))
    // a turn is one block: the same voice carries on across pauses of up to 20 s
    const blocks = toBlocks(list, label, 20)
    const shown = isLive ? blocks.slice(-room) : blocks.slice(-300)
    const transcript =
      blocks.length === 0 ? (
        isLive ? (
          <Text dimColor>Listening… words show up a second or two after each phrase.</Text>
        ) : null
      ) : (
        <Box key="transcript" flexDirection="column" gap={1}>
          {shown.length < blocks.length ? (
            <Text dimColor size="caption">
              {blocks.length - shown.length} earlier turns above · Copy and Save .md have everything
            </Text>
          ) : null}
          {shown.map(b => (
            <Box flexDirection="column">
              <Text>
                <Text bold color={chipColor(b.who, b.src)}>
                  ● {b.who}
                </Text>
                <Text dimColor size="caption">
                  {'   '}
                  {fmtTime(b.t0)}
                </Text>
              </Text>
              <Text>{b.text}</Text>
            </Box>
          ))}
        </Box>
      )

    // ---- who is on the call: a slim strip, lit while they talk
    const talking = new Set(talkingNow(spanList))
    const people = (nm.participants ?? []).filter(p => p.isSelf !== true && p.name !== '')
    const strip =
      isLive && st.discordLive ? (
        <Box key="strip" flexDirection="row" gap={2} flexWrap="wrap" alignItems="center">
          {(people.length > 0 ? people.map(p => p.name) : [...talking]).map(n => (
            <Text key={`dot-${n}`} bold={talking.has(n)} color={talking.has(n) ? 'success' : undefined} dimColor={!talking.has(n)} size="caption">
              {talking.has(n) ? '◉' : '○'} {n}
            </Text>
          ))}
          <Text dimColor size="footnote">
            {st.discordOffset !== 0 ? `synced ${Math.round(st.discordOffset * 1000)} ms` : 'syncing…'}
          </Text>
        </Box>
      ) : null
    const capture =
      isLive && st.watching !== '' ? (
        <Text key="capture" color="warning" size="caption">
          {st.watching === 'Discord window' ? 'Watching Discord for who speaks · nothing saved' : 'One screenshot to find the call · deleted after'}
        </Text>
      ) : null

    // ---- Save goes to a folder OneDrive may sync: say so before it happens
    // from what's known already: a draw never starts a process
    const target = pr.saveDir !== '' ? pr.saveDir : dev.docs !== '' ? `${dev.docs}\\Transcripts` : ''
    const synced = target !== '' ? await syncedRoot($, target) : undefined
    const syncWarning =
      synced !== undefined && (hasText || isOpen) ? (
        <Text key="syncwarn" color="warning" size="caption">
          ⚠ Save writes to {target}, which OneDrive syncs to the cloud. Pick a local folder with /transcribe folder C:\Somewhere if this meeting should stay on this PC.
        </Text>
      ) : null

    // ---- one quiet row of actions
    const actions = hasText ? (
      <Box key="actions" flexDirection="column">
        <Box flexDirection="row" gap={1} flexWrap="wrap">
          {soft('copy', 'Copy', p => copyText($, toPlain(list, label), p.surface, 'the transcript'))}
          {soft('save', 'Save .md', () => saveMarkdown($))}
          {!isLive && dev.ollama.length > 0
            ? sm.phase === 'running'
              ? soft('cancelsum', 'Cancel notes', () => send($, { cmd: 'cancel_summary' }))
              : soft('localsum', 'Notes', () => localSummary($).then(t => $.ui.toast(t)))
            : null}
          {soft('cloud', 'New chat with Claude ↗', p => sendToClaude($, p.surface), true)}
          {!isLive ? soft('clear', 'Clear', () => clearAll($)) : null}
        </Box>
        {saved !== '' && !isLive ? (
          <Text dimColor size="footnote">
            Saved to {saved}
          </Text>
        ) : null}
        {syncWarning}
      </Box>
    ) : null
    const moreActions = hasText ? (
      <Box key="more" flexDirection="row" gap={1} flexWrap="wrap">
        {soft('copysel', 'Copy selection', p => copySelection($, p.surface))}
        {soft('fill', 'Put in prompt', () => fillHere($))}
        {soft('newchat', 'New chat on this meeting', p => newChatSeed($, p.surface))}
      </Box>
    ) : null

    const notes =
      sm.phase === 'idle' ? null : (
        <Box key="notes" {...card}>
          <Text bold>
            Notes{sm.model !== '' ? <Text dimColor> · {sm.model}, local</Text> : null}
            {sm.phase === 'running' ? <Text dimColor> · writing…</Text> : null}
          </Text>
          {sm.error !== '' ? <Text color={sm.phase === 'error' ? 'error' : 'subtle'}>{sm.error}</Text> : null}
          {sm.text !== '' ? <Markdown text={sm.text} /> : null}
          {sm.phase === 'done' ? (
            <Box flexDirection="row" gap={1}>
              <Button key="copysum" plain label="Copy notes" onPress={p => copyText($, sm.text, p.surface, 'the summary')} />
              <Button key="dropsum" plain dimColor label="Dismiss" onPress={() => update($, summary, () => NO_SUMMARY)} />
            </Box>
          ) : null}
        </Box>
      )

    // ---- who is who
    const speakerRows = spks.map(sp => {
      const suggestion = suggestName(list, sp.id)
      const opts = [
        { value: '', label: `Speaker ${sp.id.replace(/^S/, '')}` },
        ...(sp.src === 'mic' ? [{ value: 'You', label: 'You' }] : []),
        ...[...new Set([...(suggestion !== undefined ? [suggestion] : []), ...nm.candidates, ...(sp.name !== '' ? [sp.name] : [])])]
          .filter(n => n !== 'You')
          .map(n => {
            const who = (nm.participants ?? []).find(p => p.name === n)
            return { value: n, label: n === suggestion ? `${n} (introduced themselves)` : who !== undefined && who.username !== '' && who.username !== n ? `${n} · @${who.username}` : n }
          }),
      ]
      const who = speakerLabel(sp)
      return (
        <Box key={`row-${sp.id}`} flexDirection="column">
          <Box flexDirection="row" gap={1} alignItems="center" flexWrap="wrap">
            <Text bold color={chipColor(who, sp.src)}>
              ● {who}
            </Text>
            {sp.isAuto === true ? <Text dimColor size="caption">auto</Text> : sp.isKnown ? <Text dimColor size="caption">known voice</Text> : null}
            <Button key={`play-${sp.id}`} plain label="▶" onPress={() => send($, { cmd: 'play', speaker: sp.id })} />
            <Select key={`name-${sp.id}`} options={opts} value={sp.name} onSelect={v => nameSpeaker($, sp.id, v)} />
          </Box>
          <Text dimColor size="caption">
            “{firstLine(list, sp.id)}”
          </Text>
        </Box>
      )
    })
    const whoIsWho =
      spks.length === 0 ? null : (
        <Box key="who" {...card}>
          <Text bold>Who is who</Text>
          {speakerRows}
          <Box flexDirection="row" gap={1} flexWrap="wrap">
            <Button key="findwin" plain label={nm.isBusy ? 'Reading…' : 'Read the call window'} onPress={() => findWindows($)} />
            <Button key="calendar" plain label="From my calendar" onPress={() => namesFromCalendar($)} />
          </Box>
          {nm.windows.length > 0 ? (
            <Box flexDirection="row" gap={1} flexWrap="wrap">
              {nm.windows.slice(0, 6).map(w => (
                <Button key={`win-${w.hwnd}`} plain dimColor label={`${w.process}: ${w.title.slice(0, 28)}`} onPress={() => readNames($, { hwnd: w.hwnd, title: w.title })} />
              ))}
            </Box>
          ) : null}
          {nm.error !== '' ? <Text color="warning" size="caption">{nm.error}</Text> : null}
          <Input key="typednames" placeholder="Add names: Alex, Sam Chen" submitLabel="Add" onSubmit={v => addNames($, v)} />
          {nm.error !== '' ? (
            <Input
              key="shotpath"
              placeholder="…or the path of a screenshot of the participants"
              submitLabel="Read"
              onSubmit={v => (v.trim() !== '' ? readNames($, { image: v.trim().replace(/^"|"$/g, '') }) : undefined)}
            />
          ) : null}
        </Box>
      )
    const install =
      st.phase === 'ready' && !st.hasSpeakers && !st.installing ? (
        <Box flexDirection="row" gap={1} alignItems="center" flexWrap="wrap">
          <Text dimColor size="caption">
            Speakers are split as You / Them only.
          </Text>
          <Button key="setup" plain label="Install speaker separation (26 MB)" onPress={() => setupSpeakers($).then(t => $.ui.toast(t))} />
        </Box>
      ) : null

    // ---- live speakers: what ForgeSpeakers is telling the helper
    const nowTalking = talkingNow(spanList)
    const liveSpeakers =
      !st.discordLive && slog.events.length === 0 ? null : (
        <Box key="livespk" {...card}>
          <Box flexDirection="row" gap={1} alignItems="center">
            <Text bold>Live speakers</Text>
            <Text color={st.discordLive ? (isLive ? 'error' : 'success') : 'subtle'} size="caption">
              {st.discordLive ? (isLive ? '● connected · receiving' : '● connected · idle until you record') : '○ plugin not connected'}
            </Text>
            {st.discordLive && isLive ? (
              <Text dimColor size="caption">
                {st.discordOffset !== 0
                  ? `· timing lined up: audio ${Math.abs(Math.round(st.discordOffset * 1000))} ms ${st.discordOffset > 0 ? 'behind' : 'ahead of'} Discord`
                  : '· measuring timing…'}
              </Text>
            ) : null}
          </Box>
          {isLive ? (
            <Text>
              <Text dimColor size="caption">
                Talking now:{' '}
              </Text>
              {nowTalking.length > 0 ? (
                <Text bold color="success">
                  {nowTalking.join(' · ')}
                </Text>
              ) : (
                <Text dimColor>nobody</Text>
              )}
            </Text>
          ) : null}
          {slog.events.length > 0 ? (
            <Box flexDirection="column">
              {slog.events.slice(isLive ? -8 : -20).map(ev => (
                <Text dimColor size="caption">
                  {speakerLogLine(ev)}
                </Text>
              ))}
            </Box>
          ) : (
            <Text dimColor size="caption">
              No speaker events yet. They arrive while you record.
            </Text>
          )}
          {slog.path !== '' ? (
            <Box flexDirection="row" gap={1} alignItems="center" flexWrap="wrap">
              <Text dimColor size="footnote">
                Log: {slog.path}
              </Text>
              <Button
                key="keeplog"
                plain
                dimColor
                label={pr.keepSpeakerLog ? 'Kept after Clear' : 'Deleted on Clear'}
                onPress={() => savePrefs($, { keepSpeakerLog: !pr.keepSpeakerLog })}
              />
            </Box>
          ) : null}
        </Box>
      )

    const rec = await read($, recovery)
    const recoverCard =
      rec.lines > 0 && !hasText && !isLive ? (
        <Box flexDirection="column" gap={1} borderStyle="round" paddingX={1}>
          <Text bold>Recover the last meeting?</Text>
          <Text dimColor size="caption">
            {`${rec.lines} lines from ${shortWhen(rec.startedAt || rec.savedAt)} were autosaved when that chat ended. It stays on this PC until you recover or discard it.`}
          </Text>
          <Box flexDirection="row" gap={1}>
            <Button key="recover" variant="primary" label="Recover" onPress={async () => $.ui.toast(await recover($))} />
            <Button key="discard" variant="secondary" label="Discard" onPress={async () => { await discardRecovery($); $.ui.toast('Discarded the autosaved meeting.') }} />
          </Box>
        </Box>
      ) : null
    const leaveWarning = isLive ? (
      <Text dimColor size="caption">
        ⚠ Recording stops if this chat closes or you switch projects. The transcript is autosaved every 10 s, and /transcribe offers to recover it.
      </Text>
    ) : null

    const footer = (
      <Text dimColor size="footnote">
        Local only · {pr.keepAudio ? 'audio kept' : 'audio not saved'}
        {pr.rememberVoices ? ' · voices remembered on this PC' : ''}
        {st.whisper !== '' ? ` · Whisper on ${st.whisper.toUpperCase()}` : ''}
      </Text>
    )

    const header = (
      <Box key="header" flexDirection="row" alignItems="center" justifyContent="space-between">
        <Text bold size="heading">
          Transcriber
        </Text>
        {soft('gear', isOpen ? '✕ Close settings' : '⚙ Settings', () => update($, showSettings, v => !v))}
      </Box>
    )
    const unnamed = spks.filter(sp => sp.name === '').length
    const nameHint =
      !isOpen && !isLive && unnamed > 0 ? (
        <Box key="namehint" flexDirection="row" gap={1} alignItems="center">
          <Text dimColor size="caption">
            {unnamed === 1 ? '1 voice has no name yet' : `${unnamed} voices have no names yet`}
          </Text>
          {soft('namethem', 'Name them', () => update($, showSettings, () => true), true)}
        </Box>
      ) : null
    // first run, or nothing to listen to: the sources can't hide
    const needsSources = pr.mic === '' && pr.loop === ''
    const drawer = isOpen ? (
      <Box key="drawer" flexDirection="column" gap={1}>
        {needsSources ? null : sources}
        {options}
        {hasText ? null : syncWarning}
        {install}
        {whoIsWho}
        {liveSpeakers}
        {moreActions}
      </Box>
    ) : null

    // while recording: the control, then the words; everything else folds away
    if (isLive) {
      return (
        <Box flexDirection="column" gap={1}>
          {header}
          {hero}
          {leaveWarning}
          {problem}
          {strip}
          {capture}
          <Box flexDirection="column" flexGrow={1}>
            {transcript}
          </Box>
          {actions}
          {drawer}
          {footer}
        </Box>
      )
    }

    return (
      <Box flexDirection="column" gap={1}>
        {header}
        {recoverCard}
        {setup}
        {problem}
        {hero}
        {needsSources ? sources : null}
        {transcript}
        {notes}
        {nameHint}
        {actions}
        {drawer}
        {footer}
      </Box>
    )
  })

  // ---------------------------------------------------------- the chip above the prompt
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const st = await read($, status)
    const pr = await read($, prefs)
    const list = await read($, segments)
    const { Box, Button, Text } = $.ui.resolve(e)
    const isLive = st.phase === 'recording' || st.phase === 'paused' || st.phase === 'finishing'
    if (!isLive) {
      if (!pr.chip) return next(e)
      // nightforge's band carries a 📝 Transcribe button; without it, this one-button row
      const { value: loaded } = await $.state.get(ENGINE_PLUGINS)
      if (loaded?.some(p => p.name === 'nightforge' && p.state === 'enabled') === true) return next(e)
      return (
        <Box>
          <Button key="open" plain dimColor label={list.length > 0 ? `📝 Transcriber · ${list.length} phrases` : '📝 Transcriber'} onPress={() => openPane($)} />
        </Box>
      )
    }
    return (
      <Box flexDirection="row" gap={1}>
        <Text color={st.phase === 'recording' ? 'error' : 'warning'}>●</Text>
        <Text bold>{st.phase === 'recording' ? 'Transcribing' : LABEL[st.phase]}</Text>
        <Text dimColor>
          {fmtTime(st.t)} · {list.length} phrases
        </Text>
        {st.watching !== '' ? <Text color="warning">📷 {st.watching === 'Discord window' ? 'watching Discord' : 'screenshot'}</Text> : null}
        <Button key="open" label="Open" onPress={() => $.ui.open({ id: PANE, title: TITLE })} />
        {st.phase === 'recording' ? <Button key="pause" label="Pause" onPress={() => pauseRecording($)} /> : null}
        {st.phase === 'paused' ? <Button key="resume" label="Resume" onPress={() => resumeRecording($)} /> : null}
        {st.phase !== 'finishing' ? <Button key="stop" label="Stop" onPress={() => stopRecording($)} /> : null}
      </Box>
    )
  })
}
