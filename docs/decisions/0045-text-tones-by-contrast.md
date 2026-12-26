# 0045. Text tones and sizes come from measured contrast

Status: Accepted (2026-12-26). On this fork only, amends the reply inks of [0040](0040-calm-conversation.md).

## Context

The whites and sizes of text were picked by eye. Measured (APCA, |Lc|, against the ground a text really lies on), headings and names stood just
over Lc 90, white in code at 96, and most labels, times and hints, 12px, at 38: too dim to read at that size. A disabled button was at 18.

What is known about eye comfort, by strength: size and a floor under contrast matter most; very bright text on a dark ground blooms, more so with
astigmatism, so body text sits at Lc 75 to 90; the typeface matters less than size, spacing and rendering. Tinting text warm is not supported.

## Decision

- **Floors**: Lc 75 for text of 14px and up, 60 for 12 to 13.9px, 45 for what is disabled, a placeholder or decoration. State colours: 55.
- **Ceiling**: Lc 90 for light text. No pure white. The greys stay neutral, never warm.
- **Five inks** (values and uses: [custom-look](../custom-look.md)). The dimmest is never for text someone has to read. Upstream uses `--ink-4` for just
  that, in hundreds of rules, so `body` points `--ink-4` and `--ink-5` at `--ink-3`; the dim step is `--ink-hint`.
- **Disabled is an ink, not an opacity**: opacity takes the text down with its ground, to a level nobody chose. An icon without words keeps the opacity.
- **Sizes**: replies stay at 0040's 15px / 1.6 and prompts at 15px / 1.55, in every layout (14px / 1.5 in the dense transcript); plans 14px / 1.55; code 13px / 1.6 and diff text 12.5px on a 21px line (a larger diff face would move its wraps); tool rows 12.5 to 13px; labels, times and
  keys 12px, and nothing smaller.
- **Weights**: 400 to read, 500 for emphasis and labels, 600 for a title of one line.
- **Lines** of prose stop at about 100 characters (`84ch`: a `0` is wider than an average letter; wide enough that a single window is not half empty, short enough that the eye finds the next line): the cap is on paragraphs, headings and list items. Code, tables and diffs use the width, also inside a list or a quote.
- **Typeface**: unchanged, the system's own (Segoe UI Variable Text, optical size on) and Cascadia Mono.

`scripts/audit-text.ts` measures the text on screen in the demo views it is given and fails on a broken floor, ceiling or size. Text on a gradient or an image, in a fade or under
another layer it lists as unmeasured; weights and line lengths it does not judge ([its limits](../systems/demo-and-screenshots.md#the-text-audit)). Run it on a screen you add or restyle, and after an upstream merge.

## Consequences

- Fewer steps: a label and an aside are the same ink now. Size, weight and place tell them apart.
- Code and diffs take 1px more per line, so a window of diffs shows slightly fewer; a short reply line leaves the right of a wide window empty.
- State, syntax and account colours are not on this scale: the audit lists them apart when under Lc 55 and does not fail on them for contrast
  (size and the ceiling still apply). Code comments and Nord's blue are lifted to 55 on the code well (`RECOLOR`); on a diff's tinted line the
  blue is 53, and a user's own dark account colour can be lower. The lists match by colour, so unrelated text in the same colour is listed too.
- A new upstream rule with a literal white, a size under 12px or its own opacity is not caught by the tokens, only by the audit.
