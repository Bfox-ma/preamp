# 0018. No in-app Remote Control bridge

Status: Accepted (2026-11-14)

## Context
Claude Code's Remote Control lets a phone follow and drive a session. The SDK has no option for
it; the only path is an alpha bridge that would make the app handle the user's claude.ai OAuth
credential and run a second message transport. Checked by script on 2026-11-14:
neither the setting nor the CLI flag does anything in an SDK session.

## Decision
Not built; `/remote-control` is refused as terminal-only. Hand-off: copy the resume command
(`resumeCommand()`), add `--remote-control`, and run it in a terminal after closing the session in
the app.

## Consequences
- Revisit only if the SDK gains a Remote Control option or the user's phone use grows.
