# Architecture

One page: processes, data flow, the wire, the file map. Per-subsystem detail is in
`docs/systems/`; the why is in `docs/decisions/`.

## Processes

| Process | Code | Runs |
|---|---|---|
| Electron main (Node) | `src/main/` | owns every session, IPC, persistence, git/ports polling, notifications, accounts, demo/snapshot |
| Preload | `src/preload/index.ts` | the `window.quill` bridge (contextBridge); no logic |
| Renderer (browser) | `src/renderer/src/` | React UI; renders what main pushes, sends actions back |
| Claude Code (one per session) | spawned by the Agent SDK's `query()` | the real CLI engine: loads `~/.claude` settings, hooks, CLAUDE.md, MCP, skills |

`src/core/` is plain TypeScript used by main (and by the headless scripts): the session engine and
tool formatting. It has no Electron imports.

## Data flow

```
Agent SDK query() stream ─▶ core: Session.handle()  ── builds State: entries, tool calls, agents, pending, limits
                                   │ subscribe()
                                   ▼
                            main: onLaneChange() → push() → flush() (at most one frame per 33 ms;
                                   pushNow() flushes at once for your own clicks)
                                   │ webContents.send('state' | 'entries' | 'lanes')
                                   ▼
                            preload: onState / onEntries / onLanes
                                   ▼
                            renderer: App (applyWire: one update per frame) → Pane → Transcript → EntryView;
                                      Composer; PendingCard
                                   │ window.quill.send(laneId, ...) / respond(laneId, id, decision) / ...
                                   ▼
                            main: ipcMain handler → byId(laneId).session.<action>()
```

- One long-lived Claude process per session, fed by streaming input. Sending while busy steers the
  running turn, as in the CLI.
- Permission requests: SDK `canUseTool` → `Session.askPermission()` → `State.pending` → the box in
  `src/renderer/src/Prompts.tsx` → `respond(laneId, id, decision)`.

## The wire (main → renderer)

| Channel | Payload | Sent |
|---|---|---|
| `state` | `WireState` per visible session: `State` minus entries, `trace` and `paths`, with agents slimmed (`AgentWire`, prompts as 400-character previews), workflow runs (`WorkflowRunWire`) and `meta`, pending detail, conflicts, trust | when its JSON changed |
| `entries` | `EntriesPatch`: only the transcript entries whose `sig()` changed, or a full reset | per visible session |
| `lanes` | `LanesWire`: every session's `LaneSummary` (with `v`, bumped only when that summary changed), focused/visible ids, limits per account, accounts | when its JSON changed |
| `notice`, `jump`, `closeRequest`, `fileChanged` | status-bar line, notification click, close handshake, watched file changed | on event |

Timing: `push()` (stream events) batches to one `flush()` per 33 ms; `pushNow()` (focus, close, panes,
open / load finished) flushes on the next event-loop turn. The 1 s heartbeat only redraws the window
title's busy mark, flushes while a session works, and once a minute so hour-old overlap badges drop.

Retention: `flush()` keeps what the window has (`sent`: each entry's `sig()` and object; `lastWire`: the
last `state` JSON) for the sessions on screen plus the last `KEEP_SENT` (6) shown, so showing one again
sends only what changed since. A session that falls out of that list, or a reloaded window (`ready`),
gets a full reset. The renderer keeps the entries and state of the sessions on screen plus the last
`KEEP_RECENT` (8) shown, more than main's 6, so this holds; it forgets closed sessions.

Cost: `patch()` skips id-only entries that are the same object at the same index; `agentWire()` walks
an agent's log only when its `rev` or log length changed; overlaps use normalised paths built once per
touched list (`touchedSet()`) and `conflictsOf()` is computed once per lane per flush; summaries walk
back from the end of the transcript instead of copying it.

## The renderer side of the wire

- **One update per frame.** `App` queues every `state` / `entries` / `lanes` message and applies the batch
  with `applyWire()` in the next animation frame, rendered before that frame paints (`flushSync`; a 50 ms
  timer covers a window that draws no frames). A flush's three messages are one React update.
- **Unchanged parts keep their identity.** An IPC message is always fresh objects. `shareState()` keeps every
  field of a session's state that did not change (agents, workflows, touched...), and `shareLanes()` keeps a
  `LaneSummary` whose `v` did not change, so the memoised rows and `useMemo` deps hold.
- **Memoised tree.** `Pane`, `Transcript`, `Composer`, `Rail`, `RailFiles`, `FileTree`, `Details`,
  `DetailsThin` and `MenuBar` are `React.memo`; `App` passes them stable props: per-session callbacks
  (`fnsFor()`), one cached style object per grid area (`areaFor()`), the merged state + entries object reused
  while neither changed (`stateOf()`), and a slim `LanesWire` for Details. Details gets a state object that is
  replaced only when a field it reads changes (`DETAILS_KEYS`), so a streamed delta does not re-render it.
- **Kept panes.** The last `KEEP_MOUNTED` (4) sessions shown stay mounted beside the panes, hidden
  (`display: none`, `inert`), so going back to one is instant: no transcript remount, scroll and folds as
  left; their clocks pause (`TickPause` in `instant.ts`, read by `useTick()`). Panes render in
  a stable order (grid placement is by style), so no pane's DOM moves.
- **Ticks stay in leaves, on one clock.** One-second clocks live in small components (`PaneNow`, `PaneAgents`,
  `FooterNotices`, `RunTime`, `GroupElapsed`, `Since`, `ResumingLine`), never in `Pane` or `Details`. They all
  use `useTick(on, ms)` (`instant.ts`): one shared interval per period (1 s, 15 s, 60 s, the spinner's 120 ms),
  so every label on screen ticks in the same render.
- **Clicks land before the wire.** A click shows its effect in the frame it lands in; main's push confirms it.
  `focusSession()` (`instant.ts`) sets App's `focusIntent` and sends `focusLane`; `doClose()` adds the session to
  `closing` and, when it was focused, focuses the next tab of its window, else the session main would pick (`focusAfterClose()` in `src/core/panes.ts`, main's
  `closeLane` rule), before sending `closeLane`, so main's answer agrees. `optimisticLanes()` folds both into the
  `L` everything renders from (the same object while nothing is pending; rows keep their identity). Each intent
  clears when the wire agrees, or after `INTENT_MS` (1.5 s), which puts back what main has. A picked session
  whose state has not arrived yet shows its header at once (`PaneShell`); its pane mounts with the push.
  `openConversation()` makes the pane say 'Resuming …' from the pick until the transcript is in (with
  `State.loading`; `loadSession` answers whether the load started). While either waits, `.shell` carries
  `data-pending` (the perf harness reads it).
- **Slow reads show their last answer.** `useCached()` / `cached()` (`instant.ts`) keep the last result of
  invoke reads that main does not push (the /resume list per folder and scope, Start's lists, /config's
  `statusInfo`), shown at once while a fresh read replaces it.

## Key symbols
- `src/core/session.ts`: `Session`
- `src/core/state.ts`: `State`, `Entry`, `ToolCall`, `SubAgent`, `Pending`, `Decision`
- `src/main/wire.ts`: `WireState`, `EntriesPatch`, `LanesWire`, `LaneSummary`
- `src/main/index.ts`: `wire()`, `patch()`, `flush()`, `addLane()`, `closeLane()`
- `src/shared/ipc.ts`: `Invoke`, `Send`, `Push`, `Events`, `QuillApi`
- `src/main/ipc.ts`: `handle()`, `on()`, `push()`
- `src/renderer/src/App.tsx`: `App`, `applyWire()`, `shareState()`, `shareLanes()`, `KEEP_RECENT`, `KEEP_MOUNTED`, `DETAILS_KEYS`, `optimisticLanes()`
- `src/core/panes.ts`: `Panes`, `follow()`, `focusAfterClose()`
- `src/renderer/src/Pane.tsx`: `Pane`, `PaneShell`, `ResumingLine`
- `src/renderer/src/Transcript.tsx`: `Transcript`

## File map

| Path | Owns | System doc |
|---|---|---|
| `src/main/terminals.ts` | the Terminal tab's shells: several per session on a pseudo console (`startTerminal`, `shellInfos`, `killSessionTerminals`) | [sessions-and-panes](systems/sessions-and-panes.md) |
| `src/main/github.ts` | GitHub account per repo: the logins gh keeps (`loadGithub`), a repo's pick (`setGithubPick`), the session env it gives (`githubEnv`), origin owners | [projects](systems/projects.md) |
| `src/core/ctxsteps.ts` | what each request's context was and what each tool result cost (`CtxSteps`), re-reads of unchanged files | [chat-transcript](systems/chat-transcript.md) |
| `src/core/commandsource.ts` | where a listed command comes from (`sourceOf()`), and which ones another folder may not have (`folderOnly()`) | [commands](systems/commands.md) |
| `src/core/cron.ts` | cron expressions of the jobs a session schedules (CronCreate, ScheduleWakeup, /loop): `nextFire`, `whenText` | [sessions-and-panes](systems/sessions-and-panes.md) |
| `src/core/engine.ts` | the agent engine seam: `Engine` (what main calls on a session), `EngineKind`, `Capability`, `ALL_CAPABILITIES`; `Session` is the Claude engine | [codex-plan](codex-plan.md) |
| `src/core/codexEngine.ts` | the Codex engine (`CodexEngine`, plan phases 4-6, ADR 0028): one `codex app-server` per session, items mapped onto the transcript model, approvals and questions as boxes, resume via thread/turns/list, fork / chat rewind / compact / skills / `!` commands, added folders (`policyFor()`), `listThreads()` for /resume, `State.engine` + `State.lacks`; `parseHunks()` | [codex-plan](codex-plan.md) |
| `src/core/mcpBridge.ts` | `serveMcp()`: an MCP server (the app's tools, walkServer) on 127.0.0.1 over streamable HTTP at a secret path, for Codex sessions | [codex-plan](codex-plan.md) |
| `src/core/mcpconfig.ts` | the MCP servers in Codex's and Antigravity's own config files, names and on / off only (`parseCodexMcp()`, `parseAgyMcp()`, `readMcp()`) | [accounts-and-limits](systems/accounts-and-limits.md) |
| `src/core/memoryfiles.ts` | the instruction files each agent reads (`memoryFilesFor()`, `MEMORY_NAMES`) | [accounts-and-limits](systems/accounts-and-limits.md) |
| `src/core/session.ts` | `Session`: SDK query lifecycle, transcript entries, tool calls, sub-agents, background tasks, permissions, rewind/fork, resume, live follow, session-side slash commands; re-exports the modules below so callers import from here | most |
| `src/core/state.ts` | the session state model: `State`, `Entry`, `ToolCall`, `SubAgent`, `Pending`, `Decision`, `SessionOptions` and the other shapes Session builds; `DIALOG_KINDS`, `REJECT_MESSAGE`, `QUEUED_MAX` | [chat-transcript](systems/chat-transcript.md) |
| `src/core/settings.ts` | Claude Code's settings layers as a session reads them: `settingsModel()`, `settingsMode()`, `settingsEffort()`, `claudeExecutable()`, expected plugins and hook events | [sessions-and-panes](systems/sessions-and-panes.md) |
| `src/core/lines.ts` | what single transcript / stream lines mean: `cleanPrompt()`, queued prompts and queue operations, task notifications (`noticeOf()`), interrupt and denial marks, `verdictOf()`, `pathsIn()` | [chat-transcript](systems/chat-transcript.md) |
| `src/core/transcript.ts` | reading Claude Code's transcript .jsonl files: `transcriptFile()` / `locateTranscript()`, `eachLine()`, `transcriptExtras()`, `agentLogsOf()`, system / attachment rows (`sysEntry()`, `attachEntry()`), live attachment rows (`liveAttachLine()`), `customTitleOf()` | [chat-transcript](systems/chat-transcript.md) |
| `src/core/follow.ts` | live follow's reads: `liveElsewhere()`, `heldByTerminal()`, `tailOf()`, `sigOf()`, the `Follower` shape, `FOLLOW_NOTE` | [follow](systems/follow.md) |
| `src/core/limits.ts` | usage-limit and API-error wording (`apiErrorNote()`, `apiErrorEntry()`, `limitReset()`, `clockAt()`), `endNote()` | [accounts-and-limits](systems/accounts-and-limits.md) |
| `src/core/autocontinue.ts` | continuing by itself after a usage limit on Codex and Antigravity (`AutoContinue`) | [accounts-and-limits](systems/accounts-and-limits.md) |
| `src/core/shell.ts` | the '!' shell's helpers: output tags and caps, `shellEnv()` without credentials (`SECRET_ENV`), `killTree()` | [composer-and-keys](systems/composer-and-keys.md) |
| `src/core/tools.ts` | CLI-style tool labels, args, result summaries, edit hunks; which calls collapse (`foldOf()`), git steps (`gitOps()`) | [chat-transcript](systems/chat-transcript.md) |
| `src/core/groups.ts` | collapsed tool groups like the fullscreen CLI ('Read 2 files, ran 1 shell command'): `groupEntries()`, `summary()` | [chat-transcript](systems/chat-transcript.md) |
| `src/core/turns.ts` | the transcript by prompt: `userTurnsOf()`, `turnInfo()`, the pinned prompt (`activeTurnIndex()`), thinking in one line (`thoughtPreview()`), quoting (`formatQuote()`, `withQuote()`), `findInCalls()` | [chat-transcript](systems/chat-transcript.md) |
| `src/core/thought.ts` | the thinking a reply keeps, collected across tool calls on every engine (`ThoughtAcc`) | [chat-transcript](systems/chat-transcript.md) |
| `src/core/termbusy.ts` | whether a command runs in a terminal, read from its prompt line (`TermBusy`) | [sessions-and-panes](systems/sessions-and-panes.md) |
| `src/core/app.ts` | `APP_NAME` | ADR 0003 |
| `src/core/viewprefs.ts` | the Details rack's shape (`DETAILS_UNITS`, `DETAILS_PRESETS`, `detailsRack()` checks what is stored, `movedUnit()`, `presetOf()`) | [sessions-and-panes](systems/sessions-and-panes.md) |
| `src/core/gitinfo.ts` | Details' Git unit: `parseGitStatus()`, `parseGitLog()`, what each action runs (`GIT_ARGS`, no push) | [sessions-and-panes](systems/sessions-and-panes.md) |
| `src/core/now.ts` | shared session summary for Details and summary cards: task progress, active agents, servers, changes and waiting status | [sessions-and-panes](systems/sessions-and-panes.md) |
| `src/core/scripts.ts` | Details' Scripts unit: what package.json, a Makefile and poe can run (`projectScripts()`) | [sessions-and-panes](systems/sessions-and-panes.md) |
| `src/core/themes.ts` | Studio's Display, Chassis and Glow ids and their checks (`validDisplay()`, `knownDisplay()`), the Custom Display's variables (`customDisplayVars()`) | [accounts-and-limits](systems/accounts-and-limits.md) |
| `src/core/acpEngine.ts` | the Antigravity engine (`AcpEngine`): one `agy acp` (Agent Client Protocol) per session, session/update mapped onto the transcript, permission requests as boxes, the app's tools over the MCP bridge, resume via session/load, /compact (`compact()`), forks, `listThreads()` from session/list; `winPath()`, `textHunks()` | [antigravity-plan](antigravity-plan.md) |
| `src/core/agy.ts` | the Antigravity CLI: `findAgy()` (PATH or winget's folder), `agyUsage()` (`agy usage` as limit windows), `AGY_MISSING` | [antigravity-plan](antigravity-plan.md) |
| `src/core/checkpoints.ts` | file checkpoints for Codex and Antigravity sessions (`FileCheckpoints`): a shadow git store per folder in the app's data, a snapshot before each message, rewind restores the files the agent edited since | [antigravity-plan](antigravity-plan.md) |
| `src/core/council.ts` | the Council: prompts, reply parsing (`parseTurn()`, `parseVerdict()`), the speaking order and `CouncilRoom` (blind round 1, then turn by turn, the verdict) | [council](systems/council.md) |
| `src/core/playbooks.ts` | Claude Code's skills and commands on other agents: parsing, `$ARGUMENTS`, the / menu rows | [commands](systems/commands.md) |
| `src/core/wrapup.ts` | what Compact does (ADR 0049): the handoff and compact prompts, `reduceWrapup()`, the status line, and `Wrapup`, one per session, which drives its engine | [commands](systems/commands.md) |
| `src/core/ownturn.ts` | `OwnTurn`: a prompt the app follows to its own end, alone in the queue; each engine holds one | [commands](systems/commands.md) |
| `src/core/planreview.ts` | the plan box on Codex and Antigravity: what counts as a plan, what an answer does | [permissions](systems/permissions.md) |
| `src/core/renderers.ts` | what the chat renderers recognise in a reply: colours, times, blanks in commands, page paths, folder trees, local HTTP requests, SVG, JSON | [chat-transcript](systems/chat-transcript.md) |
| `src/core/secrets.ts` | which secret names and values are allowed, and hiding values in output | [secrets](systems/secrets.md) |
| `src/core/goal.ts` | goals, the pure part: `Goal`, reading one from a plan (`extractGoalFromText()`), the words the Lead gets, the sign-off gate (`validateCompletion()`), rounds, `doneToast()` | [orchestration](systems/orchestration.md) |
| `src/core/orchestration.ts` | pure rules for cross-engine orchestration (`cleanFiles()`, `findByName()`, `capDiff()`, `inspectText()`, `fromLine()`, `ORCH_ASK`, `MAX_WORKERS`, `waitOver()`, `waitSeconds()`, `workerBrief()`) and teams (`teamOf()`, `linkRefusal()`, `takeHop()`, `wakeVerdict()`, `watchRefusal()`, `appendNote()`, `relink()`), and the way back: `parseAgentMessage()`, `agentLine()`, `linkInfo()`, `teamGroups()`, `eventOf()` | [orchestration](systems/orchestration.md) |
| `src/core/opinion.ts` | a second opinion: one read-only turn on Claude, Codex or Antigravity about a plan or a diff (`askOpinion()`, `planPrompt()`, `changesPrompt()`, `readOnlyCommand()`) | [commands](systems/commands.md) |
| `src/core/codex.ts` | a client for `codex app-server` (OpenAI Codex CLI, JSON-RPC over stdio, Codex's own login): `codexReview()`, `findCodex()`, `closeAllCodex()`, `AppServer`, `codexLimits()`, `parseReview()`, `reviewGitArgs()`, `UNTRACKED_GIT_ARGS`, `reviewInstructions()` for /codex-review, `shortCommand()` | [commands](systems/commands.md) |
| `src/core/workflows.ts` | workflow runs (Workflow tool): `WorkflowRun` model, reading a run's files (`RunFiles`), merging Claude Code's progress list, a workflow agent's log | [subagents](systems/subagents.md) |
| `src/core/walkthrough.ts` | the in-process MCP server with `show_code`, `draft`, `dev_server`, `ask_session`, `sessions`, the project tools and orchestration, walkthrough steps, `/walkthrough` prompts | [files-and-editor](systems/files-and-editor.md) |
| `src/core/oneshot.ts` | `oneShot`: a single tool-less, unsaved Claude turn outside any session (Read this conversation) | [projects](systems/projects.md) |
| `src/core/draft.ts` | draft cards (ADR 0025): the `Draft` model from the tool input (`draftOf()`), its title, text, mailto: link, the note for the agent (`draftNote()`), the edits waiting to go (`DraftEdits`), the tool description | [chat-transcript](systems/chat-transcript.md) |
| `src/main/index.ts` | sessions list (`Lane`, `addLane()`, `closeLane()`), the wire's flush, persistence, git polling, notifications, the core IPC handlers, snapshot, window; re-exports the wire types | [sessions-and-panes](systems/sessions-and-panes.md) |
| `src/main/wire.ts` | the wire's types: `WireState`, `LaneSummary`, `LanesWire`, `EntriesPatch`, `WirePending`, Changes' `FileDiff` / `RevertRequest`, `WinAction`; agent and workflow previews (`agentWire()`, `runWire()`); index.ts re-exports them | [sessions-and-panes](systems/sessions-and-panes.md) |
| `src/main/briefing.ts` | the short project briefing a session starts with (`projectBriefing()`), sibling sessions (`siblingsText()`), map lines beside a prompt (`mapContext()`) | [projects](systems/projects.md) |
| `src/main/agenttools.ts` | project tools for agents (`projectTool()`), the code map in a worker (`mapInWorker()`), claims, the session record's commits (`scheduleRecord()`) and Read this conversation, `refineName()` | [projects](systems/projects.md) |
| `src/main/conflicts.ts` | files two sessions edited (`conflictsOf()`), a pending edit's hunks and conflict (`editHunks()`, `existingLines()`, `pendingConflict()`), the away recap (`recapOf()`, `markSeen()`) | [sessions-and-panes](systems/sessions-and-panes.md) |
| `src/main/trust.ts` | hidden characters in a project's instructions (`scanTrust()`) and workspace trust (`trustNoteFor()`, `checkTrust()`) | [sessions-and-panes](systems/sessions-and-panes.md) |
| `src/main/limits.ts` | a session moving to another account when its own runs out (`onLimitHit()`, `handoffOptions()`, `continueOn()`), polling plan usage (`pollUsage()`, `pingUsage()`, `syncUsage()`) | [accounts-and-limits](systems/accounts-and-limits.md) |
| `src/main/ports.ts` | lane-pids.json for ports.ps1 (`writePids()`), the dev port scan (`scanPorts()`) | [dev-servers](systems/dev-servers.md) |
| `src/main/demo.ts` | demo data for screenshots: `seedDemo()`, `demoAgentTicker()` (no Claude calls, no real files) | [demo-and-screenshots](systems/demo-and-screenshots.md) |
| `src/main/ipc-files.ts` | IPC: the file explorer, read / write / revert / watch / diff of session files (through `insideRoot()`), `HIDDEN`, `gitAt()` | [files-and-editor](systems/files-and-editor.md) |
| `src/main/ipc-settings.ts` | IPC: notes, added folders, settings editing (`editSettings()`, `editJson()`, `settingsLayers()`), /permissions rules, /memory files, /status, /config (`configRows()`, `configWrite()`) | [commands](systems/commands.md) |
| `src/main/ipc-automode.ts` | IPC: /permissions Auto mode (`autoBuiltins()`, `autoWrite()`) and the /memory toggles | [commands](systems/commands.md) |
| `src/main/ipc-session.ts` | IPC: per-session actions: /stats (`statsInWorker()`), transcript export, clipboard, `listProjectFiles()`, interrupt / modes, agent logs, background tasks, MCP, chat paths and images, trust, rewind / fork | [commands](systems/commands.md) |
| `src/main/changestats.ts` | lines added and removed per file against HEAD (`changeStatsOf()`) | [files-and-editor](systems/files-and-editor.md) |
| `src/main/ipc-changes.ts` | IPC: the Changes tab (files outside the folder, `changeStats`) and the external editor | [files-and-editor](systems/files-and-editor.md) |
| `src/main/ipc-plans.ts` | IPC: /plan (`planFile()`), /copy, /hooks, default model / effort, model successors, new sessions | [commands](systems/commands.md) |
| `src/main/ipc-usage.ts` | IPC: the Usage screen and limit pace, the context report, GitHub accounts and logins, terminals, session records | [accounts-and-limits](systems/accounts-and-limits.md) |
| `src/main/ipc-git.ts` | IPC: commits and PRs named in chat (ADR 0027), the project brief and summary, Details' Git (`laneGitInfo`, `laneGitAction`) and Scripts (`laneScripts`) | [projects](systems/projects.md) |
| `src/main/ipc-start.ts` | IPC: the start screen's recent projects, pointing a blank session at a folder (`retarget()`) | [sessions-and-panes](systems/sessions-and-panes.md) |
| `src/main/userprojects.ts` | your projects (name, colour, note, folders, Display), each session's project (`userProjects`, `projectForFolder`, `seedProjects`) | [projects](systems/projects.md) |
| `src/main/ipc-accounts.ts` | IPC: accounts, new projects, the setup-token terminal, Later prompts, session colour and duplicate | [accounts-and-limits](systems/accounts-and-limits.md) |
| `src/main/ipc-worktrees.ts` | IPC: worktree sessions: new, move, Merge, Discard, the sweep (`sweepAll()`, `dropIfUntouched()`) | [worktrees](systems/worktrees.md) |
| `src/main/ipc-servers.ts` | IPC: the Servers screen and server rows, renaming, archiving, listing and previewing conversations, the status-bar `notice()` | [dev-servers](systems/dev-servers.md) |
| `src/main/ipc-review.ts` | IPC: /btw side questions and /codex-review | [commands](systems/commands.md) |
| `src/main/files.ts` | confined file read / save / watch for the editor | [files-and-editor](systems/files-and-editor.md) |
| `src/main/accounts.ts` | saved Claude subscriptions, DPAPI-encrypted tokens; the Codex login listed beside them | [accounts-and-limits](systems/accounts-and-limits.md) |
| `src/main/agyAccount.ts` | the Antigravity login as an account: signed in or not and its plan limits from `agy usage`, at most every five minutes (`refreshAgy()`, `AGY_ID`) | [accounts-and-limits](systems/accounts-and-limits.md) |
| `src/main/codexAccount.ts` | the Codex login as an account: who it is and its plan limits, from one long-lived `codex app-server` (`refreshCodex()`, `watchCodex()`) | [accounts-and-limits](systems/accounts-and-limits.md) |
| `src/main/devservers.ts` | dev servers the app runs for sessions (the dev_server tool): port choice by the ports rules with sticky ports.json, start with tab title, ready wait, logs, Stop and tree kill | [dev-servers](systems/dev-servers.md) |
| `src/main/httpask.ts` | the chat's Request rack: one HTTP request to a server on this machine | [chat-transcript](systems/chat-transcript.md) |
| `src/main/secrets.ts` | saved secrets: the encrypted file, request_env, what each session was granted | [secrets](systems/secrets.md) |
| `src/main/projectsetup.ts` | a project's setup (.claude/project.json: check, dev servers, account, model, never-do) and its check runs (health.json) | [projects](systems/projects.md) |
| `src/main/projecttools.ts` | agents' project tools: recall (commits, past conversations) and the code map (.claude/map.md, map.json: imports, uses / used by, groups) | [projects](systems/projects.md) |
| `src/main/usage.ts` | the usage log: each turn's session, account, tokens and cost, and each account's 5-hour / weekly % as it moves; per-session shares for the Usage screen (`usageIn`) | [accounts-and-limits](systems/accounts-and-limits.md) |
| `src/main/record.ts` | a session's record for the Changes tab: decisions, changes of direction, commits under milestones; the record part of the per-turn prompt, commit parsing, the whole-conversation read | [files-and-editor](systems/files-and-editor.md) |
| `src/main/council.ts` | the Council in main: one debate at a time on read-only engines outside `lanes[]` (`closeCouncil()`), its IPC, the verdict's hand-off (a session) | [council](systems/council.md) |
| `src/main/playbooks.ts` | reads the skill and command files for `src/core/playbooks.ts` | [commands](systems/commands.md) |
| `src/main/race.ts` | `/race`: two agents, two worktrees, checks, Merge winner | [orchestration](systems/orchestration.md) |
| `src/main/goals.ts` | the goals you set (goals.json), the Lead's goal tools (`goalTool()`), the facts its sign-off is judged by (`workKey()`, `mergeDryRun()`), your answers | [orchestration](systems/orchestration.md) |
| `src/main/team.ts` | teams of sessions: watches and their wakes, links, the team note, the budgets, the feed (`recordTeamEvent()`), Pair / Send to / Resume / Stop all | [orchestration](systems/orchestration.md) |
| `src/main/orchestrate.ts` | the orchestration tools on real sessions: `consult()` (consult_agent), `workWith()` and `inspect()` (work_with_session), `spawn()` (spawn_agent), `waitFor()` (wait_for_sessions), `workersOf()`, the orchestration box (`gate()`), `callSignal()`, `signedIn()` | [orchestration](systems/orchestration.md) |
| `src/main/opinions.ts` | the second opinion's IPC (`initOpinions()`): collects the changes, picks Codex's review mode or `askOpinion()`, one review per session (`cancelOpinion()`) | [commands](systems/commands.md) |
| `src/main/worktrees.ts` | worktree sessions: make one (branch, links to ignored dependency folders, .env copies), its info (ahead / behind / merged), Merge, Discard, removal that unlinks junctions first, the sweep of merged and leftover worktrees | [worktrees](systems/worktrees.md) |
| `src/main/stats.ts` | /stats totals from Claude Code's transcript files (read-only, bounded; `computeStats()`, `usageStats()`, `demoStats()`) | [commands](systems/commands.md) |
| `src/main/map-worker.ts` | worker thread that builds the code map (`buildMap`, `readOrBuildMap`) off the main thread (`mapInWorker()` in agenttools.ts) | [projects](systems/projects.md) |
| `src/main/stats-worker.ts` | worker thread that runs `computeStats()` off the main thread (`statsInWorker()` in ipc-session.ts) | [commands](systems/commands.md) |
| `src/main/exec.ts` | `execOff()`: main's short child processes (git, gh, netstat, the port PowerShell lookup, `claude auth status`, the status line command) started from the exec worker so a Windows spawn never blocks main's event loop; falls back to `execFile` on main | [sessions-and-panes](systems/sessions-and-panes.md) |
| `src/main/exec-worker.ts` | the worker thread `execOff()` (exec.ts) hands those runs to (stdin input and shell command lines included) | [sessions-and-panes](systems/sessions-and-panes.md) |
| `src/main/conversations.ts` | the /resume list (`conversations()`, cached per folder and scope) and prompt history (`promptHistory()`, appended part only) from Claude Code's files | [sessions-and-panes](systems/sessions-and-panes.md) |
| `src/main/convwatch.ts` | hears when saved conversations appear, go or are archived (`watchConversations()`) | [sessions-and-panes](systems/sessions-and-panes.md) |
| `src/main/laterwriter.ts` | small state files: debounced, atomic, flushed on quit (`laterWriter()`) | [sessions-and-panes](systems/sessions-and-panes.md) |
| `src/main/closednames.ts` | the names closed sessions had in the app and when they closed (closed-names.json), put on the sidebar's list and back on a reopened session | [sessions-and-panes](systems/sessions-and-panes.md) |
| `src/main/statusline.ts` | runs the user's Claude Code `statusLine.command` per session | [composer-and-keys](systems/composer-and-keys.md) |
| `src/preload/index.ts` | the `window.quill` API: one forwarder per channel of the contract, plus the event subscriptions | this page |
| `src/shared/ipc.ts` | the IPC contract: every channel with its arguments and result (`Invoke`, `Send`), main's events (`Push`), `QuillApi`; type-only | this page |
| `src/main/ipc.ts` | typed `handle()` / `on()` / `push()` over Electron's IPC, checked against the contract | this page |
| `src/renderer/index.html` | renderer page shell and content security policy | this page |
| `src/renderer/src/main.tsx` | React root, bundled fonts, uncaught-error logging | this page |
| `src/renderer/src/App.tsx` | the app shell: windows and their tabs (`work`, `wins`), drag to split,, the wire as the window keeps it (`applyWire()`), optimistic focus / close, copy-on-select, global keys | most |
| `src/renderer/src/Pane.tsx` | one session on screen (`Pane`): pane header, plate (transcript, prompt area, hint row), Changes tab, preview column; `PaneShell` before its state arrives | [sessions-and-panes](systems/sessions-and-panes.md) |
| `src/renderer/src/Transcript.tsx` | the transcript: the memoised row list (`Transcript`), entries (`EntryView`), tool rows and output (`CallView`, `ToolRow`, `ToolOutput`, `GroupRow`), the width probe (`ColsProbe`, `useCols()`), the spinner line (`Working`) | [chat-transcript](systems/chat-transcript.md) |
| `src/renderer/src/TurnBar.tsx` | the pinned prompt (`StickyPrompt`): its one line, the card on hover, the turn index (`TurnIndex`) | [chat-transcript](systems/chat-transcript.md) |
| `src/renderer/src/ChatTools.tsx` | the find bar (`FindBar`, Ctrl+F) and the Quote pill over a selection (`QuotePill`) | [chat-transcript](systems/chat-transcript.md) |
| `src/renderer/src/ChatImages.tsx` | images a reply names, under it: one card or a gallery with Pick (`ChatImages`, `imagePaths()`) | [chat-transcript](systems/chat-transcript.md) |
| `src/renderer/src/Council.tsx` | the Council screen (Go > Council): setup, the seats, the debate, the trace drawer, the prompt bar, the verdict (`CouncilView`) | [council](systems/council.md) |
| `src/renderer/src/Usage.tsx` | the Usage screen (Go > Usage, design Y2 + 6A): Now readouts, every account's 5-hour % as dot columns with each session's run, the list by account (`UsageView`) | [accounts-and-limits](systems/accounts-and-limits.md) |
| `src/renderer/src/Record.tsx` | the Changes tab's record column (design G1): display, Now with the changed files, the timeline under milestone rules (`RecordColumn`) | [files-and-editor](systems/files-and-editor.md) |
| `src/renderer/src/OutsideChanges.tsx` | the Changes tab's files outside the folder: grouped by place, a diff from the transcript (`OutsideList`, `OutsideDiff`, `useOutsideChanges`) | [files-and-editor](systems/files-and-editor.md) |
| `src/renderer/src/Later.tsx` | the prompt's Later tier: prompts saved per session without sending (`LaterTier`) | [composer-and-keys](systems/composer-and-keys.md) |
| `src/renderer/src/TuningDial.tsx` | Studio's working animation instead of the wave: an FM tuning dial on the prompt card's top rule whose LED pointer seeks with the turn (`TuningDial`, `Pulse`); not mounted on this fork (ADR 0039) | [composer-and-keys](systems/composer-and-keys.md) |
| `src/renderer/src/Themes.tsx` | `FIXED_LOOK`: this fork's one look, set on `<html>` by `applyStoredPalette()`. Upstream's Display, Chassis and Glow (`PALETTES`, `CHASSIS`, `GLOWS`), their pickers (`LookPickers`) and a project's own Display (`useDisplayScope()`, `PaneDisplay`), kept but not applied, the colours for canvases (`termTheme()`, `useLookKey()`) | [accounts-and-limits](systems/accounts-and-limits.md) |
| `src/renderer/src/WordsSettings.tsx` | Settings > Chat, Words: the working-line and turn-line word lists, yours / Claude Code's / both (`WordsSettings`) | [accounts-and-limits](systems/accounts-and-limits.md) |
| `src/renderer/src/PaneGrid.tsx` | the windows' `<main>`: moves the windows from one layout to the next and keeps each transcript's reading place over it (ADR 0047) | [sessions-and-panes](systems/sessions-and-panes.md) |
| `src/renderer/src/PaneCard.tsx` | what a window without the keyboard shows: the summary card of focus mode (`PaneCard`), the corner mark for a draft or queued prompts (`WaitingMark`) | [sessions-and-panes](systems/sessions-and-panes.md) |
| `src/renderer/src/Meters.tsx` | a window's context meters, one per AI among its tabs (`metersOf()`): in the header with their popover (`WindowMeters`), at a card's foot (`CardMeters`) (ADR 0048) | [sessions-and-panes](systems/sessions-and-panes.md) |
| `src/renderer/src/CompactKey.tsx` | the Compact button of headers, cards, the context popover and the Context display, with its answer guard (ADR 0048) | [sessions-and-panes](systems/sessions-and-panes.md) |
| `src/renderer/src/WindowTabs.tsx` | a window's session tabs in the pane header (`WindowTabs`), the + menu; reads the windows from `App` through `WindowTabsCtx` (ADR 0043) | [sessions-and-panes](systems/sessions-and-panes.md) |
| `src/renderer/src/Welcome.tsx` | first launch (design S1 / W1 / F1): the welcome sheet with four setup checks, the spotlight tour and Help > All features (`Onboarding`); shown once per machine, never in demo runs | [demo-and-screenshots](systems/demo-and-screenshots.md) |
| `src/renderer/src/Draft.tsx` | the draft tool's row and editable card (`DraftRow`), edits per call for the app session, the pane's session for them (`DraftLane`) | [chat-transcript](systems/chat-transcript.md) |
| `src/renderer/src/Start.tsx` | what a blank session shows: the start screen (`Start`, over `Home`) and the model-successor notice | [sessions-and-panes](systems/sessions-and-panes.md) |
| `src/renderer/src/Accounts.tsx` | which accounts have limits (`limitAccounts()`, `liveWindow()`) and the accounts dialog (`Settings`) | [accounts-and-limits](systems/accounts-and-limits.md) |
| `src/renderer/src/Details.tsx` | the Details column (`Details`: header, the Now block, the rack of units), and the follow line / auto-continue note the pane also shows (`FollowLine`, `AutoContinue`) | [sessions-and-panes](systems/sessions-and-panes.md) |
| `src/renderer/src/DetailsNow.tsx` | Details' Now block (`NowBlock`), its data (`useNow()`, also for the slim strip), the toggle (`DetailsToggle`) and going to a section (`detailsNext`, `revealInDetails()`) | [sessions-and-panes](systems/sessions-and-panes.md) |
| `src/renderer/src/Hover.tsx` | the hover card of Details' meters and strip (`Hover`) | [sessions-and-panes](systems/sessions-and-panes.md) |
| `src/renderer/src/DetailsUnits.tsx` | what Details' Git, Scripts, Limits, Notes, Files and Outline units read and draw (`useGitInfo()`, `useScripts()`, `LimitsUnit`, `NotesUnit`, `FilesUnit`, `OutlineUnit`) | [sessions-and-panes](systems/sessions-and-panes.md) |
| `src/renderer/src/ProjectMenu.tsx` | a project's menu on the rail: name, note, folders, colour, order, delete (`ProjectMenu`) | [projects](systems/projects.md) |
| `src/renderer/src/Home.tsx` | the start screen of every blank session (`Home`): usage deck (an account a row, a click picks it), Target (project, folder, what to know first), starters, Resume | [projects](systems/projects.md) |
| `src/renderer/src/common.ts` | small helpers the UI parts share: number / time formats (`k`, `elapsed()`, `ago()`, `resetsPhrase()`), paths (`splitTouched()`, `tilde()`, `noProject()`), `modelLabel()`, the per-machine `store`, the screenshot view `INITIAL_VIEW`, window event names | this page |
| `src/renderer/src/Composer.tsx` | the prompt card (input, queued rows, tool row) and its keys | [composer-and-keys](systems/composer-and-keys.md) |
| `src/renderer/src/Commands.tsx` | `/` menu, local commands, model picker | [commands](systems/commands.md) |
| `src/renderer/src/commandGroups.ts` | the `/` sheet's groups: order and headings, and a pick's text in the prompt, no DOM (`byGroup()`, `groupHeads()`, `withCommand()`) | [commands](systems/commands.md) |
| `src/renderer/src/Dialogs.tsx` | the CLI's command dialogs (Settings, help, permissions, mcp, tasks, resume, memory, effort, export, copy, add-dir), `/context` grid, `ShortcutsGrid` | [commands](systems/commands.md) |
| `src/renderer/src/Prompts.tsx` | permission / plan / question / trust boxes, CLI diffs | [permissions](systems/permissions.md) |
| `src/renderer/src/StatsChart.tsx` | /stats extras: the Models tab's Tokens per Day chart (`tokenChart()`, `TokensPerDay`) and ctrl+s's picture (`copyLines()`, `linesToPng()`) | [commands](systems/commands.md) |
| `src/renderer/src/Agents.tsx` | agent rows, agents panel, agent view | [subagents](systems/subagents.md) |
| `src/renderer/src/Ansi.tsx` | ANSI colour text (the user's status line) in the Arctic Slate scheme | [composer-and-keys](systems/composer-and-keys.md) |
| `src/renderer/src/RackMenu.tsx` | right-click menus as rack units (design P1): `RackMenu` (portal, gutter lamp and name, keys), `MenuGroup`, `MenuItem`, `MenuPick` (one of a few, side by side); used by the rail, Details and project menus, the session menu shares its styles | [sessions-and-panes](systems/sessions-and-panes.md) |
| `src/renderer/src/Rails.tsx` | Details collapsed: `DetailsRail` (a 48px strip of figures, ADR 0044), `CouncilRail`; `DetailsMenu` (presets, Usage's size, units and their order); `useLaneCheck()` | [sessions-and-panes](systems/sessions-and-panes.md) |
| `src/renderer/src/SessionRail.tsx` | a sidebar row's hover card (`usePeek()`, `PreviewCard`: answer an ask, open, retry) and the filter's state counts | [sessions-and-panes](systems/sessions-and-panes.md) |
| `src/renderer/src/Sidebar.tsx` | the sidebar: open (`Rail`), collapsed (`RailStrip`), the peek over the windows (`StripPeek`); its lists, rows, Projects and foot (ADR 0046) | [sessions-and-panes](systems/sessions-and-panes.md) |
| `src/renderer/src/SidebarUsage.tsx` | the sidebar's limits: a line per AI and the card with every account (`SidebarUsage`), the row of one limit (`LimitMeter`), and the popover it, the strip's Projects and a window's meters open in (`SidePopover`) | [accounts-and-limits](systems/accounts-and-limits.md) |
| `src/renderer/src/past.ts` | the closed conversations the sidebar lists, read again as sessions open and close (`useSidebarModel()`), and reopening one (`reopen()`) | [sessions-and-panes](systems/sessions-and-panes.md) |
| `src/renderer/src/ActivityMark.tsx` | what a session is doing as one mark: the Tide (`ActivityMark`), and the mark of each state (`StateMark`, `railKind()`) | ADR 0046 |
| `src/renderer/src/SessionList.tsx` | what the sidebar, the tabs and `App` share: a session's drag (`sessionDrag()`), menu (`useSessionMenu()`) and swatch, the sidebar's events, its file tree (`RailFiles`, `FilesOverlay`) | [sessions-and-panes](systems/sessions-and-panes.md) |
| `src/renderer/src/instant.ts` | optimistic clicks: `focusSession()`, `openConversation()` / `useOpening()`, the last-answer cache (`useCached()`), the shared clock (`useTick()`, `TickPause`) | this page |
| `src/renderer/src/verbs.ts` | Claude Code's spinner verbs | [chat-transcript](systems/chat-transcript.md) |
| `src/renderer/src/Workflow.tsx` | workflow runs: dock run row and phase tree, Details tree, full run view | [subagents](systems/subagents.md) |
| `src/renderer/src/Tasks.tsx` | background tasks, todos, MCP connector rows | [subagents](systems/subagents.md), [commands](systems/commands.md) |
| `src/renderer/src/Rewind.tsx` | Rewind / fork confirmation dialog (`RewindDialog`, `RewindAsk`) | [chat-transcript](systems/chat-transcript.md) |
| `src/renderer/src/Servers.tsx` | dev servers: the Servers screen (every session's servers and other dev-port listeners), its screen switch, the open-row log and keys Details reuses | [dev-servers](systems/dev-servers.md) |
| `src/renderer/src/Files.tsx` | file tree, preview/diff, unsaved-edit registry | [files-and-editor](systems/files-and-editor.md) |
| `src/renderer/src/diffComments.ts` | comments on diff hunks: the per-session draft and the message they become, no DOM | [files-and-editor](systems/files-and-editor.md) |
| `src/renderer/src/Editor.tsx` | CodeMirror 6 editor (graphite theme), Compare view | [files-and-editor](systems/files-and-editor.md) |
| `src/renderer/src/Palette.tsx` | the command palette (Ctrl+K / Ctrl+Shift+P): finds and runs any menu command or goes to a session (`Palette`, `OPEN_PALETTE`); `MenuBar` builds its entries | [composer-and-keys](systems/composer-and-keys.md) |
| `src/renderer/src/RaceBar.tsx` | the comparison bar under two racing sessions (`/race`) | [orchestration](systems/orchestration.md) |
| `src/renderer/src/Snip.tsx` | Snip: drag a part of the screen into the prompt | [composer-and-keys](systems/composer-and-keys.md) |
| `src/renderer/src/snipRect.ts` | Snip's crop arithmetic (no DOM) | [composer-and-keys](systems/composer-and-keys.md) |
| `src/renderer/src/paletteMatch.ts` | the palette's matching, no DOM (`paletteScore()`, `paletteRank()`) | [composer-and-keys](systems/composer-and-keys.md) |
| `src/renderer/src/MenuBar.tsx` | the menus behind the rail's Menu key (Session, Edit, View, Go, Window, Settings, Help), Alt access keys, the command palette, About; every item calls the function its shortcut runs (`MenuApp` from `App`) | [sessions-and-panes](systems/sessions-and-panes.md) |
| `src/renderer/src/AgentComms.tsx` | a message, watch update or brief from another session, as a card in the chat (`AgentCommsCard`) | [orchestration](systems/orchestration.md) |
| `src/renderer/src/Goals.tsx` | setting a goal (`GoalHost`, `GoalKey`, `SetGoalKey`), its card (`GoalCard`, `PaneGoal`), the project's standards (`Standards`) | [orchestration](systems/orchestration.md) |
| `src/renderer/src/Orchestration.tsx` | the Orchestration view (`OrchestrationView`) | [orchestration](systems/orchestration.md) |
| `src/renderer/src/Team.tsx` | Details' Coordinating unit (`TeamUnit`), a reply's Send to (`SendToKey`, `SendToHost`), Pair with (`PairList`) | [orchestration](systems/orchestration.md) |
| `src/renderer/src/SessionMenu.tsx` | right-click session menu (Windows Terminal tab menu): Change tab color flyout, custom picker, Rename tab, Duplicate tab | [sessions-and-panes](systems/sessions-and-panes.md) |
| `src/renderer/src/Terminal.tsx` | the Terminal tab like VS Code's (`TerminalView`): a strip of terminals, a shell picker, xterm.js with copy / paste, find and links | [sessions-and-panes](systems/sessions-and-panes.md) |
| `src/renderer/src/GhLogin.tsx` | Add a GitHub account in the app: `openGhLogin`, `GhLoginHost` (a dialog with `gh auth login --web` in a small terminal) | [projects](systems/projects.md) |
| `src/renderer/src/GitHub.tsx` | GitHub account per project in the window: `GhAvatar`, `GhTag`, `GithubGroup` (the picker), `ghFor`, `ghMismatch` | [projects](systems/projects.md) |
| `src/renderer/src/Context.tsx` | the Context display (`ContextPanel`): VFD readouts, annunciators, per-request columns, category meters, fixes | [chat-transcript](systems/chat-transcript.md) |
| `src/renderer/src/Suggest.tsx` | Details' suggestions card (design S1): what needs you now, only when something does, each kind its own face; a session's pinned card (pin_card) | [sessions-and-panes](systems/sessions-and-panes.md) |
| `src/renderer/src/VisualRenderers.tsx` | chat renderers drawn from ordinary fenced blocks: SVG, folder trees, JSON, local HTTP requests | [chat-transcript](systems/chat-transcript.md) |
| `src/renderer/src/MermaidRack.tsx` | a ```mermaid block as its diagram (the library loads with the first one) | [chat-transcript](systems/chat-transcript.md) |
| `src/renderer/src/Renderers.tsx` | chat renderers (ADR 0027): reply patterns drawn as racks with controls, starting with `Choices` (a ```choices block as a decision form) | [chat-transcript](systems/chat-transcript.md) |
| `src/renderer/src/Rich.tsx` | markdown rendering, code blocks, file links | [chat-transcript](systems/chat-transcript.md) |
| `src/renderer/src/highlight.ts` | Shiki highlighting for read-only code: the language table and results cache; the tokenizing runs in highlight-worker.ts | [chat-transcript](systems/chat-transcript.md) |
| `src/renderer/src/highlight-worker.ts` | Web Worker running Shiki's tokenizer, so colouring never blocks the window | [chat-transcript](systems/chat-transcript.md) |
| `src/renderer/src/viewPrefs.ts` | per-machine work-area view toggles: dense, turn times, now header (get / set / toggle / use hooks for the View menu); the Details rack (`useDetailsRack()` and its setters) | [chat-transcript](systems/chat-transcript.md) |
| `src/core/home.ts` | the start screen's rules: who `/race` names (`pickRacePair()`), which skills are starters (`starterSkills()`), a starter in front of a draft (`withStarter()`) | [projects](systems/projects.md) |
| `src/core/railorder.ts` | pins first, workers under their boss (`sortLanes()`), where a drag may land (`canDropBeside()`, `movedBeside()`); its other sorts are not used on this fork | [sessions-and-panes](systems/sessions-and-panes.md) |
| `src/core/pastlist.ts` | the window's list of closed conversations: which answer counts, what is being reopened, what just closed (`PastList`) | [sessions-and-panes](systems/sessions-and-panes.md) |
| `src/core/closed.ts` | the rules of closed-names.json: what is a valid entry, the cap, merging two writers, pruning | [sessions-and-panes](systems/sessions-and-panes.md) |
| `src/core/recents.ts` | the sidebar's lists: open order (`openOrder()`), recent and project conversations (`sidebarModel()`, `reopenMoves()`), when each closed, the strip's letter (`monogram()`) | [sessions-and-panes](systems/sessions-and-panes.md), [projects](systems/projects.md) |
| `src/core/titletail.ts` | a conversation's newest `custom-title`, read from its transcript while the session is open (`TitleTail`) | [sessions-and-panes](systems/sessions-and-panes.md) |
| `src/core/title.ts` | session name precedence (`pickName()`), which titles count as yours (`customTitleFor()`) and leading title swatches (`splitSwatch()`); main only | [sessions-and-panes](systems/sessions-and-panes.md) |
| `src/core/rowname.ts` | a session's name beside its swatch (`rowText()`), its two letters on a collapsed tab (`stripLabel()`) | [sessions-and-panes](systems/sessions-and-panes.md) |
| `src/core/panes.ts` | windows and their tabs, pure: the `Panes` model, the focus rule (`follow()`), layout changes, quadrant geometry, what a drop does | [sessions-and-panes](systems/sessions-and-panes.md) |
| `src/core/wave.ts` | the Fine wave: the state in the window title | ADR 0024 |
| `src/core/words.ts` | Settings > Chat, Words: the word lists (`Words`), cleaning (`cleanWords()`) and picking (`wordPool()`, `pickWord()`); main keeps them in words.json | [accounts-and-limits](systems/accounts-and-limits.md) |
| `src/renderer/src/icons.tsx` | the icon set (`Ico`): one 1px line on a 13px pixel grid, always drawn at 13px; every chrome icon comes from here | ADR 0023 |
| `src/renderer/src/ui.tsx` | shared bits: wrap setting, Sigil, `Ladder` (the LED meter) and `Ro` (readout) of the HiFi Round 5 pieces, Modal, Icon, Kbd | ADR 0023 |
| `src/renderer/src/styles.css` | all styles, tokens at the top | ADR 0002 |
| `src/renderer/src/studio.css` | Studio's own shapes (the only theme; `index.html` sets `data-theme="night"`) (flush columns, hairlines, 3px corners, ruled lists, one floating surface), every rule scoped to `data-theme="night"` | [accounts-and-limits](systems/accounts-and-limits.md) |
| `src/renderer/src/custom.css` | this fork's look, loaded last: its tokens, cards, corners and fonts over the two above | [custom-look](custom-look.md) |

## Data on disk (`%APPDATA%\preamp`)

An install from before the rename keeps using `%APPDATA%\quill` (`OLD_DATA` in `src/main/index.ts`).

`lanes.json` (open sessions, focus, last limits), `accounts.json` (encrypted tokens),
`trusted-folders.json`, `lane-pids.json` (read by the user's `ports.ps1` to map
dev-server ports to sessions). Demo and snapshot runs use a throwaway profile and write none of
these. Conversations themselves are Claude Code's own files under `~/.claude/projects`.

## Glossary

| Word | Meaning |
|---|---|
| session | one Claude Code conversation in the app (code: `Lane`/`lane` until the rename) |
| pane | one session's area in the work area; up to four (split, or a 2x2 grid) |
| entry | one transcript item: user, assistant, tools, perm, turn, info, error, shell, cmd |
| pending | a permission / plan / question request waiting for the user |
| usage counters | `State`: `turnTokens` (this turn), `totalTokens` (session total), `ctxTokens` / `ctxMax` (context used / window size), `costUsd` (session cost) |
| sub-agent | a Task/Agent tool run inside a session, tracked with its own steps |
| follow | read-only live view of a conversation another process is writing |
| quill | the old working name; still on disk (`%APPDATA%\quill` on older installs), in `window.quill` and `QUILL_*` |

## UI names (the words the user and agents use)

Agreed with the user on 2026-11-15. Use these words in conversation, docs and briefs; the code name is in
brackets where it differs.

```
+-------------------------------------------------------------------------------+
| SIDEBAR   | WORK AREA                                           | DETAILS     |
| head      | +-- PANE -----------------------------------------+ | header      |
| Recents   | | PANE HEADER: lamp  name  state  Chat|Changes  [] | | display     |
|  session  | | +-- PLATE ------------------------------------+ | | units, your |
|  session  | | | NOW HEADER (pinned, when the prompt scrolls)| | | order:      |
|  session  | | | TRANSCRIPT                                  | | |  Waiting    |
|  closed   | | |   prompt rows, tool rows, replies, groups   | | |  Tasks      |
| Projects  | | |   turn lines, recap pill, dialogs           | | |  Work       |
|  project  | | | SPINNER LINE (while working)                | | |  Session    |
| limits    | | | PROMPT AREA: prompt card (input, tool row), | | |  Notes      |
| Layout .. | | |   hint row, status line                     | | |  Project    |
+-----------+-+---------------------------------------------+-+-+-------------+
```

| Word | Meaning |
|---|---|
| menus | Files · Servers · Team · Commands · Settings, then Session · Edit · View · Go · Window · Help, behind the More key in the sidebar's foot (`MenuBar`). Skills is a key of its own beside it |
| limits | each AI's 5-hour and weekly use at the sidebar's foot (`SidebarUsage`); a click has every account |
| rail | code name of the sidebar, the left column: Recents, Projects, limits, Layout, Skills and More (`Rail`) |
| strip | the sidebar collapsed to 56px: an emoji or a letter per session, its state at the corner (`RailStrip`) |
| preview card | the card that opens when hovering a sidebar row, answerable in place (`PreviewCard`) |
| project folder | a project in the sidebar with its closed conversations in it (`Projects`) |
| work area | the middle: every pane together |
| pane | one session's area; split = two, grid = up to four |
| window tabs | the sessions a pane holds, one in view (`WindowTabs`); not the Chat / Changes / Terminal tabs |
| meters | a window's context use, one per AI among its tabs (`WindowMeters`) |
| focus mode | the focused window at two thirds, the others as summary cards (`PaneCard`; `focusedAt` and `large` in `App`) |
| pane header | the bar at the top of a pane: the window's tabs, state, step, folder and branch, Chat / Changes / Terminal, split, close |
| plate | the area inside a pane that holds the transcript and prompt area (the "inner terminal background"): frameless on its own (the glass, fine grain, edge vignette); in a split, each pane is a neutral card, the one with the keyboard brighter |
| transcript | the conversation itself, drawn like terminal Claude Code |
| now header | the pinned prompt: the one line at the top of the plate with the prompt you read under, the live step, the time and the turn index |
| prompt row | one of your messages in the transcript (grey bar, '❯') |
| tool row | '● Update(file)' with its '⎿' result; a group is several folded into one line ('Read 2 files…') |
| turn line | '✻ Baked for 9s' after each turn |
| dialog | a permission / plan / question box that replaces the prompt (`PendingCard`) |
| spinner line | '✻ Ideating… (51s · ↓ 1.8k tokens)' and its 'Tip:' / 'Next:' line while Claude works |
| prompt area | everything at the bottom of the plate: prompt card, instrument strip, hint row with the status line (ADR 0022) |
| prompt card | the rounded glass card holding queued rows, the input and the tool row (`Composer`, `.pc-card`); its border tints while Claude works |
| prompt | the input inside the prompt card (placeholder 'Message <session name>') |
| instrument strip | the recessed strip docked under the prompt card: MODE, MODEL, ACCT, AGENTS, CTX cells and attach (`.pc-strip`) |
| composer | the prompt card grown taller for a long draft (5+ lines or Alt+E) |
| slash palette | the sheet that opens when you type '/', or in the middle of the windows, to browse, from the Skills key (`SlashMenu`) |
| hint row | the line under the strip: the status line on the left, key hints (or 'esc to interrupt', passing hints, notices) on the right (`.pc-hints`) |
| status line | the user's own Claude Code status line, dim, at the left of the hint row (only when `statusLine.command` is set) |
| mode line | gone with ADR 0022 (its parts are on the instrument strip); a followed session still shows it |
| Details | the right column (Ctrl+I): header, the Now block, the rack of units (`Details`) |
| Now block | the top of Details: what needs you, plan, agents, changes, servers, usage (`NowBlock`) |
| thin Details | Details collapsed to a 48px strip (`DetailsRail`, Ctrl+I) |
| unit | one part of the Details rack (Git, Work, Coordinating, Session, Notes, Quick actions, Project); each can be hidden, folded and moved |
| Changes tab | a pane's second tab: changed files and their diffs, per-hunk Revert |
| preview column | the file viewer / editor beside the chat, with Following edits |
| canvas | a design-mockup artifact (rulings A, B, C; HiFi; layout concepts) |
| label | a silkscreen label: small caps in the label grey (`.hf-label`), HiFi Round 5 (ADR 0023) |
| rule | a machined hairline, 1px dark over 1px light (`.hf-rule`) |
| ladder | the LED meter: 3x6 segments, silver lit, graphite unlit, yellow past 75%, rose past 90% (`Ladder`) |
| lamp | a matte state dot: flat disc in the state colour, 1px rim and halo (`.hf-lamp`) |
| key | a key cap with a darker lower lip; every kbd hint and small button (`.hf-key`, `.hf-keybtn`); Steer now is the light key |
| readout | a number with tabular figures and its unit smaller and grey (`Ro`) |

## Tests

Zero-token unit and fixture tests in `tests/` (Node's test runner through tsx; no new dependencies). Run
`npx tsx --test "tests/**/*.test.ts"` from the repo root (about 15 s, most of it git in the checkpoint tests).
- Covered: tool rows and results (`cliTool()`, `toolResult()`), `FileCheckpoints` in a temp git repo, the editor
  save path (`src/main/files.ts`), `transcriptText()` / `carriedText()`, the Codex and Antigravity mapping helpers,
  cron, words, drafts, the walkthrough model, tool groups, and resume: `Session.load` replaying
  `tests/fixtures/transcript` from a throwaway `CLAUDE_CONFIG_DIR`.
- Rule: no network, no SDK queries, no Claude / Codex / agy processes; anything that spends tokens stays in a
  `scripts/check-*.ts` smoke script. Temp folders are removed after each file.
- Known bugs are pinned as `todo` tests (reported, not failing) until they are fixed.
