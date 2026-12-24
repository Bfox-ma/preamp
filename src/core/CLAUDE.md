# src/core: the session engine (plain TypeScript, no Electron)

- `src/core/session.ts`: `Session` wraps one Claude Agent SDK `query()` per session (one
  long-lived Claude process fed by streaming input) and builds `State`: `entries` (the transcript
  model, `Entry`), tool calls, sub-agents, background tasks, the pending prompt queue, limits,
  context. Subscribers get `emit()`; main turns that into the wire. It re-exports the helper modules
  below, so other code imports from `session.ts` only.
- Split out of it (pure helpers, no `Session`): `src/core/state.ts` (the `State` / `Entry` model),
  `src/core/transcript.ts` (reading .jsonl transcripts), `src/core/follow.ts` (live follow reads),
  `src/core/lines.ts` (what one line means), `src/core/limits.ts` (limit / API-error wording),
  `src/core/settings.ts` (settings layers), `src/core/shell.ts` (the '!' shell).
- `src/core/tools.ts`: pure formatting of tool rows and results the CLI way (`cliTool()`,
  `toolResult()`). `src/core/app.ts`: `APP_NAME` only.
- Resume, live follow and sub-agent replay parse Claude Code's own transcript `.jsonl` files with
  the same entry model; keep live and parsed paths producing identical entries.
- No Electron imports: headless scripts (`scripts/smoke-core.ts`, `scripts/check-rewind.ts`,
  `scripts/check-spawn.ts`) run this code directly.
- Prove engine changes with a real-SDK script on Haiku (or low effort) in an empty temp folder,
  not only by type-checking.
- Systems: `docs/systems/chat-transcript.md`, `docs/systems/permissions.md`,
  `docs/systems/subagents.md`, `docs/systems/follow.md`.
