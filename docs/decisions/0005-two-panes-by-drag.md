# 0005. At most two panes, opened by dragging

Status: Accepted (2026-11-13)

## Context
Earlier builds had split buttons, Ctrl+click and 3-4 pane grids with compact side panes. They
added controls that were not used.

## Decision
Split by dragging a session onto the right half of the pane area; Ctrl+\ toggles the split. At
most two panes, and both are full sessions.

## Consequences
- Rules out split buttons, Ctrl+click, grids of 3-4 panes and compact side panes.
- `MAX_PANES` in `src/renderer/src/App.tsx` is 2 on purpose.

## Amendment (2026-11-15): up to four panes in a 2x2 grid
The user approved the pane designs B, D and E on 2026-11-15 and asked for all three to be built ("I like a
lot" for E, the 2x2 grid). This reverses the two-pane limit and the 'no grids of 3-4 panes' consequence:
- Up to four panes. One fills the area; two sit side by side (or stacked, by dropping on the bottom of a
  single pane or moving a pane into the lower half of another); three are one tall pane and two stacked
  (or two and one wide); four are a 2x2 grid. `MAX_PANES` is 4, and main's `setPanes` keeps four.
- Splitting is still by dragging: the drop zone follows the pointer, left / right / bottom over a single
  pane, a quadrant when split (replace or swap with the pane there, or split the pane that spans an empty
  quadrant). Ctrl+\ still toggles the split.
- Design B puts a split button (and a close-pane button when split) in the pane header; while split the same
  button adds a session to the grid. This relaxes 'rules out split buttons' for that one button.
- Every pane stays a full session (its own prompt, boxes, agents). Small panes use the dense header and
  footer: the status line keeps its first line and the mode hint goes; no compact side panes.
- A draggable divider sits between columns and rows (ratio per machine, double-click 50/50).
Implementation: [sessions-and-panes](../systems/sessions-and-panes.md).
