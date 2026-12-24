# 0032: Cross-engine orchestration through the app's tools

Date: 2026-12-21. Status: accepted. Supersedes the part of [0030](0030-user-projects-no-hub.md) that removed the
manager session (`start_worker`, `tell_session`).

## Context

Sessions run on Claude, Codex or Antigravity, but until now only the user could move work between them (Second
opinion, Continue on..., the Council). An agent in one session could ask another session a side question
(`ask_session`) and nothing more. The user asked for an orchestrator any engine can be: consult another agent, work
with an open session, start workers in worktrees and wait for them.

0030 removed the old manager because it was Claude-only, bound to the repo hub, and started sessions without asking.

## Decision

The orchestration tools are app tools on the app's MCP server (`walkServer`), so every engine gets the same ones the
same way (in-process for Claude, the localhost bridge for Codex and Antigravity), and their rules live in main
(`src/main/orchestrate.ts`), with the pure parts in `src/core/orchestration.ts`:

- `consult_agent`: one read-only turn on Claude, Codex or Antigravity in the session's folder (the Second opinion's
  `askOpinion()`), its progress under the call, cancelled when the turn ends. `/ask <agent> <question>` is the user's
  way in.
- `work_with_session`: inspect, ask or message an open session.
- `spawn_agent` and `wait_for_sessions`: start a worker on any engine (a worktree by default) and wait for workers
  without polling.

Guardrails, the same on every engine: anything that starts a session or types into another goes through a host-side
permission box (Allow once, Allow orchestration in this session, Deny with a reason); workers cannot spawn (depth 1);
at most 4 active workers per orchestrator; nothing merges on its own (Merge stays the user's key).

## Consequences

- New orchestration rules go in main, never in one engine, so the engines stay equal.
- The SDK auto-allows these tools (they are in `PROJECT_TOOLS`); the host gates the ones that write.
- Long tool calls are expected: the bridge has no request timeout and Codex's MCP tool timeout is 900 s.

## Amended 2026-12-23: teams

- Sessions can watch each other, be linked as peers and share a note (`src/main/team.ts`). A link is approved once, in
  the box or by your own click, and is saved.
- Agents never talk without end: 12 watch wakes per observer and 6 peer messages per team, given back only by a prompt
  of yours; Stop all ends both at once. Circles of watches are refused.
- Still one level deep, still nothing merged or pushed by an agent. Watches are not saved: a restart starts no turns.

## Amended 2026-12-24: goals

- You can set a session a goal (`src/main/goals.ts`): setting it is your permission for that Lead to orchestrate without
  asking, and it ends with the goal unless you had given it before.
- The Lead cannot declare itself done: the app checks the facts (criteria, clean worktrees, a merge dry run, its own
  inspection, the project check on the final code) and refuses otherwise.
- Still one level deep, still nothing merged or pushed by an agent.
