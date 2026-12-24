# The fork's look

What this fork changes about how the app looks, and where. Why: [ADR 0038](decisions/0038-fork-look.md). Where another page
describes Studio's colours, fonts, corners or Appearance pickers, this page wins on this fork.

| What | Where |
|---|---|
| Colours, radii, fonts, motion tokens | the token block of `src/renderer/src/custom.css` (`:root[data-theme="night"]`) |
| Cards and gutters (panes, rail, Details) | the `.body`, `.rail` and `.pane` rules in `custom.css`; `--gap` is the gutter (the column between panes is inline in `App.tsx`) |
| Corners upstream writes as literals | the `:is(...)` lists in `custom.css`, one per radius |
| Glows drawn with a literal shadow | the `box-shadow: none` lists in `custom.css` |
| Code comment colour | `RECOLOR` in `src/renderer/src/highlight-worker.ts` |
| Display, Chassis, Glow and a project's Display not applied, pickers hidden | `FIXED_LOOK` in `src/renderer/src/Themes.tsx` |

## Colours

| Variable | Means |
|---|---|
| `--action` (lavender) | the primary action, the selection, focus |
| `--work` (sky) | working |
| `--need`, `--warn` (yellow) | needs you; a meter getting full |
| `--err` (rose) | an error; a meter that is full |
| `--done` (grey) | finished |
| `--success` (green) | added lines, passed checks |

Upstream uses `--need` for "full" and "failed" too, and `--done` for "added" and "passed". Two lists after the tokens point
those classes at `--err` and `--success`.

## Fonts

`--mono` is the UI font here, because upstream sets all its chrome in it. `--code-font` is the real monospace; the `--mono`
list in `custom.css` gives it back to code, diffs, the editor and the terminals (xterm reads `--mono` off its own element). The prompt and
tool rows use `--cli`, which is `--code-font`.

## Rules

- Override upstream's CSS in `custom.css`; do not edit `styles.css` or `studio.css`.
- No `!important` on motion: the reduced-motion rule in `styles.css` must win.
