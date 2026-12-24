# 0023. HiFi Round 5: one instrument language at one strength

Status: Accepted (2026-11-16)

## Context
The HiFi rounds gave the chrome a hardware feel, but each surface had drawn its own labels, dots, bars and
key caps, so some read louder than others. In Round 5 the user approved one small vocabulary used evenly over
the whole window ("good enough, go for it", 2026-11-16).

## Decision
The chrome uses six pieces, and only these, at the same strength wherever they appear (tokens `--hf-*` and the
shared rules at the top of `src/renderer/src/styles.css`; `Ladder` and `Ro` in `src/renderer/src/ui.tsx`):
- **Silkscreen label** (`.hf-label`; the older `.lbl` matches it): Geist 600 9.5px caps, 0.13em tracking, #8e939b.
  Rail heading and project names, tile labels, Details section labels, the pane state word, recap, Tip, 5H / WK,
  preview-card state and keys, home groups, the permission tag, the agents tree.
- **Machined rule** (`.hf-rule`): 1px dark over 1px light. Under pane headers, after Details section labels,
  either side of the recap, under home groups, in menus and the preview card, under the permission header,
  above the agents tree; split-pane cards take the same dark outer / light inner edge.
- **LED ladder** (`Ladder`): the app's one meter. Segments 3x6 with a 1px gap; lit silver, unlit graphite
  #36383d; lit amber past 75%, coral past 90%. 16 segments in the title bar, preview card and accounts, 12 in
  Details tiles, 10 for the prompt card's context, 8 in the hint row. The thin bar `Meter` is gone.
- **Matte lamp** (`.hf-lamp` + a state class): a flat disc in the state colour, 1px dark rim, 1px halo; unlit
  is graphite. Every state dot: pane header, strip, rail counts, server dot, needs-you chip, Waiting row,
  Running tile, on / off rows, agents tree, home live dot, menus, preview card, permission badge.
- **Key** (`.hf-key` and the kbd classes that join its rule; `.hf-keybtn` and the small buttons that join it):
  a flat face with a darker lower lip. Every key hint and every small button. Primary actions (Steer now, Send,
  the preview card's Yes, a dialog's primary) are the one light key.
- **Readout** (`Ro`): clean sans, tabular figures, the unit smaller and in the label grey; no dot-matrix fonts.
  Headline numbers (tiles, title bar, pane time, recap counts) are silver; numbers in lists (rail times, home
  ages, spinner, agents tree) use the secondary ink.
- The plate's grain is brushed (the same noise stretched sideways) at under half the old alpha, still pre-blended.
- Even touch: no surface gets a piece the others do not, and none is drawn louder. No gradients, no gloss, no glow
  beyond the 1px halo, never the tab colour.

## Consequences
- State colours sit on lamps (the CLI's working line keeps its own colour) (ADR 0002 amendment 2026-11-16, HiFi Round 5).
- Untouched: the glass and transparency, transcript content (terminal text, tool rows, diffs, permission option
  rows), the CLI's working line (verb, brackets, colour), layout sizes, behaviour and keys. The
  agents tree under the prompt marks rows with lamps instead of the CLI's ●/○; the selected row keeps its fill.
- New chrome uses these pieces instead of drawing its own.
- Revert: `git revert` the HiFi Round 5 commits, or reset to the tag `before-hifi`.
