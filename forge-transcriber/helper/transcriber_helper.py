"""The Transcriber host helper.

Captures a microphone and/or an output device's loopback (WASAPI), cuts the
audio into phrases with voice activity detection, and turns each phrase into
text with faster-whisper on the GPU. It shares forge-voice's Python
environment and Whisper model (%USERPROFILE%\\.claudeforge\\voice).

Privacy: audio lives only in memory and is dropped once transcribed, unless
the person chose to keep the recording (then a WAV per source goes where they
were told). Each speaker's first few seconds stay in memory so the person can
hear who is who; they go with the helper. The Whisper model loads with network
access off. The one network call is the optional local summary, to Ollama on
127.0.0.1 and nowhere else.

Talks to the mod over stdin/stdout, one JSON object per line.

Commands in:
  {"cmd":"devices"}
  {"cmd":"start","mic":"<id>|default|","loop":"<id>|default|","keep_audio":"<folder\\base>|","voices":true|false}
  {"cmd":"play","speaker":"S2"}           play that speaker's first seconds
  {"cmd":"remember","speaker":"S2","name":"..."}   (only when voices are on)
  {"cmd":"forget_voices"} {"cmd":"reset_speakers"}
  {"cmd":"watch","hwnd":123}  {"cmd":"unwatch"}  watch a Discord window for who is speaking
  {"cmd":"pause"} {"cmd":"resume"} {"cmd":"stop"}
  {"cmd":"summarize","text":"...","model":"<ollama model>|auto"}
  {"cmd":"cancel_summary"}
  {"cmd":"quit"}

Events out:
  devices, loading, ready, state, tick, segment, speaker, audio_saved, remembered, active, watching,
  discord_link {on}, discord {kind,t,userId,name,isSelf}, discord_members {names,channel,me}
  (from the ForgeSpeakers BetterDiscord plugin via discord_bridge, 127.0.0.1 only),
  summary_chunk, summary_done, error, log
"""

import argparse
import glob
import json
import os
import queue
import re
import sys
import threading
import time
import urllib.request

# The Whisper model must never be fetched or checked online from here.
os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"

import numpy as np  # noqa: E402

import discord_bridge  # noqa: E402
import discord_sync  # noqa: E402
import discord_watch  # noqa: E402
import speakers as spk  # noqa: E402
import wasapi  # noqa: E402

RATE = 16000
FRAME = 160  # 10 ms
OLLAMA = "http://127.0.0.1:11434"
# Lightest capable model first: a large model beside Whisper can starve the GPU.
SUMMARY_MODELS = ["gemma3n:latest", "gemma3n:e4b", "gemma3:12b", "llama3.1:8b", "qwen2.5:14b",
                  "gpt-oss:20b", "gemma3:27b"]
TX_HOME = os.path.join(os.environ.get("USERPROFILE", ""), ".claudeforge", "transcriber")

_out = threading.Lock()


def emit(ev, **fields):
    fields["ev"] = ev
    with _out:
        sys.stdout.write(json.dumps(fields, ensure_ascii=False) + "\n")
        sys.stdout.flush()


def log(msg):
    emit("log", text=str(msg))


def documents_dir():
    buf = __import__("ctypes").create_unicode_buffer(260)
    # CSIDL_PERSONAL: the Documents folder, wherever OneDrive or policy moved it
    if __import__("ctypes").windll.shell32.SHGetFolderPathW(None, 5, None, 0, buf) == 0:
        return buf.value
    return os.path.join(os.environ.get("USERPROFILE", ""), "Documents")


def onedrive_roots():
    """The folders OneDrive syncs, so the pane can warn before a transcript is saved into one."""
    roots = {os.environ.get(k, "") for k in ("OneDrive", "OneDriveConsumer", "OneDriveCommercial")}
    return sorted(r.rstrip("\\") for r in roots if r)


# a phrase is at most 15 s of float32 audio (about 1 MB): 600 waiting caps memory near 600 MB
PHRASE_CAP = 600
BACKLOG_WARN = 30

TEMP_PREFIXES = ("tx-frame-", "tx-ocr-", "tx-screen-", "tx-names-")


def sweep_temp(min_age=60.0):
    """Screen captures a crash left in %TEMP%: they may show a meeting window, so they go."""
    import tempfile
    now = time.time()
    for prefix in TEMP_PREFIXES:
        for path in glob.glob(os.path.join(tempfile.gettempdir(), prefix + "*")):
            try:
                if now - os.path.getmtime(path) >= min_age:
                    os.remove(path)
            except OSError:
                pass


# ---------------------------------------------------------------- clock


class Clock:
    """Recording time: runs while recording, holds while paused."""

    def __init__(self):
        self.base = 0.0
        self.since = None
        self.lock = threading.Lock()

    def start(self):
        with self.lock:
            if self.since is None:
                self.since = time.monotonic()

    def hold(self):
        with self.lock:
            if self.since is not None:
                self.base += time.monotonic() - self.since
                self.since = None

    def now(self):
        with self.lock:
            return self.base + (time.monotonic() - self.since if self.since is not None else 0.0)


# ---------------------------------------------------------------- whisper


HALLUCINATIONS = re.compile(
    r"^(thank you\.?|thanks for watching!?|thank you for watching\.?|you|bye\.?|\.+|okay\.?|"
    r"um+\.?|uh+\.?|so\.?|\[.*\]|\(.*\)|♪.*)$", re.I)


class Recognizer:
    def __init__(self, models_dir, language):
        for d in glob.glob(os.path.join(sys.prefix, "Lib", "site-packages", "nvidia", "*", "bin")):
            os.add_dll_directory(d)
            os.environ["PATH"] = d + os.pathsep + os.environ.get("PATH", "")
        from faster_whisper import WhisperModel
        root = os.path.join(models_dir, "whisper")
        self.language = None if language in ("", "auto") else language
        self.device = "cuda"
        try:
            self.model = WhisperModel("large-v3-turbo", device="cuda", compute_type="float16",
                                      download_root=root, local_files_only=True)
            self.model.transcribe(np.zeros(RATE, dtype=np.float32), language="en")
        except Exception as ex:  # noqa: BLE001
            log(f"GPU Whisper unavailable ({ex}); trying CPU")
            self.device = "cpu"
            self.model = WhisperModel("large-v3-turbo", device="cpu", compute_type="int8",
                                      download_root=root, local_files_only=True)

    def transcribe(self, audio, prompt):
        segments, _info = self.model.transcribe(
            audio, language=self.language, beam_size=3, vad_filter=False,
            condition_on_previous_text=False, without_timestamps=True,
            initial_prompt=prompt or None)
        words = []
        for s in segments:
            if s.no_speech_prob > 0.6 and s.avg_logprob < -0.8:
                continue
            words.append(s.text.strip())
        return " ".join(w for w in words if w).strip()


# ---------------------------------------------------------------- phrases


class Phraser:
    """One source's audio -> phrases. A phrase ends after ~0.6 s of quiet, or
    at 15 s so long monologues still show up live."""

    def __init__(self, source, clock, out_queue, levels):
        import webrtcvad
        self.vad = webrtcvad.Vad(2)
        self.source = source
        self.clock = clock
        self.out = out_queue
        self.levels = levels
        self.buf = np.zeros(0, dtype=np.float32)
        self.pre = []
        self.hist = []
        self.speech = None
        self.t0 = 0.0
        self.silence = 0
        self.noise = 0.003
        self.recording = False
        self.lock = threading.Lock()
        self.on_frame = None   # (t, voiced) per frame, for lining Discord up with this audio

    def feed(self, samples):
        with self.lock:
            if not self.recording:
                return
            self.buf = np.concatenate([self.buf, samples])
            n = len(self.buf) // FRAME
            frames, self.buf = self.buf[: n * FRAME].reshape(n, FRAME), self.buf[n * FRAME:]
            for f in frames:
                self._frame(f)

    def _frame(self, f):
        rms = float(np.sqrt(np.mean(f * f)))
        self.levels[self.source] = max(self.levels.get(self.source, 0.0), rms)
        pcm = (np.clip(f, -1, 1) * 32767).astype(np.int16).tobytes()
        voiced = self.vad.is_speech(pcm, RATE) and rms > max(self.noise * 2.5, 0.004)
        if self.on_frame is not None:
            self.on_frame(self.clock.now(), voiced)
        if not voiced and self.speech is None:
            self.noise = 0.995 * self.noise + 0.005 * max(rms, 0.0005)
        self.hist.append(voiced)
        if len(self.hist) > 30:
            self.hist.pop(0)
        if self.speech is None:
            self.pre.append(f)
            if len(self.pre) > 30:
                self.pre.pop(0)
            if sum(self.hist) >= 15:   # 150 ms of voice in 300 ms
                self.speech = list(self.pre)
                self.t0 = max(0.0, self.clock.now() - len(self.pre) * FRAME / RATE)
                self.silence = 0
            return
        self.speech.append(f)
        self.silence = 0 if voiced else self.silence + 1
        if self.silence >= 60 or len(self.speech) >= 1500:
            self._cut()

    def _put(self, item):
        """Hands a phrase to the transcriber. A backlog means Whisper can't keep up:
        say so early; past the cap, drop the phrase (and say that) rather than let
        memory grow without bound."""
        n = self.out.qsize()
        if n >= PHRASE_CAP:
            emit("error", text=f"Transcription is {n} phrases behind; dropped {item[2] - item[1]:.1f} s of {self.source} audio to keep memory in check.")
            return
        if n in (BACKLOG_WARN, BACKLOG_WARN * 4):
            emit("log", text=f"Transcription is falling behind: {n} phrases waiting.")
        self.out.put(item)

    def _end(self):
        """When the voice stopped: the trailing quiet that ended the phrase is not part of its time."""
        return self.t0 + max(1, len(self.speech) - self.silence) * FRAME / RATE

    def _cut(self):
        if self.speech and len(self.speech) * FRAME > RATE * 0.4:
            audio = np.concatenate(self.speech).astype(np.float32)
            self._put((self.source, self.t0, self._end(), audio))
        self.speech = None
        self.hist.clear()
        self.pre.clear()

    def split(self, min_s=1.5):
        """Ends the phrase here and goes on with a new one, when Discord says the talker changed."""
        with self.lock:
            if not self.recording or self.speech is None or len(self.speech) * FRAME < RATE * min_s:
                return
            audio = np.concatenate(self.speech).astype(np.float32)
            nxt = self.t0 + len(audio) / RATE
            self._put((self.source, self.t0, self._end(), audio))
            self.speech, self.t0, self.silence = [], nxt, 0

    def set_recording(self, on):
        with self.lock:
            if not on and self.speech is not None:
                self._cut()
            self.recording = on
            self.buf = np.zeros(0, dtype=np.float32)


# ---------------------------------------------------------------- session


class Session:
    def __init__(self, models_dir, language):
        self.models_dir = models_dir
        self.language = language
        self.rec = None
        self.clock = Clock()
        self.phrases = queue.Queue()
        self.levels = {}
        self.captures = []
        self.phrasers = {}
        self.state = "idle"
        self.context = {"mic": "", "loop": ""}
        self.summary_stop = threading.Event()
        self.speakers = None
        self.book = spk.VoiceBook(os.path.join(TX_HOME, "voices.json"))
        self.use_voices = False
        self.wavs = {}
        self.watcher = None
        self.sync = discord_sync.Sync()
        self.last_split = 0.0
        threading.Thread(target=self._load, daemon=True).start()
        threading.Thread(target=self._transcribe_loop, daemon=True).start()
        threading.Thread(target=self._tick_loop, daemon=True).start()

    def _load(self):
        emit("loading", text="Loading Whisper")
        try:
            self.rec = Recognizer(self.models_dir, self.language)
        except Exception as ex:  # noqa: BLE001
            emit("error", text=f"Whisper could not load: {ex}. Run /talk setup (forge-voice) once.")
            return
        model = os.path.join(TX_HOME, "models", "speaker.onnx")
        if os.path.exists(model):
            try:
                self.speakers = spk.Speakers(spk.Embedder(model), self.book)
            except Exception as ex:  # noqa: BLE001
                emit("error", text=f"speaker model could not load: {ex}")
        os.makedirs(os.path.join(TX_HOME, "work"), exist_ok=True)
        emit("ready", whisper=self.rec.device, docs=documents_dir(), ollama=ollama_models(),
             speakers=self.speakers is not None, onedrive=onedrive_roots())

    def _set(self, state):
        self.state = state
        emit("state", state=state, t=round(self.clock.now(), 2))

    def start(self, mic, loop, keep_audio="", voices=False):
        if self.state in ("recording", "paused"):
            return
        self.clock = Clock()
        self.sync = discord_sync.Sync()
        self.context = {"mic": "", "loop": ""}
        self.use_voices = bool(voices)
        if self.use_voices:
            self.book.load()
        if self.speakers is not None:
            self.speakers.book = self.book if self.use_voices else None
        self.wavs = {}
        for source, dev, is_loop in (("mic", mic, False), ("loop", loop, True)):
            if dev is None or dev == "":
                continue
            ph = Phraser(source, self.clock, self.phrases, self.levels)
            if is_loop:
                ph.on_frame = self.sync.frame
            self.phrasers[source] = ph
            feed = ph.feed
            if keep_audio:
                import soundfile as sf
                path = f"{keep_audio}-{'you' if source == 'mic' else 'them'}.wav"
                os.makedirs(os.path.dirname(path), exist_ok=True)
                self.wavs[source] = sf.SoundFile(path, "w", samplerate=RATE, channels=1, subtype="PCM_16")
                feed = self._tee(ph, source)
            self.captures.append(wasapi.Capture(dev, is_loop, feed,
                                                lambda m: emit("error", text=m)))
        if not self.captures:
            emit("error", text="Pick a microphone or system audio first.")
            return
        self.clock.start()
        for ph in self.phrasers.values():
            ph.set_recording(True)
        self._set("recording")

    def _tee(self, ph, source):
        def feed(samples):
            if ph.recording and source in self.wavs:
                self.wavs[source].write(samples)
            ph.feed(samples)
        return feed

    def discord_event(self, f):
        """A speaking change from ForgeSpeakers: measured against the audio, moved
        onto the audio's timeline, and maybe a phrase boundary."""
        self.sync.discord(f.get("kind"), f.get("userId"), f.get("t", 0.0), f.get("isSelf"))
        f["t"] = round(max(0.0, f.get("t", 0.0) + self.sync.offset), 2)
        # open mics flap many times a second: only a new voice starting splits, at most every 1.5 s
        ph = self.phrasers.get("loop")
        now = time.monotonic()
        if (ph is not None and self.state == "recording" and f.get("kind") == "start"
                and not f.get("isSelf") and now - self.last_split >= 1.5):
            self.last_split = now
            threading.Timer(max(0.05, self.sync.offset), ph.split).start()
        return f

    def talking(self):
        return self.state == "recording" and any(ph.speech is not None for ph in list(self.phrasers.values()))

    def watch(self, hwnd):
        self.unwatch()
        script = os.path.join(os.path.dirname(os.path.abspath(__file__)), "names.ps1")
        self.watcher = discord_watch.Watcher(
            int(hwnd), script, self.talking,
            lambda names: emit("active", t=round(self.clock.now(), 2), names=names),
            lambda m: (emit("error", text=m), emit("watching", on=False)))
        emit("watching", on=True)

    def unwatch(self):
        if self.watcher is not None:
            self.watcher.stop()
            self.watcher = None
            emit("watching", on=False)

    def pause(self):
        if self.state != "recording":
            return
        for ph in self.phrasers.values():
            ph.set_recording(False)
        self.clock.hold()
        self._set("paused")

    def resume(self):
        if self.state != "paused":
            return
        self.clock.start()
        for ph in self.phrasers.values():
            ph.set_recording(True)
        self._set("recording")

    def stop(self):
        if self.state not in ("recording", "paused"):
            return
        for ph in self.phrasers.values():
            ph.set_recording(False)
        self.clock.hold()
        self.unwatch()
        for c in self.captures:
            c.stop()
        self.captures, self.phrasers = [], {}
        saved = []
        for w in self.wavs.values():
            saved.append(w.name)
            w.close()
        self.wavs = {}
        if saved:
            emit("audio_saved", paths=saved)
        self._set("finishing")
        self.phrases.put(None)   # marks the end once the phrases before it are done

    def _transcribe_loop(self):
        while True:
            item = self.phrases.get()
            if item is None:
                self._set("stopped")
                continue
            while self.rec is None:
                time.sleep(0.2)
            source, t0, t1, audio = item
            try:
                text = self.rec.transcribe(audio, self.context[source][-200:])
            except Exception as ex:  # noqa: BLE001
                emit("error", text=f"transcribe failed: {ex}")
                continue
            if not text or HALLUCINATIONS.match(text):
                continue
            who = ""
            if self.speakers is not None:
                try:
                    who, is_new, known = self.speakers.assign(source, audio)
                    if is_new:
                        emit("speaker", id=who, src=source, known=known or "")
                except Exception as ex:  # noqa: BLE001
                    emit("error", text=f"speaker separation failed: {ex}")
            del audio
            self.context[source] = (self.context[source] + " " + text)[-400:]
            emit("segment", src=source, spk=who, t0=round(t0, 2), t1=round(t1, 2), text=text,
                 pending=self.phrases.qsize())

    def _tick_loop(self):
        n = 0
        while True:
            time.sleep(1.0)
            n += 1
            if self.state == "recording" and n % 20 == 0:
                try:
                    old = self.sync.offset
                    got = self.sync.calibrate(self.clock.now())
                    if got is not None:
                        emit("discord_offset", offset=got[0], delta=round(self.sync.offset - old, 3), score=got[1])
                except Exception as ex:  # noqa: BLE001
                    log(f"discord sync: {ex}")
            if self.state == "recording":
                levels = {k: round(min(1.0, v * 8), 2) for k, v in self.levels.items()}
                self.levels.clear()
                emit("tick", t=round(self.clock.now(), 1), levels=levels)


# ---------------------------------------------------------------- local summary (Ollama)


def is_cloud(m):
    """An Ollama cloud model runs on ollama.com: sending it a meeting would leave this PC."""
    name = str(m.get("name", "")) if isinstance(m, dict) else str(m)
    if re.search(r"(-|:)cloud\b", name, re.I):
        return True
    return isinstance(m, dict) and bool(m.get("remote_host") or m.get("remote_model"))


def ollama_models():
    """Local text models only: no embedders, no vision models, never a cloud model."""
    try:
        with urllib.request.urlopen(f"{OLLAMA}/api/tags", timeout=2) as r:
            models = json.load(r).get("models", [])
    except Exception:  # noqa: BLE001
        return []
    return [m["name"] for m in models
            if isinstance(m, dict) and "name" in m and not is_cloud(m)
            and not re.search(r"embed|moondream|minicpm-v|llava", m["name"])]


def runs_locally(name):
    """Asks Ollama about the model itself; a cloud model reports a remote host. Unsure is no."""
    if is_cloud(name):
        return False
    try:
        req = urllib.request.Request(f"{OLLAMA}/api/show", data=json.dumps({"model": name}).encode(),
                                     headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=3) as r:
            info = json.load(r)
    except Exception:  # noqa: BLE001
        return False
    return not (info.get("remote_host") or info.get("remote_model"))


def pick_model(wanted):
    have = ollama_models()
    if wanted and wanted != "auto":
        choice = wanted if wanted in have else None
    else:
        choice = next((m for m in SUMMARY_MODELS if m in have), have[0] if have else None)
    return choice if choice is not None and runs_locally(choice) else None


PROMPT = """You are summarizing a meeting transcript. Lines are "[time] Speaker: words". "You" is the person who recorded it; "Them" and "Speaker N" are other people, unless named. The transcript comes from speech recognition and may contain errors.

Write, in Markdown:
## Summary
3 to 6 bullet points.
## Decisions
Bullets, or "None recorded."
## Action items
"- [ ] Owner: task (due date if said)" per line, or "None recorded."
## Open questions
Bullets, or "None."

Use only what the transcript says. Do not invent names, dates or numbers.

Transcript:
"""


def ollama_generate(model, prompt, stop, on_piece):
    # keep_alive 30s: the model leaves the GPU half a minute after the summary
    body = json.dumps({"model": model, "prompt": prompt, "stream": True, "keep_alive": "30s",
                       "options": {"num_ctx": 12288, "temperature": 0.2}}).encode()
    req = urllib.request.Request(f"{OLLAMA}/api/generate", data=body,
                                 headers={"Content-Type": "application/json"})
    text = ""
    with urllib.request.urlopen(req, timeout=600) as r:
        for line in r:
            if stop.is_set():
                break
            if not line.strip():
                continue
            msg = json.loads(line)
            piece = msg.get("response", "")
            # gpt-oss style models stream their reasoning in "thinking": skip it
            if piece:
                text += piece
                on_piece(piece)
            if msg.get("done"):
                break
    return text


def summarize(text, wanted, stop):
    model = pick_model(wanted)
    if model is None:
        emit("summary_done", ok=False, text="", error="No local model found in Ollama (is Ollama running? Cloud models are never used: they would send the meeting off this PC).")
        return
    emit("summary_chunk", model=model, text="")
    try:
        limit = 24000
        if len(text) <= limit:
            out = ollama_generate(model, PROMPT + text, stop, lambda p: emit("summary_chunk", text=p))
        else:
            # long meetings: summarize parts, then summarize the summaries
            parts, notes = [text[i:i + limit] for i in range(0, len(text), limit)], []
            for i, part in enumerate(parts):
                if stop.is_set():
                    break
                emit("summary_chunk", text="", progress=f"part {i + 1} of {len(parts)}")
                notes.append(ollama_generate(model, PROMPT + part, stop, lambda p: None))
            out = ollama_generate(
                model, "Merge these partial meeting notes into one set with the same headings, "
                "removing repeats:\n\n" + "\n\n".join(notes), stop, lambda p: emit("summary_chunk", text=p))
        emit("summary_done", ok=not stop.is_set(), text=out, model=model,
             error="Cancelled." if stop.is_set() else "")
    except Exception as ex:  # noqa: BLE001
        emit("summary_done", ok=False, text="", model=model, error=f"Ollama: {ex}")


# ---------------------------------------------------------------- main


def exit_with_parent():
    """The venv's python.exe is a launcher: if Claude Code or the launcher goes
    away without closing stdin, this process ends itself instead of lingering."""
    import ctypes
    k32 = ctypes.windll.kernel32
    h = k32.OpenProcess(0x00100000, False, os.getppid())  # SYNCHRONIZE
    if not h:
        return
    def wait():
        k32.WaitForSingleObject(h, 0xFFFFFFFF)
        os._exit(0)
    threading.Thread(target=wait, daemon=True).start()


def main():
    exit_with_parent()
    sweep_temp()
    # names from Discord can hold any character: never let the console code page drop an event
    for stream in (sys.stdout, sys.stdin):
        try:
            stream.reconfigure(encoding="utf-8")
        except (AttributeError, ValueError):
            pass
    import ctypes
    ctypes.windll.user32.SetProcessDPIAware()  # window rectangles in real pixels
    ap = argparse.ArgumentParser()
    ap.add_argument("--models", required=True)
    ap.add_argument("--language", default="en")
    args = ap.parse_args()

    import comtypes
    comtypes.CoInitialize()
    try:
        emit("devices", **wasapi.list_devices())
    except Exception as ex:  # noqa: BLE001
        emit("error", text=f"could not list audio devices: {ex}")
    s = Session(args.models, args.language)
    bridge = None
    try:
        bridge = discord_bridge.Bridge(
            TX_HOME, lambda: s.state == "recording", lambda: s.clock.now(),
            lambda ev, **f: emit(ev, **(s.discord_event(f) if ev == "discord" else f)),
            lambda on: emit("discord_link", on=on))
    except Exception as ex:  # noqa: BLE001
        emit("log", text=f"Discord bridge off: {ex}")

    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except ValueError:
            continue
        cmd = msg.get("cmd")
        try:
            if cmd == "devices":
                emit("devices", **wasapi.list_devices())
            elif cmd == "start":
                s.start(msg.get("mic"), msg.get("loop"), msg.get("keep_audio", ""), msg.get("voices", False))
            elif cmd == "play":
                sample = s.speakers.sample(msg.get("speaker", "")) if s.speakers else None
                if sample is not None:
                    import sounddevice as sd
                    sd.play(sample, RATE)
            elif cmd == "remember":
                vec = s.speakers.centroid(msg.get("speaker", "")) if s.speakers else None
                name = str(msg.get("name", "")).strip()
                if vec is not None and name and s.use_voices:
                    emit("remembered", name=name, count=s.book.remember(name, vec))
            elif cmd == "watch":
                s.watch(msg.get("hwnd", 0))
            elif cmd == "unwatch":
                s.unwatch()
            elif cmd == "reset_speakers":
                if s.speakers is not None:
                    s.speakers.reset()
            elif cmd == "forget_voices":
                s.book.forget()
                emit("remembered", name="", count=0)
            elif cmd == "pause":
                s.pause()
            elif cmd == "resume":
                s.resume()
            elif cmd == "stop":
                s.stop()
            elif cmd == "summarize":
                s.summary_stop = threading.Event()
                threading.Thread(target=summarize, args=(msg.get("text", ""), msg.get("model", "auto"),
                                                         s.summary_stop), daemon=True).start()
            elif cmd == "cancel_summary":
                s.summary_stop.set()
            elif cmd == "quit":
                break
        except Exception as ex:  # noqa: BLE001
            emit("error", text=f"{cmd} failed: {ex}")
    s.stop()
    s.summary_stop.set()
    if bridge is not None:
        bridge.close()


if __name__ == "__main__":
    try:
        main()
    except Exception as ex:  # noqa: BLE001
        emit("error", text=f"helper stopped: {ex}")
        raise
