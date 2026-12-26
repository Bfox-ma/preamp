# 0051. One motion system

Status: Accepted (2026-12-26). On this fork only, amends [0047](0047-focus-mode-and-quiet-windows.md) (how long a tab takes to close and the prompt area to fold).

## Context

Ten changes to the look each brought their own motion: seven durations, upstream's curves beside the fork's, closing as slow as opening, windows that faded in at every launch.
The user wants "subtle animations, bounce, and flow" and "a snappy response time".

## Decision

- **Tokens only**: two springs, one ease-out, one time for a fade and one for closing. Nothing lasts over 280 ms but a state that goes on (working, waiting).
- **Closing is quicker than opening**: 120 ms, no bounce, or at once. So a tab closes in 120 ms (0047: 200) and the prompt area folds in 120 ms (0047: 150); both still open as 0047 says.
- **A menu, a dialog and the browse sheet close at once.** What you picked shows in that frame; a copy fading over it would hide it.
- **Bounce** is for what pops up, windows and columns. Never for a row of text or a box with an approval.
- **Things arrive only when they do.** Not at launch, not when a session is shown again, not while typing. So the `/` menu, which opens under your typing, has no entrance, and neither have permission boxes and suggestions, which are drawn anew with their session.
- A session dropped on a window as a tab appears there. It used to fly in from its old window, and left the new one empty on the way.
- **Reduced motion** runs nothing, fades included.

## Consequences

- The highlight on a section reached from Details' strip stands for 700 ms and then fades; it used to fade for 900 ms.
- Upstream's fading marks on lines changed under the open editor stand until their timer clears them.
- `scripts/audit-motion.ts` fails on what breaks these rules. It cannot tell whether motion is smooth: look at it on a screen.
- Implementation: [custom-look, Motion](../custom-look.md#motion).
