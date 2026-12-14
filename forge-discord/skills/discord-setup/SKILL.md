---
name: discord-setup
description: Guided, checked setup of forge-discord on Windows - BetterDiscord, the ForgeSpeakers plugin, and its local handshake with The Transcriber (forge-transcriber). Use for /discord-setup, "set up Discord speakers", "ForgeSpeakers isn't working", or after a Discord update broke BetterDiscord.
---

# /discord-setup

Walk the person through the setup one step at a time. **Check each step before moving on**, and say in one
short line what you found. The scripts are in this plugin's `scripts` folder: two levels up from this
skill's base directory (`<base>\..\..\scripts\`). Use their full absolute paths.

## The one rule that matters

**Run every script with `run_in_terminal` (the user's real terminal), never with Bash or PowerShell tools.**
The Claude app gives its own shells a private, virtual copy of `%APPDATA%` and `%LOCALAPPDATA%`: a file
written there never reaches Discord, and a half-installed BetterDiscord crashes Discord at start (it looks for
`betterdiscord.asar` where the real Discord can't see it). Reading those folders from your own shell can show
the private copy too, so trust only what the terminal prints.

Run each command as `& '<absolute path>\<script>.ps1'` in one terminal tab you reuse, then read the result
with `read_terminal`.

## Steps

0. **Say what this is, plainly, before installing anything.** BetterDiscord is a client mod: it's against
   Discord's Terms of Service, and accounts can in principle be actioned for it (rare for a plugin that only
   reads who is talking, but not zero). Discord updates can undo it; re-run this setup when that happens.
   ForgeSpeakers only tells The Transcriber, on this PC (127.0.0.1), who is talking while a recording runs;
   it sends nothing anywhere else. Ask whether to go ahead. Stop if they say no.

1. **Check.** Run `check.ps1`. It prints `[1]`…`[5]` with `OK` or `TODO`, then `NEXT: step n` or
   `ALL DONE`. Start at the step it names; skip steps already `OK`.

2. **BetterDiscord** (step 1 or 2 is TODO). Ask the person to quit Discord fully (tray icon > Quit Discord).
   Then run `install-betterdiscord.ps1`. It downloads the official release from BetterDiscord's GitHub and
   patches Discord's loader, keeping the original as `index.js.bak-before-bd`. Tell them to start Discord
   again, then run `check.ps1`: steps 1 and 2 must be `OK`.

3. **ForgeSpeakers** (step 3 TODO). Run `install-forgespeakers.ps1`, then `check.ps1`: step 3 must be `OK`.

4. **Turn it on** (step 4 TODO). Tell them: in Discord, *User Settings* (gear, bottom left) > *BetterDiscord*
   > *Plugins* > switch **ForgeSpeakers** on (after an update: off, then on). Wait for them to say done, then
   `check.ps1`: step 4 must be `OK`. A red toast "could not find Discord's …" means a Discord update moved
   things: note exactly what it names and stop (see Troubleshooting in the README).

5. **Handshake** (step 5 TODO). The Transcriber has to be running: ask them to run `/transcribe` in Claude
   (forge-transcriber), with Discord open. Wait ~5 s, then `check.ps1`: step 5 `OK` means ForgeSpeakers and
   the Transcriber's helper are talking. If forge-transcriber isn't installed, say that ForgeSpeakers has
   nothing to talk to yet and stop here: everything else is set up.

6. **Show where things are.**
   - In Discord, a small widget appears near the top right while they're in a voice channel: status light,
     everyone in the channel with a dot that lights while they talk, the last few events. Drag it anywhere;
     **–** collapses it to a dot; **×** or **Ctrl+Shift+F** hides and shows it.
   - The full view: Discord *User Settings* > *BetterDiscord* > *Plugins* > the **gear** on ForgeSpeakers:
     link status, members, counters, a 200-event log, a debug-console switch.
   - In Claude, the Transcriber pane's **Live speakers** card, and each recording's `…-speakers.log`
     (with Discord user IDs) beside where transcripts save. Saved transcripts get a **Participants** block
     with display names, usernames and IDs.

7. **Finish** with `check.ps1` showing `ALL DONE`, and remind them: after a Discord update, if the widget is
   gone or Discord starts plain, run `/discord-setup` again.

Never close or restart Discord yourself, and never edit files under `%APPDATA%` or `%LOCALAPPDATA%` except
through these scripts in the real terminal.
