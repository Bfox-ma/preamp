# 0045. Text tones and sizes come from measured contrast

Status: Accepted (2026-12-26). On this fork only, amends the type sizes and the reply inks of [0040](0040-calm-conversation.md).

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
- **Sizes**: reading text (replies, prompts, plans) 14px / 1.55 in every layout, 1.5 in the dense transcript; code and diffs 13px / 1.6; tool rows 12.5 to 13px; labels, times and
  keys 12px, and nothing smaller.
- **Weights**: 400 to read, 500 for emphasis, labels and the prompt bubble, 600 for a title of one line.
- **Lines** of prose stop at `76ch`. Code, tables and diffs use the width.
- **Typeface**: unchanged, the system's own (Segoe UI Variable Text, optical size on) and Cascadia Mono.

`scripts/audit-text.ts` measures all of it in demo windows and lists what breaks a rule. Run it on a screen you add or restyle, and after an upstream merge.

## Consequences

- Fewer steps: a label and an aside are the same ink now. Size, weight and place tell them apart.
- Code and diffs take 1px more per line, so a window of diffs shows slightly fewer; a short reply line leaves the right of a wide window empty.
- Syntax colours and account colours are not on this scale. Nord's blue (Lc 46 to 49) and comments (43) in code, and a user's own dark account colour, stay
  under 55; the audit lists them apart.
- A new upstream rule with a literal white, a size under 12px or its own opacity is not caught by the tokens, only by the audit.
