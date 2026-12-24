# Performance audit, December 2026

Board task ylj7ge. Measured on the built app in demo mode (throwaway profile, window off-screen) with the scripts
in `scripts/perf/` on an Intel Core Ultra 9 288V (8 cores), Electron 45. Medians unless noted. Demo runs spend no
tokens; the big-transcript runs use a scratch copy of one real 148 MB transcript.

## Tooling added or fixed

- `scripts/perf/launch.ts`: `--inspect-brk` also held every worker thread at its first line, so the exec worker
  (git, netstat), the terminal's pty worker and the map / stats workers never ran in any harness run. Workers now
  run as they start (`NodeWorker.enable` + `Runtime.runIfWaitingForDebugger`). Earlier harness numbers had none of
  that work in them, and two artefacts came from it: main-loop stalls of 88-151 ms at idle and on split, and an
  apparent leak of the whole chat DOM on every Changes tab visit (a `changeStats` promise that never settled kept
  it). Neither exists with workers running. Options added: `preRun`, `profileMain`.
- `scripts/perf.ts`: `--app <dir>` runs a side build (so `out/` is never rebuilt under another session); the split
  check reads the pane grid's class (kept-mounted hidden panes are sections too, so it always "failed").
- New: `scripts/perf/startup.ts` (startup phases, memory; `--profile` for main's CPU from its first line),
  `scripts/perf/probe-audit.ts` (Ctrl+1-9 and Alt+1-3 switches, heap / DOM / listener counts over many switches,
  `--leak <tab>`), `scripts/perf/probe-stream.ts` (feeds fake SDK text deltas into demo sessions: demo mode never
  streams), `scripts/perf/bundle.ts` (what each startup chunk is made of, from source maps).

## Findings

| Area | Measured | Verdict |
|---|---|---|
| Startup | app ready 0.17 s, window 0.21-0.28 s; renderer navigation to rail interactive 0.45-0.6 s | Fine. Demo mode adds ~2 s before loading the page (`seedDemo` writes demo repos with `execFileSync` git); that is demo-only. A real start restores transcripts asynchronously, but parsing them is main-thread CPU (see big transcript). |
| Clicks and keys | rail switch 44 ms, Ctrl+N switch 36 ms, Alt+1/2/3 tabs 13-25 ms, menus 12-16 ms, dialogs 9-21 ms, keystroke 12-15 ms, Details Ctrl+I 16 ms, split 43 ms | Fine: every interaction is within two to three frames. |
| Scrolling | demo and 148 MB transcript: median frame 16.7 ms, 0 frames over 25 ms | Fine. |
| Streaming (simulated) | 1 session streaming: renderer 20% CPU, main 5%, keystroke 11.8 ms; 5 sessions: renderer 24%, keystroke 13.5 ms, no long frames; lanes pushes 2.2/s (~30 KB/s) | Fine. |
| Idle | main 1%, renderer 2-4%, no pushes | Fine. |
| Memory | renderer heap 9 MB at start, flat at ~22 MB once all 10 demo sessions were shown; DOM 6.7k nodes, listeners flat; terminal tab visits flat; main working set 250-300 MB | No leaks found. |
| Bundle | renderer entry chunk 4.8 MB and unminified (electron-vite's default); xterm 375 KB and CodeMirror ~700 KB in it; Shiki grammars already lazy (300 chunks) | Minifying halves it (2.5 MB) but did not move startup (parse is lazy): not changed. |
| Child processes on main | the chat's commit strip ran 2 git processes per hash on the main thread, uncached: 4.2 s of main CPU in `spawn` while one big transcript loaded, worst event-loop stall 464-608 ms. Also on main: the status line command (every 2 s per working on-screen session), gh / git for GitHub accounts, `claude auth status`, commit Diff, PR / issue lookups | **Fixed** (1). |
| Syntax colouring | Shiki tokenizing on the renderer's main thread: ~530 ms of a big transcript's mount | **Fixed** (2). |
| Big transcript parse | `getSessionMessages` + `transcriptExtras` on main: ~1.6 s of main CPU for 148 MB, in async chunks (worst stall now under 100 ms) | Left: main stays responsive; a worker would only shorten the load. |
| Status line cost | the user's PowerShell status line takes 0.5-1.0 s per run (PowerShell start-up), rerun up to every 2 s per working on-screen session, like the CLI | Left (behaviour); now off the main thread. |

## Fixes

1. **Child processes off the main thread, commit lookups cached** (`src/main/exec.ts`, commit 1c9522f). `execOff`
   moves to its own module; the worker takes stdin input and shell command lines, so the status line runs there
   too. Commit info is one git process per hash, cached per repo and hash (unknown hashes re-asked after a minute).
   Big-transcript load, main process: CPU 5,986 -> 1,679 ms; `spawn` gone from main's profile; worst event-loop
   stall 464 -> 121 ms (traced runs), 608 -> 78 ms (A/B, 3 runs each).
2. **Shiki in a Web Worker** (`src/renderer/src/highlight-worker.ts`). Same tokens, same cache; only where the work
   runs changes (commit aa5f528). Big-transcript load, renderer main thread: busy 2,304 -> 616 ms, CPU 1,451 -> 623
   ms; entry chunk 4.76 -> 4.54 MB.

Time from picking the 148 MB transcript to seeing it did not measurably change: 1.1-2.2 s across 4 A/B pairs for
the original, fix 1 alone and both fixes. Runs on this laptop vary by up to 1 s, so it is not resolvable, and it is
bounded by main parsing the file. Two runs with both fixes had one 526-547 ms renderer long task outside any
animation frame. It did not reproduce in 4 more runs, and token transfer cannot explain it (a structuredClone of
300k tokens is 145 ms), so it is noted as unexplained.

## Tried and reverted (2026-12-14)

- **Transcript parse in a worker thread** (`Session.load` reading through an injectable reader, run in a worker).
  Main CPU during a 148 MB load fell 1,679 -> 1,025 ms, but showing the transcript got slower and spikier. Previous
  build: 1.42-1.76 s, worst main stall 74-91 ms (4 runs). Worker: 1.32-2.29 s, worst stall 74-208 ms (3 runs). The
  parsed result (every tool result included) comes back as one message that main must take in all at once, while
  the in-thread parse yields every few ms. Do not retry without shrinking what crosses the thread boundary.
- **Lazy-loading xterm and CodeMirror** (React.lazy, preloaded when idle). Entry chunk 4.55 -> 2.91 MB, but page load
  to rail interactive did not improve: 0.79-0.93 s before, 0.91-1.19 s after (4 alternating runs each). Startup is
  not bound by parsing the bundle.

## Left

- Tokenize-cache thrash: 300 entries / 5 M chars. A transcript with more code blocks than that tokenizes again on
  every remount. It is off-thread now, so this costs only worker CPU.
