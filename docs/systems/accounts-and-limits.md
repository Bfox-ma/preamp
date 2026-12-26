# Accounts, limits and Settings

Extra Claude subscriptions per session, and the 5-hour / weekly limit readout.

## Accounts

- Accounts are one-year subscription tokens from `claude setup-token` (2026-12-17: the normal way to sign in); the
  Claude Code login (no token stored, the process uses its own credentials, shared with the terminal) is the
  fallback and is listed last. A new token becomes the default for new sessions while the default is still that
  login (`addAccount()`), and the login's own account may be added as a token too.
- Adding one: Settings > Accounts, Sign in with Claude (`TokenSignIn` in `Accounts.tsx`) runs `claude setup-token`
  on a pseudo console (IPC `setupTokenStart` / `setupTokenInput` / `setupTokenStop`, its output as `setupTokenData`
  in a small xterm), 320 columns wide so the token never wraps; the token is spotted in the output once something
  follows it and saved (`setupTokenDone`). Or paste a token (the fallback, folded). `openSetupTokenTerminal()` still
  opens an outside terminal. `addAccount()` validates a token with `claude auth status --json` (via `status()`) and
  stores it encrypted with Electron `safeStorage` (Windows DPAPI) in `accounts.json`.
- A session's account is applied by environment: `accountEnv()` decrypts the token into
  `CLAUDE_CODE_OAUTH_TOKEN` for that session's Claude process (`setLaneAccount()`, effective from
  the next turn). `'!'` shell commands get the env without credentials (`shellEnv()` strips
  `SECRET_ENV`), so a token can never be printed into a transcript.
- Switching the Claude Code login (`/login` in any terminal): `watchDefaultLogin()` watches
  `~/.claude/.credentials.json`, re-reads who it is (token refreshes rewrite the file too, so only a
  different email or org counts), relabels the default account and gives every default-login
  session a fresh Claude process from its next message.
- UI: `Settings` (the Accounts dialog), `AccountName` (click to rename; the Claude Code login too, as a display name kept per
  email in `accounts.json` `loginNames`, so a `/login` to someone else shows their own name), default account for new
  sessions; the account chip hides when there is only one account.
- Account colours (ADR 0002 amendment 2026-11-27): `ACCOUNT_COLORS` in `src/core/app.ts` (24, plus a custom colour
  input); `setAccountColor()` stores any `#rrggbb` in `accounts.json` (`colors`), `listAccounts()` gives every other
  account the next free one of the first `ACCOUNT_COLORS_AUTO`. The cell's menu (`ChipSelect` with a `gutter` and a
  colour per option) shows each account's lamp in its colour; Studio draws it as an ACCOUNT rack unit. With two or more
  accounts the prompt strip leads with the account cell (design F11, `pc-acct-lit` in `Composer`): its LED and name lit
  in the colour; its 5-hour meter and % (and the 5H cell's time to the reset) always show there. The
  session hover cards show 5-hour readings only from `NEAR_LIMIT` (80%, `nearLimit()` in common.ts).
  Settings > Accounts (design S3, a patch sheet: `AccountsReadout` says who new sessions use, the busiest 5-hour
  window and the sessions; then one row per account with its kind, `AcctMeter` bars for 5 hours and week, sessions,
  Default / Remove keys; the switch order and Add an account are racks below) opens the swatches under a row when
  its colour square is clicked. A session's hover card in the rail shows the same account line (design R9,
  `peekAcct()` in `SessionRail.tsx`). Demo and screenshot runs add a second account, `ops`, in `lanesWire()`.

## The Codex login (2026-12-11)

- When Codex is installed and signed in (`codex login`), it is an account too: `listAccounts()` returns it as `codex`
  (id `CODEX_ID`, `kind: 'codex'`, label Codex, its email and ChatGPT plan), sent as `codexAccount` beside `accounts`
  in `lanesWire()`. It shares the colour hand-out and Settings > Accounts' swatches, but takes no sessions yet
  (`docs/codex-plan.md` phase 4): it is not in `accounts`, so the session account pickers, the default account, the
  switch order and `pingUsage()` never see it. Settings > Accounts shows its row (no rename, default or Remove).
- `src/main/codexAccount.ts` keeps one long-lived `codex app-server` (`AppServer` in `src/core/codex.ts`, started on
  first use and again after it exits): `refreshCodex()` reads account/read and account/rateLimits/read on every
  `pollUsage()` and the usage card's Sync; `watchCodex()` passes on account/rateLimits/updated and account/updated
  as they come. `codexLimits()` turns a snapshot into the app's windows (`five_hour` from the 300-minute window,
  `seven_day` from the 10080-minute one), stored in `limitsSeen` under its id like any account.
- `limitAccounts()` (`Accounts.tsx`) is every account with limits to show: the sidebar's lines and card,
  Settings > Accounts and the Usage screen. The card's "has room" annunciator
  names only Claude accounts. Home's usage deck lists every account too.
- The prompt strip's account cell (`accountCell` in `Pane.tsx`) lists the Claude accounts, then the Codex login:
  picking Codex on a blank session turns it into a Codex session, with a conversation it opens one beside it.
- Demo and screenshot runs add a Codex account (22% / 8%) and an Antigravity one (2% / 1%).

## The Antigravity login (2026-12-18)

- When agy is installed and signed in (`agy login` in a terminal), `listAccounts()` returns it as `agy` (id `AGY_ID`,
  `kind: 'antigravity'`), sent as `agyAccount`, and `limitAccounts()` adds it after Codex. Its windows come from
  `agy usage` (`refreshAgy()` in `src/main/agyAccount.ts`, at most every five minutes; Sync forces one): for each of
  five_hour and seven_day the busier of its two model groups (Gemini; Claude and GPT).
- The prompt's account cell lists it; picking it on a blank session turns it into an Antigravity session
  (`switchEngine()`), with a conversation it opens one beside it. Auto-switching on a limit stays among Claude
  accounts (the card's "has room" names only those).
- Settings > Accounts > Other agents signs in to either: `codex login` or `agy login` in the same terminal dialog as
  Add a GitHub account (`openAgentLogin()` in GhLogin.tsx; `ghLoginStart` with a kind). When it exits the login is read
  again and the account shows up in the pickers.
- Any account id works wherever a session starts (project setup's account, spawn_agent, Council's Start a
  session): `addLane()` takes the engine from the account (`engineFor()`), and `accountUsable()` accepts the
  Codex and Antigravity logins when their CLI is installed. The pickers list them (`limitAccounts()`); a project's
  model setting applies to Claude sessions only.
- Home's usage deck and its Resume list include them: Codex threads and Antigravity conversations (tagged CODEX / AGY)
  come from `listCodexConversations()` and `listAgyConversations()`, read at most once a minute, and open on their engine.
- Both can be renamed like a Claude account (the name in Settings > Accounts): `renameAccount()` keeps it in
  `agentNames` by account id; the line under the name still says which login it is (codex login, agy login).

## Continue on another agent (2026-12-18)

- Picking another engine's account on a session with a conversation opens a new session on that engine that carries
  the conversation (`continueOn()` in `src/main/limits.ts`): the engine's `carryFrom()` sends the transcript
  (`transcriptText()` + `carriedText()` in `src/core/engine.ts`, wrapped in `<earlier-conversation>`) with the first
  message, and the chat does not show it as typed (`cleanPrompt()`, `shownText()`). The new session keeps the project,
  the pin, the colour, a name you gave, and your session note (`LaneSummary.noteFrom`, copied once by `carryNotes()`).
  The old one stops waiting to continue by itself, so the two never work on the same thing.
  On this fork it opens as a tab in front in the same window ([sessions-and-panes](sessions-and-panes.md), The focus rule), so its context meter joins the first one's.
- A turn stopped at a usage limit on a Codex or Antigravity session, or on a Claude one when no Claude account has
  room, sets the session's `handoff`: the prompt shows `HandoffCard` (Pane.tsx) naming the agents with room and their
  5-hour reading; a click continues there (IPC `continueOn`), Wait dismisses it (`dismissHandoff`). A new turn clears
  it. Engines report limits through `onLimit` (`LIMIT_RE` in codexEngine.ts and acpEngine.ts).
- A Codex or Antigravity session stopped by a limit also continues by itself at the reset, as Claude Code does
  (`AutoContinue` in `src/core/autocontinue.ts`): it sends 'Continue.', at once with Continue now; Esc or a new prompt
  cancels it, a reset more than a day out is not waited for. Neither agent says when its limit resets, so the time is
  the login's last reading (`planReset()`: the week's when that is used up, else the five hours'); with none known,
  Retry is the way on. Messages queued behind the limit stay queued until the session carries on.
- Demo: `QUILL_VIEW=handoff` puts the card on every idle demo session. Real check: `npx tsx scripts/check-continue-on.ts`
  (Antigravity, then Codex, then Claude on Haiku carry one code word).

## What Codex and Antigravity sessions share with Claude Code (2026-12-23)

Thinking on the reply and draft edits: [chat-transcript](chat-transcript.md). Commands: [commands](commands.md).

- **Instruction files**: /memory and Details' Edit memory list the files the session's own agent reads
  (`memoryFilesFor()` in `src/core/memoryfiles.ts`): Codex AGENTS.md and AGENTS.override.md, Antigravity GEMINI.md and
  AGENTS.md, each from its home folder and from the session's folder up to the repository's root. The project's
  CLAUDE.md is listed last and marked as Claude Code's, since neither loads it by itself.
- **MCP servers**: Details' Connectors and /mcp list what the agent's config files name (`src/core/mcpconfig.ts`:
  Codex's config.toml, Antigravity's mcp_config.json), read-only. They read 'configured', never 'connected': a file
  cannot tell. Only names and on / off are read out; commands, urls and env can hold secrets.
- **Fork** on Home works for every engine (`load()` with a fork plan). Codex reads the thread without resuming it and
  forks it with the first prompt; Antigravity copies it whole (session/fork), or gets it as text when it will not.
- Theirs alone: Antigravity has no steering and no more folders; only Claude Code has live follow, its hooks, and a
  context breakdown.
- Real check (about a minute, a little of each plan): `npx tsx scripts/check-parity.ts [codex|agy]`.

## Limits

- Claude Code's `rate_limit` events fill `State.limits` (pct 0-100 and reset time per window,
  `five_hour`, `seven_day`...).
- `pollUsage()` reads every account's live usage each minute with `fetchUsage()` (the endpoint
  Claude Code's /usage uses), so the bars move with no turn running. The default login uses the
  access token in Claude Code's credentials file and never refreshes it (an expired one is skipped
  until Claude Code refreshes it); a setup-token whose scope the endpoint refuses is not asked again.
- Saved setup-token accounts can't read that endpoint (their token lacks the `user:profile` scope,
  so it also can't say whose account it is). The usage card's Sync (`syncUsage()`) reads them
  by `pingUsage()`: a one-word Haiku message with no tools, settings or history, keeping the
  `rate_limit_event` numbers it answers with (about $0.0003 and 10-15 s each).
- Main merges them per account into `limitsSeen` in `lanesWire()` (only a lane's new numbers, so
  they don't overwrite a fresher poll), keeps them after a session
  closes, and saves them in `lanes.json` so a restart shows the last known values (dimmed past the
  reset). The numbers go to the account the process runs on (`procAccount`, set when it starts), not the session's
  chosen one: switching account waits while background tasks run (a restart would kill them), and until then the
  old process keeps reporting the old account. `setLaneAccount` says so in the transcript ("Still on Home: the
  switch to Work happens once 2 background tasks finish"). Before 2026-12-08 those numbers were filed under the new
  account, so every account switched to showed the old one's 100%.
- Running out: a turn stopped at a usage limit moves its session to the next account in Settings > Accounts' order
  ("When an account runs out": ticked accounts, Up / Down, `switchPlan` / `setSwitchPlan` in accounts.ts) that has
  room (5-hour under 90%, week under 98%) and was not itself out (`exhaustedUntil`, until its reset), then sends what
  the automatic continue would (`onLimit` -> `onLimitHit`, `resumeAfterLimit`). Background tasks finish first, since
  the move restarts the process. With no account left it waits for the reset as before (`armAutoContinue`).
- The briefing is frozen per conversation (`frozenBrief`, saved with the lanes): every restart of a conversation (an
  account move, a model change, the app restarting) sends the same text, so the prompt cache holds and the
  conversation is not read again in full. A new briefing is made only for a new conversation.
- `SidebarUsage` is the sidebar's foot ([ADR 0046](../decisions/0046-sidebar-recents-and-projects.md)): a line per AI that has an account (Claude, Codex, Antigravity), with the highest 5-hour and week reading of its
  accounts, toned by `meterTone`. No reading, or a window that has reset (`liveWindow()`): a dash. Collapsed, the AI's mark with a bar for 5 hours over one for the week.
- A click on any of them opens the card (`UsageCard`, in `SidePopover`: Esc, a press outside, another session or the keyboard leaving closes it): a line for every account (`limitAccounts()`) with both windows as a bar, a percent and
  its reset ('3:40p' within a day, else the weekday), the focused session's in bold. Details adds the time left, how many sessions run on it and its pace: the 5-hour bar runs faintly on to where this pace lands by the reset
  (`limitPace()` in `src/main/usage.ts`: the rise over the last hour of samples in this window, IPC `limitPace`), in words 'pace 62%', or 'runs out' and when. Below, an account near its limit and the one with the most room.
  A window's context popover ([ADR 0048](../decisions/0048-context-meters-per-ai.md)) has the same rows (`LimitMeter`) for each AI in that window.
  Sync and Accounts (Settings) are in its head (`npx tsx scripts/perf/probe-limits.ts <outDir>` shoots it).
- Hitting a limit: Claude Code's own message text is the line (`apiErrorEntry()`); with none,
  `apiErrorNote()` / `limitReset()` word it; `armAutoContinue()` schedules
  "Continuing automatically at <time> · Esc to cancel" (`cancelAutoContinue()`, `continueNow()`).

## Settings

- `Settings` (More > Settings, Ctrl+,, or Accounts in the usage card) has three pages: Accounts (first; Ctrl+, opens
  it), Appearance and Chat (keys 1-3 switch; Words folded into Chat 2026-12-21). Chat (`ChatSettings` in `Accounts.tsx`) is
  the one home of the chat's view preferences (dense transcript, turn times, now header, wrap, diff layout, follow edits for
  new sessions, vim keys; the keys Ctrl+Shift+D and Alt+Z still flip theirs) beside a small live preview, then Words. Studio draws the sidebar as a SETTINGS rack unit with numbered pages and the Chat rows in rack units (design W1); design C1 gives each row a lamp (lit when on) and the switches as OFF / ON key pairs (`cs-sw`, the diff layout as UNIFIED / SIDE BY SIDE keys).
- Words (`WordsSettings`, under Chat): the working line's word and the turn line's verb, each from your list, Claude
  Code's (`SPINNER_VERBS`, `TURN_VERBS`) or both. Main keeps them in `words.json` (`getWords`/`setWords`,
  pushed as `words`); the renderer reads them with `useWords()` and picks with `spinnerWord()` / `doneWord()`,
  the same word for the same turn. An empty list of yours falls back to Claude Code's. Design W1: the preview and each list are racks (`.wd-rack`, labels Preview / Works / Ends), the source a MINE / MIX / CLAUDE key switch, and while Claude Code's words are in use (Mix or Claude) they are listed, read only, under yours.
- Appearance (`ThemeSettings` in `Themes.tsx`): one line saying there is nothing to choose. This fork has one look (`FIXED_LOOK`, ADR 0038, [custom-look](../custom-look.md)); the pickers and submenus below are upstream's, kept in the code, hidden and not applied. Upstream (`LookPickers`, reworked 2026-12-22): a live preview (`PaletteDisplay`: labels, digits, a zoned meter and state lamps drawn with the app's own variables, so it shows what is in use) beside Chassis and Glow, which stay in view; under them every Display as a card, in three groups (Warm, Cool, Minimal; `DISPLAY_GROUPS`), then Custom with its three colours (a click on it, or changing a colour, puts it on). All three are remembered per machine and are also submenus of Settings (so Ctrl K finds `Display: Bauhaus White`):
  - Chassis (`CHASSIS`, `quill.studioChassis`, `html[data-chassis]`): the panels' finish. Black (the default, no attribute), Gunmetal, Warm Obsidian, Avionics Navy. Dark only: it sets `--st-bg`, `--st-col`, `--st-win`, `--st-float`, the hairlines and the base layer's surface greys (`--c-*`), so every panel follows it. A new surface uses one of those, never a hex of its own.
  - Display (`PALETTES`, `quill.studioPalette`, `html[data-palette]`): the readouts' and states' colours, each inspired by classic hi-fi gear and named for its look, not its maker (the ids are the original stored keys). Champagne (`sonyes`) is the default, with no attribute; then Mint Receiver (two), Bluebird, Blue Meter, Silverface, Cassette VFD, Aqua Peak, Reel Green, Bauhaus White, Orange Glow, Copper Dial, Deep Blue, Danish Rose, Lilac Dial, Swiss Tape, Field Recorder and Ivory & Gold. Custom takes three colours of yours (readout, working, done; `quill.studioCustom`), worked out into the same variables by `customDisplayVars()` in `src/core/themes.ts` and set inline; needs you stays the same red there. A stored `sunset` (the default until 2026-12-22) or an unknown id reads as Champagne (`validDisplay()`).
  - Glow (`GLOWS`, `quill.studioGlow`, `html[data-glow]`): Matte (none, no scanlines), Studio (the default, no attribute), Hi-Fi (stronger, deeper glass).
  Each Display is one block in `studio.css` that sets every Display variable, matching both `<html>` and any `[data-palette]` inside it, so a project's own Display ([projects](projects.md)) can sit inside the app's. Light comes from one variable, `--st-glow-rgb`; the Glow blocks make `--st-glow`, `--ro-glow`, `--seg-glow`, `--vfd-glow`, `--glass-glow` and `--scan` from it, declared again on every `[data-palette]` because a variable made from another is worked out where it is declared. A new glowing readout uses those, never its own colour. What draws into a canvas or a picture reads the variables where it stands and redraws on `useLookKey()`: the Terminal (`termTheme()`) and diagrams (`MermaidRack.tsx`).
  Studio (id `night`) is the only theme since 2026-12-21 (Grey and Amber, the theme picker and its preview tiles were removed): `index.html` sets
  `<html data-theme="night">` before anything paints. Its colours are variables: the STUDIO VARIABLES block near the end of `styles.css`
  overrides the base values (scales the surface greys down, makes the window opaque so the acrylic no longer shows,
  and sets `--ro-glow` for readouts).
  Its shapes are in `studio.css`, under `custom.css` on this fork, which rounds and recolours them (most rules scoped to
  `:root[data-theme="night"]`, loaded after `styles.css`): flush rail and Details columns split by hairlines, 3px
  corners (literal radii in `styles.css` go through `--r<N>` variables that only Studio sets), ruled lists instead
  of wells, your message as a lit left bar, the prompt as a ruled field, flush split
  panes, and one floating surface (`--st-float`) for menus, hover cards and dialogs. Its state
  colours come from the Display: working (`--work`), readouts (`--hf-silver`), LED ladders lit by zone (`Ladder`
  tags each segment `z0`-`z2`; warm / hot still override near a limit), and the big numbers in
  Details drawn as VFD 7-segment digits with their unlit segments showing (`Vfd` in `ui.tsx`). Studio's Details (design R4c) opens with one display window
  (on this fork the Now block instead, ADR 0044; the meters are its Usage) in place of the meters and counts: VFD readouts for context, tokens and changed;
  annunciators (stream, think, tool, agents, retry, srv, chk) lit for what is happening now; LED meters for context and the plan's
  5-hour and weekly windows (on this fork, ADR 0039: plain digits, smooth bars with the percent printed and no 0-100 scale, only the
  lit annunciators, no gutters), each with an even-pace mark (a lit cap where an even burn would be by now, from the reset
  time) and when it resets; then task progress, and Compact and Clear along the foot. Its units are rack units: the section's name
  (`data-name`) reads down a 24px gutter, with a lamp at the top (tasks working / done, work amber while changed). A click on the gutter folds the section to one flat line, its lamp then its name (design R1, `df-fold` / `df-folded`); folds are part of the rack ([sessions-and-panes](sessions-and-panes.md)), the same for every session. The prompt (design H1) is a recessed display window too: the card and the strip under it share dark glass and
  a hairline rim (the working colour while working), indented past a gutter that reads PROMPT with a lamp; the strip's cells are lit
  labels and 5H / CTX read as VFD digits. The Settings menu offers each section (Accounts..., Appearance..., Chat and words...).
  Submenus (MenuBar `Item.sub`) open on hover or Right / Enter and close on Left. Studio's
  collapsed rails are channel strips: the left one a ruled row per session (Ctrl number, its sigil lit in its state
  colour, lamp; coral rim when it needs you); the right one is `DetailsRail` (on this fork a strip of figures, described in [sessions-and-panes](sessions-and-panes.md)). The pinned
  prompt is one 32px line ([chat-transcript](chat-transcript.md)). In the chat (design C3 + C4) a thin track runs down everything
  under your message, each tool row's lamp sitting on it; code blocks are display windows with a header strip (the
  language, Copy) and diffs are windows with dimmed line numbers. Your sent messages (design Y1) are
  a recessed window, YOU and a white lamp down a gutter, the send time as a lit readout on the right. Permission boxes
  (design A1) are rack units: ASK (PLAN on the plan box) and a coral lamp that blinks while it waits down a gutter, the
  kind as a coral tag, the answers as ruled rows with number key caps; the / menu (design S1) is a ruled list with
  printed group labels, the matched letters lit and a violet bar on the selected command. The @ file picker
  (design F1) matches it: the typed query lit at the top with the count, FILES and FOLDERS labels, names with the
  matched letters lit and their folder dim. The slash-command screens (/status, /config, /usage, /help, /mcp,
  /resume and the rest; design D1) are rack units too: the screen's name and a violet lamp down a gutter, the tabs as an
  outlined key row with the open one lit, search outlined, the list ruled with a violet bar on the selected row, the
  usage bars lit. The rewind picker (design R1), the trust-folder question (T1, a TRUST gutter and a steady amber
  lamp, the folder in a display window), a sub-agent's header in its own view (G1, an AGENT rack unit with time /
  tools / tokens lit and Esc back as a key) and /context (X1, the grid as a lit LED matrix in Studio's colours, a
  ruled legend with each share as a readout) follow the same pattern.
  The Changes tab (design C1) puts the changed files in a CHANGED unit (files / added / removed lit, amber lamps) and each
  hunk in its own unit (HUNK N down the gutter, its lamp green once accepted, amber once reverted); side by side adds a
  lit overview ruler (`st-ruler` in `ChangesReview`) that scrolls to a hunk on click. The file column's header is a
  FILE / EDIT / DIFF unit (lamp amber while unsaved, violet while following edits) and the editor gets a status line
  with line / column / line count lit (`EdPos`, fed by `CodeEditor`'s `onCursor`). The start screen (design N1) is a
  rack console: Recent and each project group are units with their name down the gutter, projects ruled two to a line.
  Since 2026-12-08 a blank session's home is `Home` (`Home.tsx`; its parts: docs/systems/projects.md; Studio's earlier
  tuner, design T2, was removed 2026-12-21).
  The small pieces: toasts as NOTE units (TS1), the custom tab colour as a compact hex / hue / light picker with a row
  preview (CP2, `CustomPicker` in `SessionMenu.tsx`), typed answers in a display window with a printed OR before "Chat
  about this" (TY1), drop targets with lit corner brackets and an outlined area (DZ1), the image viewer's bar as an IMAGE
  unit (IV1), transcript mode's footer as a TRANSCRIPT unit (TM1), the tip printed with a rule (TP2).
  The question box (design Q1) shows several questions as annunciators with a green lamp once answered, a segment
  counter, and the option preview in a lit mono display window. Delete the file and its import in `main.tsx`
  and Studio falls back to a colour variant.

## Key symbols
- `src/main/accounts.ts`: `AccountInfo`, `loadAccounts()`, `listAccounts()`, `addAccount()`, `removeAccount()`, `renameAccount()`, `setDefaultAccount()`, `accountEnv()`, `fetchUsage()`, `watchDefaultLogin()`, `openSetupTokenTerminal()`
- `src/main/index.ts`: `setLaneAccount()`, `lanesWire()`, `limitsSeen`
- `src/main/limits.ts`: `pollUsage()`, `pingUsage()`, `syncUsage()`, `continueOn()`, `handoffOptions()`
- `src/core/session.ts`: `armAutoContinue()`, `cancelAutoContinue()`, `continueNow()`
- `src/core/shell.ts`: `shellEnv()`, `SECRET_ENV`
- `src/core/autocontinue.ts`: `AutoContinue`, `CONTINUE_TEXT`
- `src/core/limits.ts`: `apiErrorNote()`, `limitReset()`, `planReset()`
- `src/core/memoryfiles.ts`: `memoryFilesFor()`, `MEMORY_NAMES`
- `src/core/mcpconfig.ts`: `parseCodexMcp()`, `parseAgyMcp()`, `readMcp()`
- `src/renderer/src/Accounts.tsx`: `Settings`, `AccountName`, `limitAccounts()`, `liveWindow()`
- `src/renderer/src/SidebarUsage.tsx`: `SidebarUsage`, `UsageCard`, `LimitMeter`, `SidePopover`
- `src/main/codexAccount.ts`: `CODEX_ID`, `codexInfo()`, `refreshCodex()`, `watchCodex()`
- `src/core/codex.ts`: `codexLimits()`, `AppServer`
- `src/core/words.ts`: `Words`, `cleanWords()`, `wordPool()`, `pickWord()`
- `src/renderer/src/verbs.ts`: `useWords()`, `spinnerWord()`, `doneWord()`

## Traps
- Never log, send over IPC or print a token. `listAccounts()` returns `AccountInfo` without it.
- If DPAPI is unavailable, adding an account fails rather than storing plain text.
- Changing a session's account does not affect a turn already running.

## Verify
- `bash scripts/shots.sh <dir> accounts main`.
- Token flows need the user's real accounts; do not test them yourself.

## Usage: which session used how much of which account

Go > Usage (`UsageView` in `Usage.tsx`; design Y2 + 6A, 2026-12-09; U1 2026-12-17), with the ranges as keys: Today (5-minute slots), 7 days (hourly)
and 30 days (6-hourly):

- Now: a display: per account its 5 hours (yellow from 70%, rose from 90% on this fork: `meterTone`) and week on the display digits, its reset and cost; the
  range's cost, sessions and accounts, a lamp per account.
- Graph: every account on one axis, each slot a group of dot columns (one per account) at its 5-hour %, on this fork smooth and toned by `meterFill` under a tip in the account's colour; under it each
  account's busiest `TOP_RUNS` (3) sessions' dotted run (a hovered list row joins them; every session made a staircase) (the slots it finished turns in) in its account's colour, with its share.
- List: each account's rule (its share of the window, where it stands now, its reset, its cost), then its sessions
  biggest first: when, tokens, cost, share as lit dots. Hovering a row lights its run; a click opens the session
  when it is open; the tooltip lists its turn times.
- Data (`src/main/usage.ts`, `%APPDATA%/quill/usage.json`, 35 days): each finished turn (`addTurn`, at the turn's
  end: the account its process ran on, its tokens and API-equivalent cost) and each move of an account's limits
  (`addSample`, wherever `limitsSeen` is written). Shares are estimates (`usageIn`): Claude reports only an
  account's total, so the window's rise in the range is split between the sessions on it by their cost; use from
  outside the app counts toward them. Not recorded in demo or snapshot runs; those show a made-up day (`demoUsage`).
