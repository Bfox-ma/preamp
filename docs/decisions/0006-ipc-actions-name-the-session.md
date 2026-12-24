# 0006. Every IPC action names its session

Status: Accepted (2026-11-13)

## Context
In split view, main once acted on "the focused session" and sent input, interrupts and file
rewinds to the wrong session.

## Decision
Every IPC call that acts on a session takes that session's id, and main looks the session up by
id (`byId` in `src/main/index.ts`). An unknown id does nothing.

## Consequences
- Rules out focused-session fallbacks in action handlers. Read-only file listing calls may still
  default to the focused session.
- New channels in `src/preload/index.ts` take the session id as their first argument.
