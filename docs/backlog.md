# Backlog (wanted, not scheduled)

One line per idea the user asked for but has not scheduled: what, and the date asked. Remove a line
when it is built (its ADR or system doc then holds the facts).
- **Phone access (maybe, 2026-11-14).** Main serves a small phone web view (sessions, chat, prompt, Allow/Deny), reachable only over
  Tailscale with a login, never the open internet. After the CLI-parity builds. Remote Control through the SDK stays
  impossible (ADR 0018).

## Agent workflow ideas (2026-11-16)

Brainstormed together; the user's interest is marked. Any agent-driven screen beyond the chat needs its own
ADR (as Walkthrough did, ADR 0019), since the chat copies the CLI (ADR 0001). Unattended runs need worktree
isolation, a budget cap and a review before anything merges.

Long-running work
- **Retry until green.** "Make the tests pass" as a managed job: attempt counter, token/minute cap, stops
  when the same error repeats.
- **Watch mode.** A session wakes on a file change, failing build or log line and investigates.

Tools and setup
- **Env and secrets broker.** The agent asks for named credentials, the user approves once per session, they
  arrive as env vars and never in the transcript; stored DPAPI-encrypted like accounts.
- **Project bootstrap.** Point at a new repo: detect stack, install deps, find test/build/dev commands, draft
  a CLAUDE.md, reviewed as a checklist.
- **DB query pane (maybe).** The agent proposes SQL; results in a grid; nothing runs against prod without a
  click.
- **Browser screen (maybe).** An embedded webview the agent can drive and screenshot to check a page or flow.

Batch chores
- **Docs drift fixer.** Scheduled `check-docs` and failing checks; proposes fixes.
- **Screenshot regression.** `shots.sh` before and after a change, an image diff with changed regions
  highlighted, the agent explains each, accept or reject.

Screens the agent drives (extend the `show_code` MCP pattern in `src/core/walkthrough.ts`)
- **Plan board.** A live checklist pinned beside the chat; reorder or veto steps.
- **Ask with a form.** The agent sends a small typed form (fields, defaults, file picker); answers return as
  JSON.
- **Diff review.** Hunks grouped by intent; approve or reject each before a commit.
- **Run screen.** Long commands (tests, build, server) as pinned tiles with live output and pass/fail.

Across sessions
- **Permission inbox.** Every pending permission from every session in one keyboard-driven queue. Same
  surface as phone access above.
- **Mission control (maybe).** Every session as a tile: lamp, current tool, last line, inline Allow/Deny.
- **Conflict radar (probably).** Which sessions are editing the same files now, from `conflictsOf()`.
- **Hand-off notes (probably).** On session end: what was done, what is left, how to resume.

## Big swings (2026-11-24)

Pitched as the next step after the near-term four (design gallery with Pick, a worktree per session and
`dev_server` are built; `@session` / ask a session is next). The user's interest is marked.

Project brain (loved)
- **Decision capture.** Watches every session for decisions ("the strip goes under the card", "never use
  glow") and proposes each as an ADR, a CLAUDE.md line or the design agent's memory. One click accepts;
  nothing is saved without it. Must propose rarely and well or it gets ignored.
- **Briefed starts.** A new session loads only the ADRs and notes relevant to its task, not everything:
  better answers and fewer tokens.
- **Corrections become rules.** When the user corrects Claude ("no, don't do X") twice, propose a rule.
- **Ask why.** "Why is the title bar 32px?" answered from ADRs, commits and the transcripts behind them,
  with links.
- **Drift alarm.** When a change contradicts an ADR or a CLAUDE.md line, say so before the turn ends.

Usage autopilot (loved)
- **Account routing.** Heavy jobs go to the account with headroom; a session that hits a limit mid-turn
  continues on another account. Check the plans' terms on pooling accounts first.
- **Weekly pacing.** "70% of the week used with 3 days left": a forecast, and heavy jobs flagged.
- **Cost receipts.** Each finished task shows tokens, cost and the share of the 5-hour / weekly limit it
  used ("this feature: 12% of a week").
- **Right-size suggestions.** From history: "Explore runs averaged X tokens on Opus; Haiku did the same
  jobs fine". A suggestion only, never an automatic switch.
- **Cache guard.** Warn before an action that throws away the prompt cache (a model switch mid-session,
  editing early context), with what it will cost.
- **Duplicate work.** Two sessions exploring the same files: offer to share one's findings with the other.

Also pitched (not yet chosen)
- **Try three ways.** One prompt fans out to three forks in worktrees; checks and screenshots side by
  side; pick one to merge. Triple tokens, so for choices that matter.
- **Point and prompt.** A live view of the app beside the chat; click an element and its source file,
  styles and a crop attach to the prompt. The biggest build of the set.
- **Proof, not "done".** Every code-changing turn ends with a proof card (type-check, tests, before /
  after screenshots); a failed check stops it claiming success.
- **Blame for AI code.** Click a line in the editor: the session, turn, prompt and reasoning that wrote it.
