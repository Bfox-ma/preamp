# Agent guide

Electron + React + TypeScript desktop app that runs several Claude Code sessions at once, with a
chat that behaves like the Claude Code CLI. Processes, data flow, file map and glossary:
`docs/architecture.md`.
<!-- Maintainers: keep this file under ~100 lines. Facts live in one place; link, don't copy. -->

## Hard rules
- **Never push unless the user explicitly tells you to.** Commit locally and stop there: no push, remote or PR of your own
  accord, and never a force push. Preamp's own Git UI never pushes the user's repos (ADR 0010).
- **The chat takes its words, keys and behaviour from terminal Claude Code (the CLI wins; exceptions are ADRs) and its look from ADR 0026.**
- **The user-visible word is "session".** Never show "lane" (code names: glossary in
  `docs/architecture.md`).
- **Product name only from `APP_NAME`** in `src/core/app.ts` (ADR 0003). Never hard-code a name in
  UI text, titles, toasts or shortcuts.
- **One look** (ADR 0038 on this fork, over 0031): calm charcoal cards, colour means state only (ADR 0002). Tokens are at the top
  of `src/renderer/src/custom.css`; do not edit `styles.css` or `studio.css` for looks.
- **No emojis** anywhere, except in a session title the user or their hook set, shown as written (ADR 0041); the app never
  generates one. Claude Code's own glyphs above are fine.
- **No new settings or toggles** unless asked.

## Commands

Run from the repo root. The Bash tool here is Git Bash; `npx` commands also work in pwsh, but
`scripts/shots.sh` needs Git Bash.

| Task | Command |
|---|---|
| Type-check (covers `src/` only) | `npx tsc` |
| Build | `npx electron-vite build` |
| Docs check | `npm run check-docs` |
| Type-check, tests, build and docs check (Done) | `npm run check` |
| Screenshots with demo data, after a build | `bash scripts/shots.sh <outDir> [view...]` |
| Editor save path | `npx tsx scripts/check-files.ts` |
| Unit and fixture tests (zero tokens, part of check) | `npm test` |
| Engine against the real SDK (spends tokens) | `npx tsx scripts/smoke-core.ts [folder]`, `scripts/check-rewind.ts`, `scripts/check-spawn.ts`, `scripts/check-server-tool.ts`, `scripts/check-project-tools.ts`, `scripts/check-map-context.ts`, `scripts/check-crons.ts`, `scripts/check-context.ts`, `scripts/check-codex-engine.ts` (Codex protocol), `scripts/check-codex-session.ts` (the Codex engine), `scripts/check-agy-acp.ts` (Antigravity ACP protocol), `scripts/check-agy-session.ts` (the Antigravity engine), `scripts/check-agent-extras.ts` (checkpoints, /btw, rewind on Codex and Antigravity), `scripts/check-parity.ts` (thinking, forks, /compact, added folders on both), `scripts/check-continue-on.ts` (Continue on another agent), `scripts/check-wrapup.ts` (Compact: the handoff note and the compaction, on Claude and Codex), `scripts/check-opinion.ts` (Second opinion on each engine), `scripts/check-council.ts` (a Council debate on real engines), `scripts/check-orchestration.ts` (spawn, wait and inspect as the agent sees them; no spawn_agent in a worker) |

Done means `npm run check` passes; for visible changes, also `bash scripts/shots.sh <outDir> [view...]` and look at
every PNG; then commit locally. `scripts/stop-typecheck.mjs` can be wired as a Claude Code Stop hook in your own
`.claude/settings.json` (not shipped): it blocks finishing while `src/` or the docs have changes and `npx tsc` or the
docs check fails.

## Gotchas
- Never launch the app over the user's running copy, and never kill Electron processes you did
  not start. Screenshot and demo runs use a throwaway profile and are safe.
- IPC actions name their session (ADR 0006; rule in `src/main/CLAUDE.md`).
- `npx tsc` does not cover `scripts/`.
- Reading `out/` and `node_modules/` is denied. For SDK types, grep
  `node_modules/@anthropic-ai/claude-agent-sdk/sdk.d.ts` from Bash.
- Comments reading "Deliberate: see docs/decisions/..." guard choices that look like bugs. Read
  the ADR before changing that code.
- Docs reference code by file and symbol, never line numbers. New file under `src/`? Add it to
  the file map in `docs/architecture.md`; `npm run check-docs` fails otherwise.

## Decisions
ADRs in `docs/decisions/`; ask before reversing one. The full index, one line each, is
`docs/decisions/README.md`: read it before changing anything that looks wrong but might be deliberate.

## Docs index
| Path | Read when |
|---|---|
| `docs/architecture.md` | you need the big picture, the wire, the file map or the glossary |
| `docs/systems/chat-transcript.md` | changing how the transcript or tool rows render |
| `docs/systems/permissions.md` | permission, plan or question boxes; modes |
| `docs/systems/composer-and-keys.md` | the prompt box, Esc / Ctrl+C, any key handling |
| `docs/systems/commands.md` | the `/` menu or a slash command |
| `docs/systems/subagents.md` | sub-agents, the agents panel, background tasks |
| `docs/systems/follow.md` | live follow or Continue here |
| `docs/systems/files-and-editor.md` | file tree, preview column, editor, saving, Changes |
| `docs/systems/sessions-and-panes.md` | session list, split, persistence, ports, trust, notifications |
| `docs/systems/worktrees.md` | worktree sessions: New session in a worktree, Use worktree on the start screen, Merge / Discard, the sweep |
| `docs/systems/dev-servers.md` | the dev_server tool: ports, starting, Stop, logs, ports.ps1 |
| `docs/systems/projects.md` | your projects (any folders), the sidebar's Recents and Projects (ADR 0046), the start screen, the briefing, the agents' project tools, @session / ask_session |
| `docs/systems/orchestration.md` | /race, consult_agent, /ask and the other tools that let a session bring in another agent (ADR 0032) |
| `docs/systems/council.md` | the Council (Go > Council): Claude, Codex and Antigravity debating one question read-only, the verdict |
| `docs/systems/accounts-and-limits.md` | accounts, OAuth tokens, limit bars, auto-continue |
| `docs/systems/secrets.md` | saved secrets, request_env, what may see a value |
| `docs/systems/demo-and-screenshots.md` | demo data, screenshots, env vars, the scripts |
| `docs/custom-look.md` | colours, fonts, corners: what this fork changes and where |
| `docs/decisions/README.md` | something looks wrong but might be deliberate |
| `docs/foundation-plan.md` | refactor, rename, multi-model or branding work |
| `docs/codex-plan.md` | Codex (GPT) sessions: the engine seam and the phases |
| `docs/antigravity-plan.md` | Antigravity (agy over ACP) sessions: the protocol check and the phases |
| `docs/backlog.md` | wanted features not yet scheduled |
