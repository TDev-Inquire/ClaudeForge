# Security

## Reporting a problem

Please report security problems privately, not as a public issue:

1. Open this repository's **Security** tab.
2. Click **Report a vulnerability**.

Include the mod, what you did and what happened. You'll get a reply as soon as I can. Fixes go out as a new
plugin version; the report is published once a fix is available.

## What counts

- Anything that sends data off the PC without the person choosing to send it.
- A way for another program, a website or someone else on the network to reach The Transcriber's local
  endpoint, its token or its files.
- A download that skips its pinned version or hash check.
- A mod doing something its README doesn't say it does.

Problems in BetterDiscord, Discord, Whisper, Kokoro, Ollama or Claude Code itself belong with those projects.

## What the mods promise

- No telemetry, analytics or update server of their own.
- Audio, screen captures and transcripts stay on the PC unless the person sends them.
- Local endpoints bind to `127.0.0.1` only and need a per-run token.
- Every model and installer download is pinned and checked against a hash before it is used.
- Nothing in the Claude app is patched. forge-discord's setup does patch Discord itself (BetterDiscord), and
  says so before it starts.

## Supported versions

Only the latest version of each mod gets fixes. Update with
`claude plugin marketplace update claudeforge`, then `claude plugin update <mod>@claudeforge`.
