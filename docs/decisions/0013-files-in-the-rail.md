# 0013. Files live in the rail; the Files tab is gone

Status: Accepted (2026-11-14)

## Context
A Files tab hid the chat while browsing. The user wanted the tree and the chat visible together.

## Decision
The left rail splits into Sessions (top) and the active pane's file tree (bottom) with a draggable
divider (remembered); Ctrl+Shift+E shows or hides the file half. Clicking a file opens a closable
preview column beside the chat. Pane tabs are only Chat and Changes.

## Consequences
- Do not reintroduce a Files tab; `TAB_ORDER` in `src/renderer/src/Pane.tsx` is deliberate.
- Double-click or drag a file into the prompt adds `@file`.
- Implementation: [files-and-editor](../systems/files-and-editor.md).

## Amendment (2026-11-15): the tree folds behind one row at the rail's foot
Part of the left-rail redesign the user approved on 2026-11-15. The rail's foot has a `Files · <project>`
row (with the count of files the session changed) that shows or hides the same file tree under the session
list; Ctrl+Shift+E still does the same, and the divider still sizes it. The tree is closed by default (the
choice is remembered per machine). The tree, the preview column and the no-Files-tab rule are unchanged.
