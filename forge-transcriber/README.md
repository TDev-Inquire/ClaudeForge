# forge-transcriber: The Transcriber

A meeting transcriber inside Claude Code that runs entirely on your own PC. It listens to your
microphone and/or what your computer plays (Teams, Zoom, Meet in a browser), writes a live
transcript with timestamps, tells speakers apart, and writes notes with decisions and action items
using a local model. No audio or text leaves the PC unless you press the button that says it
sends to Claude.

## Use it responsibly

The Transcriber records people, so read this before your first meeting.

- **Tell people before you record.** The computer-audio side captures everyone else on the call. Recording
  laws differ by place: many US states, and most of Europe in practice, need everyone on the call to agree,
  and many workplaces ban recording outright. Getting that consent is up to you.
- **Names from the screen** (on by default) takes one screenshot of all your monitors at Start to find the
  call window, reads the names with Windows OCR on your PC, then deletes it. Anything on your screens is in
  that capture for a moment. Turn it off with `/transcribe screen off` or in *Recording options*.
- **Remember voices** (off by default) keeps a voice fingerprint for each named person. Some laws treat a
  voiceprint as biometric data that needs the person's written consent first (for example Illinois' BIPA,
  Texas, Washington, and the EU's GDPR). Only turn it on for people who agreed. `/transcribe forget` erases
  every saved voice, and `/transcribe voices off` stops saving new ones.
- **Discord and meeting-app name finding are optional.** Transcription and You / Them labels work with
  neither. The Discord part needs the separate forge-discord plugin, which has its own risks.
- **Read a transcript before you send it to Claude.** It holds whatever anyone said, and someone could say
  instructions aimed at an AI. Claude treats the transcript as text to work on, but check it first.
- **Erase everything:** stop The Transcriber, then delete `%USERPROFILE%\.claudeforge\transcriber` and any
  `.md` files you saved.

## Where it lives

A mod can't add an entry to the desktop app's left sidebar (next to Projects, Artifacts, Scheduled):
the mod API has no surface there. So The Transcriber is:

- **`/transcribe`**: opens The Transcriber pane beside the chat.
- **📝 Transcriber chip** in the band above the prompt: opens it. While recording, the chip shows the time
  and Pause / Stop. `/transcribe chip off` hides the chip while idle.

## Using it

1. `/transcribe`. Pick **You (microphone)** and/or **Them (system audio)**: "Default output" captures
   whatever you hear (WASAPI loopback), so the other side of a call is transcribed too.
2. **Recording:** *Transcript only* (the default: audio is never written anywhere) or *Also keep the audio*
   (a WAV per source, in the private working folder `%USERPROFILE%\.claudeforge\transcriber\work`, never in Documents, which OneDrive often syncs).
3. **Start**, **Pause** / **Resume**, **Stop**. Text appears a second or two after each phrase.
4. When it stops, local notes are written (Summary, Decisions, Action items, Open questions) if
   *When it stops* says so; **Local summary + action items** runs them any time.

Actions: **Copy all**, **Copy selection** (select text in the pane first), **Save .md**
(`Documents\Transcripts\meeting-YYYY-MM-DD-HHMM.md`), **New chat on this** (saves, then puts a starter
prompt on your clipboard: click **+ New** and paste), **Put in prompt** (fills this chat's box, not
sent), and **Send to Claude ↗ (leaves this PC)**, which needs a second press and is the only thing that
sends the transcript anywhere.

## Speakers

- Without the speaker model: **You** (microphone) and **Them** (computer audio). If you use speakers
  rather than headphones, the mic's copy of the other side is recognized and dropped.
- With it (**Install speaker separation**, or `/transcribe setup`: one 26 MB file, WeSpeaker ResNet34 from
  the sherpa-onnx project, run on the CPU): **Speaker 1, 2, 3…**, told apart by voice.

**Names found for you (while transcribing only):**

- **Names from the screen** (on by default; *Recording options*): at Start, one screenshot of all your
  monitors finds the call window (Discord, Teams, Zoom, Meet, Slack…) and reads its names with Windows OCR.
  The screenshot is deleted at once, unless *Window capture* is set to kept.
- **Discord, live (best)**: with the **ForgeSpeakers** BetterDiscord plugin on, Discord itself tells the
  Transcriber who starts and stops talking in your voice channel, and each computer-audio phrase is labelled
  with that person's name. The pane shows *✓ Discord speakers: live via plugin*. The plugin talks only to the
  helper on 127.0.0.1, with a token from `%USERPROFILE%\.claudeforge\transcriber\discord-bridge.json`
  (new each time the helper starts, deleted when it stops), and sends nothing unless a recording is running.
  Install it with the separate **forge-discord** plugin: `claude plugin install forge-discord@claudeforge`,
  then run `/discord-setup` (guided and checked; it explains the risks first). Speaker events carry Discord user IDs.
- **Seeing it live**: in Discord, a small widget (Ctrl+Shift+F, drag it anywhere, – collapses it to a dot)
  shows the link, who in your voice channel is talking, and the last events; the plugin's settings panel
  has the full view, counters, a 200-event log and a debug-console switch. In Claude, the pane's
  **Live speakers** card shows who is talking now and the last events; while recording they also go to
  `…-speakers.log` in the private working folder (`%USERPROFILE%\.claudeforge\transcriber\work`), deleted on Clear unless you set it to be kept.
- **Discord, without the plugin**: if the call is in Discord, the Discord window alone is then watched for the green
  *speaking* ring, one frame a second and only while someone is talking. The name lit at a moment goes
  to the voice speaking then; after two or more agreeing moments the voice gets that name (marked as
  automatic, and a name you pick always wins). The pane and the chip show **📷** while this runs; frames
  stay in memory and are dropped right away. Discord must be open (it can be behind other windows, not
  minimized).
- **Names from my calendar** (button, or set *At Start*): asks your connected Google Calendar and
  Microsoft 365 connectors for the meeting on now and adds its attendees as name choices. Only the
  calendar request goes to those services; nothing about the recording does.

**Who is who:** each speaker shows its first words and a **▶ Sample** button (its first few seconds,
kept in memory only). Pick a name for each:

- **Read names from the meeting window**: pick the Teams/Zoom/Meet window (open its participants list
  first). It's captured and read with Windows' built-in OCR, and the capture is deleted right after, unless you
  switch *Window capture* to kept.
- If that fails: paste the path of a screenshot (Win+Shift+S, then save it), or type the names.
- Someone who said "Hi, I'm Priya" is suggested as *Priya (introduced themselves)*.
- **Remember voices** (off by default): when on, a voice fingerprint and the name you gave it are kept
  in `%USERPROFILE%\.claudeforge\transcriber\voices.json`, and the next meeting names that voice by itself.
  No audio is stored. **Forget voices** deletes the file.

## Setup

The Transcriber uses forge-voice's local speech engine (Python environment and Whisper large-v3-turbo
in `%USERPROFILE%\.claudeforge\voice`); run `/talk setup` once if forge-voice isn't set up. Local notes use
[Ollama](https://ollama.com) if it's running (lightest installed model first; set another with
`/transcribe model <name>`); the model unloads 30 s after it finishes.

## Commands

`/transcribe [open|start|pause|resume|stop|save|copy|summary|clear|status|setup|names [<picture>]|screen on|off|calendar [on|off]|audio on|off|voices on|off|forget|chip on|off|lang <code>|auto|model <name>|auto|folder <path>|quit]`

`quit` stops the helper and frees the GPU; the transcript stays in the session until **Clear**.

## Privacy

- Audio is held in memory only while a phrase is transcribed, unless you chose to keep the recording.
- The Whisper model loads with network access off (`HF_HUB_OFFLINE`); notes come from Ollama on `127.0.0.1`.
- The transcript lives in this session's memory until you save it or clear it.
- Screenshots are taken only while transcribing, shown by 📷, and deleted after reading.
- The only ways text leaves the PC are **Send to Claude ↗** (two presses), or you pasting or sending a
  prompt yourself.

## Files

```
hooks/register.tsx            the mod: /transcribe, the pane, the chip
hooks/transcript.ts           transcript logic (labels, echo removal, export, name finding)
helper/transcriber_helper.py  capture, phrases, Whisper, speakers, Ollama notes
helper/wasapi.py              microphone and loopback capture (WASAPI via comtypes)
helper/speakers.py            speaker embeddings, clustering, the opt-in voice book
helper/names.ps1              meeting-window and all-monitor capture + Windows OCR
helper/discord_watch.py       who is speaking in Discord (green ring, 1 frame/s while talking; fallback)
helper/discord_bridge.py      127.0.0.1 endpoint the ForgeSpeakers plugin posts speaking changes to
helper/setup-speakers.ps1     one-time speaker-model download
tests/transcript.test.tsx     tests (made-up text only)
```

## Where files go

- **Working files** (kept audio, the speaker log, kept screen captures, the autosaved `recovery.json`) live in
  `%USERPROFILE%\.claudeforge\transcriber`, outside Documents. Only **Save .md** writes to your save folder
  (`/transcribe folder <path>`, by default `Documents\Transcripts`); the pane warns when that folder is under a
  OneDrive root, since OneDrive uploads it.
- **Summaries** use local Ollama models only. Ollama cloud models (`…-cloud`, `:cloud`, or any model Ollama reports
  as remote) are never listed or used, and `/transcribe model` refuses them.
- **Downloads** are pinned: the speaker model is checked against its SHA-256 before it is used.
- Screen captures that a crash left in `%TEMP%` (`tx-*`) are deleted the next time the helper starts.

