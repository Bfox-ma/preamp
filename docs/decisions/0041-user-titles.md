# 0041. A title you or your hook set names the session

Status: Accepted (2026-12-25)

## Context
A Claude Code `UserPromptSubmit` hook can title a conversation (`hookSpecificOutput.sessionTitle`), the same
`custom-title` transcript line `/rename` writes. App sessions run your hooks, but the title never showed: the live
reader skipped the line, and the generated name (`Lane.autoName`) outranked it after a restart.

Such titles can open with an emoji as a colour label ("swatch, then Demo | Report"). The app allows no emojis.

## Decision
- Name order (`pickName()`): rename in the app, custom title, generated or app-given name, stored title, first prompt.
- Only Claude's `custom-title` lines count as a custom title. `ai-title` lines and Antigravity's generated titles do not.
- A title belongs to one conversation. One continued from it (Continue on..., Continue here, a rewind) inherits it,
  emoji included, until it has a title of its own. /clear or resuming another conversation drops it; a resume that
  fails does not.
- `refineName()` reads the transcript's title before asking Haiku. No call is made when the session has a rename, a
  custom or inherited title, a generated or app-given name, or a stored title. The title is read again
  after the call: one that arrived meanwhile wins, and the answer is dropped.
- An emoji is allowed only inside a title you or your hook set. The app never writes one: not in its own text, and
  generated names are still asked for without. One that opens such a title is drawn as the row's swatch.
- The swatch is not the tab colour. The app still never sets that (ADR 0002).

## Consequences
- A hook that retitles on every prompt renames the session each time, workers and forks included. F2 pins a name.
- Agents that refer to a session by name can miss after a retitle; its id keeps working.
- A swatch is a colour that is not state. It stays a small mark, never a fill.
- The title is shown with runs of whitespace collapsed and the ends trimmed, and keeps any "folder:" prefix; the
  `/resume` list still drops that prefix.
- An idle session shows a title set from outside within about 5 seconds.
