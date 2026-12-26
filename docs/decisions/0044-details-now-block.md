# 0044. Details opens with what the session is doing now, and collapses to a slim strip

Status: Accepted (2026-12-25). On this fork only, amends the content list and the collapsed form of [0020](0020-rail-strip-and-details-column.md).

## Context

Details opened with a dashboard (context, tokens, changed files, a line of lit words) and repeated most of it below: tasks as a bar and as a
unit, limits as meters and as a unit, agents as a word and as rows. The four things looked for most were spread out: the position in a plan, the
agents at work, the size of the diff, the dev servers. Collapsed, it was 84px of codes (`Chg`, `Srv`, `Eff`), half of them switches rather than
what is going on.

## Decision

**The Now block** is first, one surface with hairlines: Session, Needs you, Plan, Agents, Changes, Servers, Usage.
- A section with nothing to show is absent. No zero, no "none".
- A raised card is only for what needs you: the question, and now a crashed server and a failed check too. A crash is said there and nowhere else, with its
  log, Restart and Dismiss; Servers lists what is up. A failed check stays in its unit too.
- Plan comes from the session's task list (or its todo list, where the agent keeps that instead), never from prose. A skill that keeps neither shows no plan.
- An agent is its assignment first; what kind it is and its latest step are the quiet second line.
- A line count is what git measured. A file without one (outside the project, binary, ignored) is counted as "not measured", never as zero.
- It is not a unit: it cannot be moved, folded or hidden. The rack's size setting (Full, Slim, Off) now sizes Usage.
- Usage at rest is a meter and a percent per row; tokens, resets and pace are in the row's card, on hover and on keyboard focus.

**Units** keep their order, folds and presets, and show only what the block does not. Tasks has nothing left and is off the menu; its name stays in
stored racks. They follow under one quiet "More". In Studio all start folded; Git says its state in its heading. A rack stored exactly as Studio was before moves to that; folds of your own always stay.

**Two forms, open and a slim strip** (48px, was 84px), no hidden state. One toggle at the upper right, at the same spot in both. The strip has the
block's sections as icons and figures; a click opens Details there. Beside the Council, which is no session's, it has only the toggle. The windows take the room in one layout and only the card's edge slides.

## Consequences

- Gone from Details as text: the tokens figure (now in the Context row's card, once the session has a context reading; with the running turn, but on Antigravity only up to the last finished one); the stream, think, tool and retry words (the window's header and the
  working line say them); a passed check outside its own row; the folder path (a tooltip on the branch, so not by keyboard); the foot with the version and key hints.
- Gone from the strip: Git, shells, workflow, model, effort, mode, connectors, conversations, team, 5-hour use, tokens and the next wake-up. All but 5-hour use and tokens (Usage) are in a unit that starts folded, so opening Details and then the unit; Mode is also at the prompt.
- Shells and a workflow's phases are in Work, folded in Studio; its heading says how many run.
- A compact (hidden until hovered) Details has no toggle, since it has no collapsed form.
- Do not add a figure to the block that another section or the window's header already shows.
- Implementation: `nowSummary()` in `src/core/now.ts`, `DetailsNow.tsx`, `DetailsRail` in `Rails.tsx`; [sessions-and-panes](../systems/sessions-and-panes.md).
