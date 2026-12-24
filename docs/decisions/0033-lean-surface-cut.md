# 0033: Lean surface: Board, Schedules, Skills, Issues and the Queue removed

Date: 2026-12-21. Status: accepted.

## Context

Around the core (sessions on Claude, Codex and Antigravity, split panes, worktrees, cross-engine orchestration,
the Council, dev servers, usage and limits) the app had grown five secondary surfaces that went unused:

- the shared board (`.claude/board.md`, the `board` and `hand_off` tools, the Board section in Details, the board
  brief at a session's start, board-change notes, `/todo`);
- Schedules (scheduled prompts: Go > Schedule, Ctrl+Shift+S, `schedules.json`);
- the Skills screen (Go > Skills, skill history, the `suggest_skill` tool);
- the issue log (Ctrl+Shift+B, Go > Issues, the title-bar count, snipping, Fix all);
- the Queue (code name overnight: Go > Queue, Ctrl+Shift+Q, the QUEUE key on the rail foot, the `queue_task` tool,
  unattended runs in `queue/*` worktrees, Auto: most headroom, the Council's Send to Queue).

Each carried its own IPC, wire fields, demo data, styles, docs and agent tool descriptions (tokens in every
session), and each was another place a change could break. Together they were about 6,000 lines.

## Decision

All five are removed. `Go` holds Servers, Usage and Council beside the sessions; Details has no Board or Schedule
rows; the agents' tool list has no `board`, `hand_off`, `queue_task` or `suggest_skill`. The Council's verdict
hands off only to a new session on one seat's agent.

What stays, because kept features use it:

- `runCheck()` / `CheckResult` (now in `src/main/projectsetup.ts`): the `run_check` tool and verify before done.
- Claude Code's own session jobs (CronCreate, ScheduleWakeup, `/loop`): `src/core/cron.ts`, `State.crons`, the clock
  mark on the rail and the Details rows with Cancel. They are Claude Code's, not the removed Schedule screen.
- The rewind / fork dialog (now `src/renderer/src/Rewind.tsx`) and the status-bar `notice()` (now in
  `src/main/ipc-servers.ts`).
- `repoRootOf()` (was `boardRootOf()`): a session's main repo folder, used by the project tools and orchestration.
- Claude Code's own skills in the `/` menu.
- The worktree sweep still leaves `queue/*` branches alone: they may hold unmerged work from old runs.

Old `.claude/board.md`, `schedules.json`, `issues.json` and Queue files on disk are left as they are; nothing reads them.

## Consequences

- Do not re-add any of these surfaces (or a thinner version of one) without a new ADR that supersedes this one.
- Hand-off between sessions is `spawn_agent`, `work_with_session` and `wait_for_sessions` (ADR 0032); unattended
  work is a worker session in a worktree, not a queue.
- `recall` searches commits and past conversations only; the briefing a session starts with is the project's check,
  known failures and the other sessions open in the project.
