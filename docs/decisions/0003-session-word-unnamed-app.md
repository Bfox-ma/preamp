# 0003. "Session", never "lane"; the name is one constant

Status: Accepted (2026-11-13)

## Context
"Lane" was an invented term and read as made up. The product name is undecided (shortlist and
the planned brand module are in [the foundation plan](../foundation-plan.md)).

## Decision
The user-visible word is "session". The display name comes from one constant, `APP_NAME` in
`src/core/app.ts`, so a rename is a one-line change. Old names left in code and on disk: the
glossary in [architecture](../architecture.md).

## Consequences
- Code names (`Lane`) must never reach UI text.
- No hard-coded product name in titles, toasts, shortcuts or UI copy.
- The app is called Preamp since 2026-12-24 (before: Sessions, and Quill as a working name). Internal names keep `quill`
  (glossary). Known hard-coded surfaces: `package.json`, `preamp.cmd`, the `<title>` in
  `src/renderer/index.html`, `scripts/launch.mjs`, the `README.md` heading.
