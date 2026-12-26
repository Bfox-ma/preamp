# Decisions

Why odd-looking things are deliberate. Ask before changing one; a change that reverses a decision
adds a new ADR that supersedes the old one (set the old one's Status to `Superseded by NNNN`).
Format: Context / Decision / Consequences / Status, numbered `0001-slug.md`, one page or less.
Accepted ADRs may be edited only to update paths, symbols and links; a changed decision needs a
new ADR.

## Index

Every ADR in this folder that is not Superseded, one line each (`npm run check-docs` keeps this list in sync
with the folder; a Superseded ADR comes off the list).

- [0001](0001-chat-copies-the-cli.md) chat copies terminal Claude Code: words, keys, behaviour (the look amended by 0026, 2026-11-17)
- [0002](0002-graphite-palette.md) graphite + white, state colours only (Studio is the one look: 0031); the tab colour marks the rail only; state colour on lamps and the spinner verb, numbers silver or secondary ink (amended 2026-11-16)
- [0003](0003-session-word-unnamed-app.md) "session" not "lane"; name from `APP_NAME`
- [0004](0004-flat-session-list.md) sessions grouped by project in a stable order (yours by dragging; pins first; other sorts only when picked); one line per session; status glyph, stripe = tab colour
- [0005](0005-two-panes-by-drag.md) panes split by dragging; up to four in a 2x2 grid (amended 2026-11-15)
- [0006](0006-ipc-actions-name-the-session.md) every IPC action names its session
- [0007](0007-permission-boxes-replace-the-prompt.md) permission boxes replace the prompt; typed deny vs interrupt deny
- [0008](0008-esc-like-the-cli.md) Esc and Esc Esc like the CLI
- [0009](0009-lean-over-cool.md) lean, true tool over "cool"
- [0010](0010-never-push.md) never push
- [0011](0011-edit-files-in-preview-column.md) edit files in the preview column (CodeMirror), no IDE
- [0012](0012-live-follow-read-only.md) live follow is read-only; Continue here forks
- [0013](0013-files-in-the-rail.md) file tree in the rail (folds behind a foot row); no Files tab
- [0014](0014-full-width-chat.md) chat fills its pane
- [0015](0015-finished-agents-leave-panel.md) finished agents leave the panel after 30 s
- [0016](0016-background-agents-finish-by-notification.md) background agents end by hand-back / task-notification
- [0017](0017-wrap-on-by-default.md) long lines wrap by default (Alt+Z)
- [0018](0018-no-remote-control-bridge.md) no in-app Remote Control bridge
- [0019](0019-walkthrough-tool-row.md) the app's show_code tool draws as Walkthrough(file:lines)
- [0020](0020-rail-strip-and-details-column.md) rail 232px (268px here), an 84px strip below 1440px or when split; preview card on hover; Details 240px or its thin rail, never hidden (Ctrl+I switches); Ctrl+Shift+L expands / collapses the rail
- [0021](0021-collapsed-groups-where-the-cli-is-not-copied.md) collapsed tool groups: open group keeps its summary; paths relative to the session root; thinking not drawn
- [0022](0022-glass-prompt-card.md) the prompt area is a glass prompt card (tool row, hint row), not the CLI's rules and footer; revert to tag `before-prompt-card`
- [0023](0023-hifi-round-5-instrument-language.md) HiFi Round 5: six chrome pieces (label, rule, LED ladder, lamp, key, readout) at one strength everywhere; revert to tag `before-hifi`
- [0024](0024-fine-wave-status-mark.md) the Fine wave: braille wave status mark in the rail, window title and working line (not the CLI's ◐ ◑ / ✳ / star)
- [0025](0025-draft-cards.md) the app's draft tool draws as Draft(email to Dana) with an editable card; edits ride to Claude with the next prompt
- [0026](0026-chat-reads-as-a-document.md) the chat reads as a document (Round 8 "Strip"): prompts head their turn, prose replies in the UI font, tool calls as instrument rows with durations, collapsed groups as one strip; CLI words, keys and behaviour kept
- [0027](0027-chat-renderers.md): reply patterns (questions, commands, servers, commits, PRs, tables, mockups) drawn as racks with controls (Renderers.tsx)
- [0028](0028-codex-sessions-native.md) Codex sessions: the app's shell, Codex's own behaviour inside; what it lacks is hidden (State.lacks), the app's tools over a localhost MCP bridge
- [0029](0029-no-ctrl-s-stash.md) no Ctrl+S stash; Later (Alt+L) is the one place for unsent drafts (exception to 0001)
- [0030](0030-user-projects-no-hub.md) projects are yours (any folders, sessions stay put); the repo hub, Inbox, manager and silent Haiku passes are gone
- [0031](0031-studio-is-the-one-look.md) Studio is the only look (Grey, Amber and the theme picker removed); the choices are its Display, Chassis and Glow (CSS variables only); colour still means state
- [0032](0032-cross-engine-orchestration.md) any engine can orchestrate through the app's tools (consult_agent, work_with_session, spawn_agent, wait_for_sessions) behind one host permission box; supersedes 0030's removal of the manager
- [0033](0033-lean-surface-cut.md) the shared board, Schedules, the Skills screen, the issue log and the Queue are removed; Go holds Servers, Usage and Council
- [0034](0034-race-two-agents.md) /race runs one prompt on two agents in two worktrees; one bar compares them, the user merges the winner; nothing is picked or merged automatically
- [0036](0036-secrets-broker.md) saved secrets are granted by name in the app's own box, to the commands the app starts and never to the agent's own process; values are hidden in their output
- [0037](0037-no-embedded-preview.md) no page inside the app: a dev server opens in the browser, Snip brings a picture back
- [0038](0038-fork-look.md) this fork has one fixed calm look in `custom.css`; Display, Chassis and Glow are inert (over 0031, on this fork only); colour still means state
- [0039](0039-calm-chrome.md) this fork sets aside 0023's instrument pieces: sentence-case labels, smooth meters, plain digits, flat keys, no gutter labels
- [0040](0040-calm-conversation.md) this fork's conversation: prompts as bubbles at the right, tool rows without boxes, a raised permission card, one rounded prompt card (amends the look of 0022 and 0026)
- [0041](0041-user-titles.md) a title you or your hook set names the session, above the generated name; an emoji only inside such a title, drawn as the row's swatch
- [0042](0042-rail-and-no-title-row.md) this fork has no title row: menus behind the rail's Menu key, limits as a table in the rail head, swatch-first session rows; pane headers never drag the window (amends 0020 and the row layout of 0004)
- [0043](0043-tabs-in-a-window.md) a window holds several sessions as tabs; focusing a session shows it where it is a tab, else adds it to the focused window; drops add a tab, swap is the band at the bottom (amends 0005)
- [0044](0044-details-now-block.md) Details opens with the Now block (needs you, plan, agents, changes, servers, usage); units, all folded, show only what it does not; collapsed it is a 48px strip of figures (amends 0020)
- [0045](0045-text-tones-by-contrast.md) text inks, sizes and weights on this fork come from measured contrast (APCA floors and a ceiling); `scripts/audit-text.ts` checks them (amends the reply inks of 0040)
- [0046](0046-sidebar-recents-and-projects.md) this fork's sidebar: open sessions and the last closed ones under Recents, the rest in Projects; limits and two keys at the bottom; one activity mark, the Tide; a 56px strip that peeks (amends 0042, 0004, 0020 and 0024)
- [0047](0047-focus-mode-and-quiet-windows.md) only the focused window has a prompt area; focus mode makes that window two thirds and the others summary cards (amends 0005 and 0043)
- [0048](0048-context-meters-per-ai.md) a window's header has a context meter for each AI among its tabs, with a popover for limits and Compact; the prompt strip's context cell is hidden; Continue on another agent opens in the same window (amends 0043, 0047 and 0022)
- [0049](0049-compact-writes-a-handoff-note-first.md) a Compact key asks for a handoff note first and compacts only when that turn ends well, also while the session works; it is the bare /compact where a turn's end is a task's end; nothing is set on Codex (amends 0048 and 0001)
- [0050](0050-skills-key-opens-the-slash-sheet.md) the `/` sheet groups by source and a Skills key opens it to browse; still no Skills screen (amends 0033 and 0046)
- [0051](0051-one-motion-system.md) one set of motion tokens; closing is quicker than opening; nothing moves at launch, while typing or under reduced motion; `scripts/audit-motion.ts` checks it (amends the tab and prompt timing of 0047)
