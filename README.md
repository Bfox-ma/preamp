<div align="center">

<img src="build/icon.png" alt="Preamp" width="120">

# P R E A M P

**A hi-fi desktop workbench for running Claude Code, OpenAI Codex and Google Antigravity side by side.**

*Three agents in. One clean signal out.*

<img src="https://img.shields.io/badge/Windows-10%20%7C%2011-3ed6b5?style=flat-square&labelColor=16181c" alt="Windows 10 | 11">
<img src="https://img.shields.io/badge/Electron-45-3ed6b5?style=flat-square&labelColor=16181c" alt="Electron 45">
<img src="https://img.shields.io/badge/TypeScript-strict-3ed6b5?style=flat-square&labelColor=16181c" alt="TypeScript">
<img src="https://img.shields.io/badge/License-MIT-3ed6b5?style=flat-square&labelColor=16181c" alt="MIT License">

</div>

```
╭──────────────────────────────────────────────────────────────╮
│  PREAMP  ·  MODEL P-1  ·  THREE-CHANNEL AGENT WORKBENCH      │
├──────────────────────────────────────────────────────────────┤
│                                                              │
│   CH 1   CLAUDE CODE    ██████████████░░░░░░░░   -3 dB       │
│   CH 2   OPENAI CODEX   ██████████░░░░░░░░░░░░   -9 dB       │
│   CH 3   ANTIGRAVITY    █████████████████░░░░░   -1 dB       │
│                                                              │
│   [ MODE ]   [ COMPACT ]   [ REWIND ]   [ CONTINUE ON ]      │
╰──────────────────────────────────────────────────────────────╯
```

<!-- <img src="docs/screenshot.png" alt="Preamp workbench"> -->

## Why Preamp

Juggling terminal tabs across Claude, Codex and Antigravity breaks down once sessions edit files in parallel, hit rate
limits, or need to review each other's work. Preamp drives the agent CLIs you already have behind one machined Studio
control surface. Your existing sign-ins, settings, hooks, skills and MCP servers stay exactly as they are.

## Inputs: three engines, one workbench

| | Claude Code | OpenAI Codex | Google Antigravity |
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

**Continue on...** patches a session into another engine, carrying the conversation, the files edited and the
uncommitted work so far. Tool calls travel as one line each, and a very long conversation keeps its most recent 60,000
characters.

## Signal chain: Director, Manager, Team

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
  and an activity feed. What agents send each other arrives as a framed card in the chat, never mistaken for your own
  prompt.
- **Project standards.** Short rules in the repo's `.claude/project.json`, shared by all three engines and given to the
  lead for every goal review.
- **Safe by design.** Merging stays yours. Preamp pushes a branch only when you click Open PR and confirm. Saved tokens
  are encrypted on your machine with Windows DPAPI, in `%APPDATA%\preamp`.

## Front panel

| Unit | What it does |
|---|---|
| **Details deck** | Git, Scripts, Limits, Files, Outline, Notes and Coordinating units. Reorder, fold or hide them. |
| **Changes and Terminal** | Side-by-side or unified diffs with inline comments that go back to the agent, plus shell tabs in the session's folder. |
| **Split panes and left rail** | Up to four sessions on screen. Sort, pin and filter by state, with live team links. |
| **Studio look** | Chassis and hi-fi display palettes, your own included, with live VFD-style meters. |

## Transport controls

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

## Power on

**You need:**

- Windows 10 or 11
- [Node.js](https://nodejs.org) 20.19 or newer (22.12 or newer on Node 22) and [Git](https://git-scm.com)
- At least one agent CLI, installed and signed in: `claude`, `codex` or `agy`

```bash
npm install
npx install-electron
npm run build
preamp.cmd [folder]
```

`npx install-electron` downloads the Electron runtime, which Electron 45 no longer fetches during `npm install`.

Without a folder, `preamp.cmd` reopens your last sessions. In PowerShell, run it as `.\preamp.cmd`.

**Bench work:**

```bash
npm run dev     # run with live reload
npm run check   # type-check, tests, build and docs check
```

## Service manual

- [CLAUDE.md](CLAUDE.md): working rules, commands and an index of every doc
- [Architecture](docs/architecture.md): processes, data flow and the file map
- [Decisions](docs/decisions/README.md): why things are the way they are

## License

[MIT](LICENSE). Built by Isaac Hunter.

<div align="center">
<sub>PREAMP · MODEL P-1 · MADE FOR LONG SESSIONS</sub>
</div>
