# 0049. Compact writes a handoff note first, then compacts around it

Status: Accepted (2026-12-26). On this fork only, amends [0048](0048-context-meters-per-ai.md) (what a Compact key does, and when it may be pressed) and [0001](0001-chat-copies-the-cli.md) (the CLI has no such command).

## Context

Compact sent a bare `/compact`, and only between turns. A compaction in the middle of work loses what was half done and why. The user wants the key "to instead fire the best way to ask Claude to get to a near
stopping point and compact while preserving quality information", and the same key for Codex.

## Decision

**Every Compact key runs a wrap-up** (`compactSession()`, the `wrapup` IPC, `Wrapup` in `src/core/wrapup.ts`), in two real prompts that stand in the chat as they are:

1. `HANDOFF`: reach a clean stopping point, start nothing new, write a handoff note.
2. Only when that very turn ends well: `compactCommand()`. Claude and Antigravity get `/compact` with the `KEEP` rules, Codex its own compaction.

- **It may be pressed while the session works or waits on you.** The note then goes into the session's own queue, after what is queued already. The compaction goes ahead of what was queued behind the note.
- **The note is a turn of its own** (`OwnTurn`). The queues join plain messages into one prompt; the note is never joined, and never steers. Its end is known by id: Claude's by the message ids a result answers, Codex's by the turn id, Antigravity's
  by the request it answers. Another turn's end never counts.
- **Main decides** (`Wrapup.allowed`): not when followed, loading, empty, compacting, or wrapping up already. A second press does nothing.
- **Stop cancels it.** While it waits, the note is taken back; while it is written, nothing is compacted, even if the note ended well in that moment; while it compacts, the agent is asked to stop. A stopped or failed end is said once in the chat (`endNote()`).
  Taking the queued note back by hand counts as Stop.
- **One line everywhere** (`LaneSummary.wrapup`): the working line, the header, the cards and the sidebar say the step. The session's Compact keys read "Wrapping up", are off, and name the step in their tooltip.
- A typed `/compact`, and Rewind's summarize, are as they were.
- /clear and closing the session end it silently. An account change ends it and says so, except once the compaction runs: that one finishes.

**Codex keeps what OpenAI's compaction keeps.** `CODEX_COMPACT_PROMPT` is set as `config.compact_prompt` on every thread the app starts, resumes or forks, but with an OpenAI login it does not take effect: Codex (0.177.4) has OpenAI do the
compaction (`compact_remote_v2.rs`), sends no prompt with it and gets an encrypted result back. The prompt serves only providers without that, where Codex compacts by itself. So on Codex the wrap-up is the note, then a plain compaction, and the tooltip says that Codex decides what it keeps.

## Consequences

- Given up: a cheap Compact. It costs one more turn, on a full context. Type `/compact` for the bare one.
- It is a prompt of yours, like `send`: Verify's tries and the wake and message budgets of a team start afresh. It does not answer a goal's question.
- Where `compact_prompt` does take effect, it also replaces the user's own from Codex's config, and automatic compactions use it.
- Claude Code (checked on a real run) keeps the newest messages word for word beside its summary, so the note stays whole. The summary itself rewords it.
- On Codex your own messages stay word for word, the note does not have to: what is kept of it is encrypted, and was not proven.
- For the wrap-up a compacting Codex session is busy, so Stop reaches it and messages wait. Codex refuses a message during a typed `/compact`, as before.
- A note that hits a usage limit ends the wrap-up. When the session continues by itself later it sends the note again, as any prompt, without the compaction.
- A message steered into Claude's note is answered first; the compaction waits for that.
- A `/compact` that ends without having compacted counts as failed.
- Nothing of it is saved: after a restart there is no wrap-up.
- Implementation: `src/core/wrapup.ts`, `src/core/ownturn.ts`; [commands](../systems/commands.md). Real check: `scripts/check-wrapup.ts`.
