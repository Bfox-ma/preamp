# 0016. Background agents finish by hand-back or task-notification

Status: Accepted (2026-11-14)

## Context
A Task/Agent call launched in the background returns at once (`async_launched`), so its tool
result does not mean the agent is done. Treating it as done showed running agents as finished.

## Decision
A background agent ends when it calls `SubagentHandback` (its last act), or when Claude Code's
`<task-notification>` for its call id or agent id arrives (the notification's totals win).
Agents left running with no activity for a long time are settled when a transcript is read back.

## Consequences
- Do not end an agent on its Task result when that result says it was launched asynchronously.
- Implementation: [subagents](../systems/subagents.md).
