# 0019. The app's show_code tool draws as Walkthrough(file:lines)

Status: Accepted (2026-11-14)

## Context
Walkthrough mode gives every app-run session an in-process MCP server with one tool, `show_code`
(`src/core/walkthrough.ts`). The CLI would print any MCP call as `server - show_code (MCP)` with its
raw arguments, which hides the note, the part the user reads. The tool must also stay plain MCP so
other engines can call it later.

## Decision
The transcript draws `SHOW_CODE_TOOL` as `● Walkthrough(file:lines)` with the note under `⎿`
(`cliTool()`, `toolResult()`); every other MCP tool keeps the CLI's form. The tool name and
description stay engine-neutral. It is allowed without a permission box because it only displays.
While a walkthrough is open, typed prompts (not slash commands, scheduled runs or automatic
continues) carry a self-closing `<walkthrough-step .../>` tag naming the step on screen; Prev / Next
themselves send nothing.

## Consequences
- Renaming `APP_NAME` renames the server (`WALK_SERVER`), so old transcripts' show_code rows fall
  back to the generic MCP form.
- `/walkthrough` shows as the command live, but a read-back transcript shows the expanded prompt.
