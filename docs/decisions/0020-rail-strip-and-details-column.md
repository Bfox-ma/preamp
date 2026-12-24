# 0020. Rail 208px or a strip; Details 240px and on by default

Status: Accepted (2026-11-14)

## Context
Session cards of four or five lines, a 264px rail and an off-by-default 288px Details column left
the chat narrow and the facts the user checks most (branch, context, mode, ports) one shortcut
away. Two panes plus the full rail squeezed both chats. The approved layout mockup set the
proportions: rail about 208px, Details about 240px.

## Decision
- Rail 208px. Each session is two short lines (about 38px): name, time and Ctrl number; then
  folder, ports and one more thing (the ask, an error, an overlap or hidden-text warning, full
  context, or what it is doing now). Flat list in creation order with the state stripe (ADR 0004).
  The list sizes to its rows; the file tree takes the rest of the rail; New session sits at the foot.
- Below 1440px window width, or whenever two panes are split, the rail is a 44px strip: state
  stripe, project mark and Ctrl number per session (name in the tooltip), + for New session, and a
  folder button. In strip mode the file tree opens as an overlay over the panes (Ctrl+Shift+E or
  the folder button; Esc, a click outside or opening a file closes it).
- Details is 240px and on by default; Ctrl+I and the title-bar button still hide it. It shows the
  focused pane's session: a facts block on top (branch, changes, context meter, model and effort,
  mode, ports), then a workflow slot, live work (agents, background tasks, todos), and reference
  sections (Connectors, Schedule, Conversations) folded to one line with a count. Nothing in the
  column may be clipped at its right edge: rows shrink and ellipsize.

## Consequences
- Do not widen the rail or Details back, or reintroduce multi-line cards; put detail in Details.
- The title bar and its room for the window controls are unchanged (48px then; 32px since 2026-11-24, asked for as small as possible).
- No setting for the 1440px breakpoint (ADR 0009); the strip is automatic.
- Implementation: [sessions-and-panes](../systems/sessions-and-panes.md).

## Amendment (2026-11-14): manual expand / collapse
The strip had no way back. A button at the bottom of the strip and at the foot of the rail, and
Ctrl+Shift+L (Ctrl+B and Ctrl+Shift+B are Claude Code keys; see the 2026-11-25 note below), expand or collapse the rail. The choice is
remembered per machine and wins over the automatic strip until the user toggles back or the window
state comes round to it (for example an expand while narrow clears once the window is wide). The
expanded rail docks and narrows the chat rather than overlaying it: it is a lasting choice, and an
overlay that stays open would cover the transcript. The breakpoint itself stays automatic.

## Amendment (2026-11-14): thin rails on both sides
Asked for: both side columns as thin rails beside the terminal, with more information in glyphs and
the rest on hover. The session strip gains marks (context bar, warning / port dot, agent count) and a
hover card instead of the native tooltip. Details can also be a 44px glyph rail (`DetailsStrip`),
switched with Ctrl+Shift+I or the button in its head and remembered per machine; Ctrl+I still hides
Details. This is a user-requested option, not a reversal: the 240px column stays the default.

## Amendment (2026-11-15): the rail redesign
The user approved the left-rail redesign on 2026-11-15 ("the left rail new design I give OK to fully
implement"). What changed:
- The rail is 232px (was 208px), the width the approved mockups give the grouped rows, the filter box and
  the group headers with branches.
- Rows are one line, grouped by project (ADR 0004 amendment); the second line is only for exceptions. The
  head carries per-state counts and a filter box (Ctrl+P). The file tree folds behind a foot row (ADR 0013
  amendment).
- The strip keeps 44px and its automatic breakpoint, in the rail's order with project dividers: per item
  the project mark, its Ctrl number, a state dot and a coral ring on every session that needs you; per-state
  counts at its foot. The marks (context bar, port dot, agent count) left the strip for the card.
- Both open the same preview card on hover (250 ms) or keyboard focus. Unlike the old hover card it is
  interactive: a session that needs you is answered from it (Yes / allow all edits / No, or words instead),
  a working one can be sent a queued message or interrupted. The rule against multi-line cards stands: the
  detail lives in the card, not in the rows.

## Amendment (2026-11-15): Details never hides
The user found the title-bar Details button useless now that Details has a thin rail: the thin rail is the mini
form. The button is removed, and Ctrl+I (like Ctrl+Shift+I and the head button) switches between the full column
and the thin rail; there is no hidden state. A stored 'off' from before opens as the thin rail.

## Amendment (2026-11-25): rows say what they are doing (S1/R1)
The user picked rail design S1, refined as R1. Each project's sessions sit in a recessed well (`.rl-well`), and
every row has a second line: the exception when there is one (as before), else what it is doing (the latest
tool while working), `Done · N files changed` (or the reply's gist), or `Idle`. This replaces "the second line
is only for exceptions". A session whose turn is over but whose sub-agents or workflow still run is not done:
its wave keeps rolling dimmed, its line says `Waiting on 2 agents · Explore` (teal) or `Workflow · <phase>`, a
running workflow adds a phase bar (`2/4`), and the state counts count it as working (`bgLive`, SessionRail.tsx).

The preview card became design P2 the same day (a quick glance): what it is doing or waiting on in a well,
what Claude last said, one line of numbers, model / mode / branch and Open. The last-turn tail, the file list,
the facts list, the queue field and Interrupt left the card; a session that needs you is still answered from it.

## Note (2026-11-25): Ctrl+Shift+B is the issue box
The user asked for the issue log's box on Ctrl+Shift+B (the issue log, removed in ADR 0033), and the app bound
nothing to it, so the box takes it; Ctrl+B stays the CLI's. The rail key stays Ctrl+Shift+L.
