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
  It leads the rail row (`src/core/rowname.ts`) and is all the strip shows of the session. `LaneSummary.name` keeps the emoji,
  so the window title, hover card and search show it too; a tab draws it as its swatch. It never changes the tab colour.
- Each Claude process gets `QUILL_LANE=<id>` plus the account's env, so hooks and scripts can tell
  which session they run in.
- Lazy start: showing, focusing, restoring or loading a session never starts its Claude process. It starts
  on the first action that needs it (a prompt, the `/` menu's `loadCommands()`, `/mcp`'s `refreshMcp(true)`,
  `/context`, a rewind), through `Session.startSoon()`, which runs `startQuery()` after the current IPC
  reply and wire push have gone out (`query()` spawns `claude.exe` synchronously, 300-400 ms on Windows).
  Until it reports, the `/` menu shows the last list any session got (`lastCommands`) and `/mcp` the last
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
  sessions in no window (needs you, then working, then the rail's order), then tabs from the fullest window.
- Header on this fork, one 40px line: the tabs and + (`WindowTabs`), at least 28px of empty header (`.pnx-pad`, never a control), the state word, clock and step
  with folder · branch (`.pnx-info`: what does not fit is not shown), Chat / Changes / Terminal, the Ctrl key, split, close window. A tab is its swatch, a mark while it works, needs you or has stopped
  (`markKind()`), and its name; under 88px wide only the swatch (or two letters) in a ring of the state's colour, with a dot when it needs you.
  The tab in view keeps about 12 characters until the others are squares, then trades its mark for the ring, and is never without letters. A click shows a tab, a double-click on the one in view renames, a middle click or
  Delete takes it out; Left / Right move the keyboard along the strip, Enter shows. + lists New session, sessions in no window (Open), those in another (Move here), then Split and Close window. After a tab, window or menu goes, `focusTab()` puts the keyboard in the prompt or box of the tab in view, else on that tab. The views are icons under 700px, 900px with several tabs; under 400px the split and close buttons go (they are in +), except one that has the keyboard. Tabs that do not fit scroll, with a fade at the edge. The strip reads
  `WindowTabsCtx`, not `Pane`'s props, so a push for another session does not re-render the pane. The next three entries are upstream's header; its states, clock and step rules still hold.
- Pane header, two rows on the left (2026-12-22): the name over folder · branch, so the state, clock and step (`PaneNow`)
  keep their room; the step gives way first, the title next. No port chips: the tabs carry lamps (`TabLamp`): Terminal amber while a command runs
  (`LaneSummary.termBusy`: `TermBusy` in `src/core/termbusy.ts` takes a command as running from Enter until the prompt's ending
  is back, so an unusual shell prompt shows no lamp). The open tab is lit.
- Under it, design H3 (2026-11-25) over design B: no chips. The lamp is visually hidden (kept for screen
  readers); `PaneNow` leads with the rail's long wave (`StripWave`, seven cells, five in a split; done stays lit here),
  the state word in its colour (WORKING, AGENTS, WAITING, DONE, STOPPED), the time and the step as plain text (coral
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
  This fork ([ADR 0040](../decisions/0040-calm-conversation.md)) dims neither: the pane with the keyboard has a lavender ring (ADR 0043), and a waiting box keeps the capped height and the hint.
- Small panes (container `pnx` under 760px): the step goes from the header, the status line keeps
  its first line and the prompt card sheds hints (composer-and-keys, Prompt card); under 680px the Ctrl key goes, under 600px the clock, under 560px the state word.
- Ctrl+1-9 and Ctrl+Tab follow the rail's displayed order (`railOrder()`: grouped by project, see below); Ctrl+J walks every blocker in that order (in
  the other pane while split; `blockerOf()` in `App`): a permission, plan or question box, an error, and a finished
  worktree session with commits its main branch lacks (ready to merge); a toast names what it is and 'N of M'; Ctrl+Shift+N new session (Ctrl+T opens Details on the plan's steps).
- Layout (ADR 0020, 0042): `Rail` is 268px (`--rail-w`); below `STRIP_BELOW` (1440px) window width or while split,
  `RailStrip` replaces it (84px) and the file
  tree opens in `FilesOverlay`, which closes when the strip goes (wider window, unsplit). `Details` is 240px; Ctrl+I collapses it to a 48px strip.
- Manual rail toggle: the button at the left of the rail's head, or Ctrl+Shift+L, expands or collapses the rail (`toggleRail()` in `App`). The pick (`railPick`,
  `RAIL_KEY` in localStorage) wins over the automatic strip until the user toggles back or the window
  state comes round to it (wider window / unsplit after an expand, narrower / split after a
  collapse), when it clears to automatic. Only a real change of the automatic state clears it: not the
  first render, nor the panes and their states filling in at startup. An expanded rail over a narrow window docks and narrows the
  chat instead of overlaying it: the choice is deliberate and lasting, and an overlay that stays open
  would hide the transcript's left edge.
- Order (ADR 0004 amendment 2026-11-15; ADR 0030): `railGroups()` in `SessionRail.tsx`. Flat: one list in the
  order sessions were opened. Projects: your projects in your order (empty ones too), sessions in creation order
  inside each, then Unsorted (docs/systems/projects.md). Nothing re-sorts on a state change.
  Each group is stacked like Details' sections (2026-12-09; was the boxed unit R3b, then F1 rules): a 24px gutter
  with its most urgent lamp on top and its name reading down in the project's colour (a click folds; its name opens
  the project's menu, docs/systems/projects.md), a hairline between projects, its sessions beside the gutter,
  + at the gutter's foot on hover; folded, one 26px line (lamp, name, what matters: "1 needs you"). Details'
  sections fold the same way and ease their height (studio.css). The strip is 84px wide. Neither rail counts sessions by state (2026-12-09): each row's mark says it.
  The unit of the project whose page is open is lit. + New project follows
  (recent projects with nothing open are on Home, not the rail, since 2026-12-09).
  The rail, the strip, Ctrl+1-9, Ctrl+Tab and Ctrl+J all use `railOrder()` (`displayOrder` in `App`), so a
  row's Ctrl number is its position on screen. Retargeting a blank session moves it into its project's group.
- Order (2026-12-22, ADR 0004 amendment; the rules are `src/core/railorder.ts`, no DOM): **Manual** is the default and never
  moves by itself. Recent, Status and Name (A-Z) are picked under Sort in the rail's right-click menu (or the strip's),
  kept per machine (`quill.railSort`, `useRailSort()`); while one is on, a small key in the rail's head says which and
  opens that menu. They sort inside each project; projects keep your order. Pinned sessions (`LaneSummary.pinned`, Session
  menu, Pin to top / Unpin, the `lanePin` channel) come first in their project under any sort. In Manual a worker follows
  the session that started it. While Ctrl is held, Ctrl+Tab walks the order it started with (`tabRing` in `App`), as
  looking at a session can move it under Status.
- Drag a session onto the top or bottom half of another, in the rail or the strip (`useRowDrop()`): a line shows where it
  lands, the drop sends the whole order (`laneOrder`; main's `lanes` array is the manual order, saved in `lanes.json`), plus
  `laneProject` when it lands in another project. Dropped in a sorted list, the order on screen becomes the manual one
  with that move. No line where it could not stay (`canDropBeside()`: across pinned and not pinned, a worker away from
  its boss). Dropping on a pane still opens or swaps it there. Projects drag by their gutter ([projects](projects.md)).
- Alt+click a row or strip item, its Split key on hover, or Split in the preview card opens the session beside the one
  you are in (`openBeside`).
- A row carries its agent's letter (`C`, `X`, `A`) only while the open sessions run on more than one agent, a pin when
  pinned, and steps in under an elbow when it is a worker right below its boss (`workerRows()`).
- Above the list: the limits table (`UsageTable`, [accounts-and-limits](accounts-and-limits.md)), New session, the needs-you button (`.needs-btn`:
  the next waiting session not on screen, `+N` when more wait), then the Sessions line: the sort key when not Manual, Search, Flat / Projects;
  a folded project shows its sessions on hover (a flyout beside the rail: each with its wave, a click opens it;
  2026-12-11), then the filter box (`Filter sessions`, Ctrl+P), hidden until Ctrl+P and gone again once it is empty and loses focus
  (2026-12-10): it narrows the rows
  by name, folder or branch (numbers stay those of the full order), Enter opens the first match, Down moves
  to the rows. Under the field, All / Needs you / Working / Errors with their counts narrow it by state too (2026-12-22;
  a second click on the lit one goes back to All). Esc clears the text, then the state, then closes the box. Ctrl+P in strip mode expands the rail first. The pager's Ctrl+P
  (transcript mode) and the list dialogs' Ctrl+P take it first.
- Group header (`.rl-uhead`): the project's name, its count, a fold key. A click folds the group (`RAIL_FOLDS_KEY`, per
  machine); folded, it says what is inside (`1 needs you` in coral, `1 stopped`, `2 working`, `1 idle`). A
  group unfolds when one of its sessions takes focus (Ctrl+1-9, Ctrl+J, a new session); the filter shows every
  group open.
- `LaneCard` is one line (ADR 0042): `Swatch` (the title's emoji from `LaneSummary.swatch`, else the tab colour, else a plain mark), name,
  unsaved dot, `follow` while following the terminal, a lamp when it runs dev servers, and at the end `markKind()`'s state (the wave while
  working, compacting, waiting on its agents, at a limit or stopped; a speech mark when it needs you) or else a compact `4m` / `2h` since it
  finished. Split and close take that place on hover. The Ctrl number is in the hover card. In the strip the state is a ring (`rl-is-*`). Each project's rows sit in a recessed
  well (`.rl-well`), and every row has a second line (`.rl-ex`, ADR 0020 amendment 2026-11-25): what it is doing
  (latest tool), `Done · N files changed` or the gist, `Idle`; a session whose turn is over but whose sub-agents
  or workflow or background shell (run_in_background, counted as `shells` since 2026-12-08) still run (`bgLive`) says `Waiting on N agents · <types>`, `Workflow · <phase>` or `Waiting on N background shells` in teal, keeps a
  dimmed rolling wave, counts as working, and a running workflow adds a phase bar (`.rl-wf`, `2/4`). An exception
  replaces that line: the ask (`Approve edit · file.tsx`, `A plan is ready for you`, `Claude has a
  question`) in coral, the error with Retry in rose, an overlap (`Overlaps <session>`, click opens it beside)
  or invisible text in amber. Folder, ports and context are in the preview card. Bold = unread. No row fill except focus, on screen, and hover / preview.
- Linked sessions carry a link mark, and the rail's foot has a Team key that opens Orchestration (docs/systems/orchestration.md).
- `StatusGlyph` is the Fine wave (ADR 0024, `src/core/wave.ts`): the braille frames drawn as 2px pixel dots (12 x 11px SVG); while
  working the 24 frames slide in a one-line clip by a stepped transform (`.st-wave`, delay from the wall clock so
  every row rolls in step), waiting `⣿⣿` pulses in two steps, done `⣠⣾`, error `⣷⣄`, idle `⣀⣀` are still; coloured by state
  (teal working, coral needs you, green done, rose error, grey idle). A picked tab colour is the row's
  swatch (`--tab`, class `tabbed`); beside an emoji, which has taken the swatch, it is a bar at the row's edge.
- Right-click the rail (not a
  session or a project, which have their own menus) for `RailMenu`: Show what each session is doing (the second line
  for every session; compact, the default, keeps it only for a session that needs you or stopped), Flat / Projects, Sort, Fold all projects
  (Show all projects once every one is folded), Collapse the rail (`RAIL_TOGGLE_EVENT`). The tick is kept per machine (localStorage `quill.railDetails`).
- Strip (`StripItem`, ADR 0042): sessions in the rail's order without their projects' names, each one centred `Swatch` ringed by its state (`rl-is-*`:
  working, compacting and waiting on its agents in the working colour, needs you, at a limit, stopped); without a swatch or a tab colour, two letters
  of its name (`stripLabel()`). Pinned, a scheduled job, a goal, links and an overlap or hidden-text warning are small marks at its corners. Above them the
  limits, New session, and while something needs you a key with the count that goes to the next, as Ctrl+J. The foot has the open rail's keys as icons, Servers and
  Team with a count; in a window up to 900px high, in two columns.
- `StripWave` (`railKind()` picks the drawing, `railFrames()` in `src/core/wave.ts` draws it, 120 ms a frame): working rolls; background (agents or shells
  after the turn) a lower roll, dimmed; compacting every bar up, pressed in from both ends nearly flat and back; needs you a knock (every bar up
  twice, then a pause); limit (waiting for the reset, `LaneSummary.limited`) a dot walking the flat line, dimmed; error a jagged line that dims once a
  loop; done a staircase to full, lit while unread and dimmed once seen; idle a dotted line. The colour is the state.
- A list that does not fit ends on a whole row while it is at its top (`useWholeRows()`). In a low window the limits and the file tree give way and scroll; the foot
  is always whole.
- Preview card (`PreviewCard` in `SessionRail.tsx`, opened by `usePeek()`): hovering a rail row or strip item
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
  `changeStats`, ctx %, servers as links); overlaps and warnings in amber; model, mode and branch at the foot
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
- Details can be a 48px strip instead of the column (`DetailsRail` in `Rails.tsx`, ADR 0044): the Now block's sections as an icon and a figure
  each, absent when there is nothing to show. Top to bottom: the toggle; what needs you (everything in that card, counted; yellow for a question, red for a crash or a failed check); plan `4/7`; agents; `+128` over `−34`; servers that are up; context as a ring, captioned Ctx. A hover card says it in words, and a click opens the
  column at that section (`detailsNext`, `data-now`; kept until the section is drawn, or another reveal, a collapse or another session). Beside the Council it is only the toggle (`CouncilRail`). When a key swaps the two forms with the focus inside, the toggle takes it (`holdDetailsFocus()`). Ctrl+I, Ctrl+Shift+I or the toggle switches, remembered per machine (`DETAILS_THIN_KEY`). Only Compact
  (its right-click menu) hides it, until the pointer or the keyboard reaches it. No window width collapses it by itself. In dev builds devtools moved to F12 only.
- The rail's foot (ADR 0013 amendment 2026-11-15): a `Files · <project>` row (with the count of files this
  session changed) shows or hides the file tree under the session list, as Ctrl+Shift+E does; closed by
  default (`quill.railFiles`). Open, the tree keeps its share at the foot (2/5 by default,
  the divider resizes it, `RAIL_FILES_KEY`) and the list has the rest. Under the row: New session and the collapse button.
  Since 2026-11-25 (design F2) the foot is the prompt's key panel (the CHANGED well above it went 2026-12-09:
  the Changes tab's record has the changed files) (`.pc-act.pk.rl-keys`): Files (shows / hides the tree,
  Ctrl+Shift+E; lit while open), Servers and Team. The `Files · <project>` row and the Queue
  row are gone (the QUEUE key too, ADR 0033). Under them (`RailNav`, ADR 0042): Layout (one to four windows, `setWindows()` in `App`), Commands (Ctrl+K), Settings, Menu. The collapse key is in the head, New session above the list.
- Widths (2026-12-22): the inner edge of the open rail and of open Details drags (`ColumnGrip` in `App`, double-click for
  the usual width), 180 to 340px (268) and 200 to 380px (240), clamped by `columnWidth()` in `src/core/viewprefs.ts`, kept
  per machine (`quill.railWidth`, `quill.detailsWidth`) and set as `--rail-w` / `--details-w` on `<html>` before the
  first paint. No grip on a collapsed or compact rail.
- In strip mode F2 renames in the window's tab (no card to rename in).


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

1. Three forms, the same words everywhere: **Open** (full width), **Collapsed** (84px on the left, 48px on the right), **Compact** (no width; slides
   out over the work area from its window edge for the pointer, for keyboard focus inside it and for the tour). Menus say "Collapse the rail" / "Open the
   rail", "Collapse Details" / "Open Details", "Compact: hide until hovered".
2. One key per rail toggles Open and Collapsed: Ctrl+Shift+L (sessions), Ctrl+I (Details; Ctrl+Shift+I does the same).
3. The collapse / open button has the panel icon of its side (`panel-left-*`, `panel-right-*`): the session rail's is first in its head
   (ADR 0042), Details' (`DetailsToggle`) is at its upper right, under Windows' own buttons, at the same spot open and collapsed (ADR 0044).
4. Sections fold the same way: a click on the section's side label folds it to one line (lamp and name). Fold all /
   Show all is in each rail's right-click menu.
5. Right-click anywhere on a rail that has no menu of its own (a session or a project have theirs) opens the rail's
   menu, always laid out the same: the rail's name; what it shows (checkboxes; the session rail's Sort); a rule; Compact; a rule; Fold all;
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
- Right-click a rail row or strip item (or the Menu key / Shift+F10 on it): `SessionMenu`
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
- Middle-click a rail row or strip item closes the session (same path as the close button / Delete). The row goes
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
- `src/core/panes.ts`: `Panes`, `MAX_PANES`, `settle()`, `follow()`, `beside()`, `pair()`, `changeLayout()`, `unfold()`, `closeWindow()`, `focusAfterClose()`, `paneDrop()`, `canDrop()`, `SWAP_FROM`, `packSlots()`, `slotCells()`, `quadArea()`
- `src/renderer/src/WindowTabs.tsx`: `WindowTabs`, `WindowTabsCtx`
- `src/renderer/src/App.tsx`: `App`, `STRIP_BELOW`, `PANE_SPLIT_KEY`, `RAIL_KEY`
- `src/renderer/src/Pane.tsx`: `Pane`, `PaneLamp`, `PaneNow`, `useSteady()`, `clock()`, `TabLamp`
- `src/renderer/src/DetailsUnits.tsx`: `useGitInfo()`, `useScripts()`, `LimitsUnit`, `NotesUnit`, `FilesUnit`, `OutlineUnit`
- `src/main/ipc-git.ts`: laneGitInfo, laneGitAction, laneScripts
- `src/renderer/src/Details.tsx`: `Details`, `UnitHead`, `DfRow`, `DetailsWorkflow`
- `src/renderer/src/DetailsNow.tsx`: `NowBlock`, `useNow()`, `DetailsToggle`, `detailsNext`, `revealInDetails()`, `askWords()`
- `src/core/now.ts`: `nowSummary()`, `planLine()`, `diffLine()`
- `src/renderer/src/Start.tsx`: `Start`
- `src/renderer/src/SessionList.tsx`: `LaneCard`, `Rail`, `RailSessions`, `RailStrip`, `FilesOverlay`, `useSessionMenu()`, `StatusGlyph`, `StripWave`, `railKind()`, `StripItem`
- `src/renderer/src/SessionMenu.tsx`: `SessionMenu`, `TAB_COLORS`, `CustomPicker`
- `src/renderer/src/MenuBar.tsx`: `MenuBar`, `MenuApp`, `MenuPane`
- `src/main/wire.ts`: `WinAction`, `WinInfo` (the winAction channel)
- `src/renderer/src/SessionRail.tsx`: `railGroups()`, `railOrder()`, `stateCounts()`, `usePeek()`, `PreviewCard`
- `src/renderer/src/ui.tsx`: `Sigil` (per-project pixel mark)

## Traps
- Demo and snapshot runs must never call `save()` or `writePids()` for real; both return early
  on `DEMO` / `SNAPSHOT`.
- A hidden tab's pane stays mounted: a window-level listener or a portal menu inside a pane checks its session's id, `active` or `TickPause`,
  or it acts for a session you cannot see.
- Action handlers use `byId`, never `focused()` (ADR 0006).
- Port scanning uses netstat because `Get-NetTCPConnection` is far too slow here.

## Verify
- Panes: `bash scripts/shots.sh <dir> main split stacked grid` (one pane with the live header; side by side;
  top / bottom; the 2x2 grid with focus on a working session, so the waiting one shows its dimmed box).
- `bash scripts/shots.sh <dir> main split blank inspector narrow narrow-files session-menu session-menu-colors session-colors session-custom`
  (the last four open the right-click menu, the menu then Change tab color, the colour flyout and the custom picker on the Harbor demo session). The snapshot
  window is 1600x1000 cut down to the display, or exactly the size `QUILL_SNAP_SIZE` gives, which may exceed the display (full rail); `narrow` and `narrow-files` (renderer-only views) force strip
  mode and lay out at 1280x800 scaled by 1.25, the second with the file overlay open.
- Rail redesign: `bash scripts/shots.sh <dir> main narrow narrow-hover rail-peek rail-peek-needs`. `narrow-hover`
  opens the first strip item's preview card (the Reach session, needs you), `rail-peek` the second rail row's
  (LP, working), `rail-peek-needs` the first rail row's (the needs-you card in the expanded rail).
- Menus: `bash scripts/shots.sh <dir> menu menu-session menu-edit menu-go menu-alt` (View, Session, Edit and Go
  open; the list in Alt mode with access keys underlined).
- Details: `bash scripts/shots.sh <dir> details-busy details-open details-thin details-quiet inspector tabs-grid-thin`.
- Persistence: check `lanes.json` only in a real run the user starts; never overwrite his.

## Window edges and menus
There is no title row ([ADR 0042](../decisions/0042-rail-and-no-title-row.md)); Windows' own min / max / close (`titleBarOverlay`, 138 x 32px) lie over the top right corner.

- The window drags by `.ru` (the rail head), and by `.win-drag`: the gutter along the top (`--gap-top`) and the empty band over Details. Buttons in them are
  `no-drag`. Never a pane header: a drag region swallows every mouse event and maximizes on a double-click.
- Details starts below the buttons. With Details thin or compact, `--corner` (set by `areaStyle()` in `App` on the top right area only) keeps that
  pane's header clear of them by `--cap-over`; the other center screens start lower.
- `MenuBar` (`src/renderer/src/MenuBar.tsx`) is always mounted in `App`, as it owns the palette, About and the Alt tap. Its list of titles shows
  over the rail's Menu key (`.rl-menu`, `OPEN_MENUS`), or at the window's bottom left while the rail is hidden.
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
  - Go: Next session needing you (Ctrl+J, with the count), sessions 1-9 in the rail's order with their state dot
    and Ctrl+N (check on the focused one), then Servers, Usage and Council (Schedule and Queue were removed in
    ADR 0033).
  - Window: Minimize, Maximize / Restore; in dev also Reload (F5) and Toggle devtools (F12).
  - Help: Keyboard shortcuts (`/help`), About (`APP_NAME`, app, Electron and Claude Code versions).
- Mouse: a click on a title or 120 ms of moving over it opens its menu, the Menu key, a click outside, a resize or the window losing
  focus closes. A click on a drag region does not reach the page, so it does not close an open menu.
- Keys: see [composer-and-keys](composer-and-keys.md). While the list holds the keyboard it carries
  `aria-modal`, so the app's other key layers stand down (deliberate, commented in `MenuBar`).
- The View menu holds layout only (session list, Files, Details, transcript mode, follow edits for this session, the compact rail and Details) and ends with Chat settings…; the chat's preferences (dense transcript, wrap, turn times, Now header) live only in Settings > Chat since 2026-12-21, their keys unchanged.

## No status bar
The window has no bottom status bar: its counts (working, needs you, finished) repeated the session list, and the
space goes to the panes. Ctrl+J still jumps to the next session that needs you (the rail's button shows which).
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
