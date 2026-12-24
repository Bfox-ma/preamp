<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/wordmark-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/wordmark-light.png">
  <img alt="Preamp" src="docs/assets/wordmark-dark.png" width="420">
</picture>

### Three agents in. One clean signal out.

A hi-fi Windows desktop workbench for running **Claude Code**, **OpenAI Codex** and **Google Antigravity** side by side,
with a team mode that takes a goal from plan to signed-off merge.

[![CI](https://github.com/i-hunter54/preamp/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/i-hunter54/preamp/actions/workflows/ci.yml)

<img src="https://img.shields.io/badge/WINDOWS-10%20%7C%2011-7cf2e0?style=for-the-badge&labelColor=0b0c0e" alt="Windows 10 | 11">
<img src="https://img.shields.io/badge/ELECTRON-45-7cf2e0?style=for-the-badge&labelColor=0b0c0e" alt="Electron 45">
<img src="https://img.shields.io/badge/TYPESCRIPT-STRICT-7cf2e0?style=for-the-badge&labelColor=0b0c0e" alt="TypeScript strict">
<img src="https://img.shields.io/badge/LICENSE-MIT-7cf2e0?style=for-the-badge&labelColor=0b0c0e" alt="MIT license">

[**Why**](#why-preamp) &nbsp;·&nbsp; [**Inputs**](#inputs) &nbsp;·&nbsp; [**Signal chain**](#signal-chain) &nbsp;·&nbsp;
[**Tour**](#the-tour) &nbsp;·&nbsp; [**Faceplates**](#pick-a-faceplate) &nbsp;·&nbsp; [**Controls**](#transport-controls) &nbsp;·&nbsp;
[**Power on**](#power-on)

</div>

<br>

<p align="center">
  <img src="docs/readme/hero.png" alt="The Preamp workbench: sessions in the left rail, a chat asking to approve an edit with its diff inline, and the Details deck with live context, git and limit meters" width="100%">
</p>
<p align="center"><sub>THE WORKBENCH &nbsp;·&nbsp; SESSIONS ON THE RAIL, AN EDIT WAITING ON YOU, LIVE METERS ON THE DECK &nbsp;·&nbsp; DEMO DATA</sub></p>

<br>

## Why Preamp

Juggling terminal tabs across Claude, Codex and Antigravity breaks down the moment sessions edit files in parallel, hit
rate limits, or need to review each other's work.

Preamp drives the agent CLIs you already have behind one machined control surface. **Your sign-ins, settings, hooks,
skills and MCP servers stay exactly as they are.** Nothing to migrate, nothing to re-learn: the chat takes its words,
keys and behaviour from the terminal you know.

<table>
<tr>
<td width="33%" valign="top">

**Run them side by side**<br>
Up to four sessions on screen, any mix of engines, each with its own folder, branch and permission mode.

</td>
<td width="33%" valign="top">

**Hand off mid-thought**<br>
*Continue on...* moves a session to another engine with the conversation, edited files and uncommitted work.

</td>
<td width="33%" valign="top">

**Come back to a brief**<br>
Give a goal to a lead session. It plans, delegates, reviews and gates the merge, then reports back.

</td>
</tr>
</table>

<br>

## Inputs

<img src="docs/readme/banner.svg" alt="The Preamp faceplate: PREAMP on a square-pixel display beside three live input meters, one each for Claude Code, OpenAI Codex and Antigravity" width="100%">

**Three engines, one workbench.** Every engine gets the same controls, driven through its own native interface.

| | Claude Code | OpenAI Codex | Google Antigravity |
|---|:---:|:---:|:---:|
| **Driven through** | Claude Agent SDK / `claude` | `codex app-server` | `agy acp` |
| **Live thinking** | Thinking | Reasoning summaries | Thoughts |
| **Permission modes** | Claude Code's modes, plan review | Approvals and sandbox, plan review | Four modes, plan review |
| **`/compact`** | ● | ● | ● |
| **Rewind and file checkpoints** | ● | ● | ● |
| **Fork and `/btw` side questions** | ● | ● | ● |
| **MCP servers** | ● | ● | ● |
| **Project memory** | `CLAUDE.md` | `AGENTS.md` | `GEMINI.md`, `AGENTS.md` |
| **Continue on another engine** | ● | ● | ● |
| **5-hour and weekly usage meters** | ● | ● | ● |

> [!NOTE]
> **Continue on...** carries the conversation, the files edited and the uncommitted work into a new session on another
> engine. Tool calls travel as one line each, and a very long conversation keeps its most recent 60,000 characters.

<br>

## Signal chain

**Director, Manager, Team.** Set a goal with acceptance criteria. A lead session on any engine owns it from plan to
sign-off, and you come back to a brief instead of a pile of tabs.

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
- **Project standards.** Short rules in the repo's .claude/project.json, shared by all three engines and given to the
  lead for every goal review.

> [!IMPORTANT]
> **Safe by design.** Merging stays yours. Preamp pushes a branch only when you click **Open PR** and confirm. Saved
> tokens are encrypted on your machine with Windows DPAPI, in `%APPDATA%\preamp`.

<br>

## The tour

### 01 &nbsp;Four channels at once

Split the view up to a 2&times;2 grid. Every pane keeps its own session, branch and permission mode, and each one tells
you at a glance whether it is working, done, or waiting on you.

<img src="docs/readme/grid.png" alt="Four sessions in a two by two grid: one waiting on an edit approval, two working, one done" width="100%">

### 02 &nbsp;Review every change

Side-by-side or unified diffs, hunk by hunk. Revert a hunk, accept it, or leave an inline comment that goes straight
back to the agent.

<img src="docs/readme/changes.png" alt="The Changes view: a not-yet-committed card and a unified diff split into hunks, each with Revert hunk, Accept and Comment" width="100%">

### 03 &nbsp;Plans you can actually read

A plan opens as a document with an outline. Approve it, get a second opinion from another engine, or send it back for
a critique.

<img src="docs/readme/plan.png" alt="A plan rendered as a document with an outline, and a box offering to approve, get a second opinion or critique and revise" width="100%">

### 04 &nbsp;Multi-agent workflows, live

Watch a workflow phase by phase, with every agent in it down to the tool call it is making right now. Here, a critique,
verify and fix run.

<img src="docs/readme/workflow.png" alt="A running workflow with critique, verify and fix phases, three verifier agents and the busy agent's recent steps" width="100%">

<br>

## Pick a faceplate

<p align="center">
  <img src="docs/readme/palettes.png" alt="The Details deck's VFD meters shown in four display palettes: mint dial, blue meter, aqua peak and off-white" width="100%">
</p>

The **Studio** look is graphite and white, and colour only ever means state: coral needs you, teal is working, green is
done. Pick a **chassis** (black, gunmetal, obsidian, avionics), one of **18 display palettes** modelled on classic hi-fi
decks, a **glow** (matte, studio, hi-fi), or build your own.

<br>

## Front panel

| Unit | What it does |
|---|---|
| **Details deck** | Git, Scripts, Limits, Files, Outline, Notes and Coordinating units. Reorder, fold or hide them. |
| **Changes and Terminal** | Diffs with inline comments that go back to the agent, plus shell tabs in the session's folder. |
| **Split panes and left rail** | Up to four sessions on screen. Sort, pin and filter by state, with live team links. |
| **Live meters** | Context, tokens, 5-hour and weekly limits as VFD-style meters, per session and per account. |

<br>

## Transport controls

| Keys | Action |
|---|---|
| <kbd>Ctrl</kbd> + <kbd>K</kbd> | Command palette |
| <kbd>Ctrl</kbd> + <kbd>1</kbd> &hellip; <kbd>9</kbd> | Switch session |
| <kbd>Ctrl</kbd> + <kbd>J</kbd> | Next session waiting on you (a new line while the prompt has text) |
| <kbd>Ctrl</kbd> + <kbd>\\</kbd> | Split the view |
| <kbd>Alt</kbd> + <kbd>1</kbd> / <kbd>2</kbd> / <kbd>3</kbd> | Chat / Changes / Terminal |
| <kbd>Shift</kbd> + <kbd>Tab</kbd> | Cycle permission mode |
| <kbd>Alt</kbd> + <kbd>P</kbd> | Pick a model |
| <kbd>Ctrl</kbd> + <kbd>F</kbd> | Find in chat |
| <kbd>Esc</kbd> | Interrupt the running turn |
| <kbd>Esc</kbd> <kbd>Esc</kbd> | Rewind (clears the prompt first if it has text) |

<br>

## Power on

**You need**

- Windows 10 or 11
- [Node.js](https://nodejs.org) 20.19 or newer (22.12 or newer on Node 22) and [Git](https://git-scm.com)
- At least one agent CLI, installed and signed in: `claude`, `codex` or `agy`

**Install and run**

```powershell
git clone https://github.com/i-hunter54/preamp.git
cd preamp
npm install
npx install-electron     # Electron 45 no longer downloads its runtime during npm install
npm run build
.\preamp.cmd [folder]
```

Without a folder, `preamp.cmd` reopens your last sessions. It rebuilds on its own whenever the source is newer than the
last build.

**Bench work**

```powershell
npm run dev      # run with live reload
npm run check    # type-check, tests, build and docs check
```

<br>

## Service manual

| | |
|---|---|
| [CLAUDE.md](CLAUDE.md) | Working rules, commands and an index of every doc |
| [Architecture](docs/architecture.md) | Processes, data flow and the file map |
| [Decisions](docs/decisions/README.md) | Why things are the way they are |
| [Demo and screenshots](docs/systems/demo-and-screenshots.md) | Run the UI on fake data; `scripts/readme-shots.sh` rebuilds every image on this page |

<br>

## License

[MIT](LICENSE). Built by Isaac Hunter. Claude Code, OpenAI Codex and Google Antigravity are the work and trademarks of
their owners; Preamp drives their command-line tools and is not affiliated with Anthropic, OpenAI or Google.

<br>

<div align="center">
<sub>PREAMP &nbsp;·&nbsp; MODEL P-1 &nbsp;·&nbsp; BUILT FOR LONG SESSIONS</sub>
</div>
