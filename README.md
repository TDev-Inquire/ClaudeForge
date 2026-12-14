# ClaudeForge

Themes and mods for the Claude desktop app's Code tab and Claude Code, built on Claude Code's plugin and theme API. Nothing is patched or injected: each one is a normal plugin you install, switch off or remove with one command.

## Mods

| Mod | What it does |
|---|---|
| **nightforge** | Theme set with four looks: **Nightforge** (default, violet-black, cyan accent), **Terminal Bloom** (phosphor green, mono), **Lumen** (slate, periwinkle, roomy text) and **Daybreak** (light paper, ink blue), plus nine animated scenes, each with its own palette: **Synthwave**, **Forge**, **Rain Window**, **Deep Space**, **Aurora**, **Glyph Rain**, **Lo-fi Room**, **Koi Pond** and **Vapor Grid**. A **⚙** chip above the prompt opens the Appearance menu: theme (keys 1–9, 0), window (Solid or Glass) and see-through (Off, 90%, 80%, 70%). Scenes respect reduced motion. Choices are saved for new sessions. |
| **synthwave** | Animated neon sunset: glowing striped sun, aurora, shooting stars, swaying palms, a rolling neon grid and faint scanlines. Respects reduced motion. (Also included in the nightforge set.) |
| **forge-persist** | **∞ Persist**: keeps Claude working until a verify command you choose passes, with a deadline (up to 24 h), an attempt cap, stuck detection, protected files and a `BLOCKED:` escape. **⧉ Prefix with this chat's context** puts a short briefing of the chat in front of the goal. Esc pauses. Press **∞ Persist** in the band or type `/persist`. |
| **forge-voice** | Hands-free local voice mode on Windows: talk from anywhere, hear replies, interrupt by talking. Whisper and Kokoro run on your PC; no audio leaves it. |
| **ref-threads** | Right-click go-to for files, PRs, commits, links, sessions and artifacts in the chat; quiet chips link references that repeat. |
| **forge-transcriber** | The Transcriber: fully local meeting transcription (mic + system audio), speaker separation and naming, local notes. `/transcribe`. |
| **forge-discord** | ForgeSpeakers, a BetterDiscord plugin that tells The Transcriber who is speaking (with user IDs), and `/discord-setup`, a checked step-by-step install. |

### Commands (nightforge)

- `/themes` lists the themes, `/themes <name>` switches, `/themes next` cycles, `/themes menu` opens the menu.
- `/themes glass` / `/themes solid`: messages and panels see-through over the backdrop, or opaque.
- `/themes fade 80` / `/themes fade off`: fades the whole Claude window so the desktop shows through (Windows only).

The see-through fade is `themes/nightforge/tools/claude-glass.ps1`, which uses Windows' own window transparency; nothing in the app is patched. The first time you turn it on, a popup says what the script does and asks before it runs. You can also run it by hand: `claude-glass.ps1 -Opacity 80`, `-Off`, `-List`. Claude's window is GPU-drawn, so colour-key cutouts and acrylic blur-behind don't work on it: a whole-window fade is the effect Windows supports.

## Install

Every mod below is a plugin in the ClaudeForge marketplace (`claudeforge`). Add the marketplace once, then install the mods you want.

At the prompt of a terminal Claude Code session:

```
/plugin marketplace add TDev-Inquire/ClaudeForge
/plugin install nightforge@claudeforge
```

From a shell:

```
claude plugin marketplace add TDev-Inquire/ClaudeForge
claude plugin install nightforge@claudeforge
```

Swap `nightforge` for any of: `synthwave`, `forge-persist`, `forge-voice`, `ref-threads`, `forge-transcriber`, `forge-discord`.

In the desktop app: click + next to the prompt box, then Plugins, Add marketplace with `TDev-Inquire/ClaudeForge`, then Add plugin.

The themes apply to Claude Code sessions (the desktop app's Code tab, the terminal). The regular Chat tab and artifact pages are web pages and are not themed.

- Switch off: `claude plugin disable <mod>@claudeforge`
- Remove: `claude plugin uninstall <mod>@claudeforge`
- Update: `claude plugin marketplace update claudeforge`, then `claude plugin update <mod>@claudeforge`

## What each mod can access

Every mod runs with your own Windows user's permissions, like any Claude Code plugin. Here is what each one
actually uses. All of them are optional: install only the ones you want.

| Mod | Mic / audio | Screen | Other people's data | Runs programs | Network |
|---|---|---|---|---|---|
| **nightforge** | none | none | none | PowerShell `claude-glass.ps1`, only for see-through, after you agree in a popup | none |
| **synthwave** | none | none | none | none | none |
| **forge-persist** | none | none | none | your verify command, repeatedly, until it passes or a limit stops it | none |
| **forge-voice** | mic while voice mode is on; lowers other apps' volume while speaking | none | none | its Python helper | setup downloads only |
| **ref-threads** | none | none | none | none; opens a file or link only when you click it | none |
| **forge-transcriber** | mic and computer audio (other people's voices) | one capture at Start to read names (can be turned off), deleted right away | voices, names; voiceprints only if you turn on Remember voices | its Python helper, PowerShell OCR, local Ollama | setup downloads; `127.0.0.1` only at run time |
| **forge-discord** | none | none | Discord user IDs and names of people in your voice channel | changes your Discord install (BetterDiscord) | `127.0.0.1` only |

**Before recording anyone,** read *Use it responsibly* in [forge-transcriber/README.md](forge-transcriber/README.md):
recording and voiceprint laws differ by place, and getting consent is up to you.

**Nothing phones home.** No mod has telemetry, analytics or an update server of its own. Text goes to Claude
only when you send it.

**Updates are code.** Updating a mod runs its new code on your PC. Read the changes in this repo before you update
if that matters to you, and report anything worrying as [SECURITY.md](SECURITY.md) explains.

## Third-party software

This repo holds only ClaudeForge's own code: no models, binaries or copies of other projects. forge-voice, forge-transcriber and forge-discord have optional setup scripts that download their big pieces (Whisper, Kokoro, the speaker model, Python packages, BetterDiscord) on your PC, straight from each publisher. Every download is pinned and hash-checked. [THIRD-PARTY.md](THIRD-PARTY.md) lists each one with its source and license.

## Layout

```
.claude-plugin/marketplace.json   lists every mod
themes/<name>/                    one plugin per mod
  .claude-plugin/plugin.json
  hooks/hooks.json                -> register.tsx
  hooks/register.tsx              sets the look, draws the backdrop and settings menu
```

Check a mod: `claude plugin validate themes/<name>`.

License: MIT (see LICENSE). Free to use, change and share.
