# 0040. A calm conversation: prompt bubbles, quiet rows, a raised ask

Status: Accepted (2026-12-25). On this fork only, amends the look of [0022](0022-glass-prompt-card.md) and [0026](0026-chat-reads-as-a-document.md).

## Context

[0038](0038-fork-look.md) and [0039](0039-calm-chrome.md) calmed everything around the conversation. Inside it, a prompt, a tool
row, a diff and a permission box were still outlined boxes of about the same weight, hung off a line down the left, so
the reply and the ask did not stand out from the log of what was run.

## Decision

Kept: 0026's document (order, words, collapsed groups, turn lines, the result line), the full-width transcript
([0014](0014-full-width-chat.md)), 0022's prompt card with every control, and every option and key of a permission box
([0007](0007-permission-boxes-replace-the-prompt.md), [0008](0008-esc-like-the-cli.md)).

Changed, in `custom.css`:
- **Prompt**: a filled bubble at the right (at the left in a chat over 1400px wide, where the right is too far from the reply), at most 85% of the row or 760px, with the send time and the hover actions under it.
  The row itself still spans the pane. The pinned prompt is the same fill as a rounded bar.
- **Tool row and group**: one line of secondary and tertiary ink, no box, no line down the left. The lamp stays; a finished group shows its
  chevron only. Output starts under the tool's name, not under its argument. A file path keeps to one line and loses its start.
- **Reply**: 15px / 1.6, 12px between paragraphs. The earlier replies of a turn step down in ink, not in opacity.
- **Code and diff**: a 12px-corner well. Added and removed rows are tinted at 13%; the + and - and a line under the changed words carry the colour.
- **Permission, plan and question box**: a raised card with one mark in the needs-you colour (shield, page, question mark) and the title in
  the primary ink, then the file's name, then its folder. The option under the cursor has a lavender ring and number. The kind of ask is plain text, and a yellow pill only when it leaves the machine or the project.
- **Prompt card**: 20px corners, card and strip as one surface, one lavender ring while it has the keyboard. Send is lavender once there is text.
- **Start screen**: one 880px column of cards; the prompt card takes the same width there.

## Consequences

- 0022 and 0026 still describe upstream's markup and behaviour. The look they describe is not this fork's.
- An unfocused pane is no longer dimmed: its text has to stay readable. A light ring shows which one has the keyboard.
- In a short pane the prompt card always shows whole: the transcript gives way first (to the pinned prompt's height), a long draft scrolls in its field, and the agents
  become one row of pills. Below 320px the tip goes, below 270px the pinned prompt.
