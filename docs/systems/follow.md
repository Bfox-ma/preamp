# Live follow

Opening a conversation another Claude Code process is still writing (the terminal CLI, or another
app session) follows it live and read-only, with "Continue here" to fork it (ADR 0012).

## Detection (when opening a conversation)

`followFor()` in `src/main/index.ts` decides, by mode:

| Mode | Used by | Follows when |
|---|---|---|
| `pick` | resume picker, start screen, Details, `/resume` | a live terminal process holds it (`heldByTerminal()`), or the terminal wrote it within `LIVE_MS` |
| `restore` | app start | same as pick |
| `restore-followed` | app start, for sessions saved as followed | any writer at all (terminal or SDK); `liveElsewhere()` with an `Infinity` age |

Never followed: one this app's own sessions holds. A conversation released in the last `LIVE_MS`
(`released`) is not followed on mtime alone; a live terminal holder still wins. Demo and snapshot
runs never follow.

- `heldByTerminal()`: reads `~/.claude/sessions/` pid files with entrypoint `cli` and checks the
  pid is alive.
- `liveElsewhere()`: the transcript (or a sub-agent transcript, `lastWriteOf()`) was written
  within the age limit, or within `IDLE_MS` while its turn is unfinished; `tailOf()` reads the
  file's tail for who wrote last and whether the turn is open.
- `transcriptFile()` finds the `.jsonl` under `~/.claude/projects` (its folder's project dir first,
  then every project dir); `locateTranscript()` is the same answer from async calls. Both share a
  cache of where each file was found (checked again with one stat) and remember a full-scan miss for
  `MISS_MS` (10 s), so a session whose file isn't written yet doesn't rescan every second.
- All of these use async file calls only: `followFor()` returns a promise that `Session.load()`
  awaits after it has already said it is loading (`State.loading`, see
  [chat-transcript](chat-transcript.md#loading-a-saved-conversation)).

## Tailing

`Session.load()` with a follow source reads the transcript (the two-pass load in
[chat-transcript](chat-transcript.md#loading-a-saved-conversation); `State.follow` is set with the first
pass, the tail starts after the second), then `startFollow()` watches the file
(`fs.watch`, plus a `FOLLOW_POLL_MS` poll because Windows misses events) and the sub-agent folder
once it exists (`watchSub()`). New lines go through `followLine()`, which reuses the resume parser:
tool rows, replies, sub-agents, queued prompts shown as `> ` steers (`steerFromTranscript()`). While the other process is busy, prompts typed there wait in its queue: `queue-operation` lines (enqueue / dequeue / remove, `queueOp()`) rebuild it, from the file head when tailing starts (collected in the load's one streamed pass, `transcriptExtras()` `queueOps`) and line by line after, into `follow.queued`, drawn as grey `❯` rows under the transcript like the CLI. Claude Code also logs empty entries, so a dequeue takes the oldest entry with text, a remove that doesn't match exactly falls back to a trimmed or contained match (`dropQueued()`), and a prompt that reaches the conversation (typed line or queued-command attachment) drops its queued copy.
`refreshFollow()` derives busy / idle / "probably waiting on a y/n" from the last line's kind, the
quiet time (`WAIT_MS`, `IDLE_MS`) and the other process's permission mode. Writes to the
conversation's workflow run folders (`Follower.runWrite`, set by `readRuns()`) count only against
idle: they must not hide a waiting y/n or make a quiet main transcript look busy.

## Read-only and Continue here

- `State.follow` is set; the renderer shows `FollowLine` instead of the prompt box, drawn as the prompt card (ADR 0022) with Continue here as its button; the hint row and the terminal's status line sit under it.
- Core refuses actions with `followBlocked()` (prints `FOLLOW_NOTE`); the app keydown handler
  blocks Esc (only while working), Ctrl+C/Ctrl+B (while working) and Shift+Tab for a followed
  session and says so.
- `continueHere()` stops following and sets a fork resume plan cut at the last safe point
  (`SAFE_CUT`: after a prompt, result or turn end). The next prompt starts a new Claude process
  that forks the conversation; the other process keeps its own.

## Key symbols
- `src/core/session.ts`: `startFollow()`, `watchSub()`, `followLine()`, `refreshFollow()`, `stopFollow()`, `continueHere()`, `followBlocked()`
- `src/core/follow.ts`: `liveElsewhere()`, `heldByTerminal()`, `tailOf()`, `lastWriteOf()`, `LIVE_MS`, `IDLE_MS`, `WAIT_MS`, `FOLLOW_POLL_MS`, `FOLLOW_NOTE`, `Follower`
- `src/core/transcript.ts`: `transcriptFile()`, `locateTranscript()`, `MISS_MS`
- `src/core/state.ts`: `FollowSource`
- `src/main/index.ts`: `followFor()`, `released`, `restore()`
- `src/renderer/src/Details.tsx`: `FollowLine`

## Traps
- Never write to a followed conversation: no `send()`, `interrupt()`, mode change or rewind.
- A watcher on a deleted or renamed file errors on Windows (EPERM); it must be caught, or main
  crashes. The poll keeps working.
- The renderer's follow note text (`FOLLOW_NOTE` in `Details.tsx`) and core's differ on purpose:
  one is the key-press hint, the other the transcript line.

## Verify
- `bash scripts/shots.sh <dir> follow` (demo fakes a followed session).
- Real check: run `claude` in a terminal in a scratch folder, start a turn, then open that
  conversation from the app's resume picker. Then try Continue here.
