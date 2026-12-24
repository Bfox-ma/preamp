# 0034. Race two agents

Status: Accepted (2026-12-22)

## Context

With three agents behind one window, the user wanted the same task given to two of them, and to keep the better
result. By hand that is two worktrees, two prompts, two checks and a merge.

## Decision

`/race <agent> <agent> <prompt>` (also Ctrl+K, Race two agents) starts two ordinary sessions, each in its own worktree
of the repo's current HEAD, with the same first message. They open side by side. While both are open, one bar under the
panes compares them: state, lines and files changed, and the project's check, which runs on each branch when its turn
ends. Merge on either asks once, and can discard the other in the same step.

The app never picks a winner, and nothing merges without the user's click.

## Consequences

- The bar is the one new surface: no screen, no setting, no history. A race is not saved; after a restart the two are
  ordinary worktree sessions with the ordinary Merge and Discard.
- A race costs two agents' tokens for one result. It only starts from the user's words; no agent tool starts one.
- Checks run one at a time, so two test suites do not slow each other into failing.
- Uncommitted changes in the repo are not part of a race: worktrees start from HEAD.
