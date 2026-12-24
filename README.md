# Preamp

*A hi-fi Windows desktop workbench for running Claude Code, OpenAI Codex, and Google Antigravity side by side.*

Windows 10/11 · Electron · TypeScript · MIT

<!-- <img src="docs/screenshot.png" alt="Preamp workbench"> -->

## Why Preamp

Juggling terminal tabs across Claude, Codex and Antigravity breaks down once sessions edit files in parallel, hit rate
limits, or need to review each other's work. Preamp drives the agent CLIs you already have behind one machined Studio
control surface. Your existing sign-ins, settings, hooks, skills and MCP servers stay as they are.

## Three engines, one workbench

| Capability | Claude Code | OpenAI Codex | Google Antigravity |
|---|---|---|---|
| **Driven through** | Claude Agent SDK / `claude` | `codex app-server` | `agy acp` |
| **Live thinking** | Thinking | Reasoning summaries | Thoughts |
| **Permission modes** | Claude Code's modes, plan review | Codex's approvals and sandbox, plan review | Antigravity's four modes, plan review |
| **`/compact`** | Yes | Yes | Yes |
| **Rewind and file checkpoints** | Yes | Yes | Yes |
| **Fork and `/btw` side questions** | Yes | Yes | Yes |
| **MCP servers** | Yes | Yes | Yes |
| **Project memory** | `CLAUDE.md` | `AGENTS.md` | `GEMINI.md`, `AGENTS.md` |
| **Continue on another engine** | Yes | Yes | Yes |
| **5-hour and weekly usage meters** | Yes | Yes | Yes |

*Continue on...* opens a new session on another engine with the conversation, the files edited and the uncommitted work
so far. Tool calls travel as one line each, and a very long conversation keeps its most recent 60,000 characters.

## Director, Manager, Team

Set a goal with acceptance criteria. A lead session on any engine owns it from plan to sign-off, and you come back to a
brief instead of a pile of tabs.

```mermaid
flowchart LR
    you["You (Director)"] --> lead["Lead Session (Manager)"]
    lead --> workers["Workers (Isolated Worktrees)"]
    workers --> verify["Verify-Before-Wake (Project Check)"]
    verify --> review["Manager Code Review"]
    review -->|"Revise"| workers
    review --> gate["Mechanical Sign-Off Gate (Fresh Check, Clean Tree, Merge Dry-Run, Inspection)"]
    gate --> brief["Director's Brief (Merge / Tweaks)"]
    brief --> you
```

- **Orchestration view and inter-agent cards.** Live team topology, a shared team note, one prompt to several sessions,
  and an activity feed. What agents send each other is a framed card in the chat, never mistaken for your own prompt.
- **Project standards.** Short rules in the repo's .claude/project.json, shared by all three engines and given to the
  lead for every goal review.
- **Safe by design.** Merging stays yours. Preamp pushes a branch only when you click Open PR and confirm. Saved tokens
  are encrypted on your machine with Windows DPAPI, in `%APPDATA%\preamp`.

## Workbench controls

- **Details control deck.** Git, Scripts, Limits, Files, Outline, Notes and Coordinating units; reorder, fold or hide them.
- **Changes and Terminal.** Side-by-side or unified diffs with inline comments that go back to the agent, and shell tabs
  in the session's folder.
- **Split panes and left rail.** Up to four sessions on screen; sort, pin and filter by state; live team links.
- **Studio look.** Chassis and hi-fi display palettes, your own included, with live VFD-style meters.

## Key shortcuts

| Keys | Action |
|---|---|
| `Ctrl+K` | Command palette |
| `Ctrl+1` to `Ctrl+9` | Switch session |
| `Ctrl+J` | Next session waiting on you (a new line while the prompt has text) |
| `Ctrl+\` | Split the view |
| `Alt+1` / `Alt+2` / `Alt+3` | Chat / Changes / Terminal |
| `Shift+Tab` | Cycle permission mode |
| `Alt+P` | Pick a model |
| `Ctrl+F` | Find in chat |
| `Esc` | Interrupt the running turn |
| `Esc Esc` | Rewind (clears the prompt first if it has text) |

## Quick start

You need:

- Windows 10 or 11
- [Node.js](https://nodejs.org) 20.19 or newer (22.12 or newer on Node 22) and [Git](https://git-scm.com)
- At least one agent CLI, installed and signed in: `claude`, `codex` or `agy`

```bash
npm install
npm run build
preamp.cmd [folder]
```

Without a folder, `preamp.cmd` reopens your last sessions. In PowerShell, run it as `.\preamp.cmd`.

For development:

```bash
npm run dev     # run with live reload
npm run check   # type-check, tests, build and docs check
```

## Documentation

- [CLAUDE.md](CLAUDE.md): working rules, commands and an index of every doc
- [Architecture](docs/architecture.md): processes, data flow and the file map
- [Decisions](docs/decisions/README.md): why things are the way they are

## License

[MIT](LICENSE)
