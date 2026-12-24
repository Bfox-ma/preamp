# 0012. Live follow is read-only, with Continue here

Status: Accepted (2026-11-14)

## Context
Opening a conversation that another Claude Code process (the terminal, or another app session) is
still writing must not create two writers on one conversation.

## Decision
Such a conversation is followed live: its transcript file is tailed and new turns stream in, but
the session is read-only and the prompt is replaced by a follow line. Keys that would act on it
(Esc, Ctrl+C, Ctrl+B, Shift+Tab, typing a prompt) say so instead. "Continue here" forks it into a
normal app session; the other process's conversation is left alone.

## Consequences
- Never send input, interrupts or mode changes to a followed session.
- Implementation: [follow](../systems/follow.md).
