import React, { useEffect, useMemo, useState } from 'react';
import { tilde } from './common';
import type { OutsideChange } from '../../main/index';

/*
 * The Changes tab's files outside the session's folder (design W4 + All changes, docs/systems/files-and-editor.md):
 * grouped by where they live (Memory, Scratch, Claude settings, Elsewhere) under their real folder, each with new /
 * edited, lines in and out and why (Claude's words before the edit); the selected one shows its edits as a diff.
 * The edits come from the session's transcript (main's outsideChanges), so they cover this conversation only.
 */

/** view.change for a file outside the folder: the prefix keeps it apart from the project's relative paths. */
export const OUTSIDE = 'outside:';

const norm = (p: string) => p.replace(/\\/g, '/');
const dirOf = (p: string) => norm(p).replace(/\/[^/]*$/, '');
const nameOf = (p: string) => norm(p).split('/').pop() ?? p;
/** What a folder is, in words. */
function placeOf(p: string): string {
  const x = norm(p).toLowerCase();
  if (x.includes('/.claude/') && x.includes('/memory/')) return 'Memory';
  if (x.includes('/.claude/')) return 'Claude settings';
  if (/\/(temp|tmp)\//.test(x) || x.includes('scratchpad')) return 'Scratch';
  return 'Elsewhere';
}

/** The outside files' changes, fetched when the Changes tab shows and again after each turn. */
export function useOutsideChanges(laneId: string, paths: string[], on: boolean, busy: boolean) {
  const [list, setList] = useState<OutsideChange[]>([]);
  const key = paths.join('\n');
  useEffect(() => {
    if (!on || !paths.length) return;
    let live = true;
    window.quill.outsideChanges(laneId, paths).then((r) => live && setList(r), () => {});
    return () => {
      live = false;
    };
  }, [laneId, key, on, busy]);
  return list;
}

/** The list: a group per folder, labelled by what it is. */
export function OutsideList({ list, paths, home, sel, onSel }: { list: OutsideChange[]; paths: string[]; home: string; sel?: string; onSel: (p: string) => void }) {
  const groups = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const p of paths) {
      const d = dirOf(p);
      m.set(d, [...(m.get(d) ?? []), p]);
    }
    return [...m.entries()];
  }, [paths.join('\n')]);
  const by = useMemo(() => new Map(list.map((c) => [norm(c.path).toLowerCase(), c])), [list]);
  return (
    <div className="oc-list">
      {groups.map(([dir, ps]) => (
        <section key={dir} className="oc-group" aria-label={`${placeOf(ps[0])}: ${dir}`}>
          <div className="oc-gh" title={dir}>
            <span className="hf-label">{placeOf(ps[0])}</span>
            <span className="oc-dir">{tilde(dir, home)}</span>
            <span className="oc-n">{ps.length}</span>
          </div>
          <div className="oc-well">
            {ps.map((p) => {
              const c = by.get(norm(p).toLowerCase());
              return (
                <button key={p} className={`oc-row${sel === p ? ' sel' : ''}`} title={p} onClick={() => onSel(p)}>
                  <span className="oc-name">{nameOf(p)}</span>
                  <span className="oc-meta">
                    {c && c.edits.length > 0 && <span className={`oc-tag ${c.kind}`}>{c.kind}</span>}
                    {c && c.edits.length > 0 && (c.kind === 'new' ? <span>{c.add} lines</span> : <><span className="ok">+{c.add}</span> <span className="err">{'−'}{c.del}</span></>)}
                  </span>
                  {c?.why && <span className="oc-why">{c.why}</span>}
                </button>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}

/** The selected outside file: where it is, why, and each of Claude's edits as a diff. */
export function OutsideDiff({ laneId, path, c, home }: { laneId: string; path: string; c?: OutsideChange; home: string }) {
  const [gone, setGone] = useState(false);
  return (
    <div className="oc-diff">
      <div className="oc-dh">
        <span className="oc-dname">{nameOf(path)}</span>
        <span className="oc-dpath" title={path}>{tilde(dirOf(path), home)}</span>
        <span className="grow" />
        {gone && <span className="faint">No longer there</span>}
        <button className="oc-btn" onClick={() => window.quill.openPathFromChat(laneId, path).then((r) => setGone(r === 'missing'), () => {})}>
          Open
        </button>
      </div>
      {c?.why && (
        <div className="oc-whybox">
          <span className="hf-label">why</span>
          {c.why}
        </div>
      )}
      {!c || !c.edits.length ? (
        <div className="faint oc-none">No edits to this file in this conversation's transcript (a sub-agent or a shell command may have changed it).</div>
      ) : (
        c.edits.map((e, i) => <EditBlock key={i} e={e} n={i + 1} of={c.edits.length} />)
      )}
    </div>
  );
}

const SHOW_LINES = 400;
function EditBlock({ e, n, of }: { e: OutsideChange['edits'][number]; n: number; of: number }) {
  const del = e.old !== undefined ? e.old.split('\n') : [];
  const add = e.text.split('\n');
  const cut = Math.max(0, del.length + add.length - SHOW_LINES);
  const delShown = del.slice(0, SHOW_LINES);
  const addShown = add.slice(0, Math.max(0, SHOW_LINES - delShown.length));
  return (
    <div className="oc-code">
      <div className="oc-ch">{e.tool === 'Write' ? 'Wrote the whole file' : 'Edit'}{of > 1 ? ` ${n} of ${of}` : ''}</div>
      {delShown.map((l, i) => (
        <div key={`d${i}`} className="oc-l del">
          <span className="oc-s">-</span>
          {l}
        </div>
      ))}
      {addShown.map((l, i) => (
        <div key={`a${i}`} className="oc-l add">
          <span className="oc-s">+</span>
          {l}
        </div>
      ))}
      {cut > 0 && <div className="oc-l faint">… {cut} more lines</div>}
    </div>
  );
}
