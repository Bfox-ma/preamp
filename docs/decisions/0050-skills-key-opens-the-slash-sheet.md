# 0050. A Skills key opens the `/` sheet to browse

Status: Accepted (2026-12-26). On this fork only, amends [0033](0033-lean-surface-cut.md) (no Skills surface at all) and the foot of [0046](0046-sidebar-recents-and-projects.md).

## Context

0033 removed the Skills screen and left skills to the `/` menu. That menu was one alphabetical list, in which your own skills stood between sixty built-ins, and nothing on screen said it was there. The user asked for "a button
somewhere with organized list of skills and search". In a short window (four windows) the top of the menu was also cut off.

## Decision

**The `/` sheet is the skills list. There is still no Skills screen**, no skill history and no `suggest_skill` tool.

- **Groups.** With nothing typed, what is not pinned or recent stands under the heading of where it comes from (`sourceOf()`), in one fixed order: your skills, project skills, plugins, other skills, shared from Claude Code, your
  organization's, workflows, MCP, the app's own, Antigravity's, built-in. A group with nothing in it is not shown. Skills come first because they are what one looks for; the built-ins are the longest group, and known.
- **Something typed ranks one flat list**, as before, and each row says its source. A row has the heading or the label, never both, but for pinned and recent ones, whose heading does not say it.
- **Browsing** is the same sheet, taller, with its own search field. A pick puts `/name ` in front of what the prompt holds, in place of a command already there. It never sends. Esc gives the keyboard back.
- **One Skills key** at the sidebar's foot, between Layout and More, also in More and in the command palette. It acts on the focused session, whose own list it shows; the start screen has a prompt, so it works there too. It is off
  while a session is only followed, and says so when a box waits.
- **No shortcut.** `/` is it. Ctrl+/ is what terminals send for the CLI's undo.
- **The sheet is in the browser's top layer** (`popover`), placed by `useSheetPlace()`: windows clip what they hold, and a short one has no room. It stays inside the app window, above the prompt, or below it where only that has room. Browsing may cover the prompt.

## Consequences

- With nothing typed the first row is a skill of yours, no longer `/add-dir`: `/` and a blind Enter runs something else than before. Once a letter is typed nothing changed.
- In a narrow window the sheet is wider than its prompt and covers part of the next one.
- A new session's list starts from the last one any session got, now without its project's skills and MCP prompts: they may not exist in its folder. They appear when the agent reports.
- Do not add tabs, filters or settings to the sheet, or a second key for it.
- Implementation: `src/renderer/src/commandGroups.ts`, `SlashMenu` in `Commands.tsx`; [commands](../systems/commands.md). Probe: `scripts/perf/probe-skills.ts`.
