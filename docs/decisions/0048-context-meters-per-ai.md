# 0048. A window's header has a context meter for each AI in it

Status: Accepted (2026-12-26). On this fork only, amends [0043](0043-tabs-in-a-window.md) (when a tab loses its name), [0047](0047-focus-mode-and-quiet-windows.md) (no figures on cards) and [0022](0022-glass-prompt-card.md) (the strip's context cell).

## Context

The user wants to see "on a glance" in each window how full the context is, "so i know when its good to compact", and to tell the AIs working in one window
apart. Since 0047 a window without the keyboard has no prompt area, which was where the percentage stood. A window can hold a Claude tab, a Codex tab and
an Antigravity one (0043), each with a context and limits of its own.

## Decision

**One meter per AI** in the header, after the tabs: the AI's mark, a short bar, the percent. First the tab in view, then for each other AI its fullest tab
in this window (`meters()`). An AI with no tab here, or that has sent nothing yet, has none. A second tab of the AI in view has none either: its own is a click away.

- Yellow from 60%, rose from 80% (0039). From 80% a Compact key stands beside the meter of the tab in view, and only there: an AI's hidden tab is compacted from the popover, which names it.
- **Tab names before bars.** Every tab keeps its name (88px in view, 72px behind) while a bar is showing. As the header narrows: the state, step and folder; the other AIs' bars; the bar of the
  tab in view; Split (it is in +), a third AI and Compact; the other AIs; then the names of the tabs behind. A bar's width follows from the number of tabs and AIs (`--mt-need` in `custom.css`), so this holds for any number; the rest are container queries at `.mts`.
  The percent of the tab in view never goes, and its mark only under 300px with three tabs or more.
- **The popover** has all of it at any width. A click on any meter opens one for the window: per AI its context with tokens, its account's 5 hours and week with their
  resets, one line of advice from 60%, and Compact, What fills it (the Context display) and Show tab.
  It closes on Esc, a press outside, when the windows or the header's width change, when the meters go, and when the window loses the keyboard. The keyboard goes back to where it was, else to the prompt.
- **Cards** have the same meters at the foot, and Compact for the session they summarise. The meters open nothing there: a click on a card goes to its window.
- **Said once**: the prompt strip's context cell is hidden (`.pc-ctx`). All it did was open the Context display, which the popover does.
- **Details** stays on the session with the keyboard: one Context row. The other AIs are in the popover.
- **Compact** (`CompactKey`, and the keys of Details) runs `compactSession()`: `/compact` to that session, not while it works or is followed (`compactRule()`). It has 0047's guard: a press counts from
  450 ms after the key could run for that very session, or the windows moved. So a key that appears, or changes its session, under the pointer does nothing; a double-click or a held Enter runs it once.

**Continue on another agent opens beside.** The new session is a tab, in front, in the window of the session it continues, as soon as the window hears of it, whichever window has the focus by then
(`putWith()`, `LaneSummary.continues`). So a hand-off shows as a second meter once the new agent has answered. It holds for the first time only: taken out of the window, it is a session like any other.

## Consequences

- For the window with the keyboard the header and Details both say how full it is.
- Two Claude accounts in one window share a meter: the account is a tooltip on the popover's AI name.
- Another tab of the same AI can be nearly full without a sign in the header. The sidebar's preview card has it.
- In a grid of four at 1440px a window with two AIs has their percents and both tab names, without bars or Compact: the rose percent opens it.
- After a session's account changed under background work, its limits are already the new account's, while it still runs on the old one.
- State is checked in the window only: a turn that starts between the press and main queues `/compact` behind it.
- Implementation: `Meters.tsx`, `CompactKey.tsx`, `SidePopover` in `SidebarUsage.tsx`, `.mts` in `custom.css`; [sessions-and-panes](../systems/sessions-and-panes.md).
