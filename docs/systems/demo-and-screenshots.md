# Demo mode and screenshots

How to see the UI without touching the user's sessions or calling Claude.

## Env vars (read in `src/main/index.ts`; QUILL_VIEW also in `src/main/demo.ts`)

| Var | Effect |
|---|---|
| `QUILL_DEMO=1` | fake sessions from `seedDemo()`, no Claude calls; `demoAgentTicker()` animates agents |
| `QUILL_SNAPSHOT=<png>` | render off-screen, save one frame to the PNG, exit (`snapshot()`) |
| `QUILL_VIEW=<view>` | open a screen: split, stacked (two panes top / bottom), grid (four panes, focus on a working one), quiet (four windows, a prompt only in the one with the focus), quiet-marks (the same with a draft in one and two queued prompts in another), focus-tl / focus-tr / focus-bl / focus-br (focus mode with that window of the four large: cards that need you, work through a plan, are finished), focus-2 / focus-3 (with two and three windows), focus-rest (cards of a stopped, a new and a finished session), meters (four windows with tabs on more than one AI, one at 86%), meters-split (two windows, one with all three AIs), meters-focus (the same in focus mode), meters-pop (a meter's popover open), meters-narrow (`meters` for a small window: `shots.sh` shoots it at 930x640), wrapup (`meters` with a wrap-up queued in one window and at its handoff note in another), wrapup-pop (its popover open), wrapup-focus (in focus mode), tabs (two windows with three and two session tabs, titles with a hook's swatches), tabs-grid (four windows, up to three tabs each), tabs-menu (tabs with the + menu open), details-busy (a session with a seven-step plan, two running agents and a finished one, a running and a crashed server and a six-file diff), details-open (the same with everything in the Now block unfolded, the crashed server's log open and the check failed), details-thin (the same with Details as the slim strip), details-done (its plan finished, nothing running), details-quiet (a session with none of that), thin-hover (the slim strip of the Reach session with its needs-you card open), tabs-grid-thin (the grid with Details as the slim strip, so a header runs under Windows' own buttons), agent, blank, blank-split (the start screen in the left pane of a split, beside a working session), inspector, worktree (the Reach session as a worktree: Details' Worktree row), worktree-offer (a second, blank session in Reach's checkout: the start screen's worktree offer), orchestration (Reach coordinating two workers, one in a worktree: Details' Coordinating rows, ADR 0032), accounts, words / appearance / settings-chat (Settings opened on that page), changes (side by side), changes-revert (the same with one hunk shown as reverted, seeded: demo runs never write), changes-unified, files, files-narrow, follow, walkthrough (step 2 of 3), draft (an email draft card at the end of the Reach session), follow-edits (an edit landing in the preview), workflow (focuses the 'KB layout pass' session, whose 'critique-layout' run is mid-flight: dock tree, Details tree, rail progress), workflow-run (the same with the run view open and the busy verifier expanded), narrow and narrow-files (strip mode laid out at 1280x800 and scaled, sized for the default 1600x1000 snapshot window), narrow-hover (the same with the sidebar slid out over the windows and the card of the session that needs you open), rail-peek / rail-peek-needs (the open sidebar with the card of the first session that works / needs you), projects-open (the open sidebar scrolled to Projects, the fullest one open), usage-card (the same with the limits' card open), strip (the sidebar collapsed), strip-peek (the open sidebar over the windows, from the strip), strip-usage / strip-projects (the strip with the limits' card / the Projects card open), session-menu / session-colors / session-custom (the right-click menu, colour flyout and custom picker, opened on the focused Harbor session), session-menu-colors (the menu opened, then Change tab color clicked: the menu-to-flyout path), groups (the 'Transcript groups' session: an interrupted group with its cut command, a finished group whose early failed grep is not shown, git and active groups and a popped-out Bash with its diff), groups-open (the same with every group and the first full row clicked open), plan (a waiting box redrawn as the plan dialog, plan file in its footer), ask-preview (a waiting box redrawn as a question with option previews and notes), ask-shell / ask-push / ask-fetch / ask-mcp (a Bash ask, a `git push` ask, a WebFetch ask, an MCP tool ask), ask-batch (four queued asks from three agents: the batch box), plan-doc (a 10-step plan: the plan document view), resuming (the Harbor session mid-load: the pane's 'Resuming …' line, 2 s in), at (the `@` file picker with 'her' typed), rewind (the Reach prompt free with the Esc Esc rewind picker open), trust (the Reach session's first-run trust question), context (`/context` printed alone in the Reach session), acct-menu (the prompt strip's account menu open, with the demo's second account), slash / drop / paste (the Reach prompt free: the `/` sheet with '/co' typed, the drop target, a prompt holding `[Image #1]`, `@path` and `[Pasted text #1 +84 lines]`; `DEMO_VIEW` in Composer.tsx), menu / menu-session / menu-edit / menu-go (the View, Session, Edit or Go menu open), menu-palette (the Settings menu open; upstream also opens its Display submenu, which this fork hides), menu-alt (the bar in Alt mode, access keys underlined), slash-grid (four windows, '/' typed in the first), skills / skills-grid (the sheet opened by the Skills key, in one window and in four), slash-pinned / slash-hint (the sheet with pins and '/' typed; '/code-review ' with its grey argument hint), composer / composer-folded (a five-line draft grown into the composer while Reach works; the same folded to one line), dense / dense-groups (main / groups in the dense transcript, stored preference untouched), nowbar / nowbar-idle (the groups session with a long reply so its prompt scrolls away: the now header working / finished), codex / codex-ask (a seeded Codex session, ADR 0028: Codex mode words, no account chip or Claude-only Details rows; codex-ask with its question box up), welcome / tour / features (the first-launch sheet, the tour at its first stop, Help > All features; `Onboarding` in Welcome.tsx, which demo runs otherwise never show: main adds `?demo`), and the slash-dialog views listed in [commands](commands.md) (`DIALOG_VIEWS`, also shown over a waiting box) |
| `QUILL_PALETTE=<id>`, `QUILL_CHASSIS=<id>`, `QUILL_GLOW=<id>` | demo runs only: Studio's Display (`hk730`, `marantz`, ...), Chassis (`gunmetal`, `obsidian`, `avionics`) and Glow (`matte`, `hifi`) for the run (ids in `src/core/themes.ts`), leaving the stored choices alone. No effect on this fork (ADR 0038) |
| `QUILL_PROMPT=<text>` | with snapshot and no demo: send a real prompt first (requests are auto-denied) |
| `QUILL_CWD=<dir>` | folder for the first session when no argument is given |
| `QUILL_SNAP_WAIT=<ms>` | snapshot runs: wait this long before the capture (default 2500) for views that load slowly |
| `QUILL_SNAP_SIZE=<W>x<H>` | demo and snapshot runs only: the window's size, e.g. `1100x700`, also past the display's own size (`snapSize()`; never under 900x600). Left out: 1600x1000, which Windows cuts down to the display |
| `QUILL_LOG_ALL=1` | log every renderer console message, not only warnings and errors |
| `QUILL_BUNDLED_CLI=1` | use the SDK's bundled Claude Code instead of the installed `claude.exe` |

Demo and snapshot runs use a throwaway profile (`DEMO_PROFILE`, under temp), never save
`lanes.json` or pid files, and never follow real conversations, so they are safe next to the
user's running app. The closed conversations in the sidebar, the start screen, `/resume` and Details come
from `demoConversations()` (`PAST` in `demo.ts`); `listSessions` and `pastConversations` read no transcript in these runs. Details shows the temp path: before sharing a
shot, set `TEMP` / `TMP` to a neutral folder, and `CLAUDE_CONFIG_DIR` to an empty one.

### An isolated run

What keeps a run away from this PC's conversations and app data:

| Run | Its app data | Conversations |
|---|---|---|
| `QUILL_DEMO=1` | `DEMO_PROFILE`, removed on quit | `demoConversations()`; nothing is read |
| `QUILL_SNAPSHOT=<png>` without demo | the same | none listed |
| neither: `--user-data-dir=<folder>` | that folder, never an older install's (`OWN_PROFILE`) | what `CLAUDE_CONFIG_DIR` has. **Without it, the real ones** |

A named profile without `CLAUDE_CONFIG_DIR` reads this PC's real Claude conversations: that is what the app normally does, so an isolated run must set it.

A throwaway run that is not a demo needs both `--user-data-dir=<folder>` and `CLAUDE_CONFIG_DIR=<an empty folder that exists>`. Codex's conversations are listed there only when `CODEX_HOME` is set as well, Antigravity's never.
It still reads Codex's limits and gh's logins of this PC unless `CODEX_HOME` and `GH_CONFIG_DIR` point elsewhere, and may refresh the Start-menu shortcut (`ensureShortcut()`; `scripts/perf/launch.ts` stops that: `args` and `env` make this run).
`closed-names.json` is in the app data of the run, like `lanes.json`.

Safety rules (keep them when adding a path that could start Claude or touch the system):
- No Claude process, ever: every session gets `noClaude` (`noClaude()` in `src/main/index.ts`), so
  `Session.startSoon()` refuses and the transcript says 'Demo run: Claude is not started'. That covers a
  prompt, leftover queued text sent after a load, a session opened by /resume (`openSessionIn`), the `/`
  menu, `/mcp`, `/context`, rewind and `/btw`; `refineName()` skips its Haiku call too. The only
  exception is `QUILL_PROMPT` on a snapshot run without demo, which asks for one real prompt.
- No Start-menu shortcut: `ensureShortcut()` runs only in a real run.
- No real account names: `loadAccounts()` skips `claude auth status` in demo and snapshot runs and names the
  default login 'alex', so a screenshot never shows the user's email.
- No dev server: the ones in the `details-*` views have no process (`seedServer()`), and Restart is refused.
- Still spawned in demo: `claude auto-mode defaults` outside snapshots; it starts no conversation and writes no
  transcript.

## Screenshots

`bash scripts/shots.sh <outDir> [view...]` (Git Bash, after `npx electron-vite build`) runs
Electron once per view with `QUILL_SNAPSHOT` + `QUILL_DEMO` + `QUILL_VIEW` and a 40 s timeout.
Each view writes `<outDir>/<view>.png`; renderer errors land in `<view>.png.log` and are
printed. `main` means no view. Look at every PNG: a script exit code is not a visual check.

To show something new, extend `seedDemo()` (each `mk()` call is one demo session) and, if it
needs a screen, add a view name read by `App` (`initial` from the `view` query) or by
`seedDemo()`.

## Scripts

| Script | Use |
|---|---|
| `scripts/shots.sh` | screenshots, above |
| `scripts/readme-shots.sh` | every image in `docs/readme/` for the README: demo screenshots, then `make-readme-art.py` (Git Bash, after a build; `PYTHON` with Pillow) |
| `scripts/make-readme-art.py` | draws `docs/readme/banner.svg` (the animated faceplate) and, from a shots folder, `palettes.png` |
| `scripts/audit-text.ts` | text contrast and size (ADR 0045), over CDP; exits 1 on a violation: [The text audit](#the-text-audit) |
| `scripts/audit-motion.ts` | what moves, for how long and on which curve, with real input over CDP; exits 1 on a violation; `--frames <dir>` writes strips: [The motion audit](#the-motion-audit) |
| `scripts/check-files.ts` | editor save path, no Claude ([files-and-editor](files-and-editor.md)) |
| `scripts/smoke-core.ts` | resume the latest conversation in a folder, stream a reply, steer mid-turn (real SDK) |
| `scripts/check-rewind.ts` | file checkpoints, rewind files, rewind chat, steering (real SDK; pass an empty temp folder) |
| `scripts/check-spawn.ts` | hooks + `QUILL_LANE`, one process across turns, interrupt, context window (real SDK) |
| `scripts/check-server-tool.ts` | a Haiku session in default mode calls `dev_server` start (asks) and list (does not): command and folder reach the app, rows read `Server(...)` (real SDK) |
| `scripts/check-load.ts` | resume load path: same final entries as a saved baseline, time to first entries, longest stall (no Claude; scratch copies of transcripts) ([chat-transcript](chat-transcript.md#loading-a-saved-conversation)) |
| `scripts/check-docs.ts` | docs checker (`npm run check-docs`) |
| `scripts/stop-typecheck.mjs` | a type-check for an optional Claude Code Stop hook (wire it in your own `.claude/settings.json`) |
| `scripts/launch.mjs` | what `preamp.cmd` runs: rebuild if `src/` is newer than `out/`, start Electron detached |
| `scripts/make-icon.py` | draws `build/icon.png` and `build/icon.ico` (Pillow): the app icon, a `>_` on a 9 x 7 square-pixel matrix lit like a hi-fi display |
| `scripts/make-brand.py` | draws `docs/assets/`: the wordmark for dark and light pages (the README's header) and `social-preview.png`, the 1280 x 640 repository preview; the word stands exactly as tall as the matrix |
| `scripts/perf.ts` | interaction-latency benchmark over CDP (demo mode, off-screen); `--app <dir>` runs a side build; results and the 2026-12 audit: `docs/perf-audit-2026-12.md` |
| `scripts/perf/startup.ts` | startup phases (ready, window, page load, rail interactive) and memory; `--profile` for main's CPU from its first line |
| `scripts/perf/probe-audit.ts` | Ctrl+1-9 and Alt+1-3 switch latency, heap / DOM / listener counts across many switches (`--leak <tab>`) |
| `scripts/perf/probe-stream.ts` | fake SDK text deltas into demo sessions (no Claude, no tokens): CPU, pushes, keystrokes while streaming |
| `scripts/perf/probe-windows.ts` | windows without the keyboard and focus mode with real clicks and keys (ADR 0047): where the first character lands, drafts, carets, reading places, what a press may answer, drops, reduced motion; `--only 3` runs one part, `--app <dir>` tries another build. The window is off-screen, so its frame times say nothing about a screen's |
| `scripts/perf/probe-meters.ts` | context meters (ADR 0048) with real clicks and keys: the popover, where the keyboard goes, which session Compact reaches, what a narrow header keeps, which presses on Compact count, the wrap-up of a working session: its row, Cancel, Stop, its card (ADR 0049), where Continue on another agent opens; `--shots <dir>` writes stills, `--only 2` runs one part |
| `scripts/perf/probe-skills.ts` | the `/` sheet and the Skills key (ADR 0050) with real clicks and keys: groups, picks that do not send, where the keyboard goes, the sheet inside the app window at three sizes in four windows and in focus mode, the start screen, a Codex session. One probe at a time: two started together can take each other's port |
| `scripts/perf/driver.ts` | the clicks and keys of probe-windows, probe-meters and probe-skills |
| `scripts/perf/probe-welcome.ts` | screenshots of the first-launch screens over CDP (the welcome sheet, each tour stop, All features, the Help menu); works when `QUILL_SNAPSHOT` runs time out on a busy machine |
| `scripts/perf/bundle.ts` | what the renderer's startup chunk is made of, from source maps |

Real-SDK scripts spend tokens; run them on Haiku or low effort in an empty temp folder.

## The text audit

`npx tsx scripts/audit-text.ts [--report-only] [--app <dir>] [--size <W>x<H>] [--lines] [view...]`, after a build. Without views: main, split, grid,
tabs-grid, inspector, details-busy, details-quiet, blank, changes, plan, projects-open, usage-card, strip, strip-peek, strip-projects, quiet, quiet-marks, focus-tl, focus-tr, focus-rest, meters, meters-pop, meters-focus, wrapup, wrapup-pop, wrapup-focus. `--report-only` exits 0 whatever it finds; `--app` runs a side build; `--lines` counts the transcript
lines each window shows. It opens no real folder (`openRepo: false` in `scripts/perf/launch.ts` leaves out the repo and drops an inherited `QUILL_CWD`).

- **Fails on**: light text over Lc 90, anything under 12px, and text under its floor: 75 from 14px up, 60 below, 45 when disabled, `aria-hidden` or a placeholder.
- **Listed, never a failure**: the state tokens, the highlighter's colours and the user's own (account, tab, project) under Lc 55. The lists are by name in the script; a new state token joins them.
- **Listed as unmeasured**: text on a gradient or an image, inside a mask's fade, under another layer, or over one that is not its ancestor.
- **Counted**: text at least partly inside the window and every scroller around it, `::before` and `::after` text, list markers, field values, placeholders that show.
- **Not seen**: canvas text (the terminals), states no view shows (hover, focus), a fill drawn by a pseudo-element behind text, `counter()` in generated content,
  `::first-letter` and `::selection` colours. Generated text and markers have no box of their own: their place is the element's box, or the gutter beside the item. An endless pulse is judged at rest.

## The motion audit

`npx tsx scripts/audit-motion.ts [--report-only] [--app <dir>] [--only <view,view>]`, after a build ([the rules](../custom-look.md#motion)). For each view it loads the
page once with a recorder in it (first paint), then does the steps of `VIEWS` with real keys and clicks, then all of them again with reduced motion emulated.

- **Fails on**: a time over 280ms or an easing that is no token of `custom.css`, first paint included; a move at first paint or on a step marked `still` (typing, waiting); a step whose `moves` (class and property) did not all move or whose `end` is not true of the page; a step that could not be done; and anything at all, computed transitions included, under reduced motion.
- **Not a move**: paint alone, by exact property name (`PAINT`). It may fade at first paint and while typing, but its time and curve are checked. With any other property in the same animation it is a move.
- **Exempt**: endless animations listed in `LOOPS`, and the two overflow fades that go by the scrolling (`wt-more`, `sb-more`).
- **Not seen**: smoothness (the window is off-screen), scrolling from code (but a hunk picked in Changes), a state no step opens. A new thing that moves needs a step.
- `--frames <dir> [--only <strip,strip>]` writes five PNGs of each strip in `STRIPS`, held at 0, 20, 45, 70 and 100%, and `frames.json`.

## Key symbols
- `src/main/demo.ts`: `seedDemo()`, `demoAgentTicker()`, `demoConversations()`, `reopenDemo()`
- `src/main/index.ts`: `snapshot()`, `DEMO`, `SNAPSHOT`, `DEMO_PROFILE`
- `src/renderer/src/App.tsx`: `App`
- `src/renderer/src/common.ts`: `INITIAL_VIEW`

## Traps
- Never launch the app over the user's running copy without the throwaway profile, and never kill
  Electron processes you did not start.
- The perf launcher (`scripts/perf/launch.ts`) starts Electron with `--inspect-brk`, which also holds every worker
  thread; it releases them as they start. Without that, execOff git runs never settle (and look like leaks).
- Offscreen windows return blank from `capturePage`; `snapshot()` keeps the last painted frame
  instead. Keep that path if you touch it.
