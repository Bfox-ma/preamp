# 0046. The sidebar is Recents and Projects

Status: Accepted (2026-12-26). On this fork only, amends the rail of [0042](0042-rail-and-no-title-row.md), the order and rows of [0004](0004-flat-session-list.md), the strip's width in [0020](0020-rail-strip-and-details-column.md), and the mark of [0024](0024-fine-wave-status-mark.md) everywhere but the window title.

## Context

The left column opened with a table of limits, then a banner, then sessions grouped by project with a second line, marks and hover keys, then seven keys at
the foot. The user disliked it open and collapsed, asked for a "recents" section and something better than the dotted wave, and approved a mockup.
A session you closed was only reachable from a blank session's start screen or `/resume`.

## Decision

**Recents**: every open session, the newest on top, then the four you had last (by the later of its last turn and the moment its session closed), then "N earlier", which lists ten more there with each press. A click on a
closed one opens it as a tab of the window you are in. **Projects** below: your projects as folders, closed until you open them, each with the rest of its closed
conversations by date; those in no project are under Unsorted. Nothing is listed twice: a conversation is in Recents or in its project.

- **Order**: nothing moves when a state changes (0004 stands). A new session goes on top, you drag the open ones, pinned ones come first. Ctrl+1-9, Ctrl+Tab, Ctrl+J and the strip follow it.
- **Row**: 32px, one line: the title's emoji, else the tab colour as a small square, else a quiet dot; the name; at the end only a state that says something (working, needs you, finished
  and unread, stopped, at a limit). A session that needs you has the one second line there is, its ask. Everything else is in the hover card and the right-click menu. Round and coloured is a state, at the end; a colour you picked is square, at the start.
- **A short window** gives up closed rows, never open ones: 4, then 2, then none. While the projects are below what shows, their heading stands under the list, in room of its own.
- **One activity mark**, the Tide: one whole wavelength in two tones, pale blue on the crest and lavender in the trough. It replaces the braille wave in the sidebar, the tabs, the working
  line, the Changes record and named sessions. The window title keeps the braille wave: it can hold only text.
- **Limits** are at the bottom, a line per AI with the highest reading of its accounts; a click opens a card with a line for every account; pace, time left and session counts are behind its Details. They are looked at now and then, the sessions all the time.
- **Foot**: Layout and More. More is the menu list with Files, Servers, Team, Commands and Settings on top; the count of running dev servers is beside Servers in it, and the key has a rose dot only when one crashed.
- **Collapsed**, 56px: the emoji or a letter per session, its state at the corner, and a yellow edge where one that needs you is scrolled out of view. Resting the pointer on it for 180 ms lays the open sidebar over the windows, which do not move.
- **Names and close times** are kept when a session closes (`closed-names.json`), so a closed session keeps the name you knew it by and its place.
- **A conversation runs on its own agent** when reopened, whatever the session you were in runs on; that one's account is used only when it is one of the same agent's.

## Consequences

- Given up: every account's figures always in view, the keys on a row (Split, Close, Retry), the Flat / Projects views, the Recent, Status and Name sorts, a line saying what each session does, the needs-you
  banner (Ctrl+J, the row and the tab say it), a project's open sessions as one group, and its colour in the sidebar. Stored picks for these are ignored, not deleted.
- An existing list turns upside down once: new sessions used to go to the end.
- Codex's and Antigravity's closed conversations take a moment: listing them starts their agents. They are read after Claude's, and again only when one of theirs closed or ten minutes passed at the next change.
- A demo or screenshot run never lists this PC's conversations.
- Do not sort the open sessions by state or activity, and do not add a second kind of moving mark.
