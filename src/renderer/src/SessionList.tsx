import { createPortal } from 'react-dom';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FileTree, friendlyError, useUnsaved } from './Files';
import { Ico } from './icons';
import { SessionMenu, type SessionMenuStage } from './SessionMenu';
import type { LaneSummary } from '../../main/index';
import { base, splitTouched, noProject } from './common';

/*
 * What the sidebar (Sidebar.tsx), the window tabs and `App` share about a session's row: its events, its drag, its
 * menu, its swatch. Also the sidebar's file tree (`RailFiles`, `FilesOverlay`). docs/systems/sessions-and-panes.md.
 */

/** What a screen reader hears for each state (matches what the card shows). */
export const STATE_WORD: Record<LaneSummary['status'], string> = { waiting: 'needs you', working: 'working', done: 'finished', error: 'stopped with an error', idle: 'new' };

/** F2 from anywhere renames the focused session: the key handler asks the card by id. */
export const RENAME_EVENT = 'quill:rename';
/** The session being dragged from the list, since dragover cannot read the drag's data. */
export let draggedId = '';

/** One open session menu (a sidebar row or strip tile): where it opened, and the element focus goes back to. */
export function useSessionMenu() {
  const [m, setM] = useState<{ id: string; at: { x: number; y: number }; stage: SessionMenuStage } | null>(null);
  const origin = useRef<HTMLElement | null>(null);
  const open = useCallback((id: string, at: { x: number; y: number }, from: HTMLElement | null, stage: SessionMenuStage = 'menu') => {
    origin.current = from;
    setM({ id, at, stage });
  }, []);
  const close = useCallback((refocus: boolean) => {
    setM(null);
    if (refocus) origin.current?.focus({ preventScroll: true });
  }, []);
  const render = (l: LaneSummary | undefined, rename: (l: LaneSummary) => void, onScreen?: boolean) =>
    m && l && l.id === m.id
      ? createPortal(
          <SessionMenu
            key={m.id}
            l={l}
            at={m.at}
            stage={m.stage}
            onScreen={onScreen}
            onClose={close}
            onRename={() => {
              close(false);
              setTimeout(() => rename(l), 0);
            }}
          />,
          document.body,
        )
      : null;
  return { openId: m?.id, open, render };
}

/** What leads a session's row and its tab: its title's emoji, else its tab colour, else a plain mark. */
export const Swatch = ({ l }: { l: LaneSummary }) => (
  <span className="rl-swatch" aria-hidden="true">
    {l.swatch ?? (l.color ? <i /> : <Ico n="chat" />)}
  </span>
);
/** Collapse or expand the rail from inside it (App listens). */
export const RAIL_TOGGLE_EVENT = 'quill:rail-toggle';
/** A session dragged from the sidebar, the strip or a window's tabs. */
export const sessionDrag = (id: string) => ({
  onDragStart: (e: React.DragEvent) => {
    e.dataTransfer.setData('text/x-quill-session', id);
    e.dataTransfer.effectAllowed = 'move';
    draggedId = id;
    document.body.classList.add('dragging-session');
  },
  onDragEnd: endSessionDrag,
});
/** The drop calls it too: a tab that moved is gone from the page, and its dragend with it. */
export function endSessionDrag() {
  draggedId = '';
  document.body.classList.remove('dragging-session');
}

/** Open a project's menu in the rail ({ id, x, y }): after New project, and from the start screen. */
export const PROJECT_MENU_EVENT = 'quill:projectMenu';
/** Ctrl P (or the strip, which expands first): focus the rail's filter box. */
export const RAIL_FILTER_EVENT = 'quill:railFilter';
/** Strip mode's file tree: over the panes beside the strip; Esc, a click outside or opening a file closes it. */
export function FilesOverlay({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    box.current?.focus({ preventScroll: true });
    const away = (e: PointerEvent) => {
      const t = e.target as HTMLElement | null;
      if (box.current && t && !box.current.contains(t) && !t.closest('.rl-menu, .mbar')) closeRef.current();
    };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, []);
  return (
    <div
      className="rail-overlay"
      ref={box}
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
      }}
    >
      {children}
    </div>
  );
}

/**
 * The active pane's project files in the rail: edited ones dotted, click to preview beside the chat. Takes only
 * the state fields it reads (not the whole state, which changes on every push while a session streams).
 */
export const RailFiles = React.memo(function RailFiles({ laneId, root, touched, busy, selected, onOpen, onMention }: { laneId: string; root: string; touched: string[]; busy: boolean; selected?: string; onOpen: (rel: string) => void; onMention: (rel: string) => void }) {
  const s = { laneId, root, touched, busy };
  const [changedOnly, setChangedOnly] = useState(false);
  const [rootError, setRootError] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  // Re-read after each turn (the agent may have added or removed files).
  useEffect(() => {
    if (!s.busy) setRefresh((n) => n + 1);
  }, [s.busy]);
  const [edited] = useMemo(() => splitTouched(s.touched, s.root), [s.touched, s.root]);
  const editedSet = useMemo(() => new Set(edited.map((p) => p.toLowerCase())), [edited]);
  const unsavedList = useUnsaved(s.laneId);
  const unsavedSet = useMemo(() => new Set(unsavedList.map((p) => p.toLowerCase())), [unsavedList]);
  // changed only: Claude's edits and yours not yet saved (the filter is how you find unfinished work).
  const changedCount = useMemo(() => new Set([...editedSet, ...unsavedSet]).size, [editedSet, unsavedSet]);
  const blank = noProject(s.root);
  return (
    <section className="rail-files" aria-label="Files">
      <div className="rail-files-head">
        <span className="lbl">Files</span>
        <span className="rail-files-name ellipsis" title={s.root}>{blank ? 'No project' : base(s.root)}</span>
        {!blank && (
          <button
            className={`rail-files-toggle${changedOnly ? ' on' : ''}`}
            aria-pressed={changedOnly}
            onClick={() => setChangedOnly((v) => !v)}
            title="Show only the files edited in this session or with unsaved changes"
          >
            changed{changedCount > 0 && <span className="rail-files-count"> {changedCount}</span>}
          </button>
        )}
      </div>
      <div className="rail-files-body">
        {blank ? (
          <div className="rail-files-note">Pick a project to see its files.</div>
        ) : rootError ? (
          <div className="rail-files-note">
            {/ENOENT/.test(rootError) ? `${base(s.root)} no longer exists.` : `Can't read ${base(s.root)}: ${friendlyError(rootError)}.`}{' '}
            <button className="link" onClick={() => setRefresh((n) => n + 1)}>Retry</button>
          </div>
        ) : null}
        {!blank && (
          <FileTree
            key={`${s.laneId}:${s.root}`}
            laneId={s.laneId}
            refresh={refresh}
            edited={editedSet}
            unsaved={unsavedSet}
            selected={selected}
            changedOnly={changedOnly}
            onOpen={onOpen}
            onMention={onMention}
            onRootError={setRootError}
          />
        )}
      </div>
    </section>
  );
});
