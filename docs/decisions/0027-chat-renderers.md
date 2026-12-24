# 0027: Chat renderers

Date: 2026-12-09. Status: accepted (the user's ask).

## Context

The chat copies terminal Claude Code (ADR 0001) and reads as a document (ADR 0026). Some things replies keep naming are
more useful as controls than as text: questions to answer, commands to run, local servers, commits, pull requests,
file lines, tables of numbers, mockup pages, before / after screenshots, colours and times.

## Decision

A reply's patterns may be drawn as small racks in the app's look (a gutter with a lamp and a name reading down), from
`src/renderer/src/Renderers.tsx`, routed by `Rich.tsx`. The text they come from stays readable on its own: a renderer
adds controls, it never hides what Claude wrote except where Claude wrote it for the app (a ```choices block, which
Claude is told about in its briefing, `RENDERER_NOTE` in main). Picked designs (2026-12-09): 1A decision forms, 2B
command blocks, 3B server cards, 4B checklist racks, 5B commit strip, 6B pull request strip, 7B file:line fold-open,
8B table racks, 9A live mockup page, 10B before / after side by side, 11B a strip of what a reply names.

## Consequences

This is an exception to ADR 0001 for these patterns only; the rest of the chat still copies the CLI. Each renderer is
a pattern and a component, added one at a time; the board tracks them as "Chat renderers 1-11".
