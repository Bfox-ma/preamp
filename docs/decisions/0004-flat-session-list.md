# 0004. One flat session list in creation order

Status: Accepted (2026-11-13)

## Context
Muscle memory, like terminal tabs, beats "smart" sorting. Grouped or re-sorting lists moved cards
under the cursor.

## Decision
One flat list in creation order that never reorders. State shows as the card's stripe colour,
unread sessions are bold, and faint 1-9 numbers match Ctrl+1-9 and the Ctrl+Tab order.

## Consequences
- Rules out status groups and re-sorting by state. Clicking never moves a card.
- Implementation: [sessions-and-panes](../systems/sessions-and-panes.md).

## Amendment (2026-11-14): state is a status glyph; the stripe is the tab colour
The user found the tinted rows odd and asked for rows that read like a Claude Code tab in Windows
Terminal. State now shows as the glyph Claude Code puts in the tab title, before the name: ◐ ◑
alternating every 960 ms while working, ✳ otherwise, coloured by state. The left stripe shows the
session's picked tab colour (neutral without one). A needs-you row keeps its coral fill. The rest of
the two-line row is unchanged. (The glyph part is replaced by ADR 0024, the Fine wave; the stripe stands.)

## Amendment (2026-11-15): grouped by project, one line per session
The user approved the left-rail redesign on 2026-11-15 ("the left rail new design I give OK to fully
implement"). The flat list becomes groups by project folder, each with a header (name and branch) that
folds. The intent of this ADR stays: nothing re-sorts on a state change. Groups keep the order their first
session was created in, sessions keep creation order inside a group, and 'No project' is always last
(`railGroups()` in `src/renderer/src/SessionRail.tsx`). Ctrl+1-9 and Ctrl+Tab follow this displayed order,
and the strip uses the same order with a divider between groups. A session moves only when its project
changes (a blank session retargeted to a folder). Each row is one line (glyph, name, time, Ctrl number);
a second line appears only for an exception (the ask, an error, an overlap). The needs-you row fill is gone
(the coral glyph and ask line carry it); the left stripe shows only for a picked tab colour.

## Amendment (2026-12-22): sorts you pick, pins, and your own order by dragging
The user asked for sorting, pinning and drag-to-reorder. Manual stays the default and keeps this ADR's promise: nothing
moves unless you move it. It is no longer only creation order: you drag sessions and projects where you want them. Recent,
Status and Name are opt-in (the rail's right-click menu), and while one is on, the rail's head says so. Pinned sessions
come first in their project under any sort, and in Manual a worker follows the session that started it. The rail, the
strip, Ctrl+1-9 and Ctrl+Tab still share one order (`src/core/railorder.ts`).
