"""Lines Discord's speaking flags up with the computer audio the helper hears.

Discord flags a person as talking when their packets arrive; the voice reaches
the speakers (and the loopback capture) a little later, after Discord's jitter
buffer and Windows' audio buffers. This measures that gap from the recording
itself: how voice activity on the computer audio lines up with "someone on the
call is talking", at lags from -1.5 s to +1.5 s, and keeps a smoothed offset
to add to Discord's times.
"""

import collections
import threading

import numpy as np

BIN = 0.05          # seconds per bin
WINDOW = 120.0      # seconds of history compared
MAX_LAG = 1.5       # seconds either way


class Sync:
    def __init__(self):
        self.lock = threading.Lock()
        self.vad = collections.deque(maxlen=int(WINDOW / 0.01) + 500)  # (t, voiced) per 10 ms frame
        self.spans = collections.deque(maxlen=4000)                    # [t0, t1|None] per non-self talker
        self.open = {}
        self.offset = 0.0
        self.score = 0.0
        self.samples = 0

    def frame(self, t, voiced):
        self.vad.append((t, voiced))

    def discord(self, kind, user, t, is_self):
        if is_self:
            return
        with self.lock:
            if kind == "start" and user not in self.open:
                span = [t, None]
                self.open[user] = span
                self.spans.append(span)
            elif kind == "stop" and user in self.open:
                self.open.pop(user)[1] = t

    def calibrate(self, now):
        """Re-measures the gap; returns (offset, score) when the measure was good enough to use."""
        with self.lock:
            vad = list(self.vad)
            spans = [(a, b if b is not None else now) for a, b in self.spans]
        if len(vad) < 3000 or not spans:
            return None
        t0 = max(vad[0][0], now - WINDOW)
        n = int((now - t0) / BIN)
        if n < 400:
            return None
        audio = np.zeros(n)
        count = np.zeros(n)
        for t, v in vad:
            i = int((t - t0) / BIN)
            if 0 <= i < n:
                audio[i] += v
                count[i] += 1
        audio = np.where(count > 0, audio / np.maximum(count, 1), 0.0)
        flags = np.zeros(n)
        for a, b in spans:
            i, j = int((a - t0) / BIN), int((b - t0) / BIN) + 1
            if j > 0 and i < n:
                flags[max(0, i):min(n, j)] = 1.0
        if audio.std() < 0.05 or flags.std() < 0.05:
            return None  # nothing to line up: always quiet or always "talking"
        a = (audio - audio.mean()) / audio.std()
        f = (flags - flags.mean()) / flags.std()
        k = int(MAX_LAG / BIN)
        best, best_lag, zero = -1.0, 0, 0.0
        for lag in range(-k, k + 1):
            # audio at i matches Discord at i - lag: Discord leads the audio by `lag` bins
            if lag >= 0:
                c = float(np.mean(a[lag:] * f[: n - lag]))
            else:
                c = float(np.mean(a[: n + lag] * f[-lag:]))
            if lag == 0:
                zero = c
            if c > best:
                best, best_lag = c, lag
        if best < 0.15 or best - zero < 0.01 and best_lag != 0:
            return None
        lag = best_lag * BIN
        self.samples += 1
        # the first good measure counts fully; then smooth, so one noisy minute can't swing it
        self.offset = lag if self.samples == 1 else 0.7 * self.offset + 0.3 * lag
        self.score = best
        return round(self.offset, 2), round(best, 2)
