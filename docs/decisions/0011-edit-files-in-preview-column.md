# 0011. Files are edited in the preview column, with CodeMirror, kept small

Status: Accepted (2026-11-14)

## Context
The user chose in-app editing over "Open in VS Code". Claude may edit the same file at any time.

## Decision
Edit in the preview column beside the chat with CodeMirror 6 (lighter than Monaco, themeable to
graphite). Save never silently overwrites a file that changed on disk; with no unsaved edits the
preview reloads quietly. A save counts as this session's edit (Changes, tree dots, overlaps).
Unsaved edits survive switching files without a prompt and are marked in the tree, Changes and the
session card; only closing a session or the app asks (Save all / Discard / Cancel).

## Consequences
- Rules out autocomplete, a minimap, tabs of open files and an IDE-style workspace.
- Implementation: [files-and-editor](../systems/files-and-editor.md).
