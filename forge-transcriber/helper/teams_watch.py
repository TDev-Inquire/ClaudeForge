"""Reads who is in a Teams meeting, and who is talking, from the Teams window's
accessibility tree (Windows UI Automation). Read only: it never clicks, types,
focuses or sends anything; it only reads names and states the way a screen
reader does. No screenshots, nothing leaves this PC.

As a script it is a probe, for finding out what a given Teams build exposes:

    python teams_watch.py windows           list Teams windows (titles masked)
    python teams_watch.py dump [--raw]      one pass over the meeting window's tree
    python teams_watch.py watch 30          print what changes in the tree, for 30 s

Names are masked in the probe's output unless --raw is given.
"""

import ctypes
import ctypes.wintypes as wt
import json
import os
import re
import sys
import time

TX_HOME = os.path.join(os.environ.get("USERPROFILE", ""), ".claudeforge", "transcriber")
TEAMS_EXES = {"ms-teams.exe", "teams.exe", "msteams.exe"}

# ---------------------------------------------------------------- UI Automation through comtypes

_uia = None
_UIA = None


def uia():
    """The IUIAutomation object, its type wrappers generated into our own folder
    (never into the Python environment we borrow)."""
    global _uia, _UIA
    if _uia is not None:
        return _uia, _UIA
    import comtypes
    import comtypes.client
    import comtypes.gen
    gen = os.path.join(TX_HOME, "comtypes_gen")
    os.makedirs(gen, exist_ok=True)
    comtypes.client.gen_dir = gen
    if gen not in comtypes.gen.__path__:
        comtypes.gen.__path__.insert(0, gen)
    try:
        comtypes.CoInitializeEx(comtypes.COINIT_MULTITHREADED)
    except OSError:
        pass  # already initialised on this thread
    _UIA = comtypes.client.GetModule("UIAutomationCore.dll")
    _uia = comtypes.client.CreateObject(_UIA.CUIAutomation, interface=_UIA.IUIAutomation)
    return _uia, _UIA


CONTROL_TYPES = {
    50000: "Button", 50002: "CheckBox", 50003: "ComboBox", 50004: "Edit", 50005: "Hyperlink", 50006: "Image",
    50007: "ListItem", 50008: "List", 50011: "MenuItem", 50018: "Tab", 50019: "TabItem", 50020: "Text",
    50021: "ToolBar", 50025: "Custom", 50026: "Group", 50028: "DataGrid", 50029: "DataItem", 50030: "Document",
    50032: "Window", 50033: "Pane", 50036: "Table",
}

# ---------------------------------------------------------------- Teams windows


def _exe_of(hwnd):
    pid = wt.DWORD()
    ctypes.windll.user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
    h = ctypes.windll.kernel32.OpenProcess(0x1000, False, pid.value)
    if not h:
        return "", pid.value
    buf = ctypes.create_unicode_buffer(520)
    n = wt.DWORD(520)
    ok = ctypes.windll.kernel32.QueryFullProcessImageNameW(h, 0, buf, ctypes.byref(n))
    ctypes.windll.kernel32.CloseHandle(h)
    return (os.path.basename(buf.value).lower() if ok else ""), pid.value


def teams_windows():
    """Visible top-level windows of new or classic Teams: [{hwnd, title}]."""
    out = []
    user32 = ctypes.windll.user32

    @ctypes.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)
    def each(hwnd, _):
        if user32.IsWindowVisible(hwnd):
            exe, _pid = _exe_of(hwnd)
            if exe in TEAMS_EXES:
                n = user32.GetWindowTextLengthW(hwnd)
                buf = ctypes.create_unicode_buffer(n + 1)
                user32.GetWindowTextW(hwnd, buf, n + 1)
                if buf.value.strip():
                    out.append({"hwnd": int(hwnd), "title": buf.value})
        return True

    user32.EnumWindows(each, 0)
    return out


def meeting_window(wins=None):
    """The window that holds the call: Teams names meeting windows after the
    meeting, and the main window "… | Microsoft Teams"; a separate window that
    isn't the main one is most likely the call."""
    wins = teams_windows() if wins is None else wins
    if not wins:
        return None
    calls = [w for w in wins if re.search(r"meeting|call|meet now|\| *calls?", w["title"], re.I)]
    others = [w for w in wins if not re.search(r"\| *Microsoft Teams$", w["title"]) and w not in calls]
    return (calls or others or wins)[0]


# ---------------------------------------------------------------- reading the tree


def _props(el):
    def get(fn):
        try:
            v = fn()
            return v if isinstance(v, (int, bool)) else (str(v) if v is not None else "")
        except Exception:  # noqa: BLE001
            return ""
    return {
        "type": CONTROL_TYPES.get(get(lambda: el.CurrentControlType), str(get(lambda: el.CurrentControlType))),
        "name": get(lambda: el.CurrentName),
        "aid": get(lambda: el.CurrentAutomationId),
        "cls": get(lambda: el.CurrentClassName),
        "status": get(lambda: el.CurrentItemStatus),
        "help": get(lambda: el.CurrentHelpText),
        "aria": get(lambda: el.CurrentAriaProperties),
        "role": get(lambda: el.CurrentAriaRole),
        "desc": get(lambda: el.CurrentLocalizedControlType),
    }


def snapshot(hwnd, max_nodes=6000, max_depth=40):
    """Every element under the window as a flat list: {path, type, name, aid, cls,
    status, help, aria, role}. Path is the chain of child indexes, stable while
    the layout is."""
    auto, _ = uia()
    root = auto.ElementFromHandle(hwnd)
    walker = auto.ControlViewWalker
    out = []
    stack = [(root, "0", 0)]
    while stack and len(out) < max_nodes:
        el, path, depth = stack.pop()
        node = _props(el)
        node["path"] = path
        out.append(node)
        if depth >= max_depth:
            continue
        kids = []
        try:
            c = walker.GetFirstChildElement(el)
            while c is not None and len(kids) < 400:
                kids.append(c)
                c = walker.GetNextSiblingElement(c)
        except Exception:  # noqa: BLE001
            pass
        for i in range(len(kids) - 1, -1, -1):
            stack.append((kids[i], f"{path}.{i}", depth + 1))
    return out


# property ids: name, automation id, class, control type, item status, help text, aria properties, aria role
_PROPS = {"name": 30005, "aid": 30011, "cls": 30012, "type": 30003, "status": 30026, "help": 30013, "aria": 30102, "role": 30101}


def snapshot_fast(hwnd, scope_el=None):
    """The same list as snapshot, in one cross-process call: every element under
    the window with its properties cached together. Paths here are the element's
    order in the tree, stable while the layout is. Fast enough to poll."""
    auto, U = uia()
    root = scope_el if scope_el is not None else auto.ElementFromHandle(hwnd)
    req = auto.CreateCacheRequest()
    for pid in _PROPS.values():
        req.AddProperty(pid)
    req.TreeScope = 1  # cache each element's own properties (TreeScope_Element)
    found = root.FindAllBuildCache(7, auto.CreateTrueCondition(), req)
    out = []
    for i in range(found.Length):
        el = found.GetElement(i)

        def get(pid, el=el):
            try:
                v = el.GetCachedPropertyValue(pid)
                return v if isinstance(v, int) else ("" if v is None else str(v))
            except Exception:  # noqa: BLE001
                return ""
        t = get(_PROPS["type"])
        out.append({
            "path": str(i), "type": CONTROL_TYPES.get(t, str(t)), "name": get(_PROPS["name"]), "aid": get(_PROPS["aid"]),
            "cls": get(_PROPS["cls"]), "status": get(_PROPS["status"]), "help": get(_PROPS["help"]),
            "aria": get(_PROPS["aria"]), "role": get(_PROPS["role"]), "desc": "",
        })
    return out


# ---------------------------------------------------------------- what Teams says about people

# words Teams puts around a participant's name on tiles and in the roster
_SPEAKING = re.compile(r"\b(is )?speaking\b|\btalking\b|\bunmuted, speaking\b", re.I)
_STATES = re.compile(
    r",?\s*\b(muted|unmuted|speaking|talking|video (?:is )?(?:on|off)|camera (?:is )?(?:on|off)|organi[sz]er|presenter|"
    r"attendee|guest|external|\(guest\)|\(external\)|\(unverified\)|raised (?:their )?hand|hand raised|pinned|spotlighted|"
    r"in this meeting|has joined|joined|left|you)\b",
    re.I,
)


def person_name(label):
    """The name in a tile's or roster row's label, without the states Teams adds."""
    n = _STATES.sub("", label)
    n = re.sub(r"\s*[,;|]\s*$", "", n).strip(" ,;|-")
    return n


def people(nodes):
    """Who the tree shows, and who it marks as speaking: ({name}, {speaking names}).
    Built from labels of tiles and roster items; the exact wording differs per
    Teams build, which is what the probe is for."""
    everyone, talking = set(), set()
    for n in nodes:
        text = " ".join(x for x in (n["name"], n["status"], n["help"], n["aria"]) if x)
        if not text or n["type"] not in ("ListItem", "Group", "Custom", "Button", "Image", "Text", "DataItem", "Pane"):
            continue
        if _SPEAKING.search(text) or re.search(r"\b(muted|unmuted|video (?:on|off)|camera (?:on|off))\b", text, re.I):
            who = person_name(n["name"] or text)
            if 1 < len(who) <= 60 and not re.search(r"https?://|\d{4,}", who):
                everyone.add(who)
                if _SPEAKING.search(text):
                    talking.add(who)
    return everyone, talking


# ---------------------------------------------------------------- the probe

UI_WORDS = {
    "microsoft", "teams", "meeting", "meet", "now", "call", "chat", "people", "participants", "share", "leave", "mute",
    "unmute", "muted", "unmuted", "camera", "video", "on", "off", "more", "react", "raise", "hand", "view", "apps",
    "speaking", "talking", "in", "this", "the", "a", "an", "and", "or", "of", "to", "is", "are", "you", "your", "me",
    "organizer", "organiser", "presenter", "attendee", "guest", "external", "unverified", "pinned", "spotlight",
    "gallery", "speaker", "together", "mode", "focus", "content", "screen", "sharing", "stop", "start", "recording",
    "transcription", "captions", "live", "close", "open", "minimize", "maximize", "restore", "back", "next", "search",
    "settings", "notifications", "activity", "calendar", "calls", "files", "join", "joined", "left", "has", "invite",
    "copy", "link", "lobby", "admit", "waiting", "everyone", "mic", "microphone", "audio", "device", "devices",
}


def mask(text):
    """Names out, Teams' own words kept: each capitalised word that isn't a known
    UI word becomes its first letter and a dot; emails, numbers and IDs go."""
    text = re.sub(r"\S+@\S+", "<email>", text)
    text = re.sub(r"\b[0-9a-f]{8}-[0-9a-f-]{20,}\b", "<id>", text, flags=re.I)
    text = re.sub(r"\d{3,}", "<n>", text)
    return re.sub(r"\b([A-Z][\w'’-]*)", lambda m: m.group(1) if m.group(1).lower() in UI_WORDS else m.group(1)[0] + ".", text)


def _show(node, raw):
    f = (lambda s: s) if raw else mask
    bits = [node["type"]]
    for k in ("name", "status", "help", "aria"):
        if node[k]:
            bits.append(f"{k}={f(node[k])!r}")
    if node["aid"]:
        bits.append(f"aid={f(node['aid'])!r}")
    if node["cls"]:
        bits.append(f"cls={node['cls']!r}")
    return " ".join(bits)


def main(argv):
    raw = "--raw" in argv
    args = [a for a in argv if not a.startswith("--")]
    cmd = args[0] if args else "windows"
    wins = teams_windows()
    if cmd == "windows":
        for w in wins:
            print(w["hwnd"], mask(w["title"]) if not raw else w["title"])
        if not wins:
            print("no Teams window is open")
        return
    win = meeting_window(wins)
    if win is None:
        print("no Teams window is open")
        return
    print("window:", mask(win["title"]) if not raw else win["title"])
    if cmd == "dump":
        t0 = time.perf_counter()
        nodes = snapshot(win["hwnd"])
        dt = time.perf_counter() - t0
        t1 = time.perf_counter()
        fast = snapshot_fast(win["hwnd"])
        print(f"(batched read: {len(fast)} elements in {time.perf_counter() - t1:.2f} s)")
        for n in nodes:
            if n["name"] or n["status"] or n["aria"] or n["help"]:
                print("  " * min(12, n["path"].count(".")) + _show(n, raw))
        everyone, talking = people(nodes)
        print(f"\n{len(nodes)} elements read in {dt:.2f} s")
        print("people:", sorted(mask(p) if not raw else p for p in everyone))
        print("speaking:", sorted(mask(p) if not raw else p for p in talking))
    elif cmd == "watch":
        secs = float(args[1]) if len(args) > 1 else 30.0
        prev = {}
        end = time.time() + secs
        slow = []
        while time.time() < end:
            t0 = time.perf_counter()
            nodes = snapshot_fast(win["hwnd"])
            slow.append(time.perf_counter() - t0)
            now = {n["path"]: n for n in nodes}
            stamp = time.strftime("%H:%M:%S")
            if prev:
                for p, n in now.items():
                    o = prev.get(p)
                    if o is None:
                        continue
                    for k in ("name", "status", "help", "aria"):
                        if o[k] != n[k]:
                            print(f"{stamp} {n['type']} {k}: {mask(o[k]) if not raw else o[k]!r} -> {mask(n[k]) if not raw else n[k]!r}")
                _, talking = people(nodes)
                print(f"{stamp} speaking: {sorted(mask(p) if not raw else p for p in talking)}") if talking else None
            prev = now
            time.sleep(max(0.0, 0.2 - (time.perf_counter() - t0)))
        print(f"passes: {len(slow)}, median read {sorted(slow)[len(slow) // 2]:.2f} s" if slow else "no passes")


if __name__ == "__main__":
    main(sys.argv[1:])
