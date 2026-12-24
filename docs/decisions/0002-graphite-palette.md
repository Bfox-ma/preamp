# 0002. Graphite + white, state colours only for state

Status: Accepted (2026-11-13). Amended by [0031](0031-studio-is-the-one-look.md) (2026-12-21): Studio is the
only look; the Grey window this ADR describes is now only the base layer under it, and Studio's working colour is
violet.

## Context
The user rejected a purple tint and decorative accent colours.

## Decision
Neutral graphite + white UI. Colour carries state only: coral = needs you, teal = working,
green = done, amber = warning, rose/red = error. Tokens live at the top of
`src/renderer/src/styles.css`.

## Consequences
- Rules out accent colours, gradients, theme pickers and purple anywhere (purple: except Studio's working colour, 0031).
- New UI uses existing tokens; a state colour on a non-state element is a bug.

## Amendment (2026-11-14): chat text uses the terminal palette
The user wanted the chat's text colouring to match terminal Claude Code, which draws with the ANSI
colours of their Windows Terminal scheme (Arctic Slate, Nord-like). Inside `.pane` the ink tokens
are redefined to that palette, inline code is its bright blue (`--t-code`), finished tool dots and
diffs use its green and red, and code is highlighted with Shiki's `nord` theme with purple mapped
to blue. Chrome outside the pane (rail, details, cards, buttons) stays graphite; state colours keep
their meaning; still no purple.

## Amendment (2026-11-14): picked session colours
Like Windows Terminal tab colours, the user can give a session a colour (right-click it: Change tab
color). The palette is Windows Terminal's own 16 colours, purple, magenta and lime included, plus a
custom picker; they are allowed because they mirror the terminal the user knows and are the user's
own labels, never set by the app. The colour is the row's left stripe and the session's mark in the
strip and pane header, never a fill, so it cannot be mistaken for state; state colours still win (a
waiting row keeps its coral fill). (Revised 2026-11-14: replaced the Arctic Slate swatches and the
row tint.)

## Amendment 2026-11-14 (2): the chat takes the Claude Code theme file
Inside `.pane` the chat uses the user's Claude Code theme `custom:arctic-slate`
(`~/.claude/themes/arctic-slate.json`): one dim (`inactive` #848A94), success #74BA68, error #D9564E,
warning #EBCB8B, diff bands `diffAdded` #3D4A3E / `diffRemoved` #4A3C40, prompts on
`userMessageBackground` #4C566A, selection #4C566A. Bold is drawn at weight 400, as Windows Terminal
draws it. Dialogs (mauve `permission` #B48EAD) follow in the dialogs build.
Dialogs (build 4) use the theme's permission mauve #B48EAD for their rule and title, plans #8FBCBB,
questions #848A94, the cursor row #88C0D0.

## Amendment 2026-11-15: working and done follow the tab colour (withdrawn 2026-11-16)

At the user's request, a session's tab colour (the colour you give it in the session menu) is its working
and done colour: `.tabbed` sets `--work`, `--work-text`, `--done` and `--done-text` from `--tab` on its rail row, strip item, pane and the Details
column, so the rail glyph, the pane lamp and time, the spinner line and the split-pane border take it.
Working animates and done is still, so the two stay apart. Needs-you (coral) and error (rose) stay fixed
state colours, so they still read across sessions. Transcript content (tool bullets, diffs) keeps the CLI's
colours. Without a tab colour, working stays teal and done green.

## Amendment 2026-11-16: tab colour back to the rail only

The user withdrew the 2026-11-15 amendment: too many things took the tab colour, which made state harder
to read. The tab colour now marks a session only in the rail (its stripe and sigil). Working stays teal,
done green, needs-you coral and error rose everywhere, and split panes are neutral cards (the pane with the
keyboard brighter). The app picks the work area's colours for clarity, not the tab colour.

## Amendment 2026-11-16: HiFi Round 5

State colours stay on lamps and the spinner verb only (ADR 0023). A number beside a lamp is silver (headline
numbers: tiles, title bar, pane time) or the secondary ink (numbers in lists: rail times and counts, home ages,
spinner, agents tree), never the state colour: the pane time and the rail counts are no longer coloured. The
needs-you and error words (the chip, a waiting row, the pane's WAITING label) keep their text colour.

## Amendment (2026-11-27): account colours
The user could not tell at a glance which Claude account a session runs on. Each account now has a colour
(`ACCOUNT_COLORS` in `src/core/app.ts`: 24 colours, no teal, plus any custom colour, picked in Settings > Accounts;
an account without a pick gets the next of the first six: blue, rose, sand, sky, lime, white). The colour appears only on the account's own mark: the
prompt strip's account cell (design F11: LED, name and that account's 5-hour meter lit in it), its account menu,
the session hover card and the Accounts settings. It never fills a row or bar, so it cannot be read as state; with one account nothing changes.

