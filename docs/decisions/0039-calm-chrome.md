# 0039. Calm chrome instead of instruments

Status: Accepted (2026-12-25). On this fork only, sets aside the pieces of [0023](0023-hifi-round-5-instrument-language.md).

## Context

[0038](0038-fork-look.md) changed the fork's colours, corners and fonts and kept Studio's instrument language: printed capitals,
LED ladders, seven-segment digits, bevelled keys, and each surface's name running down a gutter. Against a quiet surface
those pieces are the loudest thing in the window, and most say what the content beside them already says.

## Decision

Same information, plain shapes, in `custom.css`:
- Label: sentence case, the UI font, 12px or more, the tertiary ink. Capitals only for real acronyms and names (MCP, PM, LP).
- Meter: one smooth 4px bar, grey until it matters. Context turns yellow at 60% and rose at 80%, a usage limit at 70% and
  90% (`meterTone` in `src/renderer/src/common.ts`). An account's colour stays on its name, not on its meter.
- Number: tabular figures in the UI font.
- Key: a flat quiet fill, no edge and no lip.
- Gutter label: gone, and its 24px goes back to the content. Where the name is nowhere else on the surface it is a heading:
  a project in the rail, the session menu, a collapsed Details tile's card, a project's menu, a rack in the chat.
- Lamp: only for a state. Display lamps that are off are not drawn.
- Popover: a translucent raised fill, one inner ring, a short scale and fade in. Hover eases for 180 ms, a press shrinks a
  button to 97%.

[0024](0024-fine-wave-status-mark.md)'s wave stays the status mark, at most three cells wide in the rail and the pane header
(upstream had grown it to seven). The tuning dial over a working prompt and the title bar's ruler of ticks are not drawn: the
dial repeats the header's state word, and the ruler is two bars with one mark per account.

## Consequences

- 0023 still describes upstream's code. Its markup and classes stay, so upstream changes to them merge; a new upstream
  label, meter or gutter arrives in the old style until it joins the lists in `custom.css`.
- Meters lose their printed 0 to 100 scale. Details prints the percent beside the reset time instead.
- Finished is grey everywhere. Yellow is needs you or a meter getting full, sky is working, rose is an error or a full meter.
- The conversation's own rows and the permission box keep their structure; only the shared pieces in them change.
