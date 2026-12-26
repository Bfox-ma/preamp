# Slash commands

The `/` menu and where each command runs: in the renderer, in the session engine, or in Claude
Code itself.

## How it works

1. Typing `/` at the start of the prompt opens `SlashMenu`, a sheet floating above the prompt (design D, see
   "/ sheet" below). The list is
   `mergeCommands()`: the app's own `LOCAL` commands first, then Claude Code's list for the session
   (`State.commands`, from `supportedCommands()` and `commands_changed`, loaded on demand via
   `Session.loadCommands()`, which starts the session's process if none runs; until it reports, the last
   list any session got is shown, without that session's project skills and MCP prompts). `matchCommands()` ranks matches, ignoring `:` `-` `_`.
2. On submit, `runLocalCommand()` in the renderer handles commands that need UI. Most open a dialog
   in place of the prompt through `CommandCtx.openDialog()` (see "Dialogs" below); `/model` with no
   argument opens `ModelPicker` (also Alt+P); `/login` and `/logout` open Accounts; `/rewind`, `/btw`,
   `/diff`, `/rename`, `/plan`, `/exit` act directly.
   `/plan` as the CLI's: it switches to plan mode; a description is sent; otherwise it prints the session's plan
   file as 'Current Plan' (path, the plan, `"/plan open" to edit this plan in <editor>`), or 'Enabled plan mode' /
   'Already in plan mode. No plan written yet.' when there is none. `/plan open` opens that file in the external
   editor (`Opened plan in editor: <path>`). The file is `<plans>/<slug>.md`: the slug is the last `"slug"` in the
   session's transcript, `<plans>` is `plansDirectory` from the settings layers, else `~/.claude/plans`
   (`planInfo` / `openPlan` IPC, `planFile()` in main; read only, nothing opens in demo runs).
3. What it returns false for goes to `Session.send()`, where `Session.local()` handles `/clear`,
   `/model <name>` and `/effort` without a model turn.
   `ModelPicker` copies the CLI's: 'Select model' under a mauve rule, the list from Claude Code
   (`supportedModels()` into `State.models`), typing searches, Down goes into the list, Left/Right the
   effort, Enter sets the model as the default for new sessions (`setDefaultModel` IPC writes `model` in
   `~/.claude/settings.json`, never in demo runs) and `s` uses it for this session only. The note reads
   'Set model to X and saved as your default for new sessions' or '... for this session only'.
4. Everything else goes to Claude Code as typed. Output of SDK-run commands (`/context all`, `/review`,
   `/compact`...) comes back as `cmd` entries printed under the elbow
   (`commandOutput()`, `commandFromTranscript()`).
5. Commands in `TERMINAL_ONLY` (`/theme`, `/doctor`, `/keybindings`...) are refused with "/x is not in
   <app> yet, use the CLI" once the session's command list has loaded; before that they pass
   through. A name neither side knows prints "Unknown skill".

| Kind | Examples | Handled by |
|---|---|---|
| Needs app UI | resume, model picker, memory, status, permissions, help, mcp, tasks, context | `runLocalCommand()` |
| Session state | clear, model name, effort | `Session.local()` |
| Claude Code built-ins, skills, custom commands | compact, context all, the user's own | the Claude process |
| Terminal-only | theme, doctor, hooks | refused with a note |

`/council [what to plan]` passes through the same way: Claude gets `councilPrompt()`, frames a question, calls the
`council` tool and turns the verdict into a plan (docs/systems/council.md).

`/walkthrough [review]` passes through to `Session.send()`, which shows the command in the
transcript but sends Claude `walkthroughPrompt()`: walk through this session's changes with
`show_code`, or with `review`, step through the uncommitted diff as a code review flagging risks.
A read-back transcript shows the expanded prompt.

`/btw` runs a one-shot forked query that never enters the conversation (`Session.btw()`).

**Second opinion** (an app extra, docs/foundation-plan.md's multi-model features): another agent reviews a session's
plan or its changes, read-only, and the answer shows in the same note as /codex-review (tag "Second opinion ·
<agent>", progress, model and time, Copy). Any engine reviews any other that is signed in: a Claude session asks
Codex or Antigravity, a Codex session Claude or Antigravity, an Antigravity session Claude or Codex (with more than
one, the note asks which first). Two ways in: the plan box's **Second opinion** key (next to Expand plan; it sends
`OPINION_EVENT` to the pane), and `/second-opinion [codex|antigravity|claude] [base <branch>|commit <sha>|what to look
for]` for the changes (the same scopes as /codex-review). Main's `secondOpinion` IPC (`initOpinions()` in
`src/main/opinions.ts`) collects the changes like /codex-review and runs `askOpinion()` (`src/core/opinion.ts`): Claude
with only Read, Grep and Glob on the account the session uses (a Claude account when the session is another agent),
Codex in a read-only sandbox that never asks (on the changes, its own review mode), Antigravity in plan mode where
reads and read-only shell lines (`readOnlyCommand()`: listings, reading files, git status / diff / log / show) are
allowed and anything else is refused. The words are `planPrompt()` / `changesPrompt()`. **Send to <agent>** gives it
to the session's own agent to check point by point; on a plan still waiting for approval it is "No, keep planning"
with the review as the feedback. Nothing reaches the conversation until Send. Demo runs answer with a fixed review
(screenshot view `second-opinion`). Real check: `npx tsx scripts/check-opinion.ts [claude|codex|antigravity]` (a
planted flaw each reviewer must name without changing a file).

`/race [agent] [agent] <prompt>` gives two agents the same prompt in two worktrees (docs/systems/orchestration.md).

**Shared playbooks**: Codex and Antigravity do not know Claude Code's skills and custom commands, so the app offers them
there. `playbooksFor()` (`src/main/playbooks.ts`) reads `skills/*/SKILL.md` and `commands/*.md` in `~/.claude` and the
session folder's `.claude` (the project's wins), at most every 30 s. The engines add them to the `/` menu marked
`shared` (`sharedCommands()`); one whose name the agent already uses is listed as `/claude:<name>`, and the app's own
commands win over both. On send, `sharedPrompt()` puts the text in the message with `$ARGUMENTS` and `$1` to `$9` filled
in; the transcript shows the command as typed, also after a resume (`shownCall()`). A command's `!` shell lines are not
run by the app.

`/ask <codex|agy|claude> <question>` asks another agent a question about the folder through the same read-only turn
and note (tag "/ask · Agent"); Send to session puts both in the conversation (docs/systems/orchestration.md).
The plan box's **Critique & revise** key and the Changes tab's CRITIQUE run the same review in a loop until the
reviewer has nothing blocking (docs/systems/orchestration.md, Multi-brain workflows).

`/codex-review [base <branch>|commit <sha>|what to look for]` (the app's own, labelled `APP_NAME`; not
Claude Code's `/review`, which still passes through) asks Codex (GPT, the OpenAI Codex CLI on PATH with its own
`codex login`, so a ChatGPT plan pays) for a second opinion. Main's `secondOpinion` IPC (by Codex, on the changes; `initOpinions()` in `src/main/opinions.ts`) runs `codexReview()`
(`src/core/codex.ts`): a `codex app-server` process in the session's folder, a throwaway thread in a read-only
sandbox that never asks for approval, and Codex's own reviewer (`review/start` with custom instructions). Main
collects the change set with git first (`parseReview()`, `reviewGitArgs()`: no arguments = `git diff HEAD` plus the
whole repo's untracked file names (`UNTRACKED_GIT_ARGS`), or the staged diff in a repo with no commits (`hasHead()`);
`base <branch>` = `<branch>...HEAD`; `commit <sha>` = `git show` against the first parent (merges); other text = the
uncommitted changes with it as the focus; never ext-diff or textconv programs) and puts it in the instructions
(`reviewInstructions()`; past 150k characters it is cut, the review is marked partial and the files past the cut
are listed). Deliberate: on Windows Codex's sandbox often cannot start git (a per-user Git install), and a review
then spends minutes decoding `.git` objects by hand (528 s against 302 s for the same review). Nothing to review,
no repo or no git: the note says so. A review takes minutes: Codex reads files for context. Progress lines (the command
Codex just ran) arrive as `codexProgress`. The review shows in the /btw note (tag `/codex-review`, then model and
time): Esc cancels a running review (`secondOpinionCancel` kills the process) or dismisses it, Copy, and
**Send to Claude**, which sends the review as a prompt asking Claude to check each finding and fix the real ones.
Demo runs answer with a fixed review and never start Codex (screenshot view `codex-review` opens it on the focused
session). Codex not installed: the note says how to install it. Codex is found on PATH only, never in the session
folder (`findCodex()`; `QUILL_CODEX` names it; npm's `codex.cmd` runs through a shell), and started in its own
folder (Windows resolves bare names in the current folder first). Esc, closing the session, the pane leaving the
kept set (`KEEP_MOUNTED`) or quitting the app stops a running review; the process tree is ended with taskkill /T in
the background (1.5-3.5 s), synchronously only on quit (`closeAllCodex()`).
Smoke test of the protocol: `npx tsx scripts/check-codex.ts [folder]` (spends a little ChatGPT-plan usage).

## Dialogs (Dialogs.tsx, CLI 2.1.325 parity)
Each is a `.cbox` in place of the prompt (App's `dialog` state, `renderDialog()`), like `ModelPicker`: a rule
and title in the dialog's theme colour, `❯` rows in the suggestion colour, dim key hints in the CLI's words.
The result line prints under the typed command (`dialogDone()` -> `note`), as the CLI prints it.

| Command | Dialog | Data / writes |
|---|---|---|
| `/status` `/config` `/usage` (`/cost`) `/stats` | `SettingsDialog`, tabs Status · Config · Usage · Stats (permission mauve) | `statusInfo` IPC (local only, answers at once: setting sources, `configRows()` (the CLI's /config list, see "Config tab" below), and the account this session last reported), then `statusAccount` IPC (`accountInfo()` of the live process, never a token; fills in the Status rows and, if you haven't changed a row yet, the plan-dependent Config defaults); `configSet` writes one row; Usage from `State.limits` and `costUsd`; Stats from `usageStats` IPC (`src/main/stats.ts`: every `~/.claude/projects` transcript and sub-agent transcript, read-only, capped in files / bytes / 45 s, cached 10 min; scanned in a worker thread, `src/main/stats-worker.ts`, or on the main thread yielding every ~8 ms if the worker can't start; fixed `demoStats()` in demo and screenshot runs) |
| `/help` | `HelpDialog`, tabs General · Commands · Custom commands (professionalBlue) | built-in vs custom from `SlashCommand.builtin`; General shows `ShortcutsGrid` |
| `/permissions` | `PermissionsDialog`, tabs Recently blocked · Allow · Ask · Deny · Auto mode · Workspace | `permRules` / `permEdit` IPC: rules per settings file; add asks which file, delete asks first; Workspace adds (`addDir`) or removes (`removeDir`, session dirs only). Never writes in demo runs (`editSettings()`). Recently blocked lists `State.blocked` (this session's auto-mode refusals, from SDK `permission_denied`) read-only; Auto mode: see below |
| `/add-dir [path]` | `AddDirDialog` | `addDir(id, path, 'check' / 'remember')`: remember saves `permissions.additionalDirectories` in the project's settings.local.json |
| `/context` | none: `Session.showContext()` pushes a `cmd` entry with `ctx`, drawn by `ContextGridView` | `getContextUsage()`; `/context all` goes to Claude Code as typed |
| `/mcp` | `McpDialog` 'Manage MCP servers', grouped by scope; Enter opens a server (Reconnect / Enable / Disable / Authenticate) | `mcpRefresh`, `mcpAction` |
| `/tasks` | `TasksDialog` 'Background' | Enter opens the task / agent view; `x` stops a shell |
| `/resume` | `ResumePane` 'Resume session' (bottom pane) | `listSessions`; ctrl+a all projects, ctrl+w worktrees, ctrl+b this branch; ctrl+r 'Rename session:' (`renameSession` IPC: the SDK's `renameSession()`, the CLI's custom-title line; not in demo runs); space the preview (`sessionPreview`: `getSessionMessages()`, your prompts / Claude's text / tool names, then `<ago> · N messages · branch` and 'Enter to resume · Esc to cancel'); ctrl+e archive / unarchive the selected row (`archiveSession` IPC writes the CLI's `<project dir>/<session id>/archived.json`, `{archived, at, by: 'cli'}`; nothing written in demo runs; a failed write puts the row back and shows 'Couldn't archive the session. Try again.'); archived rows are hidden ('Archived sessions are hidden.') until ctrl+s 'show archived' / 'hide archived' (in the footer only while some are archived), and read ' · archived'; a prompt typed after the archive time (the transcript's head and tail are read for one) un-archives, as in the CLI; ctrl+r 'Rename session:' (`renameSession` IPC: the SDK's `renameSession()`, the CLI's custom-title line; not in demo runs); space the preview (`sessionPreview`: `getSessionMessages()`, your prompts / Claude's text / tool names, then `<ago> · N messages · branch` and 'Enter to resume · Esc to cancel') |
| `/memory` | `MemoryDialog` | toggles on top (`memoryToggles` / `setMemoryToggle`: Auto-memory = `autoMemoryEnabled`, Auto-dream = `autoDreamEnabled` only when the cached `tengu_onyx_plover` flag offers it, both in `~/.claude/settings.json`; `CLAUDE_CODE_DISABLE_AUTO_MEMORY` locks it); then `sessionInfo` memory files; opens one, or the auto-memory folder |
| `/effort` (no argument) | `EffortDialog` slider | Enter saves `effortLevel` (`setDefaultEffort`, not in demo runs); `s` this session only |
| `/export` (no argument) | `ExportDialog` | `transcriptText` for the clipboard, `exportTranscript` to save |
| `/copy` when the reply has code blocks | `CopyPicker`: Full response, each block, 'Always copy full response' | clipboard; 'Always' sets Claude Code's `copyFullResponse` in `~/.claude.json` (`copyFullResponse` IPC; later `/copy` skips the picker); `w` writes the row to `<temp>/claude/response.md` / `copy.<lang>` (`writeCopy`; nothing written in demo runs) |
| `/hooks` | `HooksDialog`, read-only: 'Hooks' (N hooks on M events, each event's hooks `[User] command · matcher · type`, `[Plugin] command · plugin · matcher · type`, 'All events'), 'Hook events' (all 33 with counts), an event's matchers, its hooks ('Plugin Hooks (name)'), one hook (source, Plugin:, command, the CLI's where-to-change line per source) | `hooksInfo` IPC: the `hooks` key of user / project / local settings, managed settings (`[policySettings]`; `allowManagedHooksOnly` hides the rest) and each enabled plugin's hooks.json (in its `hooks` folder) (`enabledPlugins` of every layer, install path from `~/.claude/plugins/installed_plugins.json`); event names and texts from the CLI (`HOOK_EVENTS`) |

Stats (claude.exe 2.1.325): Overview (52-week heatmap in #da7756, All time / Last 7 days / Last 30 days on `r`,
Favorite model, Total tokens, Sessions, Longest session, Active days n/total, Longest / Current streak, Most active
day, the token split, one random comparison) and Models (the Tokens per Day chart: the last 52 days with tokens,
fewer stretched to fill, one line for each of the top three models in the theme's suggestion / success / warning,
eight rows, two to four dates, the legend; then share, in / out, cache per model), Left / Right below the header.
ctrl+s (below the header) copies the tab as a picture, as the CLI does: the CLI's copy text (`copyLines()`: the
Overview's heatmap and two-column facts, or the Models chart, favourite, total and top three, a gray '/stats' at the
end) drawn as its ansiToPng draws it (`linesToPng()`: 24 x 48 px cells, #1e1e1e, rounded corners) and put on the
clipboard (`copyImage` IPC); the footer adds 'copying…', then 'copied!' or 'copy failed' for 2 s. `dailyTokens` per
range (`src/main/stats.ts`) is the CLI's dailyModelTokens (all four token kinds per model per day). Dates are UTC days as in the CLI; a huge transcript line (over 64 KB) is not JSON-parsed (its fields are read
from the text and it takes the previous line's time).

Config tab (CLI 2.1.325 `eht()`): the CLI's settings in its order, built in main by `configRows()` from the settings
layers, `~/.claude.json` and Claude Code's cached GrowthBook flags (rows the CLI gates on a flag or on a setting from
another layer are left out the same way). Search box first (typing filters by id, label or enum option; Enter / Down
to the list, Up to the tabs, Esc clears then leaves); in the list Enter / Space changes: booleans toggle (true / false),
enums cycle (`‹ value ›` on the cursor row, Left / Right step), time format opens a picker, Theme / Model / Output style
/ Language / Auto-update channel open their pickers ('Switch to Stable Channel' when on latest). `configWrite()` puts
each value where the CLI does: `~/.claude/settings.json` (the CLI's `j()` / `F()`), the project's settings.local.json
(Show tips, Reduce motion, Output style) or `~/.claude.json` (gitignore, /copy picker, copy on select, agents view,
PR footer, external editor, IDE, Chrome, workflow size). Thinking also switches the live session. Esc prints the CLI's
summary (its change log, then 'Enabled auto-compact', 'Set theme to dark'...) or 'Config dialog dismissed'.

Auto mode tab (`autoModeInfo` / `autoModeEdit` / `autoModeEnvEdit` / `autoModeView`): 'Add a new rule…', then per
section (Soft allow green, Soft deny yellow, Hard deny red) its `[x] Built-in rules · N` row and its rules from
`autoMode` in user and managed settings, then the Environment document. Built-in rules come from `claude auto-mode
defaults` (run once). Add picks a section ('What kind of rule is this?'), then the rule text; a rule opens Rule details
(Edit / Delete / Cancel; managed rules read-only); a built-ins row lists them and switches them off or on (the
`$defaults` entry); the environment opens in the external editor (waiting for it) and saves `autoMode.environment`.
All writes go to `~/.claude/settings.json`, never in demo runs.

Not copied (yet): Stats' four-at-a-time model scrolling (every model is listed), approving / retrying rows in
Recently blocked, `/copy`'s blockquote rows and its 'Also written to' file on every copy, `/hooks`' session
hooks (registered in memory by a running Claude, not readable here), and these /config rows whose gates are internal
to Claude Code (account, IDE, terminal or remote state): Fast mode, Artifacts, Show Clawd carrying files, Diff tool,
Auto-install IDE extension, Teammate mode, Remote Control, push notification toggles, Default view, Messages from your
other sessions, cloud-session and synced-memory rows, plugin options, custom API key. The app's Claude
sessions run the listed hooks (`hooks: true` in `addLane()`); its one-shot side calls pass `disableAllHooks`.

Screenshot views (`?view=`): status, config, usage, help, permissions, mcp, tasks, resume, effort, export,
add-dir, thinking, hooks, copy (`DIALOG_VIEWS` in Pane.tsx).

## Compact: the wrap-up (ADR 0049)

The Compact keys (`CompactKey`, Details, the palette) do not send `/compact`. They call the `wrapup` IPC, which runs the session's `Wrapup` (`src/core/wrapup.ts`), or sends the bare `/compact` where the session's turn ends are watched (`completionWatched()` in `src/main/index.ts`):

1. `press()` looks at the session again (`allowed`) and sends `HANDOFF` with `Engine.send`'s `turn` option. Busy, or a box waiting: the engine queues it.
2. The engine's `OwnTurn` keeps it apart in the queue (`takeQueued()`, `Session.drain()`) and reports that turn alone: `turnStarted`, `turnEnded` with ok, stopped or failed, `turnDropped` when it never became one, `reset` when its conversation is gone.
3. `reduceWrapup()` answers a note that ended well with `compactCommand()`, sent the same way, ahead of the queue. For it, ok means that the engine saw the conversation compacted (Claude's `compact_boundary`, Codex's `contextCompaction` item, a smaller `usage_update` from agy).
4. `stopTurn()` calls `Wrapup.stop()` before `interrupt()`; the queued row's Cancel calls `cancel()` (`wrapupCancel` IPC). A rewind, `/clear`, a load and `dispose()` reach it through `OwnTurn.forget()`: a new path that drops a conversation must call that, or Compact stays off.

What Stop does to a running compaction: Claude Code and Codex end it, and the conversation stays as it was (both seen in a real run). Antigravity gets `session/cancel`, as for its own `/compact` (tests only).

`HANDOFF` in plan mode is sent without the ask for a plan, and raises no plan box. Tests: `tests/wrapup.test.ts` (the reducer), `tests/wrapup-engines.test.ts` (the three engines against stand-ins). Real check: `npx tsx scripts/check-wrapup.ts claude|codex`.

## Key symbols
- `src/core/wrapup.ts`: `HANDOFF`, `KEEP`, `compactCommand()`, `reduceWrapup()`, `statusLine()`, `endNote()`, `Wrapup`, `WrapupWire`
- `src/core/ownturn.ts`: `OwnTurn`, `TurnEvent`
- `src/renderer/src/Commands.tsx`: `LOCAL`, `TERMINAL_ONLY`, `mergeCommands()`, `matchCommands()`, `slashRows()`, `recentCommands()`, `noteCommand()`, `pinnedCommands()`, `togglePin()`, `findCommand()`, `SlashMenu`, `runLocalCommand()`, `parseCommand()`, `CommandCtx`, `DialogReq`, `ModelPicker`, `resumeCommand()`, `effectiveEffort()`
- `src/renderer/src/commandGroups.ts`: `byGroup()`, `groupHeads()`, `withCommand()`
- `src/core/commandsource.ts`: `sourceOf()`, `folderOnly()`
- `src/renderer/src/Composer.tsx`: `showRows()`, `slashKey()`, `takeSlash()`, `takeBrowsed()`
- `src/renderer/src/common.ts`: `browseCommands()`, `BROWSE_EVENT`
- `src/renderer/src/Dialogs.tsx`: `SettingsDialog`, `HelpDialog`, `ShortcutsGrid`, `PermissionsDialog`, `AddDirDialog`, `ContextGridView`, `McpDialog`, `TasksDialog`, `ResumePane`, `MemoryDialog`, `EffortDialog`, `ExportDialog`, `CopyPicker`, `ThinkingDialog`, `HooksDialog`, `HOOK_EVENTS`, `cfgKind()`, `CFG_COMPARE`, `amItems()`, `hookWhere()`
- `src/main/ipc-settings.ts`: `editSettings()`, `editJson()`, `settingsLayers()`, `configRows()`, `configWrite()`, `ConfigRow`, `StatusInfo`, `PermRules`, and the IPC channels statusInfo, statusAccount, configSet, outputStyles, permRules, permEdit, removeDir
- `src/main/ipc-automode.ts`: `AutoModeInfo`, `autoBuiltins()`, `autoWrite()`, `MemoryToggles`, and the IPC channels autoModeInfo, autoModeEdit, autoModeEnvEdit, autoModeView, memoryToggles, setMemoryToggle
- `src/main/ipc-plans.ts`: `planFile()`, `HookRow`, and the IPC channels setDefaultEffort, planInfo, openPlan, hooksInfo, copyFullResponse, writeCopy
- `src/main/ipc-session.ts`: the IPC channels showContext, transcriptText
- `src/main/ipc-servers.ts`: `PreviewRow`, and the IPC channels renameSession, sessionPreview
- `src/core/session.ts`: `local()`, `loadCommands()`, `commandOutput()`, `commandFromTranscript()`, `btw()`, `MODEL_ALIASES`
- `src/renderer/src/Tasks.tsx`: `tasksText()`, `mcpText()`, `ConnectorsSection` (for `/tasks` and `/mcp`)

## Traps
- A local command wins over Claude Code's command of the same name (and its aliases).
- Descriptions and argument hints copy Claude Code's text; keep them in sync with the CLI.
- Adding a local command: add it to `LOCAL`, handle it in `runLocalCommand()` (or `local()` if it
  only changes session state), and make sure it never reaches the model.

## Verify
- `npx tsc`, `npx electron-vite build`; `bash scripts/shots.sh <dir> main` for the menu look.
- Real check: type the command in a scratch session; nothing should spend a model turn unless it
  is a Claude Code command.

## / menu, terminal parity (2026-11-14)
`SlashMenu` shows `❯` on the picked row in the suggestion colour and the typed letters of each name bold (brighter).

## / sheet (design D, 2026-11-15)
The menu floats by the prompt over the transcript (`.sc-sheet`), so the prompt and footer never move. It is in the top layer (`popover`, a child of `.composer`):
`useSheetPlace()` keeps it inside the app window, above the prompt up to a little over half the window's height, or below it when under `SHEET_ROOM` fits above and more fits below.
It follows the prompt when something around it scrolls or resizes, and scrolls inside itself, the picked row always in view. Rows: `❯ /name <args>`, the description, and a label for where the command comes from;
the picked row is tinted and shows `enter`. A foot line reads `↑↓ to move · tab to complete · enter to run · ctrl+shift+p to pin ·
esc to close`; the keys are unchanged (Composer's Autocomplete bindings).
- Recent: the last 3 commands run in this session (`noteCommand()` on submit, by name or alias, stored as the
  canonical name) that match what is typed come first under 'Recent', then, past a hairline, the other matches. A name or
  alias typed in full is picked over Recent, and over a row moved to (`slashRows()`, `exact`). Kept per session in memory and in localStorage
  (`quill.recentCommands`, last 40 sessions, try/catch: a per-machine convenience).
- Groups (ADR 0050): with nothing typed, the rest is ordered by `byGroup()` and headed by `groupHeads()` (`commandGroups.ts`), from each row's source. A heading is never a stop for the arrows. A row shows its source
  only while something is typed, or under Pinned and Recent, in both forms. A new source goes into `GROUPS`, or it lands under 'Other'. The `skill` group reads 'Other skills' beside your, project, plugin or Claude Code's skills, else 'Skills'.
- With nothing typed only a pinned or recent row is picked at once; else none is (`at` -1), and Enter and Tab do nothing until an arrow or a letter. Do not preselect a row of a group: '/' and Enter would run it.
- Source labels (`sourceOf()` in `src/core/commandsource.ts`): SlashCommand only marks built-ins, so the rest is read from what
  Claude Code's `formatDescriptionWithSource()` appends to the description: ' (user)', ' (project)' (also
  'project, gitignored'), ' (managed)', ' (plugin)' or a leading '(Plugin name) ', ' (dynamic workflow)' (shown as
  workflow); MCP prompts by their `mcp__` name or '(MCP)'; a `plugin:name` command as plugin; anything else not
  built-in (bundled skills) as skill. Codex's skills carry ' (skill)', written by its engine; what Antigravity lists itself reads Antigravity, as it does not say which are skills. The label replaces the suffix in the shown text (`Cmd.blurb`); the full
  description is the row's tooltip. The commands the app runs in the CLI's place read built-in; those the CLI does not have (`own` in `LOCAL`) read `APP_NAME`.
- Pinned (design 2-A, 2026-11-15; app state the CLI does not have): a 'Pinned' group above Recent, the pinned commands
  that match what is typed, in pin order. Ctrl+Shift+P on the picked row pins / unpins it (not Ctrl+P: the rail
  filter; not Alt+P: the model picker), or the pin button at the row's end (on hover; always shown on pinned rows).
  Kept for every session in localStorage (`quill.pinnedCommands`, try/catch: per machine). `pinnedCommands()`,
  `togglePin()`, `pinRow` in `Composer`. Revert: drop the `pinned` argument of `slashRows()` and the `onPin` prop.
- Argument hint: once a command is chosen (the draft is `/name ` with nothing after it, as Tab leaves it), its
  `argumentHint` shows as grey text after the caret (`ghost` in `Composer`, drawn in the token backdrop), as the CLI
  does; commands without one show nothing.
- Screenshot views `slash-pinned` ('/' typed, three pins, one recent) and `slash-hint` ('/code-review ' typed).
- Browsing (ADR 0050): `browseCommands(laneId?)` (the Skills key in `Foot`, the palette) reaches `App`, which brings that session's window and Chat tab forward, then `PaneApi.browse()` and the Composer's
  `browseRef`. `slash.browse` holds what its search field (`.sc-find`) has; same keys (`slashKey()`), rows of two lines, what it does over `/name <args>`. It stands in the middle of the windows over a scrim (`.sc-scrim`), at most 760 by 600px.
  Enter, Tab or a click is `takeBrowsed()`: `withCommand()` puts `/name ` before the draft, in place of a command or alias the session knows; a path or any other slash word stays. A draft of only '/' counts as empty, and a line break right after a replaced command becomes a space. Nothing is sent.
- What closes either form: Esc, the keyboard going elsewhere, a modal (`useNoModal()`: the top layer is above it), another tab, a move of the windows, focus mode (the layout effect on `browseRef` in `Pane`); browsing also the key again and a press on the scrim.
  A pick is refused when its window no longer has the keyboard (`mayPick()`).
- Screenshot views `slash-grid` ('/' typed in the first of four windows), `skills` and `skills-grid` (browsing, in one window and in four). Real input: `npx tsx scripts/perf/probe-skills.ts`.
- Screenshot view `slash`: the Reach session's prompt free, a command list from every source (`seedDemo()`), Recent
  seeded with /compact and /context, and '/co' typed.

## In a Codex or Antigravity session

`mergeCommands()` and `runLocalCommand()` take the session's `State.engine`: such a session leaves `CLAUDE_ONLY`
(Commands.tsx) out of the menu and answers them with a note. /memory and /mcp are the app's there too (the agent's own
files, read-only servers: [accounts-and-limits](accounts-and-limits.md)). /add-dir works on Codex, for the session
(`writableRoots`, from its next turn); Antigravity has no such thing in the app. In Codex its own entries come from the engine
(`CodexEngine.loadCommands()`): /compact and Codex's skills (skills/list); `/skill-name` sends a skill input. /clear,
/model, /effort and a read-only /hooks (Codex's hooks/list) are answered by the engine (ADR 0028).

A typed /compact on Codex (`CodexEngine.compact()`) is answered at once and runs in a turn of Codex's own (turn/started, a contextCompaction item, turn/completed); the session is not busy meanwhile, only `State.compacting`, and Codex refuses a message until it is done.

Antigravity's /compact (`AcpEngine.compact()`) runs agy's own, which rewrites the conversation in place (seen in
1.6.3). An agy without one is asked for a summary on a read-only copy, and the next message starts a new conversation
from that; the session keeps the old conversation's id until then, so a restart in between loses nothing. The chat stays
in both, under 'Conversation compacted'. A compaction that fails leaves the conversation alone.

Messages queued behind a turn go together, a slash command by itself (`takeQueued()`).
