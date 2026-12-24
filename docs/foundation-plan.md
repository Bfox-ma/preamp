# Foundation plan: tight, documented, agent-friendly (agreed 2026-11-14)
Living plan. Steps 1-6 are still to do. Runs AFTER the CLI transition build and live-follow are done (it touches every file they edit).

Order:
1. DONE 2026-12-18: typed IPC contract (`src/shared/ipc.ts`, helpers in `src/main/ipc.ts`).
2. PARTLY DONE 2026-12-18: src/main/index.ts (7.6k -> 1.8k lines, ipc-*.ts and friends) and src/core/session.ts (5.2k -> 3.6k; the Session class itself stays whole) are split; the renderer's big files are not yet. Split the big three by responsibility, pure moves (no behaviour change), screenshots before/after:
   - main/: sessions, ipc, git, ports, notify, window, schedules wiring, demo/snapshot
   - core/: engine, transcript, subagents, resume, commands, tools
   - renderer/: SessionList, Pane, Chat, Composer, Details, keys, App shell
   Target: no file over ~400-500 lines.
3. Rename lane -> session everywhere in code (identifiers, files, IPC channels, CSS classes). 'quill' stays only on disk (repo folder, %APPDATA%\quill, AUMID) (the name is Preamp since 2026-12-24); glossary documents it.
4. DONE 2026-12-18: the Ink TUI and its deps and scripts are deleted (git history keeps it).
5. Tooling: ESLint + Prettier, strict TS check, `npm run check` = typecheck + lint + test + build + screenshot set. `scripts/shots.sh` is already in the repo; demo fixtures still live in `seedDemo` and should move to a fixtures module.
6. DONE 2026-12-18 (tests/, `npm test`, part of `npm run check`): fixture tests for core logic only (tool-result summaries, diff/hunk builder, schedules nextRun, session engine replayed from recorded SDK messages). No renderer component tests; screenshots cover UI.
7. Docs: DONE 2026-11-14 (lean `CLAUDE.md`, nested folder guides, `docs/architecture.md`, `docs/systems/`, ADRs, `scripts/check-docs.ts`). When modules split, update the file map and system docs in the same change.
8. Agent setup: DONE (CLAUDE.md hard rules, `npm run check` as the definition of done, `scripts/shots.sh` for screenshots, `scripts/stop-typecheck.mjs` for an optional Stop hook, ADRs in `docs/decisions/`).

## Multi-model design (agreed 2026-11-14)
Goal (his words): "imagine I had an account with all the big models and wanted to be able to use all of them in ways" — a tool he can keep adding to, where several models can work on the same thing.

Build into the refactor (Claude stays the only live provider at first; behaviour unchanged):
1. **Agent engine interface** — a session runs on an engine (start, send/steer, interrupt, respond to permission, resume/fork, rewind if supported, events normalised to the existing Entry/ToolCall/sub-agent/pending model). Engines declare capabilities (rewind, sub-agents, plan mode, hooks, slash commands, limits); the UI hides what an engine lacks instead of faking it. Implementations: Claude Code (today), Codex (GPT, next), Gemini CLI etc. later.
2. **Model provider interface** — one-shot calls without an agent harness (prompt + context in, streamed text out, usage/time). Used by review/ask features. Providers: Claude (via the Claude login), GPT (via ChatGPT plan through Codex), others later.
3. **Provider-agnostic accounts** — an account = provider + credential kind (Claude subscription token, ChatGPT plan login via Codex, API key, ...), with per-provider limits shown where the provider reports them.
4. **Feature registry** — a feature module declares its command(s), the context it needs (diff, files, plan, last reply, selection), which providers/models it calls, and where its output shows (side note, panel row under the prompt, its own view). New ideas = new module, no core surgery.

First features (all wanted): `/review with <model>` (diff / file / plan reviewed by another model, side note + "Send to Claude"), `/ask <models>: <question>` (fan-out, answers side by side with time + tokens, send one into the session), "Get a second opinion first" on the plan box, full GPT sessions via Codex.

OpenAI sign-in: ChatGPT plan login (so GPT runs through Codex, for both full sessions and one-shot review/ask calls).

A session's engine is fixed when it starts (histories are not portable); `/model <gpt...>` in a Claude session offers "start a GPT session here", optionally seeded with a summary.

Sequence: CLI transition build -> live follow -> critique + reopen app -> foundation refactor with these layers -> research pass on the Codex SDK / CLI protocol (verify current API) -> Codex engine + GPT provider -> review/ask/second-opinion features -> critique.

## Modular branding (agreed 2026-11-14)
The name is undecided (shortlist so far: Benchtop as the favourite, Workloft / Benchloft as ownable alternatives; Workstack, Worksmith, Shopkit, Gridline ruled out by collisions). He's fine holding off as long as a name can be plugged in easily.
- One brand module (src/core/brand.ts, replacing src/core/app.ts): display name, command name, Windows AppUserModelID, data folder name, short tile text.
- Brand assets folder (build/brand/: icon .ico/.png, taskbar tile, wordmark) swapped as a set.
- Launcher (.cmd) generated from the brand command name.
- Settings folder comes from the brand module, with automatic one-time migration from the previous folder (%APPDATA%\quill) so accounts, sessions, schedules and pids move over; ports.ps1 reads the new pid file path.
- Start-menu shortcut + toast sender follow the brand app ID (clean up the old shortcut on change).
- Neutral internal names that never change with the brand: package name, env var prefix (QUILL_* -> e.g. APP_*; keep old names as aliases for a release), the window bridge API (window.quill -> window.app).
- Rebrand = edit brand.ts + drop assets + restart.
