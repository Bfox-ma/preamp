# 0015. Finished agents leave the panel after 30 seconds

Status: Accepted (2026-11-14)

## Context
The CLI drops finished agents from its list shortly after they end. A panel that keeps every agent
grows without bound and buries the running ones.

## Decision
The agents panel under the prompt lists running agents plus those that finished in the last 30
seconds (`PANEL_KEEP_MS`), never past your next prompt. Finished agents stay reachable from their
transcript rows and the Agents section in Details.

## Consequences
- An agent leaving the panel is not a bug.
- Exemption: workflow agents are not panel agents. They are listed under their run
  (`State.workflows`), and stay there, finished or not, while the run is live; the 30 seconds
  apply to the run as a whole once it ends. (The dock caps a phase at 6 agent lines and folds the
  rest into a count; a folded agent has not left, it is still in the run view and Details.)
- Implementation: `panelAgents()` in `src/renderer/src/Agents.tsx`;
  [subagents](../systems/subagents.md).
