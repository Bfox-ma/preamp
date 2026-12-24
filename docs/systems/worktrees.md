# Worktree sessions

A session can work in its own git worktree of a repo: its own branch and folder, so two sessions in one repo never
edit the same checkout. Opt-in, with a nudge; ended by Merge or Discard; worktrees whose branch is merged are swept
away by themselves.

## Making one

- Right-click a session (`SessionMenu`): New session in a worktree; or Session > New session in a worktree in the
  title bar (`MenuApp.newWorktree`, disabled without a project). Main's `newWorktreeSession` channel makes it from the
  session's repo (a worktree session's own repo when made from one) and opens the new session right after the
  source, focused, with its account, model and effort.
- Use worktree on the start screen (`Before` in `Home.tsx`), for a blank session in a repo's plain checkout: it makes one
  and moves the blank session there (`moveToWorktree`, the typed prompt goes along). Lit, with `<name> works here too`,
  while another open session works in the same checkout.
- `createWorktree()` (`src/main/worktrees.ts`): branch `wt/<id>` from the repo's HEAD into
  `<repo>/.claude/worktrees/session-<id>` (Claude Code's place for worktrees), kept out of `git status` by the repo's
  `.git/info/exclude` (`excludeWorktrees()`). `shareIgnored()` then links the repo's ignored `node_modules`, `.venv`
  and `venv` folders (up to three levels deep) into it as junctions and copies its ignored `.env*` files, so a dev
  server starts without an install. The trade: an install inside the worktree changes the shared folder.

## While it runs

- `refreshGit()` reads `worktreeOf()` beside branch and dirty for any folder under `.claude/worktrees` (so Claude
  Code's own worktrees count too): `WorktreeInfo` on `Meta.worktree` and `LaneSummary.worktree` (repo, branch, the
  branch the repo has checked out as `into`, ahead / behind, merged).
- The rail groups a worktree session under its repo (`railGroups()`), and its mark uses the repo as seed.
- Details > Project > Worktree: `N ahead of <into>` (and behind), `merged into <into>` or `nothing to merge yet`;
  Enter merges (disabled mid-turn or with nothing to merge), Discard beside it.

## Ending it

Before Merge, Details' **Review the branch** row (shown while it has commits) asks another agent to review it against
the branch it merges into, read-only (docs/systems/orchestration.md).

**Open PR** (Details, under it; `openPr` channel) shows when the branch has commits, origin is on GitHub and gh has an
account. It asks first, naming the branch, the repository and the account, then pushes the branch and opens GitHub's new
pull request page (`gh pr create --web`), where the user submits it. An existing pull request is opened instead. It
runs only from the user's click, with the project's GitHub account (`githubEnv()`).

- Merge (`mergeWorktree` channel, `mergeWorktree()`): refused with uncommitted changes in the worktree, or in the repo
  on `into`; `git merge --no-ff` into whatever the repo has checked out; a conflict is aborted and reported. Then every
  session in the worktree closes and the worktree and branch go. A merged branch (merged here or pulled after a PR)
  shows `Merged: remove worktree` instead, which only cleans up.
- Discard (`discardWorktree`): when it would lose commits or uncommitted changes, a native confirm says which; then
  the sessions close and the worktree and branch are force-removed.
- Closing a session whose worktree has nothing in it (no commits of its own, nothing uncommitted: `untouched()`)
  removes the worktree too (`dropIfUntouched()`).
- `sweepAll()` (30 s after start, then every 5 minutes) runs `sweep()` on every open session's repo: removes worktrees
  under `.claude/worktrees` whose branch had commits and is now in `into`, are clean and not open in a session, and
  folders git no longer knows that hold only links (an earlier removal git could not finish). Toasts what went.
- `removeWorktree()` deletes the linked folders first (the link only, never its target: git leaves them behind
  otherwise), then `git worktree remove`, retrying for a few seconds while Windows still holds the folder.

## Key symbols
- `src/main/worktrees.ts`: `WorktreeInfo`, `createWorktree()`, `shareIgnored()`, `excludeWorktrees()`, `infoOf()`, `mergeWorktree()`, `discardWorktree()`, `removeWorktree()`, `untouched()`, `sweep()`, `repoOf()`, `worktreeRootOf()`
- `src/main/index.ts`: `worktreeOf()`
- `src/main/ipc-worktrees.ts`: `dropIfUntouched()`, `closeTree()`, `sweepAll()`
- `src/main/ipc-start.ts`: `retarget()`
- `src/renderer/src/Home.tsx`: `Before` (Use worktree)

## Traps
- Squash or rebase merges (a PR merged that way) are not detected as merged: ancestry only. Discard those by hand.
- A worktree some other process runs in (a terminal Claude Code session) cannot be removed while it holds the folder;
  the sweep skips it and tries again later.
- Never `rm -rf` a worktree folder: the linked `node_modules` would be followed into the repo's own.

## Verify
- `bash scripts/shots.sh <dir> worktree worktree-offer session-menu menu-session` (the Reach session as a worktree
  with its Details row; a second blank session in Reach's checkout with the offer; the menus with the new items).
- The git side against a temp repo (create, links, `.env` copy, merge, sweep of a merged and a leftover folder,
  discard): a tsx script importing `src/main/worktrees.ts` with a plain `execFile` git.
