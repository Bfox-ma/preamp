# 0024. The Fine wave status mark

Status: Accepted (2026-11-16)

## Context
The rail mark, the window title and the working line's spinner all copied Claude Code (ADR 0001, 0004): ◐ ◑
alternating every 960 ms, ✳ for every other state, and the CLI's star frames on the working line. The title
showed the same ✳ for waiting, done, error and idle. The user compared about 50 marks and chose the "Fine
wave", a braille wave of dotted bars. This breaks CLI parity on purpose and is new chrome motion, against the
lean-over-cool default (ADR 0009); the user chose it knowingly.

## Decision
- One module, `src/core/wave.ts`, holds the precomputed frames (`WAVE_LONG`, `WAVE`, `WAVE_STILL`,
  `WAVE_FLAT`): `h(f, x) = clamp(round(2.5 + 1.7 sin(2 pi f / 24 - 0.9 x)), 1, 4)`, two braille columns
  per cell filled from the bottom, 24 frames of 60 ms. Every user reads the wall clock, so all marks roll in step.
- Rail (`StatusGlyph`): the frames as pixel dots (`waveColumns()` decodes the braille; 2px dots, 3px pitch,
  12 x 11px), not font glyphs: braille text drew small, sat low and bled between frames, and through the
  `--cli` fallback chain (Cascadia Code is not always installed) the text strip hung the renderer. Working: the wave in `--work`, all 24 frames in a one-line
  clip slid by a stepped transform (compositor only). Waiting `⣿⣿` in `--need`, pulsing in two steps (2.4 s). Done `⣠⣾`
  in `--done`, error `⣷⣄` in `--err`, idle `⣀⣀` in `--ink-3`, all still.
- Window title (`updateTitle()`): the focused session's mark by `statusOf()`. Working runs its own 240 ms
  timer only while the focused session works; other states show their still shape.
- Working line: the three-cell wave (`waveLongFrame()`) in place of the star, in the CLI line's colour; a retry
  row shows the flatline `⣀⣀⣀` in its error or warn colour.

## Consequences
- Replaces the ADR 0004 amendment of 2026-11-14 on the glyph (◐ ◑ / ✳); the stripe part stands. The `✻`
  in the CLAUDE.md glyph list still applies to transcript lines (`✻ Baked for 9s`), not to the spinner.
- Unconfirmed by the user, kept as defaults: the error shape `⣷⣄` and done in `--done` green.
- Cost (2026-11-16): every continuous or fast animation recomposites the whole glass window. The rail steps the
  even frames every 120 ms (like the working line), waiting pulses in steps, the title ticks every 240 ms.
- If the stepped strip blurs at fractional scaling, the fallback is one module-level 60 ms timer writing
  `textContent` into the working glyphs (still no React render).
