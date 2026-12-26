# 0043. A window holds several sessions as tabs

Status: Accepted (2026-12-25). On this fork only, amends [0005](0005-two-panes-by-drag.md).

## Context

[0005](0005-two-panes-by-drag.md) puts one session in each of up to four panes. Picking another session replaced the one in the pane, so going
between three related sessions meant finding each in the rail, and what a pane was for did not survive the next click.

## Decision

A window (0005's pane) holds a stack of sessions as tabs, one in view. A session is in one window at most. Up to four windows, as in 0005.

- **Focus**: focusing a session that is a tab shows it in its window. One that is in no window becomes a tab of the focused window; it no longer
  replaces what is there. This holds for every way to focus one: sidebar, keys, Ctrl+J, a new session.
- **Closing a tab** takes the session out of the window and leaves it running, as closing a pane does. The last tab takes the window with it.
- **Dropping** a tab or a sidebar session on a window adds it as a tab. The split targets of 0005 stay. Swap is a band at the bottom of the
  window and trades the two windows' places, tabs included. Replace is gone: drop, then close the other tab.
- **Fewer windows** (Ctrl+\, Layout) merge tabs instead of putting sessions off screen.
- **Keys**: none changed. Ctrl+PageUp / PageDown show the previous / next tab of a window.
- **Header**: one line. The tabs take the place of the title. Folder, branch and the current step are left out where they do not fit; the tab's tooltip and
  Details have them. The strip of empty header beside the tabs stays empty.

## Consequences

- Clicking through the rail fills a window with tabs. That is the price of nothing being replaced; the x, a middle click or Delete takes one out.
- Main still knows only the sessions in view. A hidden tab is an ordinary off-screen session: it runs, notifies and shows its state in the rail and on its tab.
- Tabs are not saved over a restart: session ids are given out again, so saved ones could open the wrong session.
- `src/core/panes.ts` is the only code that changes windows and tabs; `App` holds its value.
- 0005 still rules out compact side panes and more than four windows.
