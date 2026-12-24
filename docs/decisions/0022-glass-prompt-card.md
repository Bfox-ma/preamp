# 0022. The prompt area is a glass prompt card

Status: Accepted (2026-11-15)

## Context
ADR 0001 has the prompt area copy the CLI: a rule with the session name, the `❯` line, a bottom
rule, the user's status line and the mode line. In the round-3 prompt canvas (design R3-A, "glass
input card") the user ruled on 2026-11-15 that A is best for the prompt area: a card with its
controls on it, readable at a glance, instead of terminal rules and two text lines.

## Decision
The prompt area departs from ADR 0001; the transcript, keys, wording and dialogs do not.
- **Prompt card** (`Composer`, `.pc-card`): a rounded glass card holding the queued 'After turn'
  rows (Edit / Remove), the input (block caret, placeholder `Message <session name>`; `!` mark in
  shell mode) and the **tool row**: attach, permission-mode chip (mode colour, click cycles as
  Shift+Tab), model · effort chip (opens the model picker), `← N agents`, context ring and %, and
  Send, or while Claude works Interrupt (esc), After turn (ctrl+shift+enter) and Steer now
  (ctrl+enter). The border takes the working tint (`--work`) or shell mode's colour.
- **Hint row** under the card: `? shortcuts / commands @ files ! shell` (working: `esc to
  interrupt · Steer lands at the next tool step`; transient hints and Claude Code's notices take
  that place, as they took the mode line's), the 5h and week meters, the account chip.
- The user's own `statusLine.command` output stays, as one dim line under the hint row.
- Every key keeps its meaning (`docs/systems/composer-and-keys.md`); permission boxes still replace
  the whole prompt area (ADR 0007).

## Consequences
- The old status line (built-in model / effort / context) and the mode line are gone; their facts
  live on the tool row and hint row. The CLI's `Try "…"` placeholder is gone.
- Followed sessions keep the CLI footer (no prompt to put a card around).
- Revert: `git revert` the prompt-card commit(s), or reset to the tag `before-prompt-card`.

## Amendment (2026-11-24): prompt design B

The tool row left the card for an instrument strip docked under it (labelled MODE, MODEL, ACCT, AGENTS, CTX cells,
then attach); the card keeps the text and its keys. The hint row lost its 5H / WK readouts and account chip (the
limits are in the title bar, the account is in the strip) and shares its line with the status line. Chosen by the
user from five proposals ("B is best by a mile").
Later the same day: the status line and the idle key hints left the prompt area (the hints are in Help and
`/help`), and the 5H readout came back as a strip cell beside CTX. Nothing sits under the strip at rest.
