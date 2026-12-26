# 0042. The rail carries what the title row did

Status: Accepted (2026-12-25). On this fork only, amends [0020](0020-rail-strip-and-details-column.md) and the row layout of [0004](0004-flat-session-list.md).

## Context

A 32px row across the top held the menus, the needs-you button and a scale of plan limits, and pushed every pane down
for three things that are looked at now and then. The rail beside it repeated part of that (accounts near their limit)
and led each session with a project heading and a number, not with the mark the user knows it by.

[0020](0020-rail-strip-and-details-column.md) gives the collapsed rail as 44px. The CSS has 84px; that is the width meant here.

## Decision

**No title row.** The rail and the panes start at the window's top edge.
- `MenuBar` stays mounted in `App`: it owns the command palette, About and the Alt tap. Its titles are a list over the **Menu** key
  in the rail's foot; each opens its menu beside it. Same menus, same items, same access letters. Up / Down now move
  between titles and Right opens, since the list is vertical.
- The needs-you button sits in the rail above the sessions; the collapsed rail has a key with the count. A compact (hidden) rail shows a yellow
  bar at the window's edge while something needs you, and comes out for keyboard focus and for the tour.
- **Dragging**: the rail head, the 12px gutter along the top, and the empty band over Details drag the window. A pane header never does: a
  drag region swallows every mouse event and maximizes on a double-click. The gutter is 12px, not `--gap`, because Windows
  keeps the first 6 to 8px of it for resizing.
- **Windows' own buttons** lie over the top right corner. Details starts 32px down; with Details thin or compact, the
  top right pane's header ends before them (`--corner`, `--cap-over`).

**The rail**, 268px by default (was 232px, too narrow for the table with whole account names), on the canvas instead of on a card:
- Head: a table of every signed-in account, 5 hours and week, each a percent, its reset and a bar; a dash where there is no
  reading. Sync and collapse in its heading row; the focused session's account is marked. The click still opens Accounts. The hover card has the same facts
  and now opens beside the rail. Collapsed: the mark with two letters of the name, 5 hours over week as bars, the higher percent.
- New session, then the sessions. A row is its swatch (title emoji, else tab colour, else a plain mark), its name, and at the end its state while it
  works, needs you or has stopped, else how long ago it finished. No Ctrl number: it is in the hover card. Collapsed: the swatch alone, or two letters
  without one, in a ring of the state's colour; no project names.
- Foot: Files, Servers and Team, then Layout, Commands, Settings, Menu. No key caps; shortcuts are in the tooltips.
- Layout shows one to four windows through the split that was already there.

## Consequences

- Everything the row held has a home: New session on, Welcome, the tour, All features and About in Menu (and in Ctrl+K); Sync and the limits in the rail head.
- Limits are off screen while the rail is compact. A session near its limit still says so at its prompt.
- The Details column loses about 20px of height at the top.
- Do not make a pane header, or anything in it, a drag region, and do not put a control in the top right 138 x 32px.
