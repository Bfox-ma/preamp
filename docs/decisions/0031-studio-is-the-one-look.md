# 0031: Studio is the one look

Date: 2026-12-21. Status: accepted. Amends [0002](0002-graphite-palette.md).

## Context

The app had three themes behind a picker: Grey (the original see-through graphite window, the base styles in
`styles.css`), Studio (id `night`: flush black columns, hairlines, display windows, lit readouts; its shapes in
`studio.css`) and Amber. Studio became the default on 2026-12-15 and the only one shown. Keeping the others meant
every screen had two code paths (`useTheme() === 'night'`) and two sets of rules, and a fix made in one look could
silently miss the other.

## Decision

Studio is the only look. `index.html` sets `<html data-theme="night">` before anything paints; there is no theme
picker, no Grey and no Amber, and no `QUILL_THEME`. The look choices left are values of
Studio's own variables (Settings > Appearance; amended below).

0002's rule stands inside Studio: graphite and white, colour means state. Each Display maps
working, done and the readouts to its own hues; needs you and error are red in all of them, amber is warning. A
Display's hues are still never decoration.

## Consequences

- Never add a theme check, a second code path for another look, or a theme picker.
- `styles.css` is the base layer and `studio.css` the Studio layer, loaded after it and scoped to
  `:root[data-theme="night"]`. A new style goes in whichever layer already styles that element; do not add a base
  rule that a Studio rule then overrides. Base rules Studio fully overrides are dead and can be deleted.
- Screenshots and mockups are Studio only.

## Amendment (2026-12-22): Display, Chassis, Glow

- The palette is now the Display: 18 after hi-fi gear and Custom (your readout, working and done colours; needs you is
  locked red). Champagne (`sonyes`) is the default; Sunset is gone and reads as Champagne.
- Chassis is the panels' finish: Black, Gunmetal, Warm Obsidian, Avionics Navy. Dark only; there is no light mode.
- Glow is how much light readouts give off: Matte, Studio, Hi-Fi.
- A project may have its own Display, on its sessions' panes and Details only.
- All of it is CSS variables in `studio.css`. Still no theme check and no second code path in a component.
- Every surface follows the Chassis: panels, menus, dialogs, wells and the base layer's greys are its variables. A
  hard-coded dark hex as a background is a bug.
- The Details rack (which units show, their order, folds, the display's size) is layout, not look: one set of
  preferences per machine and no second code path.
