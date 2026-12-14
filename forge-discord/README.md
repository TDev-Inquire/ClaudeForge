# forge-discord

Discord for ClaudeForge. It holds **ForgeSpeakers**, a BetterDiscord plugin that tells
[The Transcriber](../forge-transcriber) who is talking in your voice call, with their Discord user IDs, and
**`/discord-setup`**, a guided install that checks each step.

forge-transcriber works without this plugin: it falls back to reading the call window. With it, each line of
a Discord meeting gets the right name, and you keep hard user IDs in case they're ever needed.

## What you get

- **Names by voice, from Discord itself.** While The Transcriber records, ForgeSpeakers sends each
  "started / stopped talking" change: user ID, display name, username, and the time it happened.
- **IDs on record.** Display names change; user IDs don't. Each recording's `…-speakers.log` and each saved
  transcript's **Participants** block list everyone with display name, @username and user ID, plus the
  channel and server with their IDs. A rename mid-call is followed by ID and noted as "earlier: …".
- **A widget in Discord.** A small, draggable box near the top right while you're in a voice channel. It
  shows the link status (red: recording; green: connected; grey: Transcriber not running), everyone in the
  channel with a dot that lights while they talk, and the last few events.
  - Drag it anywhere; it remembers where.
  - **–** collapses it to a dot. Click the dot to open it again.
  - **×** or **Ctrl+Shift+F** hides or shows it.
- **A full view** in Discord: *User Settings* > *BetterDiscord* > *Plugins* > the **gear** on
  ForgeSpeakers. It shows link status, members, counters (sent / refused / seen while not recording), a
  200-event log, a debug-console switch (`[ForgeSpeakers]` lines in Discord's console), and the widget
  settings.
- **In Claude**, the Transcriber pane's **Live speakers** card: who is talking now and the last events.

## Privacy

- ForgeSpeakers talks only to `127.0.0.1` on this PC, and only while The Transcriber records. When not
  recording it sends nothing; what it sees stays in its own log, inside Discord.
- Every request carries a token from `%USERPROFILE%\.claudeforge\transcriber\discord-bridge.json`. The
  Transcriber makes a new one each time it starts and deletes it when it stops. The helper also checks the
  request comes from Discord's own page, so other programs and websites can't post fake events.
- No audio and no messages: only who is talking, and when.

## Before you install: the risks

**This plugin is optional.** The Transcriber works without it; it only makes Discord names more accurate.

- **It keeps data about other people.** While you record, it notes the Discord user ID, display name and
  @username of everyone in your voice channel, and when each one talks. That goes into the recording's
  `…-speakers.log` and each saved transcript's **Participants** block. Tell the people in your channel that
  you are recording and naming speakers. Deleting the log and the saved transcript removes it.

- **BetterDiscord is a client mod, which Discord's Terms of Service don't allow.** Accounts can in principle
  be actioned for using one. That's rare for a plugin that only reads who is talking, but it isn't zero.
  Decide for yourself.
- **Discord updates can undo BetterDiscord.** Discord then starts plain and the widget is gone. Run
  `/discord-setup` again. It's quick, and it only redoes the steps that need it.
- **Discord updates can also move the internals ForgeSpeakers reads.** It then shows a red toast instead of
  failing silently (see Troubleshooting).

## Setup

In Claude Code, with the ClaudeForge marketplace (`TDev-Inquire/ClaudeForge`):

```powershell
claude plugin install forge-discord@claudeforge
```

Then run **`/discord-setup`** in Claude. It goes through these steps, checking each before the next:

1. **Check** what's already done (`scripts\check.ps1` prints steps 1–5 as OK or TODO).
2. **Install BetterDiscord** (`scripts\install-betterdiscord.ps1`).
   - Quit Discord first (tray icon > Quit Discord), then start it again afterwards.
   - The script downloads the official release from BetterDiscord's GitHub and patches Discord's loader. The
     original loader is kept as `index.js.bak-before-bd`.
3. **Install ForgeSpeakers** (`scripts\install-forgespeakers.ps1`).
4. **Turn it on**: in Discord, *User Settings* > *BetterDiscord* > *Plugins* > **ForgeSpeakers**.
5. **Handshake**: open The Transcriber (`/transcribe`) with Discord open. The check confirms the two are
   talking.
6. **Find the widget and settings panel** (above). From then on, record as usual.

> **Run the scripts in a normal PowerShell or Claude's Terminal panel, never through Claude's own shell.**
> The Claude app gives its own shells a private copy of `%APPDATA%` and `%LOCALAPPDATA%`. A file written
> there never reaches Discord, and a half-installed BetterDiscord crashes Discord at start. `/discord-setup`
> uses the real terminal for this reason.

Running the scripts by hand works too, in that order, from this plugin's `scripts` folder.

## Troubleshooting

- **Red toast: "ForgeSpeakers: could not find Discord's …"**
  - A Discord update renamed something ForgeSpeakers reads. The toast names what's missing (dispatcher,
    VoiceStateStore and so on), and Discord's console (Ctrl+Shift+I) has a `[ForgeSpeakers] missing:` line.
  - Toggle the plugin off and on once; it also retries by itself for about 15 seconds after starting.
  - If the toast stays, the plugin needs an update for the new Discord. Note what the toast names.
- **Discord updated and BetterDiscord is gone** (no BetterDiscord section in User Settings): run
  `/discord-setup`, or `scripts\install-betterdiscord.ps1` with Discord quit.
- **Discord won't start, or crashes right away, after installing BetterDiscord**: quit it from the tray,
  then run `scripts\restore-discord.ps1`.
  - It copies `index.js.bak-before-bd` back over Discord's loader, so Discord starts without BetterDiscord.
  - Reinstalling Discord also gives a clean loader.
  - Then run the setup again from a real terminal.
- **Widget says "Transcriber not running"**: open it in Claude with `/transcribe`. If it was open, run
  `/transcribe quit` and then `/transcribe` to start a fresh helper.
- **Widget is missing in a voice channel**: press **Ctrl+Shift+F**, and check *Show the widget
  automatically* in the plugin's settings.
- **Names are wrong or missing in a transcript**: open the plugin's settings and look at the counters. If
  *refused* is climbing, the Transcriber restarted: toggle ForgeSpeakers off and on. Turn on *Debug console
  logging* and send the `[ForgeSpeakers]` lines with your report.

## Files

```
betterdiscord/ForgeSpeakers.plugin.js   the BetterDiscord plugin
scripts/check.ps1                       checks steps 1-5 (reads only)
scripts/install-betterdiscord.ps1       installs/re-installs BetterDiscord (official release)
scripts/install-forgespeakers.ps1       copies ForgeSpeakers into BetterDiscord's plugins folder
scripts/restore-discord.ps1             puts Discord's original loader back
skills/discord-setup/SKILL.md           /discord-setup
```

The other half, the 127.0.0.1 endpoint ForgeSpeakers talks to, is in forge-transcriber
(`helper/discord_bridge.py`).

## What the installer downloads

`scripts/install-betterdiscord.ps1` installs a **pinned** BetterDiscord release (`$Tag`, now v1.14.5) and checks
the file against its SHA-256 (`$Sha256`, as GitHub publishes it for that release) before moving it into place; a
mismatch installs nothing. To update BetterDiscord on purpose, change both lines at the top of the script to the
new release's tag and digest. The script backs up Discord's own `index.js` once, never a copy that already loads
BetterDiscord.

