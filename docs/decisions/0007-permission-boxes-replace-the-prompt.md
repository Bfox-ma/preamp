# 0007. Permission boxes replace the prompt, Claude Code style

Status: Accepted (2026-11-14)

## Context
Claude Code shows a waiting permission, plan or question box in place of the input. Earlier cards
sat above the prompt and could be answered from y/n keys anywhere on screen, which risked
answering the wrong request.

## Decision
While a request waits, its box takes the place of the prompt box and its keys act only inside the
box. "No, and tell Claude what to do differently" opens an inline `> ` answer line: with words it
is a typed deny that Claude reads and carries on from; empty, or Esc, it denies with interrupt
(Claude stops and waits) and every other queued prompt is denied too.

## Consequences
- Rules out answering from plain y/n anywhere on screen and a separate note field on the box.
- Shift+Tab belongs to the box while one waits.
- Implementation: [permissions](../systems/permissions.md).
