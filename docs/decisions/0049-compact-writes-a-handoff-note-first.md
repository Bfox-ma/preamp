# 0049. Compact writes a handoff note first, then compacts around it

Status: Accepted (2026-12-26). On this fork only, amends [0048](0048-context-meters-per-ai.md) (what a Compact key does, and when it may be pressed) and [0001](0001-chat-copies-the-cli.md) (the CLI has no such command).

## Context

Compact sent a bare `/compact`, and only between turns. A compaction in the middle of work loses what was half done and why. The user wants the key "to instead fire the best way to ask Claude to get to a near
stopping point and compact while preserving quality information", and the same key for Codex.

## Decision

**A Compact key runs a wrap-up**, in every session but those whose turn ends are watched (below) (`compactSession()`, the `wrapup` IPC, `Wrapup` in `src/core/wrapup.ts`), in two real prompts that stand in the chat as they are:

1. `HANDOFF`: reach a clean stopping point, start nothing new, write a handoff note. The chat shows two lines of it.
2. Only when that very turn ends well, with something written: `compactCommand()`. Claude and Antigravity get `/compact` with the `KEEP` rules, Codex its own compaction.

- **It may be pressed while the session works or waits on you.** The note then goes into the session's own queue, after what is queued already. The compaction goes ahead of what was queued behind the note.
  Its row there reads "Compact after this turn" and has only Cancel, which takes back the wrap-up and leaves the work alone. Up does not bring it into the prompt.
- **The note is a turn of its own** (`OwnTurn`). The queues join plain messages into one prompt; the note is never joined, and never steers. Its end is known by id: Claude's by the message ids a result answers, Codex's by the turn id, Antigravity's
  by the request it answers. Another turn's end never counts, and an end that cannot be told to be the note's ends the wrap-up as failed. So does a turn cut short (tokens, requests, a refusal, an error, a usage limit).
- **A compaction counts once the agent showed that it compacted**: Claude's `compact_boundary`, Codex's `contextCompaction` item of that turn, a smaller context reported by Antigravity. A printed reply is not enough.
- **Main decides** (`Wrapup.allowed`): not when followed, loading, empty, compacting, or wrapping up already, nor while a message of yours with the note's exact text is queued already. One queued later is an ordinary prompt: the note is known by its place in the queue. A second press does nothing.
- **Stop cancels it.** While it waits, the note is taken back; while it is written, nothing is compacted, even if the note ended well in that moment; while it compacts, the agent is asked to stop. A stopped or failed end is said once in the chat (`endNote()`).
- **What the surfaces say** (`LaneSummary.wrapup`): while the note waits, the session is still at its work, and the working line, header and cards keep saying so; a card adds "Compact queued", the sidebar's preview card "compact after this turn".
  From the note on they say the step. The Compact keys are off meanwhile, read "Queued" and then "Wrapping up", and name the step and how to cancel it. A card has no Compact key then.
- **Where a turn's end counts as a task done, Compact stays the bare `/compact`**, between turns (`completionWatched()` in main): a team's worker, a racer, a session that is watched or waited for, one under Verify. The note's turn would be reported as the task's end.
- A typed `/compact`, and Rewind's summarize, are as they were.
- A rewind, /clear, another conversation in the session and closing it end it silently (`OwnTurn.forget()`). An account change, or a new model that Claude must restart for, ends it and says so, except once the compaction runs: that one finishes.
  The agent's process ending ends it as failed. A restart between two turns (effort, folders) keeps the conversation, and the wrap-up goes on.

**On Codex nothing is set.** `config.compact_prompt` was tried on started and resumed threads. In a real run (0.177.4, an OpenAI login) it had no effect: OpenAI does the compaction there, gets no prompt with it, and gives back an encrypted result. With another provider it would
have replaced the prompt in the user's own config, for typed and automatic compactions too. So on Codex the wrap-up is the note and a plain compaction, and the tooltip says that Codex decides what it keeps.

## Consequences

- Given up: a cheap Compact. It costs one more turn, on a full context. Type `/compact` for the bare one.
- It is a prompt of yours, like `send`: Verify's tries and the wake and message budgets of a team start afresh. It does not answer a goal's question.
- Claude Code (checked on a real run) keeps the newest messages word for word beside its summary, so the note stays whole. The summary itself rewords it.
- On Codex your own messages stay word for word. What is kept of the note is encrypted; in a real run a code word that only the agent had said was still known afterwards.
- Antigravity was not seen to report its context during a `/compact`. If it does not, the wrap-up ends there with "not confirmed", although it may have compacted.
- Turn Verify on, and Compact loses its note in that session.
- As before this: a bare `/compact` on a watched Claude or Antigravity session goes busy and then idle, and who watches it sees a turn end.
- As before this: a `/clear` that you queue behind the note runs after the compaction.
- For the wrap-up a compacting Codex session is busy, so Stop reaches it and messages wait. Codex refuses a message during a typed `/compact`, as before.
- A usage limit on the turn before takes the queued note back. A note that hits one ends the wrap-up. When the session continues by itself later it sends the note again, as any prompt, without the compaction.
- A message steered into Claude's note is answered first; the compaction waits for that.
- Nothing of it is saved: after a restart there is no wrap-up.
- Implementation: `src/core/wrapup.ts`, `src/core/ownturn.ts`; [commands](../systems/commands.md). Real check: `scripts/check-wrapup.ts`.
