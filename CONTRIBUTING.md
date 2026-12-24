# Contributing to Preamp

Thanks for helping. Bug reports, ideas and pull requests are all welcome.

## Setup

You need Windows 10 or 11, [Node.js](https://nodejs.org) 20.19 or newer (22.12 or newer on Node 22) and
[Git](https://git-scm.com). To try sessions, have at least one agent CLI installed and signed in: `claude`, `codex` or
`agy`.

```powershell
git clone https://github.com/i-hunter54/preamp.git
cd preamp
npm ci
npx install-electron     # Electron 45 no longer downloads its runtime during install
npm run build
.\preamp.cmd [folder]
```

`npm run dev` runs the app with live reload.

## Before you open a pull request

```powershell
npm run check
```

That is the definition of done: type-check, unit tests, build and the docs check, the same as CI runs on every pull
request. For a visible change, also take screenshots with demo data (fake sessions, a throwaway profile, never your
own; Git Bash, after a build) and look at them:

```bash
bash scripts/shots.sh <outDir> [view...]
```

## How the project is written down

- [CLAUDE.md](CLAUDE.md) holds the working rules and an index of every doc. It is written for AI agents and people
  alike.
- [docs/architecture.md](docs/architecture.md) has the processes, data flow and a file map. A new file under `src/`
  needs a row there, or the docs check fails.
- [docs/decisions/](docs/decisions/README.md) explains choices that can look like bugs. Read the relevant record before
  changing such code, and add one when you make a choice like that.

A few rules that reviews will hold you to:

- The chat follows terminal Claude Code: its words, keys and behaviour.
- No emojis anywhere, and no new settings or toggles unless the change is about them.
- Docs name code by file and symbol, never by line number.

## Reporting bugs and security problems

Use the issue templates for bugs and feature ideas. Security problems go through private vulnerability reporting
instead; see [SECURITY.md](SECURITY.md).

## License

By contributing you agree that your work is released under the [MIT License](LICENSE).
