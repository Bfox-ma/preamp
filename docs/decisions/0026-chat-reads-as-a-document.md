# 0026. The chat reads as a document: CLI words and keys, its own look

Status: Accepted (2026-11-17)

## Context
ADR 0001 had the chat copy terminal Claude Code in words, keys and behaviour and also in look: one monospace
column, `●` bullets, `⎿` elbows, a grey prompt band. The HiFi rounds gave the chrome around it one instrument
language (ADR 0023) but left the transcript as terminal text, so the window read as two products. In the Round 8
plate canvas the user approved variant 5, "Strip" (2026-11-17): the chat reads as a document.

## Decision
The chat keeps the CLI's words, keys, tool names, menus and behaviour; its look follows this ADR, not the terminal.
- **Prompts head their turn** (`EntryView`, `.you-head`): silkscreen YOU, the send time as a readout (Turn times
  on), a machined rule, then the prompt in the UI font (500 15px). The sticky prompt bar says YOU the same way.
- **Replies are prose** in the UI font (14.5px / 1.62). Code spans and code blocks stay mono; code blocks sit in a
  recessed well with the language as a label. Lists, headings and the CLI's box tables keep their structure.
- **Tool calls are instrument rows** (`CallHead` in `ui.tsx`): state lamp, the CLI's tool name as a silkscreen kind
  label, the argument in small mono, the call's duration as a readout (`ToolCall.ms`). Output sits under the
  argument; several lines go in a recessed well, diffs in a well with readout line numbers. No `●`, no `⎿`.
- **A collapsed group is one strip** (`GroupRow`, `cells()` in `src/core/groups.ts`): lamp, chevron, one cell per
  kind with its count ('READ 1 · BASH 1'), the time. Counting rules, open / close, notes, the error and the
  interrupted line are ADR 0021's; the CLI's sentence ('Read 1 file, ran 1 shell command') is the strip's label.
- **The rest follows**: the turn line is the verb as a label and a readout ('BAKED 41s'); the working line has no
  brackets, readouts in the secondary ink; the permission box and draft card are raised plates (the box with the
  needs-you edge), questions and options in the UI font, key hints as keys; the agents tree and the prompt card's
  text are in the UI font.
- Only the six HiFi pieces (ADR 0023); colour on lamps only (ADR 0002). The whole look is one commented block at
  the end of `styles.css` plus the markup above.

## Consequences
- Amends ADR 0001: where it says the chat looks like the terminal (monospace, `●` / `⎿` rows, the `>` band), this
  ADR wins. Words, keys and behaviour still follow the CLI; a wording change still needs the CLI checked.
- Tool rows carry a duration the CLI does not print; live calls time to now, read-back calls to their result
  line, so a resumed transcript can show slightly different times from the live one.
- Text search and selection see the CLI's words (a strip's sentence is its label, not its text; the kind labels
  are uppercase by CSS only).
- Not changed: the transcript fills its pane (ADR 0014, no reading-width cap), wrap (ADR 0017), the Fine wave
  (ADR 0024), the recap line, Ctrl+O transcript mode, dense mode, split panes, follow, search.
- Revert: `git revert` the Round 8 plate commits.

## Amendment (2026-11-25): tables render as tables
The user asked for real tables: the CLI's box-drawing grid ran off the side of the pane once a cell was long. Markdown
tables now render as `DocTable` (Rich.tsx), design TB1 + TB4: a recessed well, the header as a readout strip
(printed labels in cells with machined dividers), faint zebra rows, a column divider, cells that wrap, the markdown's
alignment kept. This replaces "the CLI's box tables keep their structure" for tables only.

