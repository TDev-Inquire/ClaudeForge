# ref-threads

Makes references in a Claude Code chat navigable and visibly linked (desktop app first).

**Right-click go-to.** Select or right-click a reference in the transcript and the menu adds rows for it:

| Reference | Rows |
| --- | --- |
| File path, optional `:line[:col]` | Open in editor (at the line), Show in folder, Copy path |
| `owner/repo#123`, GitHub PR/issue URL | Open on GitHub, `gh view` (title and state as a toast) |
| Commit SHA (7–40 hex) | Open commit on GitHub (session's GitHub remote), `git show` summary, Copy SHA |
| URL | Open, Copy link |
| Session id `local_…` | Ask Claude about this session, Copy id |
| claude.ai artifact link | Open artifact, Ask Claude to read it |
| `CT101`, `VM201`, `LXC 101` | Open or copy from your hosts table (option below) |

When the reference came up in other messages, the menu also offers **Where else**, which opens the `/refs` pane on it.

**Reference threads.** Only your messages and Claude's replies count; tool rows don't, since every tool call repeats the folder and files being worked on. Folders and anything that shows up in more than half the messages are treated as background. When a message mentions something that another message also mentions, one dim line goes under it: `↔ CT101 also in #2 · #5`. Clicking the name opens the `/refs` pane on that reference, listing each message that mentions it with its number and a snippet. The desktop app can't scroll the transcript to a message from a mod, so nothing here jumps. `/refs` on its own lists every reference, grouped by type.

## Options (`/plugin` → ref-threads → configure)

- `hosts`: `NAME=target` entries split by `;`. An `https://` target opens as a link; anything else (such as `ssh admin@host`) is copied. `CT*=https://proxmox.example.com:8006/#v1:0:=lxc%2F{id}` covers every CT, and `VM*=…qemu%2F{id}` every VM.
- `editor`: command that opens a file (default `code`). VS Code-style editors get `-g path:line`.
- `minMentions`: messages that must mention a reference before the thread line shows (default 2).
- `maxChips`: references on one thread line (default 3).

## Develop

```
claude plugin validate .
claude plugin test .
```
