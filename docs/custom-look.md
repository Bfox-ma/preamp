# The fork's look

What this fork changes about how the app looks, and where. Why: [ADR 0038](decisions/0038-fork-look.md),
[ADR 0039](decisions/0039-calm-chrome.md), [ADR 0040](decisions/0040-calm-conversation.md),
[ADR 0042](decisions/0042-rail-and-no-title-row.md), [ADR 0043](decisions/0043-tabs-in-a-window.md), [ADR 0044](decisions/0044-details-now-block.md), [ADR 0045](decisions/0045-text-tones-by-contrast.md), [ADR 0046](decisions/0046-sidebar-recents-and-projects.md), [ADR 0047](decisions/0047-focus-mode-and-quiet-windows.md), [ADR 0048](decisions/0048-context-meters-per-ai.md) and [ADR 0051](decisions/0051-one-motion-system.md). Where another page describes Studio's colours, fonts, corners, instrument pieces or Appearance pickers, this page wins on this fork.

| What | Where |
|---|---|
| Colours, radii, fonts, motion tokens | the token block of `src/renderer/src/custom.css` (`:root[data-theme="night"]`) |
| Cards and gutters (panes, Details) | the `.body` and `.pane` rules in `custom.css`; `--gap` is the gutter (the column between panes is inline in `App.tsx`) |
| Corners upstream writes as literals | the `:is(...)` lists in `custom.css`, one per radius |
| Glows drawn with a literal shadow | the `box-shadow: none` lists in `custom.css` |
| Labels, small text, meters, digits, keys, gutters, press and hover, popovers | the ADR 0039 part of `custom.css` |
| Conversation, permission box, prompt card, start screen | the end of `custom.css`, from the `--prompt-fill` rule to the window edges |
| Window edges, the sidebar, the activity mark, the menu list | the end of `custom.css` (ADR 0042, 0046): `.sb-*`, `.uc-*` (usage card), `.am-*`, `.mbar` |
| A window's header and tabs, the drop zones | the Window tabs part of `custom.css` (ADR 0043) |
| A window's context meters and their popover | the Context meters part of `custom.css` (ADR 0048): `.mts`, `.mt`, `.mt-pill`, `.mtp-*`; its limit rows are `.uc-m` |
| A window without the keyboard, focus mode's cards, tabs opening and closing | after the Window tabs part of `custom.css` (ADR 0047): `.dock-fold`, `.qw-*`, `.pcd-*`, `.wt-new`, `.wt-gone` |
| Details, its Now block and its slim strip | the Details part of `custom.css` (ADR 0044) |
| Meter thresholds | `meterTone` in `src/renderer/src/common.ts` |
| Text sizes, weights and tones no other part owns | the ADR 0045 part at the end of `custom.css` |
| Code comment colour, white in code | `RECOLOR` in `src/renderer/src/highlight-worker.ts` |
| Display, Chassis, Glow and a project's Display not applied, pickers hidden | `FIXED_LOOK` in `src/renderer/src/Themes.tsx` |

## Colours

| Variable | Means |
|---|---|
| `--action` (lavender) | the primary action, the selection, focus |
| `--work` (sky) | working |
| `--need`, `--warn` (yellow) | needs you; a meter getting full |
| `--err` (rose) | an error; a meter that is full |
| `--done` (grey) | finished |
| `--success` (green) | added lines, passed checks |

Upstream uses `--need` for "full" and "failed" too, and `--done` for "added" and "passed". Two lists after the tokens point
those classes at `--err` and `--success`.

## Text inks

APCA |Lc| on a window (`--card`), then on the lightest plain fill (`--st-float`). Floors: 75 from 14px up, 60 from 12px, 45 for what is disabled, a placeholder
or decoration. Ceiling: 90.

| Ink | Value | Lc | For |
|---|---|---|---|
| `--ink-0` | `#e2e2e6` | 88 / 85 | reading text (replies, prompts), names, figures |
| `--ink-1` | `#d6d6db` | 81 / 78 | strong secondary text; the earlier replies of a turn; the dimmest at 14px and up |
| `--ink-2` | `#c9c9d0` | 73 / 70 | tool rows, labels to act on; small text on a fill lighter than `--st-float` |
| `--ink-3` | `#b9bac2` | 64 / 61 | labels, times, paths, hints under 14px |
| `--ink-hint` | `#9c9da7` | 48 / 46 | disabled, placeholders. Never text someone has to read |

- `--ink-4` and `--ink-5` are the dim value at `:root` only: `body` points both at `--ink-3`, because upstream writes small text with them. Use `--ink-hint` for the dim step.
- A disabled button, chip or menu item turns the inks inside it into `--ink-hint` and has no opacity of its own. Not covered: a disabled input, an icon-only button, and a child upstream fades or colours itself (as `.mbar-keys` was): give those `opacity: 1` and `--ink-hint` by name.
- After a change to a colour, a size or a fill under text: `npx tsx scripts/audit-text.ts [view...]` ([what it covers](systems/demo-and-screenshots.md#the-text-audit)).
- Sizes: replies 15px / 1.6 and prompts 400 15px / 1.55 (both 14px / 1.5 when dense), plans 14px / 1.55, code 13px / 1.6, diff text 12.5px on a 21px line, tool rows 12.5 to 13px, labels 12px. Prose stops at `84ch`, about 100 characters: on paragraphs, headings and list items, never on a list or quote. An item that holds code or a table is not capped, only its paragraphs are.
- A diff's text stays at upstream's 12.5px with normal letter spacing: larger letters would move where its lines wrap, and tighter spacing costs legibility.

## Fonts

`--mono` is the UI font here, because upstream sets all its chrome in it. `--code-font` is the real monospace; the `--mono`
list in `custom.css` gives it back to code, diffs, the editor and the terminals (xterm reads `--mono` off its own element). The prompt and
tool rows use `--cli`, which is `--code-font`.

## Chrome

- One `:is(...)` list per property: labels that lose their capitals, text that rises to 12px, words that get a capital first letter.
  A new upstream label joins all that apply.
- Words the source types in capitals are lowercased by CSS with `--label-case`; MCP opts out with `.acr`. Edited in the source
  instead, because CSS would spoil a name or an acronym: suggestion cards
  (`Suggest.tsx`), a collapsed tab's two letters (`stripLabel`).
- `::first-letter` needs a block box: it does nothing on an inline span or a flex container.
- Meters are upstream's rows of cells with no gap inside a rounded clip. `Vfd` still draws segments; `custom.css` hides them and
  shows its `aria-label`.
- A usage meter turns yellow at 70% and rose at 90%, a context meter at 60% and 80%. A percent shown without its bar takes the tone
  itself. `meterFill` is the same for SVG.

## Rail and window edges

- The sidebar has no card: it lies on the canvas (a compact one, and the strip's peek, get one while they are out).
- `--gap-top` is the gutter along the top, wider than `--gap` so that part of it is left to drag after Windows' resize border. `--cap-w` and `--cap-h` are the
  size of Windows' own buttons. Nothing goes under them: `--cap-over` is how far they reach past Details.
- `.mbar` takes no transform, filter or backdrop-filter: its menus are `position: fixed` inside it.
- Its rows are 32px, 46px with an ask, its headings 30px: `closedRoom()` (`src/core/recents.ts`) counts on these. Names 14px in `--ink-1`. A closed conversation's name is 13.5px in `--ink-3`: at 14px that tone is under ADR 0045's floor.
- Its colours are states only: bell yellow, check green, stopped rose. The one exception is a tab colour you picked: a square, or the tint of a letter in the strip, never a dot.
- The Tide (`.am`) shows exactly one wavelength: its box is one wide (`--w`, 14px; 12px in the strip), the svg two, moved by one in 2.4s. Its path and its gradient (`tide()`, `TideDefs`) have the same length: change one and the loop jumps.
- `sb-open` clips the sidebar as it opens (in the window spring); the grid's columns never animate. `.sb-moved` keeps it off the first paint. A folder opens by `grid-template-rows` (`.sb-fold`).

## Window header and tabs

- `.wt-*` is the strip of sessions; upstream's `.pnx-head .tabs` is Chat / Changes / Terminal.
- A tab has a `width`, not a flex-basis: it is a size container (`wt`), so its content counts for nothing in the strip's own width.
- A tab's `min-width` is a switch (`--named`, a difference times 999): from the width at which all can keep their names each has its share, under it the others are squares. Fill, ring and dot each mean one thing (ADR 0043).
- Shrink is 8 for a tab, 1 for the one in view. They must add up to 1 or more, or the strip overflows instead of shrinking.
- `.pnx-swap`'s height is the rest of `SWAP_FROM` (`src/core/panes.ts`): change both.
- `.pnx-pad` keeps 28px of the header free of tabs and buttons at every width. `.pnx-info` wraps what does not fit out of sight: DOM order is the priority.
- `.mts` never shrinks; its container queries drop parts instead, the tab in view's percent never (the order: ADR 0048; tab names before bars). A part added to the header takes its room from the tabs: run `scripts/perf/probe-meters.ts`.
- The popover, like the usage and project cards, leaves as a copy that fades (`SidePopover`): React has removed the card itself by then.
- Nothing in the header may appear or change width when a window gets the focus: a second click would land on it.

## Windows without the keyboard and cards

- `.dock-fold` folds by `grid-template-rows`, `.dock` keeps its content's height inside it: the prompt slides, its text never wraps anew. `.dock` scrolls only once it is up (`overflow-y` with a delay), or a scrollbar would narrow it on the way.
- `.plate` lies at `z-index: 101` (upstream): what goes over it in a pane needs more (`.qw-mark`).
- `.still` is a window without the keyboard, and one being pressed until the button is let go; `.carded` is one that shows a card. Rules for "not focused" that move something use `.still`, not `:not(.active)`.
- `[data-moving]` and `--hold` are set by `PaneGrid` for the time of a move.
- A card: 15px for the one thing it says, 13px for an agent and what it does, the well at the size of code (13px / 1.6, at most 40% of the card, it scrolls), 12px for the state line and the foot; colour on the state's word and a full context only. Its bar is Details' `.now-bar` at 3px.
- `TAB_MS` must be longer than a tab takes to open. Cards do not fade: the first frame would be an empty window.

## Details

- `.now-*` is the Now block, `.dr-*` the slim strip, `.dt-toggle` their shared toggle. Its centre is 32px from the window's edge in both forms; `--strip-r` is the strip's width.
- Three text sizes: 16px for a figure (18px for the diff), 13px for a row, 12px for a label (`--ink-3`) or an aside; nothing smaller. Digits are tabular.
- Opening and closing animate a `clip-path` (`dt-open`, `dt-shut`), never the grid's columns, which would lay out every transcript on each frame. `.dt-moved` keeps it off the first paint.
- A row reaches 6px past its text on both sides (`.now-b`); the list needs that much padding, or a scroll into view shifts the column sideways.
- A running server's dot is `--done`, `--work` is starting.

## Conversation

- The prompt's bubble is `.you-line`; `.you-turn` stays the full row, because hover, jump and `content-visibility` work on it.
- `--in-m` and `--in-p` are a transcript row's left margin and padding. The list that reads them names every kind of row: a new upstream row hangs off
  Studio's line at the left until it is added.
- `--r8-out` is where output starts, and `.cols-probe` measures the width output is folded at: change `.cli-well`'s padding and the
  probe's margin together.
- `.cli-path` (`FILE_TOOLS` in `ui.tsx`) is right-to-left with the path in a `<bdi>`, so the ellipsis lands at the start and the path stays
  one text node, which find needs.
- The mark on a permission box is `--ask-mark`, an SVG used as a mask.
- The prompt card's ring is `::after` on `.composer`, reaching down over `.pc-strip` by `--strip-h`; with Later open, `.lt-tier` draws the top part.
- `.fpcol-chat` is the `pnx` container for what is in it: the narrow-pane rules follow the chat's own width, not the pane's. It is a size container, so what
  grows in the dock (draft, queue, Later, `@` list, agents) is capped in `cqh`; the transcript gives way down to 52px, then the dock scrolls. Something new that grows
  there needs a cap too, or a short pane has to scroll to reach the prompt.

## Motion

[ADR 0051](decisions/0051-one-motion-system.md). Tokens at the top of `custom.css`; from code, `motion()`, `arrive()`, `leave()` and `glide()` in `src/renderer/src/instant.ts`, which read them.

| Token | Value | For |
|---|---|---|
| `--spring` / `--spring-t` | 262ms, overshoots 0.8% | windows and columns |
| `--spring-small` / `--spring-small-t` | 180ms, overshoots 3% | what pops, a tab opening |
| `--menu-t` | 160ms | a menu's movement, with `--ease-out` |
| `--ease-out` | a curve | every fade, menus, everything that closes |
| `--clear-t` | 70ms | the opacity of what floats, apart from its movement |
| `--fade-t` | 180ms | other entrances |
| `--shut-t` | 120ms | closing |
| `--quick-t` | 100ms | a dialog or the browse sheet closing, a permission box arriving |

| What | Opens | Closes |
|---|---|---|
| Menus | opaque in `--clear-t`, grow in `--menu-t`, no bounce | at once |
| The More list (its menus are fixed inside it, so no scale) | fade, `--clear-t` | at once |
| Hover and preview cards, toast, find | opaque in `--clear-t`, small spring | at once |
| Usage, project and context popovers | the same | a copy fades, `--shut-t` |
| The browse sheet | the same; its scrim, `--fade-t` | a copy of both fades, `--quick-t` |
| Dialogs | small spring; the dialog is inside what dims the page, which fades in `--fade-t` and the dialog with it | the same |
| Windows changing layout, focus mode | width, height and place, window spring; a window that is new fades in | the same |
| A summary card | at once | at once |
| Details, the sidebar | the edge by `clip-path`, window spring, at full opacity | `--shut-t` |
| The sidebar over the windows (from its strip, or compact) | slides, `--fade-t`; from its strip also a fade, `--clear-t` | `--shut-t` |
| The prompt area | its row, 150ms `--ease-out` | `--shut-t` |
| A tab | its width, small spring | `--shut-t`, then it is unmounted (`Gone`) |
| A folder in the sidebar | its row, `--fade-t` | `--shut-t` |
| A section in Details, by your press on it | slides 4px, `--fade-t` (`openBy()`, `Opened`) | at once |
| A permission, plan or question box that arrives | fade at its final place, `--quick-t` | at once |
| The draft pencil | fade, `--fade-t`, as the keyboard leaves the window | at once |
| Compact at 80% | pop, when the meter gets there while you look | at once |
| Drop zones | fade, `--shut-t` | at once |
| Hover, press, a state's colour | 180ms `--ease-out` | the same |
| The `/` menu, queued rows, suggestions, a tab in view's content | at once | at once |

- Nothing over 280ms. Endless ones (the Tide, a blinking bullet) are listed by name in `scripts/audit-motion.ts`.
- What closes stops taking input and gives the keyboard back at once: the copy (`leave()`) is inert, goes as soon as a dialog or another sheet opens, and is not made for what is still on its way in. A query for something open has to leave copies out: `:not([inert])`.
- **Reduced motion** stops every animation and transition, fades included (`styles.css`; `motion()` returns nothing), and smooth scrolling asked for in code (`glide()`; a new `scrollTo` or `scrollIntoView` uses it).
  It keeps the fade at the edge of the tab strip and the sidebar's strip that says there is more: it moves only as you scroll.
- Nothing moves at launch, while typing, or because a list is drawn again. A CSS animation runs again each time a kept pane is shown: what arrives in a pane uses `arrive()`.
- A box with an approval in it fades, never moves. Compact pops only as it arrives, inside the 450ms in which it takes no press (`useAnswerGuard()`).
- A container query on a window's height would flip while the window moves: `--form` (`PaneGrid`) says how high it ends, and the agents' row goes by that.
- Upstream's own fades keep their time and get `--ease-out` from one list after the hover list. A new one joins it.
- After a change to anything that moves: `npx tsx scripts/audit-motion.ts` ([what it covers](systems/demo-and-screenshots.md#the-motion-audit)).

## Rules

- Override upstream's CSS in `custom.css`; do not edit `styles.css` or `studio.css`.
- No `!important` on motion: the reduced-motion rule in `styles.css` must win. The two overflow fades are the exception.
