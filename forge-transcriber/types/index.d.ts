export type Source = 'mic' | 'loop'

/** One phrase Whisper heard, timed from the start of the recording. */
export type Segment = {
  id: number
  src: Source
  t0: number
  t1: number
  text: string
  spk?: string
  /** who Discord said was talking then (ForgeSpeakers plugin) */
  who?: string
}

/** One stretch of someone talking in the Discord call, as the ForgeSpeakers plugin reported it (seconds into the recording). */
export type Span = { userId: string; name: string; isSelf: boolean; t0: number; t1?: number }

/** A voice the speaker model told apart: "S1", "S2", ... and the name the person gave it. */
export type Speaker = { id: string; src: Source; name: string; isKnown: boolean; isAuto?: boolean }

/** Names lit up as speaking in the call app's window at time t (seconds into the recording). */
export type Sighting = { t: number; names: string[] }

export type MeetingWindow = { hwnd: number; title: string; process: string }

/** Names read from a meeting window (or a picture), and the windows to pick from. */
export type Names = {
  windows: MeetingWindow[]
  candidates: string[]
  from: string
  error: string
  isBusy: boolean
  /** the Discord call, as ForgeSpeakers named it */
  call?: { channel: string; server: string; channelId?: string; serverId?: string }
  /** everyone seen in the Discord call, by user ID (names can change; IDs don't) */
  participants?: Participant[]
  /** the calendar meeting on now */
  meeting?: string
}

export type Phase =
  | 'off' // no helper running
  | 'loading' // helper up, Whisper loading
  | 'ready' // Whisper loaded, not recording
  | 'recording'
  | 'paused'
  | 'finishing' // stopped, last phrases still being transcribed
  | 'error'

export type Status = {
  phase: Phase
  detail: string
  /** seconds recorded, offset included */
  t: number
  /** added to the helper's times, so a second recording continues the first */
  offset: number
  levels: { mic?: number; loop?: number }
  whisper: string
  pending: number
  startedAt: number
  /** the speaker model is installed and loaded */
  hasSpeakers: boolean
  audioPaths: string[]
  /** the call window being watched for who is speaking ('' when none) */
  watching: string
  /** the one-time speaker-model download is running */
  installing: boolean
  /** the ForgeSpeakers plugin in Discord is talking to the helper */
  discordLive: boolean
  /** seconds added to Discord's times to line them up with the audio (measured while recording) */
  discordOffset: number
}

export type Device = { id: string; name: string; isDefault: boolean }

export type Devices = { mics: Device[]; outputs: Device[]; docs: string; ollama: string[]; onedrive?: string[] }

export type Prefs = {
  /** '' off, 'default', or an endpoint id */
  mic: string
  loop: string
  chip: boolean
  language: string
  summaryModel: string
  saveDir: string
  /** keep a WAV of each source beside the transcript (off: transcript only) */
  keepAudio: boolean
  /** remember voice-to-name matches across meetings, on this PC */
  rememberVoices: boolean
  /** keep the meeting-window capture after the names are read */
  keepCapture: boolean
  /** run the local summary when a recording stops */
  autoSummary: boolean
  /** at Start: one screenshot of every monitor to find the call window and read its names; then watch Discord's speaking ring */
  screenNames: boolean
  /** at Start: the current calendar event's attendees, through the connected calendars */
  calendarNames: boolean
  /** keep the Discord speaker log (…-speakers.log) beside the transcript after Clear */
  keepSpeakerLog: boolean
}

/** Someone in the Discord call: the display name now, earlier ones, the username and the user ID. */
export type Participant = { userId: string; name: string; username: string; earlier?: string[]; isSelf?: boolean }

/** One Discord speaking change, as it arrived. */
export type SpeakerEvent = { at: number; t: number; kind: 'start' | 'stop'; name: string; isSelf: boolean; userId?: string }

/** A meeting autosaved before its chat ended, waiting to be recovered (lines 0: none). */
export type RecoveryInfo = { lines: number; startedAt: number; savedAt: number }

/** What the recovery file holds: enough to put the pane back as it was. */
export type RecoveryFile = {
  v: 1
  savedAt: number
  startedAt: number
  t: number
  segments: Segment[]
  speakers: Speaker[]
  names: Pick<Names, 'candidates' | 'participants' | 'call' | 'meeting'>
  spans: Span[]
  speakerLog: SpeakerLog
  summary: string
}

/** This recording's Discord speaker events and the log file they go to. */
export type SpeakerLog = { path: string; events: SpeakerEvent[] }

export type Summary = {
  phase: 'idle' | 'running' | 'done' | 'error'
  model: string
  text: string
  error: string
}

declare module 'claude-code' {
  interface PluginState {
    'forge-transcriber': {
      status: Shaped<Status>
      segments: Shaped<Segment[]>
      devices: Shaped<Devices>
      prefs: Shaped<Prefs>
      summary: Shaped<Summary>
      confirmSend: boolean
      savedPath: string
      showSettings: boolean
      speakers: Shaped<Speaker[]>
      names: Shaped<Names>
      sightings: Shaped<Sighting[]>
      spans: Shaped<Span[]>
      speakerLog: Shaped<SpeakerLog>
      recovery: Shaped<RecoveryInfo>
    }
  }
}
