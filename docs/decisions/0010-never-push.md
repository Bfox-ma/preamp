# 0010. Never push

Status: Accepted (2026-11-13)

## Context
The repo stays local; the user will put it on GitHub themselves.

## Decision
No remote, no pushes, no PRs. Commit locally only. This is about this repository: the app may push the user's other
repos when the user clicks Open PR and confirms (docs/systems/worktrees.md).

## Consequences
- `.claude/settings.json` denies `git push`, `git remote add`, `git remote set-url` and
  `gh pr create`.

## Amended 2026-12-24: agents push only when told
The repo is going to GitHub, and agents on other computers may push it when the user explicitly asks in that
conversation. Never unprompted, and never a force push: `.claude/settings.json` denies those instead of every push. The
app's Git unit still has no push for the user's repos.
