# 0038. This fork has one calm look of its own

Status: Accepted (2026-12-24). On this fork only, replaces the look [0031](0031-studio-is-the-one-look.md) fixes.

## Context

Studio draws the app as hi-fi equipment: near-black columns, lit readouts, printed mono labels, and a choice of Display,
Chassis and Glow. This fork wants a quieter surface to read for hours, and it still takes upstream's changes, so its look
has to sit beside upstream's CSS and not in it.

## Decision

The fork has one fixed look, in `src/renderer/src/custom.css`, loaded after `studio.css`: charcoal cards with rounded corners
on a darker canvas, the system font, no glow and no grain. It is built from the variables `styles.css` and `studio.css`
already read; where they write a literal, `custom.css` overrides the rule. Upstream's rules are never edited or deleted.

Display, Chassis and Glow are inert. `FIXED_LOOK` in `Themes.tsx` stops the stored choices and a project's Display from being
applied and hides every picker for them. Their code, stored values and tests stay, so upstream changes to them still merge.

[0002](0002-graphite-palette.md)'s rule holds: colour means state. Sky is working, yellow is needs you and a meter
getting full, rose is an error and a meter that is full, lavender is the action or the selection. A finished session is
grey. Green is kept for added lines and passed checks. Session tab colours and account colours are the user's own.

## Consequences

- 0031 still holds in the rest: no theme check, no second code path for a look, no picker. Needs you is no longer red.
- A new upstream component arrives in the fork's colours through the variables, but with upstream's literal corners and any
  literal colours. Check it after a merge and add it to the lists in `custom.css`.
- `--mono` is the UI font. A new surface that shows code joins the code list in `custom.css`, or it is not monospaced.
- [custom-look](../custom-look.md) lists what the fork changes and where.
