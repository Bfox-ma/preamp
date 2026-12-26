/*
 * What Details' newer units read and draw (docs/systems/sessions-and-panes.md, Details): the repo now (`useGitInfo`),
 * the project's scripts (`useScripts`), every account's limits (`LimitsUnit`), notes on the session and the project
 * (`NotesUnit`), the file tree with a filter (`FilesUnit`) and your prompts (`OutlineUnit`). Their rows' look and the
 * rack itself are in Details.tsx.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { AccountInfo } from '../../main/accounts';
import type { LanesWire, UserProject, WireState } from '../../main/index';
import type { GitOp, LaneGitInfo } from '../../core/gitinfo';
import type { ProjectScript } from '../../core/scripts';
import type { UserTurn } from '../../core/turns';
import { jumpToTurn, leftOf, meterTone, OPINION_EVENT, resetsPhrase, shortAccount, splitTouched } from './common';
import { FileTree, friendlyError, useUnsaved } from './Files';
import { AccountMark } from './icons';
import { OPEN_USAGE } from './Usage';

// ---------------------------------------------------------------- git

/** The session's repo, read again when its branch, dirty mark, turn or edited files change, when the window comes back,
 *  and after an action here. `on` false (the unit is off): nothing is read. */
export function useGitInfo(s: WireState, edited: number, on: boolean) {
  const [info, setInfo] = useState<LaneGitInfo | null>(null);
  const [op, setOp] = useState<GitOp>();
  const [note, setNote] = useState<{ ok: boolean; note: string }>();
  const seq = useRef(0);
  const lane = useRef(s.laneId);
  lane.current = s.laneId;
  const active = on && !!s.branch;
  const read = useCallback(() => {
    const n = ++seq.current;
    const keep = (x: LaneGitInfo | null) => seq.current === n && setInfo(x);
    window.quill.laneGitInfo(s.laneId).then(keep, () => keep(null));
  }, [s.laneId]);
  useEffect(() => {
    setInfo(null);
    setNote(undefined);
    setOp(undefined);
    return () => void seq.current++;
  }, [s.laneId]);
  useEffect(() => {
    if (!active) return setInfo(null);
    read();
    window.addEventListener('focus', read);
    return () => window.removeEventListener('focus', read);
  }, [active, read, s.root, s.branch, s.dirty, s.busy, edited]);
  // A result is read once, then it goes; a failure stays until the next action.
  useEffect(() => {
    if (!note?.ok) return;
    const t = setTimeout(() => setNote(undefined), 4000);
    return () => clearTimeout(t);
  }, [note]);
  const act = (next: GitOp) => {
    if (op) return;
    const id = s.laneId;
    setOp(next);
    setNote(undefined);
    void window.quill
      .laneGitAction(id, next)
      .catch((e) => ({ ok: false, note: String(e?.message ?? e) }))
      .then((r) => {
        if (lane.current !== id) return;
        setOp(undefined);
        setNote(r);
        read();
      });
  };
  return { info: active ? info : null, op, note, act };
}
/** '\u21912 \u21931' (either part left out at 0); '' when in sync or local. */
export const syncText = (g: LaneGitInfo | null): string => (g ? [g.ahead > 0 && `\u2191${g.ahead}`, g.behind > 0 && `\u2193${g.behind}`].filter(Boolean).join(' ') : '');

// ---------------------------------------------------------------- scripts

const NO_SCRIPTS: ProjectScript[] = [];
/** The project's scripts, read again after each turn (the agent may have added one). */
export function useScripts(s: WireState, on: boolean): ProjectScript[] {
  const [got, setGot] = useState<{ root: string; list: ProjectScript[] }>();
  useEffect(() => {
    if (!on || s.busy) return;
    let live = true;
    const root = s.root;
    window.quill.laneScripts(s.laneId).then((list) => live && setGot({ root, list }), () => {});
    return () => void (live = false);
  }, [s.laneId, s.root, s.busy, on]);
  return on && got?.root === s.root ? got.list : NO_SCRIPTS;
}

// ---------------------------------------------------------------- limits

type Win = { pct: number; resetsAt?: number };
/** A window whose reset has passed says nothing about now. */
const liveWin = (w?: Win) => (w && !(w.resetsAt && w.resetsAt * 1000 <= Date.now()) ? w : undefined);
const untilShort = (sec?: number) => (!sec ? '' : sec * 1000 - Date.now() >= 86_400_000 ? new Date(sec * 1000).toLocaleDateString([], { weekday: 'short' }) : leftOf(sec).split(' ')[0]);
const SEGS = 10;

/** Every signed-in account: its mark, which one this session runs on, the 5-hour window and when it resets. */
export function LimitsUnit({ s, accounts, limits, canAsk }: { s: WireState; accounts: AccountInfo[]; limits: LanesWire['limitsByAccount']; canAsk: boolean }) {
  const mine = s.engine ?? 'claude';
  return (
    <div className="dq">
      {accounts.map((a) => {
        const name = shortAccount(a.label);
        const five = liveWin(limits[a.id]?.five_hour);
        const week = liveWin(limits[a.id]?.seven_day);
        const pct = five && Math.round(five.pct);
        const lit = five ? Math.max(five.pct > 0 ? 1 : 0, Math.round((Math.min(100, five.pct) / 100) * SEGS)) : 0;
        const here = a.id === s.accountId;
        const kind = a.kind ?? 'claude';
        const line = (w: Win | undefined, what: string) => (w ? `${what}: ${Math.round(w.pct)}% used${w.resetsAt ? `, ${resetsPhrase(w.resetsAt)}` : ''}` : `${what}: no reading`);
        return (
          <div key={a.id} className="df-line">
            <button className={`df-row dq-row${here ? ' on' : ''}`} title={`${name}${here ? ' (this session)' : ''}\n${line(five, '5 hours')}\n${line(week, 'Week')}\nOpen Usage`} onClick={() => window.dispatchEvent(new Event(OPEN_USAGE))}>
              <AccountMark kind={kind} color={a.color} size={11} />
              <span className="dq-name">{name}</span>
              <span className={`dq-here${here ? ' on' : ''}`} aria-label={here ? 'This session runs on it' : undefined} />
              <span className={`dq-segs${meterTone(pct)}`} aria-hidden="true">
                {Array.from({ length: SEGS }, (_, i) => (
                  <i key={i} className={i < lit ? (i >= 8 ? 'hot' : i >= 5 ? 'z2' : 'z1') : undefined} />
                ))}
              </span>
              <span className="dq-pct">{pct === undefined ? '-' : `${pct}%`}</span>
              <span className="dq-left">{untilShort(five?.resetsAt)}</span>
            </button>
            {canAsk && kind !== mine && (
              <button className="df-x" title={`${name} reviews the uncommitted changes, read-only; its findings show over the prompt`} onClick={() => window.dispatchEvent(new CustomEvent(OPINION_EVENT, { detail: { laneId: s.laneId, changes: '', by: kind } }))}>
                Ask
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------- notes

const NOTE_MAX = 2000;
const NOTE_KEY = 'quill.sessionNote:';
const noteSubs = new Set<() => void>();
/** Session notes, on this machine: by conversation in localStorage; before a session has one, by its id for as long as
 *  the window lives (session ids start over with each run). */
const noteAt = (st: Storage, id: string) => {
  try {
    return st.getItem(NOTE_KEY + id) ?? '';
  } catch {
    return '';
  }
};
const putNote = (st: Storage, id: string, text: string) => {
  try {
    if (text.trim()) st.setItem(NOTE_KEY + id, text.slice(0, NOTE_MAX));
    else st.removeItem(NOTE_KEY + id);
  } catch {
    /* per-machine convenience only */
  }
  noteSubs.forEach((f) => f());
};

/** Your note on the conversation a session continues (Continue on...), copied to it once: it starts with that note and
 *  goes its own way. Before its first prompt it sits under the session's id, as any note does. */
const carried = new Set<string>();
export function carryNotes(lanes: readonly { id: string; sessionId?: string; noteFrom?: string }[]) {
  for (const l of lanes) {
    if (!l.noteFrom || carried.has(l.id)) continue;
    carried.add(l.id);
    const text = noteAt(localStorage, l.noteFrom);
    const [st, id] = l.sessionId ? [localStorage, l.sessionId] : [sessionStorage, l.id];
    if (text && !noteAt(st, id)) putNote(st, id, text);
  }
}

/** One note field: a quiet '+ Add' while empty, then a field that grows. Saved on leaving it or Ctrl Enter; Esc puts back
 *  what was there. */
function NoteField({ saved, onKeep, add, label, title }: { saved: string; onKeep: (text: string) => void; add: string; label: string; title: string }) {
  const [text, setText] = useState(saved);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const now = useRef({ text, saved, onKeep });
  now.current = { text, saved, onKeep };
  // Changed elsewhere (the project's menu) while you are not typing here.
  useEffect(() => {
    if (document.activeElement !== box.current) setText(saved);
  }, [saved]);
  const keep = () => {
    const { text: t, saved: was, onKeep: put } = now.current;
    if (t.trim() !== was.trim()) put(t);
  };
  // Another session shown while you type: what you wrote is kept.
  useEffect(() => keep, []);
  if (!saved && !text && !open)
    return (
      <button className="df-note-add" onClick={() => setOpen(true)}>
        {add}
      </button>
    );
  return (
    <textarea
      ref={box}
      className="df-note"
      value={text}
      maxLength={NOTE_MAX}
      rows={1}
      autoFocus={open}
      spellCheck={false}
      aria-label={label}
      title={`${title} Saved when you leave it, or Ctrl Enter`}
      onChange={(e) => setText(e.currentTarget.value)}
      onBlur={() => (keep(), setOpen(false))}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          now.current.text = saved;
          setText(saved);
        } else if (!(e.key === 'Enter' && e.ctrlKey)) return e.stopPropagation();
        e.preventDefault();
        e.stopPropagation();
        e.currentTarget.blur();
      }}
    />
  );
}

function SessionNote({ laneId, sessionId }: { laneId: string; sessionId?: string }) {
  const [st, id] = sessionId ? [localStorage, sessionId] : [sessionStorage, laneId];
  const saved = useSyncExternalStore((f) => (noteSubs.add(f), () => void noteSubs.delete(f)), () => noteAt(st, id));
  // Written before the first prompt: it moves to the conversation that began.
  useEffect(() => {
    const early = sessionId && noteAt(sessionStorage, laneId);
    if (!early) return;
    if (!noteAt(localStorage, sessionId)) putNote(localStorage, sessionId, early);
    putNote(sessionStorage, laneId, '');
  }, [laneId, sessionId]);
  return <NoteField saved={saved} onKeep={(t) => putNote(st, id, t)} add="+ Add session note" label="Note on this session" title="Your note on this session, on this machine only." />;
}

export function NotesUnit({ laneId, sessionId, project }: { laneId: string; sessionId?: string; project?: UserProject }) {
  return (
    <>
      <SessionNote key={sessionId ?? laneId} laneId={laneId} sessionId={sessionId} />
      {project && (
        <div className="dn-project">
          <span className="dn-label">Project {'\u00b7'} {project.name}</span>
          <NoteField key={project.id} saved={project.notes ?? ''} onKeep={(t) => window.quill.projectEdit(project.id, { notes: t })} add="+ Add project note" label={`Note on ${project.name}`} title={`Your note on ${project.name}, the same in all its sessions.`} />
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------- files

const HITS = 40;
/** Files whose path holds every word typed; a match in the name comes before one in the folders. */
export function matchFiles(files: readonly string[], q: string): string[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const hits = files.filter((f) => words.every((w) => f.toLowerCase().includes(w)));
  const inName = (f: string) => (words.every((w) => f.slice(f.lastIndexOf('/') + 1).toLowerCase().includes(w)) ? 0 : 1);
  return hits.sort((a, b) => inName(a) - inName(b) || a.length - b.length || (a < b ? -1 : 1));
}

/** The project's files: the rail's tree in a scroller, or what the filter finds. A click opens beside the chat;
 *  Shift+click (or @ on a found file) puts the path in the prompt. */
export const FilesUnit = React.memo(function FilesUnit({ laneId, root, touched, busy, onOpen, onMention }: { laneId: string; root: string; touched: string[]; busy: boolean; onOpen: (rel: string) => void; onMention: (rel: string) => void }) {
  const [q, setQ] = useState('');
  const [files, setFiles] = useState<string[]>();
  const [error, setError] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    if (!busy) setRefresh((n) => n + 1);
  }, [busy]);
  const editedSet = useMemo(() => new Set(splitTouched(touched, root)[0].map((p) => p.toLowerCase())), [touched, root]);
  const unsavedList = useUnsaved(laneId);
  const unsavedSet = useMemo(() => new Set(unsavedList.map((p) => p.toLowerCase())), [unsavedList]);
  const typing = !!q.trim();
  useEffect(() => {
    if (!typing) return;
    let on = true;
    window.quill.listFiles(laneId).then((x) => on && setFiles(x), () => on && setFiles([]));
    return () => void (on = false);
  }, [typing, laneId, root, refresh]);
  const hits = useMemo(() => (typing && files ? matchFiles(files, q) : []), [typing, files, q]);
  const go = (rel: string, mention: boolean) => (mention ? onMention(rel) : onOpen(rel));
  return (
    <div className="dfl">
      <input
        className="dfl-q"
        value={q}
        placeholder="Filter files..."
        aria-label="Filter files"
        spellCheck={false}
        onChange={(e) => setQ(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && q) setQ('');
          else if (e.key === 'Enter' && hits[0]) go(hits[0], e.shiftKey);
          else if (e.key === 'Escape') return;
          else return e.stopPropagation();
          e.preventDefault();
          e.stopPropagation();
        }}
      />
      <div className="dfl-list">
        {typing ? (
          !files ? null : !hits.length ? (
            <div className="dfl-none">No file matches</div>
          ) : (
            <>
              {hits.slice(0, HITS).map((f) => {
                const cut = f.lastIndexOf('/') + 1;
                return (
                  <div key={f} className="df-line">
                    <button className="df-row" title={`${f}\nOpen beside the chat; Shift+click puts it in the prompt`} onClick={(e) => go(f, e.shiftKey)} onKeyDown={(e) => e.key === '@' && (e.preventDefault(), e.stopPropagation(), onMention(f))}>
                      <span className="df-main mono">{f.slice(cut)} <span className="dim">{f.slice(0, cut)}</span></span>
                    </button>
                    <button className="df-x" aria-label={`Put ${f} in the prompt`} title="Put it in the prompt" onClick={() => onMention(f)}>@</button>
                  </div>
                );
              })}
              {hits.length > HITS && <div className="dfl-none">{hits.length - HITS} more: type more of the name</div>}
            </>
          )
        ) : error ? (
          <div className="dfl-none">Can't read the folder: {friendlyError(error)}. <button className="link" onClick={() => setRefresh((n) => n + 1)}>Retry</button></div>
        ) : null}
        {/* Kept while the filter shows, so its open folders and scroll stay. */}
        <div hidden={typing}>
          <FileTree key={`${laneId}:${root}`} laneId={laneId} refresh={refresh} edited={editedSet} unsaved={unsavedSet} changedOnly={false} onOpen={onOpen} onMention={onMention} onRootError={setError} />
        </div>
      </div>
    </div>
  );
});

// ---------------------------------------------------------------- outline

/** Your prompts, the latest in view: a click takes the chat there. */
export function OutlineUnit({ laneId, turns }: { laneId: string; turns: UserTurn[] }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [laneId, turns.length]);
  return (
    <div className="dol" ref={box}>
      {turns.map((t) => (
        <button key={t.eid} className="df-row dol-row" title={`${t.text}${t.files ? `\n${t.files} ${t.files === 1 ? 'file' : 'files'} changed` : ''}${t.error ? '\nAn error came up' : ''}\nGo to it in the chat`} onClick={() => jumpToTurn(laneId, t.eid)}>
          <span className="dol-n">{t.n}</span>
          <span className="df-main">{t.text || 'Picture'}</span>
          {t.error && <span className="hf-lamp error" role="img" aria-label="Error" />}
          {t.files > 0 && <span className="dol-files">{t.files}</span>}
        </button>
      ))}
    </div>
  );
}
