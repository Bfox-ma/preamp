# Sessions and panes

The session list, up to four panes, persistence, and the per-session extras main keeps (git,
ports, conflicts, trust, notifications). Code names: glossary in `docs/architecture.md`.

## Sessions (main)

- `lanes` in `src/main/index.ts` is the list, in creation order (ADR 0004). `addLane()` creates a
  `Lane` with its `Session`, `meta` (cwd, root, account, seed) and subscription; `closeLane()`
  disposes it and remembers it for "Closed X · Undo" (`lastClosed`, `reopenLane` channel). Closing
  the last session opens a blank one at `C:\Dev`.
- A session's root is inferred from the paths Claude works in (`inferRoot()`, `setRoot()`): file tools' paths and
  cd / git -C targets, Git Bash's `/c/...` form included (`pathsIn`). The root is saved with the session and used
  after a restart until newer paths name another (`savedRoot`): a compacted conversation reloads without the tool
  calls that found it. A blank session at `C:\Dev` can be retargeted to a project (`retargetLane`).
- Names (`laneName()`, order in `pickName()`, ADR 0041): your rename (F2, a double-click or the session menu:
  `renameLane`, `Lane.name`), else the conversation's custom title (`customTitle()`: `/rename`, or a hook's
  `hookSpecificOutput.sessionTitle`), else the auto name (`Lane.autoName`: a Haiku title after a turn, `refineName()`,
  or one the app gave), else a stored title (`storedTitle()`: Antigravity's own), else the first prompt's first 40
  characters, else "New session". `refineName()` asks Haiku only when there is no
  rename, custom or inherited title, auto name or stored title, and reads the transcript's title before asking and again
  before using the answer (`askName()`).
- Claude Code writes a custom title as a `custom-title` transcript line, which the SDK does not stream: `Session.load()`
  reads the last one, then `TitleTail` reads on from there while the session is open (every second in a turn, every 5 s
  idle; `followLine()` for a followed one). `ai-title` lines are ignored.
- A title belongs to one transcript: on a new conversation id `Session.bindId()` moves it to `State.inheritedTitle` and
  reads the new transcript's own. So Continue here and a rewind keep the name, and Continue on... passes it to the new
  session (`addLane()`); it is saved, and shown until the conversation has a title of its own. Every engine's `reset()`
  (/clear, typed or from a menu) drops it, and `load()` drops it once the other conversation is bound: a failed resume
  keeps it.
- Swatch: when a rename or custom title opens with exactly one emoji, `LaneSummary.swatch` has it (`splitSwatch()`).
  It leads the sidebar's row (`src/core/rowname.ts`) and is all the strip shows of the session. `LaneSummary.name` keeps the emoji,
  so the window title, hover card and search show it too; a tab draws it as its swatch. It never changes the tab colour.
- Each Claude process gets `QUILL_LANE=<id>` plus the account's env, so hooks and scripts can tell
  which session they run in.
- Lazy start: showing, focusing, restoring or loading a session never starts its Claude process. It starts
  on the first action that needs it (a prompt, the `/` menu's `loadCommands()`, `/mcp`'s `refreshMcp(true)`,
  `/context`, a rewind), through `Session.startSoon()`, which runs `startQuery()` after the current IPC
  reply and wire push have gone out (`query()` spawns `claude.exe` synchronously, 300-400 ms on Windows).
  Until it reports, the `/` menu shows the last list any session got, less what only its folder has (`lastCommands`) and `/mcp` the last
  known status. A model, effort or mode change with no process is just kept for the start. An Esc before
  the deferred start ends the turn without starting anything (`interrupt()`).
- `statusOf()` gives working / waiting / done / error / idle; `summary()` builds the
  `LaneSummary` the rail shows. `alert()` sends Windows toasts only when the window is unfocused (a permission box after 15 seconds; quiet inside a goal: [orchestration](orchestration.md), Notifications);
  sound and flash only for needs-you and errors. The window title comes from the viewed session
  (`updateTitle()`).

## Panes (renderer)

- A window (a pane) holds one or more sessions as tabs, one in view ([ADR 0043](../decisions/0043-tabs-in-a-window.md)). `App` keeps one
  value, `work: Panes` (`src/core/panes.ts`, pure and tested): `stacks`, the tabs of each quadrant (top-left, top-right,
  bottom-left, bottom-right), and `slots`, the tab in view of each. A session is in one window at most. Everything reads `wins`, which is
  `work` without the sessions that are gone (`settle()`); `slots` and `panes` (the sessions in view, in reading order, at
  most `MAX_PANES` = 4) come from it. Only those in view go to main (`setPanes`, capped at four), which pushes `state` / `entries` for
  them alone. Tabs are not saved: a restart opens one window, as before.
- **The focus rule** (`follow()`): focusing a session that is a tab somewhere shows it there; one that is in no window becomes a tab of the
  window that had the focus. Every way in ends there: a sidebar click, Ctrl+1-9, Ctrl+Tab, Ctrl+J, the palette, a new session, Continue on...
  A session that replaces a gone one (a blank session given a project) takes its place in the strip.
  Continue on another agent is the exception: its session (`LaneSummary.continues`) goes to the window of the one it continues when its summary first arrives, whichever has the focus by then (`putWith()`, once per session: `placed` in `App`).
- Closing: a tab's x takes it out of its window and the session runs on; the next tab shows, else the one before (`close()`). The last
  tab takes the window with it (`closeWindow()`); the only tab of the only window has no x. A session closed for good leaves by the same rule
  (`focusAfterClose()`), then main's (`closeLane`: another visible session, else its neighbour in the list). Main knows no tabs,
  so `doClose()` sends the focus first. When main closes the focused session on its own (a discarded worktree), its rule picks.
- Layout (`slotCells()`): an empty quadrant belongs to the window above or below it, else to the one beside it,
  so every filling is rectangles: `[A,B,_,_]` side by side, `[A,_,B,_]` stacked, `[A,B,_,C]` one tall and
  two, four the 2x2 grid; a lone window sits in quadrant 0 and fills the area. `packSlots()`
  gives the default places for a list. The panes area (`.pnx-grid`) is a 3 x 3 CSS grid (quadrant, divider,
  quadrant); each `Pane` gets its area (`quadArea()`).
- Dividers (`.pnx-divider`): between the columns where two panes sit side by side, between the rows where
  two are stacked. Drag to resize (snaps at 50/50 and 60/40, 20-80% range), double-click for 50/50; the
  ratios are remembered per machine (`PANE_SPLIT_KEY`, `quill.paneSplit`).
- Drag a session from the rail, the strip or a tab (`sessionDrag()`) onto the windows (`paneDrop()`, `dropAt()` in `App`). Over a lone
  window: left half 'Open as a tab', right half 'Split right', bottom strip 'Split below'. Split: over a window's own quadrant
  'Open as a tab' ('Move here as a tab' from another window), and the band across the bottom of the whole window (`SWAP_FROM`) is 'Swap places' for one from another window: the two
  windows trade quadrants, tabs and all. An empty quadrant splits the window spanning it ('Add below / right of <name>', or 'Move ...').
  No zone over the window it is in, nor for a drag that did not start in the app or whose session has closed (`canDrop()`). The last tab dragged out takes its window with it. Tabs cannot be reordered in a strip.
- Ctrl+\ folds every window's tabs into one window with the focused session in view (`changeLayout()`), and brings the same layout back
  (`unfold()`: without tabs closed meanwhile, tabs opened meanwhile in the window that had the focus). With nothing to bring back it splits: a session in no window first, else a tab moves out.
  Alt+Left / Right / Up / Down move to the window on that side
  (Up / Down only where windows are stacked). Ctrl+PageUp / PageDown show the previous / next tab of the window you are in. Ctrl+J shows the next session that needs you
  where it is a tab; one in no window opens, while split, as a tab of another window, preferring one that is not waiting itself.
- `beside()` (Alt+click, Split in a preview card, an overlap badge): in another window than yours, a new one when there is only one. A race (`pair()`) puts
  its two sides in front of two windows' tabs. Layout's 1-4 (`setWindows()`): fewer merges the last windows' tabs into the last one kept; more takes
  sessions in no window (needs you, then working, then the sidebar's order), then tabs from the fullest window.
- Header on this fork, one 40px line: the tabs and + (`WindowTabs`), at least 28px of empty header (`.pnx-pad`, never a control), the state word, clock and step
  with folder · branch (`.pnx-info`: what does not fit is not shown), the context meters (next entry), Chat / Changes / Terminal, the Ctrl key, split, close window. A tab is its swatch, a mark while it works, needs you or has stopped
  (`markKind()`), and its name; under 68px wide only the swatch (or two letters) in a ring of the state's colour, with a dot when it needs you.
  While the strip has 88px for the one in view and 72px for each other (`--named` in `custom.css`) all keep their names; under that the others are squares and the one in view gets the rest. Under 100px (130px in view) the mark is only the ring. The one in view is never without letters. A click shows a tab, a double-click on the one in view renames, a middle click or
  Delete takes it out; Left / Right move the keyboard along the strip, Enter shows. + lists New session, sessions in no window (Open), those in another (Move here), then Split, Focus this window and Close window. After a tab, window or menu goes, `focusTab()` puts the keyboard in the prompt or box of the tab in view, else on that tab. The views are icons under 700px, 900px with several tabs; under 680px with two tabs (820px with three) the split button goes, under 400px the close button too (they are in +), except one that has the keyboard. Tabs that do not fit scroll, with a fade at the edge. The strip reads
  `WindowTabsCtx`, not `Pane`'s props, so a push for another session does not re-render the pane. After the meters, the next three entries are upstream's header; its states, clock and step rules still hold.
- **Context meters** ([ADR 0048](../decisions/0048-context-meters-per-ai.md), `Meters.tsx`): `WindowMeters` in the header, `CardMeters` at a card's foot, both from `metersOf()`: `meters()` (`src/core/panes.ts`) over the window's tabs, without the ones that sent nothing (`ctxTokens` 0; one that rounds to 0% has a meter).
  They read `WindowTabsCtx` too. The container queries at `.mts` in `custom.css` are the order in which parts go; in a card they follow the card's own width (`pcd`). The popover is `SidePopover` with `within` set to the header: a change of its width, or `stampMove()`, closes it.
  Limits come from `limitsByAccount` through `LimitMeter`, the row of the sidebar's usage card. Compact is `CompactKey`, also in the Context display: `compactRule()` says when it may run, `useAnswerGuard()` which press counts, `compactSession()` (`common.ts`) starts the wrap-up ([commands](commands.md), ADR 0049); while one is on the key reads "Queued", then "Wrapping up" (`LaneSummary.wrapup`). Details' keys and the palette end in the same call. Give it the session's id as React `key`. A session's tokens are on its summary (`ctxTokens`, `ctxMax`), since a tab behind has no state in the window; rounded as printed (`tokensShown()`), so a change nobody can see is no change of the summary.
- Pane header, two rows on the left (2026-12-22): the name over folder · branch, so the state, clock and step (`PaneNow`)
  keep their room; the step gives way first, the title next. No port chips: the tabs carry lamps (`TabLamp`): Terminal amber while a command runs
  (`LaneSummary.termBusy`: `TermBusy` in `src/core/termbusy.ts` takes a command as running from Enter until the prompt's ending
  is back, so an unusual shell prompt shows no lamp). The open tab is lit.
- Under it, design H3 (2026-11-25) over design B: no chips. The lamp is visually hidden (kept for screen
  readers); `PaneNow` leads with the state word in its colour (WORKING, AGENTS, WAITING, DONE, STOPPED), the time and the step as plain text (coral
  when it needs you, still a button that opens the ask). A 1.5px line under the bar in the state colour fades out
  (`.pnx-head.st-*::after`). Chat / Changes sit in the prompt's dark key panel (A1). The rest of this entry is design B.
- Pane header (design B, `PaneLamp`, `PaneNow` in `Pane.tsx`): state lamp (a matte `.hf-lamp`: teal working, coral needs you,
  green done, rose error, unlit idle), the name (double-click or F2 renames), folder · branch (only the branch
  when split) and the dirty dot; then the state word as a label (WAITING, DONE, STOPPED) and the clock as a silver readout (`clock()`:
  `6m 04s` while working, `2m` waiting, `3m ago` done) and the current step: the latest tool call as `Update(src/x.ts)` (from `LaneSummary.now`,
  changed at most once a second by `useSteady()`), the ask in plain words (`askWords()`; a click opens Chat
  and focuses the box) or the error. Right: the tabs, then while split the Ctrl key (`Ctrl 1`),
  and the actions: split (alone: as Ctrl+\; split: adds the next session, needs-you first, into an empty
  quadrant this pane spans, until four) and close pane (split only; the session keeps running). There is no
  pop-out: main has one window and pushes to it alone, so a session in its own window is not a small change.
- Split panes (design D) are cards with a machined edge (dark outer line, light inner line; the pane with the
  keyboard has the brighter inner line), a coral ring on one that needs you without it. The inactive pane stays live; only its prompt card and hint row dim, its placeholder
  reads `click or Ctrl+N to type here`, and a waiting box there is dimmed and capped in height with `❯ click or
  Ctrl+N to answer here` under it (a click focuses the pane and the box takes keys).
  This fork ([ADR 0040](../decisions/0040-calm-conversation.md)) dims neither: the pane with the keyboard has a lavender ring (ADR 0043), and a waiting box keeps the capped height and the hint. A click on one of its options answers it (`useAnswerGuard()`, [permissions](permissions.md)), a click elsewhere on it gives it the keys. The other panes have no prompt card (next entry).
- **A window without the keyboard** ([ADR 0047](../decisions/0047-focus-mode-and-quiet-windows.md)): with two windows or more its prompt area (`.dock-fold` around `.dock` in `Pane`) is folded to nothing and `inert`, its clocks and menus stopped by `TickPause`. The `Composer` stays mounted: text, caret, images and queue are as
  you left them. A trust card there keeps the area open. `held` in `Pane` is a press not yet let go: the window has the focus, the caret is in its prompt, but the fold, the hint under a box and the box's height cap (`.still`) wait, or the click would miss what it was aimed at. After the click the caret goes
  to the prompt unless the click left it in a field, a box, a terminal or a menu (`afterClick`). `WaitingMark` (`PaneCard.tsx`) is the pencil at the bottom right: a draft, or the number of queued prompts. Tab onto it leaves the focus where it was (Enter would else send the draft); Enter, Space or a click goes to that prompt.
- **Focus mode**: `focusedAt` in `App` holds the number of windows it began with, so any other number ends it. `large` is the session in view of the window that has the focus; `focusTracks()` gives the shares (66% across, 68% down, an axis it spans stays even), the dividers are not drawn and `paneSplit` is not touched. On and off:
  double-click on free header, the Focus key, the + menu, Ctrl+Shift+M (`toggleFocusMode()`); Esc ends it when neither a box, a menu, a draft nor a running turn takes it.
  The other windows are `card`: their plate is hidden (not unmounted) and `PaneCard` draws `useNow()` and `askAnswers()` of the tab in view, Allow once only if `showsAll()` (`src/core/now.ts`), over the context meters and the changed lines. A card takes the focus on the click, not the press, because the layout starts moving with the focus. Its buttons do not switch, except Review; its tabs, + and close work as in any header.
  Dropping a session on a card adds it there as a tab, which gives that window the focus, so it becomes the large one; a drop that makes another window ends the mode. The second click of a double-click on a card is swallowed: something else stands under it by then.
- **Motion**: `PaneGrid` (`PaneGrid.tsx`) is the windows' `<main>`. When `wins` or `large` changes it reads where the windows stand before React moves them and animates each from there (width, height, translate; `--spring`), with `--hold` keeping what is inside at its final width. A change in mid-flight starts from where they are. Each move, and each step of a dragged divider, is stamped (`stampMove()`), which disarms every answer for 450 ms. It also keeps the top line of a transcript that
  is scrolled up, over the rewrap and behind a card (`keepLine()`, `backToLine()`). A drag of a divider does not go through it. Tabs that come or go in a window that stays are named by `tabMoves()` for `TAB_MS` (`.wt-new`, `.wt-gone`); a strip is drawn anew for each tab in view, so CSS alone would animate them all.
- The keyboard in the views: Changes takes it to its file list and a terminal to itself when you switch to them, by key or by mouse; coming back to a window that shows one, it is on the view's own tab, as a terminal would keep the keys that lead on.
- A file dropped on another window, or on a card, goes to that session's prompt and takes the focus there; with a box up, or in a followed session, a toast says why not.
- Small panes (container `pnx` under 760px): the step goes from the header, the status line keeps
  its first line and the prompt card sheds hints (composer-and-keys, Prompt card); under 680px the Ctrl key goes, under 600px the clock, under 560px the state word.
- Ctrl+1-9 and Ctrl+Tab follow the sidebar's order (`openOrder()`); Ctrl+J walks every blocker in that order (in
  the other pane while split; `blockerOf()` in `App`): a permission, plan or question box, an error, and a finished
  worktree session with commits its main branch lacks (ready to merge); a toast names what it is and 'N of M'; Ctrl+Shift+N new session (Ctrl+T opens Details on the plan's steps).
- Details can be a 48px strip instead of the column (`DetailsRail` in `Rails.tsx`, ADR 0044): the Now block's sections as an icon and a figure
  each, absent when there is nothing to show. Top to bottom: the toggle; what needs you (everything in that card, counted; yellow for a question, red for a crash or a failed check); plan `4/7`; agents; `+128` over `−34`; servers that are up; context as a ring, captioned Ctx. A hover card says it in words, and a click opens the
  column at that section (`detailsNext`, `data-now`; kept until the section is drawn, or another reveal, a collapse or another session). Beside the Council it is only the toggle (`CouncilRail`). When a key swaps the two forms with the focus inside, the toggle takes it (`holdDetailsFocus()`). Ctrl+I, Ctrl+Shift+I or the toggle switches, remembered per machine (`DETAILS_THIN_KEY`). Only Compact
  (its right-click menu) hides it, until the pointer or the keyboard reaches it. No window width collapses it by itself. In dev builds devtools moved to F12 only.
- Widths (2026-12-22): the inner edge of the open rail and of open Details drags (`ColumnGrip` in `App`, double-click for
  the usual width), 180 to 340px (268) and 200 to 380px (240), clamped by `columnWidth()` in `src/core/viewprefs.ts`, kept
  per machine (`quill.railWidth`, `quill.detailsWidth`) and set as `--rail-w` / `--details-w` on `<html>` before the
  first paint. No grip on a collapsed or compact rail.

## Sidebar

[ADR 0046](../decisions/0046-sidebar-recents-and-projects.md). `Rail` is the open form (256px by default, `--rail-w`), `RailStrip` the collapsed one (56px), `StripPeek` the open form over the windows; code says rail where the UI says sidebar.

- What it lists comes from one pure model, `sidebarModel()` in `src/core/recents.ts`: `open`, `closed` (the last four, fewer in a short window (`closedRoom()`), more with "N earlier"), each project's `history`, `loose` (no
  project). A conversation is in exactly one of them. `useSidebarModel()` in `past.ts` feeds it.
- Order: `openOrder()`. Main's `lanes` array turned round: the last opened is on top, pinned ones first (Session menu, Pin to top / Unpin, `lanePin`), a worker under the session that
  started it, a step in. Nothing moves on a state change. The strip, Ctrl+1-9, Ctrl+Tab and Ctrl+J use the same order (`displayOrder` in `App`). While Ctrl is held, Ctrl+Tab walks the order it started with (`tabRing`).
- Closed conversations: `PastList` (`src/core/pastlist.ts`, no DOM; `past.ts` binds it) asks the `pastConversations` channel (`ipc-servers.ts`): Claude Code's first, then with Codex's threads and
  Antigravity's conversations, whose lists start those agents. It asks again when main says so and never on a clock: `pastChanged()` pushes a revision on a close, a rename and an archive, and when a
  transcript appears, goes or is replaced on disk (`watchConversations()` in `convwatch.ts`: at most every 2 s, and always once after the last event; a missing or replaced folder is looked for every 15 s), so what the CLI deletes goes too. An answer to an older question is dropped.
- Which are the last closed: `lastHad()`, the later of its last turn and when its session closed. The window dates a close itself, so the row is on top in the same frame.
- Closed records: `src/core/closed.ts` (rules) and `closednames.ts` (disk): the app's rename and generated name and the close time of the last 500. `named()` puts the names over the transcript's, in `pickName()`'s
  order. Checked entry by entry when read, merged with the file at every write (another window may have written), written whole or not at all (`laterWriter()` with `whole`), and pruned of deleted transcripts, but not when it knows none of the transcripts there are: that is another `CLAUDE_CONFIG_DIR`.
- A click on a closed one is `reopen()`: `reopenConversation(laneId, conversationId)`. Main takes the folder and the agent from the list it sent, not from the window: the conversation's own agent, on the asking session's
  account only when that is one of the same agent's (`agentOf()`). It is a new tab of the window with the focus. `reopenMoves()` lifts its row at once, until the session main named is on the wire or has closed again. While it loads,
  `LaneSummary.sessionId` already names the conversation, so it is not listed twice. A folder that is gone and a transcript that cannot be read say so, each in its words.
- Row (`SessionRow`): its lead (`Lead`: emoji, tab colour, quiet dot), its name, its state (`StateMark` of `railKind()`), and under it the ask (`askOf()`, cut in the middle so a file keeps its extension) while it needs you. Double-click or F2 renames, a middle click or Delete
  closes, Alt+click opens it in another window (`openBeside`), right-click has the rest (Retry, an overlap, Pin, Split). `data-lane` and `.rl-row` are what scripts look for.
- Marks (`ActivityMark.tsx`): the Tide while it works or compacts, dimmed while its turn is over and what it started still runs (`bgLive()`); a bell when it needs you; a clock at a usage limit; a warning sign when
  it stopped; a check when it finished and you have not looked. Idle and seen have none. The tabs show the same ones but the check.
- Projects (`Projects`): a folder per project in your order, then Unsorted. A click folds it (`useOpenProjects()`, `quill.railOpen`, per machine; closed by default), its figure is what is inside; opened, 30 rows and then "N more". While the folders are below what shows, the heading is a button under the list (`sb-below`) that goes there; it takes its own room, so it covers no row.
  Right-click for its menu; drag it to reorder; drop a session on it to move the session there ([projects](projects.md)).
- Drag an open row above or below another (`useRowDrop()`): a line shows where it lands, the drop sends the whole order (`laneOrder`). No line where it could not stay (`canDropBeside()`).
- Find (Ctrl+P, or the glass in the head): name, folder or branch of the open ones, title or folder of the closed ones; Enter opens the first; past 60 closed ones it says how many there are; All / Needs you / Working / Errors narrow the open ones. Esc clears the
  text, then the state, then closes it. The strip opens first.
- Keyboard: each list is one Tab stop (`useNav()`), arrows, Home and End walk what is drawn, Left / Right fold a project, Right on an open row goes into its card. When the row you are on goes (Delete, a reopen), the keyboard goes to the one in its place,
  or to the reopened session's.
- Limits and their card: [accounts-and-limits](accounts-and-limits.md). Foot: Layout (one to four windows, `setWindows()` in `App`), Skills (the focused session's `/` sheet to browse: [commands](commands.md)) and More, with a rose dot when a dev server crashed (the running count is beside Servers in it).
- Files (Ctrl+Shift+E, More > Files): the tree between the lists and the limits, closed by default (`quill.railFiles`), its share by the divider (`RAIL_FILES_KEY`); over the windows beside the strip (`FilesOverlay`).
- Strip: below `STRIP_BELOW` (1440px) or with two windows or more; a pick (Ctrl+Shift+L, the panel key; `railPick`, `RAIL_KEY`) wins until the window's state comes round to it. Only a real change of the automatic state clears it: not
  the first render, nor the panes filling in at startup. Per session its emoji, else a letter (`monogram()`), tinted with its tab colour if it has one; its state at the corner. It starts at its first session; one that needs you and is scrolled out has a yellow edge in its own room at that end
  (`useHiddenAsks()`; a click goes to it, Enter takes the keyboard along). The folder key opens `Projects` in a card, without the ones the open sidebar has under Recents.
- Peek (`StripPeek`): 180 ms on the strip slides the open sidebar over the windows; it goes 100 ms after the pointer leaves both, not while a menu or card opened from it is up or you type in it (`held()`). A press on the strip first
  cancels it. A click within 300 ms of it arriving goes to the tile that was under the pointer. In strip mode F2 renames in the window's tab.
- Preview card (`PreviewCard` in `SessionRail.tsx`, opened by `usePeek()`): hovering a sidebar row
  for 250 ms, or giving it keyboard focus, opens a card beside it. It is interactive: it stays open while the
  pointer is over the row or the card (160 ms to cross the gap), Right arrow on the focused row moves focus
  into it, and Esc, leaving, a click on the row (which opens the session) or focus moving elsewhere closes it.
  Its events stop at the card (it is a portal under the row in the React tree). Contents, live as main pushes:
  name, Ctrl number, state and time, branch. A plain tool permission (`LaneSummary.ask`) shows the CLI's row
  (`⏺ Update(file)` / `⎿ Waiting for permission…`), the diff (at most 14 lines, `… N more lines`) or the
  command / URL / start of a new file, and the question; Yes, Yes allow all edits (only when the permission
  box would offer it: `ask.editsMode`) and No answer it with `respond` (keys 1-3 while focus is in the card;
  No interrupts like the CLI's plain No), and the field under them sends your words as a deny with feedback
  (`typed`). Otherwise the card is design P2, a quick glance (ADR 0020 amendment 2026-11-25): a recessed
  well with what it is doing or waiting on (`Waiting on 2 agents · Explore` while `bgLive`, the latest tool
  while working, the plan / question line, the error, Finished) and when, plus the workflow phase bar; what
  Claude last said (`gist`, else the latest reply line in `peek.tail`); one line of numbers (+/- in N files from
  `changeStats`, ctx %, servers as links); its project, goal, links, schedule and unsaved files, which the row leaves out; overlaps and warnings in amber; model, mode and branch at the foot
  with Enter / Open (and Retry on an error). Queueing and Interrupt are in the session itself.
  A followed session's card is read-only.
- Main feeds the card through `LaneSummary.peek` (`peekOf()`: walks back from the transcript's end to this
  turn's prompt, stopping at 5 lines; the last 6 edited files and a count; mode, effort, running shells,
  queued messages) and `LaneSummary.ask` (`askOf()`: plain permissions only, hunks capped at `ASK_LINES`).
  Both are bounded so the lanes push stays cheap.
- Compact rails (like Zen's compact mode, 2026-12-09): each rail's right-click menu and the View menu have "Compact ... hide until hovered"
  (`useRailAutoHide` / `useDetailsAutoHide` in `viewPrefs.ts`, per machine). Its grid column goes to 0 (`.l-auto`,
  `.r-auto` on `.body`); a 6px hot edge (`.edge-hot`) at that side of the window slides the rail out over the work
  area (`.l-peek`, `.r-peek`), and it slides back 100 ms after the pointer leaves it, not while a menu is open
  (`peekSide` in `App`, a class set on the body directly so a peek never re-renders the app). What slides out is always the expanded form (the full session rail, the full Details), even when that rail is
  set to collapsed.

## Suggestions (design S1, 2026-12-09)

One card near the top of the open Details, under Needs you (`Suggest.tsx`), like Siri Suggestions: the thing that matters most right
now, with one action. Since 2026-12-21 it is only for anomalies: what needs you (asks, inbox questions, finished
sessions, uncommitted work, a job about to wake) is the rail's, Ctrl+J's and Details' job, not repeated here.
With several, dots page through them; x hides one until it changes. Most urgent first:

- this account's 5 hours past 85% while another account has room: a live countdown to the reset, the dots, Switch;
- the project pushes as the wrong GitHub account: Use the other one here;
- the card this session pinned itself (the `pin_card` tool: a countdown, a progress, a note; one per session, kept
  two hours by default, told to be used rarely).

All but the pinned card are the app noticing things (no tokens). Details is handed only its own session, so the card
reads every session through `useChatLanes()` (Renderers.tsx).

## Secondary screens (2026-12-21)

Servers, Usage and Council each open in the center with the same anchor first in their
header: `BackToSessions` (ui.tsx, a `‹ Sessions Esc` key that sends `TO_SESSIONS`) beside the screen's name, and
the Go menu ticks the one on screen. Esc goes back to the sessions from any of them when nothing inside took it (a
field, a dialog, a menu, a waiting box; the listener in `App`). `QUILL_VIEW=servers` / `usage` open them.

## Rail rules (2026-12-09)

Both rails (the session rail on the left, Details on the right) follow the same rules, so a control is where you
expect it on either side. New rail controls follow them too.

1. Three forms, the same words everywhere: **Open** (full width), **Collapsed** (56px on the left, 48px on the right), **Compact** (no width; slides
   out over the work area from its window edge for the pointer, for keyboard focus inside it and for the tour). Menus say "Collapse the sidebar" / "Open the
   sidebar", "Collapse Details" / "Open Details", "Compact: hide until hovered".
2. One key per rail toggles Open and Collapsed: Ctrl+Shift+L (sessions), Ctrl+I (Details; Ctrl+Shift+I does the same).
3. The collapse / open button has the panel icon of its side: the sidebar's is first in its head
   (ADR 0042), Details' (`DetailsToggle`) is at its upper right, under Windows' own buttons, at the same spot open and collapsed (ADR 0044).
4. Sections fold by a click on their name. Fold all is in each rail's right-click menu.
5. Right-click anywhere on a rail that has no menu of its own (a session or a project have theirs) opens the rail's
   menu, always laid out the same: the rail's name; what it shows (checkboxes, Details only); a rule; Compact; a rule; Fold all;
   Collapse / Open with its key.
6. Every right-click menu the app draws is a rack unit (design P1, `RackMenu.tsx`): a gutter with the lamp of what it
   acts on and its name reading down, groups under small mono rules, 30px rows with a line icon and a key cap,
   toggles as small squares that light. The session menu (`SessionMenu.tsx`) shares the look and gains Close tab
   (Ctrl W); the project menu (`ProjectMenu.tsx`) keeps the name and note on Enter or when the menu closes, and a colour
   applies on click.
7. A rail never hides a question that needs you ("Needs you" in Details cannot be turned off).

## Persistence and processes

| File (`%APPDATA%\quill`) | Written by | Holds |
|---|---|---|
| `lanes.json` | `save()` (300 ms debounce, async temp-file-and-rename via `laterWriter()`; a pending change is written synchronously on quit) / `restore()` | open sessions: cwd, conversation id, resume plan, names, account, seed, follow flag, team links (`savedId`, orchestrator, peers, role, team note, allow orchestration); focus; last limits |
| `lane-pids.json` | `writePids()` (150 ms debounce, same `laterWriter()`) | Claude process pid per session, read by the user's `ports.ps1` |
| `closed-names.json` | `keepClosed()` (300 ms debounce) | the app's rename, generated name and close time of the last 500 closed conversations |
| `trusted-folders.json` | `trustFolder` channel | folders whose third-party settings were accepted |

Each session runs the user's installed `claude.exe` when present (`claudeExecutable()`).

`scanPorts()` (every 15 s, with `refreshGit()`; at most every 5 s unless a Claude pid changed) maps listening
dev ports (netstat, dev ranges only) to sessions by walking each listener's process ancestry up to a session's
Claude pid; ports show as chips. `refreshGit()` keeps branch and dirty count current: one read per repo root at a
time (sessions sharing a repo share it, answers reused while fresh), on a turn's end, 300 ms after focusing a
session or the window, and on the timer for sessions on screen or active in the last 2 minutes (the rest every
minute).

Main never blocks on the disk for a click: the IPC handlers behind Details, the start screen, /resume and the
editor use async fs. `listSessions` answers from a per-folder-and-scope cache (10 s, dropped when a turn
ends or a conversation is renamed or archived; `conversations()`); `recentProjects` answers from a 30 s cache and
refreshes in the background; `sessionInfo`'s memory files are cached 10 s per folder; `changeStats` answers are
shared for 1.5 s and dropped on any edit, save, revert or turn end. Closing a session ends its process 50 ms later,
after the window has the new list.

## Dev servers the app runs

The `dev_server` tool, app-owned servers in the ports list, Stop: [dev-servers](dev-servers.md).

## Worktree sessions

New session in a worktree (session menu, Session menu), the start screen's Use worktree, Merge / Discard and the sweep:
[worktrees](worktrees.md).

## Conflicts and trust

- `conflictsOf()` / `liveConflicts()`: another session edited the same file recently; shown as a
  badge and in permission boxes.
- `scanTrust()`: invisible characters (`HIDDEN_CHARS`) in CLAUDE.md and memory files are flagged.
- `checkTrust()` / `trustNoteFor()`: a repo with no commit by the user's git author, not approved before, with allow
  rules, hooks or MCP servers gets a one-time `TrustCard`.

## Session menu, colours and mouse

- Claude, Codex and Antigravity are equals (2026-12-21): Session > New session on lists all three
  (`newAgentLane` in `ipc-plans.ts`; one not signed in is off with a hint), and the start screen's usage deck lists
  every account of the three alike: a click runs the blank session on it (`setLaneAccount`, `Home.tsx`).
  The Welcome sheet's first row is Agents (whichever are signed in), and its copy names all three.
- Right-click a sidebar row or strip tile (or the Menu key / Shift+F10 on it): `SessionMenu`
  (`src/renderer/src/SessionMenu.tsx`, opened through `useSessionMenu()` in `SessionList.tsx`), Windows
  Terminal's tab menu with its wording: Change tab color, Rename tab, Duplicate tab. Between Rename and Duplicate, on a session that has run and is not working or asking: Poke: carry on (`POKE_TEXT`, sent as a prompt: pick up where you left off after the app closed under it). Pair with... lists the other open sessions: a click pairs the two as peers, or unpairs ([orchestration](orchestration.md)). Arrows and Enter
  move and pick, Tab / Shift+Tab cycle inside it at every stage, Esc / a click outside / a pick closes
  it, focus returns to the row. While it is open no Esc reaches the app (a capture-phase backstop), so
  Esc never interrupts the session behind it, and a middle-click inside it never closes the session. It fades and drops in
  (150 ms), stays inside the window, and grows with animated width and height.
- Change tab color swaps the menu for the flyout: `TAB_COLORS` (WT's 16, 4 x 4, names as tooltips),
  Reset, Custom. A swatch applies at once; Reset clears. Custom widens the flyout into `CustomPicker`:
  hue x saturation square, preview, brightness slider (pointer drag and arrow keys, Shift for bigger
  steps), More for hex and R/G/B, OK commits; Esc goes back to the swatches with the colour unchanged (focus on Custom). OK is the
  accent button, not the picked colour. A swatch's tooltip shows on hover or keyboard focus only.
- The colour is saved with the lane (`setLaneColor` IPC, `LaneSummary.color`). It is the row's swatch
  in the rail and the strip, and the `Sigil` colour in the pane header, never a row fill (ADR 0002 amendment, 0004).
- Rename tab is the F2 rename (`RENAME_EVENT`); in strip mode the session comes into its pane and the
  pane title takes it. Duplicate tab (`duplicateLane` IPC) opens a new session right after the source
  in the same folder, with its account, colour, mark, model and effort and a fresh conversation, and
  focuses it.
- Middle-click a sidebar row or strip tile closes the session (same path as the close button / Delete). The row goes
  and focus moves in the same frame, before main answers; a close main never confirms is put back after 1.5 s
  (`closing`, `optimisticLanes()`; architecture, The renderer side of the wire). Picking a session focuses it the
  same way (`focusSession()`).

## Key symbols
- `src/main/index.ts`: `Lane`, `addLane()`, `closeLane()`, `focusLane()`, `statusOf()`, `summary()`, `laneName()`, `customTitle()`, `alert()`, `updateTitle()`, `save()`, `restore()`, `refreshGit()`, `byId`, `setRoot()`, `peekOf()`, `askOf()`
- `src/main/wire.ts`: `LaneSummary`, `LaneStatus`
- `src/main/agenttools.ts`: `refineName()`
- `src/main/ports.ts`: `writePids()`, `scanPorts()`
- `src/main/conflicts.ts`: `conflictsOf()`
- `src/main/trust.ts`: `scanTrust()`, `checkTrust()`, `trustNoteFor()`
- `src/core/panes.ts`: `Panes`, `MAX_PANES`, `settle()`, `follow()`, `beside()`, `pair()`, `changeLayout()`, `unfold()`, `closeWindow()`, `focusAfterClose()`, `putWith()`, `meters()`, `paneDrop()`, `canDrop()`, `SWAP_FROM`, `packSlots()`, `slotCells()`, `quadArea()`, `focusTracks()`, `tabMoves()`
- `src/renderer/src/WindowTabs.tsx`: `WindowTabs`, `WindowTabsCtx`, `TAB_MS`
- `src/renderer/src/Meters.tsx`: `WindowMeters`, `CardMeters`, `metersOf()`
- `src/renderer/src/CompactKey.tsx`: `CompactKey`
- `src/renderer/src/PaneGrid.tsx`: `PaneGrid`
- `src/renderer/src/PaneCard.tsx`: `PaneCard`, `WaitingMark`
- `src/renderer/src/App.tsx`: `App`, `STRIP_BELOW`, `PANE_SPLIT_KEY`, `RAIL_KEY`
- `src/renderer/src/Pane.tsx`: `Pane`, `PaneLamp`, `PaneNow`, `TabLamp`
- `src/renderer/src/instant.ts`: `focusSession()`, `takesKeys()`, `useAnswerGuard()`, `stampMove()`, `useSteady()`, `TickPause`
- `src/renderer/src/common.ts`: `clock()`, `stepWords()`, `nowWords()`, `yourQueue()`, `compactSession()`, `compactRule()`, `compactRuleOf()`
- `src/renderer/src/DetailsUnits.tsx`: `useGitInfo()`, `useScripts()`, `LimitsUnit`, `NotesUnit`, `FilesUnit`, `OutlineUnit`
- `src/main/ipc-git.ts`: laneGitInfo, laneGitAction, laneScripts
- `src/renderer/src/Details.tsx`: `Details`, `UnitHead`, `DfRow`, `DetailsWorkflow`
- `src/renderer/src/DetailsNow.tsx`: `NowBlock`, `useNow()`, `DetailsToggle`, `detailsNext`, `revealInDetails()`, `askWords()`
- `src/core/now.ts`: `nowSummary()`, `planLine()`, `diffLine()`, `resultText()`, `showsAll()`
- `src/renderer/src/Start.tsx`: `Start`
- `src/core/recents.ts`: `sidebarModel()`, `reopenMoves()`, `openOrder()`, `asOpened()`, `laneOrderOf()`, `closedRoom()`, `lastHad()`, `closedWhen()`, `historyWhen()`, `monogram()`
- `src/core/pastlist.ts`: `PastList`
- `src/core/closed.ts`: `readClosed()`, `mergeClosed()`, `pruneClosed()`
- `src/main/closednames.ts`: `keepClosed()`, `closedName()`, `named()`
- `src/main/ipc-servers.ts`: `pastChanged()`
- `src/renderer/src/Sidebar.tsx`: `Rail`, `RailStrip`, `StripPeek`, `SessionRow`, `PastRow`, `Projects`, `Lists`, `Foot`
- `src/renderer/src/past.ts`: `useSidebarModel()`, `reopen()`
- `src/renderer/src/ActivityMark.tsx`: `ActivityMark`, `StateMark`, `railKind()`, `markKind()`, `TideDefs`
- `src/renderer/src/SessionList.tsx`: `sessionDrag()`, `useSessionMenu()`, `Swatch`, `RailFiles`, `FilesOverlay`
- `src/renderer/src/SessionMenu.tsx`: `SessionMenu`, `TAB_COLORS`, `CustomPicker`
- `src/renderer/src/MenuBar.tsx`: `MenuBar`, `MenuApp`, `MenuPane`
- `src/main/wire.ts`: `WinAction`, `WinInfo` (the winAction channel)
- `src/renderer/src/SessionRail.tsx`: `stateCounts()`, `usePeek()`, `PreviewCard`, `askAnswers()`
- `src/renderer/src/ui.tsx`: `Sigil` (per-project pixel mark)

## Traps
- A new way to list saved conversations has to answer from `demoConversations()` in a demo run, as `listSessions` and `pastConversations` do, or a screenshot shows real titles.
- Demo and snapshot runs must never call `save()` or `writePids()` for real; both return early
  on `DEMO` / `SNAPSHOT`.
- Focus a prompt that may still be rising with `preventScroll`: a scroll into view would leave the dock or the pane shifted.
- A hidden tab's pane stays mounted: a window-level listener or a portal menu inside a pane checks its session's id, `active` or `TickPause`,
  or it acts for a session you cannot see.
- Action handlers use `byId`, never `focused()` (ADR 0006).
- Port scanning uses netstat because `Get-NetTCPConnection` is far too slow here.

## Verify
- Panes: `bash scripts/shots.sh <dir> main split stacked grid` (one pane with the live header; side by side;
  top / bottom; the 2x2 grid with focus on a working session, so the waiting one shows its dimmed box).
- Focus mode and windows without the keyboard: `bash scripts/shots.sh <dir> focus-tl focus-tr focus-bl focus-br focus-2 focus-3 focus-rest quiet quiet-marks`, and `npx tsx scripts/perf/probe-windows.ts [--motion <dir>]` for the input (clicks, keys, carets, scroll places, answers, reduced motion).
- `bash scripts/shots.sh <dir> main split blank inspector narrow narrow-files session-menu session-menu-colors session-colors session-custom`
  (the last four open the right-click menu, the menu then Change tab color, the colour flyout and the custom picker on the Harbor demo session). The snapshot
  window is 1600x1000 cut down to the display, or exactly the size `QUILL_SNAP_SIZE` gives, which may exceed the display (full rail); `narrow` and `narrow-files` (renderer-only views) force strip
  mode and lay out at 1280x800 scaled by 1.25, the second with the file overlay open.
- Sidebar: `bash scripts/shots.sh <dir> main projects-open usage-card strip strip-peek strip-usage strip-projects narrow narrow-hover rail-peek rail-peek-needs`. `rail-peek`
  opens the card of the first working session, `rail-peek-needs` of the one that needs you, `narrow-hover` the same from the strip's peek.
- Menus: `bash scripts/shots.sh <dir> menu menu-session menu-edit menu-go menu-alt` (View, Session, Edit and Go
  open; the list in Alt mode with access keys underlined).
- Details: `bash scripts/shots.sh <dir> details-busy details-open details-thin details-quiet inspector tabs-grid-thin`.
- Persistence: check `lanes.json` only in a real run the user starts; never overwrite his.

## Window edges and menus
There is no title row ([ADR 0042](../decisions/0042-rail-and-no-title-row.md)); Windows' own min / max / close (`titleBarOverlay`, 138 x 32px) lie over the top right corner.

- The window drags by `.sb-head` (the sidebar's head), and by `.win-drag`: the gutter along the top (`--gap-top`) and the empty band over Details. Buttons in them are
  `no-drag`. Never a pane header: a drag region swallows every mouse event and maximizes on a double-click.
- Details starts below the buttons. With Details thin or compact, `--corner` (set by `areaStyle()` in `App` on the top right area only) keeps that
  pane's header clear of them by `--cap-over`; the other center screens start lower.
- `MenuBar` (`src/renderer/src/MenuBar.tsx`) is always mounted in `App`, as it owns the palette, About and the Alt tap. Its list of titles shows
  over the sidebar's More key (`.rl-menu`, `OPEN_MENUS`), or at the window's bottom left while the sidebar is hidden. Its first five, Files, Servers, Team, Skills and Commands, act by themselves
  (`MenuDef.run`) and Settings comes next; a rule, then the menus. An Alt tap starts on Session, below them.
- Menus and items (each calls the same function as its shortcut; `MenuApp` is built in `App`, and the pane's
  part comes from `PaneApi`: `command()` runs `/resume`, `/rewind`, `/help` through `runLocalCommand()`, `find()`
  opens transcript mode with its `/` search):
  - Session: New session (Ctrl+Shift+N), Resume… (`/resume`), Rename… (F2), Split right / Unsplit (Ctrl+\),
    Fork from last message (the rewind dialog's fork on your last message), Rewind… (Esc Esc), Close session.
    Resume, Fork and Rewind are disabled mid-turn; Rewind also on a followed session.
  - Edit: Undo, Redo, Cut, Copy, Paste, Select all, done on the element that had focus before the menu opened
    (main's `winAction` channel: `webContents.undo()` etc., as native menu roles); disabled where they cannot
    act. Find in transcript.
  - View (checkmarks): Session list (Ctrl+Shift+L), Files (Ctrl+Shift+E), Thin Details (Ctrl+I)
    Transcript mode (Ctrl+O), Wrap long lines (Alt+Z), Follow edits (Ctrl+Shift+F).
  - Go: Next session needing you (Ctrl+J, with the count), sessions 1-9 in the sidebar's order with their state dot
    and Ctrl+N (check on the focused one), then Servers, Usage and Council (Schedule and Queue were removed in
    ADR 0033).
  - Window: Minimize, Maximize / Restore; in dev also Reload (F5) and Toggle devtools (F12).
  - Help: Keyboard shortcuts (`/help`), About (`APP_NAME`, app, Electron and Claude Code versions).
- Mouse: a click on a title or 120 ms of moving over it opens its menu, the More key, a click outside, a resize or the window losing
  focus closes. A click on a drag region does not reach the page, so it does not close an open menu.
- Keys: see [composer-and-keys](composer-and-keys.md). While the list holds the keyboard it carries
  `aria-modal`, so the app's other key layers stand down (deliberate, commented in `MenuBar`).
- The View menu holds layout only (session list, Files, Details, transcript mode, follow edits for this session, the compact sidebar and Details) and ends with Chat settings…; the chat's preferences (dense transcript, wrap, turn times, Now header) live only in Settings > Chat since 2026-12-21, their keys unchanged.

## No status bar
The window has no bottom status bar: its counts (working, needs you, finished) repeated the session list, and the
space goes to the panes. Ctrl+J still jumps to the next session that needs you (its row and its tab show which).
Toasts float over the bottom-right corner (`toast-float`); the empty live region stays mounted for screen readers.

## Details: what the CLI needs a command for
`Details` (the 240px column, Ctrl+I; it follows the focused pane) is the home for what terminal Claude Code makes
you run a command to see or change, laid out as one command list in the terminal's mono type (design "F"):

- Header: name with its swatch, then branch (`*` when dirty; its tooltip has the folder and the Claude version) and three keys: Copy resume (`CopyResume` with
  `icon`), Rename (`RENAME_EVENT`, as F2) and the menu (`DetailsMenu`). Startup warnings sit under it.
- The Now block (`NowBlock` in `DetailsNow.tsx`, ADR 0044), from `nowSummary()`. A section with nothing to show is absent:
  - Needs you: a raised card with the ask in plain words (`askWords()`; Enter or a click focuses its box in the pane), files with hidden characters
    (a click opens them), a crashed server (a click opens its log, Restart, Dismiss and Full log under it) and a failed check (a click goes to its Check row; Run).
  - Plan: `Step 4 of 7`, the current step, a bar with a segment per step; the steps open from the figure (open by themselves up to five). Only the
    session's task list counts, or its todo list (TodoWrite, Codex's plan) while it has no task list. All done, an x dismisses it until the list changes or Ctrl+T, which opens the steps.
  - Agents: the running ones, three then "Show N more": its assignment, time (`runFrom`, without the gaps between runs), then its kind and latest step. A click opens the agent; Stop shows on hover.
  - Changes: lines added and removed (`changeStats`, only read in `useNow()`; its answer is keyed in lower case), the file count and how many have no measured lines. Asked again, 200 ms after the last change,
    when `LaneSummary.changeRev` goes up: `dropChangeStats()` bumps it for the folder on every edit, save, revert, checkpoint rewind, git action here and turn end. Known gap: a background shell that writes files between turns does not bump it. The files open from it, most
    changed first, eight then the rest, then the files outside the project. A click opens the diff via `openChangeIn()`.
  - Servers: [dev-servers](dev-servers.md).
  - Usage: context (a click opens the Context display), 5 hours and week (a click opens Usage) with the even-pace mark, each with a card (`Hover`) on hover and keyboard focus: tokens in use and in all once context usage has arrived (`noteTokens()`: with the running turn, but on Antigravity only up to the last finished one, as its live count is in another unit), resets, pace. Then Compact and Clear. Full, Slim
    (context only) or Off (Compact and Clear become rows of Session).
  - Which of Plan, Agents, Changes and Servers are unfolded, and a dismissed plan, are kept per session for the window's life, over a collapse too. An open server log is not.
- The units under it, the rack (2026-12-22; `src/core/viewprefs.ts`, `useDetailsRack()`): twelve units (`DETAILS_UNITS`), each of which can be hidden, folded (a click
  on its bar) and moved, per machine (`quill.detailsOrder`, `quill.detailsHidden`, `quill.detailsFolds`, `quill.detailsDisplay`;
  an unknown name in them, like the old `context`, is ignored). `DetailsMenu` (the menu key, or a right-click anywhere in
  Details) has the presets (Studio, the default; Builder; Orchestrator; Minimal), Usage's size, the units with
  up / down keys, and Reset. The Now block is not a unit: it is always first and cannot be hidden. Tasks is one only in stored racks (`IN_NOW`): the menu leaves it out. A unit with
  nothing to show hides itself. By default all are folded, under a "More" label, and Quick actions is off. A rack
  stored on a preset from before 2026-12-23, or as Studio was before the Now block, moves to that preset as it is now (folds you changed stay); any other keeps its choices and gets the
  newer units beside the ones they usually follow (`detailsRack()`).
- A unit is a quiet heading (`UnitHead`, a button that folds it) over its content. Folded, it also shows a lamp for a state and a readout (`2 to push · 5 modified`, `1 running`).
- No filter box (removed 2026-11-24 at the user's request; its plumbing and Ctrl+Shift+K went 2026-12-21). Row buttons take Up / Down and Tab, Enter runs one, Left / Right step
  effort.
- Design DA (2026-11-24, an instrument stack): each unit's rows sit in one well (`.df-well`); Session and Project rows
  read as printed label and value, without icons; Work rows (files) are mono.
- Rows (`DfRow`), by unit, each showing its current value or command hint:
  - Session: Verify
    (verify before done, on / off: [orchestration](orchestration.md)), Thinking (Alt+T's toggle), Fast mode (sends /fast when idle) and what will wake the session, with Cancel, come first; then Model (opens an inline list from `State.models`), Effort (Enter steps up and wraps, the chevrons or
    Left / Right step over the model's levels), Mode (inline list, `Shift Tab` hint).
  - Work (what the Now block leaves out): running shells (click opens the view, Stop beside it), a server that ended without crashing (its output, Restart,
    Dismiss), Review changes (another agent reads what is not committed; a worktree with commits has Review the branch
    instead), and a workflow run's tree (`DetailsWorkflow`) while `detailsRuns()` lists one.
  - Git (while the session's folder is a repo; `useGitInfo()`, `laneGitInfo`, read again on a branch, dirty, turn or edit
    change and when the window comes back): its sync (`2 to push · 1 to pull`, In sync, Local branch; the branch itself is in the header), Fetch, and Pull when
    there is something to pull (fast-forward only); the working tree (`3 modified · 1 untracked` or Clean, a click opens
    Changes) with Commit (asks the session to), Stash (tracked files) and Pop; New worktree, or this worktree's Merge /
    Discard / Review / Open PR; the last commits (a click copies the hash). `laneGitAction` refuses Pull, Stash and Pop
    while any session works in that folder. There is no push (ADR 0010). With the unit hidden, the worktree's rows are in Work.
  - Scripts (`useScripts()`, `laneScripts`, `src/core/scripts.ts`): Check first (`PASS 4.2s` / `FAIL` / never run, with Run:
    [projects](projects.md); in Work when Scripts is hidden), then what package.json, the Makefile and pyproject.toml's poe
    tasks can run, eight then 'Show all'. A click types it in the session's Terminal tab (`RUN_IN_TERM_EVENT`,
    `runInTerminal()`), in a new terminal when the open one is busy. A name a shell would read as more than a name is left out.
  - Limits (`LimitsUnit`): every other signed-in account (this session's too unless Usage is on Full) with its mark, a dot on the one this session runs on, the 5-hour window on ten
    segments, its percent and when it resets (the week in the tooltip); a click opens Usage. Ask, on another agent's account
    while there are changes to review, is Review changes by that agent. Hidden with one account and Usage on Full.
  - Files (`FilesUnit`): the rail's tree in a scroller with a filter over every project file. A click opens beside the chat;
    Shift+click (or @ on a found file) puts the path in the prompt.
  - Outline (`OutlineUnit`, from two prompts on): your prompts with the files each changed and a red lamp where an error came up;
    a click takes the chat there (`JUMP_TURN_EVENT`).
  - Coordinating (`TeamUnit`): whether it may orchestrate without asking, its orchestrator, workers, peers and watched
    sessions with their keys, + Pair session, Stop all and the team note ([orchestration](orchestration.md)). Its lamp is
    red while one of them needs you, the working colour while one works.
  - Notes (`NotesUnit`): a note on this session (this machine only, `quill.sessionNote:<conversation>`; before the first prompt it
    is held by session id until the conversation begins; Continue on... takes a copy along), then the note on its project ([projects](projects.md)), not for a
    session in Unsorted. Edited in place, saved on leaving it or Ctrl Enter.
  - Quick actions: Review, Check, Worktree and Split as keys, only those that apply now.
  - Project: Connectors (one row: connected / failed / not signed in, or how many are configured on Codex and Antigravity; a click opens the pane's /mcp manage screen via `openMcpIn()`), Edit memory (`sessionInfo`: the instruction files its agent reads; one file
    opens, several list), Conversations in this folder (New, the five newest, Show all), Accounts (with more than one and Limits hidden: when each window resets, opens Accounts).
- A followed session is read-only: Session rows, Compact / Clear, the ask and Stop are disabled or
  hidden.

## Home screen (launcher)
A new session's empty transcript shows `Start` (`Start.tsx`), which is `Home` (`Home.tsx`) for every blank session: the
usage deck, Target, Start and Resume (what each does: [projects](projects.md)). No session counts and no project list
there since 2026-12-22, the rail has both. In Resume, Up / Down move, Enter resumes (in its own folder with
`openSessionIn`, or `openConversation`; an open one is focused), Esc clears the search, then goes back to the prompt.
Changing the folder, project or agent can replace the blank session with a new one: its unsent prompt goes along
(`Carry` in `Pane.tsx`). The screen lays itself out by its own width (`@container hm`), so it fits a split pane.

## Terminal tab (2026-12-11)

A third pane tab beside Chat and Changes (Alt 3, or Ctrl+` from anywhere and back), like VS Code's terminal: each
session can have several terminals (`Terminal.tsx`, `TerminalView`): a strip of them (number and shell, x kills
one), + for a new one (Ctrl+Shift+`, `NEW_TERMINAL_EVENT`) and a shell picker (PowerShell 7 or Windows PowerShell,
Command Prompt, Git Bash: what is installed, `shellInfos()`). Each is a real shell on a pseudo console
(`src/main/terminals.ts`, node-pty's prebuilt binaries, `@lydell/node-pty`), keyed `<session id>#<n>`, in the
session's folder and with its environment (`laneEnv()`: the Claude account, the project's GitHub account), drawn with
xterm.js in the chat's 16 colours (`SCHEME` in `Ansi.tsx`) on its pane's window, ink and readout colours (`termTheme()`). VS Code's keys: Ctrl+C copies when text is selected
and interrupts otherwise, Ctrl+V and Ctrl+Shift+C / V paste and copy, right-click copies a selection or pastes,
Ctrl+F finds (Enter, Shift+Enter, Esc), links open in the browser; while a terminal has focus every other key is
its own (Alt 1-3 and Ctrl+` excepted). Terminals keep running across tab and session switches (up to 400 KB of
output redraws one), end with the session (`killSessionTerminals`) and on quit; an exited one restarts on Enter.
IPC: `termShells`, `termStart` (returns the output so far), `termInput`, `termResize`, `termKill`, and `termData` /
`termExit` to the window. The demo probes cannot start a shell (node-pty reads output on a worker thread, paused
under `--inspect-brk`); `npx tsx scripts/perf/probe-terminal.ts <outDir>` checks the tab and the view.
