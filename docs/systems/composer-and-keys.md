# Composer and keys

The prompt card and the app's key handling. Keys match terminal Claude Code (ADR 0001, 0008); the prompt
area's look is the glass prompt card (ADR 0022, section below).

## Key layering (who sees a key first)

1. An open dialog (`Modal`, anything with `aria-modal`) or a waiting box (`.pcard`, its own
   `useCardKeys()`).
2. The prompt box: `Composer` handles its keys and calls `stopPropagation()` when it consumed one.
3. The app-wide `keydown` handler in `App` (full list: the `onKey` effect in `App`).
   No blanket guard: `useCardKeys()` catches its own keys first (capture phase). Each `App` branch
   must check `ev.defaultPrevented` / `.pcard` itself; the Ctrl+C interrupt checks neither.

A followed session blocks the acting keys at layer 3 and says so (ADR 0012).

## Esc and Ctrl+C

`cancel` inside `Composer`, in order: a `/btw` note or a pending auto-continue takes the first
Esc; vim insert goes to normal; a grown composer (below) folds to one line, keeping the draft; an open
agent view is left to the app handler (back to chat, never interrupt); `!` mode with an empty line leaves `!` mode; busy interrupts on one press;
otherwise Esc Esc (within 800 ms) clears the draft, or opens the rewind menu when empty. The first Esc of an empty, idle prompt goes on to
`App`, where it closes the file overlay or ends focus mode if one is there.
Ctrl+C: with a selection it copies; with a draft it clears it (Up restores); otherwise, while
busy, it interrupts. From other text fields, Esc and Ctrl+C need a second press to interrupt
(`lastEsc`, `lastCtrlC` in `App`); with no field focused one press does.

## Input features

| Feature | Where |
|---|---|
| Enter sends (a held one, repeating, does not); while busy it steers the running turn (priority 'next': folded in at the next tool step, never 'now', which interrupts; `scripts/check-steer.ts` checks it against the real CLI); `\`+Enter, Shift+Enter, Ctrl+J newline | `Composer`, `Session.send()` |
| Readline: Ctrl+A/E/U/K/W/Y, Alt+B/F/D; Ctrl+R reverse search | `Composer` |
| History: Up/Down over Claude Code's `~/.claude/history.jsonl` for the folder (read only; only the appended part is read again, the folder's list is cached until the file grows) | `promptHistory()` in `src/main/conversations.ts` |
| Images: paste, drop, Alt+V; `[Image #N]` token with thumbnail; Backspace removes | `toPromptImage()`, `Session.content()` |
| Files dropped (or pasted as files) become `@path`: relative to the session root with `/` when inside it, else the full path; quoted when it has a space | `mentionFor()`, `addFiles` in `Composer` |
| Dragging files over the pane shows the drop target (design F): a dashed outline over the pane and a card 'Drop to attach to <session>', 'Images become [Image #n]', 'Files become @path (relative to <folder>)', and 'N items: x images, y files' (a drag carries types, not names) | `DropOverlay`, the drag effect in `Composer` (listens on its `.pane`) |
| Tokens drawn behind the prompt text: `[Image #N]` and `@path` tinted in the suggestion colour, `[Pasted text #N +L lines]` on a #4C566A pill (a textarea cannot colour parts of its text, so the tokens get a background, not coloured text) | `marked` in `Composer`, `MENTION_RE` |
| Big paste collapses to `[Pasted text #N +L lines]`; click expands | `BIG_PASTE` |
| A draft past 10,000 characters is cut once to its first and last 500 around `[...Truncated text #N +L lines...]` (sent in full; text pastes in the middle fold into it, images there move after the head) | `TRUNCATE_AT`, `TRUNCATE_KEEP`, `PASTE_RE` |
| `@` file completion over the session root: a ruled list (the query lit with the count, FILES and FOLDERS labels, the matched letters lit, each folder dim) | `fuzzy()`, `filesOf()`, `listFiles` channel |
| `!` shell mode: PowerShell in the session folder, output goes to Claude with the next message | `Session.shell()` |
| Grey next-prompt suggestion, Tab accepts | `State.suggestion` |
| No Ctrl+S stash (ADR 0029): Alt+L saves the draft to Later instead; Ctrl+S saves only in the file editor | `LaterTier` |
| `?` on an empty prompt toggles the CLI's three-column shortcuts grid in place of the hint row (typing or Esc closes it) | `ShortcutsPanel` in `Pane.tsx` |
| Ctrl+C twice / Ctrl+D twice on an empty idle prompt closes the session (`ctrl+c again to exit`, `ctrl+d again to exit`); `!` mode shows `shell mode` | `Composer` |
| Ctrl+T opens the full Details column on the plan's steps, Claude's task list (`revealPlan()`); new session is Ctrl+Shift+N | `App` (global keydown) |
| Ctrl+_ / Ctrl+- undo; Ctrl+Enter and Ctrl+X Ctrl+S send now (as Enter: it steers a running turn); Ctrl+Shift+Enter sends 'After turn' (queued behind a running turn, `send(..., queue)`; idle it just sends); Shift+Up / Shift+Down and Ctrl+X Ctrl+= / Ctrl+X Ctrl+- effort up / down over the model's levels; Alt+O sends `/fast` when idle; Ctrl+X Ctrl+K stops the background agents (`All background agents stopped`). Ctrl+K kills to the end of the line as in the CLI while there is text after the caret; with nothing after it the key goes on to `App`, which opens the command palette (`Palette.tsx`; also Ctrl+Shift+P anywhere, Help > Command palette): every menu command, the open sessions, New session in each of your projects, and the focused session's quick commands (Compact conversation runs `/compact`; Consult Codex / Antigravity / Claude and Convene Council fill the prompt with `/ask <agent> ` or `/council ` for your words), filtered as you type (`paletteRank()`), Enter runs. Ctrl+X with a selection still cuts | `Composer`, `stepEffort` / `killAgents` in `Pane` |
| Placeholders: `Press up to edit queued messages`, the grey suggestion, else `Message <session name>` (idle) | `Composer` `placeholder` |
| Footer notices Claude Code raises (`State.notices`, until their time) in the hint row's left part, coloured by role | `FooterNoticeText` in `Pane.tsx` |
| `/vim` mode: NORMAL, INSERT, and VISUAL / VISUAL LINE (`v` / `V` from normal): motions h j k l w b e 0 ^ $ gg G move the cursor end; d x (D X linewise), y, c s, ~ u U, p, J, o (swap ends), v / V switch or leave, Esc back to normal. The hint under the prompt reads `-- INSERT --`, `-- VISUAL --` or `-- VISUAL LINE --` | `toggleVim()`, `vimNormal` / `vimVisual` in `Composer` |
| Alt+T opens the CLI's 'Toggle thinking mode' (Enabled 'Claude will think before responding' / Disabled 'Claude will respond without extended thinking'); mid-conversation a change first shows its latency warning and 'Do you want to proceed?'. The pick goes live through `setThinking` IPC (`Session.setThinking()`: the SDK's `setMaxThinkingTokens(null | 0)`, as the CLI's `set_max_thinking_tokens`; later processes start with `thinking: { type: 'disabled' }`), and the footer shows `Thinking on` (suggestion colour) / `Thinking off` for 3 s | `ThinkingDialog`, `State.thinking` |
| Ctrl+Shift+D toggles the dense transcript (12px rows, half-row gaps; remembered on this machine, footer says `Dense transcript` / `Normal transcript`). Not in the `?` grid: the grid is the CLI's own text | `App` (global keydown), `toggleDense()` in `viewPrefs.ts` |
| Ctrl+Shift+L expands / collapses the session list (sidebar <-> strip; ADR 0020) | `App` (global keydown), `toggleRail()` |
| Ctrl+P finds a session, open or closed, in the sidebar (the strip expands first); the transcript pager's Ctrl+P (capture phase) and list dialogs use it first | `App` (global keydown), `RAIL_FILTER_EVENT` in `Lists` (`Sidebar.tsx`) |
| Ctrl+Shift+X (Edit > Snip screen to prompt): a picture of each screen without the app's window, then of the window itself, over everything; drag a part and it becomes `[Image #N]` in this session's prompt. Enter takes all of it, 1-9 or the buttons switch pictures, Esc or a right click cancels. Refused while a box waits. Nothing is saved | `Snip`, `cropOf()`, `snipScreens` channel, `PaneApi.attach` |
| Ctrl+F finds in the chat (Edit > Find in transcript); in transcript mode it is the CLI's page down | `openFind()` in `Pane`, `FindBar` |
| Alt+Up / Alt+Down go to the previous / next prompt of the conversation, when no pane lies that way, the cursor is not in another field or a prompt of several lines, and no box waits | `App` (global keydown), `PaneApi.jumpTurn` |
| Ctrl+Shift+F follow edits; Alt+[ / Alt+] walkthrough steps (app-wide handler) | `PaneApi.toggleFollowEdits`, `PaneApi.walk` |
| Panes (up to four): Ctrl+\ toggles the split (the header's split button does the same alone, and adds a session to the grid while split); Alt+Left / Right / Up / Down move to the pane on that side (Up / Down only where panes are stacked; Left / Right are always taken while split); Ctrl+1-9 focuses a session, in its pane when on screen. A split pane without the keyboard has no prompt; its box, if one waits, reads `click or Ctrl+N to answer here` (ADR 0047) | `App` (global keydown), `growFrom` / `toggleSplit` in `App` |
| Ctrl+Shift+M: focus mode, this window large and the others as summary cards, and back (two windows or more). Not a CLI key: a terminal sends it as Enter, so the Terminal tab gives it up too (`appKey` in `Terminal.tsx`) | `App` (global keydown), `toggleFocusMode` |
| Menus: a bare Alt tap (nothing else pressed) shows the menu list over the sidebar's More key, on Session, and underlines the access keys (F R M C T, then S E V G W H); Up / Down move, Right / Enter / Space or the letter open, or run Files, Servers, Team and Commands; in a menu Up / Down / Home / End move (disabled rows skipped), Enter / Space run, Right opens a submenu, Left goes back, Esc / Tab close and give focus back. Alt with any other key (Alt+Z, Alt+arrows, AltGr) never opens it. While the list holds the keyboard it is `aria-modal`, so the app-wide handler and the transcript pager stand down | `MenuBar` |
| In the file editor (`.ed-host`) the app-wide handler swallows Ctrl+T, Ctrl+O and Ctrl+Shift+S | `App` (global keydown) |
| Ctrl+O toggles transcript mode only, as the CLI's (in an agent or task view, that view's full tool output; from the run view, the chat in transcript mode). On a focused dock run row it still opens that run (`AgentPanel`) | `PaneApi.toggleExpand`, `AgentPanel` |
| Run view keys (Up / Down, Enter, Right / Left, Esc) are handled by `WorkflowView` itself, which has focus; a waiting permission box in it takes the focus instead, and keys aimed at the box, a button or a field are left to them | `src/renderer/src/Workflow.tsx` |
| Mouse, like the user's Windows Terminal (copyOnSelect, plain text): selecting text outside a field copies it; right-click outside a field pastes into the prompt of the pane clicked (else the focused pane). Fields and the editor keep their own menu | `useTerminalClipboard()` |
| Chat / Autocomplete bindings from `~/.claude/keybindings.json` | `DEFAULT_KEYS`, `loadKeybindings()` |

Per-session draft state (images, pastes) lives in the module-level `slots` map so it survives
switching sessions. The draft text lives in a per-pane draft store (`makeDraft()`, type `Draft`): the
`Composer` subscribes and holds the text in its own state, so a keystroke re-renders only the `Composer`
(memoised; the pane passes it stable callbacks through `useStable()`), never the pane or its transcript.
The pane reads and sets it without subscribing (`draft.get()` / `draft.set()`: `@` mentions, queued messages
pulled back, the rewind dialog's text through `PaneApi.setInput`), and every change is mirrored into `App`'s
per-session `drafts`, so a draft survives the pane unmounting. In a window without the keyboard the `Composer` stays mounted under `inert`: a write to it (a drop, a late image) goes through `splice()`,
which sets the text itself when the field cannot take the keyboard.

## Key symbols
- `src/renderer/src/Composer.tsx`: `Composer`, `makeDraft()`, `Draft`, `cancel`, `mentionFor()`, `DropOverlay`, `MENTION_RE`, `DEFAULT_KEYS`, `loadKeybindings()`, `keyOf()`, `toggleVim()`, `toPromptImage()`, `fuzzy()`, `slots`
- `src/renderer/src/App.tsx`: `App` (global keydown), `useTerminalClipboard()`
- `src/renderer/src/Pane.tsx`: `Pane`
- Ctrl+G opens the draft in the external editor as the CLI picks it ($VISUAL, else $EDITOR, else `start /wait notepad`; VS Code and Sublime get their wait flags): `editInEditor` IPC (`openInEditor()` / `editorCommand()` in main) writes a temp file, waits for the editor to exit and puts the saved text back; the placeholder reads 'Save and close editor to continue...' meanwhile. In transcript mode `v` opens the transcript text the same way without waiting (`viewInEditor`). Demo runs open nothing.
- 'After turn' messages (Ctrl+Shift+Enter, or slash commands sent while Claude works) are queued and drawn as rows at the top of the prompt card ('Queued · after turn', Edit pulls one back into the prompt, Remove drops it: `pullBack()` / `unqueue()`), with the placeholder 'Press up to edit queued messages'. Up in an empty prompt takes them all back (`pullBackAll()` in `App`, `queued` / `onEditQueued` on `Composer`). A followed session's terminal queue stays as grey `❯` rows in the dock.
- `src/core/session.ts`: `send()`, `shell()`, `interrupt()`, `unqueue()`

## Traps
- Ctrl+C must not interrupt while text is selected anywhere: it is also copy.
- Shift+Tab belongs to a waiting box (it means "allow all edits" there).
- Keys the CLI does not have are not added; check the CLI first.
- Ctrl+Y (chat:defaultToNewerModel, empty prompt only): takes the CLI's saved-model-successor offer drawn
  under the startup header of a new conversation (`SuccessorNotice`: '<from> is your default model. Press
  `ctrl+y` to make `<to>` your default.'). Main decides it as the CLI does (`modelSuccessor` IPC): your
  `~/.claude/settings.json` model is a pinned Opus / Sonnet the session runs on, the family alias resolves to a
  newer model (`ModelRow.resolved`), Claude Code's cached rollout flag `tengu_fern_plover` is on (off when absent,
  as in the CLI, so usually nothing shows), and the CLI's records in `~/.claude.json` allow it (two views, a week
  apart, none once answered; `modelSuccessorMark` writes them). Ctrl+Y (at least a second after it was drawn)
  sets the alias for the session and as the default and prints the `/model` line. The CLI's other Ctrl+Y offer,
  'You're resuming an older session' (tengu_hidden_volcano), is not copied: a resumed session in the app runs on
  your current default model, never on the older one, so its condition never holds.
- An open agent view (a sub-agent, not a workflow's agent): the placeholder is `Message @<name>…` (its given
  name, else its type, cut to 20 columns as the CLI) and Enter sends the prompt to that agent
  (`Session.messageAgent()`, [subagents](subagents.md)); slash commands still run in the session.
- Not done from the CLI's list: vim VISUAL BLOCK and text objects in VISUAL; the row-1 hints `Pasting…`,
  `paste again to expand` and `permission needed · pause to answer` (terminal paste handling and parked
  permission dialogs have no equivalent: pastes land at once and a box replaces the prompt immediately, ADR
  0007).
- `keybindings.json` is the user's real Claude Code file; only Chat and Autocomplete contexts apply.

## Verify
- `npx tsc`, `npx electron-vite build`, `bash scripts/shots.sh <dir> main split`; the prompt states: `slash` (the
  `/` sheet), `slash-pinned`, `slash-hint`, `drop` (the drop target), `paste` (`[Image #1]`, `@path` and a collapsed
  paste in the prompt), `composer` (grown, five lines, while Claude works), `composer-folded`.
- Keys need the real app: ask the user to try them, or test in a demo run you start yourself
  (never over his running copy).

## Composer v1: the prompt grows in place (design 2-F, 2026-11-15)
Not in the CLI; user-approved. The prompt card grows in place: the input gets taller; the tool row's buttons
(Send, or After turn / Steer now) are the send bar (the old `.qc-sendbar` went with ADR 0022).
- Opens when the draft reaches `GROW_LINES` (5) lines, or on Alt+E (not Ctrl+E: in the prompt that is readline's
  end of line, as in the CLI). Grows to 40vh, then scrolls. Not in `!` mode.
- Keys are unchanged: Enter sends (steers while Claude works, as today), Shift+Enter / Ctrl+J newline, Up on the
  first line walks history, drops and pastes make the same tokens.
- Buttons (tool row, grown or not): idle, Send. While Claude works: `Steer now ctrl+enter` (the busy `send()`: a
  `priority: 'now'` message that reaches Claude at its next tool step) and `After turn ctrl+shift+enter`
  (`send(..., queue)`: the card's queued rows, sent when the turn ends). An open agent view and `!` mode keep only
  Send. Disabled while the draft is empty.
- Esc while grown folds it to the first line with a `+N lines` pill (draft kept; empty, it just shrinks); the
  next Esc has its usual meaning (ADR 0008: interrupt while busy, else Esc Esc clear / rewind). Click, typing or
  Alt+E opens it again; sending or emptying the draft resets it.

## Prompt card (design R3-A, ADR 0022, 2026-11-15)
Replaces the CLI's prompt rules, status line and mode line. Revert: `git revert` the prompt-card commit(s) or
reset to the tag `before-prompt-card`.
- **Prompt card** (`Composer`'s root, `.pc-card`): glass card, square-ish at its foot where the strip docks.
  Inside: queued rows, image thumbnails, then the input (block caret, no `❯`; `!` in shell mode) with its keys at
  the bottom right as an instrument panel (design A1, 2026-11-25, `.pc-act.pk`): dark engraved keys, all shown (no hover slide-out): LATER (dim until there is text), AFTER (after the turn) and STOP while Claude works, then a dark labelled `↑ Send` (or Steer) key that brightens (`.pk-lit.on`) once there is text; no white key, at the user's request (replaces ADR 0023's light key). Each keeps its shortcut (Alt+L, Ctrl+Shift+Enter, Esc). Before that, Y6 (a white ↑ key, the rest sliding out on hover); before Y6: Interrupt / After turn / Steer now (drawn as keys; Steer
  now and Send are the light key, ADR 0023). The border is `--work` tinted while Claude works, `--qc-bash` in `!`
  mode. The `/` palette rises from the card's top edge at card width; `@` completion and Ctrl+R search sit under it.
- **Instrument strip** (`.pc-strip`, prompt design B, 2026-11-24): a recessed strip docked under the card, one
  labelled cell (`.pc-cell`) each: MODE (a lamp in the mode colour and the `PC_MODE` name; click = `cycleMode`),
  MODEL (model, effort, fast; click = the model picker, as Alt+P), ACCT (the session's account picker,
  `ChipSelect`, only with more than one account), AGENTS (click moves into the agents list, as Down), then on the
  right 5H (this account's 5-hour window: ladder, %, time left) and CTX (10-segment `Ladder` + %; click opens the Context display above it, `openContext()`; typing `/context` still prints the CLI's grid) and attach (a file picker; files go through `addFiles`) and snip (Ctrl+Shift+X, `SNIP_ASK_EVENT`). With an account cell the 5-hour
  window lives there (ladder, %, time left) and there is no 5H cell of its own.
  This fork ([ADR 0040](../decisions/0040-calm-conversation.md)): card and strip are one 20px-corner surface with one ring, lavender while the prompt has the keyboard, and Send
  is lavender once there is text. ADR 0039: the labels are sentence case, a ladder where Studio draws one is a smooth bar (with one account, and for
  context, only the percent shows), and the 5-hour and context percents turn yellow,
  then rose, by `meterTone`; in a narrow pane that percent is the only sign left. CTX is hidden (`.pc-ctx`, ADR 0048): the window's header has the figure, and its popover opens the Context display (What fills it).
  All of them keep the keyboard in the prompt (`tabIndex -1`, mousedown prevented): every one has a key.
- **Later** (prompt design L1, `LaterTier` in `Later.tsx`): prompts saved in this session without sending.
  Alt+L or the panel's LATER key saves what is typed and clears the box; Alt+L on an empty
  prompt opens / folds the list. A tier on top of the prompt shape: folded, one line (LATER, the count, the newest
  one); open, a row each (drag to reorder, its age; hover: Load into the box, Send now, which also removes it, and
  remove). The one just saved flashes SAVED. Main keeps them per session (`LaterItem`, `laterAdd` / `laterRemove` /
  `laterMove`, at most 50) and saves them with the session in lanes.json; hidden when there are none.
- **Under the strip** (`.pc-foot.pc-foot-b` in `Pane`): nothing at rest. Only live words show there: `esc to
  interrupt` (the armed Esc text replaces it) and `Steer lands at the next tool step` while Claude works, `Typing
  to agent`, a passing hint (`Esc again to clear`, vim's `-- INSERT --`, `shell mode`), a footer notice.
  The key hints (`? / @ !`) live in Help and `/help`; `?` on an empty prompt still opens the shortcuts grid. The
  user's status line is not drawn under the prompt (2026-11-24): its model, folder and limits are in the strip, the
  pane header and the rail head; a followed session's terminal footer still shows it.
- Narrow panes (container `pnx`): under 760px the kbd hints, the strip's labels and the status line go; under
  600px effort and the account's ladder go; under 480px the context ladder and the queued tag go and the cells tighten. An inactive split pane dims the card and the hint row (on this fork it shows neither, ADR 0047).

## Status line and footer, terminal parity (build 2, 2026-11-14)
- The user's status line: main runs `statusLine.command` from
  `settings.json` (`refreshStatusLine()` in `src/main/index.ts`, `runStatusLine()` in `src/main/statusline.ts`)
  with Claude Code's status JSON on stdin (model, workspace, context %, five_hour / seven_day limits, ...),
  at most every 2 s per session on screen and again after 15 s; 3 s cap. The 2 s check comes first, so a stream
  delta costs no disk work; the command is re-parsed only when `settings.json` changes (stat checked async, at
  most every 2 s: `statusCommand()`), and the transcript path is looked up once per conversation (`transcriptPathOf()`). The output (`WireState.statusLine`)
  renders through `Ansi`, colours from the Windows Terminal scheme. No command: no line (before ADR 0022 a
  built-in model / effort / context line stood here; the tool row shows those now). Demo runs show a fixed sample.
- A followed session keeps the CLI footer: the status line, then the mode pill in its theme colour with
  `(shift+tab to cycle)` (or `? for shortcuts`) and `← N agents` (`.follow-foot`). `(ctrl+b to run in
  background)` sits under the running shell row (`RunningLine`).
- The spinner line is `<frame> <Verb>… (time · ↓ tokens)` in #88C0D0: frames `· ✢ * ✶ ✻ ✽` there and back,
  120 ms; the verb from Claude Code's 187 (`SPINNER_VERBS`). No hints inside the brackets.
- The pane header is one line: the window's session tabs, then live state, clock, current step and folder · branch, the
  views, split / close. Details: [sessions-and-panes](sessions-and-panes.md).

## Fullscreen behaviour, terminal parity (build 5, 2026-11-14)
- Ctrl+O is transcript mode (`transcriptMode` in `Pane`): every row ungrouped, the prompt hidden, a dim top
  rule, footer `Showing detailed transcript · ctrl+o to toggle · ↑↓ scroll · v to open in <editor> · ? for
  shortcuts` (prefixed `dialog waiting · ` while a box waits) and the dim `verbose` badge on its right unless a
  search count stands there. Ctrl+E: in the fullscreen CLI it is idle there (transcript:toggleShowAll is active
  only without virtual scroll, and fullscreen shows every message), so the app keeps showing everything and
  binds Ctrl+E to the CLI's other transcript screen, the closest real behaviour: only the last 30 messages (a
  tool call counts as its use and its result, as the CLI counts them) under the rule `ctrl+e to show N previous
  messages` (`tmCap` / `tmCollapsed` in `Pane`); Ctrl+E again shows them all. Leaving transcript mode resets it.
  Keys: q / Esc / Ctrl+C exit, j / k, ↑ / ↓ or Ctrl+N / Ctrl+P a row, Ctrl+U / Ctrl+D half a page, Space / b
  or Ctrl+F / Ctrl+B a page, g / G or Home / End top / bottom, { / } previous / next prompt, `/` search
  (Enter keeps the matches, Esc clears; the bar reads `/query · n/N to navigate`), n / N next / previous
  match, `3/12` or a red `no matches` on the right, `?` the key list (`TM_HELP`). Matches use the CSS Custom
  Highlight API (`::highlight(quill-search)`).
- Everywhere in the active pane: PgUp / PgDn scroll half a page, Ctrl+Home / Ctrl+End to the top / end.
- Scrolled up: the last prompt above the view rides at the top (the pinned prompt, [chat-transcript](chat-transcript.md)); the pill reads
  `N new messages (ctrl+end) ↓` when messages arrived since you scrolled up (with an `N new messages` rule
  above the first of them), else `Jump to bottom (ctrl+end) ↓`.
- Copy-on-select shows `copied N chars to clipboard` on the right of the footer row; right-click with a
  selection clears it instead of pasting.
- The window title starts with the focused session's Fine wave mark (ADR 0024): rolling while it works, else
  that state's still shape (`⣿⣿` waiting, `⣠⣾` done, `⣷⣄` error, `⣀⣀` idle).
- The transcript draws no scrollbar until the pointer is over it (then a thin one).

## The tuning dial on the prompt box
**Not mounted on this fork** (`FIXED_LOOK` in `Composer.tsx`, [ADR 0039](../decisions/0039-calm-chrome.md)): the working line's
time and token count are what is left of it. Upstream's behaviour:

While Claude works (design M1, 2026-11-25), `TuningDial` turns the prompt card's top rule into
an FM dial (ticks every 1%, taller at 5% and 10%, 88-108 printed above) with a lit LED pointer and a fading
tail, stepping at 12 frames a second. It reads the turn through a `Pulse` ref the pane fills each render (so
streaming does not re-render the Composer): streaming walks the pointer right, faster with the token rate;
thinking or a request still out drifts it; each new tool call jumps it to a new station with a white flash; a
pending retry turns it `--need`. With the Later tier open it stands on the tier instead. The box gets 26px above it
while working. Same pauses as the wave; with reduced motion the dial and pointer show still.

Ctrl+Shift+T (App's key handler) reopens the last closed session (`reopenLane`), as Session > Reopen closed session in the
menus does. The Settings > Claude Code submenu runs /config, /permissions, /hooks, /mcp and /memory; Edit has
Copy last reply (/copy) and Help has Usage and limits (/usage).
