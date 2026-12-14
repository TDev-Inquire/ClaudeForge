"""Who is talking in Discord, read off the screen, locally.

Discord draws a green ring around a speaking person's avatar (voice channel
list) and a green border around their tile (call grid). While a phrase is
being heard, this looks at the Discord window once a second, finds that
green, and reads the name next to it, so a voice the speaker model separated
can be named by itself.

Light by design: one window capture (no other part of the screen) per second
and only while someone is talking; the cheap colour check runs on every
frame, the OCR (Windows' own, through one long-running names.ps1 -Serve)
only when the layout is new or stale. Frames stay in memory; the picture
handed to OCR is a temp file deleted right after. Nothing leaves the PC.
"""

import ctypes
import ctypes.wintypes as wt
import json
import os
import subprocess
import tempfile
import threading
import time

import numpy as np
from scipy import ndimage  # imported on the main thread at start (see wasapi.py)

user32 = ctypes.windll.user32
gdi32 = ctypes.windll.gdi32
for fn, res, args in (
    ("GetWindowDC", wt.HDC, [wt.HWND]),
    ("ReleaseDC", ctypes.c_int, [wt.HWND, wt.HDC]),
    ("PrintWindow", wt.BOOL, [wt.HWND, wt.HDC, wt.UINT]),
    ("GetWindowRect", wt.BOOL, [wt.HWND, ctypes.POINTER(wt.RECT)]),
    ("IsWindow", wt.BOOL, [wt.HWND]),
    ("IsIconic", wt.BOOL, [wt.HWND]),
):
    f = getattr(user32, fn)
    f.restype, f.argtypes = res, args
for fn, res, args in (
    ("CreateCompatibleDC", wt.HDC, [wt.HDC]),
    ("CreateCompatibleBitmap", wt.HBITMAP, [wt.HDC, ctypes.c_int, ctypes.c_int]),
    ("SelectObject", wt.HGDIOBJ, [wt.HDC, wt.HGDIOBJ]),
    ("DeleteObject", wt.BOOL, [wt.HGDIOBJ]),
    ("DeleteDC", wt.BOOL, [wt.HDC]),
    ("GetDIBits", ctypes.c_int, [wt.HDC, wt.HBITMAP, wt.UINT, wt.UINT, ctypes.c_void_p, ctypes.c_void_p, wt.UINT]),
):
    f = getattr(gdi32, fn)
    f.restype, f.argtypes = res, args


class BITMAPINFOHEADER(ctypes.Structure):
    _fields_ = [("biSize", wt.DWORD), ("biWidth", wt.LONG), ("biHeight", wt.LONG), ("biPlanes", wt.WORD),
                ("biBitCount", wt.WORD), ("biCompression", wt.DWORD), ("biSizeImage", wt.DWORD),
                ("biXPelsPerMeter", wt.LONG), ("biYPelsPerMeter", wt.LONG), ("biClrUsed", wt.DWORD),
                ("biClrImportant", wt.DWORD)]


def capture(hwnd):
    """The window as an RGB array (height, width, 3), or None."""
    if not user32.IsWindow(hwnd) or user32.IsIconic(hwnd):
        return None
    r = wt.RECT()
    user32.GetWindowRect(hwnd, ctypes.byref(r))
    w, h = r.right - r.left, r.bottom - r.top
    if w < 100 or h < 100:
        return None
    wdc = user32.GetWindowDC(hwnd)
    mdc = gdi32.CreateCompatibleDC(wdc)
    bmp = gdi32.CreateCompatibleBitmap(wdc, w, h)
    old = gdi32.SelectObject(mdc, bmp)
    try:
        if not user32.PrintWindow(hwnd, mdc, 2):  # PW_RENDERFULLCONTENT
            return None
        bi = BITMAPINFOHEADER(ctypes.sizeof(BITMAPINFOHEADER), w, -h, 1, 32, 0, 0, 0, 0, 0, 0)
        buf = np.empty((h, w, 4), dtype=np.uint8)
        if gdi32.GetDIBits(mdc, bmp, 0, h, buf.ctypes.data, ctypes.byref(bi), 0) != h:
            return None
        return buf[:, :, 2::-1].copy()  # BGRA -> RGB
    finally:
        gdi32.SelectObject(mdc, old)
        gdi32.DeleteObject(bmp)
        gdi32.DeleteDC(mdc)
        user32.ReleaseDC(hwnd, wdc)


# Discord's "speaking" green (#23A55A), and the older #3BA55C, with room for scaling blur.
def green_mask(rgb):
    r, g, b = (rgb[:, :, i].astype(np.int16) for i in range(3))
    return (np.abs(r - 40) < 35) & (np.abs(g - 165) < 30) & (np.abs(b - 92) < 30) & (g - r > 90)


def rings(rgb):
    """Boxes (x0, y0, x1, y1) of hollow green shapes: avatar rings and tile borders.
    Filled green (status dots, buttons) and text are left out."""
    mask = green_mask(rgb)
    if mask.sum() < 30:
        return []
    labels, n = ndimage.label(mask, structure=np.ones((3, 3)))
    out = []
    for i, sl in enumerate(ndimage.find_objects(labels), start=1):
        if sl is None:
            continue
        ys, xs = sl
        h, w = ys.stop - ys.start, xs.stop - xs.start
        if w < 18 or h < 18 or w > 2000:
            continue
        fill = float((labels[sl] == i).sum()) / (w * h)
        if fill > 0.45:          # a filled shape, not a ring
            continue
        if 0.6 < w / h < 1.6 or (w > 120 and h > 80):   # round avatar ring, or a tile border
            out.append((xs.start, ys.start, xs.stop, ys.stop))
    return out


def name_for(box, lines):
    """The text that labels a ring: inside a tile border (its lowest line), or to the
    right of an avatar ring on the same row."""
    x0, y0, x1, y1 = box
    w, h = x1 - x0, y1 - y0
    if w > 120 and h > 80:
        inside = [l for l in lines if l["x"] >= x0 and l["x"] + l["w"] <= x1 + 4 and l["y"] >= y0 and l["y"] + l["h"] <= y1 + 4]
        inside.sort(key=lambda l: -l["y"])
        return inside[0]["text"] if inside else None
    cy = (y0 + y1) / 2
    beside = [l for l in lines if abs(l["y"] + l["h"] / 2 - cy) <= h * 0.6 and x1 - 4 <= l["x"] <= x1 + 60]
    beside.sort(key=lambda l: l["x"])
    return beside[0]["text"] if beside else None


class Ocr:
    """One names.ps1 -Serve process for every frame."""

    def __init__(self, script):
        flags = 0x08000000  # CREATE_NO_WINDOW
        # by full path, from the script's own folder: a bare "powershell" also searches the current folder
        system32 = os.path.join(os.environ.get("SystemRoot", r"C:\Windows"), "System32")
        self.p = subprocess.Popen(
            [os.path.join(system32, "WindowsPowerShell", "v1.0", "powershell.exe"),
             "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, "-Serve"],
            cwd=os.path.dirname(os.path.abspath(script)),
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            text=True, encoding="utf-8", creationflags=flags)

    def read(self, rgb):
        fd, path = tempfile.mkstemp(prefix="tx-frame-", suffix=".bmp")
        os.close(fd)
        try:
            write_bmp(path, rgb)
            self.p.stdin.write(path + "\n")
            self.p.stdin.flush()
            line = self.p.stdout.readline()
            return json.loads(line).get("lines", []) if line else []
        finally:
            try:
                os.remove(path)
            except OSError:
                pass

    def close(self):
        try:
            self.p.stdin.close()
            self.p.wait(timeout=3)
        except Exception:  # noqa: BLE001
            self.p.kill()


def write_bmp(path, rgb):
    h, w, _ = rgb.shape
    row = (w * 3 + 3) & ~3
    data = np.zeros((h, row), dtype=np.uint8)
    data[:, : w * 3] = rgb[::-1, :, ::-1].reshape(h, w * 3)  # bottom-up BGR
    size = 54 + data.size
    header = b"BM" + size.to_bytes(4, "little") + b"\0\0\0\0" + (54).to_bytes(4, "little")
    info = (40).to_bytes(4, "little") + w.to_bytes(4, "little") + h.to_bytes(4, "little", signed=True) + \
        (1).to_bytes(2, "little") + (24).to_bytes(2, "little") + b"\0" * 24
    with open(path, "wb") as f:
        f.write(header + info + data.tobytes())


class Watcher:
    """Runs while recording. is_talking() says whether a phrase is being heard;
    on_active(names) gets the names lit up in that frame."""

    LAYOUT_TTL = 20.0

    def __init__(self, hwnd, script, is_talking, on_active, on_error):
        self.hwnd = hwnd
        self.script = script
        self.is_talking = is_talking
        self.on_active = on_active
        self.on_error = on_error
        self.stopping = threading.Event()
        self.ocr = None
        self.lines = []
        self.layout_at = 0.0
        self.frames = 0
        threading.Thread(target=self._run, daemon=True).start()

    def stop(self):
        self.stopping.set()

    def _names(self, rgb, boxes):
        stale = time.monotonic() - self.layout_at > self.LAYOUT_TTL
        names = [name_for(b, self.lines) for b in boxes]
        if stale or any(n is None for n in names):
            if self.ocr is None:
                self.ocr = Ocr(self.script)
            self.lines = self.ocr.read(rgb)
            self.layout_at = time.monotonic()
            names = [name_for(b, self.lines) for b in boxes]
        return sorted({n.strip() for n in names if n and n.strip()})

    def _run(self):
        try:
            while not self.stopping.wait(1.0):
                if not self.is_talking():
                    continue
                rgb = capture(self.hwnd)
                if rgb is None:
                    continue
                self.frames += 1
                boxes = rings(rgb)
                if boxes:
                    names = list(dict.fromkeys(self._names(rgb, boxes)))  # the same person can light up in the list and on a tile
                    if names:
                        self.on_active(names)
                del rgb
        except Exception as ex:  # noqa: BLE001
            self.on_error(f"Discord watch stopped: {ex}")
        finally:
            if self.ocr is not None:
                self.ocr.close()
