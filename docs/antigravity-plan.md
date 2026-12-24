# Antigravity sessions (agy over ACP)

A third engine beside Claude Code and Codex: a session that runs Google's Antigravity CLI (`agy`) inside Preamp's shell,
the way Codex sessions run `codex app-server` (docs/codex-plan.md, ADR 0028's middle path). `agy acp` speaks the Agent
Client Protocol (JSON-RPC 2.0, one message per line on stdio), an open protocol, so the engine is written against ACP
and other ACP agents could use it later.

## What a real run shows (phase 1, 2026-12-18, agy 1.6.0)

`scripts/check-agy-acp.ts` in a temp folder: initialize, session/new, a turn that ran `echo hi` and edited a file, a
second turn cancelled once output streamed, then a fresh process that loaded the session and remembered the edit. All
passed. The log of every message is kept outside the repo (%LOCALAPPDATA%\quill-mockups\agy\run1.ndjson).

- **initialize**: protocolVersion 1. agentCapabilities: loadSession; prompt images, audio, embedded context;
  sessionCapabilities resume, close, load, list, additionalDirectories, fork; MCP over http. `_meta.antigravity`: tier,
  systemPrompt append, autoReview, turnUsage. authMethods: Google sign-in, Gemini API key, Agent Platform.
- **session/new** `{ cwd, mcpServers }` returns `sessionId`, `models.availableModels` (Gemini 4 Neon / Carbon /
  Hydrogen, Helium, Orchestrator, and Claude Opus / Sonnet 5.5 and GPT through the plan, each with an effort suffix)
  and `modes`: default (asks before edits and commands), accept-edits, auto (asks only before irreversible actions),
  plan.
- **session/prompt** `{ sessionId, prompt: [{ type: 'text', text }] }` resolves at the turn's end with `stopReason`
  (`end_turn`, `cancelled`) and `usage` (input, output, cached read / write, thought, total tokens).
- **session/cancel** (a notification) ends the turn with `stopReason: 'cancelled'`.
- **session/load** in a new process replays the conversation as updates (`user_message_chunk` and the rest) and
  continues it.
- **session/update** kinds seen: `agent_message_chunk`, `agent_thought_chunk` (with `messageId` per step),
  `user_message_chunk`, `tool_call` / `tool_call_update` (`toolCallId`, `name` such as run_command, read_file,
  edit_file; `kind` execute / read / edit; `title`; `locations`; `status` pending, in_progress, completed; `rawInput`;
  `rawOutput` with output and exit_code for commands; `content` of type `content` (text) or `diff` (path, old, new)),
  `usage_update` (`used`, `size`: the context meter, 1M), `session_info_update` (a title for the conversation),
  `available_commands_update` (its slash commands: goal, compact, schedule, browser, plan, grill-me, teamwork...).
- **session/request_permission** (agent to client): `toolCall` plus `options` `[{ optionId: 'allow', kind:
  'allow_once' }, { optionId: 'deny', kind: 'reject_once' }]`; answered `{ outcome: { outcome: 'selected', optionId } }`.
  In default mode the command asked; the file edit did not (agy edits with its own tools, not fs/write_text_file).
- **Limits**: `agy usage` prints 5-hour and weekly remaining with reset times, per model group (Gemini; Claude and
  GPT).

## Phases

Each phase ends usable, checked (`npm run check` plus a real run where it touches agy) and committed locally.

1. **Protocol check.** Done 2026-12-18 (above).
2. **Antigravity as an account.** An account of kind `antigravity`, beside the Codex login: signed in or not, its
   plan's 5-hour and weekly windows from `agy usage` (both model groups; the busier one on the title bar scale), in
   its own colour on the scale, hover card, Details, Usage and the prompt strip. Sign in from the app with `agy login`
   in a small terminal, as Add a GitHub account does (GhLogin.tsx). It joins the prompt's account picker, where
   picking it turns a blank session into an Antigravity session (`switchEngine`).
3. **The ACP engine, core.** A new acpEngine.ts in src/core, behind the engine seam (`Engine` in src/core/engine.ts), one
   `agy acp` per session: session/new and session/load (saved and restored as `engine: 'antigravity'`), prompts with
   images, cancel, and the updates mapped onto the transcript: message chunks, thoughts as thinking, tool calls by
   kind (execute as shell rows with output, edit as Edit rows from the diff content, read and search rows), the
   conversation title as the session's auto name, usage_update as the context meter, turn usage into the Usage
   screen, models into the model picker (session/set_model), modes on Shift+Tab (session/set_mode).
4. **Permissions.** session/request_permission as Preamp's tool and edit boxes (Allow / Deny, plus allow-always when
   offered); plan mode's output as the plan box if it sends one.
5. **The app's tools.** Preamp's MCP server over http (src/core/mcpBridge.ts) passed in `mcpServers` on new and load,
   so show_code, servers, ask_session and the project tools work, as on Codex.
6. **Polish.** /resume from session/list; fork; agy's own slash commands in the / menu (from
   available_commands_update); the Claude-only features hidden by `lacks`, as for Codex.

## Where it stands (2026-12-18)

Phases 2-6 are built; `scripts/check-agy-session.ts` passes against agy 1.6.0 (a write, a command, a permission box,
the app's show_code over the bridge, an interrupt, a restart that resumes the conversation and remembers it, /resume's
list, 23 models, 14 slash commands, the limits).

- **Account** (`src/main/agyAccount.ts`, `findAgy()` and `agyUsage()` in `src/core/agy.ts`): id `antigravity`, kind
  `antigravity`, sent as `agyAccount`. Signed in = the last `agy usage` answered; read at most every five minutes
  (each read starts agy, about 5 s; signed out it waits for a sign-in, so it is cut at 20 s). Its stdin is closed or
  it waits on the console. agy is found on PATH or in winget's package folder (winget does not link it).
- **Engine** (`AcpEngine` in `src/core/acpEngine.ts`): one `agy acp` per session through `AppServer` (src/core/codex.ts,
  now also for other JSON-RPC 2.0 stdio agents). The client offers no fs and no terminal, so agy reads, writes and runs
  commands itself. Tool calls map by kind (`asTool()`); `call_mcp_tool` becomes the `mcp__server__tool` row; agy's
  reads of its own MCP schema files get no row. Edits are hunks from the diff's old and new text (`textHunks()`).
  The project briefing goes ahead of a new conversation's first message in a `<project-briefing>` block, the code
  map lines and '!' output after it in `<app-context>`; a resumed message shows without them (`shownText()`).
- **Permissions**: every request is a box; allow-always when agy offers it. The app's own tools are allowed without one.
- **Picker**: the prompt's account cell lists Antigravity after Codex; `switchEngine()` and `engineFor()` in main
  handle both engines. All models agy lists are offered (Gemini, Claude, GPT); effort is part of the model id, so
  /effort and /fast say so. Modes: default, accept edits, plan, auto (agy's four).
- **Rewind, fork, /btw** (2026-12-18, `scripts/check-agent-extras.ts`): ACP cannot cut a conversation, so rewinding
  the chat or forking at a message starts a new conversation whose first message carries the part before it
  (`transcriptText()`, in an `<earlier-conversation>` block, hidden when resumed). Files rewind from the app's
  checkpoints (`FileCheckpoints` in `src/core/checkpoints.ts`). /btw (and @session questions) go to a copy of the
  conversation (session/fork) in a second agy, plan mode, every permission refused, closed after.
- **Its commands win**: where agy and the app both have a command (/plan, /usage), agy's runs (`APP_FIRST` in
  `Commands.tsx` lists the app's that always stay).
- **Shell parity** (2026-12-18): signing in from Settings, every place a session starts takes it, Home's meters and
  Resume list, "Queue next" on the prompt while a turn runs (ACP takes no message mid-turn), checkpoints kept per
  conversation (a manifest in the store's `conversations` folder, so a resumed conversation still rewinds; git runs
  through `execOff`).
- **Not yet**: a demo view. Replays carry no turn times, so a resumed conversation has no turn lines between turns.
- **Debugging**: `QUILL_ACP_LOG=<file>` writes every update agy sends as a line.

## Decided (2026-12-18)

- Default mode: agy's default (asks before commands). All models agy lists are in the picker.

## Was to decide

- **Words**: Antigravity's own words where Preamp has none (its modes: Default, Accept edits, Auto, Plan), as Codex
  sessions use Codex's.
- **Default mode**: agy's default (asks before edits and commands).
- **Claude and GPT through Antigravity**: its model list includes Claude and GPT models billed to the Google plan.
  Offer them in the picker as agy lists them, or only Gemini.

## Modes and thinking level (2026-12-18)

- The mode row and the prompt's mode cell use agy's own words and order (`PC_MODE_AGY` in Composer.tsx, `engineModes()`):
  Default, Accept edits, Auto, Plan; Shift+Tab cycles them in that order (`MODE_IDS` in acpEngine.ts). Fast mode and
  the thinking switch are Claude Code's and are not shown.
- Effort is agy's thinking level (config option `thought_level`, set with `session/set_config_option`): the Details
  row is called Thinking level and steps through agy's levels (`State.effortLevels`, from session/new's
  configOptions); default is agy's own (high today). `/effort <level|default>` works too.
