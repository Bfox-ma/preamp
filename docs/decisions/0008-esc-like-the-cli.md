# 0008. Esc works like the CLI

Status: Accepted (2026-11-14)

## Context
The user's Esc habits come from the CLI.

## Decision
One Esc interrupts a working session. Esc Esc clears a draft (Up restores it), or opens the rewind
menu when the prompt is empty. An open dialog or agent view always takes Esc first.

## Consequences
- Esc in the agent view goes back to the chat and never interrupts.
- Ctrl+C mirrors it: copies with a selection, clears a draft if there is one (Up restores),
  otherwise interrupts a busy session.
- Implementation: [composer-and-keys](../systems/composer-and-keys.md).
