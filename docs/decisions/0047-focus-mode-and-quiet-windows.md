# 0047. Focus mode, and no prompt box in a window without the keyboard

Status: Accepted (2026-12-26). On this fork only, amends [0005](0005-two-panes-by-drag.md) (every pane a full session, no compact side panes) and [0043](0043-tabs-in-a-window.md).

## Context

With four windows open, four prompt boxes took a good third of the space, and only one of them could be typed in. The user asked for the room to go
to what the sessions say, "not at the expense of ease and quickness of use between windows", and for a way to make one window large while the others
show less detail and more of what is happening.

## Decision

**Windows without the keyboard have no prompt area.** With two or more windows only the focused one shows it: the working line, the prompt card, its strip, the
hints and the agents panel. It rises from the bottom edge when the window gets the focus and folds away when it loses it (150 ms). With one window it is always there.

- The caret is in the prompt before anything moves, so the first key is never lost.
- The click that focuses a window still does what it was aimed at. Nothing in that window moves until the button is let go.
- The end of a transcript stays in view if it was; one scrolled up keeps its place.
- Permission, plan, question and trust boxes stay, and are answerable there. A click on an option answers it: it used to only focus the window.
- One mark can stand at the window's bottom right: a pencil for an unsent draft, with a count for queued prompts. Working is not repeated there, the tab says it.

**Focus mode** gives the focused window two thirds of each axis it shares and turns the others into summary cards. A double-click on free header, the Focus key,
the + menu or Ctrl+Shift+M turn it on and off; Esc ends it when nothing else wants the key. It is a state, not a layout of its own:

- The large window is the one with the focus. Focus another and it grows. Another number of windows ends the mode.
- Your dividers' ratios are left alone, and are back when it ends.
- A card shows the state, then one thing by state: the plan's step and two agents, the exact request with Allow once and Review, the result, or the
  error; context and changed lines at its foot. No transcript, no steps already done, no model controls.
- Allow once is there only for a request the sidebar's preview card would answer too, and only when the card shows all of it (`showsAll()`). What writes or runs
  must be shown whole: a command in full, a new file with its path and its text, an edit with its path and every changed line. Lookups that only read (Read, Glob, Grep, WebSearch) are allowed from their line. A longer command
  or edit is drawn as far as it goes, with "Review to see all of it"; a fetch (its prompt is not shown), an MCP tool, a notebook edit and anything else has only Review, which goes to the window.
- A finished card has the first two sentences of the reply, about 200 characters. A new session's card says only "Ready".
- The session's pane stays mounted behind its card, so its draft and reading position are kept.

**Answers are for what was on screen when you pressed.** The boxes, the summary cards and the sidebar's preview card share one guard (`useAnswerGuard()`): an answer counts once its request, and the windows, have stood
still for 450 ms, from a press that began after that, on that very request (a batch's requests and which of them are ticked, that page of a question). A layout change and a dragged divider both move the windows.
The second click of a double-click and a held key answer nothing.
Plan mode is never answered outside its box, whose yes also sets the mode. The sidebar's preview card used to offer Yes for entering it: that was a mistake, and is gone there too.

**Motion.** A layout change moves windows by their real width and height in the window spring (262 ms). What is inside is at its final width from the first frame and wraps once.
Tabs open and close in 200 ms. A card, and a session that comes back from behind one, is there at once: a fade would start from an empty window. Nothing moves on first paint, while typing or under reduced motion.

## Consequences

- Given up: a prompt always in view in every window, and Stop, the mode, the model, the account and the agents panel of a window you are not in. All are one click or key away; Esc and Stop reach a working session after that click.
- Given up: a first click on a box's option that only focused the window. It is an answer now (above).
- A key or a pick that goes to a session takes the keyboard out of the sidebar too, so typing goes on in its prompt. It used to stay in the list.
- A followed session's line (and Continue here), a `/btw` answer and the offer to continue on another account are in the prompt area, so they wait there too.
- Ctrl+Shift+M is a key the CLI does not have. It cannot: most terminals send it as Enter.
- An empty, idle prompt lets its first Esc through to the app. Esc Esc still opens the rewind menu.
- What is drawn in the prompt area must bear being `inert`: it cannot take the keyboard, and `execCommand` there would type into the window that has it.
- Do not add figures to the cards; the large window and Details have the room.
- Implementation: `focusTracks()` and `tabMoves()` in `src/core/panes.ts`, `PaneGrid.tsx`, `PaneCard.tsx`; [sessions-and-panes](../systems/sessions-and-panes.md).
