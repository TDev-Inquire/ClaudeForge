# ∞ Persist (forge-persist)

Keeps Claude working on one goal until a check you choose passes, instead of stopping when it *thinks* it's done. Inspired by "persistent mode" in other tools, but the finish line is checked from outside the model: your verify command has to exit 0.

```
/plugin install forge-persist --marketplace TDev-Inquire/ClaudeForge
```

Needs a Claude Code recent enough to offer the `classic.Interrupt` mod event; older builds refuse to load it.

## Use it

1. Press **∞ Persist** in the band above the prompt (or type `/persist`).
2. Fill in:
   - **Outcome**: what done looks like. **⧉ Prefix with this chat's context** asks a copy of the chat for a short briefing (what's being built, decisions, what's done and left) and puts it in front of the outcome, so a long run keeps the chat's context even after it compacts. Press it again to refresh the briefing.
   - **Constraints**: rules to keep (optional).
   - **Verify**: a command that exits 0 only when the outcome is met, such as `npm test` or `pytest -q`. It runs in PowerShell on Windows and `sh` elsewhere, in the chat's folder.
   - **Hours**: the deadline, up to 24.
   - **Max checks**: the attempt cap.
   - **Protected**: files that define success and must not change, such as the test files (optional).
3. Press **Start persisting**. Claude gets the goal and starts working.

Each time Claude tries to stop, the mod runs your verify command:

- **Exits 0, protected files unchanged:** the run ends as met and you get a notification.
- **Fails:** Claude is sent back with the time, time left, check number and the end of the failing output, and is told to log the attempt in `.persist/PROGRESS.md` and, if the failure repeats, to try a different approach.

## When it stops on its own

| Reason | What happened |
| --- | --- |
| Goal met | Verify passed and no protected file changed. |
| Deadline | The hours ran out. |
| Attempt cap | Max checks reached. |
| Stuck | The same failure came back 3 times in a row. |
| Blocked | Claude wrote `BLOCKED: <what it needs>` as the last line of `PROGRESS.md`, or a permission was denied. It never works around a denial. |
| Interrupted | You pressed Esc or Stop. Press **∞ Persist**, then **Start**, to go again. |

`/persist stop` ends a run, and `/persist status` shows where it is.

## Files

Everything lives in `.persist/` in the chat's folder:

- `GOAL.md`: the goal, verify command, deadline and cap.
- `PROGRESS.md`: Claude's log, one line per attempt. It survives context compaction.

The run itself (verify command, deadline, cap, protected-file hashes) is kept in the plugin's own storage, not in `.persist/`, so a `.persist/` folder that comes with a cloned repo, or an edit Claude makes to it, can't change what runs or move the limits. Add `.persist/` to your `.gitignore` if you don't want the notes committed.

## Safety

- Changing a protected file never counts as a pass.
- Esc always wins: a person's Stop pauses the run.
- Nothing here talks to the network. The only thing it runs is your verify command.
