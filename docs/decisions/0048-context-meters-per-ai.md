# 0048. A window's header has a context meter for each AI in it

Status: Accepted (2026-12-26). On this fork only, amends [0044](0044-details-now-block.md) (no figure twice), [0047](0047-focus-mode-and-quiet-windows.md) (no figures on cards) and [0022](0022-glass-prompt-card.md) (the strip's context cell).

## Context

The user wants to see "on a glance" in each window how full the context is, "so i know when its good to compact", and to tell the AIs working in one window
apart. Since 0047 a window without the keyboard has no prompt area, which was where the percentage stood. A window can hold a Claude tab, a Codex tab and
an Antigravity one (0043), each with a context and limits of its own.

## Decision

**One meter per AI** in the header, after the tabs: the AI's mark, a short bar, the percent. First the tab in view, then for each other AI its fullest tab
in this window (`meters()`). An AI with no tab here, or that has sent nothing yet, has none. A second tab of the AI in view has none either: its own is a click away.

- Yellow from 60%, rose from 80% (0039). From 80% a Compact key stands beside it.
- **What goes first** as the header narrows: the state, step and folder; the other AIs' bars and Compact (760px); a third AI (640px); the Compact of the tab in view
  (620px beside another AI, 520px alone); the other AIs (500px); its bar (340px; 440px with two tabs, 620px with three). Its mark and percent never go. Then the tabs shrink as in 0043.
- **The popover** has all of it at any width. A click on any meter opens one for the window: per AI its context with tokens, its account's 5 hours and week with their
  resets, one line of advice from 60%, and Compact, What fills it (the Context display) and Show tab.
  It closes on Esc, a press outside, when the windows or the header's width change, and when the window loses the keyboard. The keyboard goes back to where it was.
- **Cards** have the same meters at the foot, and Compact. There the meters are not keys: a click on a card goes to its window.
- **Said once**: the prompt strip's context cell is hidden (`.pc-ctx`). All it did was open the Context display, which the popover does.
- **Details** keeps its Context row, and has one for each other AI in the window, with the marks once there are two.
- **Compact** is the one Details has (`compactSession()`, `compactRule()`): `/compact` to that session, not while it works or is followed.

**Continue on another agent opens beside.** The new session is a tab, in front, in the window of the session it continues, also when another window has the focus by then
(`joins()`, `LaneSummary.continues`). So a hand-off shows as a second meter once the new agent has answered. It holds for the first time only: taken out of the window, it is a session like any other.

## Consequences

- The header says how full, Details says it again for the window with the keyboard: Details also has the limits and tokens there, and its strip has only that figure.
- Two Claude accounts in one window share a meter: the account is a tooltip on the popover's AI name.
- Another tab of the same AI can be nearly full without a sign in the header. The sidebar's preview card has it.
- In a grid of four at 1440px, a window with two AIs has no Compact key in its header: the rose percent opens it.
- A window under 500px shows the figure of the tab in view alone. Under about 300px (four windows in a 930px app) that tab is down to two letters when it has company.
- Implementation: `Meters.tsx`, `SidePopover` in `SidebarUsage.tsx`, `.mts` in `custom.css`; [sessions-and-panes](../systems/sessions-and-panes.md).
