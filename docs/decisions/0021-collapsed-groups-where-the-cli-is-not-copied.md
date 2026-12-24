# 0021. Collapsed tool groups: where the fullscreen CLI is not copied

Status: Accepted (2026-11-14)

## Context
The transcript collapses tool calls into groups the way terminal Claude Code's fullscreen renderer
does ('Read 2 files, ran 3 shell commands'; `src/core/groups.ts`). A few CLI behaviours depend on
data or UI the app does not have, or would leave a group open with no way back.

## Decision
- A clicked-open group keeps its dim summary line on top of its calls; clicking the summary again
  closes it. The CLI replaces the summary with the calls; here that would leave no target to close
  the group, since each call row toggles its own output.
- File paths in rows are relative to the session root (`displayPath()`), not to the CLI's current
  shell folder, which follows `cd` and is not known for live sessions. Live, resumed and followed
  transcripts must draw the same rows.
- (Amended 2026-12-22: thinking is a folded `Thought` line on the next reply, and the working line shows a line of it
  live; it never sits between calls, so groups are as described here.) Thinking is not drawn, so visible thinking (and its 'Thought for Ns' part) does not break or
  label a group; a transcript with a visible thinking summary between calls shows one group where
  the CLI shows two.
- Not drawn yet: shell progress (' (12s · 34 lines)'), hook summaries, the 'Loaded CLAUDE.md'
  attachment lines, the first-diff disclaimer under a Bash file diff, and the PowerShell read-only
  classifier (every PowerShell call counts as a shell command).
- Read counts are what a resumed CLI shows. The live CLI keeps a high-water mark of the count
  (`Math.max` of the previous and current), which can read one higher ('ran 2') mid-turn; not copied.

## Consequences
- Fixing any of these means new data on the wire (thinking blocks, shell progress, attachments) or
  a new ADR for the click behaviour.
- Check them on the 'Transcript groups' demo session (`QUILL_VIEW=groups`, `groups-open`).
