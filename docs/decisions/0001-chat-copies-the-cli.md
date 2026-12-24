# 0001. The chat window copies terminal Claude Code

Status: Accepted (2026-11-13); the look amended by [0026](0026-chat-reads-as-a-document.md) (2026-11-17)

## Context
The app exists to replace terminal Claude Code for its one user, who lives in the CLI. Chat-app
styling (bubbles, Send button, friendly tool names) read as a different product.

## Decision
The chat is monospace and follows the CLI: `> ` prompts, `⏺ Tool(arg)` rows with `⎿` results,
inline numbered permission menus, the `✻ Verb… (time · tokens · esc to interrupt)` line, and
Claude Code's own wording, keys and tool names. When a chat-app pattern and the CLI disagree, the
CLI wins.

## Consequences
- Rules out message bubbles, Send buttons, chat-app cards and rewritten tool names.
- Any exception to CLI behaviour needs its own ADR (for example 0013, 0014).
- Implementation: [chat-transcript](../systems/chat-transcript.md).

## Amendment 2026-11-14
The bullet is `●` (U+25CF), the glyph Claude Code draws on Windows. `⏺` (U+23FA) is not in
Cascadia Code, so it fell back to a wider symbol font and squeezed the gap before the text.

## Amendment 2026-11-17
The words, keys, tool names, menus and behaviour stay the CLI's; the look does not. Since
[0026](0026-chat-reads-as-a-document.md) the chat reads as a document: prompts head their turn, replies are prose in
the UI font, tool calls are instrument rows and collapsed groups are strips.

- 2026-11-24 (user's choice): Claude's task list lives in Details, not under the working line; Ctrl+T opens
  Details on it. The working line keeps the CLI's `Next: <task>`.
