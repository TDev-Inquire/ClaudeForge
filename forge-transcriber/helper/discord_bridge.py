"""Who is speaking in Discord, told by the ForgeSpeakers BetterDiscord plugin.

A tiny HTTP endpoint on 127.0.0.1 only. The plugin (running inside the
person's own Discord) asks GET /status every couple of seconds and, only while
a recording runs, POSTs speaking changes: who started or stopped talking, and
when. Every request carries a token from a file in the person's profile
(%USERPROFILE%\\.claudeforge\\transcriber\\discord-bridge.json), made fresh each
time the helper starts, so another program or web page can't post fake events.
The file goes when the helper stops. Nothing here talks to anything but
127.0.0.1.
"""

import hmac
import json
import os
import secrets
import socket
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = 47821
ORIGINS = ("https://discord.com", "https://ptb.discord.com", "https://canary.discord.com")
LINK_TIMEOUT = 8.0
MAX_BODY = 64 * 1024


def pid_alive(pid):
    """Whether a process with this id is running (Windows)."""
    import ctypes
    k32 = ctypes.windll.kernel32
    h = k32.OpenProcess(0x1000, False, int(pid))  # PROCESS_QUERY_LIMITED_INFORMATION
    if not h:
        return False
    code = ctypes.c_ulong()
    ok = k32.GetExitCodeProcess(h, ctypes.byref(code))
    k32.CloseHandle(h)
    return bool(ok) and code.value == 259  # STILL_ACTIVE


def drop_stale(path):
    """A bridge file left by a helper that died without cleaning up: its token is
    dead weight on disk, so it goes. A live helper's file is left alone."""
    try:
        with open(path, encoding="utf-8") as f:
            pid = json.load(f).get("pid")
    except (OSError, ValueError, AttributeError):
        pid = None
        if not os.path.exists(path):
            return
    try:
        if pid is None or not pid_alive(pid):
            os.remove(path)
    except (OSError, ValueError, TypeError):
        pass


class ExclusiveServer(ThreadingHTTPServer):
    """The port is ours alone: no address reuse, and Windows' exclusive-use flag,
    so another local program can't bind the same port and catch the token or events."""
    allow_reuse_address = False
    daemon_threads = True

    def server_bind(self):
        excl = getattr(socket, "SO_EXCLUSIVEADDRUSE", None)
        if excl is not None:
            self.socket.setsockopt(socket.SOL_SOCKET, excl, 1)
        super().server_bind()


class Bridge:
    def __init__(self, home, is_recording, now_t, on_event, on_link):
        self.is_recording = is_recording
        self.now_t = now_t
        self.on_event = on_event
        self.on_link = on_link
        self.token = secrets.token_hex(24)
        self.last_poll = 0.0
        self.linked = False
        self.info = {}
        bridge = self

        class Handler(BaseHTTPRequestHandler):
            timeout = 5  # a client that opens a connection and sends nothing is dropped

            def log_message(self, *_):
                pass

            def _cors(self):
                origin = self.headers.get("Origin", "")
                if origin in ORIGINS:
                    self.send_header("Access-Control-Allow-Origin", origin)
                    self.send_header("Vary", "Origin")

            def _reply(self, code, body=None):
                data = b"" if body is None else json.dumps(body).encode()
                self.send_response(code)
                self._cors()
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                if data:
                    self.wfile.write(data)

            def _allowed(self):
                # a page that rebinds a name to 127.0.0.1 still sends its own Host
                host = self.headers.get("Host", "")
                if host not in (f"127.0.0.1:{bridge.port}", f"localhost:{bridge.port}"):
                    return False
                origin = self.headers.get("Origin")
                if origin is not None and origin not in ORIGINS:
                    return False
                return hmac.compare_digest(self.headers.get("X-Forge-Token", ""), bridge.token)

            def do_OPTIONS(self):  # noqa: N802
                self.send_response(204 if self.headers.get("Origin", "") in ORIGINS else 403)
                self._cors()
                self.send_header("Access-Control-Allow-Methods", "GET, POST")
                self.send_header("Access-Control-Allow-Headers", "X-Forge-Token, Content-Type")
                self.send_header("Access-Control-Allow-Private-Network", "true")
                self.send_header("Content-Length", "0")
                self.end_headers()

            def do_GET(self):  # noqa: N802
                if not self._allowed():
                    return self._reply(403, {"error": "token"})
                if self.path.split("?")[0] != "/status":
                    return self._reply(404)
                from_discord = self.headers.get("Origin", "") in ORIGINS
                if from_discord:
                    bridge._poll()
                seen = time.monotonic() - bridge.last_poll if bridge.last_poll else None
                # plugin_seen: seconds since ForgeSpeakers last asked (the setup check reads it)
                self._reply(200, {"v": 1, "recording": bool(bridge.is_recording()),
                                  "plugin_seen": None if seen is None else round(seen, 1)})

            def do_POST(self):  # noqa: N802
                if not self._allowed():
                    return self._reply(403, {"error": "token"})
                if self.path.split("?")[0] != "/events":
                    return self._reply(404)
                try:
                    n = int(self.headers.get("Content-Length", "0") or 0)
                except ValueError:
                    return self._reply(400)
                if n <= 0 or n > MAX_BODY:
                    return self._reply(413)
                try:
                    msg = json.loads(self.rfile.read(n))
                except ValueError:
                    return self._reply(400)
                bridge._poll()
                if not bridge.is_recording():
                    return self._reply(409, {"recording": False})
                bridge._take(msg if isinstance(msg, dict) else {})
                self._reply(200, {"ok": True})

        drop_stale(os.path.join(home, "discord-bridge.json"))
        try:
            self.server = ExclusiveServer(("127.0.0.1", PORT), Handler)
        except OSError:
            self.server = ExclusiveServer(("127.0.0.1", 0), Handler)
        self.port = self.server.server_address[1]
        self.file = os.path.join(home, "discord-bridge.json")
        os.makedirs(home, exist_ok=True)
        with open(self.file, "w", encoding="utf-8") as f:
            json.dump({"port": self.port, "token": self.token, "pid": os.getpid()}, f)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        threading.Thread(target=self._watch_link, daemon=True).start()

    def _poll(self):
        self.last_poll = time.monotonic()
        if not self.linked:
            self.linked = True
            self.on_link(True)

    def _watch_link(self):
        while True:
            time.sleep(2)
            if self.linked and time.monotonic() - self.last_poll > LINK_TIMEOUT:
                self.linked = False
                self.on_link(False)

    def _take(self, msg):
        now_wall = time.time() * 1000
        now_t = self.now_t()
        me = str(msg.get("self", ""))
        if isinstance(msg.get("members"), list):
            members = [{"userId": str(m.get("userId", ""))[:40], "name": str(m.get("name", ""))[:80],
                        "username": str(m.get("username", ""))[:80]}
                       for m in msg["members"][:200] if isinstance(m, dict)]
            names = [m["name"] for m in members]
            channel = str(msg.get("channel", ""))[:100]
            server = str(msg.get("server", ""))[:100]
            self.on_event("discord_members", names=[n for n in names if n], members=members,
                          channel=channel, channelId=str(msg.get("channelId", ""))[:40],
                          server=server, serverId=str(msg.get("serverId", ""))[:40],
                          me=next((str(m.get("name", ""))[:80] for m in msg["members"]
                                   if isinstance(m, dict) and str(m.get("userId")) == me), ""))
        for ev in msg.get("events", [])[:200] if isinstance(msg.get("events"), list) else []:
            if not isinstance(ev, dict) or ev.get("kind") not in ("start", "stop"):
                continue
            try:
                at = float(ev.get("at", now_wall))
            except (TypeError, ValueError):
                at = now_wall
            # its wall time onto the recording's clock: back by how long ago it happened
            t = max(0.0, now_t - max(0.0, min(30000.0, now_wall - at)) / 1000)
            uid = str(ev.get("userId", ""))[:40]
            self.on_event("discord", kind=ev["kind"], t=round(t, 2), userId=uid,
                          name=str(ev.get("name", ""))[:80], username=str(ev.get("username", ""))[:80],
                          isSelf=uid == me)

    def close(self):
        try:
            self.server.shutdown()
        except Exception:  # noqa: BLE001
            pass
        try:
            os.remove(self.file)
        except OSError:
            pass
