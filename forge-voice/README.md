# forge-voice

Hands-free voice mode for Claude Code on Windows. Talk to Claude, hear the replies, and cut in by
talking over it, like voice mode in ChatGPT or Gemini. Everything runs on your own PC: Whisper
turns your speech into text on the GPU and Kokoro speaks the replies. No audio leaves your machine
and there's no API key.

## What it does

- **Open-mic conversation.** Once it's on, just talk. When you stop for about 0.7 s, your words
  are sent to Claude as your message, and Claude's reply is read aloud sentence by sentence as it
  streams in.
- **Barge-in.** Talk over Claude and it stops speaking. Say "stop", "wait" or "never mind" and it
  goes quiet and cancels the running turn. Anything else you say while Claude is working joins
  the running task without killing it.
- **Talk from anywhere.** The mic works whether or not the Claude window is in front.
  **Ctrl+Alt+V** mutes or unmutes it from any app; a short chime tells you which.
- **Ducking.** While you or Claude talk, other apps (music, videos) drop to 20% of their volume
  and come back afterwards. If the helper ever crashes, the volumes are put back on its next start.
- **Echo filter (optional).** This filters Claude's own voice out of the mic, so you can interrupt
  it on speakers without headphones. It's off by default because it can clip the first part of
  your words while Claude is talking. What you hear doesn't change.
- **Spoken style.** While voice mode is on, Claude is asked to open each reply with a short spoken
  answer. Code blocks and tables stay on screen and aren't read out, and long replies stop after
  about 200 words with "The rest is on screen."

**Starting it:** press **🎙 Talk** in the bar above the prompt (inside nightforge's ⚙ bar when that
theme mod is on, or a small row of its own otherwise), or type `/talk`. While it runs, a row above
the prompt shows the state (Listening, Hearing you, Thinking, Speaking), the last thing it heard,
and buttons for Mute, Ducking, Echo filter and Stop.

**Voice:** Kokoro, with sentences already waiting joined into one phrase so the intonation flows
across them, even pauses, no clicks, and written forms read naturally ("e.g." as "for example", a
file path as its file name, "->" as "to"). Blends work too: `/talk voice af_heart+af_bella`, or
weighted, `af_heart:0.7+am_michael:0.3`.

## What it touches

- **Your microphone, while voice mode is on.** It listens all the time so you can talk without pressing a
  key. Type `/talk` again to stop it, or `/talk mute` to mute. Audio is transcribed in memory and never saved to disk.
- **One global hotkey**, claimed with Windows' standard `RegisterHotKey`. Windows tells it only when that one
  key combination is pressed; it never sees any other key you type.
- **Other apps' volume.** It lowers them while Claude speaks and puts them back after, and on any exit (`/talk duck off` stops this).
- **The network only during one-time setup**, to download the Whisper and Kokoro models and Python packages
  from their publishers (pinned, hash-checked; see THIRD-PARTY.md). At run time the models load offline.

## Safety guards

- **One helper per PC:** a second session's `/talk` says voice is already running elsewhere
  instead of loading the models twice.
- **Exits with Claude Code:** the helper exits when the Claude Code process that started it ends,
  when its pipe closes, or on a reload, so it never lingers holding the GPU and mic.
- **Memory ceiling:** it stops itself and says so if it ever passes 6 GB of RAM (normal is about
  2 GB). Its queues are size-limited, and ducked volumes are restored on any exit.

- **Echoes are dropped:** a transcript that mostly repeats what Claude just said (its own voice coming
  back through the mic) is ignored instead of being sent as your words. Claude is also asked to
  confirm out loud before acting on a spoken request to delete, overwrite, send or publish.
- **No planted programs:** `cmd.exe` and PowerShell are run by their full Windows paths, every
  process starts in the mod's own folder, and Python always runs isolated (`-I`), so a
  `cmd.exe`, `json.py` or `pip` dropped into a project folder can't be picked up.

## Setup (one time)

Needs Windows 10/11 and Python 3.10 or newer. An NVIDIA GPU makes speech recognition near
instant; without one it falls back to a smaller CPU model.

```
/talk setup
```

This creates a private Python environment and downloads the models (about 3.5 GB) into
`%USERPROFILE%\.claudeforge\voice`. You can also run `helper\setup.ps1` yourself.

Setup is the only time forge-voice uses the network, and every download is pinned:
- **Python packages:** exact versions with SHA-256 hashes, installed with
  `pip --require-hashes` from `helper/requirements.lock`.
- **Kokoro voice:** its SHA-256 is checked before it's installed.
- **Whisper models:** fixed Hugging Face revisions, with every file's SHA-256 checked.

After setup nothing leaves the PC: the helper loads every model from disk with Hugging Face's
offline mode on.

## Commands

| Command | What it does |
|---|---|
| `/talk` | start or stop voice mode |
| `/talk mute`, `/talk unmute` | the mic (same as the hotkey) |
| `/talk duck on`, `off`, `30%` | ducking of other apps, and how low they go |
| `/talk echo on`, `off` | echo filter |
| `/talk voice am_michael` | Kokoro voice (`af_heart`, `af_bella`, `af_nicole`, `am_michael`, `bf_emma`, `bm_george` and more) or a blend `af_heart+af_bella` |
| `/talk speed 1.1` | speaking speed, 0.5 to 2 (default 1.0) |
| `/talk hotkey ctrl+alt+v` | global mute hotkey |
| `/talk autostart on` | start voice with every new session |
| `/talk status` | current settings |

(`/voice` is taken by Claude Code's own built-in dictation, so this mod uses `/talk`.)

## How it fits with the Claude desktop app's own voice features

The desktop app has dictation, read-aloud and cloud voice calls. This mod doesn't replace them. It
adds an always-on, fully local loop for Code sessions, plus ducking, a global hotkey and voice
tuning of Claude's replies, none of which the built-in features do.

## Files

```
hooks/register.tsx      the mod: /talk, the status row, turn hooks that speak replies
helper/voice_helper.py  host helper: mic, voice detection, Whisper, Kokoro, ducking, hotkey
helper/setup.ps1        one-time install
helper/requirements.txt
types/index.d.ts        the mod's state contract
```
