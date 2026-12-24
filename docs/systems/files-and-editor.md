# Files and editor

The file tree in the rail, the preview column beside the chat, in-app editing, and the Changes
tab (ADR 0011, 0013, 0017).

## Layout

- The rail (`Rail`) splits into `RailSessions` (top) and `RailFiles` (a recessed well at the foot,
  2/5 of the rail by default) with a draggable divider, remembered in localStorage (`RAIL_FILES_KEY`);
  Ctrl+Shift+E shows or hides the file half. When the rail is a strip (ADR 0020) the same tree opens
  over the panes instead (`FilesOverlay`, Ctrl+Shift+E or the strip's folder button).
- Tree rows: folders have only their arrow; files get a monochrome type mark (`FileMark`: a short tag like `TS`,
  `{}`, `#`, or a line icon for images, archives and git files, else a plain file). Indent guides draw 1px per
  folder level, the selected file's folder lit (`.ft-guide`).
- `RailFiles` shows `FileTree` for the active pane's session root, with a "changed" (changed only) filter
  (files Claude edited plus files with unsaved edits; its count is the union). Folders open lazily (`listDir` channel) and are remembered per session; edited files get a dot,
  unsaved ones a bright dot.
- Clicking a file opens `FilePreview` in the pane's preview column (`.fpcol`, width remembered via
  `FPCOL_KEY`), beside the chat. Double-click or drag (`FILE_DRAG`) into the prompt adds `@file`.
- Pane tabs are Chat and Changes only (`TAB_ORDER`). Changes is the session's record (`RecordColumn`,
  below) on the left and the selected file's diff on the right; the files this session touched sit under
  the record's Now card with git diffs (`diffFile`, `changeStats` channels), and the selected file's Diff
  is the review below. The preview column's own Diff view stays the plain `parseDiff()` / `DiffRows` list.

## The session's record (design G1)

The Changes tab's left column (`RecordColumn` in `Record.tsx`, data in `src/main/record.ts`): what
this session built, what you decided and where the direction changed, grouped under milestones.

- Display: commits, decisions, changes of direction (TURNS), milestones. Now: not committed yet,
  the changed files, Commit (asks
  the session to commit). Then the timeline, newest milestone first, each under a mono rule; the live
  one rolls the wave while the session works.
- Decisions (white diamonds) carry your words and what was turned down; changes of direction (amber)
  what was dropped; commits (dots) their hash and file count.
- Where it comes from: commits are added automatically after each turn (`scheduleRecord` in main), read
  from the session's own `git commit` calls (`commitOf`: git's `[branch hash]` line), never guessed from
  the log; no model runs. Milestones, decisions and changes of direction come only from Read this
  conversation (the per-turn Haiku pass was removed 2026-12-21, ADR 0030).
- Sessions older than the record: Read this conversation (`readRecord` channel, `readWholeRecord`)
  runs the same questions over the whole transcript in stretches of 8 turns (`backfillPrompt`).
- Kept per conversation id in `%APPDATA%/quill/record.json` (not in demo runs); `record` push on change.

## Changes review (per-hunk Revert / Accept)

`FilePreview` with `review` (only the Changes tab passes it) draws a `kind: 'diff'` file through
`ChangesReview`: `parseHunks()` splits git's diff into `DiffHunk`s, each with a header (Hunk n of
N, lines, the function git names), Revert hunk and Accept, and the unchanged lines between hunks
fold to '... n unchanged lines'. New, deleted and binary files keep the plain list (no Revert).

- Layout: Unified (`CliDiff`, the chat's diff look) or Side by side (`SideDiff` in `Prompts.tsx`:
  last commit left, disk right, removed / added runs paired row by row with hatched filler, the
  CLI's word marks). Remembered per machine (`LAYOUT_KEY`, default side by side); below
  `SPLIT_MIN_PX` of width it shows unified and the switch says why.
- Accept marks a hunk reviewed (dimmed, 'Accepted'); UI state only, nothing is written or sent.
- Comment opens a small input under the hunk (`CommentInput`: Enter adds, Shift+Enter a new line, Esc cancels). Comments
  collect per session in `diffComments.ts` (`addComment()`, `commentsOf()`), this window only; one whose hunk has
  changed since moves to the top of its file. The file list shows how many wait (`CommentsBar` in `Pane.tsx`) with
  Send to session (one message from `formatComments()`: `file:start-end`, the words, the changed lines; then the Chat
  tab) and Clear. Send is off while a box waits for an answer.
- Revert hunk calls `revertHunk` with the hunk's new-side lines (`expect`), its last-commit lines
  (`put`), where they start (`hunkAt()`) and the hash `diffFile` read the file at (`FileDiff.hash`,
  '' when the file changed during the diff). Main refuses in demo / snapshot runs, in a followed
  session (ADR 0012) and after a root move, then `replaceLines()` refuses unless the file still
  has that hash and those lines. The renderer refuses while the file has unsaved edits. Either way
  the diff is re-read.
- A revert tells the session through `Session.tellClaude()` (note text built in `ChangesReview`,
  'User reverted lines A-B of the file back to the last commit's text (hunk n of N in the diff)'):
  while Claude works it goes into the running turn at its next step (priority 'next', not a
  steer); while idle it is held and rides ahead of your next prompt (not a slash command) as a
  self-closing `<user-action note="..."/>` tag, which `cleanPrompt()` drops on read-back. Either way
  an info line in the transcript says so.
- A reverted hunk stays in the list (dimmed, amber header with the note) with Undo revert, which
  writes the new lines back only over the hash the revert left; an undo first takes back a note still
  held (`Session.dropNote()`), else tells Claude about the undo. Review state (accepted, reverted)
  lives in the renderer's `reviews` map per session + file for the window's life; a reverted hunk
  that shows up again in a newer diff drops its record.

## Follow edits

A toggle in the preview header that reads 'Following edits' (lit dot) when on and 'Follow edits'
when off (Ctrl+Shift+F). Off by default; the last choice is remembered per machine (`FOLLOW_KEY`),
and a pane's own toggle wins while the app runs. Off means off: the column stays on the file you
chose and never opens by itself. While on, each finished Edit / MultiEdit / Write / NotebookEdit in the session,
including sub-agents' and a followed terminal conversation's, opens that file in the column (opening
the column if it was closed) and shows the change landing: new lines fade in green, removed lines
flash red and fade out, then the highlight clears (`FLASH_MS`). With reduced motion the highlight is
static and clears on the same timer.

1. `Session.settleCall()` records `State.lastEdit` (seq, absolute file, landing time, the result's
   hunks). The seq comes from a private counter (`editSeq`) that `reset()` / `load()` never
   restart, so a pane's last-seen seq stays valid after /clear. A read-back transcript's edits carry
   their old timestamps, so `Pane` ignores edits older than `FRESH_EDIT_MS` and the one already
   there when it mounts.
2. `Pane` sets the column's file (closing an open walkthrough) and hands `FilePreview` an
   `EditFlash`; `FilePreview` re-reads the file, swaps it in and calls `EditorApi.flash()`, which
   builds the decorations from the hunks' new side (`flashDecos()`). The flash is one-shot:
   `onFlashed` clears it in `Pane`, so a later remount (reopen, a line link, the walkthrough
   closing) never replays it.
3. Unsaved edits in that file are never replaced: the change shows as a line in the notes row and
   the Changed-on-disk bar offers Reload / Compare.
4. When the column's file has unsaved edits and Claude edits another file, the column stays (a
   switch would remount the editor and lose cursor and undo); a toast names the edit instead.
5. Under the header, 'Followed: a → b' names the last files it switched between (`followTrail`).

### Change gutter

The editor has a bar beside the line numbers (`changeGutter` in `Editor.tsx`, mapped through edits):
green for lines this turn's edits wrote, grey for the rest of what changed since the last commit
(the diff's added lines; a new file is all changed), with a legend under the editor. `Pane` keeps
this turn's edits per file (`turnEdits`, every fresh `lastEdit`, following or not; cleared when a
turn starts) and `turnLines()` replays their hunks so earlier edits' lines shift with later ones.
Removed lines get no mark. It shows wherever the editor shows the file, following or not.

## Walkthrough

Claude drives the column through the app's in-process MCP server (`walkServer()` in
`src/core/walkthrough.ts`, named from `APP_NAME` as `WALK_SERVER`), added to every app-run session.
Its one tool, `show_code` (file, start_line, end_line, note, optional step / total_steps / title),
opens a file inside the session folder, highlights the range and shows the note. One call per step;
step 1 starts a new walkthrough. Steps keep Claude's own number (`WalkStep.n`), so a step that
failed validation leaves a gap instead of shifting the rest. A call without a step number is a single
view: over a walkthrough it shows in `Walkthrough.single` without discarding the steps (Prev / Next
or "Back to step n" return to them); with no walkthrough it stands alone. It is display only, so
`askPermission()` allows it without a box. Followed sessions run no Claude process, so they never
get it.

- `Session.showStep()` keeps `State.walkthrough` (steps, step on screen, single view, open). Prev /
  Next (Alt+[ / Alt+]) and the close X go to main (`walkTo`, `walkClose`); Claude is not told.
- Opening a file yourself (a tree click, a reply's file link, a flagged instruction file) or a
  follow-edits switch closes the walkthrough, so the column shows that file; Claude's next
  `show_code` reopens it.
- While a walkthrough is open, a typed prompt goes to Claude with a self-closing
  `<walkthrough-step .../>` tag naming the step on screen (`walkContext()`, Claude's step number),
  so "why?" has a subject; `cleanPrompt()` drops it on read-back. Slash commands, scheduled runs and
  automatic continues never carry it (Claude Code would read `/compact` behind a tag as plain text).
- The column shows the step header (`.wt-box`: Step n of N, Prev / Next, the note under `⎿`) above
  `FilePreview`, which marks the range with `EditorApi.mark()`.
- `/walkthrough` and `/walkthrough review` are prompts (`walkthroughPrompt()`); see
  [commands](commands.md).

## File access (main)

All file IPC (including `revertHunk` / `replaceLines()`) is confined to the session's project root by `insideRoot()` in
`src/main/files.ts`, which resolves real paths, so junctions or symlinks pointing out are
refused. `readView()` returns text, hash, line ending (`eolOf()`) and BOM, capped at
`MAX_PREVIEW`; binary files are detected. A whole file that is not valid UTF-8 comes back as
`encoding: 'other'` (decoded as Latin-1 for display) and opens read-only, like files over 1 MB:
saving UTF-8 over it would rewrite every non-ASCII byte. `saveText()` refuses such a file with
`encoding` even when forced. `listDir` hides `HIDDEN` names everywhere and
`HIDDEN_TOP` (`out`, `build`) at the top level only.

## Editing and saving

1. `CodeEditor` (CodeMirror 6, `graphite` theme, language from `langFor()`) edits in the preview.
   Soft wrap with a hanging indent follows the app-wide setting (`followWrap()`, Alt+Z).
2. Unsaved text lives in the renderer's `unsaved` map keyed by session + path, so switching files
   keeps it without a prompt. `useUnsaved()` feeds the tree, Changes and session-card marks. Kept
   edits stay marked until an editor loads them: a preview unmounted before its read, or a file now
   binary, over 1 MB or not UTF-8, leaves them kept (and the close prompts still ask). A file
   deleted while its edits were kept opens on them with the Deleted-on-disk bar (Keep mine writes
   it again). If the file on disk turns binary / over 1 MB under open edits, the editor stays so the
   text can be copied out, and saving is refused.
3. The session root can move (a session started in a parent folder follows the project Claude
   works in). `Pane` closes the column when it does, unless there are unsaved edits; a
   `FilePreview` stays pinned to the folder it opened in (no re-reads after the move), and every
   save sends that folder (`root` in the write's options; kept edits remember it too). Main refuses
   a save whose folder is no longer the session's root with `moved`.
4. Ctrl+S calls `saveText()` with the hash the editor loaded. If the file on disk changed, it
   refuses with `changed` and the disk view; the preview shows the Changed-on-disk bar with
   Compare (`CompareView`, disk vs mine), Keep mine (save with `force`) and Reload. Line endings and
   BOM are kept; the write is in place (no rename) so links and attributes survive.
5. With no unsaved edits, a disk change reloads quietly (`watchPath()` → `fileChanged` event).
6. A successful save marks the file as touched by this session (`Session.markTouched()`), so it
   shows in Changes and overlap warnings.
7. Closing a session or the app with unsaved edits asks Save all / Discard / Cancel
   (`unsavedIn()`, `saveAllUnsaved()`, `discardAllUnsaved()`; the app close goes through
   `onCloseRequest` / `closeApp`). For a session that is still working, Discard waits for the
   "Stop and close?" answer (`pendingDiscard`, applied in `doClose`); Cancel there keeps the edits.
8. In the editor, Ctrl+T, Ctrl+O and Ctrl+Shift+S are swallowed (Ctrl+Shift+S says Ctrl+S saves)
   instead of opening a session or expanding the transcript.

## Key symbols
- `src/main/files.ts`: `insideRoot()`, `readView()`, `saveText()`, `replaceLines()`, `watchPath()`, `FileView`, `SaveResult`, `ReplaceResult`, `MAX_PREVIEW`, `hashOf()`, `eolOf()`
- `src/main/wire.ts` (Changes): `FileDiff`, `RevertRequest`, `RevertResult`
- `src/renderer/src/Files.tsx` (Changes): `ChangesReview`, `parseHunks()`, `DiffHunk`, `hunkAt()`, `reviews`, `seedReverted()`, `LAYOUT_KEY`, `SPLIT_MIN_PX`, `turnLines()`, `TurnEdit`
- `src/renderer/src/Prompts.tsx`: `SideDiff`, `CliDiff`
- `src/core/session.ts`: `tellClaude()`, `dropNote()`
- `src/renderer/src/Editor.tsx` (change gutter): `changeGutter`, `ChangeLines`
- `src/main/ipc-files.ts`: `HIDDEN`, `HIDDEN_TOP`, `inside`
- `src/main/ipc-session.ts`: `listProjectFiles()`
- `src/renderer/src/Files.tsx`: `FileTree`, `FilePreview`, `parseDiff()`, `DiffRows`, `useUnsaved()`, `unsavedIn()`, `saveAllUnsaved()`, `discardAllUnsaved()`, `seedUnsaved()`, `FILE_DRAG`, `humanSize()`
- `src/renderer/src/Editor.tsx`: `CodeEditor`, `CompareView`, `EditorApi`, `graphite`, `hangingIndent`, `langFor()`, `followWrap()`, `flashDecos()`, `FLASH_MS`
- `src/renderer/src/Files.tsx` (follow edits): `EditFlash`, `flashSummary()`
- `src/renderer/src/Pane.tsx` (column): `relInside()`, `FRESH_EDIT_MS`, `FOLLOW_KEY`, `PaneApi`
- `src/core/walkthrough.ts`: `walkServer()`, `addStep()`, `shownStep()`, `walkCount()`, `walkthroughPrompt()`, `walkContext()`, `Walkthrough`, `WalkStep`
- `src/core/session.ts`: `showStep()`, `walkTo()`, `closeWalkthrough()`
- `src/core/state.ts`: `LastEdit`
- `src/renderer/src/Pane.tsx`: `TAB_ORDER`
- `src/renderer/src/SessionList.tsx`: `Rail`, `RailFiles`, `RailSessions`
- `src/renderer/src/ui.tsx`: `getWrap()`, `setWrap()`, `onWrap()`

## Traps
- Never write a file without the expected hash unless the user chose Keep mine. Revert hunk has no
  Keep mine: a stale diff is re-read, never forced.
- Never key the preview by root or re-read after a root move: the same rel is another project's file.
- New file IPC must go through `insideRoot()`; never trust a renderer path.
- Read-only views (previews, diffs, code blocks) wrap with `pre-wrap`; `.wrap-off` on the root
  element turns it off. The editor uses `EditorView.lineWrapping` instead.
- Not an IDE: no autocomplete, minimap or open-file tabs (ADR 0011).

## Verify
- `npx tsx scripts/check-files.ts` (confinement incl. a junction, CRLF/LF/BOM, changed-on-disk
  refusal, Keep mine, deleted file, binary and non-UTF-8 refusal, Revert hunk and its undo, watcher).
- `bash scripts/shots.sh <dir> files files-narrow changes changes-revert changes-unified walkthrough follow-edits`
  (the Reach demo folder is a git repo whose last commit has older copy, so Changes and the gutter
  have a real diff).
- `show_code` against the real SDK: a Haiku session in a temp folder asked for a 2-step walkthrough
  should call it twice with valid ranges and fill `State.walkthrough`.

## Memory files open in the app
Memory files (/memory, Details' Edit memory rows) always open in the preview column, never an outside editor:
inside the project by their relative path; elsewhere (your `~/.claude/CLAUDE.md`, auto memory) by absolute path.
Main allows an absolute path only when it is exactly one of the session's memory `.md` files (`insideOrMemory()`
in `src/main/ipc-files.ts`, used by readFile, writeFile and watchFile; `memoryCandidates()` in `src/main/ipc-settings.ts` is the list, checked to exist
per call; `memoryFiles()` is the existing ones, cached 10 s). Details sends
`MEMORY_EVENT` (`openMemoryIn()`) to the pane, whose `openMemoryFile` opens it. The auto-memory folder (not a
file) still opens in Explorer.

## Files outside the folder in the Changes tab
Files Claude edits outside the session's folder (scratch scripts, memory files) list under the project's in the
Changes tab, under OUTSIDE THE PROJECT (`OutsideChanges.tsx`, design W4 + All changes, 2026-11-25). They are
grouped by folder, each group named by what it is (`Memory`, `Claude settings`, `Scratch`, `Elsewhere`) with its
real folder beside it; a row gives the name, new / edited, lines in and out, and why: Claude's words before its
latest edit, first sentence. Selecting one shows each Edit / Write as a diff (at most 8 edits, 400 lines each).
These come from main's `outsideChanges` IPC, which reads the session's transcript for Edit / Write / MultiEdit
calls on those paths, so they cover this conversation only (not a sub-agent's or a shell's changes; the panel says
so). Open hands the path to `openPathFromChat` (the default app, or Explorer for scripts). Details' Work section
shows them as one row that opens the tab on the first of them.

