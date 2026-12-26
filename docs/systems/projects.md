# Projects

A project is yours: a name, an optional colour and note, and any number of folders (none included). Sessions sit in the
project you put them in. Repo plumbing (file tree, diffs, worktrees, CLAUDE.md, sibling file-conflict warnings, the
GitHub account) stays automatic per session, from its folder. The repo-coupled project hub (Overview, To do, Board,
Sessions, History, Index tabs), Speed, Capture, the Inbox and ask_user, the manager, the silent Haiku passes (outcomes,
the summary, review on done, written map purposes) and the long briefing were removed on 2026-12-21
([ADR 0030](../decisions/0030-user-projects-no-hub.md)). The shared board (.claude/board.md, the `board` and
`hand_off` tools) was removed in [ADR 0033](../decisions/0033-lean-surface-cut.md).

## Your projects (2026-12-21)

Projects are yours, not the repo's (`src/main/userprojects.ts`): a name, an optional colour, an optional note, and any
number of folders, none included. Kept in projects.json in the app's data (demo and snapshot runs keep them in memory).
A session carries `projectId` (saved with it); Unsorted is none.

- A session stays in the project you put it in. A new session joins the project whose folder holds its folder (the
  longest match, `projectForFolder`); a session pointed at another folder (`retarget`) keeps its project; nothing
  moves it after that except you. C:\Dev itself belongs to no project.
- First run: one project per repo the open sessions work in (`seedProjects`), so the rail keeps its groups.
- IPC: `projectNew`, `projectEdit` (name, colour, note, folders), `projectDrop` (its sessions go to Unsorted),
  `projectOrder`, `laneProject` (move a session; '' is Unsorted), `newLaneInProject` (a session in its first folder),
  `startInProject` (a blank session joins a project and moves to its first folder), `railMode`.
- Repo plumbing stays automatic per session, from its folder: file tree, git diffs, worktrees, CLAUDE.md, sibling
  file-conflict warnings and the GitHub account per repo.

## Ways in

- The rail (`SessionList.tsx`) has two views, picked by the Flat / Projects key in its head, View > Sessions or its
  right-click menu (`railMode`, kept with the projects):
  Flat, every open session in one list; Projects, your projects in your order (empty ones too)
  with their sessions, then Unsorted. Drag a session onto a project (or Unsorted) to move it there. A project's + starts
  a session in it; a click on its name or a right-click opens its menu. + New project at the foot (Projects view only)
  makes one and opens its menu. Ctrl 1-9, Ctrl Tab and the strip follow the same order (`railOrder(lanes, projects, mode, sort)`; sorting, pins and dragging sessions: [sessions-and-panes](sessions-and-panes.md)).
Drag a project by its gutter (its name, on the left) above or below another to reorder them (`projectOrder`); Unsorted stays last.
- The start screen (`Home.tsx`, one screen for every blank session, reworked 2026-12-22; its rules without a DOM are
  `src/core/home.ts`), top to bottom:
  - The usage deck: every signed-in account (Claude, Codex, Antigravity) as a row with its 5 hours, when they reset and
    its week; the Display's third zone colour (`--zone-2`) from 75%, coral from 90%. A click runs this session on it (`setLaneAccount`; another agent replaces
    the blank session, which keeps its project, pin and what you typed). An agent not signed in says Sign in… (Settings >
    Accounts). At its foot the model, effort and permission mode.
  - Target: your projects (a click puts this session there, `startInProject`), Quick session (no project, no folder),
    + New project (with this folder; its menu opens to name it) and Open folder…. Under it, what to know before you
    start: folder and branch, uncommitted changes, the project check's last run (`laneCheckInfo`), Use worktree (lit
    when another open session works in the same checkout), and two lines of the project's note.
  - Start: `/race` with the two agents that have the most 5-hour room (`pickRacePair()`; off outside a git repository),
    Council, and up to five of your own skills and commands (`starterSkills()`: pinned first, then the project's, yours,
    shared ones). They go in the prompt in front of what is typed (`withStarter()`); nothing is sent.
  - Resume: the last 8 conversations, or up to 120 once you search, pick a filter or press Show all. Fork, on the
    row under the pointer or picked with the arrows, opens a copy of any conversation that is not open as a new session and
    leaves the original as it is (`openSessionIn` with fork). Ctrl 1-9 still switch sessions here, as everywhere.

## New project

Session > New project, + New project at the rail's foot, the start screen and the welcome sheet make one of your
projects (`projectNew`) and open its menu on the rail to name it (`openNewProject`).

## Folding a project on the rail

A click on a unit's gutter (or its fold arrow) folds it to one flat line, its lamp (the most urgent state) then its name
laid flat, in its colour when it has one (design R1, as Details' sections; `rl-ufolded`). A click on the line opens
it; a search shows every unit open. Folds are kept per machine as before.

## A project's menu

`ProjectMenu`: name, note (also the Notes unit of its sessions' Details, `UserProject.notes`), folders (the first is where its new sessions start; Add a folder, remove), the agent its new
sessions run on (`UserProject.engine`, applied in `newLaneIn()` when the caller names none; left out: Claude Code), the
check command of its first folder (`projectCheck` / `setProjectCheck`, by project id, never a path), colour from the
sessions' tab colours or none, the GitHub account of its first folder, Move up / Move down, Delete (its sessions stay
open, in Unsorted).

## A project's own Display

Not applied and not offered on this fork (`FIXED_LOOK`, ADR 0038); a stored one is kept. Upstream's behaviour:

`UserProject.display`: a Display (`src/core/themes.ts`) its sessions show instead of the app's;
Follow app (left out) is the default, and main drops an unknown one (`knownDisplay()`). `App` looks it up per session and
puts it as `data-palette` on the session's pane and on the Details column (Custom also brings its variables inline,
`useDisplayScope()`), so a split can show two. The rail and the menus keep the app's; Chassis and Glow are
the app's everywhere. `npx tsx --experimental-test-module-mocks --test scripts/check-userprojects.ts` checks keeping and
clearing it.

## The repo a session works in

- `projectHome` in `src/main/index.ts` asks git once per folder (`git rev-parse --git-common-dir`): a linked worktree
  belongs to its repo's main checkout. Sessions carry it as `home`; `repoOf` in `src/renderer/src/common.ts` is `home`,
  else the app's own worktree repo, else the folder. The repo root (`repoRootOf`), the GitHub account and sibling
  sessions follow the repo, not the user project.

## Sessions coordinate

- The briefing (`projectBriefing` in `src/main/briefing.ts`, the session's `systemAppend`, capped at 2,500 characters):
  the project's check and known failures, and the other sessions open in the repo (`siblingsText`: name, id, engine,
  state, branch or worktree, current step, its claims, files it edited), with a line not to redo their work or edit
  their files. Commits, history and the map are a tool call away, so they stay out.
- The `sessions` tool (`SESSIONS_TOOL`, `walkServer`): the same sibling list, live, with more edited files a session
  (`siblingsText(l, true)`), then up to 12 sessions open elsewhere (project and folder) so `work_with_session` can
  reach them. Never asks permission.
- `ask_session` (`ASK_SESSION_TOOL`, same tool server): asks another open session a side question by name. Main finds
  it (`askSession` in `src/main/index.ts`: exact name, then starts with, then contains), leaves a note line in its
  transcript ("X asked: ..."), and answers through that session's `/btw` path (`Session.btw`: a forked, tool-less,
  unsaved turn), so its own work is not interrupted. The answer comes back as the tool's result; no match lists the
  open sessions. Never asks permission.
- @session: in the prompt, `@` lists the other open sessions before files (the `sessions` prop of `Composer`); picking
  one inserts `@session(<name>)`, which the tool's description tells the agent to answer with `ask_session`.

## Setup and the check

`src/main/projectsetup.ts`: .claude/project.json in the repo holds the check command (what done means), dev servers,
the account and model new sessions there start on, and a never-do list; the briefing tells every session the check,
the servers and the never list (`setupBrief`). The project menu
edits the check (`patchSetup()`: every other key stays, a broken file is left alone); edit the rest by hand. Each
run of `run_check`, of verify before done and of the check you start yourself (Details' Check row, and Needs you when it failed; `laneCheckInfo` / `runLaneCheck`,
`projectCheckRun()` in `agenttools.ts`, one at a time per project) is kept per machine in health.json; when the last run failed, the briefing says so with the end of
its output, or that it is flaky when it flipped twice in its last six runs (`knownFailures`).

`standards` in the same file: up to 15 short rules (140 characters) for how work there is done. Every session on every
engine gets them in the briefing (`setupBrief`, on top of its budget), and a goal's Lead reviews its workers against them
([orchestration](orchestration.md), Goals). Edit them under Standards in the Orchestration view, in Details >
Coordinating, or from a finished goal (`projectStandards` / `setProjectStandards`, which writes only to the repo of an
open session or of a project of yours).

## Tools agents use

Every session in a repo gets these (`ProjectAsk` in `src/core/walkthrough.ts`, `projectTool` in
`src/main/agenttools.ts`); none asks permission.
- `recall`: searches the last 400 commit messages and past conversations (titles, then the user's and
  Claude's words in the newest 60 transcripts) (`recall` in `src/main/projecttools.ts`). A conversation shows only
  when its title or one message has most of the words.
- The map beside each prompt: the map lines of up to 12 files whose path, exports or purpose match its words, each
  file once a session (`mapContext`, `mapLinesFor`), through Claude Code's UserPromptSubmit hook (`promptContext` in
  session.ts). scripts/check-map-context.ts checks it against the real SDK.
- `code_map`: every tracked source file's first comment line and exports by folder, kept in .claude/map.md and rebuilt
  when HEAD moves; each line also says what the file uses and what uses it (`importsOf`). A map too big to show whole
  answers with its folders and the agent asks for one (`mapSlice`). The build runs in a worker (`map-worker.ts`,
  `mapInWorker`). A file's purpose is its own header comment (`headerComment`); purposes written earlier into
  .claude/map-purposes.json are still read (`readPurposes`), but no model writes new ones. The map files are listed in
  .git/info/exclude (`keepOutOfGit`).
- `claim_files`: files a session is about to edit. The `sessions` tool lists claims; a session that edits a file
  another one claimed is told once (`warnClaims`). Claims end with the session.
- `run_check`: runs the check from .claude/project.json in the session's folder.
- `pin_card`, `council` ([council](council.md)).

Proven by `scripts/check-project-tools.ts`.

## GitHub account per repo (design G1-G4, 2026-12-11)

The GitHub CLI keeps several logins (`gh auth login` once per account). A project picks one, and its sessions'
Claude processes run with that account's token as `GH_TOKEN` (which `gh` uses, and git too: `githubEnv()` clears
git's own credential helpers for github.com and sets `gh auth git-credential`), and its name and no-reply email as
the commit author and committer. Nothing switches globally; a project with no pick uses gh's active account as
before. Picking restarts that project's sessions' processes (`setGithubAccount` IPC, `laneEnv()`). An account in
any GitHub organisation is work, otherwise personal. Tokens stay in main (`src/main/github.ts`); the wire
(`LanesWire.github`) carries logins, names, kinds, each project's pick (`github.json` in the app's data folder)
and each project's origin owner.

- Pick (G1): a project's menu has a GitHub group for its first folder's repo (`GithubGroup`): every account, the pick ticked
  (gh's active one when there is none), Add a GitHub account (`openGhLogin` in `GhLogin.tsx`, 2026-12-17: a dialog with a small terminal
  running `gh auth login --web` on a pseudo console in main, `ghLoginStart`; no window of its own. gh keeps the token;
  main never reads it from the output. When gh exits main reloads the accounts and returns the new login, which becomes
  the project's pick. The welcome sheet's Sign in uses the same dialog without a project).
- See it (G2): Details' Project section has a GitHub row (avatar, login, WORK or PERSONAL; a click opens the
  picker). The rail shows nothing (an avatar on each project's strip was tried and removed, 2026-12-11).
- Catch mistakes (G4): when the repo's origin owner is the other account (its login or one of its
  organisations), the suggestions card says so, with Use that account here.

