"""Local speaker separation for The Transcriber.

A small speaker-embedding model (WeSpeaker ResNet34, ONNX, run on the CPU with
the onnxruntime forge-voice already has) turns each phrase into a voice
vector; phrases whose vectors are close belong to the same speaker. Nothing
leaves the PC. The model file is fetched once by setup-speakers.ps1.

Voice book: only when the person turns on "remember voices", a speaker's
average voice vector and the name they gave it are kept in
%USERPROFILE%\\.claudeforge\\transcriber\\voices.json, so the next meeting can
name that voice by itself. No audio is ever stored there.
"""

import json
import os

import numpy as np

RATE = 16000
MIN_EMBED_SECONDS = 1.0     # shorter phrases follow the previous speaker of their source
SAME_SPEAKER = 0.50         # cosine at or above: same voice
KNOWN_VOICE = 0.62          # cosine at or above: a remembered voice
MAX_SPEAKERS = 12
SAMPLE_SECONDS = 4.0


def _mel_bank(n_fft=512, n_mels=80, lo=20.0, hi=7600.0):
    def mel(f):
        return 1127.0 * np.log(1.0 + f / 700.0)
    mlo, mhi = mel(lo), mel(hi)
    centers = np.linspace(mlo, mhi, n_mels + 2)
    freqs = mel(np.arange(n_fft // 2 + 1) * RATE / n_fft)
    bank = np.zeros((n_mels, n_fft // 2 + 1), dtype=np.float32)
    for m in range(n_mels):
        left, center, right = centers[m], centers[m + 1], centers[m + 2]
        up = (freqs - left) / (center - left)
        down = (right - freqs) / (right - center)
        bank[m] = np.maximum(0.0, np.minimum(up, down))
    return bank


_BANK = _mel_bank()
_WIN = (0.5 - 0.5 * np.cos(2 * np.pi * np.arange(400) / 399)) ** 0.85  # povey window


def fbank(audio):
    """Kaldi-style 80-dim log mel filterbank, 25 ms / 10 ms, mean-normalized."""
    x = audio.astype(np.float32) * 32768.0
    n = 1 + (len(x) - 400) // 160
    if n < 10:
        return None
    idx = np.arange(400)[None, :] + 160 * np.arange(n)[:, None]
    frames = x[idx]
    frames = frames - frames.mean(axis=1, keepdims=True)
    frames = np.concatenate([frames[:, :1], frames[:, 1:] - 0.97 * frames[:, :-1]], axis=1)
    frames *= _WIN
    power = np.abs(np.fft.rfft(frames, n=512)) ** 2
    feats = np.log(np.maximum(power @ _BANK.T, 1.1920929e-07))
    return (feats - feats.mean(axis=0, keepdims=True)).astype(np.float32)


# SHA-256 of the pinned speaker model (setup-speakers.ps1 checks the download against the same value)
MODEL_SHA256 = "ce2c5db3fb2c438f1d58de35577c951bc27ea0d41ef74968de4a480a1a59e39b"


def check_model(path):
    """Refuses a model file that isn't the pinned one, before it is ever loaded."""
    import hashlib
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    if h.hexdigest() != MODEL_SHA256:
        raise ValueError("speaker.onnx does not match its pinned SHA-256; run /transcribe setup to fetch it again")


class Embedder:
    def __init__(self, model_path):
        check_model(model_path)
        import onnxruntime as ort
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = 2   # stay light beside Whisper
        self.sess = ort.InferenceSession(model_path, opts, providers=["CPUExecutionProvider"])
        self.input = self.sess.get_inputs()[0].name

    def embed(self, audio):
        feats = fbank(audio)
        if feats is None:
            return None
        vec = self.sess.run(None, {self.input: feats[None, :, :]})[0].reshape(-1)
        norm = float(np.linalg.norm(vec))
        return vec / norm if norm > 0 else None


class VoiceBook:
    def __init__(self, path):
        self.path = path
        self.voices = []   # [{"name", "vec"}]

    def load(self):
        try:
            with open(self.path, encoding="utf-8") as f:
                self.voices = [{"name": v["name"], "vec": np.asarray(v["vec"], dtype=np.float32)}
                               for v in json.load(f).get("voices", [])]
        except (OSError, ValueError, KeyError):
            self.voices = []

    def match(self, vec):
        best, name = 0.0, None
        for v in self.voices:
            c = float(np.dot(vec, v["vec"]))
            if c > best:
                best, name = c, v["name"]
        return name if best >= KNOWN_VOICE else None

    def remember(self, name, vec):
        self.load()
        self.voices = [v for v in self.voices if v["name"].lower() != name.lower()]
        self.voices.append({"name": name, "vec": vec})
        os.makedirs(os.path.dirname(self.path), exist_ok=True)
        with open(self.path, "w", encoding="utf-8") as f:
            json.dump({"voices": [{"name": v["name"], "vec": [round(float(x), 5) for x in v["vec"]]}
                                  for v in self.voices]}, f)
        return len(self.voices)

    def forget(self):
        self.voices = []
        try:
            os.remove(self.path)
        except OSError:
            pass


class Speakers:
    """Online clustering: each phrase joins the closest speaker of its source,
    or starts a new one."""

    def __init__(self, embedder, book=None):
        self.embedder = embedder
        self.book = book
        self.reset()

    def reset(self):
        self.list = []          # {"id", "src", "sum", "n", "sample"}
        self.last = {}          # source -> last speaker id

    def _centroid(self, s):
        c = s["sum"] / max(1, s["n"])
        return c / (np.linalg.norm(c) or 1.0)

    def assign(self, src, audio):
        """(speaker id, is_new, known name or None)"""
        vec = self.embedder.embed(audio) if len(audio) >= RATE * MIN_EMBED_SECONDS else None
        if vec is None:
            if src in self.last:
                return self.last[src], False, None
        best, pick = -1.0, None
        if vec is not None:
            for s in self.list:
                if s["src"] != src or s["n"] == 0:
                    continue
                c = float(np.dot(vec, self._centroid(s)))
                if c > best:
                    best, pick = c, s
        if pick is not None and (best >= SAME_SPEAKER or len(self.list) >= MAX_SPEAKERS):
            pick["sum"] = pick["sum"] + vec
            pick["n"] += 1
            self.last[src] = pick["id"]
            return pick["id"], False, None
        sid = f"S{len(self.list) + 1}"
        s = {"id": sid, "src": src, "sum": vec, "n": 1 if vec is not None else 0, "sample": audio[: int(RATE * SAMPLE_SECONDS)].copy()}
        self.list.append(s)
        self.last[src] = sid
        known = self.book.match(vec) if (self.book is not None and vec is not None) else None
        return sid, True, known

    def find(self, sid):
        return next((s for s in self.list if s["id"] == sid), None)

    def sample(self, sid):
        s = self.find(sid)
        return None if s is None else s["sample"]

    def centroid(self, sid):
        s = self.find(sid)
        return None if s is None or s["n"] == 0 else self._centroid(s)
