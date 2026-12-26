# 0051. One motion system

Status: Accepted (2026-12-26). On this fork only, amends [0047](0047-focus-mode-and-quiet-windows.md) (how long a tab takes to close and the prompt area to fold).

## Context

Ten changes to the look each brought their own motion: seven durations, upstream's curves beside the fork's, closing as slow as opening, windows that faded in at every launch.
The user wants "subtle animations, bounce, and flow" and "a snappy response time".

## Decision

- **Tokens only**: two springs, one ease-out, and a few named times. Nothing lasts over 280 ms but a state that goes on (working, waiting).
- **What floats is opaque first**: its opacity is there in 70 ms and its movement goes on, 160 ms for a menu, 180 ms on the small spring for the rest. On one clock the text behind showed through.
- **Closing is quicker than opening**: 120 ms or less, no bounce, or at once. So a tab closes in 120 ms (0047: 200) and the prompt area folds in 120 ms (0047: 150). It still rises in 150 ms; a tab opens in 180 ms on the small spring (0047: 200).
- **Closing never holds you up.** A dialog, the browse sheet and the popovers are gone for the keyboard and the pointer at once; an inert copy fades. Menus have no copy: their submenus and flyouts are placed inside other elements, and one helper does not fit all four kinds.
- **Bounce** is for what pops up, tabs, windows and columns. Never for a menu, a row of text or a box with an approval.
- **Things arrive only when they do.** Not at launch, not when a session is shown again, not while typing. So the `/` menu and queued rows, which come under your typing, have no entrance, and neither have suggestions, which are drawn anew with their session.
- **A permission, plan or question box** fades in over 100 ms when its request arrives, at its final place: 0047's guard counts on it standing still.
- A session dropped on a window as a tab appears there. It used to fly in from its old window, and left the new one empty on the way.
- **Reduced motion** runs nothing, fades and smooth scrolling included. The fade at a strip's edge that says there is more stays: it is a cue, not motion.

## Consequences

- The highlight on a section reached from Details' strip stands for 700 ms and then fades; it used to fade for 900 ms.
- Upstream's fading marks on lines changed under the open editor stand until their timer clears them.
- `scripts/audit-motion.ts` fails on what breaks these rules. It cannot tell whether motion is smooth: look at it on a screen.
- Implementation: [custom-look, Motion](../custom-look.md#motion).
