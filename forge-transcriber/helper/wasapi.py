"""Minimal WASAPI capture for The Transcriber: microphones, and any output
device's loopback (what you hear: Teams, Zoom, Meet in a browser).

Built on comtypes and pycaw's interface definitions, which forge-voice's
environment already has, so nothing new is installed. Audio stays in memory:
nothing here writes a file.
"""

import ctypes
import threading
import time
from ctypes import POINTER, c_ubyte, c_uint32, c_uint64
from ctypes.wintypes import DWORD

import comtypes
import numpy as np
from comtypes import COMMETHOD, GUID, HRESULT, IUnknown
from pycaw.api.audioclient import IAudioClient
from pycaw.api.mmdeviceapi import IMMDeviceEnumerator
from pycaw.constants import CLSID_MMDeviceEnumerator
from pycaw.utils import AudioUtilities
# Imported here, on the main thread at start: loading its DLLs later from a
# capture thread, after the CUDA libraries are in, can hang.
from scipy.signal import resample_poly

E_RENDER, E_CAPTURE = 0, 1
E_CONSOLE = 0
DEVICE_STATE_ACTIVE = 1
SHARED = 0
STREAMFLAGS_LOOPBACK = 0x00020000
BUFFERFLAGS_SILENT = 0x2
CLSCTX_ALL = 23
RATE = 16000


class IAudioCaptureClient(IUnknown):
    _iid_ = GUID("{c8adbd64-e71e-48a0-a4de-185c395cd317}")
    _methods_ = (
        COMMETHOD([], HRESULT, "GetBuffer",
                  (["out"], POINTER(POINTER(c_ubyte)), "ppData"),
                  (["out"], POINTER(c_uint32), "pNumFramesToRead"),
                  (["out"], POINTER(DWORD), "pdwFlags"),
                  (["out"], POINTER(c_uint64), "pu64DevicePosition"),
                  (["out"], POINTER(c_uint64), "pu64QPCPosition")),
        COMMETHOD([], HRESULT, "ReleaseBuffer", (["in"], c_uint32, "NumFramesRead")),
        COMMETHOD([], HRESULT, "GetNextPacketSize", (["out"], POINTER(c_uint32), "pNumFramesInNextPacket")),
    )


def _enumerator():
    return comtypes.CoCreateInstance(CLSID_MMDeviceEnumerator, IMMDeviceEnumerator,
                                     comtypes.CLSCTX_INPROC_SERVER)


def list_devices():
    """{'mics': [...], 'outputs': [...]}, each {id, name, isDefault}."""
    en = _enumerator()
    out = {}
    for key, flow in (("mics", E_CAPTURE), ("outputs", E_RENDER)):
        try:
            default_id = en.GetDefaultAudioEndpoint(flow, E_CONSOLE).GetId()
        except Exception:  # noqa: BLE001  (no device of that kind)
            default_id = None
        rows = []
        for d in AudioUtilities.GetAllDevices(flow, DEVICE_STATE_ACTIVE):
            rows.append({"id": d.id, "name": d.FriendlyName or d.id, "isDefault": d.id == default_id})
        rows.sort(key=lambda r: (not r["isDefault"], r["name"].lower()))
        out[key] = rows
    return out


def _device(en, device_id, flow):
    if device_id in (None, "", "default"):
        return en.GetDefaultAudioEndpoint(flow, E_CONSOLE)
    return en.GetDevice(device_id)


class Capture:
    """Reads one endpoint on its own thread and hands 16 kHz mono float32
    blocks to on_audio(samples). A loopback endpoint sends nothing while the
    PC is silent: those gaps are filled with silence so time keeps moving."""

    def __init__(self, device_id, loopback, on_audio, on_error):
        self.device_id = device_id
        self.loopback = loopback
        self.on_audio = on_audio
        self.on_error = on_error
        self.stopping = threading.Event()
        self.name = ""
        self.thread = threading.Thread(target=self._run, daemon=True)
        self.thread.start()

    def stop(self):
        self.stopping.set()
        self.thread.join(timeout=2)

    def _run(self):
        comtypes.CoInitialize()
        try:
            self._capture()
        except Exception as ex:  # noqa: BLE001
            self.on_error(f"{'system audio' if self.loopback else 'mic'} capture failed: {ex}")
        finally:
            comtypes.CoUninitialize()

    def _capture(self):
        en = _enumerator()
        dev = _device(en, self.device_id, E_RENDER if self.loopback else E_CAPTURE)
        client = dev.Activate(IAudioClient._iid_, CLSCTX_ALL, None).QueryInterface(IAudioClient)
        fmt = client.GetMixFormat()
        wf = fmt.contents
        rate, channels, bits, align = wf.nSamplesPerSec, wf.nChannels, wf.wBitsPerSample, wf.nBlockAlign
        client.Initialize(SHARED, STREAMFLAGS_LOOPBACK if self.loopback else 0, 2_000_000, 0, fmt, None)
        cap = client.GetService(IAudioCaptureClient._iid_).QueryInterface(IAudioCaptureClient)
        g = np.gcd(rate, RATE)
        up, down = RATE // g, rate // g
        client.Start()
        last = time.monotonic()
        try:
            while not self.stopping.is_set():
                got = False
                while cap.GetNextPacketSize() > 0:
                    data, frames, flags, _pos, _qpc = cap.GetBuffer()
                    if frames:
                        if flags & BUFFERFLAGS_SILENT:
                            block = np.zeros((frames, channels), dtype=np.float32)
                        else:
                            raw = ctypes.string_at(data, frames * align)
                            if bits == 32:
                                block = np.frombuffer(raw, dtype=np.float32).reshape(frames, channels)
                            elif bits == 16:
                                block = np.frombuffer(raw, dtype=np.int16).reshape(frames, channels) / 32768.0
                            else:
                                block = np.zeros((frames, channels), dtype=np.float32)
                        mono = block.mean(axis=1).astype(np.float32)
                        self.on_audio(resample_poly(mono, up, down).astype(np.float32))
                        got = True
                    cap.ReleaseBuffer(frames)
                now = time.monotonic()
                if got:
                    last = now
                elif self.loopback and now - last > 0.1:
                    self.on_audio(np.zeros(int((now - last) * RATE), dtype=np.float32))
                    last = now
                time.sleep(0.01)
        finally:
            client.Stop()
