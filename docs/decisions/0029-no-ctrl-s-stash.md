# 0029: No Ctrl+S stash; Later is the one place for unsent drafts

Date: 2026-12-21. Status: accepted (the user's ask, phase 1 cleanup: "Merge Stash (Ctrl+S) into Later (Alt+L): one
clean place for unsent session drafts, no Ctrl+S collision with file saving").

## Context

ADR 0001 makes the prompt copy terminal Claude Code, whose Ctrl+S stashes the draft in one slot and brings it back
after the next send. The app also has Later (Alt+L, `LaterTier`): prompts saved per session, kept by main across
restarts, listed above the prompt. Two places for the same thing, and Ctrl+S is also the editor's save key in the
preview column, so the same key did two different things a few centimetres apart.

## Decision

The stash is gone: no `chat:stash` binding, no `› stashed` footer, no Details row or thin-rail tile. Ctrl+S in the
prompt does nothing; Alt+L (or the Later key) saves the draft to Later, and the Later tier brings it back. Ctrl+S
saves only in the file editor. A deliberate exception to ADR 0001.

## Consequences

Someone with Claude Code's habit presses Ctrl+S and nothing happens; Later is one key away and survives restarts,
which the stash never did. A `chat:stash` line in ~/.claude/keybindings.json is ignored.
