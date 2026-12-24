# Orchestration

Any session, on any engine, can bring in another agent (ADR 0032). The tools are on the app's MCP server
(`walkServer` in `src/core/walkthrough.ts`, routed through `projectTool()` in `src/main/agenttools.ts`), so Claude,
Codex and Antigravity see the same ones. Rules: `src/main/orchestrate.ts`; pure parts: `src/core/orchestration.ts`
(tests in `tests/orchestration.test.ts`).

## consult_agent

`consult_agent(agent, question, files?, model?)`: one read-only turn on Claude, Codex or Antigravity in this session's
folder, using the Second opinion's `askOpinion()` (same read-only rules per engine; docs/systems/commands.md). The
words are `consultPrompt()`: who is asking, read these first (`cleanFiles()`: relative paths only, at most 20), the
question. Claude runs on the session's own account, or the first Claude account with room when the session is
another agent (`claudeEnvFor()`). The agent must be signed in (`signedIn()`); otherwise the tool says so.

While it runs, its progress shows under the call: `Engine.callProgress()` sets `ToolCall.progress` on the newest
running call of that tool (`setCallProgress()`), and the transcript draws it as a dim line under the row
(`Consult(Codex: ...)`). It is cancelled when the session's turn ends or the session closes (`callSignal()`). The
answer comes back with a reminder that the other agent did not see the conversation. Demo runs answer with a fixed
reply.

Long calls: the bridge (`src/core/mcpBridge.ts`) sets no request timeout, and Codex's thread config gives the app's
server `tool_timeout_sec: 900`.

## /ask

`/ask <codex|agy|claude> <question>` is the user's way in (Pane's `askAgent()`): the same read-only turn through the
`secondOpinion` IPC (`{ ask }`), the answer in the Second opinion note (tag "/ask · Agent"), and **Send to session**
puts the question and the answer in the conversation. Nothing reaches the conversation until Send.

## work_with_session

`work_with_session(session, action, message?, include_diff?, turns?, watch?)` reaches any other open session, on any engine, by its
id (spawn_agent's `session_id`) or a close match of its name (`resolveSession()`: id, then `findByName()`: exact, then
starts with, then contains). The sessions tool lists them with
engine, id and branch or worktree (this project's first, then the rest under Elsewhere; `siblingsText()`).

- **inspect** (default): `inspectText()`: engine, folder, branch or worktree (ahead / behind), state, what it is doing,
  its whole last reply (`lastReply()`, the end of one over `REPLY_CAP`) or its last `turns` turns (1 to 8, prompts and
  replies, `turnsText()`), this turn's errors, the files it edited, its last three commits, and the diff stat plus the
  diff capped at `DIFF_CAP` (`capDiff()`). A worktree is
  diffed from its merge-base with the branch it merges into, so a worker's commits show, not only uncommitted edits;
  elsewhere it is `git diff HEAD`, or, with nothing uncommitted, the latest commit under "Latest commit diff (HEAD)".
- **ask**: the same side question as `ask_session` (`askSession()`), which stays as its own tool.
- **message**: types `[From <caller>] <message>` (`fromLine()`) into the session with `queue: true`, so it waits its
  turn when the session is busy; returns `{delivered, targetStatus, queued}`. It asks first (below) unless the target
  is the caller's own worker (`Lane.orchestratorId`) or a peer. `watch: true` also watches it (below).
- **stop**: interrupts its running turn (`stopTurn()`); asks first unless linked.
- **check**: runs the project's check in that session's folder (`projectCheckRun()`) and returns `{ok, code, ms, output}`
  with the last 3,000 characters. Asks only for an unlinked session of another project.

## The orchestration box

Anything that starts a session or types into another asks you first, with the host's own box (`gate()`), the same on
every engine: `Engine.hostAsk()` queues a `Pending` with tool `ORCH_ASK` ("Orchestration") beside the agent's own boxes.
Yes allows once; **Yes, allow orchestration in this session** sets `Lane.allowOrchestration` so it stops asking; No
(with words: the reason goes back to the agent). Esc or closing the session denies it. The boxes of one session come
one at a time (`Lane.gateChain`): parallel spawn_agent calls queue, and each checks the allowance again when its turn
comes, so allowing orchestration on the first box lets the rest through.

## spawn_agent

`spawn_agent(engine, task, name?, role?, peers?, watch?, worktree?, folder?, mode?, model?, effort?)` (`spawn()`) starts a worker and
returns at once with `{session_id, name, engine, folder, branch, worktree}`:

- Refused for a worker (depth 1; a worker's app server has no `spawn_agent` at all: `walkServer(..., worker)` from
  `SessionOptions.worker`), past `MAX_WORKERS` (4) open workers, or when the engine is not signed in.
- Asks first with the orchestration box, unless allowed for the session.
- Folder: the caller's repo (its main checkout when the caller is itself in a worktree), or `folder` relative to it.
  In a git repo it gets its own worktree (`createWorktree()`) unless `worktree: false`.
- The account follows the engine: Codex and Antigravity their logins, Claude the caller's account (or the first with
  room when the caller is another agent: `claudeAccountFor()`).
- `addLane()` with `orchestratorId` (the caller) and the caller's project, placed after the caller and its other
  workers, not focused; mode defaults to accept edits (under a goal, Auto in its own worktree: Goals). Its first message is `workerBrief()` (who started it, its
  role, its peers and the team tools, its branch, commit but never merge or push, end with a summary) and the task.
- `peers` links it with the caller or other workers of the caller (names it could not link come back as
  `peers_not_linked`); `watch: true` watches it.
- Nothing is merged for anyone: the worktree's Merge stays the user's.

## wait_for_sessions

`wait_for_sessions(sessions[], mode, timeout_seconds)` (`waitFor()`) waits on sessions by id or name without
polling: it subscribes to each session's updates (plus a 3 s look for closed ones) and answers when `waitOver()`
says so: `all` when every one is done, `any` when one is. A session waiting on a permission box keeps the wait going
(the user answers it; a timeout reports it under `waiting_on_user`), and one just messaged or spawned counts as running
until its turn starts (`Lane.pendingTurn`, at most `PENDING_TURN_MS`), so an idle session's old reply is never taken
for the new one. Sessions are named by `session_id` or name (`resolveSession()`, as in work_with_session). The timeout defaults to
180 s, at most 300 (`waitSeconds()`). It answers `{timed_out, completed, still_running, waiting_on_user}`; each
completed one has id, name, engine, status, the end of its last reply (2,500 characters), files changed, branch,
commits ahead, `latest_commit` and an error. While it waits, the row shows what they do now (`waitProgress()`, every
2 s). It is cancelled with the caller's turn.

## Teams: `src/main/team.ts`

A team is a session, its workers and their peers (`teamOf()`), one level deep: one orchestrator, at most `MAX_WORKERS`
workers (`linkRefusal()`).

### watch_session

`watch_session(session, active?, events?, note?)`: the observer ends its turn, and is woken by a queued message
(`watchUpdateText()`: what happened, the latest commit, uncommitted files, the reply, its own note) when the other
session finishes a turn, stops with an error or waits on you. `onLaneChange` calls `watchEvent()`.

- Each event once (`watchDue()`), after `SETTLE_MS`, so a queued next message gives no false "finished". Only the newest
  update about a session waits in the queue.
- Silent for a turn that was stopped, and for a session a running `wait_for_sessions` waits on.
- At most `MAX_WATCH_WAKES` (12) wakes per observer, over all it watches, until you write to it; then one note
  ("Paused watching ..."). Turning a watch off and on does not win new ones.
- Refused for workers, for itself, and for any circle of watches (`watchRefusal()`).
- Asks first unless linked. Not saved: nothing starts a turn by itself after a restart.

### link_sessions and peers

`link_sessions(sessions[], mode, reason?)`: `peers` (2 to 4 sessions, all with each other), `worker` (they work for the
caller) or `unlink`. Asks once; linked sessions then message, stop and check each other without a box. Peers the caller
links without being one of them join its team as workers do. Each is told who the others are (`peerIntroText()`).

`MAX_PEER_HOPS` (6): messages between peers per prompt of yours, counted on every session of the team (`takeHop()`), so
linking again wins no new ones. Messages to any unlinked session under "allow orchestration" count too; ones you approve
in the box, and an orchestrator's to its own workers, do not. When they are spent the tool answers `HOPS_SPENT`, and an
orchestrator watching one of the two hears it once.

### team_note

`team_note(action, content?, heading?)`: one note per team, kept by its owner (`teamOwner()`), at most `TEAM_NOTE_CAP`
(16,000 characters). `append` stamps `[<name> · <HH:MM>]`; `set` replaces it, not for workers; `read`. Your own edit
in Details keeps what agents appended while you typed (`mergeNote()`).

### Budgets come back only from you

`humanPrompt()` runs on the `send` IPC and on Send to: that session's wakes and its team's messages start over. Messages
from agents and watches never do this.

**Stop all** (`stopTeam`) stops every turn in the team, the orchestrator's too, drops messages agents had queued
(`fromAgent()`), cancels auto-continue, and holds watches and peer messages until you write again. Sessions that are
only watched keep going.

### After a restart

Links, role, note and "allow orchestration" are in `lanes.json`; session ids are new each run, so `relink()` maps them.
Undo close and another agent on a blank session keep them too (`moveLinks()`). A session's tool list is fixed when it
starts: a worker you unlink gets `spawn_agent`, `watch_session` and `link_sessions` only after a restart.

## In the window

- Transcript rows: `Consult(...)`, `Work with(@session · action)`, `Spawn(Engine · worktree · name)`,
  `Wait(N sessions)`, `Watch(@session)`, `Link(A <-> B)`, `Team note(append)` (`cliTool()`); a running consult or wait
  shows its progress under the row.
- Details, Coordinating (`TeamUnit` in `src/renderer/src/Team.tsx`): Orchestrate (on, or asks first); one row per linked
  or watched session with its role under it (Coordinated by, Worker, Peer, Watching) and the keys that apply: Split,
  Stop, Merge, Unwatch, Unlink; **+ Pair session** (as a worker, a peer, or watch it), **Stop all** while another one of
  the team works or waits, and the team note. `teamWire()` carries it. A row also shows the agent's badge and
  its role in the brief; the head reads the budgets (`Wakes 3/12`, `Peer msgs 2/6`: `watchWakes`, `peerHops`), with
  **Resume** once they are spent (`resumeWatches`: only you give them back). **Recent** is the team's last three events,
  and **Open view** opens Orchestration on this team. The unit reads every open session from the store
  (`useOpenLanes()`), not only the kin Details gets.
- **Send to** on a reply (`SendToKey`, `SendToHost`): the reply as a message in another open session; **Send & watch**
  also wakes this one when that one is done.
- Right-click a session, **Pair with...** (`PairList`): pairs two as peers, or unpairs.
- The rail: a plate on every linked session with its role, LEAD (and how many past one), WRK, PEER or WATCH (`LinkMark`,
  from `linkInfo()`; its lamp is lit while someone it is linked with works, amber while its watching is paused). The
  collapsed rail has an LED bar on the tile's right edge instead (`LinkBar`). Hovering it, or a row in
  Details or the view, lights the whole team (`useTeamHover()`, `rl-team-hi`). The hover card says "Worker of <name>".
- What agents send each other is a card, not your own prompt: `parseAgentMessage()` reads back what `fromLine()`,
  `watchUpdateText()`, `workerBrief()` and the team notices wrote (a test holds them together), and `AgentCommsCard`
  (`AgentComms.tsx`) draws the sender, the parts and the reply. The sender focuses that session, Alt+click opens it beside.
  The pinned prompt and the turn index show a tag and the clean words (`agentLine()`).
- Demo views `orchestration` (Reach coordinating two workers that are peers, watching one, with a team note and events)
  and `team` (the same in the Orchestration view).

### The feed

`recordTeamEvent()` keeps the last 120 events of all teams in memory (`TeamEvent`: spawn, message, link, unlink, watch,
note, budget, stop); the newest 60 go to the window with the lanes (`teamEvents`). An event with no `fromId` was you. The
same budget refusal again adds nothing. Not saved.

### The Orchestration view

View > Orchestration, **Orchestration** in the palette, the rail's Team key (with more than one session open) or
Details' Open view (`OrchestrationView` in `Orchestration.tsx`; `appView` is `team`). Esc goes back.

- Head: a pill per team, live counts, **+ Pair sessions**, **Stop all** and Back.
- Left: every team with its lead, workers, peers and watched sessions, and the keys that apply; then the sessions in
  no team, each with Pair. The prompt box sends to one or several picked sessions; it queues where one is busy.
- Right: Activity (the feed, for the picked team or all) and the team's note.

Real check: `npx tsx scripts/check-orchestration.ts` (spends tokens; see the script).
Teams on fake sessions, zero tokens: `npx tsx --experimental-test-module-mocks --test scripts/check-team.ts`.

## Goals: `src/main/goals.ts`

You are the Director: you set an objective and acceptance criteria. A Lead session on any engine is the engineering
manager: it plans, starts workers, reviews them and answers for the result. The workers are the team, each in its own
worktree. The rules and the words are in `src/core/goal.ts`; the goals are kept in `goals.json` beside `lanes.json`.

Set one with **Goal** on a reply (its heading and up to six list lines fill the dialog, `extractGoalFromText()`) or
**+ Set Goal** in the Orchestration view and Details > Coordinating. A worker cannot lead, and a session leads one goal
at a time. The dialog sets the Lead, the criteria, whether the project check is required, whether you see the plan first
(off when the goal was read from a plan) and the review rounds (3; 1 to 6).

| State | What it means | What moves it on |
|---|---|---|
| `active` | the Lead and its team work | the Lead's tools |
| `waiting_plan` | its plan waits for you | Approve & Go (with notes, if you typed any), or Send changes: it proposes again |
| `escalated` | it needs a decision | an option, a reply, or a prompt typed into the Lead's chat |
| `ready` | signed off, for your review | Merge per branch, Request Tweaks (one more criterion, rounds start over), Dismiss |

### The Lead's four tools

`update_goal` (criteria by number from 1 with evidence, and the verdict of each review), `propose_goal_plan`,
`complete_goal`, `escalate_goal`. Workers do not have them; without a goal they answer that none is set. While a plan or a
question waits for you, updates from the team are held and `spawn_agent` is refused.

A revision round is one worker turn sent back: a message to it and a logged `revise` for the same turn count once
(`countRound()`). At the cap the Lead is told to fix it itself, switch agents or escalate; nothing is blocked.

### Under a goal

- The Lead orchestrates without asking. If the goal is what allowed it, that ends with the goal.
- A worker in its own worktree starts in Auto mode. Codex has no Auto mode, and a worker in a shared folder should not
  run unasked, so both get accept edits. A `mode` the Lead names wins; bypass is not among them.
- Every worker is watched, and verify before done is on when the goal requires a check the project has.
- **Verify before wake**: a finished turn does not wake the Lead (`willVerify()`). The check runs first; a failure goes
  back to the worker. Green, or out of tries, wakes the Lead with the result, the goal as it stands (`<goal-state>`, cut
  from what the chat shows) and how to review. A turn that changed nothing since a green check is not checked again.

### The sign-off gate

`complete_goal` is judged by facts the app finds out itself (`factsOf()`, `validateCompletion()`), and the refusal says
what is missing:

1. every criterion met, with evidence;
2. no worker working, waiting, being checked or stopped with an error;
3. nothing uncommitted in a worker's worktree;
4. the Lead looked at each changed worker after its last edit (an inspect with the diff, or reading files in its worktree),
   and names the files it read;
5. the branches merge into what the main checkout has, one after the other (`mergeDryRun()`: `git merge-tree`, no branch,
   index or file changes);
6. the project check passed on the code as it is, in each folder the goal changed; if the last green run is of older code
   it is run again.

"As it is" is a fingerprint (`workKey()`): a worktree's diff from where its branch began, or HEAD and what is uncommitted
in a shared folder. So a commit alone makes nothing stale, and stray files in the Lead's checkout do not block it.

Limits: each branch is checked on its own and merged only in a dry run, so two branches that merge cleanly can still break
each other; run the check after merging. Nothing is ever merged or pushed for you.

### After a restart

Goals come back with their Lead session; one whose Lead was closed is gone. Nothing starts by itself: your next prompt to
the Lead watches and verifies its workers again (`goalPrompted()`).

### Notifications

Only while the window is not focused (`alert()`, `alertGoal()` in `src/main/index.ts`; `doneToast()`):

- finished turns inside a running goal are quiet;
- a permission box is told after 15 seconds, and not at all if it was answered; questions and plans at once;
- the goal itself: ready (silent), plan to approve and needs your call (sound and a flashing taskbar), and one for a goal
  that stopped with nobody left to wake its Lead. A click opens the Lead.

The project's standards go with the brief and every wake: [projects](projects.md), Setup and the check.
Zero-token check on a real git repo: `npx tsx --experimental-test-module-mocks --test scripts/check-goals.ts`.

## /race

`/race [agent] [agent] <prompt>` (`parseRace()`; with none named, the first two signed in: `raceDefaults()`) runs in
`src/main/race.ts` (ADR 0034). `startRace` makes both worktrees first (a failure removes the first again), adds two
sessions in accept edits and sends each `raceBrief()`: the prompt, plus commit on this branch, never merge or push. The
window opens the pair side by side when it first sees their `race`.

- `Lane.race` is one object both racers share; `raceWire()` sends it with each while both are open. Not saved.
- A turn's end (`raceTurnEnded()`) counts what the branch changed since it left its base, commits and edits
  (`sumNumstat()`), then runs the project's check in the worktree, one check at a time per race. `RaceSide.turn` keeps a
  late check from being taken for newer work (`sideChecked()`).
- `RaceBar` under the panes: each racer's state, + / - and files, check, Merge. Merge is off, with the reason, while it
  works, when it changed nothing, or with uncommitted work (`raceBlock()`).
- `raceMerge` asks once (Merge and discard the other, Merge only, Cancel), stops a running check, then uses the ordinary
  `mergeLane()` and `dropLaneTree()`. When the merge fails the other racer is kept.
- Demo view `race`.

## Multi-brain workflows

- **Critique & revise** (the plan box's key beside Second opinion; CRITIQUE in the Changes tab's Now block): another
  agent reviews the plan or the uncommitted changes with `VERDICT_ASK` added, the review goes to the session's agent
  (as "No, keep planning" for a waiting plan), and once it has revised (a new plan box, or its turn ended) the same
  reviewer looks again. It stops on `VERDICT: OK` (`verdictOf()`), after `REVISE_ROUNDS` (2) revisions, or on Esc.
  The note's tag reads "Critique & revise · round N". Pane's `startRevise()` and the two effects under it.
- **Review changes** (Details, Work, while this session has edited files that are not committed): the Second opinion on them.
- **Review the branch** (Details, under a worktree's row while it has commits): the Second opinion on `base <into>`,
  so the branch's commits plus anything uncommitted.
- **Continue on...** carries the work so far with the conversation: the files the session edited and
  `git diff HEAD --stat` (`workSoFar()`, `carriedText()`'s third argument).

- **Verify before done** (Session menu, per session, off by default, not saved): after a turn that edited files, the
  project's check ("check" in the repo's .claude/project.json) runs (`verifyAfterTurn()`); a failure goes back to the agent with the end of
  its output (`verifyFailed()`), up to `VERIFY_TRIES` (3) times, then a note says it is over to you. While it is fixing a
  failure the check runs after every turn, edited or not (`shouldVerify()`); a prompt you send starts a fresh budget.
  Whoever watches the session hears of the turn when the check is over, not before. A goal switches it on for its workers.
