/**
 * @name ForgeSpeakers
 * @author ClaudeForge
 * @description Tells The Transcriber (forge-transcriber in Claude, on this PC) who is speaking in your voice call, only while it records. Talks to 127.0.0.1 and nothing else.
 * @version 0.3.1
 */

/*
 * How it works
 *  - Every 2 s it asks the Transcriber's helper, at http://127.0.0.1:<port>/status,
 *    whether a recording is running. The port and a token come from
 *    %USERPROFILE%\.claudeforge\transcriber\discord-bridge.json, which the helper
 *    writes each time it starts. No file, no helper: it does nothing.
 *  - Only while it records: each time someone in your current voice channel starts
 *    or stops talking (Discord's own SPEAKING event), it posts
 *    { kind: "start" | "stop", userId, name, at } to /events, plus the channel's
 *    member names when they change. No audio, no messages, nothing else.
 *  - Nothing goes anywhere but 127.0.0.1.
 *  - A small on-screen widget (Ctrl+Shift+F) and the settings panel show it all
 *    live: the link, who in the channel is talking, the last events.
 */

const POLL_MS = 2000
const LOG_MAX = 200
const HOTKEY = 'Ctrl+Shift+F'
const DEFAULTS = { autoShow: true, debug: false, x: null, y: 80, collapsed: false }
const COLOR = { recording: '#f23f43', linked: '#23a55a', 'no-helper': '#80848e', idle: '#80848e', talk: '#23a55a', quiet: '#4e5058' }
const STATE_TEXT = {
  idle: 'Starting…',
  'no-helper': 'Transcriber not running',
  linked: 'Connected · not recording',
  recording: 'Recording · sending who speaks',
}

module.exports = class ForgeSpeakers {
  constructor(meta) {
    this.meta = meta
    this.timer = null
    this.bridge = null
    this.recording = false
    this.state = 'idle' // idle | no-helper | linked | recording
    this.queue = []
    this.flushing = false
    this.speaking = new Map() // what the helper was told
    this.live = new Map() // who is talking now, for the widget
    this.membersKey = ''
    this.log = []
    this.counts = { sent: 0, refused: 0, held: 0 }
    this.override = null // the hotkey's show/hide, until the channel changes
    this.lastChannel = null
    this.onSpeaking = this.onSpeaking.bind(this)
    this.onVoiceStates = this.onVoiceStates.bind(this)
    this.onKey = this.onKey.bind(this)
  }

  start() {
    this.settings = { ...DEFAULTS, ...(BdApi.Data.load('ForgeSpeakers', 'settings') ?? {}) }
    this.tries = 0
    this.find()
  }

  /** Discord's modules can load after the plugin: look a few times before giving up. */
  find() {
    const W = BdApi.Webpack
    const byName = name => {
      try {
        const s = W.getStore?.(name)
        if (s) return s
      } catch {}
      try {
        return W.getModule(m => m?.getName?.() === name || m?.constructor?.displayName === name || m?.constructor?.persistKey === name)
      } catch {
        return null
      }
    }
    this.SelectedChannelStore = byName('SelectedChannelStore')
    this.ChannelStore = byName('ChannelStore')
    this.VoiceStateStore = byName('VoiceStateStore')
    this.UserStore = byName('UserStore')
    this.GuildMemberStore = byName('GuildMemberStore')
    this.SpeakingStore = byName('SpeakingStore')
    this.GuildStore = byName('GuildStore')
    const isDispatcher = m => m && typeof m.subscribe === 'function' && typeof m.dispatch === 'function' && typeof m.unsubscribe === 'function'
    let d = null
    for (const get of [
      () => W.getByKeys('subscribe', 'dispatch'),
      () => W.getByKeys('dispatch', 'subscribe', 'unsubscribe'),
      () => this.VoiceStateStore?._dispatcher,
      () => this.SelectedChannelStore?._dispatcher,
      () => this.UserStore?._dispatcher,
      () => W.getModule(m => isDispatcher(m) && typeof m.isDispatching === 'function'),
    ]) {
      try {
        const m = get()
        if (isDispatcher(m)) {
          d = m
          break
        }
      } catch {}
    }
    this.Dispatcher = d
    const missing = Object.entries({
      dispatcher: this.Dispatcher,
      SelectedChannelStore: this.SelectedChannelStore,
      VoiceStateStore: this.VoiceStateStore,
      UserStore: this.UserStore,
    })
      .filter(([, v]) => !v)
      .map(([k]) => k)
    if (missing.length > 0) {
      if (++this.tries <= 10) {
        this.retry = setTimeout(() => this.find(), 1500)
        return
      }
      console.warn('[ForgeSpeakers] missing:', missing)
      BdApi.UI.showToast(`ForgeSpeakers: could not find Discord’s ${missing.join(', ')} (a Discord update?)`, { type: 'error' })
      return
    }
    this.Dispatcher.subscribe('SPEAKING', this.onSpeaking)
    this.Dispatcher.subscribe('VOICE_STATE_UPDATES', this.onVoiceStates)
    this.subscribed = true
    document.addEventListener('keydown', this.onKey, true)
    this.timer = setInterval(() => this.poll(), POLL_MS)
    this.note('info', 'started')
    this.poll()
  }

  stop() {
    clearTimeout(this.retry)
    clearInterval(this.timer)
    this.timer = null
    document.removeEventListener('keydown', this.onKey, true)
    if (this.Dispatcher && this.subscribed) {
      this.Dispatcher.unsubscribe('SPEAKING', this.onSpeaking)
      this.Dispatcher.unsubscribe('VOICE_STATE_UPDATES', this.onVoiceStates)
      this.subscribed = false
    }
    this.recording = false
    this.speaking.clear()
    this.live.clear()
    this.queue = []
    this.widget?.remove()
    this.widget = null
  }

  save() {
    BdApi.Data.save('ForgeSpeakers', 'settings', this.settings)
  }

  // ------------------------------------------------------------ the log
  note(kind, text) {
    const d = new Date()
    const at = [d.getHours(), d.getMinutes(), d.getSeconds()].map(n => String(n).padStart(2, '0')).join(':')
    this.log.push({ at, kind, text })
    if (this.log.length > LOG_MAX) this.log.splice(0, this.log.length - LOG_MAX)
    if (this.settings?.debug) console.log(`[ForgeSpeakers] ${at} ${text}${kind === 'held' ? ' (not recording: kept here)' : kind === 'refused' ? ' (refused)' : ''}`)
    this.redraw()
  }

  // ------------------------------------------------------------ the helper's address
  readBridge() {
    try {
      const fs = require('fs')
      const path = require('path')
      // %APPDATA%\BetterDiscord\plugins -> %USERPROFILE%
      const home = path.resolve(BdApi.Plugins.folder, '..', '..', '..', '..')
      const raw = fs.readFileSync(path.join(home, '.claudeforge', 'transcriber', 'discord-bridge.json'), 'utf8')
      const b = JSON.parse(raw)
      if (typeof b.port === 'number' && typeof b.token === 'string') return { port: b.port, token: b.token }
    } catch {
      // the helper isn't running
    }
    return null
  }

  async call(method, route, body) {
    if (!this.bridge) this.bridge = this.readBridge()
    if (!this.bridge) return { status: 0 }
    try {
      const r = await fetch(`http://127.0.0.1:${this.bridge.port}${route}`, {
        method,
        headers: { 'X-Forge-Token': this.bridge.token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      })
      if (r.status === 403) this.bridge = null // a new helper, a new token: read the file again
      return { status: r.status, json: r.headers.get('content-type')?.includes('json') ? await r.json().catch(() => null) : null }
    } catch {
      this.bridge = null
      return { status: 0 }
    }
  }

  async poll() {
    const r = await this.call('GET', '/status')
    const was = this.recording
    const before = this.state
    this.recording = r.status === 200 && r.json?.recording === true
    this.state = r.status === 200 ? (this.recording ? 'recording' : 'linked') : 'no-helper'
    if (this.state !== before) this.note('info', STATE_TEXT[this.state])
    if (this.recording && !was) {
      BdApi.UI.showToast('ForgeSpeakers: telling The Transcriber who speaks (on this PC only)', { type: 'info' })
      this.membersKey = ''
      this.sendMembers()
      this.sendTalkingNow()
    }
    if (!this.recording && was) {
      this.speaking.clear()
      if (this.state === 'no-helper') {
        // the helper went away mid-recording, e.g. its Claude chat closed or the project switched
        BdApi.UI.showToast('ForgeSpeakers: The Transcriber stopped while recording. Open /transcribe in Claude to recover the meeting.', { type: 'warning', timeout: 8000 })
        this.note('warn', 'Transcriber went away while recording')
      }
    }
    const ch = this.channel()?.id ?? null
    if (ch !== this.lastChannel) {
      this.lastChannel = ch
      this.override = null
      this.live.clear()
      if (ch) this.note('info', `joined ${this.channelLabel()}`)
    }
    this.redraw()
  }

  // ------------------------------------------------------------ Discord's events
  channel() {
    const id = this.SelectedChannelStore.getVoiceChannelId?.()
    if (!id) return null
    return { id, info: this.ChannelStore?.getChannel?.(id) }
  }

  channelLabel() {
    const ch = this.channel()
    if (!ch) return 'no voice channel'
    const guild = ch.info?.guild_id ? this.GuildStore?.getGuild?.(ch.info.guild_id) : null
    return ch.info?.name ? `${guild ? '#' : ''}${ch.info.name}${guild ? ` · ${guild.name}` : ''}` : 'a call'
  }

  members() {
    const ch = this.channel()
    if (!ch) return []
    return Object.keys(this.VoiceStateStore.getVoiceStatesForChannel?.(ch.id) ?? {}).map(userId => ({
      userId,
      name: this.nameOf(userId, ch.info?.guild_id) || userId,
      talking: this.live.get(userId) === true,
    }))
  }

  usernameOf(userId) {
    const u = this.UserStore.getUser?.(userId)
    return u ? (u.discriminator && u.discriminator !== '0' ? `${u.username}#${u.discriminator}` : u.username ?? '') : ''
  }

  nameOf(userId, guildId) {
    const nick = guildId ? this.GuildMemberStore?.getNick?.(guildId, userId) : null
    const u = this.UserStore.getUser?.(userId)
    return nick || u?.globalName || u?.global_name || u?.username || ''
  }

  inChannel(userId, ch) {
    const states = this.VoiceStateStore.getVoiceStatesForChannel?.(ch.id) ?? {}
    return Object.prototype.hasOwnProperty.call(states, userId)
  }

  onSpeaking(e) {
    if (!e?.userId) return
    if (e.context && e.context !== 'default') return // stream audio and other contexts are not the call
    const ch = this.channel()
    if (!ch || !this.inChannel(e.userId, ch)) return
    // 1 = voice; 2 = soundshare (an app's audio) is not a person talking
    const on = ((e.speakingFlags ?? (e.speaking ? 1 : 0)) & 1) !== 0
    if ((this.live.get(e.userId) ?? false) !== on) {
      this.live.set(e.userId, on)
      const name = this.nameOf(e.userId, ch.info?.guild_id)
      if (!this.recording) {
        this.counts.held++
        this.note('held', `${on ? 'start' : 'stop '} ${name}`)
      }
    }
    if (!this.recording) return
    if ((this.speaking.get(e.userId) ?? false) === on) return
    this.speaking.set(e.userId, on)
    this.queue.push({ kind: on ? 'start' : 'stop', userId: String(e.userId), name: this.nameOf(e.userId, ch.info?.guild_id), username: this.usernameOf(e.userId), at: Date.now() })
    this.flush()
  }

  /** Who is already mid-sentence when the recording starts. */
  sendTalkingNow() {
    const ch = this.channel()
    if (!ch || !this.SpeakingStore?.isSpeaking) return
    for (const userId of Object.keys(this.VoiceStateStore.getVoiceStatesForChannel?.(ch.id) ?? {})) {
      let on = false
      try {
        on = this.SpeakingStore.isSpeaking(userId) === true
      } catch {}
      if (!on || this.speaking.get(userId)) continue
      this.speaking.set(userId, true)
      this.queue.push({ kind: 'start', userId: String(userId), name: this.nameOf(userId, ch.info?.guild_id), username: this.usernameOf(userId), at: Date.now() })
    }
    this.flush()
  }

  onVoiceStates() {
    setTimeout(() => {
      if (this.recording) this.sendMembers()
      this.redraw()
    }, 300)
  }

  sendMembers() {
    const ch = this.channel()
    if (!ch) return
    const ids = Object.keys(this.VoiceStateStore.getVoiceStatesForChannel?.(ch.id) ?? {})
    const members = ids.map(userId => ({ userId, name: this.nameOf(userId, ch.info?.guild_id), username: this.usernameOf(userId) }))
    const key = members.map(m => `${m.userId}:${m.name}:${m.username}`).sort().join('|')
    if (key === this.membersKey) return
    this.membersKey = key
    this.queue.push(null) // a members-only post rides with the next flush
    const guild = ch.info?.guild_id ? this.GuildStore?.getGuild?.(ch.info.guild_id) : null
    // a group call has no guild: its own name, or who is in it
    const channel = ch.info?.name || (guild ? '' : members.map(m => m.name).filter(Boolean).slice(0, 3).join(', '))
    this.pendingMembers = { members, channel, channelId: String(ch.id), server: guild?.name ?? (ch.info?.guild_id ? '' : 'Group call'), serverId: String(ch.info?.guild_id ?? '') }
    this.flush()
  }

  async flush() {
    if (this.flushing) return
    this.flushing = true
    try {
      while (this.queue.length > 0 && this.recording) {
        const events = this.queue.splice(0).filter(Boolean)
        const body = { self: String(this.UserStore.getCurrentUser?.()?.id ?? ''), events }
        if (this.pendingMembers) {
          Object.assign(body, this.pendingMembers)
          this.pendingMembers = null
        }
        const r = await this.call('POST', '/events', body)
        const ok = r.status === 200
        if (r.status === 409) this.recording = false
        for (const ev of events) {
          this.counts[ok ? 'sent' : 'refused']++
          this.note(ok ? 'sent' : 'refused', `${ev.kind === 'start' ? 'start' : 'stop '} ${ev.name}`)
        }
        if (!ok && events.length === 0) this.note('refused', 'member list')
      }
    } finally {
      this.flushing = false
      if (!this.recording) this.queue = []
    }
  }

  // ------------------------------------------------------------ the hotkey
  onKey(e) {
    if (!(e.ctrlKey && e.shiftKey && !e.altKey && (e.key === 'F' || e.key === 'f'))) return
    e.preventDefault()
    e.stopPropagation()
    this.override = !this.isShown()
    this.redraw()
  }

  isShown() {
    if (this.override !== null) return this.override
    return this.settings.autoShow && this.channel() !== null
  }

  // ------------------------------------------------------------ drawing (widget + panel), once a frame at most
  redraw() {
    if (this.frame) return
    this.frame = requestAnimationFrame(() => {
      this.frame = null
      this.drawWidget()
      this.refreshPanel?.()
    })
  }

  el(tag, style, text) {
    const n = document.createElement(tag)
    if (style) n.style.cssText = style
    if (text !== undefined) n.textContent = text // names are text, never markup
    return n
  }

  dot(color, size = 8, glow = false) {
    return this.el('span', `display:inline-block;flex:none;width:${size}px;height:${size}px;border-radius:50%;background:${color};${glow ? `box-shadow:0 0 6px ${color};` : ''}`)
  }

  drawWidget() {
    if (!this.settings || !this.subscribed) return
    if (!this.isShown()) {
      if (this.widget) this.widget.style.display = 'none'
      return
    }
    if (!this.widget) {
      this.widget = this.el('div', 'position:fixed;z-index:1001;user-select:none;font-family:var(--font-primary, sans-serif);font-size:12px;line-height:1.35;color:var(--text-normal, #dbdee1);')
      this.widget.id = 'forge-speakers-widget'
      document.body.appendChild(this.widget)
      this.drag(this.widget)
    }
    const w = this.widget
    w.style.display = 'block'
    const x = this.settings.x ?? Math.max(8, window.innerWidth - 240)
    w.style.left = `${Math.min(Math.max(0, x), window.innerWidth - 24)}px`
    w.style.top = `${Math.min(Math.max(0, this.settings.y), window.innerHeight - 24)}px`
    w.replaceChildren()
    const light = COLOR[this.state]
    if (this.settings.collapsed) {
      const anyone = [...this.live.values()].some(Boolean)
      const d = this.el('div', `width:18px;height:18px;border-radius:50%;cursor:grab;background:${light};border:2px solid ${anyone ? COLOR.talk : 'var(--background-floating, #111214)'};box-shadow:0 2px 8px rgba(0,0,0,.4);`)
      d.title = `ForgeSpeakers: ${STATE_TEXT[this.state]} (click to open, ${HOTKEY} to hide)`
      d.dataset.click = 'expand'
      w.appendChild(d)
      return
    }
    const box = this.el('div', 'width:210px;background:var(--background-floating, #111214);border:1px solid var(--border-subtle, rgba(255,255,255,.08));border-radius:8px;box-shadow:var(--elevation-high, 0 8px 16px rgba(0,0,0,.24));overflow:hidden;')
    const bar = this.el('div', 'display:flex;align-items:center;gap:6px;padding:6px 8px;cursor:grab;background:var(--background-secondary-alt, rgba(255,255,255,.03));')
    bar.appendChild(this.dot(light, 9, this.state === 'recording'))
    bar.appendChild(this.el('span', 'flex:1;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;', STATE_TEXT[this.state]))
    const btn = (label, title, click) => {
      const b = this.el('span', 'cursor:pointer;opacity:.7;padding:0 3px;', label)
      b.title = title
      b.dataset.click = click
      return b
    }
    bar.appendChild(btn('–', 'Collapse to a dot', 'collapse'))
    bar.appendChild(btn('×', `Hide (${HOTKEY} brings it back)`, 'hide'))
    box.appendChild(bar)
    const body = this.el('div', 'padding:6px 8px;display:flex;flex-direction:column;gap:3px;')
    body.appendChild(this.el('div', 'opacity:.6;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;', this.channelLabel()))
    const people = this.members()
    if (people.length === 0) body.appendChild(this.el('div', 'opacity:.6;', 'Nobody here yet'))
    for (const m of people.slice(0, 12)) {
      const row = this.el('div', 'display:flex;align-items:center;gap:6px;')
      row.appendChild(this.dot(m.talking ? COLOR.talk : COLOR.quiet, 8, m.talking))
      row.appendChild(this.el('span', `white-space:nowrap;overflow:hidden;text-overflow:ellipsis;${m.talking ? 'font-weight:600;' : 'opacity:.85;'}`, m.name))
      body.appendChild(row)
    }
    if (people.length > 12) body.appendChild(this.el('div', 'opacity:.6;', `+${people.length - 12} more`))
    const recent = this.log.filter(l => l.kind !== 'info').slice(-4)
    if (recent.length > 0) {
      const ev = this.el('div', 'margin-top:4px;padding-top:4px;border-top:1px solid var(--border-subtle, rgba(255,255,255,.08));font-family:var(--font-code, monospace);font-size:10.5px;opacity:.75;')
      for (const l of recent) ev.appendChild(this.el('div', `white-space:nowrap;overflow:hidden;text-overflow:ellipsis;${l.kind === 'refused' ? 'color:#f23f43;' : ''}`, `${l.at} ${l.text}${l.kind === 'held' ? ' ·' : ''}`))
      body.appendChild(ev)
    }
    box.appendChild(body)
    w.appendChild(box)
  }

  /** Drag by anything but a button; a press that doesn't move is a click. */
  drag(w) {
    w.addEventListener('mousedown', e => {
      if (e.button !== 0) return
      const sx = e.clientX
      const sy = e.clientY
      const ox = w.offsetLeft
      const oy = w.offsetTop
      const click = e.target?.dataset?.click
      let moved = false
      const move = ev => {
        if (!moved && Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) < 4) return
        moved = true
        w.style.left = `${Math.min(Math.max(0, ox + ev.clientX - sx), window.innerWidth - 24)}px`
        w.style.top = `${Math.min(Math.max(0, oy + ev.clientY - sy), window.innerHeight - 24)}px`
      }
      const up = () => {
        document.removeEventListener('mousemove', move, true)
        document.removeEventListener('mouseup', up, true)
        if (moved) {
          this.settings.x = w.offsetLeft
          this.settings.y = w.offsetTop
        } else if (click === 'expand') this.settings.collapsed = false
        else if (click === 'collapse') this.settings.collapsed = true
        else if (click === 'hide') this.override = false
        else return
        this.save()
        this.redraw()
      }
      document.addEventListener('mousemove', move, true)
      document.addEventListener('mouseup', up, true)
      e.preventDefault()
    })
  }

  // ------------------------------------------------------------ settings panel: the full view
  getSettingsPanel() {
    const root = this.el('div', 'color:var(--text-normal);font-size:14px;line-height:1.5;display:flex;flex-direction:column;gap:12px;padding:4px 0;')
    const status = this.el('div', 'display:flex;flex-direction:column;gap:2px;')
    const people = this.el('div', 'display:flex;flex-wrap:wrap;gap:6px 14px;')
    const counts = this.el('div', 'opacity:.75;font-size:13px;')
    const logBox = this.el('div', 'height:220px;overflow-y:auto;background:var(--background-secondary, rgba(0,0,0,.2));border-radius:6px;padding:6px 8px;font-family:var(--font-code, monospace);font-size:12px;')
    const toggle = (label, key, after) => {
      const row = this.el('label', 'display:flex;align-items:center;gap:8px;cursor:pointer;')
      const box = document.createElement('input')
      box.type = 'checkbox'
      box.checked = this.settings[key]
      box.onchange = () => {
        this.settings[key] = box.checked
        this.save()
        after?.()
        this.redraw()
      }
      row.append(box, this.el('span', '', label))
      return row
    }
    const showNow = this.el('button', 'align-self:flex-start;padding:4px 10px;border-radius:4px;border:none;cursor:pointer;background:var(--button-secondary-background, #4e5058);color:var(--text-normal, #fff);', `Show / hide the widget now (${HOTKEY})`)
    showNow.onclick = () => {
      this.override = !this.isShown()
      this.redraw()
    }
    root.append(
      status,
      this.el('div', 'font-weight:600;', 'In your voice channel'),
      people,
      counts,
      toggle(`Show the widget automatically in voice channels (${HOTKEY} shows or hides it any time)`, 'autoShow', () => (this.override = null)),
      toggle('Debug console logging ([ForgeSpeakers] lines in the console)', 'debug'),
      showNow,
      this.el('div', 'font-weight:600;', `Events (last ${LOG_MAX})`),
      logBox,
      this.el('div', 'opacity:.6;font-size:12px;', 'Everything here stays in Discord. Only while The Transcriber records are speaking changes sent, to 127.0.0.1 on this PC.'),
    )
    let shown = -1
    const draw = () => {
      status.replaceChildren()
      const line = (k, v, color) => {
        const r = this.el('div', 'display:flex;align-items:center;gap:8px;')
        if (color) r.appendChild(this.dot(color, 9))
        r.append(this.el('span', 'opacity:.7;min-width:120px;', k), this.el('span', 'font-weight:600;', v))
        status.appendChild(r)
      }
      line('Transcriber link', this.state === 'no-helper' || this.state === 'idle' ? 'not reachable' : 'connected', this.state === 'no-helper' || this.state === 'idle' ? COLOR['no-helper'] : COLOR.linked)
      line('Recording', this.recording ? 'yes' : 'no', this.recording ? COLOR.recording : COLOR.quiet)
      line('Voice channel', this.channelLabel())
      people.replaceChildren()
      const ms = this.members()
      if (ms.length === 0) people.appendChild(this.el('span', 'opacity:.6;', 'Not in a voice channel'))
      for (const m of ms) {
        const r = this.el('span', 'display:inline-flex;align-items:center;gap:6px;')
        r.append(this.dot(m.talking ? COLOR.talk : COLOR.quiet, 9, m.talking), this.el('span', m.talking ? 'font-weight:600;' : '', m.name))
        people.appendChild(r)
      }
      counts.textContent = `Sent ${this.counts.sent} · refused ${this.counts.refused} · seen while not recording ${this.counts.held}`
      if (shown !== this.log.length || this.log.length === LOG_MAX) {
        const atEnd = logBox.scrollTop + logBox.clientHeight >= logBox.scrollHeight - 8
        logBox.replaceChildren(
          ...this.log.map(l =>
            this.el('div', l.kind === 'refused' ? 'color:#f23f43;' : l.kind === 'info' ? 'opacity:.6;' : l.kind === 'held' ? 'opacity:.8;' : '', `${l.at} ${l.text}${l.kind === 'held' ? '  (not recording)' : l.kind === 'refused' ? '  (refused)' : ''}`),
          ),
        )
        shown = this.log.length
        if (atEnd) logBox.scrollTop = logBox.scrollHeight
      }
    }
    let seen = false
    // the panel is attached after this returns: stop refreshing only once it has come and gone
    this.refreshPanel = () => {
      if (root.isConnected) {
        seen = true
        draw()
      } else if (seen) this.refreshPanel = null
    }
    draw()
    requestAnimationFrame(() => (logBox.scrollTop = logBox.scrollHeight))
    return root
  }
}
