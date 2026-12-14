"""forge-voice host helper.

Runs beside a Claude Code session and does everything audio:
mic capture, voice activity detection, barge-in, Whisper speech-to-text,
Kokoro text-to-speech, ducking other apps (Windows Core Audio) and a
global hotkey. Talks to the mod over stdin/stdout, one JSON object per line.

Commands in (stdin):
  {"cmd":"config", ...settings}        duck, duck_level, aec, voice, speed, listening
  {"cmd":"say", "text": "...", "turn": "id"}
  {"cmd":"stop"}                       cut speech now, drop queued speech
  {"cmd":"listen", "on": true|false}
  {"cmd":"quit"}

Events out (stdout):
  ready, state, speech_start, barge_in, transcript, speaking, spoken, hotkey, log, error
"""

import argparse
import ctypes
import ctypes.wintypes as wt
import glob
import json
import os
import queue
import re
import sys
import threading
import time

import numpy as np

# ---------------------------------------------------------------- output

_out_lock = threading.Lock()


def emit(ev, **fields):
    fields["ev"] = ev
    line = json.dumps(fields, ensure_ascii=False)
    with _out_lock:
        sys.stdout.write(line + "\n")
        sys.stdout.flush()


def log(msg):
    emit("log", text=str(msg))


# ---------------------------------------------------------------- settings

SETTINGS = {
    "duck": True,          # lower other apps while you or Claude talk
    "duck_level": 0.2,     # fraction of their volume to keep
    "aec": False,          # filter Claude's own voice out of the mic
    "voice": "af_heart",   # Kokoro voice
    "speed": 1.0,
    "listening": True,     # mic open (hotkey toggles)
}

MIC_RATE = 16000
FRAME = 160                # 10 ms at 16 kHz
OUT_RATE = 48000
OUT_BLOCK = 480            # 10 ms at 48 kHz

# ---------------------------------------------------------------- ducking


class Ducker:
    """Lowers every other app's audio session and restores it after.

    Saved volumes are also written to disk, so a crash is undone on the next start.
    """

    def __init__(self, state_path):
        self.state_path = state_path
        self.saved = {}          # pid -> original volume
        self.want = False
        self.lock = threading.Lock()
        self.wake = threading.Event()
        self.idle_since = None
        threading.Thread(target=self._run, daemon=True).start()

    def set_active(self, active):
        with self.lock:
            if active:
                self.want = True
                self.idle_since = None
            elif self.want and self.idle_since is None:
                self.idle_since = time.monotonic()
        self.wake.set()

    def restore_now(self):
        with self.lock:
            self.want = False
            self.idle_since = None
        self.wake.set()

    def _sessions(self):
        from pycaw.pycaw import AudioUtilities
        me = os.getpid()
        out = []
        for s in AudioUtilities.GetAllSessions():
            p = s.Process
            if p is None or p.pid == me:
                continue
            out.append((p.pid, s.SimpleAudioVolume))
        return out

    def _save(self):
        try:
            if self.saved:
                with open(self.state_path, "w") as f:
                    json.dump({str(k): v for k, v in self.saved.items()}, f)
            elif os.path.exists(self.state_path):
                os.remove(self.state_path)
        except OSError:
            pass

    def _restore(self):
        if not self.saved:
            return
        try:
            for pid, vol in self._sessions():
                if pid in self.saved:
                    vol.SetMasterVolume(float(self.saved[pid]), None)
        except Exception as ex:  # noqa: BLE001
            log(f"duck restore failed: {ex}")
        self.saved = {}
        self._save()

    def _apply(self):
        level = float(SETTINGS["duck_level"])
        try:
            for pid, vol in self._sessions():
                if pid not in self.saved:
                    self.saved[pid] = vol.GetMasterVolume()
                    vol.SetMasterVolume(self.saved[pid] * level, None)
        except Exception as ex:  # noqa: BLE001
            log(f"duck failed: {ex}")
        self._save()

    def _run(self):
        import comtypes
        comtypes.CoInitialize()
        # undo a duck a crashed helper left behind
        try:
            if os.path.exists(self.state_path):
                with open(self.state_path) as f:
                    self.saved = {int(k): v for k, v in json.load(f).items()}
                self._restore()
        except Exception as ex:  # noqa: BLE001
            log(f"stale duck restore failed: {ex}")
        last_apply = 0.0
        while True:
            self.wake.wait(0.25)
            self.wake.clear()
            with self.lock:
                want = self.want and SETTINGS["duck"]
                if self.want and self.idle_since and time.monotonic() - self.idle_since > 1.2:
                    self.want = False
                    self.idle_since = None
                    want = False
            if want:
                # once a second also catches apps that started playing since
                if time.monotonic() - last_apply > 1.0:
                    self._apply()
                    last_apply = time.monotonic()
            elif self.saved:
                self._restore()
            if _quitting.is_set():
                self._restore()
                return


# ---------------------------------------------------------------- speech out

# Written forms that read badly aloud.
_SAY = [
    (re.compile(r"\be\.g\.,?", re.I), "for example,"),
    (re.compile(r"\bi\.e\.,?", re.I), "that is,"),
    (re.compile(r"\betc\.", re.I), "and so on."),
    (re.compile(r"\bvs\.?\b", re.I), "versus"),
    (re.compile(r"\s*(->|=>|→)\s*"), " to "),
    (re.compile(r"\s&\s"), " and "),
    (re.compile(r"(\d+)\s*%"), r"\1 percent"),
    (re.compile(r"\bw/o\b", re.I), "without"),
    (re.compile(r"\bw/\s*", re.I), "with "),
    # a path reads as its last part: src/hooks/register.tsx -> register.tsx
    (re.compile(r"(?:[A-Za-z]:)?(?:[\w.-]+[\\/])+([\w.-]+)"), r"\1"),
    (re.compile(r"[\U0001F000-\U0001FAFF☀-➿️]"), ""),
    (re.compile(r"\s+"), " "),
]


def normalize(text):
    for pattern, repl in _SAY:
        text = pattern.sub(repl, text)
    return text.strip()


_styles = {}


def voice_style(kokoro, spec):
    """A Kokoro voice name, or a blend such as af_heart+af_bella or af_heart:0.7+am_michael:0.3."""
    if "+" not in spec:
        return spec
    if spec not in _styles:
        parts = []
        for p in spec.split("+"):
            name, _, w = p.partition(":")
            parts.append((name.strip(), float(w) if w else 1.0))
        total = sum(w for _, w in parts)
        _styles[spec] = sum(kokoro.get_voice_style(n) * (w / total) for n, w in parts)
    return _styles[spec]


def shape_clip(samples, rate):
    """Trims the clip's own leading and trailing silence, fades its edges so
    there are no clicks, and ends it on an even breath of a pause."""
    loud = np.flatnonzero(np.abs(samples) > 0.01)
    if len(loud):
        start = max(0, loud[0] - int(0.02 * rate))
        end = min(len(samples), loud[-1] + int(0.06 * rate))
        samples = samples[start:end]
    fade = min(len(samples) // 4, int(0.008 * rate))
    if fade > 0:
        ramp = np.linspace(0, 1, fade, dtype=np.float32)
        samples[:fade] *= ramp
        samples[-fade:] *= ramp[::-1]
    return np.concatenate([samples, np.zeros(int(0.18 * rate), dtype=np.float32)])



class Speaker:
    """Kokoro TTS: synthesizes the next sentence while the current one plays."""

    def __init__(self, models_dir, on_frame_ref):
        from kokoro_onnx import Kokoro
        self.kokoro = Kokoro(os.path.join(models_dir, "kokoro-v1.0.onnx"),
                             os.path.join(models_dir, "voices-v1.0.bin"))
        self.kokoro.create("Ready.", voice=voice_style(self.kokoro, SETTINGS["voice"]), lang="en-us")  # warm up
        self.texts = queue.Queue()
        self.chunks = queue.Queue()   # (gen, out48 frames, ref16 frames)
        self.gen = 0
        self.cur = None               # [frames48, frames16, index]
        self.on_frame_ref = on_frame_ref
        self.is_playing = False
        self.spoke = False
        self.synthing = False
        self.lock = threading.Lock()
        import sounddevice as sd
        self.stream = sd.OutputStream(samplerate=OUT_RATE, channels=1, dtype="float32",
                                      blocksize=OUT_BLOCK, callback=self._callback)
        self.stream.start()
        threading.Thread(target=self._synth_loop, daemon=True).start()

    def voices(self):
        try:
            return sorted(self.kokoro.get_voices())
        except Exception:  # noqa: BLE001
            return []

    def say(self, text):
        self.texts.put((self.gen, text))

    def stop(self):
        with self.lock:
            self.gen += 1
            self.cur = None
        for q in (self.texts, self.chunks):
            try:
                while True:
                    q.get_nowait()
            except queue.Empty:
                pass

    def busy(self):
        return (self.is_playing or self.synthing
                or not self.texts.empty() or not self.chunks.empty())

    def _gather(self, gen, text):
        """Joins sentences already waiting into one phrase, so the voice keeps
        its intonation across them instead of restarting at every full stop.
        The first sentence of a reply goes alone: nothing waits behind it yet."""
        while len(text) < 300:
            try:
                g, more = self.texts.get_nowait()
            except queue.Empty:
                break
            if g != gen:
                continue
            text = f"{text} {more}"
        return text

    def _synth_loop(self):
        from scipy.signal import resample_poly
        while True:
            gen, text = self.texts.get()
            if gen != self.gen:
                continue
            self.synthing = True
            text = normalize(self._gather(gen, text))
            try:
                samples, rate = self.kokoro.create(text, voice=voice_style(self.kokoro, SETTINGS["voice"]),
                                                   speed=float(SETTINGS["speed"]), lang="en-us")
            except Exception as ex:  # noqa: BLE001
                emit("error", text=f"speech failed: {ex}")
                self.synthing = False
                continue
            if gen != self.gen:
                self.synthing = False
                continue
            samples = shape_clip(np.asarray(samples, dtype=np.float32), rate)
            out48 = resample_poly(samples, OUT_RATE, rate).astype(np.float32)
            ref16 = resample_poly(samples, MIC_RATE, rate).astype(np.float32)
            n = len(out48) // OUT_BLOCK
            out48 = out48[: n * OUT_BLOCK].reshape(n, OUT_BLOCK)
            ref16 = np.pad(ref16, (0, max(0, n * FRAME - len(ref16))))[: n * FRAME].reshape(n, FRAME)
            self.chunks.put((gen, out48, ref16, text))
            self.synthing = False

    def _callback(self, outdata, frames, _time, _status):
        with self.lock:
            if self.cur is None:
                try:
                    while True:
                        gen, f48, f16, text = self.chunks.get_nowait()
                        if gen == self.gen:
                            self.cur = [f48, f16, 0]
                            emit("speaking", text=text)
                            break
                except queue.Empty:
                    pass
            if self.cur is None:
                outdata.fill(0)
                self.is_playing = False
                if self.spoke and not self.synthing and self.texts.empty() and self.chunks.empty():
                    self.spoke = False
                    emit("spoken")
                return
            f48, f16, i = self.cur
            outdata[:, 0] = f48[i]
            self.on_frame_ref(f16[i])
            self.is_playing = True
            self.spoke = True
            i += 1
            if i >= len(f48):
                self.cur = None
            else:
                self.cur[2] = i

    def chime(self, up):
        """A short two-note cue so the hotkey is heard when the app is hidden."""
        t = np.arange(int(OUT_RATE * 0.07)) / OUT_RATE
        notes = (660, 880) if up else (880, 520)
        tone = np.concatenate([0.15 * np.sin(2 * np.pi * f * t) * np.hanning(len(t)) for f in notes])
        n = len(tone) // OUT_BLOCK
        f48 = tone[: n * OUT_BLOCK].reshape(n, OUT_BLOCK).astype(np.float32)
        f16 = np.zeros((n, FRAME), dtype=np.float32)
        self.chunks.put((self.gen, f48, f16, ""))


# ---------------------------------------------------------------- speech in


# The Whisper models and the exact Hugging Face revisions setup fetches. The helper
# itself never downloads: it loads these from disk with local_files_only.
WHISPER_MODELS = {
    "large-v3-turbo": "0a363e9161cbc7ed1431c9597a8ceaf0c4f78fcf",  # mobiuslabsgmbh/faster-whisper-large-v3-turbo
    "small.en": "d1d751a5f8271d482d14ca55d9e2deeebbae577f",        # Systran/faster-whisper-small.en (CPU fallback)
}


# SHA-256 of every file at those revisions. Each model.bin matches the hash Hugging Face
# publishes for it (its LFS object id); the small files are fixed by the revision itself.
WHISPER_SHA256 = {
    "large-v3-turbo": {
        "config.json": "b0253ea6c0d3bea6b1e19e91a02acfd3b53f4467362efcb5a3e6b16c9b3a9b7e",
        "model.bin": "e76620f83d5f5b69efd3d87e3dc180c1bd21df9fbebacfd4335e5e1efcc018da",
        "preprocessor_config.json": "7ccc62c6f2765af1f3b46c00c9b5894426835a05021c8b9c01eecb6dfb542711",
        "tokenizer.json": "297b13372ac43916285644fb9687add3cc62ee2a1adb60da3dc25cc94c1871fd",
        "vocabulary.json": "c69260f2ab26d659b7c398f9a2b2b48ed0df16c3b47d7326782fd9cba71690c1",
    },
    "small.en": {
        "config.json": "666a9605530ac1f61fa8177f3702b4dacec9966749e42610839fcc32661d5fae",
        "model.bin": "62b2a45b05ee59acb4a5341b33ee35e041395d378d418a18acfe4c9e768ee37a",
        "tokenizer.json": "929c5252409436dce1b38a75d1abbcb5e132d170d8e324e4e04ed915fa2d22df",
        "vocabulary.txt": "ff77588746d3a2595d32ab5b69ffd7b95ce2441ac57533cb66fc3eb575a115cf",
    },
}


def _sha256(path):
    import hashlib
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def fetch_whisper(models_dir):
    """Setup only: downloads both Whisper models at their pinned revisions (no model load)
    and checks every file against its pinned SHA-256. A mismatch stops setup."""
    from faster_whisper.utils import download_model
    for name, rev in WHISPER_MODELS.items():
        path = download_model(name, cache_dir=os.path.join(models_dir, "whisper"), revision=rev)
        for fname, want in WHISPER_SHA256[name].items():
            got = _sha256(os.path.join(path, fname))
            if got != want:
                raise SystemExit(f"Whisper {name}/{fname} failed its SHA-256 check (got {got}): delete "
                                 f"{os.path.join(models_dir, 'whisper')} and run setup again")


def local_whisper(models_dir, name):
    from faster_whisper.utils import download_model
    return download_model(name, cache_dir=os.path.join(models_dir, "whisper"),
                          revision=WHISPER_MODELS[name], local_files_only=True)


class Recognizer:
    def __init__(self, models_dir):
        # pip's CUDA libraries keep their DLLs in site-packages/nvidia/*/bin
        for d in glob.glob(os.path.join(sys.prefix, "Lib", "site-packages", "nvidia", "*", "bin")):
            os.add_dll_directory(d)
            os.environ["PATH"] = d + os.pathsep + os.environ.get("PATH", "")
        from faster_whisper import WhisperModel
        self.device = "cuda"
        try:
            self.model = WhisperModel(local_whisper(models_dir, "large-v3-turbo"), device="cuda",
                                      compute_type="float16", local_files_only=True)
            self.model.transcribe(np.zeros(MIC_RATE, dtype=np.float32), language="en")
        except Exception as ex:  # noqa: BLE001
            log(f"GPU Whisper unavailable ({ex}); using small.en on CPU")
            self.device = "cpu"
            try:
                path = local_whisper(models_dir, "small.en")
            except Exception:  # noqa: BLE001
                raise RuntimeError("the Whisper models are not installed: run /talk setup") from None
            self.model = WhisperModel(path, device="cpu", compute_type="int8", local_files_only=True)

    def transcribe(self, audio):
        segments, _info = self.model.transcribe(
            audio, language="en", beam_size=1, vad_filter=False,
            condition_on_previous_text=False, without_timestamps=True)
        words = []
        for s in segments:
            if s.no_speech_prob > 0.6 and s.avg_logprob < -0.8:
                continue
            words.append(s.text.strip())
        return " ".join(w for w in words if w).strip()


# Whisper invents these on noise and breath
HALLUCINATIONS = re.compile(
    r"^(thank you\.?|thanks for watching!?|you|bye\.?|\.+|okay\.?|um+\.?|uh+\.?|so\.?)$", re.I)


class Listener:
    """Mic -> (echo filter) -> VAD -> utterances, with barge-in."""

    def __init__(self, recognizer, speaker, ducker):
        import webrtcvad
        self.vad = webrtcvad.Vad(2)
        self.rec = recognizer
        self.speaker = speaker
        self.ducker = ducker
        self.refs = queue.Queue(maxsize=300)      # 3 s of echo reference at most
        self.apm = None
        self.apm_error = None
        self.utterances = queue.Queue(maxsize=4)  # never pile up audio behind a slow transcribe
        self.noise = 0.004
        threading.Thread(target=self._transcribe_loop, daemon=True).start()
        threading.Thread(target=self._mic_loop, daemon=True).start()

    def push_ref(self, frame16):
        if SETTINGS["aec"]:
            try:
                self.refs.put_nowait(frame16)
            except queue.Full:
                pass

    def _make_apm(self):
        try:
            from livekit import rtc
            self.rtc = rtc
            self.apm = rtc.AudioProcessingModule(echo_cancellation=True, noise_suppression=True,
                                                 high_pass_filter=True, auto_gain_control=False)
            log("echo filter ready")
        except Exception as ex:  # noqa: BLE001
            self.apm_error = str(ex)
            emit("error", text=f"echo filter unavailable: {ex}")

    def _aec(self, frame):
        if self.apm is None:
            if self.apm_error is None:
                self._make_apm()
            if self.apm is None:
                return frame
        rtc = self.rtc
        try:
            while True:
                ref = self.refs.get_nowait()
                pcm = (np.clip(ref, -1, 1) * 32767).astype(np.int16).tobytes()
                self.apm.process_reverse_stream(rtc.AudioFrame(pcm, MIC_RATE, 1, FRAME))
        except queue.Empty:
            pass
        f = rtc.AudioFrame(frame.tobytes(), MIC_RATE, 1, FRAME)
        self.apm.process_stream(f)
        return np.frombuffer(bytes(f.data), dtype=np.int16).copy()

    def _mic_loop(self):
        import sounddevice as sd
        pre = []                 # pre-roll frames kept before speech starts
        voiced_hist = []
        speech = None            # frames of the current utterance
        silence = 0
        barged = False
        with sd.InputStream(samplerate=MIC_RATE, channels=1, dtype="int16", blocksize=FRAME) as mic:
            while not _quitting.is_set():
                data, _ = mic.read(FRAME)
                frame = data[:, 0].copy()
                if not SETTINGS["listening"]:
                    pre.clear(); voiced_hist.clear(); speech = None
                    while not self.refs.empty():
                        self.refs.get_nowait()
                    continue
                if SETTINGS["aec"]:
                    frame = self._aec(frame)
                else:
                    while not self.refs.empty():
                        self.refs.get_nowait()
                rms = float(np.sqrt(np.mean((frame.astype(np.float32) / 32768) ** 2)))
                playing = self.speaker.busy()
                # without the echo filter, Claude's own voice reaches the mic:
                # ask for a louder voice before it counts as the person talking
                gate = self.noise * (6.0 if playing and not SETTINGS["aec"] else 2.5)
                is_voiced = self.vad.is_speech(frame.tobytes(), MIC_RATE) and rms > max(gate, 0.006)
                if not is_voiced and speech is None:
                    self.noise = 0.995 * self.noise + 0.005 * max(rms, 0.001)
                voiced_hist.append(is_voiced)
                if len(voiced_hist) > 30:
                    voiced_hist.pop(0)
                if speech is None:
                    pre.append(frame)
                    if len(pre) > 40:
                        pre.pop(0)
                    # 200 ms of voice in the last 300 ms starts an utterance
                    if sum(voiced_hist) >= 20:
                        speech = list(pre)
                        silence = 0
                        barged = False
                        self.ducker.set_active(True)
                        emit("speech_start")
                    continue
                speech.append(frame)
                if not barged and playing and len(speech) > 35:
                    self.speaker.stop()
                    barged = True
                    emit("barge_in")
                silence = 0 if is_voiced else silence + 1
                too_long = len(speech) > 100 * 30
                if silence >= 70 or too_long:   # 700 ms of quiet ends it
                    audio = np.concatenate(speech).astype(np.float32) / 32768
                    speech = None
                    voiced_hist.clear()
                    pre.clear()
                    if len(audio) > MIC_RATE * 0.4:
                        try:
                            self.utterances.put_nowait(audio)
                        except queue.Full:
                            emit("error", text="speech came faster than it could be transcribed; dropped some")
                    else:
                        emit("state", state="listening")
                    if not self.speaker.busy():
                        self.ducker.set_active(False)

    def _transcribe_loop(self):
        while True:
            audio = self.utterances.get()
            emit("state", state="transcribing")
            t0 = time.monotonic()
            try:
                text = self.rec.transcribe(audio)
            except Exception as ex:  # noqa: BLE001
                emit("error", text=f"transcribe failed: {ex}")
                continue
            ms = int((time.monotonic() - t0) * 1000)
            if not text or HALLUCINATIONS.match(text):
                emit("state", state="listening")
                continue
            emit("transcript", text=text, ms=ms)


# ---------------------------------------------------------------- hotkey

MOD_ALT, MOD_CONTROL, MOD_SHIFT, MOD_WIN, MOD_NOREPEAT = 1, 2, 4, 8, 0x4000
WM_HOTKEY = 0x0312
KEYS = {"space": 0x20, "f8": 0x77, "f9": 0x78, "f10": 0x79, "f12": 0x7B}


def parse_hotkey(spec):
    mods, vk = MOD_NOREPEAT, None
    for part in spec.lower().split("+"):
        part = part.strip()
        if part in ("ctrl", "control"):
            mods |= MOD_CONTROL
        elif part == "alt":
            mods |= MOD_ALT
        elif part == "shift":
            mods |= MOD_SHIFT
        elif part in ("win", "windows"):
            mods |= MOD_WIN
        elif part in KEYS:
            vk = KEYS[part]
        elif len(part) == 1 and part.isalnum():
            vk = ord(part.upper())
    return mods, vk


def hotkey_loop(spec, on_press):
    mods, vk = parse_hotkey(spec)
    user32 = ctypes.windll.user32
    if vk is None or not user32.RegisterHotKey(None, 1, mods, vk):
        emit("error", text=f"could not claim the hotkey {spec} (another app or session holds it)")
        return
    emit("log", text=f"hotkey {spec} ready")
    msg = wt.MSG()
    while user32.GetMessageW(ctypes.byref(msg), None, 0, 0) != 0:
        if msg.message == WM_HOTKEY:
            on_press()


# ---------------------------------------------------------------- guards

# Whisper turbo on the GPU and Kokoro hold about 1.5-2.5 GB of RAM; well past
# that means something is growing, so the helper stops instead of starving the PC.
MEMORY_CEILING_MB = 6000


def take_lock(path):
    """One helper per machine. Windows drops the lock when the process dies,
    however it dies, so a crash never leaves a stale lock behind."""
    import msvcrt
    f = open(path, "a+")
    f.seek(1 << 30)                   # lock a byte far past the PID, so others can still read it
    try:
        msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
    except OSError:
        f.close()
        try:
            with open(path) as g:
                other = g.read(32).strip()
        except OSError:
            other = ""
        return None, other
    f.seek(0)
    f.truncate()
    f.write(str(os.getpid()))
    f.flush()
    return f, None


def watch_parent(pid, on_gone):
    """Exits with the Claude Code process: no orphan holds the GPU and mic."""
    k32 = ctypes.windll.kernel32
    handle = k32.OpenProcess(0x00100000, False, pid)   # SYNCHRONIZE
    if not handle:
        on_gone()                     # already gone
        return
    k32.WaitForSingleObject(handle, 0xFFFFFFFF)
    on_gone()


def watch_memory(on_over):
    import psutil
    me = psutil.Process()
    while not _quitting.is_set():
        mb = me.memory_info().private / 2**20
        if mb > MEMORY_CEILING_MB:
            on_over(mb)
            return
        time.sleep(5)


# ---------------------------------------------------------------- main

_quitting = threading.Event()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--models", required=True)
    ap.add_argument("--hotkey", default="ctrl+alt+v")
    ap.add_argument("--config", default="{}")
    ap.add_argument("--parent", type=int, default=int(os.environ.get("CLAUDE_PID") or 0))
    args = ap.parse_args()
    SETTINGS.update(json.loads(args.config))
    # nothing leaves the PC after setup: Hugging Face libraries may not touch the network
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"

    os.makedirs(args.models, exist_ok=True)
    lock, other = take_lock(os.path.join(os.path.dirname(args.models), "helper.lock"))
    if lock is None:
        emit("error", text=f"voice is already running in another session (helper pid {other or '?'}); stop it there first")
        os._exit(3)

    emit("state", state="starting")
    ducker = Ducker(os.path.join(args.models, "duck-restore.json"))
    holder = {}

    def shutdown(code, why=None):
        if why:
            emit("error", text=why)
        _quitting.set()
        if "s" in holder:
            holder["s"].stop()
        ducker.restore_now()
        time.sleep(0.5)               # the ducker thread puts volumes back
        os._exit(code)                # skip finalizers that can hang on audio/CUDA threads

    if args.parent:
        threading.Thread(target=watch_parent, args=(args.parent, lambda: shutdown(0)), daemon=True).start()
    threading.Thread(target=watch_memory, daemon=True, args=(
        lambda mb: shutdown(4, f"voice helper stopped: it reached {int(mb)} MB of memory (ceiling {MEMORY_CEILING_MB} MB)"),
    )).start()
    speaker = Speaker(args.models, lambda f: holder["l"].push_ref(f) if "l" in holder else None)
    holder["s"] = speaker
    rec = Recognizer(args.models)
    listener = Listener(rec, speaker, ducker)
    holder["l"] = listener

    def on_hotkey():
        SETTINGS["listening"] = not SETTINGS["listening"]
        if not SETTINGS["listening"]:
            speaker.stop()
            ducker.restore_now()
        speaker.chime(SETTINGS["listening"])
        emit("hotkey", listening=SETTINGS["listening"])

    threading.Thread(target=hotkey_loop, args=(args.hotkey, on_hotkey), daemon=True).start()

    # keep ducked while Claude talks; let go once both sides are quiet
    def watch_speech():
        was = False
        while not _quitting.is_set():
            now = speaker.busy()
            if now != was:
                ducker.set_active(now)
                was = now
            time.sleep(0.05)
    threading.Thread(target=watch_speech, daemon=True).start()

    emit("ready", whisper=rec.device, voices=speaker.voices(), settings=SETTINGS)
    emit("state", state="listening" if SETTINGS["listening"] else "muted")

    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except ValueError:
            continue
        cmd = msg.get("cmd")
        if cmd == "say":
            text = msg.get("text", "").strip()
            if text:
                speaker.say(text)
        elif cmd == "stop":
            speaker.stop()
        elif cmd == "listen":
            SETTINGS["listening"] = bool(msg.get("on"))
            if not SETTINGS["listening"]:
                ducker.restore_now()
            emit("state", state="listening" if SETTINGS["listening"] else "muted")
        elif cmd == "config":
            msg.pop("cmd", None)
            SETTINGS.update({k: v for k, v in msg.items() if k in SETTINGS})
            if not SETTINGS["duck"]:
                ducker.restore_now()
            emit("config", settings=SETTINGS)
        elif cmd == "quit":
            break
    # "quit", or stdin closed because the session or its pipe went away
    shutdown(0)


if __name__ == "__main__":
    try:
        main()
    except Exception as ex:  # noqa: BLE001
        emit("error", text=f"helper stopped: {ex}")
        os._exit(1)
