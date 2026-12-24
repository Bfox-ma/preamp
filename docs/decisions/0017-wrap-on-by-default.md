# 0017. Long lines wrap by default

Status: Accepted (2026-11-14)

## Context
Code running off screen in previews, diffs, prompt boxes and code blocks forced sideways
scrolling.

## Decision
Soft wrap is on by default everywhere (the editor adds a hanging indent). Alt+Z turns it off
app-wide and is remembered on this machine; off adds `.wrap-off` to the root element.

## Consequences
- The default stays on; do not flip it to match editor conventions.
- Implementation: `getWrap()` and `setWrap()` in `src/renderer/src/ui.tsx`.
