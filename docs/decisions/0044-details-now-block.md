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
- A raised card is only for what needs you: the question, and now a crashed server and a failed check too. Those two stay in their own section as well.
- Plan comes from the session's task list, never from prose. A skill that keeps no task list shows no plan.
- No line counts until git has given them: the file count alone, not `+0`.
- It is not a unit: it cannot be moved, folded or hidden. The rack's size setting (Full, Slim, Off) now sizes Usage.

**Units** keep their order, folds and presets, and show only what the block does not. Tasks has nothing left and is off the menu; its name stays in
stored racks. In Studio only Git starts open. A rack stored as Studio was before moves to that; any other keeps its choices.

**Two forms, open and a slim strip** (48px, was 84px), no hidden state. One toggle at the upper right, at the same spot in both. The strip has the
block's sections as icons and figures; a click opens Details there. The windows take the room in one layout and only the card's edge slides.

## Consequences

- Gone from Details: the tokens figure (now in the Context meter's tooltip); the stream, think, tool and retry words (the window's header and the
  working line say them); a passed check outside its own row; the folder path as text (it is a tooltip); the foot with the version and key hints.
- Gone from the strip: Git, shells, workflow, model, effort, mode, connectors, conversations, team, 5-hour use, tokens and the next wake-up. They are one click away.
- Shells and a workflow's phases are in Work, folded in Studio; its heading says how many run.
- A compact (hidden until hovered) Details has no toggle, since it has no collapsed form.
- Do not add a figure to the block that another section or the window's header already shows.
- Implementation: `nowSummary()` in `src/core/now.ts`, `DetailsNow.tsx`, `DetailsRail` in `Rails.tsx`; [sessions-and-panes](../systems/sessions-and-panes.md).
