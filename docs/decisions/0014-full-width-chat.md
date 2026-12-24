# 0014. The chat fills its pane

Status: Accepted (2026-11-14)

## Context
An early ruling (audit X16) gave messages one reading width. Since the CLI-look rework the chat
reads like a terminal, which uses the full window width.

## Decision
The transcript fills its pane: `.transcript` in `src/renderer/src/styles.css` has no max-width.
Only a split pane or the preview column narrows it.

## Consequences
- Do not add a reading-width cap to the transcript. Boards, dialogs and the start screen keep
  their own widths.
