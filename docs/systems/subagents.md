# Sub-agents and background tasks

Task/Agent tool runs inside a session, tracked like the CLI does, plus background shells and
other tasks.

## Tracking (core)

- Each Task/Agent tool call becomes a `SubAgent` keyed by that call id (`startAgent()`), with name,
  prompt, time, tokens, tool uses, and its own log of text and tool calls (`addAgentItem()`,
  capped by `AGENT_LOG_CAP`; at most `AGENT_CAP` agents per session).
- Sub-agent messages arrive with a parent tool-use id and route to their agent (nested agents
  too) through `agentFor()`. Permission requests name the asking agent.
- Live numbers: Claude Code's `task_progress` gives tokens, tool uses and a one-line summary
  (`taskReport()`); otherwise the latest message's usage is used.
- On resume, each agent's own transcript under `<session>/subagents/` is read back
  (`agentLogsOf()`, `replayAgents()`, `agentLine()`), in the load's second pass, after the main
  transcript is on screen.

## How an agent ends

| Case | Ends on |
|---|---|
| Foreground | its Task result (`endAgent()`), with Claude Code's totals |
| Background (`async_launched` result) | its `SubagentHandback` call, or `task_notification` for its call id (`taskReport()`, live); on read-back, the `<task-notification>` for its call id or agent id (`applyNotice()`) |
| Background, read back later and quiet | `settleQuiet()`: no writes for `AGENT_QUIET_MS` plus a final reply or Claude Code's `.meta.json` finished flag |

This is ADR 0016. Do not end a background agent on its Task result.

## UI (renderer)

- Transcript row: `AgentRow` shows `● Name(description) (time · tokens)`, the latest tool rows,
  `+N more tool uses`, then the `Done (...)` line (`doneLine()`).
- Panel under the prompt: `AgentPanel` (an AGENTS label over a machined rule, a `← main` chip only while an agent or run is open, workflow runs as cards (`WorkflowCard`: WORKFLOW, name, phase at work and its agents, a segmented phase bar, time, phase n/N, tokens; finished runs as chips), and the
  agents from `panelAgents()`): running agents as cards (design K3, 2026-11-25: type, task, what it is doing now,
  time, tools, tokens), finished ones as chips for `PANEL_KEEP_MS` (30 s) but not past your next prompt (ADR 0015).
  Background shells are not listed here; they are rows in Details (Work). Down from an empty prompt enters it;
  Up/Down walk; Enter opens; Esc goes back.
- Agent view: `AgentView` replaces the chat with the agent's prompt, steps and ending. Its full
  log is fetched on demand (`agentLog` channel) because `wire()` sends only `AgentWire` (recent
  calls, no log, a 400-character preview of the prompt; `agentLog` returns the full prompt). Esc returns to the chat and never interrupts.
- Messaging an agent from its view (the CLI's `Message @<agent>…`): the CLI appends your message to the
  agent's transcript and to its pending-message queue (delivered at its next step; a finished agent is resumed
  with it), the queue SendMessage feeds. The Agent SDK has no host route into that queue (no control request,
  and a user message's `parent_tool_use_id` is not a target), so `Session.messageAgent()` shows the message in the
  agent's view (`AgentItem` kind `user`) and sends Claude a quiet request (not a prompt row; priority 'next' while
  busy, so a running turn is not cut short) to pass it on word for word with SendMessage, addressed by the
  agent's given name (`SubAgent.given`, the Agent tool's `name`), else its agent id. While a foreground agent
  runs, the main loop is waiting on it, so the message reaches it only after it finishes (SendMessage then
  resumes it).
- An agent's view never reads as the main chat: its header (back, name, status) stays pinned at the top while
  you scroll, and the hint row under the prompt says 'Typing to agent: <description> (not the main chat)'.
- While a pane shows an agent, Details has a one-line strip under its header: 'Typing to <task>' and a
  Main chat button (`.df-talk`). The pane reports what it shows through `setViewingAgent()` /
  `useViewingAgent()`; `openAgentIn(laneId, '')` goes back to the main chat.
- A resumed agent (SendMessage woke it after it finished) runs again: its next live message reopens it
  (`reopenAgent()`), so its view shows it working, its tool uses keep counting and its time adds this run
  to the earlier ones (`SubAgent.runFrom`, `priorMs`). Its `SubagentHandback` call is drawn in its view as its
  reply text (the message it handed back), not as a tool row cut off at one line.
- Details lists running agents in its Now block (Agents: the assignment, then kind and latest step; three, then the rest; open, Stop on hover), and its slim strip counts them; session cards show the running count.
- `openAgentIn()` opens an agent view from anywhere (a window event, `AGENT_EVENT`).

## Background tasks

Shells and other tasks Claude runs in the background are `BgTask`s (`taskStarted()`,
`taskUpdated()`, `taskEnded()`). They show as rows in the same panel (`panelTasks()`); a row opens
`TaskView` with live output (`taskOutput()`), Stop calls `stopTask()`. Ctrl+B moves the running
command to the background (`backgroundNow()`). `/tasks` prints `tasksText()`.

## Workflow runs

A Workflow tool call starts a run in the background. Runs are `WorkflowRun`s in `State.workflows`
(not `BgTask`s: `skipTask()` drops the `local_workflow` task), each with its phases and its
`WorkflowAgent`s. Workflow agents never enter `State.agents` (`subAssistant()` ignores messages
whose parent is a run), so they are not listed twice.

Where a run's data comes from (all merged into the same run by run id, task id or call id):

| Source | Gives | Code |
|---|---|---|
| `task_started` with task type `local_workflow` | the run, its task id, `workflow_name` (own sessions only) | `taskStarted()` -> `trackRun()` |
| The Workflow call's result | run id, task id, its folder, script path | `settleCall()` -> `launchOf()` -> `trackRun()` |
| `task_progress` | the whole agents list (`workflow_progress`, not in the public SDK types: merged by index, whole or partial), totals | `runReport()` -> `mergeProgress()` |
| `task_notification`, or a `<task-notification>` in a transcript | the end | `runReport()`, `applyNotice()` -> `endRun()` |
| Files under `<project>/<session>/` | `workflows/scripts/<name>-<runId>.js` (meta: name, phases), `subagents/workflows/<runId>/journal.jsonl` (started / result per agent), `agent-<id>.jsonl` + `.meta.json` (prompt, latest tool, tokens, tool uses, last activity), and `workflows/<runId>.json`, written only when the run ends (final totals for everything) | `RunFiles.refresh()`, `applyRunJson()` |

`pollRuns()` re-reads unfinished runs every `RUN_POLL_MS` (`readRuns()`). A run this process runs
(`ownRuns`) ends by its notification or when the process goes (`endTasks()`); one that a followed
or read-back conversation shows ends with its json, its notification, or is stopped when its
folder has been quiet for `IDLE_MS` (followed) or `RUN_QUIET_MS` (read back). The quiet check
comes before any read, and a quiet run gets only its json, meta and journal read
(`RunFiles.refresh(false)`), so a run a killed process left is not read in full. A run stopped
for going quiet stays `stalled`: every `RUN_STALL_POLL_MS` (30 s) it is looked at again, its json
settles it, and a new write revives it (`reviveRun()`, the one path that brings agents back from
stopped), until its folder has been quiet for `RUN_STALL_GIVE_UP_MS` (1 h). After a load,
`scanRuns()` picks up live runs whose Workflow call the transcript reader did not return. A
followed conversation's live workflow keeps it from reading as idle: run writes go to
`Follower.runWrite`, which only the idle test reads; the busy and waiting guesses use the main
transcript's own `lastWrite` (`refreshFollow()`).

The journal and each agent's transcript are tailed from a stored offset. Tool uses counted from an
agent's transcript are kept per agent (`RunFiles.fileTools`) and merged with `Math.max`, since own
runs also get the live list's count. An agent's activity from its transcript is `Tool(arg)` as the
transcript's rows read (`cliTool()`, args relative to the session folder) and wins over the live
list's wording. `mergeProgress()` bumps an agent's `rev` only when one of its fields changed (a
list repeats every agent on each report).

Opening a workflow agent: it is a `SubAgent` (name = phase, description = label, id = Claude
Code's agent id), so `AgentView` takes its `WorkflowAgentWire` as is. Its log is read from its
transcript on demand by the same `agentLog` channel (`Session.workflowAgentLog()` ->
`readAgentLog()`), which also returns the full `prompt` and `result`: `runWire()` caps both to a
400-character preview, because the wire is sent whole on every change and a prompt runs to 20 KB.
A queued agent (id `#<index>`) has no log yet. Idle: the window compares `lastActivityAt` with now.

### Run UI (renderer, `src/renderer/src/Workflow.tsx`)

| Where | What |
|---|---|
| Agents dock under the prompt | a card per running run from `visibleRuns()` (`WorkflowCard`, an `.agent-pick` so Up / Down walk it; a chip once finished; before 2026-11-25 one CLI-style line, `WorkflowPick`): see "Workflow views, terminal parity" below |
| Details, in Work | `WorkflowSection` (filled into the `DetailsWorkflow` slot; design W1 + W2, 2026-11-24): a recessed panel with the run name (opens the run), its lamp and time, a phase bar with the phase names (click one to show its agents), a dot per agent and done/total, the shown phase's agents as lamp rows with times, then time and tokens; `detailsRuns()`: while a run is live, then until your next prompt (own sessions; never a run read back before your first turn) or 30 s (followed) |
| Chat pane | `WorkflowView`, the run view (design M1: phase bar, phase rail and agent rows, the selected agent in full; `phasesOf()`), see below |
| Transcript | the Workflow call's row (`WorkflowCallRow` in `Transcript.tsx`) adds the run's live `(4m 12s · ↓ 412.6k tokens)` and, while it runs, `(ctrl+o to expand)`; a click opens the run view |
| Rail row, second line | `LaneSummary.workflow` (`runProgress()` in main): the phase at work with its done and total agents (Verify, 1 of 3), a red `✕N` for failed agents; the ports before it shrink and ellipse so it reads whole |

- Opening: Enter or a click on the dock row, a click on the run name in Details (`openRunIn()`,
  `RUN_EVENT`), or Ctrl+O on a focused dock run row. The app-wide Ctrl+O is transcript mode only; from the
  run view it goes to the chat in transcript mode.
- In the run view: keys as below. Esc in an agent view opened from the run view returns to the run view
  (`openRunAgent()` in `Pane`). The selection lives in `Pane` per run (`RunViewMem`, keyed by `runKey()`, which
  does not move as the run's ids arrive), so it survives that round trip. A waiting permission box in the run view takes the focus, and keys in it
  (or on a button) are its own.
- Workflow agents open in `AgentView` because `Pane`'s `agentsById` includes `s.workflows` agents.
- Idle: a running agent with no activity for `IDLE_AFTER_MS` (90 s) reads `idle 3m` in plain text, no
  colour (no threshold tuning yet).
- The run row follows ADR 0015 (`visibleRuns()`: gone 30 s after the run ends, or at your next prompt); its
  agents stay listed while the run is live.

## Key symbols
- `src/core/session.ts`: `startAgent()`, `agentFor()`, `addAgentItem()`, `endAgent()`, `endAgentAs()`, `taskReport()`, `applyNotice()`, `settleQuiet()`, `replayAgents()`, `agentIds`, `agentTasks`, `taskStarted()`, `taskEnded()`, `backgroundNow()`, `trackRun()`, `runReport()`, `pollRuns()`, `readRuns()`, `scanRuns()`, `workflowAgentLog()`, `ownRuns`, `RUN_POLL_MS`, `RUN_QUIET_MS`, `RUN_STALL_POLL_MS`, `RUN_STALL_GIVE_UP_MS`
- `src/core/state.ts`: `SubAgent`, `AgentItem`, `BgTask`
- `src/core/lines.ts`: `noticeOf()`
- `src/core/transcript.ts`: `AGENT_QUIET_MS`, `agentLogsOf()`
- `src/core/workflows.ts`: `WorkflowRun`, `WorkflowAgent`, `WorkflowAgentState`, `RunFiles`, `mergeProgress()`, `applyRunJson()`, `endRun()`, `reviveRun()`, `launchOf()`, `scriptMeta()`, `readAgentLog()`
- `src/main/wire.ts`: `AgentWire`, `agentWire()`, `WorkflowRunWire`, `WorkflowAgentWire`, `runWire()`, `WIRE_PREVIEW`
- `src/renderer/src/Agents.tsx`: `AgentRow`, `AgentPanel`, `AgentView`, `AgentsSection`, `panelAgents()`, `PANEL_KEEP_MS`, `openAgentIn()`, `doneLine()`
- `src/renderer/src/Tasks.tsx`: `TaskView`, `TasksSection`, `panelTasks()`, `TodoSection`
- `src/renderer/src/Workflow.tsx`: `WorkflowCard`, `WorkflowPick` (unused since the cards), `WorkflowSection`, `WorkflowView`, `compactMs()`, `WorkflowCallTail`, `RunViewMem`, `runKey()`, `phasesOf()`, `currentPhase()`, `visibleRuns()`, `detailsRuns()`, `activityOf()`, `runCounts()`, `openRunIn()`, `RUN_EVENT`, `IDLE_AFTER_MS`

## Traps
- Agent ids: Claude Code reports both the call id and its own agent id; `agentIds` and
  `agentTasks` map between them. `applyNotice()` matches either; live `taskReport()` matches only
  the call id (`tool_use_id`), so a live notification without one does not end the agent.
- `rev` must be bumped on every agent change or the renderer will not refetch the log.
- Agent CSS uses the `agent-` prefix; workflow CSS uses `wf-`.
- A run's `id` changes as its ids arrive (call id, then task id, then run id): look runs up with
  `runMatches()`, never by `id` alone.
- A run's json exists only once it has ended; while live, everything comes from the journal, the
  agents' files and (own sessions) `workflow_progress`. Queued agents appear only in the latter.

## Verify
- `bash scripts/shots.sh <dir> agent main` (demo agents tick via `demoAgentTicker()`).
- Engine: a real-SDK script that launches a background agent and waits for its notification.
- Workflow runs: `bash scripts/shots.sh <dir> workflow workflow-run` (demo run in `seedDemo()`); the run-file
  reader against real run folders (read-only) by calling `RunFiles.refresh()` on a
  `subagents/workflows/<runId>` folder.

## Traps (run files)
- `Session.readRuns` reads a snapshot of `runFiles`; a run added while it reads (several Workflow calls replayed on load)
  sets `runAgain` and gets read right after. Without it a killed run stayed `running` with 0/0 in the dock for ever.

## Workflow views, terminal parity (build 3, 2026-11-14)
Copied from Claude Code 2.1.325's own components (footer row VY/$H, pill bar pA, detail view qr / ii / li).
- Dock: one line per run (`WorkflowPick`): `❯` when selected, `○` green when completed, red when failed or
  stopped (or running with a failed agent), the name, a 20-cell pill bar (`▰` filled, `▱` dim), then
  `done/total · elapsed · ↓ N tokens` (`compactMs`, e.g. `1m32s`). Dim unless selected or hovered. No tree under it.
- Run view (`WorkflowView`, design M1, 2026-11-25), filling the pane: a head (lamp, name, state, time, tokens,
  agents done, the run's description); a phase bar with names and counts (click picks a phase) and a dot per agent
  across the run; the phase rail (lamp, title, done/total) beside the chosen phase's agent rows (lamp, label, what it
  is doing, tokens, time); then the selected agent in full: its stats, Task (its prompt), Now, Recent steps, its
  Result or Error, and Open transcript. Keys: Up / Down in the focused column; Right, Tab or Enter into the agents;
  Enter on an agent opens its transcript; Left, Tab or Esc back to the phases; Esc there back to the session.
- Details (`WorkflowSection`, design W1 + W2): a phase bar with names, a dot per agent, and the agents of the
  phase at work (click a phase to pick another).
