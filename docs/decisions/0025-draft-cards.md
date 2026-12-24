# 0025. The app's draft tool draws as an editable card

Status: Accepted (2026-11-17)

## Context
The user wanted Claude Desktop's compose card: when Claude writes an email or a message, the text sits in a
card the user can edit in place, then copy or open in a mail app. Terminal Claude Code has nothing like it:
a draft is chat text, which the user must select, copy and fix elsewhere, and Claude never learns of the fix.
ADR 0001 says the chat copies the CLI; like `show_code` (ADR 0019), this is an app-only tool, so it needs an
exception.

## Decision
The app's in-process MCP server (`WALK_SERVER`, `src/core/walkthrough.ts`) gets a second tool, `draft`
(`DRAFT_TOOL`): kind (email / message / text), optional to, cc, subject, title, and the body as plain text. Its
description tells Claude to use it for any text meant to be sent or pasted elsewhere (emails, messages, replies,
posts, PR descriptions), to put the whole text in the tool, and to say one short line in the chat. It only
displays, so it is allowed without a permission box, and Claude is told "Draft shown to the user; they can edit
it in place."

The transcript draws it as `● Draft(email to Dana)` with an editable card under it (`Draft.tsx`): the fields
Claude filled, an auto-growing body in the transcript's mono, an 'edited' label, and Copy / Copy all / Open in
email app keys (HiFi keys, ADR 0023; mailto: only, through main). Edits live per call for the app session.
When the user edited a draft, their next prompt carries its current text to Claude ahead of what they typed, in a
`<draft-edit title="...">` tag that the prompt row never shows and `cleanPrompt()` drops on read-back. Every
other MCP tool keeps the CLI's form.

## Consequences
- Resumed and followed transcripts draw the same card from the tool_use input; edits start from Claude's text
  and are not saved across app restarts. A followed session's edits never reach Claude (ADR 0012).
- A draft call inside a sub-agent draws as a plain `Draft(...)` row (no card) in the agent view.
- Renaming `APP_NAME` renames the server, so old transcripts' draft calls fall back to the generic MCP form.
- Open in email app hands a mailto: URL to the system; very long bodies can exceed what a mail client accepts.
- Proof against the real CLI: `scripts/check-draft.ts`.
