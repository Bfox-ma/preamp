# Codex sessions: the plan (2026-12-11)

Goal: a session can run on Codex (GPT, through your ChatGPT plan's `codex login`) and look and behave like any
other session: the chat, tool rows, approvals, diffs, Details, the rail's wave, resume, limits in the rail head.
This is step 1 of the foundation plan (the agent engine interface, `docs/foundation-plan.md`) with Codex as its
first second engine. Today Codex only does one-shot reviews (`/codex-review`, `src/core/codex.ts`).

## What Codex gives us (codex-cli 0.170.0, `codex app-server generate-ts`)

`codex app-server` is JSON-RPC over stdio, the same client `src/core/codex.ts` already drives. It covers nearly
everything a Preamp session needs:

| Preamp needs | Codex has |
|---|---|
| start, send, steer, Esc | thread/start, turn/start, turn/steer, turn/interrupt |
| the transcript, streamed | item/started, item/completed and deltas; item kinds: agentMessage, reasoning, commandExecution (with output deltas), fileChange (with patches), mcpToolCall, webSearch, plan, imageView, collabAgentToolCall / subAgentActivity, contextCompaction |
| permission boxes | server requests: item/commandExecution/requestApproval, item/fileChange/requestApproval, item/permissions/requestApproval, item/tool/requestUserInput (questions), mcpServer/elicitation/request |
| modes | approval policy (untrusted, on-request, never, granular) and sandbox (read-only, workspace-write, full access) |
| resume, fork, rewind | thread/list, thread/read, thread/resume, thread/fork, thread/revert |
| /compact, context | thread/compact/start, thread/tokenUsage/updated (a total, no per-category breakdown); no `config.compact_prompt` is sent: with an OpenAI login it has no effect (ADR 0049) |
| models, effort | model/list; effort per turn |
| limits | account/rateLimits/read and account/rateLimits/updated: windows with used %, length and reset (the ChatGPT plan's 5-hour and weekly) |
| the app's own tools (recall, code map, dev_server, pin_card) | dynamic tools: the client declares them, Codex calls back with item/tool/call |
| the diff of a turn | turn/diff/updated |

Missing or different: Claude Code's hooks (Preamp uses a Stop hook for scheduled jobs and the prompt hook for code
map lines), Claude's slash commands and skills, its transcript files (Codex keeps its own threads), and the
context breakdown. Those features hide on a Codex session instead of being faked.

## What a real run shows (phase 1, 2026-12-11)

`scripts/check-codex-engine.ts` drives `AppServer` (`src/core/codex.ts`, whose `onRequest` answers Codex's
server requests) in a temp folder: thread/start with workspace-write + untrusted, a turn that runs a command and
writes a file (every approval answered accept), a second turn interrupted at once, then a new process resumes
the thread and archives it. All passed on codex-cli 0.170.0 (model `gpt-6.2-sol`, a Team plan). It writes the
first full sample of every method it saw to a JSON file. What the engine must rely on:

- **Handshake**: initialize returns `{ userAgent, codexHome, platformFamily, platformOs }`; then the
  `initialized` notification. Without it nothing else answers.
- **thread/start** returns `{ thread, model, modelProvider, cwd, approvalPolicy, sandbox, reasoningEffort, ... }`;
  `thread.id` is the thread (and `sessionId`), `thread.path` its rollout file under `~/.codex/sessions`,
  `thread.turns` empty. `thread/started` repeats the thread.
- **turn/start** answers at once with `{ turn: { id, status: 'inProgress', items: [] } }`; the turn's events
  follow: `turn/started`, `thread/status/changed` (`{ type: 'active', activeFlags }` / `idle`), then items.
- **Items**: `item/started` and `item/completed` carry `{ item, threadId, turnId }`; `item.id` keys the deltas.
  - `userMessage`: `content: [{ type: 'text', text, text_elements }]` (the prompt is echoed as an item).
  - `agentMessage`: `text` (empty at start), `phase` `'commentary'` (between tools) or `'final_answer'`;
    streamed by `item/agentMessage/delta` `{ itemId, delta }`.
  - `commandExecution`: `command` (wrapped in the shell, e.g. `"...\pwsh.exe" -Command 'ls'`; `shortCommand`
    unwraps it), `cwd`, `commandActions` (`[{ type: 'unknown' | 'read' | ..., command }]`), `status`,
    and on completion `aggregatedOutput`, `exitCode`, `durationMs`, `processId`. Live output:
    `item/commandExecution/outputDelta` `{ itemId, delta }`. `exitCode` can be 0 when the script failed
    (PowerShell without `$ErrorActionPreference`), so a failed row cannot be judged by exit code alone.
  - `fileChange`: `changes: [{ path (absolute), kind: { type: 'add' | 'update' | 'delete' }, diff }]`, the
    same at start and completion; `diff` is the file text for an add, a unified hunk for an update.
  - No `reasoning` items at effort low; `turn/diff/updated` `{ turnId, diff }` carries the turn's whole git-style diff.
- **Approvals** are server requests, answered `{ decision }`, and each is followed by
  `serverRequest/resolved { requestId }`:
  - `item/commandExecution/requestApproval`: `{ kind: 'command', itemId, command, cwd, commandActions,
    proposedExecpolicyAmendment, availableDecisions, reason? }`. It arrives after `item/started` for the same
    `itemId`, so the row exists before its box. `availableDecisions` is what the box may offer: here
    `['accept', { acceptWithExecpolicyAmendment }, 'cancel']`, with no `decline`; the box must take its buttons
    from it, not a fixed list.
  - `item/fileChange/requestApproval`: `{ itemId, reason, grantRoot }` only; the diff is on the fileChange item
    already started.
- **Interrupt**: `turn/interrupt { threadId, turnId }` returns `{}`; `turn/completed` follows with
  `turn.status: 'interrupted'`. Interrupted mid-answer (after agentMessage deltas had streamed), the saved turn
  still holds only the userMessage: the partial reply is not in the thread, so the engine keeps what streamed in
  its own transcript, and a resumed thread will not show it.
- **turn/completed**: `{ turn: { id, status: 'completed' | 'interrupted' | 'failed', error, durationMs,
  items } }`; `items` is a summary (`itemsView: 'summary'`, the final answer only), not the transcript.
- **Tokens**: `thread/tokenUsage/updated` `{ tokenUsage: { total, last, modelContextWindow } }`, each with
  `inputTokens`, `cachedInputTokens`, `outputTokens`, `reasoningOutputTokens`, `totalTokens` (window 475000 here).
- **Limits**: `account/rateLimits/updated` `{ rateLimits: { limitId: 'codex', primary, secondary, credits,
  planType } }`; `primary` is the 5-hour window and `secondary` the week, each `{ usedPercent,
  windowDurationMins, resetsAt (unix seconds) }`. It arrives several times a turn. `account/updated`
  `{ authMode: 'chatgpt', planType }`.
- **Resume**: `thread/resume { threadId, excludeTurns: true }` then `thread/turns/list { threadId,
  sortDirection: 'asc', itemsView: 'full' }` (`{ data: turns, nextCursor }`) gives the whole transcript with
  full items. Resuming without `excludeTurns` still works but sends a `deprecationNotice`. thread/archive
  returns `{}`.
- **Noise to ignore**: `mcpServer/startupStatus/updated` (about 20 per start, the user's own MCP servers),
  `skills/changed`, `remoteControl/status/changed`, `thread/goal/cleared`.
- **Windows sandbox**: the cwd must be the long path (`realpathSync.native`); a short 8.3 path
  (`C:\Users\ALEX~1\...`, which `tmpdir()` can return) makes every command fail with "Access to the path is
  denied". Per-user installs (git, node under the profile) are not visible to the sandbox user, so commands that
  need them fail inside workspace-write; a Codex session will see this often and should say so plainly.

## Phases

Each phase ends usable, checked (`npm run check` plus a real run where it touches Codex), and committed.

1. **Protocol check** (half a day). A real-run script (scripts/check-codex-engine.ts) on 0.170.0: start a thread
   in a temp folder, one turn that runs a command and edits a file, answer the approval, interrupt a second turn,
   resume the thread. Pins what the events look like before anything depends on them.
2. **Codex as an account** (half a day). Accounts gain a kind: Claude (today) or Codex (the `codex login`, read
   with account/read: email, plan). Its rate-limit windows feed the rail head's table and its hover card, like any other account. Useful on its own.
3. **The engine seam** (a day). Main talks to a session through an engine interface taken from what it calls today
   (about 50 methods on `Session` plus `state` and `subscribe`) and a capabilities list (rewind, sub-agents, plan
   mode, hooks, slash commands, context breakdown, skills). `Session` becomes the Claude engine unchanged; the UI
   reads capabilities to hide what an engine lacks. No behaviour change for Claude sessions.
   Done 2026-12-11: `Engine` in `src/core/engine.ts` is exactly what src/main calls (51 methods, `state`, `cwd`,
   `subscribe`, plus `kind` and `capabilities`); lanes hold an `Engine`, and
   `Session implements Engine` with every capability. Only `addLane` and the demo seeding still name `Session`.
   Sending `kind` and `capabilities` to the renderer, and hiding by them, comes with phase 4, when an engine first
   lacks something.
4. **Codex engine, core** (two to three days). One app-server process per session. Thread start and resume; turns
   with steer and interrupt; items mapped onto the transcript model (`Entry`, `ToolCall`): messages, reasoning as
   thinking, commands as shell rows with live output, file changes as Update rows with their diffs, MCP calls, web
   search, plans as the todo list, compaction notes. Token usage feeds the context meter and the Usage screen.
   Done 2026-12-15 (first cut): `CodexEngine` in `src/core/codexEngine.ts`; Session > New session on > Codex
   (`newAgentLane`, since 2026-12-21 with Claude and Antigravity beside it) opens one in the focused project, saved and restored as Codex (`Saved` `engine`). Thread
   start / resume (retried while a just-closed process still holds the thread), turns with steer and interrupt,
   agentMessage (commentary as narration), reasoning summaries, commandExecution with live output,
   fileChange as Write / Edit rows with hunks (`parseHunks()`), mcpToolCall, webSearch, plan updates as the
   todo list, token usage as the context meter, model/list for the picker. The code map lines go with each
   prompt and the briefing as developer instructions. Capabilities are empty: the Claude-only features answer
   with a note. Not yet: hiding those in the UI by `capabilities`, images in prompts, the question box
   (item/tool/requestUserInput is skipped with a note), elicitations (declined), Preamp's tools (all since done, phases 5-6).
   Real run: `scripts/check-codex-session.ts` (file + command rows, an approval in read-only mode answered
   Yes, interrupt, resume) passes on codex-cli 0.170.0.
5. **Approvals and modes** (a day). Server requests become Preamp's boxes: command and file approvals as the tool
   and edit boxes (with the diff), user-input requests as the question box, elicitations as their form. Preamp's
   modes map to Codex's: default = on-request + workspace-write, accept edits = file changes auto-approved,
   bypass = never + full access, plan = read-only. Shift+Tab cycles them.
   Done 2026-12-15: command and file approvals (first cut), item/tool/requestUserInput as the question box
   (answered by question id), the app's own MCP server's elicitations accepted, others declined. Plan mode is
   Codex's read-only sandbox, not Claude Code's plan-and-approve; there is no plan box. The mode words are
   unchanged (default reads as "asks before acting" though Codex runs freely inside the folder). Not run for
   real: the question box (Codex offers request_user_input only in its own plan collaboration mode).
6. **Middle path (ADR 0028), replacing the old phases 6-8.** The app's shell stays the same; inside it Codex
   behaves as Codex, and what it lacks is hidden, not faked. Done 2026-12-15:
   - `State.engine` and `State.lacks` (capabilities minus Codex's: fork, rewind, slashCommands) reach the
     renderer. The / menu drops the Claude-only commands (`CLAUDE_ONLY` in Commands.tsx: /btw, /mcp, /hooks,
     /memory, /permissions, /fast, /login, /logout, /codex-review, /add-dir) and says so when one is typed; the
     prompt strip has no account chip; rewind offers the chat only (`RewindAsk.chatOnly`).
   - `!` commands run in PowerShell as in Claude sessions; command and output go to Codex with the next message.
   - Images: data-URL image inputs. Skills: skills/list into the / menu; `/name` sends a skill input. /compact
     (thread/compact/start), /clear, /model, /effort answered by the engine.
   - Fork from here: thread/fork through the turn before the message (user rows carry their turn id as `uuid`,
     the previous turn as `forkPoint`). Rewind the chat: thread/revert; files are untouched (Codex keeps no
     checkpoints). /resume lists Codex's threads in the folder (thread/list, `listThreads()`).
   - The app's tools: walkServer (src/core/walkthrough.ts) served per session on 127.0.0.1 over MCP streamable
     HTTP at a secret path (src/core/mcpBridge.ts), registered with a `config` override
     (`mcp_servers.<name>.url`) on thread/start, resume and fork. show_code, servers, ask
     session and the project tools work on Codex. (Dynamic tools, the old phase 7 idea, cannot be passed on
     thread/start.)
   Real run: `npx tsx scripts/check-codex-session.ts new` (shell output reaches Codex, skills listed, show_code
   over the bridge draws a step, rewind makes Codex forget, /compact, a fork carries the history, the thread
   list) passes on codex-cli 0.170.0.
7. **Polish.** Done 2026-12-15:
   - The prompt strip's mode cell in Codex's words (`PC_MODE_CODEX` in Composer.tsx): Sandbox (free inside the
     folder, asks to go outside), Accept edits, Read-only, Full access; the tooltip says what each does.
   - /resume on Codex threads: rename (thread/name/set), Space preview (thread/read), archive and unarchive
     (thread/archive; archived threads are listed marked, hidden until ctrl+s).
   - /hooks lists Codex's hooks read-only (hooks/list); a hook that failed or blocked gets a line (hook/completed).
   - Codex's sub-agents (collabAgentToolCall items) as Agent rows in the chat, with what the agents said. Not run
     for real: Codex spawns agents only with its multi-agent feature on. No agents panel for them.
   - Windows: windowsSandbox/readiness is asked once; when not ready a line says so (the app never runs the
     setup, which changes the system).
   - Codex's plan limits already reach the rail head, Details, Usage and the prompt strip (phase 2,
     src/main/codexAccount.ts; a Codex session's account id is `codex`).
   Real run: the `new` part of `scripts/check-codex-session.ts` adds rename, preview, archive and /hooks.
   Still open: a demo Codex session for screenshots (demo seeding builds only Claude sessions), the question box
   and sub-agent rows in a real run.

8. **Codex in the account picker** (2026-12-17). The prompt strip's account cell lists the Claude accounts and then
   Codex (`accountCell` in Pane.tsx); picking the other engine goes through `setLaneAccount` to `switchEngine` in
   src/main/index.ts: a blank session is replaced in place by one on the other engine (same spot, name, colour,
   folder), and a session with a conversation keeps it while a new session on the other engine opens beside it.

9. **File rewind and /btw** (2026-12-18). Rewind restores files too, from the app's checkpoints
   (`FileCheckpoints` in src/core/checkpoints.ts: a shadow git snapshot before each message; only the files Codex
   edited since are restored), so `RewindAsk.chatOnly` is no longer set for Codex. /btw and @session questions go to
   an ephemeral fork of the thread in a second app-server (read-only, approval never). Real run:
   `scripts/check-agent-extras.ts codex`.

## To decide

- **Words and look**: Codex sessions use Preamp's look (ADR 0026) and Preamp's wording; where Codex does something
  Claude Code has no word for, Codex CLI's word. The CLI parity rule (ADR 0001) stays for Claude sessions.
- **Default safety**: workspace-write sandbox with on-request approvals, like `codex` in a terminal.
- **Default model and effort**: picked from model/list on first run; your choice is remembered per account.
- **Mixed projects**: a project can have Claude and Codex sessions side by side; @session and the
  record work across both.
