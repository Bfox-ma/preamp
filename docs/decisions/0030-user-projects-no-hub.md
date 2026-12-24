# 0030: Projects are yours; the project hub and its background passes are gone

Date: 2026-12-21. Status: accepted.

## Context

A project was a git repo: the rail grouped sessions by repo, and each repo had a six-tab hub (Overview, To do, Board,
Sessions, History, Index) with Speed, Capture (Ctrl+Alt+Space), an Inbox fed by the `ask_user` tool, a manager
session (`start_worker`, `tell_session`), and silent Haiku passes: an outcome per turn (with proposed tasks and
decisions), the hub's summary, a review of every task marked done, and written purposes for the code map. Every
session started with a briefing of up to 7,000 characters. It was a lot of machinery coupled to the repo, and it cost
tokens nobody asked for.

## Decision

- Projects are the user's (`src/main/userprojects.ts`): a name, colour, note and any folders, independent of git. A
  session stays in the project it was put in; a folder change never moves it.
- The rail is Flat or Projects (+ Unsorted), with drag to move; Home and Start are one start screen.
- Removed: the hub and its IPC, Speed, Capture, the Inbox and `ask_user`, the manager, the outcome / summary / review /
  purpose passes, per-repo labels. The briefing is capped at 2,500 characters. The Changes tab's record keeps commits
  automatically; milestones and decisions come only from Read this conversation (user-triggered).
- Kept, automatic per session from its folder: file tree, diffs, worktrees, CLAUDE.md, sibling conflict warnings, the
  GitHub account per repo, the board (Details and the `board` tool), and recall, code_map, claim_files, run_check and
  hand_off.

## Consequences

The check command is edited in .claude/project.json by hand. Sessions that asked the user through the Inbox now ask in
their reply. Bringing any removed part back is a new decision.
