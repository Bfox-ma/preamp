# Chat transcript

How the chat renders a conversation with terminal Claude Code's words, keys and behaviour (ADR 0001), drawn as a
document (ADR 0026; "The plate look" below).

## How it works

1. `Session.handle()` turns each SDK message into `Entry` items on `State.entries`: `user`,
   `assistant` (streams in place), `tools` (one entry groups consecutive `ToolCall`s), `perm`,
   `turn` (the `✻ Worked for ...` line), `info`, `error`, `shell` (`!` commands), `cmd` (slash
   command output).
2. Each tool call gets its CLI label and argument from `cliTool()` when it starts
   (`Update(src/x.ts)`, `Bash(npm test)`), and its `⎿` result from `toolResult()` when it ends
   (`Read 142 lines`, numbered edit hunks, first lines of shell output, `Done (...)` for agents).
3. Main sends only changed entries (`patch()` keyed by `sig()`); the renderer merges them by index
   (`applyWire()`, one update per frame). Main remembers what it sent for recently shown sessions too,
   so switching back is a small diff, and the last few panes stay mounted hidden, so it shows at once
   (docs/architecture.md, The wire and The renderer side of the wire).
4. The pane lays the entries out as the fullscreen CLI does with `groupEntries()`
   (`src/core/groups.ts`): collapsible calls gather into one dim line, 'Read 2 files, ran 3 shell
   commands' (`GroupRow`); everything else draws through `EntryView` / `CallView`. `ToolRow` and
   `ToolOutput` draw the instrument row (`CallHead`: lamp, KIND, argument, duration) with the output under it; collapsed output shows the first
   lines plus `… +N lines (ctrl+o to expand)`. Ctrl+O (transcript mode, [composer-and-keys](composer-and-keys.md))
   shows every entry ungrouped with full output. The rows are one memoised component (`Transcript`), so the
   pane's own state (scroll fades, the sticky prompt, the footer) and typing in the prompt never re-render them.
   Output folds by screen rows at the column width one `ColsProbe` per pane measures (a zero-height tool row at
   the end of the transcript, one ResizeObserver) and hands every row through `ColsCtx`; rows outside a pane's
   transcript (agent and run views) measure themselves (`useCols`).
   Rows off screen skip style, layout and paint (`content-visibility: auto` on `.transcript.tx-rows > …`, each
   keeping its last rendered height), so a long transcript costs little to append to or restyle.
   Tail first: when more than `TAIL_JUMP` rows land at once (a resume, a pane's first show), `Transcript` mounts
   only the last `TAIL_FIRST` in that frame and the rest on the next task, then calls the pane's `onFill`, which
   re-pins to the bottom (or the 'Since you left' line) and measures the pinned prompt.
5. A new file (Write) reads 'Wrote **N** lines to **path**' with its first 10 lines highlighted
   for the file's language, no line numbers (`ToolResult.wrote`, `WrotePreview` in `Transcript.tsx`).
6. A prompt over 10,000 characters shows its first and last 2,500 with a subtle rule titled
   '(N lines hidden)' between them (`LongPrompt` in `Transcript.tsx`), as the CLI's user row does.

## The plate look (ADR 0026)

On this fork ([ADR 0039](../decisions/0039-calm-chrome.md)) silkscreen labels are sentence case at 12px and nothing reads down a gutter. [ADR 0040](../decisions/0040-calm-conversation.md)
changes how the rows below look: prompts are bubbles at the right, tool rows and groups have no box, output starts under the tool's name, a file path keeps to one line; [ADR 0045](../decisions/0045-text-tones-by-contrast.md) sets the inks and sizes (replies 15px / 1.6, prompts 400 15px / 1.55, bold 500, code and diffs 13px). [custom-look](../custom-look.md) has the details.

The look is one commented block at the end of `src/renderer/src/styles.css` ("chat plate") plus this markup:
- **Prompt** (`EntryView` user, `.you-turn`): `.you-head` = silkscreen YOU, the send time (`TimeRo`, Turn times on),
  a machined rule; then the prompt in the UI font (500 15px). The `❯` stays in the DOM, hidden. `!` and slash
  command echoes keep their glyph as quiet mono lines. The pinned prompt reads YOU and the live step as a kind label.
   A prompt another session sent is an `AgentCommsCard`, and the pin reads its sender instead (docs/systems/orchestration.md).
- **Reply**: prose in the UI font (14.5px / 1.62), bold 600, lists with an en dash, headings 15-17px, inline code
  in the row mono and the code colour, code blocks in a well (language label top right, Copy on hover), tables
  as the CLI's box grid in the mono, no bullet.
- **Tool row** (`CallHead` in `ui.tsx`, used by `ToolRow`, `AskingRow`, `WorkflowCallRow`, `AgentsBlock`,
  `DraftRow`, `AgentRow`, the agent and task views): a 12px lamp column (`callLamp()`: working blinks, done,
  error, waiting), the tool name as a 9px silkscreen kind label (min 60px; an MCP tool's server is the kind), the
  argument in 12.5px mono, the duration (`ToolCall.ms`, set in `settleCall()`; `callTime()`) as a readout. Output
  starts under the argument (`--r8-out`, 90px; the `ColsProbe` row takes the same padding); body lines go in a
  `.cli-well`; a failed call's first line is red. A call waiting on its box reads 'Waiting for permission…' on the
  right in the needs-you text.
- **Group strip** (`GroupRow`): `.cli-strip` = lamp (working while active, error when the last shell call failed
  or a call errored mid-turn, else done), chevron, one `.cli-strip-cell` per `Cell` (`cells()`: the same counts
  and order as `summary()`; a cell gets an error / working lamp of its own), then the summed duration or the live
  elapsed time. Notes, the cut command, the error well and the hint hang under it past the lamp. Open, the calls
  hang off a short groove (`.cli-group-calls`).
- **Turn line**: the verb as a silkscreen label and the time as a readout ('BAKED 41s'; 'for' is hidden, the line's
  aria-label has the CLI's words). **Working line**: verb in `--work`, time and tokens as readouts, no brackets.
- **Permission box** (`.cbox.dlg` in a pane): a raised plate with the needs-you top edge, question and options in the
  UI font, the selected option a neutral fill (no `❯`), the CLI's '(shift+tab)' / '(esc)' hints drawn as key caps
  (`hintKey()` in `Prompts.tsx`). Diffs there and in the transcript share the diff well.
- **Draft card** hangs under its row's argument on a raised plate; the agents tree and the prompt card's text are in
  the UI font. Dense mode keeps all of it at a smaller size and half the gaps.

## Collapsed groups (fullscreen CLI rules)

- **Who joins** (`foldOf()` in `src/core/tools.ts`, set on `ToolCall.fold` when the call starts):
  Read (unique paths), Grep / Glob (search), LS, every Bash and PowerShell call (Bash read / search /
  list commands count as such, `shellKind()`), MCP calls (by server: the init message's server name via `mcpServerLabel()`, 'claude.ai ' dropped,
  so 'Called Claude Docs'; failed MCP calls are not counted), Edit / Write into auto-memory or the
  scratchpad (scratchpad +N -N counted from the call's input, and its path is the active hint). TodoWrite, Task*, ToolSearch join silently (no count).
  Edit, Write, agents, Workflow, WebFetch, Skill, the walkthrough row, the draft row and the rest keep their own row.
- **What ends a group**: assistant text, a call with its own row, a prompt, a `!` command or a slash
  command. Perm, turn, info and error rows inside a run are held and drawn after the group.
- **Pop-outs**: a Bash call whose result carries `bashEditDiff` (auto / bypass modes) leaves the
  group as its own row with the changed files (`BashDiff`, `BashDiffView`); a Todo / Task call that
  failed does too. A full row the auto-mode classifier approved shows 'Allowed by auto mode'.
  `BashDiffView` draws any `bashEditDiff`: skipped prints '(file diff skipped for this git command)';
  a command with a git step that can move the working tree (`treeMoved`: checkout, switch, stash,
  pull, merge, rebase, reset, restore, clean, cherry-pick, revert) hides its hunks behind ctrl+o
  under a dim warning; overflow reads '… N more lines (ctrl+o to expand)'.
- **Wording** (`summary()`): parts in the CLI's order, first one capitalised, numbers bold; git
  steps from the command and its output (`gitOps()`: 'committed 3a90aab', 'pushed to main',
  'created PR #12'), and those calls are not counted as shell commands. Finished groups are a
  strip with a done lamp (ADR 0026; the sentence is the strip's label). The active group (a call running, or the turn going with nothing after it) has a
  blinking bullet, present tense, ' · 12s' after 2 s, a trailing '…' and the dim hint line (last
  file, "pattern" or '$ cmd'). Refusals stay in the group as dim lines ('Blocked by auto mode',
  'Not run · rejected'). Under the summary, in the CLI's order: the cut command, the notes, the
  error of the group's last shell call when that one failed (an earlier failure the later commands
  got past is not shown), then the hint (only with no error). A call that never got its result
  (`ToolCall.cut`: Esc, a turn error, or a transcript that stops) shows `INTERRUPTED_NOTE` dim in
  its row; cut shell and MCP calls leave their counts and read 'no result recorded for N (other)
  call(s)', with the first one's '$ cmd' (2 lines, then '…') under the summary. The active bullet
  turns red once a call in the group errored (quiet memory saves aside).
- **Revealing**: clicking a group (or Enter / Space on it) opens it into its calls; clicking a full row
  toggles just that row's output (`openRows` in the pane; hover background, bottom padding while
  open). A group is open while any of its calls' 'g:' keys is, so it stays open when its first call
  pops out. Full rows are memoised (`CallItem`). The 'Since you left' line breaks groups
  (`groupEntries(entries, busy, breakAt)`).
- **Headers and paths** (`cliTool()`): Bash / PowerShell show at most 2 lines / 160 characters then
  '…' (a comment-only Bash command shows its comment); file paths are relative inside the session
  root, `~` under home, else absolute (`displayPath()`), keeping their own separators.
- Refusal kinds come from the tool_result text, the transcript's `toolDenialKind` /
  `permissionDecision` (`verdictOf()`), or a live `permission_denied` message. 'Allowed by auto
  mode' is a live-only note in the CLI (read once, then dropped), so `load()` drops the 'allowed'
  verdict on replay; it shows for lines a followed transcript streams in. Denial verdicts stay on
  replay.
- Where the CLI is deliberately not copied: ADR 0021.
5. Assistant text is markdown through `Rich` (react-markdown + GFM). Code blocks use `CodeBlock`
   with Shiki (`tokenize()`, theme nord, purple mapped to blue). File links open the preview column through
   the `OpenFile` context. Tokenize results are cached by language + code (LRU, 300 entries / 5M characters;
   `tokenizeCached()` colours a remounted block on its first render). While a reply streams, `Rich` parses
   its finished part (up to `stableCut()`: the last blank line outside a fence before a new top-level block)
   once and re-parses only the growing tail; the whole reply is parsed once more when it ends. A code block
   still changing is tokenized at most every 250 ms.
6. While a turn runs, `Working` shows the CLI's spinner (see "Spinner and the line under it" below).
7. A running shell row has `Running… (12s · timeout 2m)` and under it the dim
   `(ctrl+b to run in background)` (`RunningLine`).
8. Scrolled up after new messages arrived: an inactive rule titled `N new messages` sits above the
   first unseen row (`unseenAt` in `Pane`), and the pill reads `N new messages (ctrl+end) ↓`; scrolled up
   with nothing new it reads `Jump to bottom (ctrl+end) ↓`.

## Work-area view toggles (viewPrefs.ts)

Three per-machine toggles (localStorage, wrapped in try/catch) in `src/renderer/src/viewPrefs.ts`, each a
get / set / toggle plus a `use…()` hook for the View menu. None changes what the transcript says; off, each one is
exactly the earlier look.

- **Now header** (`nowHeader`, on): the pinned prompt (below) carries the turn's step, time and tool count. Off: the prompt
  and the turn index alone.
- **Dense** (`dense`, off; Ctrl+Shift+D): `.cli-dense` on `<html>`: 12px transcript and dock, half-row gaps between
  rows and markdown blocks, narrower gutters. One-line results are not folded (that would leave the CLI).
- **Turn times** (`turnTimes`, on): `.cli-times` on `<html>`: each prompt's heading shows its send time after YOU
  (`.you-time`; before ADR 0026 it ended the row, dim and right-aligned (`.you-at`, same `hm()` text as the hover time, which hides under it). Finished turns keep the CLI's
  own `✻ Baked for 9s` line; nothing else is added.
- Screenshots: `QUILL_VIEW=dense` / `dense-groups` (dense without touching the stored value), `nowbar` /
  `nowbar-idle` (the groups session grown past the window: working / finished).

## Spinner and the line under it (CLI 2.1.325)

- `Working`: `<frame> <Verb>… 12s · ↓ 1.2k tokens · thinking with high effort` (HiFi Round 5, ADR 0023: no
  brackets; elapsed and tokens are readouts in the secondary ink; frame and verb in the working colour; `Tip` under
  it is a silkscreen label). The verb is the
  in-progress task's activeForm (subject fallback; `currentTask()`, `taskVerb()`), else the turn's random
  verb; `Compacting conversation` while `State.compacting`. The arrow is `↑` while `State.streamDir` is
  'up', else `↓`. The brackets show only with tokens, thinking, compaction or past 16 s.
  `thinkingWord()` adds ` with <effort> effort`; `thought for Ns` shows for 2 s after a thinking block
  (after at least 2 s of 'thinking'), then clears.
- The frame is the three-cell Fine wave (`waveLongFrame()`, ADR 0024), drawn as pixel dots (`WaveDots`), on the
  wall clock so it rolls in step with the rail; not the CLI's star.
- An API retry (`State.retry`) replaces the row (`RetryLine`): red `API error` after a flatline of dots (`WAVE_FLAT`) (the error text from
  attempt 3) ` · Retrying in 12s · attempt 2/10`; kinds `stalled` (`Waiting for API response · will
  retry in …`), `auto_mode_unavailable`, `low_priority_waiting`, `rate_limit` (`<Limit> reached`).
- The `⎿` line under it (`SpinnerSub` in `src/renderer/src/Tasks.tsx`), first that applies: during a retry, the overload hint ` If it persists, check
  https://status.claude.com.` from attempt 3; `Next: <subject>` (`nextTask()`: first pending task not
  blocked by an open one); else a tip: `Use /clear …` after 30 min, `Use /btw …` after 30 s until /btw
  is used on this machine (`markBtwUsed()`, localStorage).
- Claude Code gives SDK sessions its task tools (TaskCreate / TaskUpdate / TaskList) only with
  `CLAUDE_CODE_ENABLE_TODO_TOOLS`; main sets it for every session at startup, as the interactive terminal has them.
- The task list lives in Details since 2026-11-24 (`DfTasks`; Ctrl+T opens Details on it); the chat keeps only
  `Next: <subject>` on the working line. `TaskList` (the CLI's glyph list, kept for reference) and `taskItems()`:
  `taskItems()` reads `State.taskList` (TaskCreate / TaskUpdate), else TodoWrite's `State.todos`. `✔` done (struck, dim), `◼` in progress (bold, Claude colour), `◻` open,
  ` › blocked by #a, #b`; over 5 rows: recently completed (30 s) first, then in progress, pending
  (unblocked first), older completed, and ` … +N in progress, N pending, N completed`. With no turn
  running it used to show above the prompt with the header `N tasks (N done, N in progress, N open)`.
- Images a reply names as inline code (png, jpg, gif, webp, svg; `ChatImages`, `imagePaths()`) show under it once
  it has finished: one as a card (design M1: the picture, its size, Open, Copy path), several (up to 6) as a
  gallery (design M2) whose Pick key sends `I pick <name>` (`SEND_EVENT`). Main's `readImageFromChat` reads them
  (images only, 12 MB at most); one that is not there shows nothing.
- Images open in the app's own viewer (`ImageViewerHost` in `ChatImages.tsx`, `VIEW_EVENT`): clicking an image card,
  or Ctrl+clicking an image path in a reply. Fitted to the window; click or 1 for actual size, 0 to fit; Esc or a click
  outside closes; Open in Photos and Copy path on its bar.
- A path in a reply's inline code (a drive path, `~/x`, `./x`, a relative path with a line number; `PathCode` in `Rich.tsx`) is Ctrl+clickable:
  main's `openPathFromChat` answers `preview` for a text file inside the session's folder (the pane opens it in
  Files at the line), opens anything else in its Windows app, and only shows programs and scripts in Explorer.
- Queued messages have the dim header `Waiting to be delivered`.

Resumed conversations are parsed from Claude Code's own transcript `.jsonl` by `Session.load()`,
which uses the same entry model; synthetic lines (`<system-reminder>`, `<task-notification>`,
command wrappers) are filtered by `cleanPrompt()` and the `SYNTHETIC` pattern.

### Loading a saved conversation
Opening one must never freeze main (transcripts reach 100+ MB), so `load()` works in steps and
yields to the event loop every `SLICE_MS` (`slicer()`, `setImmediate`):
1. **At once:** `State.loading = { sessionId, since }` is set and emitted before any file is read.
   Until it clears, `entries` are still the previous conversation's (or none, for a new session):
   the pane draws one dim line, `Resuming <title> · <size>…` (`ResumingLine`; the seconds show after 1 s),
   in place of the transcript, never the start screen. A pick in this session's own picker shows that line
   in the same frame (`openConversation()` in `instant.ts`), before main's push. Main's `loadSession`
   (answers whether this session started loading) and `openSessionIn` return right after starting the
   load; everything else arrives on the wire.
2. **Read:** the file is found with `locateTranscript()` (async, cached), then the SDK's
   `getSessionMessages()` (it builds the conversation's chain) runs alongside one streamed pass of our own,
   `transcriptExtras()` over `eachLine()` (1 MB async reads), for what the SDK drops: times, results,
   verdicts, notices, system lines, steers, API errors, title, follow's queue lines.
3. **First pass, transcript shown:** `ingest()` for every message (sliced), then `State.loading` is
   deleted in the emit that brings the entries in. A rewind point (`plan`) waits for step 4 instead,
   since its cut and compaction note need the finished list.
4. **Second pass, patched in:** sub-agent logs (`agentLogsOf()`, 40 MB budget) are read and replayed
   (`replayAgents()`, sliced), then runs, cut-off calls (`endRunning()`), the follow tail or the
   `Resumed conversation` line, and a final emit. The private `loading` flag holds until here, so
   prompts sent meanwhile queue and go after.
A `reset()` (or another load, or dispose) while it yields bumps `loadGen`, and the old load stops.
The final entries are identical to a single-pass parse: `npx tsx scripts/check-load.ts` proves it on
copies of real transcripts (hashes only) and times first entries, total and the longest event-loop stall.

## Engine parity (2026-11-14, Claude Code 2.1.325)
- Interrupts read `Interrupted · What should Claude do instead?` (`INTERRUPTED_NOTE`) everywhere: the
  turn's line, the transcript's interrupt marker (`ingest()`), a cut call's row and an interrupted agent.
- API errors print Claude Code's own message text (`apiErrorEntry()`): a usage limit as a red `⎿` line,
  anything else as a warning-coloured `● API Error: …` reply line (`Entry` error `api`, cut at 1000
  characters unless Ctrl+O). Read back through the transcript's `isApiErrorMessage` lines
  (`transcriptExtras()` `apiErrors`). A failed turn with no error line says why in the CLI's print-mode
  words (`endNote()`: `Execution error`, `Error: Reached max turns (N)`, `Error: Exceeded USD budget`).
- Transcript attachments become dim `⎿` lines with bold paths (`attachEntry()`, info tone `attach`):
  `Loaded CLAUDE.md`, `Read src/x.ts (120 lines)`, `Listed directory src/`, `Referenced file …`,
  `Referenced … (not read: too large, 2MB)`, `Referenced PDF … (N pages)`, `Read MCP resource …`,
  `Instruction files not loaded: …`. The SDK never streams them, so a live session tails its own transcript
  (Claude Code writes `<sessionId>.jsonl` for SDK sessions too: `tailLive()` / `liveRead()`, every second while a
  turn runs and 10 s after). `liveAttachLine()` walks each attachment's `parentUuid` chain (past other attachments,
  system and meta lines) to the prompt or tool line it hangs off; `attachIndex()` puts the row after that prompt
  (by uuid: the SDK writes the user line under the uuid the app sent) or that call's tool row, after the attachment
  rows already there; no anchor found, at the end. Lines older than the tail's start are skipped (a resumed or
  forked conversation's history, drawn by `load()`), and a reload or restart reads them back through
  `load()` alone (the tail stops on `reset()`, follow and dispose). Memory recall (`recallEntry()`, tone `recall`)
  is live (system/memory_recall) and read back; the live tail skips `relevant_memories` so it is not drawn twice.
- Live system lines: `informational` goes through `sysEntry()` as the transcript does;
  `model_refusal_fallback` is a gold line; transcript `agents_killed` reads `All background agents
  stopped` (red bullet, tone `killed`), `memory_saved` `Saved N memories` (tone `saved`).
- The newest compaction line carries `Earlier messages are saved in <transcript>` under it
  (`markCompactSaved()`, info `sub`; `sig()` in main includes it so the line moves).
- A call whose permission prompt is open keeps its row with a dim `Waiting for permission…` under it
  (`AskingRow` in `Transcript.tsx`). TodoWrite draws no row (Claude Code's tool has no name), unless it failed.
- Tool results (`toolResult()`): bold counts through `ToolResult.bold` (`Read **N** lines`, `Found **N**
  files`, `across **N** files`, `Received **12.3KB** (200 OK)`); sizes in Claude Code's units
  (`fmtBytes()`: `Read image (12.3KB)`, `Read PDF (…)`); `Did N searches in 850ms` / `in 12s`; Skill
  `Successfully loaded skill · N tools allowed · <model>`.
- State for the spinner and footer (drawn elsewhere): `State.taskList` from TaskCreate / TaskUpdate /
  TaskList results (`trackTask()`, live and read back); `State.retry` from system/api_retry (cleared when
  bytes arrive or the turn ends); `State.compacting` from system/status; `State.notices` from
  system/notification (`addNotice()`, gone after `timeout_ms`, default 8 s); `State.streamDir` `up` from
  the request (turn start, status `requesting`, a tool result going back) until the first stream event,
  then `down`.

## The pinned prompt

`StickyPrompt` in `TurnBar.tsx`. The bar is docked: a strip in `.transcript-wrap` above the scroller, which starts under
it. The card and the index hang over the scroller, so opening one never moves the conversation or adds a row to it.

- **Which prompt**: always one, from the first prompt on. Following the bottom it is the latest, even when its row is on
  screen; scrolled up, the last one whose row is at or above the top (`activeTurnIndex()`), and above the first, the first.
  `Pane` finds it with a binary search over the prompt rows, so a scroll reads a few rows, not all. After a jump it stays the
  one you picked until you scroll, also where the end of the conversation kept its row from reaching the top (`jumped`).
- **The bar**: one line, 32px: a lamp, YOU, the prompt, then while it works the running tool and its argument (or
  Thinking), the time and the step meter (a block a call, 12 at most, the running one lit, and the count); for a finished
  turn `1m 32s · 10 tools` (`turnInfo()`); then `4/6`. A click jumps to the prompt. The argument goes under 460px.
- **The card**: resting on the bar for 180 ms shows the whole prompt with Copy, its files and result. It closes 120 ms after
  the pointer leaves, on a scroll of yours, on Esc (which does not interrupt) and when the index opens.
- **The turn index**: `4/6` lists every prompt with its files, a mark on a turn that failed, and the time
  (`userTurnsOf()`). Up / Down / Home / End and Enter pick; Esc, a second press or a press outside closes.
- Alt+Up / Alt+Down step through the prompts (Up goes to the start of the one you are inside first), when no pane lies that way ([composer-and-keys](composer-and-keys.md)).
- Jumps are instant and leave the row `PIN_GAP` (8px) under the top of the transcript.

## Finding, quoting and thinking

- **Ctrl+F** opens `FindBar` over the transcript: Enter / Shift+Enter step, `2 / 9`, Esc closes. It is one search with
  transcript mode's `/` (`search` in `Pane`), so it carries into Ctrl+O and back. Folded tool groups and tool output with a
  hit in them open while the search is on (`findInCalls()`) and fold again after it. A one-letter
  search does not open groups.
- **Quote**: selecting text in the transcript shows a Quote pill (`QuotePill`); a reply has Quote beside Copy. Either puts
  the passage in the prompt as `> ` lines, after any draft (`withQuote()`).
- **Code blocks** show in full; only previews that pass `maxLines` to `CodeBlock` are cut.
- **Diffs**: a fenced ```diff or ```patch block is drawn as the diff rows of a tool call (`DiffBlock`,
  `parseDiffBlock()`); one that does not read as a diff stays code.
- **The Result rule** heads the last reply of every finished turn, with its time and tool count.
- **Thought**: the text of its thinking sits on the reply it led to as one line, `Thought · 4s — <how it starts>`; a click
  opens it, and transcript mode starts with it open. What it thought before tool calls waits for the next reply
  (`ThoughtAcc` in `src/core/thought.ts`, the same on every engine; `Entry.thought`, the last `THOUGHT_CAP`
  characters); a turn that ends without a reply shows none. A conversation read back shows it too, without the time
  where the agent does not keep one.
- **Thinking live**: while it thinks, the working line ends in what about: the last finished sentence
  (`thoughtPreview()`, `State.thinkingPreview`; every engine, and never as rows of its own).
  Codex's models can hand over empty summaries (gpt-6.3 does, even when asked for detailed ones): then only the
  working line shows that it thinks.
- Claude Code hands over empty thinking blocks unless asked, so `startQuery()` asks for summaries
  (the SDK's `setMaxThinkingTokens(null, 'summarized')`). Your own `showThinkingSummaries` setting, either way, wins.

## Key symbols
- `src/renderer/src/TurnBar.tsx`: `StickyPrompt`, `TurnIndex`, `useUserScroll()`
- `src/renderer/src/ChatTools.tsx`: `FindBar`, `QuotePill`
- `src/core/thought.ts`: `ThoughtAcc`, `THOUGHT_CAP`
- `src/core/turns.ts`: `userTurnsOf()`, `turnInfo()`, `activeTurnIndex()`, `PIN_GAP`, `thoughtLine()`, `thoughtPreview()`, `formatQuote()`, `withQuote()`, `findInCalls()`
- `src/core/session.ts`: `handle()`, `addToolCall()`, `settleCall()`, `finishTurn()`, `ingest()`, `load()`, `tailLive()`, `liveRead()`, `trackTask()`, `addNotice()`, `markCompactSaved()`
- `src/core/state.ts`: `Entry`, `ToolCall`, `State` (and its loading field)
- `src/core/transcript.ts`: `transcriptExtras()`, `eachLine()`, `agentLogsOf()`, `slicer()`, `SLICE_MS`, `attachEntry()`, `sysEntry()`, `liveAttachLine()`, `attachIndex()`
- `src/core/lines.ts`: `cleanPrompt()`, `INTERRUPTED_NOTE`
- `src/core/limits.ts`: `apiErrorEntry()`, `endNote()`
- `src/core/tools.ts`: `cliTool()`, `toolResult()`, `ToolResult`, `Hunk`, `pendingEditHunks()`, `editSummary()`, `groupLabel()`, `toolCounts()`, `describeTool()`, `relPath()`, `displayPath()`, `shellHeader()`, `foldOf()`, `shellKind()`, `gitOps()`, `hasBashDiff()`, `Fold`, `BashDiff`
- `src/core/groups.ts`: `groupEntries()`, `summary()`, `cells()`, `Cell`, `Group`, `Item`, `popsOut()`
- `src/renderer/src/ui.tsx`: `CallHead`, `callLamp()`, `callTime()` (the instrument row head)
- `src/core/lines.ts`: `verdictOf()`, `Verdict`
- `src/core/state.ts`: `ToolCall` (its fold, denial and autoAllowed fields)
- `src/renderer/src/Transcript.tsx`: `Transcript`, `EntryView`, `CallView`, `CallItem`, `GroupRow`, `ToolRow`, `ToolOutput`, `ColsProbe`, `ColsCtx`, `useCols()`, `WrotePreview`, `BashDiffView`, `ShellEntry`, `Working`, `RetryLine`, `RunningLine`, `thinkingWord()`, `Bolded`, `AskingRow`
- `src/renderer/src/Tasks.tsx`: `TaskList`, `SpinnerSub`, `taskItems()`, `nextTask()`, `currentTask()`
- `src/renderer/src/Rich.tsx`: `Rich`, `stableCut()`, `CodeBlock`, `OpenFile`
- `src/renderer/src/highlight.ts`: `tokenize()`, `tokenizeCached()`, `langForPath()`
- `src/renderer/src/Prompts.tsx`: `CliDiff`, `rowsFromHunks()` (diffs in rows and boxes)

## Draft cards (ADR 0025)

- The app's `draft` tool (on the same in-process server as `show_code`, `src/core/walkthrough.ts`) takes kind
  (email / message / text), optional to, cc, subject, title, and the body. Its description tells Claude to use it
  for any text meant to be sent or pasted elsewhere and to say one short line in the chat. Allowed without a box
  (`askPermission()`); Claude gets 'Draft shown to the user; they can edit it in place.'
- `addToolCall()` sets `ToolCall.draft` (`draftOf()` in `src/core/draft.ts`) from the input, live and on resume /
  follow alike. `cliTool()` labels it `Draft(<title>)` (`draftTitle()`: Claude's title, else 'email to Dana');
  `toolResult()` returns nothing (the card is the output); `foldOf()` keeps it out of MCP groups.
- `CallView` draws a draft call that did not fail as `DraftRow` (`src/renderer/src/Draft.tsx`): the head, then the
  card: silkscreen 'Email draft' / 'Message draft' / 'Draft' with a rule and 'edited' while it differs from
  Claude's text; To (For on a message) / Cc / Subject fields when Claude filled them; the body, a textarea in
  the UI font in an inset well, sized by CSS `field-sizing: content` (a JS measure taken off screen or in a hidden
  pane came back one line high and cut the email off); Copy (body, the light key), Copy all (with To / Cc / Subject
  lines, `draftText()`), Open in email app (email; `draftMailto()` through the `openMailto` invoke, which main refuses
  for anything but mailto: and answers false when Windows has no mail handler: the card then copies the draft and
  says so).
- Edits live in a module Map by call id for the app session (remounts and pane switches keep them). Every change
  sends the whole text to the session (`draftEdit(laneId, callId, text)`; the pane provides the lane through
  `DraftLane`). `Session.editDraft()` holds it unless it equals what Claude last saw; `send()` puts the held notes
  ahead of the next typed prompt (not slash commands or quiet sends) as `<draft-edit title="...">` blocks
  (`draftNote()`), which the prompt row never shows and `cleanPrompt()` drops on read-back.
- Codex and Antigravity do the same (`DraftEdits`, `draftIn()`): Codex gets the note after the prompt, Antigravity in
  its `<app-context>`; both are dropped on read-back.
- A draft call inside a sub-agent draws as a plain row in the agent view (no card).
- Proof against the real CLI: `npx tsx scripts/check-draft.ts` (Haiku, low effort, about a cent).

## Traps
- Tool names stay Claude Code's own; MCP tools display as `server - tool (MCP)` (`toolName()` in
  `src/renderer/src/ui.tsx`). Do not invent friendlier names. The one exception is the app's own
  `show_code` (`SHOW_CODE_TOOL`), drawn as `Walkthrough(file:lines)` with its note under `⎿`
  ([files-and-editor](files-and-editor.md)); and its `draft` (`DRAFT_TOOL`), drawn as a draft card (below).
- Wording of result lines copies the CLI exactly ("1 line" vs "2 lines", "User rejected update
  to x"). Check the CLI before changing a string.
- `ToolResult` caps bodies and hunks (`BODY_CAP`, `HUNK_CAP` in `src/core/tools.ts`) so huge
  outputs do not flood the wire.
- Entry ids must stay stable per session: React keys and patches depend on them.
- The transcript fills the pane (ADR 0014). Long lines wrap (ADR 0017).
- Transcript rows must stay direct children of the scroller (`Transcript` returns a fragment): the sticky prompt's
  `:scope > .you` rows, jump-to, search and the content-visibility rule all rely on it. A new row type that needs
  the skip goes in the `.transcript.tx-rows > :is(...)` list in `styles.css`.
- Off-screen rows that were never drawn count as 48px until they are (`contain-intrinsic-block-size: auto 48px`):
  `offsetTop` of a row far above the view (jump-to, the recap) is an estimate until those rows render; scroll
  anchoring keeps the view steady as they do.
- Do not set state from an effect that runs on every entries change unless it changed (a no-op setState can still
  run the whole pane once): `measureNow()` compares against refs first.
- CSS for this area uses the `cli-` prefix; generic class names have broken it before.

## Verify
- `npx tsc`, `npx electron-vite build`.
- `bash scripts/shots.sh <dir> main agent groups groups-open` and look at the transcript rows. Demo transcripts are
  built in `seedDemo()` in `src/main/demo.ts`; extend them to show a new row type.
- For parsing changes, resume a real conversation with `npx tsx scripts/smoke-core.ts <folder>`.
- For load-path changes, `npx tsx scripts/check-load.ts <scratchConfigDir> <cwd> <id>[:follow]... --save base.json`
  before and `--compare base.json` after (copies of real transcripts in a scratch `CLAUDE_CONFIG_DIR`, never
  your real `~/.claude`); `--module` times another copy of `session.ts` side by side.

## Terminal parity, build 1 (2026-11-14)
- System lines from the transcript (`sysEntry()` in `transcript.ts`): `turn_duration` is the turn line
  `✻ <verb> for <cliDuration> · done <doneAt>` (verb `turnVerb(uuid)`, Claude Code's string hash over eight
  verbs); `away_summary` is `※ recap: …` (dim italic); `informational` notices are dim `● …` lines
  (`warning` / `suggestion` in the warning colour, `info` hidden as in the CLI); compaction is
  `✻ Conversation compacted (ctrl+o for history)` with a blank row each side. No turn line after an interrupt.
- Narration: a thinking block whose signature decodes to "narration" (`isNarration()` in `tools.ts`) is a reply
  line with a faint ` · summary`.
- Strings: Edit `Added N lines, removed M lines`; empty shell output `(No output)`, interrupted shell output `Interrupted`;
  agent label `Agent` for general-purpose; `Backgrounded agent (↓ to manage · ctrl+o to expand)`; no
  `(ctrl+o to expand)` on transcript rows (fullscreen hides it); prompts start with `❯`.
- Look (until ADR 0026; now see "The plate look"): 13.33px rows at line-height 1.2, one blank row (`1lh`) between rows, weight 400 throughout,
  links blue without underline, fenced code unindented in #81A1C1, running bullet blinks (1.2s).
- Diffs (`CliDiff` in `Prompts.tsx`): context and added rows syntax-coloured from the file's language,
  removed rows dim; a run of N removed lines followed by N added lines pairs up and marks the changed words
  (theme `diffAddedWord` / `diffRemovedWord`).
- Hand-backs and peer messages (user lines with `origin.kind: 'peer'`): a dim `❯ Message from @<name> (ctrl+o to expand)`
  row (`peerEntry()`); the agent's end notice is dropped (`handedBack()`). Turn lines say
  `Waiting for N background agents and N dynamic workflows to finish` while any is still going.
- Own (SDK) sessions write no `turn_duration`, so their turn lines show live only, never after a reload
  (the terminal resuming such a session shows none either).
- Batch after build 5: a running shell row reads `Running… (12s · timeout 2m)` (`RunningLine`; timeout from the
  call's `timeoutMs`); the spinner adds `thinking` / `still thinking` (10 s) / `thinking more` (20 s) /
  `thinking some more` (30 s) / `deep in thought` (45 s), then `thought for Ns` (`State.thinkingAt`,
  `State.thoughtMs`). A numbered item that follows a line of text starts its own list even when it is not 1 (`listBreaks` in `Rich.tsx`: Markdown only lets a list starting at 1 interrupt text, so a list continued under a bold heading ran into one paragraph; `scripts/check-listbreaks.ts`). Markdown tables render as real tables since 2026-11-25 (`DocTable` in `Rich.tsx`: a recessed well, a readout-strip header, zebra rows, wrapping cells; ADR 0026 amendment); before that they were the CLI's box-drawing grid (`BoxTable`, kept, header centred),
  nested ordered lists number 1. / a. / i., task items print `[x]` / `[ ]`.
- A new session opens on the app's own home screen, not Claude Code's header (the app is meant to run other
  models too): see the launcher in [sessions-and-panes](sessions-and-panes.md).
- WebSearch's `Searching: <q>` / `Found N results for "<q>"` progress lines are not drawn: they are the CLI's
  in-process `progress` messages (data `query_update` / `search_results_received`). Its SDK output (2.1.325) maps
  only agent / skill progress, REPL calls, heartbeats, sub-agent retries and Bash / PowerShell progress to the
  stream (`tool_progress`: no query or count), and progress messages are never written to the transcript (no
  `"type":"progress"` line in any `~/.claude/projects` file), so there is nothing to draw them from.
- The wheel moves 3 rows a notch (touchpad pixel scrolling passes through); after a dialog closes the view
  goes back to where you were reading. Prompt jumping is `{` / `}` in transcript mode only.

## Staying at the bottom (fixed 2026-11-25)
The transcript follows new output while `pinned` (Pane.tsx). Its `onScroll` only unpins when the scroll position
moved up (you scrolled); when content grew between the pane's own snap and the scroll event (an image loading, an
agent card, the dock growing) it re-snaps instead. Before, any growth over 40px in that gap read as "you scrolled
up" and following stopped for good.

This fork steps earlier replies down in ink instead of opacity (ADR 0040).
Studio only (designs E2 + E3, 2026-11-27): in each finished turn `Transcript` marks the last reply (`tone="final"`):
a lit RESULT rule with the turn's time and tool count goes before it, and the earlier replies of that turn dim
(`reply-mid`, full again on hover). Only the grouped view; Ctrl+O's full transcript is unchanged.

## Chat renderers (ADR 0027)

Patterns in a reply drawn as racks with controls (`Renderers.tsx`, routed from `Rich.tsx`), one at a time (built as
"Chat renderers 1-11"). The demo has a "Chat renderers demo" session with every pattern in one reply;
`npx tsx scripts/perf/probe-renderers.ts <outDir>` screenshots it.

What each one recognises is `src/core/renderers.ts` (pure, `tests/renderers.test.ts`). Lamps and lit parts use the
Studio tokens (`--hf-silver`, `--work`, `--need`, `--done`, `--warn`), so they follow the look.

- Decision forms (1A): a fenced ```choices block, one question per line as `Question? | Option | Option`. Claude is
  told to write it in its briefing (`RENDERER_NOTE` in main, part of the frozen briefing of new conversations). Drawn
  as a To decide rack: each question a row with its options as buttons and Other... (type your own), a count, and
  Send answers, which queues them as your next message ("1. Usage view: Both").
- Command blocks (2B): a fenced block in a shell language (powershell, bash, sh, cmd, console...) of six lines or
  fewer is a Command rack (a block with a blank to fill in, `git switch <branch>`, stays a plain code block): each line after a $, Run (sends it to the session as a ! shell command, its output going to
  Claude with your next message; RAN shows for a moment, then it can run again) and Copy.
- Server cards (3B): under a finished reply, each local URL it names (localhost / 127.0.0.1, three at most) gets a
  Server rack (`ReplyExtras`): the URL and Open (your browser); whether anything listens on the port (the Servers screen's data,
  `serversOverview`, shared for 5 s), the server's name, the session that started it and its uptime; Logs and Stop.
- Checklist racks (4B): a task list (- [ ] / - [x]) is a Checklist rack: done as dots, [x] / [ ] rows a click ticks
  (for your own tracking, not sent), and Do next on the first open one ("Do this next: ...").
- Commit strip (5B): the short hashes a finished reply names that exist in its session's repo (`commitsInfo` in main,
  git with an 8 s limit) as one Commits rack under it: hash, subject, files and lines added / removed, Diff (the
  commit's stat and patch in a window, `commitDiff`).
- Pull request strip (6B): `#123` and github.com pull / issue links a reply names, looked up with gh in the session's
  folder (`prsInfo`, kept a minute; off in demo runs) as one Pull requests rack: a lamp by state (open green, merged
  violet, closed grey, failing checks rose), number, title, state and checks; a row opens it in the browser.
- file:line fold-open (7B): Alt+click a `path:line` in a reply to fold the lines around it open right there
  (`FileFold`: coloured as in the file preview, the file's name and line down the gutter, the line marked, Open beside the chat); Ctrl+click still
  opens it.
- Table racks (8B): a markdown table is a Table rack (`TableRack` in `Rich.tsx`): click a head to sort by it (again to
  flip); a column that is mostly percentages gets lit dot bars scaled to its largest value, and Bars draws them on the
  columns of measures too (ms, KB, lines, $: `measures()`, in one unit, three rows or more); number columns in mono;
  Copy as CSV and Open wide (the table in a window) at the foot.
- Live mockup pages (9A): a local .html path a reply names (a mockup page, full or inside the project; two at most;
  main's `pageFromChat` says whether it is there) plays live under it
  (`LivePage`: the page in a frame scaled to the chat's width, waves rolling), with Full screen (the page in a window)
  and Browser. The page's CSP allows `frame-src file:` for this.
- Before / after (10B): images a reply names as `x-before.png` and `x-after.png` (also _ . or space before the word)
  are shown side by side (`BeforeAfter` in `ChatImages.tsx`), labelled, or on one another behind a line you drag
  (Slider); a click opens the viewer on one and Tab there flips to the other.
- Named strip (11B): the colours (#rgb, #rrggbb), times of day and open sessions a finished reply names gather in one
  rack under it (`NamedStrip`): swatches (a click copies; three letters that spell a word, #add or #fee, only in
  backticks or CSS), times with am / pm or introduced by the sentence (at 13:06; a bare 1:30 is not one), with how long until or since, sessions with their
  wave (a click opens one). The reply's own text is left as written. App hands the renderers the session list
  (`setChatLanes`).

Drawn from ordinary fenced blocks, once the block is whole (while a reply streams they stay code; `Fenced` in `Rich.tsx`).
Claude is told nothing about them. A block that does not read as its kind stays a plain code block.

- ```svg: the picture, only ever as an `<img>` with a data URL, so nothing in it runs or loads. Preview or Code, a
  dark or checked background, its size, Copy SVG.
- Folder trees: a plain block of three lines or more drawn with ├── └── │ (`parseTree()`). A click on a file opens it
  (the path as drawn, then without the tree's first folder); a dot marks files this session edited (`EditedFiles`).
- ```mermaid: the diagram (`MermaidRack.tsx`), in the colours of its pane, as an `<img>`; mermaid loads with the first one and
  runs with `securityLevel: 'strict'`. Diagram or Source, Copy SVG, Open wide (zoom, fit). Text it cannot read stays code
  with a dim note.
- ```json: a valid object or list over 10 lines and under 200 KB opens as a tree with Tree | Raw in the block's head;
  a click on a name copies its path (`data.items[0].id`).
- ```http: a short request to http://localhost or 127.0.0.1 gets Send. Main sends it (`httpAsk()` in `src/main/httpask.ts`),
  checks the address again, follows no redirect, waits 10 s and keeps 512 KB of the answer: status, time, size, and
  JSON as a tree or the text.

## Context (design M3, 2026-12-10)

What fills the context, measured per request (`src/core/ctxsteps.ts`, `CtxSteps`): each main-conversation request's
usage (input + cache read + cache write) is the context size at that point, so the growth between two requests is the
last reply plus the tool results that came back; that growth is shared over those results by their text length
(exact with one result, a fair split with several) and lands on the call as `ToolCall.ctx`. A live full `Read` (no
offset or limit) of a file whose mtime and size match this session's last full read of it, with no edit of it by the
session in between, is a re-read (`ToolCall.reread`, requests since); a compaction (the context shrinking by 30% or
more) forgets earlier reads. Replayed transcripts get costs but never re-reads (the file then is unknowable).

- In the chat (`CtxLine` in `Transcript.tsx`): a line under a tool row, or under a folded group naming the file, when
  one result added 15k or more (yellow), or was a re-read of 3k or more (rose: "read again in full; unchanged since
  N requests ago"). No line otherwise.
- The Context display (`Context.tsx`, `ContextPanel`): `openContext()` opens it from Details' context readout
  (Studio's CONTEXT figure, the other themes' Context meter), the collapsed Details rail's display or context tile, and
  the prompt's CTX cell; one `ContextHost` in App draws it, beside a readout on the right or above the prompt. It is the Details display's parts: VFD readouts (used, requests
  until auto-compact at the last ten's pace, waste = unused MCP servers + re-reads; on this fork, ADR 0039, plain digits, smooth bars
  and columns, no printed scale, and only what is in the context is named), annunciators (MCP UNUSED and
  RE-READ light rose), LED columns of the context per request on a fixed scale whose top is the auto-compact point
  (the biggest steps lit; requests and time until it compacts at the last ten's pace), what went in since the last
  compaction added up per file or command (`CtxSteps.byLabel()`: reads, re-reads, tokens), LED meters per category
  as a share of what is used, each split: system by its largest tools, MCP per server (one this session never
  called is rose), memory per file (MEMORY.md, a folder's CLAUDE.md as folder/CLAUDE.md), skills and agents by name, and messages by
  Claude Code's own split (tool results, Claude, you, images and files, tool calls), and the fixes: turn an unused server off for this session (`mcpAction` disable) and Compact. The breakdown
  is Claude Code's (`getContextUsage` via `Session.contextReport()`, IPC `contextReport`) and only shows while a
  Claude process is up; it never starts one. Demo runs answer with `demoContext()`;
  `npx tsx scripts/perf/probe-context.ts <outDir>` screenshots the lines and the display.

