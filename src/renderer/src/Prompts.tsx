import React, { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { OPINION_EVENT } from './common';
import type { WirePending } from '../../main/index';
import type { Decision, Hunk, PromptImage } from '../../core/session';
import { engineModes, toPromptImage } from './Composer';
import { cliTool, EDIT, mcpServerLabel, relPath } from '../../core/tools';
import { ORCH_ASK } from '../../core/orchestration';
import { SECRET_ASK } from '../../core/secrets';
import { Rich } from './Rich';
import { glide, TickPause, useAnswerGuard, useTick, type AnswerGuard } from './instant';
import { Ro } from './ui';
import { langForPath, tokenize, tokenStyle } from './highlight';
import type { ThemedToken } from 'shiki';

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const base = (p: string) => p.split(/[\\/]/).pop() ?? p;
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

// ---------------------------------------------------------------- numbered diffs (the CLI's look)

export type DiffRow = { kind: 'ctx' | 'add' | 'del'; text: string; n?: number };

/** The changed middle of an edit (shared lines at both ends trimmed). */
function diffParts(before: string, after: string) {
  const a = before.split('\n');
  const b = after.split('\n');
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
  return { a, pre, suf, removed: a.slice(pre, a.length - suf), added: b.slice(pre, b.length - suf) };
}

/** Rows for an edit not made yet whose text wasn't found in the file: up to 3 shared lines each side, unnumbered. */
function rowsFromEdit(before: string, after: string): DiffRow[] {
  const { a, pre, suf, removed, added } = diffParts(before, after);
  const rows: DiffRow[] = [];
  for (let i = Math.max(0, pre - 3); i < pre; i++) rows.push({ kind: 'ctx', text: a[i] });
  removed.forEach((t) => rows.push({ kind: 'del', text: t }));
  added.forEach((t) => rows.push({ kind: 'add', text: t }));
  for (let j = 0; j < Math.min(3, suf); j++) rows.push({ kind: 'ctx', text: a[a.length - suf + j] });
  return rows;
}

/** Rows for a finished edit, from Claude Code's structuredPatch (real line numbers). */
export function rowsFromHunks(hunks: Hunk[]): DiffRow[][] {
  return hunks.map((h) => {
    let o = h.oldStart;
    let n = h.newStart;
    // '\ No newline at end of file' is a marker, not a line of the file.
    return h.lines
      .filter((l) => !l.startsWith('\\'))
      .map((l): DiffRow => {
        const text = l.slice(1);
        if (l.startsWith('+')) return { kind: 'add', text, n: n++ };
        if (l.startsWith('-')) return { kind: 'del', text, n: o++ };
        o++;
        return { kind: 'ctx', text, n: n++ };
      });
  });
}

/** Line number, sign and text, red / green backgrounds; groups split by a dim '...'. */
/**
 * Word-level change ranges, as Claude Code marks them (diffAddedWord / diffRemovedWord): a run of removed
 * lines followed by as many added lines pairs line by line; each pair marks what lies between their common
 * start and common end. Rows that do not pair get none.
 */
function wordRanges(g: DiffRow[]): ([number, number] | undefined)[] {
  const out: ([number, number] | undefined)[] = g.map(() => undefined);
  for (let i = 0; i < g.length; ) {
    if (g[i].kind !== 'del') {
      i++;
      continue;
    }
    let d = i;
    while (d < g.length && g[d].kind === 'del') d++;
    let a = d;
    while (a < g.length && g[a].kind === 'add') a++;
    const nd = d - i;
    if (nd > 0 && nd === a - d) {
      for (let k = 0; k < nd; k++) {
        const x = g[i + k].text;
        const y = g[d + k].text;
        let p = 0;
        while (p < x.length && p < y.length && x[p] === y[p]) p++;
        let sx = x.length;
        let sy = y.length;
        while (sx > p && sy > p && x[sx - 1] === y[sy - 1]) sx--, sy--;
        // Whole words, as the CLI marks them.
        const w = (c: string | undefined) => !!c && /[\p{L}\p{N}_]/u.test(c);
        while (p > 0 && w(x[p - 1])) p--;
        while (sx < x.length && w(x[sx])) sx++;
        while (sy < y.length && w(y[sy])) sy++;
        // Only a partial change gets marks (a wholly new line is all change, like the CLI's plain band).
        if (p + (x.length - sx) > 0) {
          if (sx > p) out[i + k] = [p, sx];
          if (sy > p) out[d + k] = [p, sy];
        }
      }
    }
    i = Math.max(a, i + 1);
  }
  return out;
}

/** One diff row's text: coloured tokens (removed rows stay plain and dim), with the changed span marked. */
function DiffText({ text, toks, mark }: { text: string; toks?: ThemedToken[]; mark?: [number, number] }) {
  if (!text) return <>{' '}</>;
  const pieces: { t: string; style?: React.CSSProperties }[] = toks && toks.map((t) => t.content).join('') === text ? toks.map((t) => ({ t: t.content, style: tokenStyle(t) })) : [{ t: text }];
  if (!mark) return <>{pieces.map((p, i) => <span key={i} style={p.style}>{p.t}</span>)}</>;
  const out: React.ReactNode[] = [];
  let at = 0;
  pieces.forEach((p, i) => {
    const end = at + p.t.length;
    const cuts = [at, Math.min(Math.max(mark[0], at), end), Math.min(Math.max(mark[1], at), end), end];
    for (let k = 0; k < 3; k++) {
      if (cuts[k + 1] > cuts[k]) out.push(<span key={`${i}-${k}`} className={k === 1 ? 'w' : undefined} style={p.style}>{p.t.slice(cuts[k] - at, cuts[k + 1] - at)}</span>);
    }
    at = end;
  });
  return <>{out}</>;
}

/** dimmed: the CLI draws a shell command's file changes (bashEditDiff) with diffAddedDimmed / diffRemovedDimmed and faded text. */
export function CliDiff({ groups, limit, more, path, dimmed }: { groups: DiffRow[][]; limit?: number; more?: (hidden: number) => string; path?: string; dimmed?: boolean }) {
  const width = Math.max(2, ...groups.flat().map((r) => String(r.n ?? '').length));
  let left = limit ?? Infinity;
  const total = groups.reduce((a, g) => a + g.length, 0);
  // Syntax colour for context and added rows, from the file's language (the CLI highlights both; removed rows dim).
  const lang = path ? langForPath(path) : undefined;
  const key = groups.map((g) => g.map((r) => r.text).join('\n')).join('\u0000');
  const [toks, setToks] = useState<ThemedToken[][][] | null>(null);
  useEffect(() => {
    setToks(null);
    if (!lang) return;
    let live = true;
    Promise.all(groups.map((g) => tokenize(g.map((r) => r.text).join('\n'), lang))).then(
      (t) => live && setToks(t.every(Boolean) ? (t as ThemedToken[][][]) : null),
      () => {},
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, lang]);
  const marks = React.useMemo(() => groups.map(wordRanges), [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className={`cdiff${dimmed ? ' dimmed' : ''}`} style={{ ['--lnw' as string]: `${width}ch` }}>
      {groups.map((g, gi) => {
        if (left <= 0) return null;
        const rows = g.slice(0, left);
        left -= rows.length;
        return (
          <React.Fragment key={gi}>
            {gi > 0 && <div className="cdiff-gap">...</div>}
            {rows.map((r, i) => (
              <div key={i} className={`cdl ${r.kind}`}>
                <span className="cln">{r.n ?? ''}</span>
                <span className="sg">{r.kind === 'add' ? '+' : r.kind === 'del' ? '-' : ' '}</span>
                <span className="tx">
                  <DiffText text={r.text} toks={r.kind === 'del' ? undefined : toks?.[gi]?.[i]} mark={marks[gi]?.[i]} />
                </span>
              </div>
            ))}
          </React.Fragment>
        );
      })}
      {limit !== undefined && total > limit && <div className="cli-more">{more ? more(total - limit) : `… +${total - limit} lines (ctrl+o to expand)`}</div>}
    </div>
  );
}

/** Syntax tokens for each row of a group (the group's lines tokenized together, as CliDiff does). */
function useRowTokens(rows: DiffRow[], path?: string): ThemedToken[][] | null {
  const lang = path ? langForPath(path) : undefined;
  const key = rows.map((r) => r.text).join('\n');
  const [toks, setToks] = useState<ThemedToken[][] | null>(null);
  useEffect(() => {
    setToks(null);
    if (!lang) return;
    let live = true;
    tokenize(key, lang).then((t) => live && setToks(t ?? null), () => {});
    return () => {
      live = false;
    };
  }, [key, lang]);
  return toks;
}

/**
 * One hunk side by side (Changes): the last commit's lines left, the file on disk right, in the CLI's diff
 * colours with its word marks. A run of removed lines pairs row by row with the added run after it; the
 * shorter side gets hatched filler rows so both columns stay aligned (each row is one grid line, so a
 * wrapped line grows both sides).
 */
export function SideDiff({ rows, path, oldStart, newStart }: { rows: DiffRow[]; path?: string; oldStart: number; newStart: number }) {
  const toks = useRowTokens(rows, path);
  const marks = React.useMemo(() => wordRanges(rows), [rows]);
  type Cell = { i: number; n: number } | null;
  const pairs: [Cell, Cell][] = [];
  let o = oldStart;
  let n = newStart;
  for (let i = 0; i < rows.length; ) {
    if (rows[i].kind === 'ctx') {
      pairs.push([{ i, n: o++ }, { i, n: n++ }]);
      i++;
      continue;
    }
    const dels: number[] = [];
    const adds: number[] = [];
    while (i < rows.length && rows[i].kind === 'del') dels.push(i++);
    while (i < rows.length && rows[i].kind === 'add') adds.push(i++);
    for (let k = 0; k < Math.max(dels.length, adds.length); k++) {
      pairs.push([k < dels.length ? { i: dels[k], n: o++ } : null, k < adds.length ? { i: adds[k], n: n++ } : null]);
    }
  }
  const width = Math.max(2, String(Math.max(o, n)).length);
  const cell = (c: Cell) => {
    if (!c) return <div className="chg-cell emp" />;
    const r = rows[c.i];
    return (
      <div className={`chg-cell ${r.kind}`}>
        <span className="cln">{c.n}</span>
        <span className="tx">
          <DiffText text={r.text} toks={r.kind === 'del' ? undefined : toks?.[c.i]} mark={marks[c.i]} />
        </span>
      </div>
    );
  };
  return (
    <div className="chg-sbs" style={{ ['--lnw' as string]: `${width}ch` }}>
      {pairs.map(([l, r], k) => (
        <div key={k} className="chg-row">
          {cell(l)}
          {cell(r)}
        </div>
      ))}
    </div>
  );
}

/** Numbered file lines (a new file's content). */
function Numbered({ text, max }: { text: string; max: number }) {
  const all = text.replace(/\n$/, '').split('\n');
  const width = String(Math.min(all.length, max)).length;
  return (
    <div className="cdiff" style={{ ['--lnw' as string]: `${Math.max(2, width)}ch` }}>
      {all.slice(0, max).map((l, i) => (
        <div key={i} className="cdl ctx plain">
          <span className="cln">{i + 1}</span>
          <span className="sg"> </span>
          <span className="tx">{l || ' '}</span>
        </div>
      ))}
      {all.length > max && <div className="cli-more">{'…'} +{all.length - max} lines</div>}
    </div>
  );
}

// ---------------------------------------------------------------- images in an answer

type Pasted = { n: number; img: PromptImage };
/** One text field's images: the list, the chip selected (null: the text has the keys), its keys and paste. */
export type FieldImages = { list: Pasted[]; at: number | null; onKey: (e: React.KeyboardEvent, value: string) => boolean; onPaste: (e: React.ClipboardEvent) => void };

/**
 * Images pasted into a dialog's text fields, as the CLI takes them there: Alt+V (its chat:imagePaste on
 * Windows) or a pasted image file; a chip row '[Image #N]' under the field. Down selects the chips (the last
 * one), Left / Right move, Backspace / Delete remove, Esc / Down / Up go back to the text; Backspace in the
 * empty field removes the last image. Keyed per field; all() is every image, sent with the answer.
 */
function useDialogImages() {
  const [by, setBy] = useState<Record<string, Pasted[]>>({});
  const [sel, setSel] = useState<{ key: string; i: number } | null>(null);
  const next = useRef(1);
  const add = (key: string, blob: Blob) =>
    void toPromptImage(blob).then((img) => img && setBy((m) => ({ ...m, [key]: [...(m[key] ?? []), { n: next.current++, img }] })));
  const field = (key: string): FieldImages => {
    const list = by[key] ?? [];
    const at = sel?.key === key && sel.i < list.length ? sel.i : null;
    const drop = (i: number) => setBy((m) => ({ ...m, [key]: (m[key] ?? []).filter((_, j) => j !== i) }));
    return {
      list,
      at,
      onPaste: (e) => {
        const files = [...e.clipboardData.files].filter((f) => f.type.startsWith('image/'));
        if (!files.length) return;
        e.preventDefault();
        for (const f of files) add(key, f);
      },
      onKey: (e, value) => {
        if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyV') {
          void window.quill.clipboardImage().then((got) => got && add(key, new Blob([Uint8Array.from(atob(got.data), (c) => c.charCodeAt(0))], { type: got.mediaType })));
          return true;
        }
        if (at !== null) {
          const k = e.key;
          if (k === 'ArrowRight') list.length > 1 && setSel({ key, i: (at + 1) % list.length });
          else if (k === 'ArrowLeft') list.length > 1 && setSel({ key, i: (at - 1 + list.length) % list.length });
          else if (k === 'Backspace' || k === 'Delete') {
            drop(at);
            setSel(list.length <= 1 ? null : { key, i: Math.min(at, list.length - 2) });
          } else if (k === 'Escape' || k === 'ArrowDown' || k === 'ArrowUp') setSel(null);
          // While the chips are selected the text field does not take keys.
          return true;
        }
        if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return false;
        if (e.key === 'ArrowDown' && list.length) return setSel({ key, i: list.length - 1 }), true;
        if (e.key === 'Backspace' && !value && list.length) return drop(list.length - 1), true;
        return false;
      },
    };
  };
  return { field, all: () => Object.values(by).flat().map((x) => x.img) };
}

/** The chip row under a field: '[Image #1] [Image #2]', the selected one inverse, then the CLI's hints. */
function ImageChips({ f, focused }: { f: FieldImages; focused: boolean }) {
  if (!f.list.length) return null;
  const hint = f.at !== null ? [...(f.list.length > 1 ? ['→ to next', '← to prev'] : []), 'Backspace to remove', 'Esc to cancel'].join(' · ') : focused ? '(↓ to select)' : '';
  return (
    <div className="dlg-imgs">
      {f.list.map((x, i) => (
        <span key={x.n} className={`dlg-img${f.at === i ? ' on' : ''}`}>
          [Image #{x.n}]
        </span>
      ))}
      {hint && <span className="dim">{hint}</span>}
    </div>
  );
}

// ---------------------------------------------------------------- keys

/**
 * Plain keys answer the prompt, but only once it has been on screen for a moment, and only while focus
 * is inside the box (or nowhere): a stray key on some other control can't approve something unread.
 * what: see useAnswerGuard(). Clicks go through the guard it returns, in a window without the keyboard (`enabled` false) too.
 */
function useCardKeys(box: React.RefObject<HTMLElement | null>, map: Record<string, () => void>, enabled: boolean, what: string | number): AnswerGuard {
  // Keys: lowercase letters, digits, 'arrowup' / 'arrowdown' / 'arrowleft' / 'arrowright', 'enter', ' ',
  // 'tab', 'Escape', 'shift+tab', 'alt+y' / 'alt+n', 'ctrl+g', and 'ctrl+o' (only while the map has it: else transcript mode).
  const [armed, setArmed] = useState(false);
  const ref = useRef(map);
  ref.current = map;
  useEffect(() => {
    setArmed(false);
    if (!enabled) return;
    const t = setTimeout(() => setArmed(true), 450);
    return () => clearTimeout(t);
  }, [enabled]);
  const away = useContext(TickPause); // a hidden tab, or behind a summary card
  const guard = useAnswerGuard(String(what), !away);
  useEffect(() => {
    if (!armed || !enabled) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.isComposing || document.querySelector('[aria-modal="true"]')) return; // a dialog owns the keyboard
      const el = ev.target as HTMLElement | null;
      if (!(el === document.body || (el && box.current?.contains(el)))) return;
      // The box's own answer line handles its keys (Enter sends, Esc goes back to the menu).
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      let k: string;
      if (ev.altKey && !ev.ctrlKey && !ev.metaKey && /^[yn]$/i.test(ev.key)) k = `alt+${ev.key.toLowerCase()}`;
      else if (ev.ctrlKey && !ev.altKey && !ev.metaKey && !ev.shiftKey && ev.code === 'KeyG') k = 'ctrl+g';
      else if (ev.ctrlKey && !ev.altKey && !ev.metaKey && !ev.shiftKey && ev.code === 'KeyO') k = 'ctrl+o';
      else if (ev.ctrlKey || ev.altKey || ev.metaKey) return;
      else if (ev.key === 'Escape') k = 'Escape';
      else if (ev.shiftKey && ev.key === 'Tab') k = 'shift+tab';
      else if (ev.shiftKey) return;
      else k = ev.key.toLowerCase();
      const fn = ref.current[k];
      // Arrows move the cursor and Space ticks a row: neither answers, and a tick disarms.
      if (!guard.ready() && k !== ' ' && !k.startsWith('arrow')) return;
      if (fn) {
        ev.preventDefault();
        ev.stopPropagation();
        // A held key only moves the cursor: the next box, or page, must not take it as an answer.
        if (!ev.repeat || k.startsWith('arrow')) fn();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [armed, enabled]);
  return guard;
}

/**
 * field: the row is editable while the cursor is on it (the CLI's Bash prefix): before <input> after.
 * rule: a dim rule above the row (the question box's 'Chat about this').
 */
type Option = {
  label: React.ReactNode;
  desc?: string;
  /** The CLI's trailing key hint ('(esc)', '(shift+tab)'), drawn grey at the row's end (dialog system). */
  hint?: React.ReactNode;
  /** Multi-select: a check box in place of the number key cap (true = picked). */
  check?: boolean;
  run: () => void;
  rule?: boolean;
  /** Images pasted into this row's field: the chip row drawn under it. */
  images?: FieldImages;
  field?: { value: string; set: (v: string) => void; before: string; after: string; placeholder?: string; label?: string; onKey: (e: React.KeyboardEvent<HTMLInputElement>) => void; onPaste?: (e: React.ClipboardEvent) => void };
};

/** A menu row turned into a one-line '> ' input: Enter sends, Esc goes back to the menu. */
function AnswerLine({
  placeholder,
  onSubmit,
  onCancel,
  initial = '',
  onEditor,
  images,
}: {
  placeholder: string;
  onSubmit: (text: string) => void;
  onCancel: () => void;
  initial?: string;
  /** Its pasted images (Alt+V, a pasted image file), drawn by the menu under the row. */
  images?: FieldImages;
  /** Ctrl+G: the text in the external editor; resolves with the saved text (or null). */
  onEditor?: (text: string) => Promise<string | null>;
}) {
  const [v, setV] = useState(initial);
  return (
    <input
      className="cmenu-input"
      autoFocus
      value={v}
      placeholder={placeholder}
      aria-label={placeholder}
      spellCheck={false}
      onChange={(e) => setV(e.target.value)}
      onPaste={images?.onPaste}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (images?.onKey(e, v)) {
          e.preventDefault();
          e.stopPropagation();
        } else if (e.key === 'Enter' && !e.shiftKey && !e.altKey && !e.ctrlKey) {
          e.preventDefault();
          e.stopPropagation();
          onSubmit(v);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          onCancel();
        } else if (onEditor && e.ctrlKey && !e.altKey && e.code === 'KeyG') {
          e.preventDefault();
          e.stopPropagation();
          const el = e.currentTarget;
          void onEditor(v).then((t) => {
            if (t !== null && t !== undefined) setV(t.replace(/\r\n/g, '\n').replace(/\n+$/, ''));
            el.focus();
          });
        }
      }}
    />
  );
}

/**
 * The CLI's numbered menu: '❯' on the cursor row, Up / Down move it, a number or Enter picks. The rows
 * are not Tab stops (as in the CLI); the pointer moves the cursor only when it actually moves.
 */
function Menu({
  options,
  cursor,
  setCursor,
  guard,
  editing,
  placeholder = '',
  amendLabel,
  onEdit,
  onCancel,
  hideIndexes,
  initial,
  onEditor,
}: {
  /** The answer line's starting text and its Ctrl+G editor (the question box's 'Type something.'). */
  initial?: string;
  onEditor?: (text: string) => Promise<string | null>;
  /** Tab to amend: the row keeps its word ('Yes, ' / 'No, ') before the field. */
  amendLabel?: string;
  /** The CLI's confirm dialogs (Enter plan mode?) list their rows without '1.' / '2.'. */
  hideIndexes?: boolean;
  options: Option[];
  cursor: number;
  setCursor: (i: number) => void;
  guard: AnswerGuard;
  /** The row showing the answer line instead of its label. */
  editing?: number;
  placeholder?: string;
  onEdit?: (text: string) => void;
  onCancel?: () => void;
}) {
  return (
    <div className={`cmenu${guard.armed ? '' : ' off'}`} role="listbox">
      {options.map((o, i) =>
        i === editing && onEdit && onCancel ? (
          <div key={i} className="cmenu-row on editing">
            <span className="cur" aria-hidden="true">{'❯'}</span>
            <Cap i={i} o={o} hide={hideIndexes} />
            <span className="txt">
              {amendLabel ? <>{amendLabel}, </> : <span className="gt" aria-hidden="true">&gt; </span>}
              <AnswerLine placeholder={placeholder} onSubmit={onEdit} onCancel={onCancel} initial={initial} onEditor={onEditor} images={o.images} />
            </span>
            {o.images && <ImageChips f={o.images} focused />}
          </div>
        ) : o.field && i === cursor ? (
          <div key={i} className="cmenu-row on editing" role="option" aria-selected>
            <span className="cur" aria-hidden="true">{'\u276f'}</span>
            <Cap i={i} o={o} hide={hideIndexes} />
            <span className="txt">
              {o.field.before}
              <input
                className="cmenu-input cmenu-inline"
                autoFocus
                value={o.field.value}
                size={Math.max(o.field.placeholder?.length ?? 4, o.field.value.length + 1)}
                placeholder={o.field.placeholder}
                aria-label={o.field.label ?? 'Command prefix to allow'}
                spellCheck={false}
                onChange={(e) => o.field!.set(e.target.value)}
                onKeyDown={o.field.onKey}
                onPaste={o.field.onPaste}
              />
              {o.field.after}
              {o.desc && <span className="desc">{o.desc}</span>}
            </span>
            {o.images && <ImageChips f={o.images} focused />}
          </div>
        ) : (
          <React.Fragment key={i}>
            {o.rule && <div className="cmenu-rule" aria-hidden="true" />}
            <button
              role="option"
              tabIndex={-1}
              aria-selected={i === cursor}
              className={`cmenu-row${i === cursor ? ' on' : ''}`}
              onMouseMove={() => i !== cursor && setCursor(i)}
              onClick={(e) => guard.may(e) && o.run()}
            >
              <span className="cur" aria-hidden="true">{i === cursor ? '❯' : ' '}</span>
              <Cap i={i} o={o} hide={hideIndexes} />
              <span className="txt">
                {o.label}
                {o.desc && <span className="desc">{o.desc}</span>}
              </span>
              {o.hint && <span className="dlg-hint">{hintKey(o.hint)}</span>}
            </button>
            {o.images && <ImageChips f={o.images} focused={false} />}
          </React.Fragment>
        ),
      )}
    </div>
  );
}

/**
 * An option's key hint as a key cap (ADR 0026): the CLI's '(shift+tab)' / '(esc)' draws as a cap reading
 * 'shift+tab'; any other hint stays as written.
 */
function hintKey(h: React.ReactNode): React.ReactNode {
  const text = typeof h === 'string' ? h : React.isValidElement<{ children?: unknown }>(h) && typeof h.props.children === 'string' ? h.props.children : undefined;
  const m = text !== undefined ? /^\(([^()]+)\)$/.exec(text) : null;
  return m ? <span className="hf-key dlg-hint-key">{m[1]}</span> : h;
}

/** Keys shared by every menu: arrows, digits, Enter. */
function menuKeys(options: Option[], cursor: number, setCursor: (i: number) => void): Record<string, () => void> {
  const keys: Record<string, () => void> = {
    arrowup: () => setCursor((cursor + options.length - 1) % options.length),
    arrowdown: () => setCursor((cursor + 1) % options.length),
    enter: () => options[cursor]?.run(),
  };
  options.slice(0, 9).forEach((o, i) => (keys[String(i + 1)] = o.run));
  return keys;
}

function More({ n }: { n?: number }) {
  return n ? <span className="more">+{plural(n, 'more request')} waiting</span> : null;
}

// ---------------------------------------------------------------- dialog system (one frame for every ask)
// The CLI's words stay as they are (ADR 0001); this is the frame around them: header (badge, title in the
// dialog colour, target, wait timer), an optional WHY line, the content band, the question, option rows with
// number key caps, key hints. Badges, the WHY line, the wait timer and the batch box are app extras.

/** A menu row's number key cap ('1'), a check box for multi-select, nothing for the CLI's unnumbered confirms. */
function Cap({ i, o, hide }: { i: number; o: Option; hide?: boolean }) {
  if (o.check !== undefined)
    return (
      <span className={`dlg-cap${o.check ? ' on' : ''}`} aria-hidden="true">
        {o.check ? '✔' : ''}
      </span>
    );
  if (hide) return null;
  return (
    <span className="dlg-cap" aria-label={`${i + 1}.`}>
      {i + 1}
    </span>
  );
}

/** The kind of ask (kept on Risk; the badge is a lamp and label since HiFi Round 5, without the icon). */
type IconKey = 'read' | 'edit' | 'shell' | 'network' | 'mcp' | 'question' | 'plan' | 'batch' | 'tool';
/**
 * What an ask is and how far it reaches (app extra). warn (yellow) only when it leaves the machine or reaches
 * outside the project; why is the one-line reason shown then. safe: may go in a batch's bulk approve (reads
 * and edits inside the project; shell, network and MCP never).
 */
type Risk = { label: string; icon: IconKey; warn: boolean; why?: string; safe: boolean };

const READ_TOOLS = new Set(['Read', 'Glob', 'Grep', 'NotebookRead', 'LS']);
/** Shell commands that talk to another machine, with the WHY line for each. */
const LEAVES: [RegExp, string][] = [
  [/\bgit\s+push\b/i, 'Pushes to a remote.'],
  [/\bgit\s+(fetch|pull|clone|ls-remote)\b/i, 'Talks to a remote repository.'],
  [/\b(npm|pnpm|yarn|cargo|twine|gem)\s+publish\b|\bdotnet\s+nuget\s+push\b/i, 'Publishes a package.'],
  [/(^|[\s;&|(])(curl|wget|iwr|irm|Invoke-WebRequest|Invoke-RestMethod)\b/i, 'Sends a request off this machine.'],
  [/(^|[\s;&|(])(ssh|scp|sftp|rsync|ftp)\b/i, 'Connects to another machine.'],
  [/(^|[\s;&|(])gh\s/i, 'Calls GitHub.'],
];

/** True when an absolute path is not inside the session's project folder (relative paths are inside). */
function outsideRoot(path: string, root?: string): boolean {
  if (!path || !root) return false;
  const n = (x: string) => x.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  const a = n(path);
  if (!/^([a-z]:\/|\/|~)/.test(a)) return false;
  const r = n(root);
  return !(a === r || a.startsWith(`${r}/`));
}

function riskOf(p: WirePending, root?: string): Risk | undefined {
  const outside = (label: string, icon: IconKey): Risk => ({ label: `${label} · OUTSIDE PROJECT`, icon, warn: true, why: root ? `Reaches outside ${base(root)}.` : undefined, safe: false });
  const kind = p.dialog?.kind;
  if (kind === 'auto_mode_outside_reads') return { label: 'READ · OUTSIDE PROJECT', icon: 'read', warn: true, safe: false };
  if (kind === 'mcp_elicitation') {
    const server = pstr(p, 'displayName') || pstr(p, 'serverName');
    return { label: 'MCP', icon: 'mcp', warn: true, why: server ? `What you enter goes to the ${server} MCP server.` : undefined, safe: false };
  }
  if (kind) return undefined;
  if (p.tool === 'ExitPlanMode' || p.tool === 'EnterPlanMode') return { label: 'PLAN', icon: 'plan', warn: false, safe: false };
  if (p.tool === 'AskUserQuestion') return { label: 'QUESTION', icon: 'question', warn: false, safe: false };
  const path = str(p.input.file_path) || str(p.input.notebook_path) || str(p.input.path);
  if (READ_TOOLS.has(p.tool)) return outsideRoot(path, root) ? outside('READ', 'read') : { label: 'READ', icon: 'read', warn: false, safe: true };
  if (EDIT.has(p.tool) || p.tool === 'Write' || p.tool === 'NotebookEdit') return outsideRoot(path, root) ? outside('EDIT', 'edit') : { label: 'EDIT', icon: 'edit', warn: false, safe: true };
  if (p.tool === 'Bash' || p.tool === 'PowerShell') {
    const hit = LEAVES.find(([re]) => re.test(str(p.input.command)));
    return hit ? { label: 'SHELL · LEAVES MACHINE', icon: 'shell', warn: true, why: hit[1], safe: false } : { label: 'SHELL', icon: 'shell', warn: false, safe: false };
  }
  if (p.tool === 'WebFetch') {
    let host = '';
    try {
      host = new URL(str(p.input.url)).host;
    } catch {
      /* not a URL: no host to name */
    }
    return { label: 'NETWORK', icon: 'network', warn: true, why: host ? `Sends a request to ${host}.` : 'Sends a request off this machine.', safe: false };
  }
  if (p.tool === 'WebSearch') return { label: 'NETWORK', icon: 'network', warn: true, why: 'Sends the search off this machine.', safe: false };
  const mcp = mcpParts(p);
  if (mcp) return { label: 'MCP', icon: 'mcp', warn: true, why: `Sends this call to the ${mcp.server} MCP server.`, safe: false };
  return { label: 'TOOL', icon: 'tool', warn: false, safe: false };
}

function Badge({ r }: { r?: Risk }) {
  if (!r) return null;
  return (
    <span className={`dlg-badge${r.warn ? ' warn' : ''}`} title={`App extra: ${r.warn ? 'this ask leaves the machine or reaches outside the project' : 'the kind of ask'}`}>
      <span className="hf-lamp waiting" aria-hidden="true" />
      <span className={`hf-label${r.label === 'MCP' ? ' acr' : ''}`}>{r.label}</span>
    </span>
  );
}

const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return s >= 3600 ? `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
/** 'waiting 0:42' in the needs-you colour (app extra). */
function Waited({ since, word = 'waiting' }: { since?: number; word?: string }) {
  useTick(since !== undefined);
  if (since === undefined) return null;
  return (
    <span className="dlg-wait" title="App extra: how long this has waited on you">
      <span className="hf-label">{word}</span> <Ro text={clock(Date.now() - since)} />
    </span>
  );
}

/** A file target: its folder dim, the file name bright. */
function Target({ path }: { path: string }) {
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1;
  return (
    <span className="dlg-target" title={path}>
      <span className="dim">{path.slice(0, cut)}</span>
      {path.slice(cut)}
    </span>
  );
}

/** The frame's header: badge, the CLI title in the dialog colour, the target, then the queue count and the timer. */
function DlgHead({ r, title, from, target, since, waiting, children }: { r?: Risk; title?: React.ReactNode; from?: string; target?: string; since?: number; waiting?: number; children?: React.ReactNode }) {
  return (
    <div className="dlg-head">
      <Badge r={r} />
      {title !== undefined && (
        <span className="cbox-title dlg-title">
          {title}
          {from && <span className="cbox-from"> {'·'} from the {from} agent</span>}
        </span>
      )}
      {target && <Target path={target} />}
      {children}
      <span className="dlg-fill" />
      <More n={waiting} />
      <Waited since={since} />
    </div>
  );
}

/** One sentence on why this ask needs you, tagged WHY (app extra); nothing when there is nothing true to say. */
function Why({ r }: { r?: Risk }) {
  return r?.why ? (
    <div className="dlg-why">
      <span className="dlg-tag hf-label">Why</span>
      <span>{r.why}</span>
    </div>
  ) : null;
}

/** The CLI's footer hints, its words unchanged, with each key drawn as a key cap. */
function Keys({ items, children }: { items: (false | undefined | null | [string, string])[]; children?: React.ReactNode }) {
  return (
    <div className="cbox-foot dlg-keys">
      {items.filter((x): x is [string, string] => !!x).map(([k, t], i) => (
        <span key={i}>
          <kbd className="dlg-kbd">{k}</kbd> {t}
        </span>
      ))}
      {children}
    </div>
  );
}

// ---------------------------------------------------------------- tool permission

type Suggestion = { type?: string; mode?: string; rules?: { toolName?: string; ruleContent?: string }[]; directories?: string[] };

/** Claude Code's names for the modes, as in 'Yes, and switch to <mode> for this session'. */
const MODE_LABEL: Record<string, string> = {
  default: 'default (ask each time)',
  acceptEdits: 'accept edits (auto-approve file edits and common file commands)',
  auto: 'auto (no routine prompts; a reviewer model screens actions)',
  dontAsk: "don't ask (auto-deny anything that would prompt)",
  plan: 'plan mode (research and propose changes without making them)',
  bypassPermissions: 'BYPASS PERMISSIONS (no further prompts)',
};
type EngineProp = 'codex' | 'antigravity' | undefined;
/** A mode with what it does there: Codex's and Antigravity's in their own words. */
const modeLabel = (mode: string, engine?: EngineProp) => {
  const own = engineModes(engine)?.[mode];
  return own ? `${own[0].toLowerCase()} (${own[1][0].toLowerCase()}${own[1].slice(1)})`.replace('(codex ', '(Codex ') : MODE_LABEL[mode] ?? mode;
};
const switchTo = (mode: string, engine?: EngineProp) => (
  <>
    Yes, and switch to <b>{modeLabel(mode, engine)}</b> for this session
  </>
);

/** Bold items joined as the CLI joins them: 'a', 'a and b', 'a, b, and c'. */
function boldList(xs: string[]): React.ReactNode {
  return xs.map((x, i) => (
    <React.Fragment key={i}>
      {i > 0 && (xs.length > 2 ? (i === xs.length - 1 ? ', and ' : ', ') : ' and ')}
      <b>{x}</b>
    </React.Fragment>
  ));
}

const tildePath = (p: string, home?: string) =>
  (home && p.toLowerCase().startsWith(home.toLowerCase()) ? `~${p.slice(home.length)}` : p).replace(/\\/g, '/');

/** An MCP tool's server and tool name ('mcp__<server>__<tool>'); undefined for built-in tools. */
function mcpParts(p: WirePending): { server: string; tool: string } | undefined {
  const m = /^mcp__(.+?)__(.+)$/.exec(p.tool);
  return m ? { server: mcpServerLabel(m[1], p.mcpServer ? [p.mcpServer] : undefined), tool: m[2] } : undefined;
}
/** The tool's name in the box: '<server> — <tool>' for MCP, else the row label. */
const toolTitle = (p: WirePending) => {
  const mcp = mcpParts(p);
  return mcp ? `${mcp.server} — ${mcp.tool}` : cliTool(p.tool, {}).label;
};

/** Claude Code's preview limit (characters): past it a write or edit can't be reviewed and approval is one-time only. */
const PREVIEW_MAX = 200_000;
/** The notice in place of a diff too large to show (only 'Yes' and 'No' are offered then). */
function tooLarge(p: WirePending): string | undefined {
  const over = (v: unknown) => typeof v === 'string' && v.length > PREVIEW_MAX;
  const tail = ' is too large to show — cannot be reviewed, so approval is one-time only (deny unless expected).';
  if (p.tool === 'Edit' && (over(p.input.old_string) || over(p.input.new_string))) return `Proposed edit${tail}`;
  if (p.tool === 'MultiEdit' && Array.isArray(p.input.edits) && (p.input.edits as Record<string, unknown>[]).some((e) => over(e.old_string) || over(e.new_string)))
    return `Proposed edit${tail}`;
  if (p.tool === 'Write' && over(p.input.content)) return `Proposed content${tail}`;
  return undefined;
}

/** Option 2 in Claude Code's words, from its own suggestions; edits always get it; undefined otherwise. */
function alwaysLabel(p: WirePending, root?: string, home?: string, engine?: EngineProp): { node: React.ReactNode; editsMode: boolean; hint?: React.ReactNode } | undefined {
  // Orchestration asks (ADR 0032): option 2 lets this session start and message sessions without asking again.
  if (p.tool === ORCH_ASK) return { node: 'Yes, allow orchestration in this session', editsMode: false };
  const list = (p.suggestions ?? []) as Suggestion[];
  const edits = { node: switchTo('acceptEdits', engine), editsMode: true, hint: <b>(shift+tab)</b> };
  if (!list.length) return EDIT.has(p.tool) ? edits : undefined;
  const mode = list.find((x) => x.type === 'setMode');
  if (mode?.mode === 'acceptEdits') return edits;
  if (mode?.mode) return { node: switchTo(mode.mode, engine), editsMode: false };
  const rules = list.flatMap((x) => (x.type === 'addRules' ? x.rules ?? [] : []));
  // Read rules for folders (the CLI's 'Yes, allow reading from <dir> during this session'; claude.exe 2.1.325).
  if (rules.length && rules.every((r) => r.toolName === 'Read' && r.ruleContent)) {
    const dirs = rules.map((r) => tildePath((r.ruleContent ?? '').replace(/\/\*\*$/, '').replace(/^\.\//, '').replace(/^\/\//, '/'), home));
    return { node: <>Yes, allow reading from {boldList(dirs)} during this session</>, editsMode: false };
  }
  if (rules[0]?.ruleContent) {
    const host = rules.length === 1 && rules[0].toolName === 'WebFetch' ? /^domain:(.+)$/.exec(rules[0].ruleContent)?.[1] : undefined;
    const shown = host ? [host] : rules.map((r) => (r.ruleContent ? `${r.toolName}(${r.ruleContent})` : (r.toolName ?? '')));
    return { node: <>Yes, and don&apos;t ask again for {boldList(shown)}</>, editsMode: false };
  }
  const dirs = list.flatMap((x) => (x.type === 'addDirectories' ? x.directories ?? [] : []));
  if (dirs.length)
    return {
      node: (
        <>
          Yes, and always allow access to <b>{dirs.map((d) => tildePath(d, home)).join(', ')}</b> for this session
        </>
      ),
      editsMode: false,
    };
  return { node: `Yes, and don't ask again for ${toolTitle(p)} commands in ${tildePath(root ?? '', home)}`, editsMode: false };
}

/** An MCP call's arguments as the CLI lists them: 'key: value', a long or multi-line value in a block under its key. */
const PARAM_INLINE = 80;
function ParamRows({ input }: { input: Record<string, unknown> }) {
  const rows = Object.entries(input);
  if (!rows.length) return null;
  return (
    <div className="cbox-params">
      {rows.map(([k, v]) => {
        let text: string;
        if (typeof v === 'string') text = v.includes('\n') || v.length > PARAM_INLINE ? v : JSON.stringify(v);
        else if (v === null || typeof v === 'number' || typeof v === 'boolean') text = String(v);
        else {
          const one = JSON.stringify(v) ?? String(v);
          text = one.length <= PARAM_INLINE ? one : JSON.stringify(v, null, 2);
        }
        return text.includes('\n') || text.length > PARAM_INLINE ? (
          <div key={k}>
            <div className="dim">{k}:</div>
            <div className="cbox-param-block">{text}</div>
          </div>
        ) : (
          <div key={k}>
            <span className="dim">{k}: </span>
            {text}
          </div>
        );
      })}
    </div>
  );
}

/** The box title and question, as the CLI words them. */
function wording(p: WirePending, agent = 'Claude'): { title: string; question: React.ReactNode } {
  const path = str(p.input.file_path) || str(p.input.notebook_path);
  const file = <b>{base(path)}</b>;
  switch (p.tool) {
    case 'Edit':
    case 'MultiEdit':
      return { title: 'Edit file', question: <>Do you want to make this edit to {file}?</> };
    case 'Write':
      return p.existingLines === null || p.existingLines === undefined
        ? { title: 'Create file', question: <>Do you want to create {file}?</> }
        : { title: 'Overwrite file', question: <>Do you want to overwrite {file}?</> };
    case 'NotebookEdit': {
      const verb = p.input.edit_mode === 'insert' ? 'insert this cell into' : p.input.edit_mode === 'delete' ? 'delete this cell from' : 'make this edit to';
      return { title: 'Edit notebook', question: <>Do you want to {verb} {file}?</> };
    }
    case 'Bash':
      return { title: 'Bash command', question: 'Do you want to proceed?' };
    case 'PowerShell':
      return { title: 'PowerShell command', question: 'Do you want to proceed?' };
    case 'WebFetch':
      return { title: 'Fetch', question: <>Do you want to allow {agent} to fetch this content?</> };
    case 'Read':
    case 'Glob':
    case 'Grep':
    case 'NotebookRead':
      return { title: 'Read file', question: 'Do you want to proceed?' };
    case SECRET_ASK:
      return { title: 'Use saved secrets', question: <>Let the commands this session starts use <b>{p.summary}</b>? The agent does not see the value.</> };
    case ORCH_ASK:
      return { title: 'Orchestration', question: <>Do you want to allow this? <b>{p.summary}</b></> };
    default:
      return { title: 'Tool use', question: 'Do you want to proceed?' };
  }
}

/** Everything needed to judge the call before allowing it. */
/**
 * An MCP tool's description under its arguments (the CLI's permission box): an italic 'About the <name> Tool:'
 * over the text in a dim left-ruled box, two lines with an ellipsis until ctrl+o expands it, and the
 * '(ctrl+o to expand description)' hint only when it is cut.
 */
function McpAbout({ name, text, open, cut, setCut, first }: { name: string; text: string; open: boolean; cut: boolean; setCut: (v: boolean) => void; first: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const measure = () => {
    const el = ref.current;
    if (el && !open) setCut(el.scrollHeight > el.clientHeight + 1);
  };
  useLayoutEffect(measure);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  });
  return (
    <div className={`cbox-about${first ? ' first' : ''}`}>
      <div className="cbox-about-head">
        About the <b>{name}</b> Tool:
      </div>
      <div ref={ref} className={`cbox-about-text${open ? '' : ' clamp'}`}>
        {text}
      </div>
      {cut && <div className="dim">(ctrl+o to {open ? 'collapse' : 'expand'} description)</div>}
    </div>
  );
}

type About = { open: boolean; cut: boolean; setCut: (v: boolean) => void };

function ToolDetail({ p, root, about }: { p: WirePending; root?: string; about?: About }) {
  const { tool, input } = p;
  const path = relPath(str(input.file_path) || str(input.notebook_path), root);
  const big = tooLarge(p);
  if (big)
    return (
      <div className="cbox-inner">
        <div className="dim">{big}</div>
      </div>
    );
  switch (tool) {
    case 'Bash':
    case 'PowerShell':
      return (
        <div className="cbox-inner">
          {str(input.description) && <div className="dim">{str(input.description)}</div>}
          <div className={`cmd${str(input.command).includes('\n') ? ' cmd-multi' : ''}`}>{str(input.command)}</div>
          {input.run_in_background === true && <div className="dim">runs in the background</div>}
        </div>
      );
    case 'Edit':
      return (
        <div className="cbox-inner">
          {input.replace_all === true && <div className="warn">replaces every match in the file</div>}
          <CliDiff path={path} groups={p.hunks?.length ? rowsFromHunks(p.hunks) : [rowsFromEdit(str(input.old_string), str(input.new_string))]} />
        </div>
      );
    case 'MultiEdit': {
      const edits = Array.isArray(input.edits) ? (input.edits as Record<string, unknown>[]) : [];
      return (
        <div className="cbox-inner">
          <div className="dim">{plural(edits.length, 'edit')}</div>
          <CliDiff path={path} groups={p.hunks?.length ? rowsFromHunks(p.hunks) : edits.map((e) => rowsFromEdit(str(e.old_string), str(e.new_string)))} />
        </div>
      );
    }
    case 'Write':
      return (
        <div className="cbox-inner">
          {p.existingLines !== undefined && p.existingLines !== null && <div className="warn">Replaces the existing file ({plural(p.existingLines, 'line')})</div>}
          <Numbered text={str(input.content)} max={80} />
        </div>
      );
    case 'NotebookEdit':
      return (
        <div className="cbox-inner">
          <Numbered text={str(input.new_source)} max={60} />
        </div>
      );
    case 'WebFetch':
      return (
        <div className="cbox-inner">
          <div className="cmd">{str(input.url)}</div>
          {str(input.prompt) && <div className="dim">{str(input.prompt)}</div>}
        </div>
      );
    case 'Agent':
    case 'Task':
      return (
        <div className="cbox-inner">
          <div className="cmd">Task({str(input.description)})</div>
          <Rich text={str(input.prompt)} />
        </div>
      );
    default: {
      // MCP: '<server> — <tool> Tool:' (bold) with a dim '(MCP)', then the arguments; else 'Name(arg)'.
      const mcp = mcpParts(p);
      if (mcp)
        return (
          <div className="cbox-inner">
            <div className="cbox-mcp">
              <b>{toolTitle(p)} Tool:</b>
              <span className="dim"> (MCP)</span>
            </div>
            <ParamRows input={input} />
            {p.description && about && <McpAbout name={toolTitle(p)} text={p.description} open={about.open} cut={about.cut} setCut={about.setCut} first={!Object.keys(input).length} />}
          </div>
        );
      const c = cliTool(tool, input, root);
      return (
        <div className="cbox-inner">
          <div className="cmd">
            {c.label}
            {c.arg ? `(${c.arg})` : ''}
          </div>
        </div>
      );
    }
  }
}


type CardProps = {
  p: WirePending;
  /** The session, for Ctrl+G (the plan / an answer in the external editor). */
  laneId?: string;
  waiting?: number;
  respond: (d: Decision) => void;
  /** Only the active pane's prompt answers keys. */
  active?: boolean;
  /** The session's project folder, to show file paths relative to it. */
  root?: string;
  /** Your home folder, so paths in option labels read '~/...' as in the CLI. */
  home?: string;
  /** The mode before plan mode, and whether the session may bypass permissions (the plan dialog's options). */
  prePlan?: string;
  canBypass?: boolean;
  /** The agent's name, for the boxes' words ('Claude' as the CLI, or Codex, Antigravity). */
  agent?: string;
  /** Its engine, for its own mode words; undefined for Claude. */
  engine?: EngineProp;
};

// Deliberate: see docs/decisions/0007-permission-boxes-replace-the-prompt.md (empty No must interrupt)
/** Your words as the answer to a 'No, and ...' row: a deny the agent reads (and carries on from), or a plain stop when empty. */
const denyWith = (respond: (d: Decision) => void, text: string) =>
  respond(text.trim() ? { behavior: 'deny', message: text.trim(), typed: true, user: true } : { behavior: 'deny', interrupt: true, user: true });

function ToolCard({ p, waiting, respond, active = true, root, home, agent = 'Claude', engine }: CardProps) {
  const box = useRef<HTMLElement>(null);
  const [cursor, setCursor] = useState(0);
  const [editing, setEditing] = useState(false);
  // Tab on Yes or No: a field for instructions on that row (the CLI's 'Tab to amend').
  const [amend, setAmend] = useState<'yes' | 'no'>();
  // An MCP tool's description: cut to two lines until ctrl+o (which is transcript mode again when nothing is cut).
  const [aboutOpen, setAboutOpen] = useState(false);
  const [aboutCut, setAboutCut] = useState(false);
  const w = wording(p, agent);
  // A change too large to show can't be reviewed: approval is one-time only, so no option 2.
  const always = tooLarge(p) ? undefined : alwaysLabel(p, root, home, engine);
  // A shell rule's prefix is editable on its row ('Yes, and don't ask again for [npm run] commands').
  const shellRule = always && (p.tool === 'Bash' || p.tool === 'PowerShell') ? ((p.suggestions ?? []) as Suggestion[]).flatMap((x) => (x.type === 'addRules' ? x.rules ?? [] : []))[0]?.ruleContent : undefined;
  const [prefix, setPrefix] = useState(shellRule ?? '');
  const allow = () => respond({ behavior: 'allow', user: true });
  // 'Allow all edits' switches the session to accept-edits mode, as in the CLI.
  const allowAlways = () => respond({ behavior: 'allow', always: true, user: true, ...(always?.editsMode ? { mode: 'acceptEdits' as const } : {}), ...(shellRule && prefix.trim() && prefix.trim() !== shellRule ? { rule: prefix.trim() } : {}) });
  // No without words: reject and stop the turn; the agent waits for you.
  const no = () => respond({ behavior: 'deny', interrupt: true, user: true });
  const options: Option[] = [
    { label: 'Yes', run: allow },
    ...(always
      ? [
          {
            label: shellRule ? `Yes, and don't ask again for ${prefix || shellRule} commands` : always.node,
            hint: always.hint,
            run: allowAlways,
            ...(shellRule
              ? {
                  field: {
                    value: prefix,
                    set: setPrefix,
                    before: "Yes, and don't ask again for ",
                    after: ' commands',
                    onKey: (e: React.KeyboardEvent<HTMLInputElement>) => {
                      if (e.nativeEvent.isComposing) return;
                      const k = e.key;
                      if (k === 'Enter' || k === 'Escape' || k === 'ArrowUp' || k === 'ArrowDown' || k === 'Tab') {
                        e.preventDefault();
                        e.stopPropagation();
                        if (k === 'Enter') allowAlways();
                        else if (k === 'Escape') no();
                        else if (k === 'ArrowUp') setCursor(0);
                        else if (k === 'ArrowDown') setCursor(2);
                        box.current?.focus();
                      }
                    },
                  },
                }
              : {}),
          },
        ]
      : []),
    { label: `No, and tell ${agent} what to do differently`, hint: '(esc)', run: () => undefined },
  ];
  const tell = options.length - 1;
  options[tell].run = () => {
    setCursor(tell);
    setEditing(true);
  };
  const onTab = () => {
    if (cursor === 0) setAmend('yes'), setEditing(true);
    else if (cursor === tell) setAmend('no'), setEditing(true);
  };
  const guard = useCardKeys(
    box,
    {
      ...menuKeys(options, cursor, setCursor),
      'alt+y': allow,
      'alt+n': no,
      Escape: no,
      tab: onTab,
      ...(always?.editsMode ? { 'shift+tab': allowAlways } : {}),
      ...(aboutCut && p.description ? { 'ctrl+o': () => setAboutOpen((o) => !o) } : {}),
    },
    active,
    p.id,
  );
  const sub = subtitleOf(p, root);
  const r = riskOf(p, root);
  return (
    <section ref={box} className={`pcard cbox dlg${r?.warn ? ' dlg-warn' : ''}`} tabIndex={-1} aria-label={`Permission request: ${w.title}`}>
      <DlgHead r={r} title={w.title} from={p.agent} target={sub} since={p.since} waiting={waiting} />
      <Why r={r} />
      {p.conflict && <div className="warn">{p.conflict} also edited this file. Allowing may overwrite its changes.</div>}
      <ToolDetail p={p} root={root} about={{ open: aboutOpen, cut: aboutCut, setCut: setAboutCut }} />
      {p.decisionReason && <div className="cbox-reason">{p.decisionReason}</div>}
      <div className="cbox-q">{w.question}</div>
      <Menu
        options={options}
        cursor={cursor}
        setCursor={setCursor}
        guard={guard}
        editing={editing ? (amend === 'yes' ? 0 : tell) : undefined}
        amendLabel={amend === 'yes' ? 'Yes' : amend === 'no' ? 'No' : undefined}
        placeholder={amend === 'yes' ? `and tell ${agent} what to do next` : amend === 'no' ? `and tell ${agent} what to do differently` : `Tell ${agent} what to do differently`}
        onEdit={(t) => (amend === 'yes' ? respond({ behavior: 'allow', user: true, note: t }) : denyWith(respond, t))}
        onCancel={() => {
          setEditing(false);
          setAmend(undefined);
          box.current?.focus();
        }}
      />
      <Keys
        items={[
          ['Esc', 'to cancel'],
          ['Tab', 'to amend'],
        ]}
      />
    </section>
  );
}

/** The dim line under the title: the file, relative to the project, for file tools. */
function subtitleOf(p: WirePending, root?: string): string | undefined {
  const path = str(p.input.file_path) || str(p.input.notebook_path);
  return path ? relPath(path, root) : undefined;
}

// ---------------------------------------------------------------- plan

/**
 * ExitPlanMode as the CLI's 'Ready to code?' (2.1.x): the plan under a planMode rule, then 'Claude has
 * written up a plan and is ready to execute. Would you like to proceed?' and its options: 'Yes, and use
 * auto mode' when plan mode was entered from auto (else 'Yes, auto-accept edits'), 'Yes, and switch to
 * Bypass Permissions for this session' when the session may bypass, 'Yes, manually approve edits', and
 * 'No, keep planning' as a text field ('Tell Claude what to change'; Shift+Tab approves with it).
 * With no plan it is the short 'Exit plan mode?' (Yes, and switch to default / auto; No). The CLI's
 * footer 'ctrl+g to edit in <editor>' / 'Plan saved!' is not drawn: the plan file lives outside the
 * project, where the preview column can't open it.
 */
/** The external editor's short name ('ctrl+g to edit in <name>'); undefined when the CLI would not show it. */
function useEditorName(): string | undefined {
  const [name, setName] = useState<string>();
  useEffect(() => {
    let live = true;
    void window.quill.editorName().then((n) => live && setName(n));
    return () => {
      live = false;
    };
  }, []);
  return name;
}

function PlanCard({ p, waiting, respond, active = true, prePlan, canBypass, laneId, home, agent = 'Claude', engine }: CardProps) {
  const box = useRef<HTMLElement>(null);
  const [cursor, setCursor] = useState(0);
  const [feedback, setFeedback] = useState('');
  /** Images pasted into 'Tell Claude what to change': sent with the feedback, or with a Shift+Tab approval. */
  const pics = useDialogImages();
  const fbImages = pics.field('feedback');
  const editor = useEditorName();
  /** Ctrl+G: the plan as you saved it in the editor ('✔ Plan saved!' for 5 s); approval sends it as updatedInput.plan. */
  const [edited, setEdited] = useState<string>();
  const [saved, setSaved] = useState(false);
  const editing = useRef(false);
  useEffect(() => {
    if (!saved) return;
    const t = setTimeout(() => setSaved(false), 5000);
    return () => clearTimeout(t);
  }, [saved]);
  const planFile = str(p.input.planFilePath);
  const original =
    typeof p.input.plan === 'string'
      ? p.input.plan
      : Object.entries(p.input)
          .filter((e): e is [string, string] => typeof e[1] === 'string' && e[0] !== 'planFilePath')
          .map((e) => e[1])
          .sort((x, y) => y.length - x.length)[0] || '';
  const plan = edited ?? original;
  const editPlan = () => {
    // As the CLI, Ctrl+G works whatever the editor; only its hint needs a short name.
    if (!laneId || editing.current) return;
    editing.current = true;
    void window.quill.editInEditor(laneId, plan).then(
      (t) => {
        editing.current = false;
        if (t === null || t === undefined) return;
        const next = t.replace(/\r\n/g, '\n');
        // As the CLI: with a plan file, any save says 'Plan saved!'; without one, only a change does.
        if (next !== plan) setEdited(next);
        if (planFile || next !== plan) setSaved(true);
        box.current?.focus();
      },
      () => (editing.current = false),
    );
  };
  const fromAuto = prePlan === 'auto';
  // No plan written: the CLI's short 'Exit plan mode?' (Yes / No) instead of 'Ready to code?'.
  const empty = !plan.trim();
  // Past Claude Code's limit the plan isn't shown and approval is withheld: only 'No, keep planning' is left.
  const withheld = plan.length > PREVIEW_MAX;
  // An edited plan goes back as the tool's input (the CLI's planEditedLocally: updatedInput { ...input, plan }).
  const approve = (mode: 'acceptEdits' | 'auto' | 'default' | 'bypassPermissions', note?: string, images?: PromptImage[]) =>
    respond({ behavior: 'allow', mode, user: true, ...(note?.trim() ? { note: note.trim() } : {}), ...(images?.length ? { images } : {}), ...(edited !== undefined && edited !== original ? { updatedInput: { ...p.input, plan: edited } } : {}) });
  const keep = () => respond({ behavior: 'deny', interrupt: true, user: true });
  // Shift+Tab: the keep-context approval the CLI picks (accept edits, or auto when it came from auto), with any feedback typed.
  const quick = () => !withheld && approve(fromAuto ? 'auto' : 'acceptEdits', feedback, pics.all());
  const rows: { label: React.ReactNode; run: () => void }[] = withheld
    ? []
    : [
        fromAuto ? { label: 'Yes, and use auto mode', run: () => approve('auto') } : { label: 'Yes, auto-accept edits', run: () => approve('acceptEdits') },
        ...(canBypass && !fromAuto ? [{ label: switchTo('bypassPermissions', engine), run: () => approve('bypassPermissions') }] : []),
        { label: 'Yes, manually approve edits', run: () => approve('default') },
      ];
  const noRow = rows.length;
  // As the CLI: images alone go as '(See attached image)'; nothing at all stops the turn.
  const sendNo = () => {
    const images = pics.all();
    if (!feedback.trim() && !images.length) return keep();
    respond({ behavior: 'deny', message: feedback.trim() || '(See attached image)', typed: true, user: true, ...(images.length ? { images } : {}) });
  };
  const options: Option[] = [
    ...rows,
    {
      label: 'No, keep planning',
      desc: 'shift+tab to approve with this feedback',
      run: sendNo,
      images: fbImages,
      field: {
        value: feedback,
        set: setFeedback,
        before: '',
        after: '',
        placeholder: `Tell ${agent} what to change`,
        label: `Tell ${agent} what to change`,
        onPaste: fbImages.onPaste,
        onKey: (e: React.KeyboardEvent<HTMLInputElement>) => {
          const k = e.key;
          if (fbImages.onKey(e, feedback)) {
            e.preventDefault();
            e.stopPropagation();
          } else if (k === 'Tab' && e.shiftKey) {
            e.preventDefault();
            e.stopPropagation();
            quick();
          } else if (e.ctrlKey && e.code === 'KeyG') {
            e.preventDefault();
            e.stopPropagation();
            editPlan();
          } else if (k === 'Enter' || k === 'Escape' || k === 'ArrowUp' || k === 'ArrowDown') {
            e.preventDefault();
            e.stopPropagation();
            if (k === 'Enter') sendNo();
            else if (k === 'Escape') keep();
            else if (k === 'ArrowUp') setCursor(Math.max(0, noRow - 1));
            else setCursor(0);
            box.current?.focus();
          }
        },
      },
    },
  ];
  const exitOptions: Option[] = [
    { label: fromAuto ? 'Yes, and use auto mode' : switchTo('default', engine), run: () => approve(fromAuto ? 'auto' : 'default') },
    { label: 'No', run: keep },
  ];
  // The plan as a document (app extra): past 8 steps it opens on its own; 'Expand plan' / 'Collapse plan' switch.
  const shape = React.useMemo(() => planShape(plan), [plan]);
  const [docPick, setDocPick] = useState<boolean>();
  const doc = !withheld && (docPick ?? shape.steps > 8);
  const docBody = useRef<HTMLDivElement>(null);
  const [outlineAt, setOutlineAt] = useState<number>();
  const goHeading = (i: number) => {
    setOutlineAt(i);
    const want = shape.heads[i]?.text;
    const el = [...(docBody.current?.querySelectorAll<HTMLElement>('h1, h2, h3') ?? [])].find((h) => h.textContent?.trim() === want);
    el?.scrollIntoView({ block: 'start', behavior: glide() });
  };
  const r = riskOf(p);
  const guard = useCardKeys(
    box,
    empty ? { ...menuKeys(exitOptions, cursor, setCursor), Escape: keep } : { ...menuKeys(options, cursor, setCursor), 'shift+tab': quick, 'ctrl+g': editPlan, Escape: keep },
    active,
    p.id,
  );
  if (empty)
    return (
      <section ref={box} className="pcard cbox dlg cbox-plan" tabIndex={-1} aria-label="Exit plan mode?">
        <DlgHead r={r} title="Exit plan mode?" from={p.agent} since={p.since} waiting={waiting} />
        <div>{agent} wants to exit plan mode</div>
        <Menu options={exitOptions} cursor={cursor} setCursor={setCursor} guard={guard} />
      </section>
    );
  const toggle = !withheld && (
    <>
      <button className="dlg-btn dlg-btn-sm" tabIndex={-1} onClick={() => setDocPick(!doc)} title="App extra: the plan as a document with an outline">
        {doc ? 'Collapse plan' : 'Expand plan'}
      </button>
      {laneId && (
        <button
          className="dlg-btn dlg-btn-sm"
          tabIndex={-1}
          onClick={() => window.dispatchEvent(new CustomEvent(OPINION_EVENT, { detail: { laneId, plan } }))}
          title="App extra: another agent reads the code and reviews this plan, read-only; its answer shows over the prompt"
        >
          Second opinion
        </button>
      )}
      {laneId && (
        <button
          className="dlg-btn dlg-btn-sm"
          tabIndex={-1}
          onClick={() => window.dispatchEvent(new CustomEvent(OPINION_EVENT, { detail: { laneId, plan, loop: true } }))}
          title="App extra: another agent reviews the plan, the review goes back to the agent to revise, and it looks again (up to 2 rounds, until nothing blocks)"
        >
          Critique &amp; revise
        </button>
      )}
    </>
  );
  const proceed = (
    <div className={doc ? 'dlg-docbar' : 'plan-proceed'}>
      {doc && (
        <DlgHead r={r} title="Ready to code?" from={p.agent} since={p.since} waiting={waiting}>
          {toggle}
        </DlgHead>
      )}
      <div className="dim">{agent} has written up a plan and is ready to execute. Would you like to proceed?</div>
      <Menu options={options} cursor={cursor} setCursor={setCursor} guard={guard} />
      {editor && (
        <div className="plan-editfoot">
          <span className="dim">
            ctrl+g to edit in {editor}
            {planFile && ` · ${tildePath(planFile, home)}`}
          </span>
          {saved && (
            <>
              <span className="dim"> · </span>
              <span className="plan-saved">✔ Plan saved!</span>
            </>
          )}
        </div>
      )}
    </div>
  );
  if (doc)
    return (
      <section ref={box} className="pcard cbox dlg cbox-plan dlg-plandoc" tabIndex={-1} aria-label="Plan ready for approval">
        <div className="dim dlg-doc-lead">Here is {agent}&apos;s plan:</div>
        <div className="dlg-doc">
          {shape.heads.length > 1 && (
            <nav className="dlg-outline" aria-label="Plan outline">
              <div className="dlg-outline-h">OUTLINE</div>
              {shape.heads.map((h, i) => (
                <button key={i} tabIndex={-1} className={`dlg-outline-i lvl${h.level}${outlineAt === i ? ' on' : ''}`} onClick={() => goHeading(i)}>
                  {h.n !== undefined && <span className="dim">{h.n}</span>}
                  <span className="ellipsis">{h.text}</span>
                </button>
              ))}
            </nav>
          )}
          <div ref={docBody} className="dlg-doc-body">
            <Rich text={plan} />
          </div>
        </div>
        {proceed}
      </section>
    );
  return (
    <section ref={box} className="pcard cbox dlg cbox-plan" tabIndex={-1} aria-label="Plan ready for approval">
      <DlgHead r={r} title="Ready to code?" from={p.agent} since={p.since} waiting={waiting}>
        {toggle}
      </DlgHead>
      <div>Here is {agent}&apos;s plan:</div>
      <div className="cbox-inner plan">
        {withheld ? (
          <div className="dim">(the plan is too large to be shown in full {'—'} approval is withheld; send feedback asking for a shorter plan, or press Esc)</div>
        ) : (
          <Rich text={plan} />
        )}
      </div>
      {proceed}
    </section>
  );
}

/**
 * A plan's outline and size for the document view: headings (h1-h3, outside code fences; a lone top h1 is the
 * title and is left out), numbered at their top level, and how many list steps it has.
 */
function planShape(plan: string): { heads: { level: number; text: string; n?: number }[]; steps: number } {
  let fence = false;
  let steps = 0;
  const all: { level: number; text: string }[] = [];
  for (const line of plan.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    if (fence) continue;
    const h = /^(#{1,3})\s+(.+?)\s*#*\s*$/.exec(line);
    if (h) all.push({ level: h[1].length, text: h[2].replace(/[*_`]/g, '') });
    else if (/^\s*(\d+[.)]|[-*+])\s+\S/.test(line)) steps++;
  }
  const heads = all[0]?.level === 1 && all.filter((h) => h.level === 1).length === 1 ? all.slice(1) : all;
  const top = Math.min(...heads.map((h) => h.level));
  let n = 0;
  return { heads: heads.map((h) => (h.level === top ? { ...h, n: ++n } : h)), steps };
}

/**
 * EnterPlanMode as the CLI's 'Enter plan mode?': what plan mode does, then two rows without numbers.
 * Yes switches the session to plan mode; No (or Esc) denies and stops the turn, as an empty No does.
 */
function EnterPlanCard({ p, waiting, respond, active = true, agent = 'Claude', engine }: CardProps) {
  const box = useRef<HTMLElement>(null);
  const [cursor, setCursor] = useState(0);
  const no = () => respond({ behavior: 'deny', interrupt: true, user: true });
  const options: Option[] = [
    { label: switchTo('plan', engine), run: () => respond({ behavior: 'allow', mode: 'plan', user: true }) },
    { label: 'No, start implementing now', run: no },
  ];
  const guard = useCardKeys(box, { ...menuKeys(options, cursor, setCursor), Escape: no }, active, p.id);
  return (
    <section ref={box} className="pcard cbox dlg cbox-plan" tabIndex={-1} aria-label="Enter plan mode?">
      <DlgHead r={riskOf(p)} title="Enter plan mode?" from={p.agent} since={p.since} waiting={waiting} />
      <div>{agent} wants to enter plan mode to explore and design an implementation approach.</div>
      <div className="dim cbox-enterplan">
        <div>In plan mode, {agent} will:</div>
        <div> {'·'} Explore the codebase thoroughly</div>
        <div> {'·'} Identify existing patterns</div>
        <div> {'·'} Design an implementation strategy</div>
        <div> {'·'} Present a plan for your approval</div>
      </div>
      <div className="dim">No code changes will be made until you approve the plan.</div>
      <Menu options={options} cursor={cursor} setCursor={setCursor} guard={guard} hideIndexes />
    </section>
  );
}

// ---------------------------------------------------------------- questions

type Question = { question: string; header?: string; multiSelect?: boolean; options: { label: string; description?: string; preview?: string }[] };

/** The CLI's preview box: the focused option's preview in a dim frame, past maxLines a '─── ✂ ─── N lines hidden' rule. */
function PreviewBox({ text, maxLines = 20 }: { text: string; maxLines?: number }) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const hidden = lines.length - maxLines;
  return (
    <div className="ask-preview">
      <pre className="ask-preview-text">{(hidden > 0 ? lines.slice(0, maxLines) : lines).join('\n')}</pre>
      {hidden > 0 && <div className="dim ask-preview-cut">{'─── ✂ ───'} {hidden} lines hidden</div>}
    </div>
  );
}

/**
 * AskUserQuestion: one question per tab, numbered options, Space toggles a multi-select, 'Type something.'
 * answers in your own words, and (with several questions) a final Submit tab to review them. An answered
 * option shows in the success colour with a tick; 'Chat about this' (under a rule) denies with the CLI's
 * request to talk the questions through; the review lists only the answered questions.
 */
function QuestionCard({ p, waiting, respond, active = true, laneId, agent = 'Claude' }: CardProps) {
  const box = useRef<HTMLElement>(null);
  const editor = useEditorName();
  /** Notes per question (the preview layout's 'Notes:'), sent as annotations[question].notes. */
  const [notes, setNotes] = useState<Record<number, string>>({});
  const [notesOn, setNotesOn] = useState(false);
  /** 'Type something.' text brought back from the external editor (Ctrl+G with the cursor on that row). */
  const [draft, setDraft] = useState('');
  /** Images pasted into a question's 'Type something.' or its notes: all of them go with the answers (or with 'Chat about this'). */
  const pics = useDialogImages();
  const toEditor = (text: string): Promise<string | null> => (laneId ? window.quill.editInEditor(laneId, text) : Promise.resolve(null));
  const questions = (Array.isArray(p.input.questions) ? p.input.questions : []) as Question[];
  const n = questions.length;
  /** Tabs: one per question, then Submit when there are several. */
  const tabCount = n > 1 ? n + 1 : 1;
  const [qi, setQi] = useState(0);
  const [cursor, setCursor] = useState(0);
  const [editing, setEditing] = useState(false);
  const [picked, setPicked] = useState<Record<number, string[]>>({});
  const q = qi < n ? questions[qi] : undefined;
  const answered = (all: Record<number, string[]>, i: number) => !!all[i]?.length;
  /** Per question: the picked option's preview and your notes, as the CLI's annotations (only when there is one). */
  const annotations = (all: Record<number, string[]>) => {
    const out: Record<string, { preview?: string; notes?: string }> = {};
    questions.forEach((x, i) => {
      if (x.multiSelect || !x.options.some((o) => typeof o.preview === 'string')) return;
      const pick = x.options.find((o) => o.label === all[i]?.[0]);
      const note = notes[i]?.trim();
      if (pick?.preview || note) out[x.question] = { ...(pick?.preview ? { preview: pick.preview } : {}), ...(note ? { notes: note } : {}) };
    });
    return out;
  };
  const submit = (all: Record<number, string[]>) =>
    respond({
      behavior: 'allow',
      user: true,
      ...(pics.all().length ? { images: pics.all() } : {}),
      updatedInput: { ...p.input, answers: Object.fromEntries(questions.map((x, i) => [x.question, (all[i] ?? []).join(', ')])), annotations: annotations(all) },
    });
  const skip = () => respond({ behavior: 'deny', interrupt: true, user: true });
  const go = (i: number) => {
    setQi(i);
    setCursor(0);
    setEditing(false);
    setNotesOn(false);
    setDraft('');
  };
  /** This question is answered: on to the next unanswered one, else the Submit tab (one question sends at once). */
  const advance = (all: Record<number, string[]>) => {
    if (n === 1) return answered(all, 0) && submit(all);
    const later = questions.findIndex((_, i) => i > qi && !answered(all, i));
    const earlier = questions.findIndex((_, i) => i < qi && !answered(all, i));
    go(later >= 0 ? later : earlier >= 0 ? earlier : n);
  };
  /** Your own words for this question. */
  const own = (text: string) => {
    const t = text.trim();
    if (!t || !q) return setEditing(false);
    const all = { ...picked, [qi]: q.multiSelect ? [...(picked[qi] ?? []).filter((l) => l !== t), t] : [t] };
    setPicked(all);
    advance(all);
    box.current?.focus();
  };
  /** Options with previews (single select): the CLI's side-by-side layout, no 'Type something.' row. */
  const previewMode = !!q && !q.multiSelect && q.options.some((o) => typeof o.preview === 'string');
  const typeRow = q && !previewMode ? q.options.length : -1;
  /** 'Chat about this': a deny that asks Claude to talk the questions through (the CLI's words), answers so far included. */
  const chat = () =>
    respond({
      behavior: 'deny',
      user: true,
      ...(pics.all().length ? { images: pics.all() } : {}),
      message: [
        'The user wants to clarify these questions.',
        '    This means they may have additional information, context or questions for you.',
        '    Take their response into account and then reformulate the questions if appropriate.',
        '    Start by asking them what they would like to clarify.',
        '',
        '    Questions asked:',
        ...questions.flatMap((x, i) => [`- "${x.question}"`, answered(picked, i) ? `  Answer: ${(picked[i] ?? []).join(', ')}` : '  (No answer provided)']),
      ].join('\n'),
    });
  const options: Option[] = q
    ? [
        ...q.options.map((o) => ({
          ...(q.multiSelect ? { check: !!picked[qi]?.includes(o.label) } : {}),
          label: q.multiSelect ? (
            o.label
          ) : picked[qi]?.includes(o.label) ? (
            <span className="cli-picked">
              {o.label} {'✔'}
            </span>
          ) : (
            o.label
          ),
          desc: o.description,
          run: () => {
            const have = picked[qi] ?? [];
            const nextPick = q.multiSelect ? (have.includes(o.label) ? have.filter((l) => l !== o.label) : [...have, o.label]) : [o.label];
            const all = { ...picked, [qi]: nextPick };
            setPicked(all);
            if (!q.multiSelect) advance(all);
          },
        })),
        ...(previewMode
          ? []
          : [
              {
                label: 'Type something.',
                images: pics.field(`type:${qi}`),
                run: () => {
                  setCursor(typeRow);
                  setEditing(true);
                },
              },
            ]),
        ...(q.multiSelect ? [{ label: qi === n - 1 ? 'Submit' : 'Next', run: () => (n === 1 ? answered(picked, 0) && submit(picked) : advance(picked)) }] : []),
        { label: 'Chat about this', run: chat, rule: true },
      ]
    : [
        { label: 'Submit answers', run: () => submit(picked) },
        { label: 'Cancel', run: skip },
      ];
  const keys = menuKeys(options, cursor, setCursor);
  if (q?.multiSelect && cursor < q.options.length) keys[' '] = options[cursor].run;
  if (tabCount > 1) {
    keys.arrowleft = keys['shift+tab'] = () => go((qi + tabCount - 1) % tabCount);
    keys.arrowright = keys.tab = () => go((qi + 1) % tabCount);
  }
  if (previewMode) {
    // As the CLI's preview layout: Up stops at the top, Down from the last option reaches 'Chat about this'; n adds notes.
    const last = options.length - 1;
    keys.arrowup = () => setCursor(Math.max(0, cursor - 1));
    keys.arrowdown = () => setCursor(Math.min(last, cursor + 1));
    keys.n = () => setNotesOn(true);
    // A digit moves the cursor to that option (it does not pick), as in the CLI's preview layout.
    delete keys[String(options.length)];
    q.options.slice(0, 9).forEach((_, i) => (keys[String(i + 1)] = () => setCursor(i)));
  }
  // Ctrl+G on 'Type something.': the answer in the external editor, then the answer line with it.
  if (typeRow >= 0 && cursor === typeRow && laneId)
    keys['ctrl+g'] = () =>
      void toEditor(draft).then((t) => {
        if (t === null || t === undefined) return;
        setDraft(t.replace(/\r\n/g, '\n').replace(/\n+$/, ''));
        setEditing(true);
      });
  const guard = useCardKeys(box, { ...keys, Escape: skip }, active, `${p.id}:${qi}`);
  const answerOf = (i: number) => (picked[i] ?? []).join(', ');
  return (
    <section ref={box} className="pcard cbox dlg cbox-ask" tabIndex={-1} aria-label={`${agent} has a question`}>
      <DlgHead r={riskOf(p)} since={p.since} waiting={waiting}>
        {p.agent && <span className="cbox-from">from the {p.agent} agent</span>}
        {n > 1 && (
          <div className="qtabs">
            <span className={qi === 0 ? 'dim' : undefined}>{'←'}</span>
            {questions.map((x, i) => (
              <button key={i} tabIndex={-1} className={`qtab${i === qi ? ' on' : ''}${answered(picked, i) ? ' done' : ''}`} onClick={() => go(i)}>
                <span className="st-qtab-lamp" aria-label={answered(picked, i) ? 'answered' : undefined} /> {x.header || `Q${i + 1}`}
              </button>
            ))}
            <button tabIndex={-1} className={`qtab qtab-submit${qi === n ? ' on' : ''}`} onClick={() => go(n)}>
              Submit
            </button>
            <span className={qi === n ? 'dim' : undefined}>{'→'}</span>
          </div>
        )}
        {n > 1 && (
          // Studio (design Q1, 2026-11-27): which question you are on as a segment counter.
          <span className="st-qstep" aria-hidden="true">
            <span className="st-qstep-seg">{questions.map((_, i) => <i key={i} className={i <= qi ? 'on' : ''} />)}</span>
            <span className="st-qstep-n">{Math.min(qi + 1, n)} / {n}</span>
          </span>
        )}
      </DlgHead>
      {q ? (
        <>
          <div className="cbox-q">
            {n === 1 && q.header && <span className="qhead">{q.header}</span>}
            <b>{q.question}</b>
            {q.multiSelect && <span className="dim"> (space to toggle)</span>}
          </div>
          {previewMode ? (
            <>
              <div className="ask-split">
                <div className={`cmenu ask-opts${guard.armed ? '' : ' off'}`} role="listbox">
                  {q.options.map((o, i) => {
                    const on = picked[qi]?.includes(o.label);
                    return (
                      <button
                        key={i}
                        role="option"
                        tabIndex={-1}
                        aria-selected={i === cursor}
                        className={`cmenu-row${i === cursor ? ' on' : ''}${on ? ' ask-picked' : ''}`}
                        onMouseMove={() => i !== cursor && setCursor(i)}
                        onClick={(e) => guard.may(e) && options[i].run()}
                      >
                        <span className="cur" aria-hidden="true">{i === cursor ? '❯' : ' '}</span>
                        <span className="dlg-cap" aria-label={`${i + 1}.`}>
                          {i + 1}
                        </span>
                        <span className="txt">
                          {o.label}
                          {on && ' ✔'}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <div className="ask-side">
                  <PreviewBox text={(cursor < q.options.length ? q.options[cursor].preview : undefined) || 'No preview available'} />
                  <div className="ask-notes">
                    <span className="ask-notes-k">Notes:</span>
                    {notesOn ? (
                      <input
                        className="cmenu-input"
                        autoFocus
                        value={notes[qi] ?? ''}
                        placeholder="Add notes on this design…"
                        aria-label="Notes"
                        spellCheck={false}
                        onChange={(e) => setNotes({ ...notes, [qi]: e.target.value })}
                        onPaste={pics.field(`notes:${qi}`).onPaste}
                        onKeyDown={(e) => {
                          if (pics.field(`notes:${qi}`).onKey(e, notes[qi] ?? '')) {
                            e.preventDefault();
                            e.stopPropagation();
                            return;
                          }
                          const done = () => {
                            e.preventDefault();
                            e.stopPropagation();
                            setNotesOn(false);
                            box.current?.focus();
                          };
                          if (e.key === 'Escape') done();
                          else if (e.key === 'Enter') {
                            done();
                            if (cursor < q.options.length) options[cursor].run();
                          } else if (laneId && e.ctrlKey && !e.altKey && e.code === 'KeyG') {
                            e.preventDefault();
                            e.stopPropagation();
                            const el = e.currentTarget;
                            void toEditor(notes[qi] ?? '').then((t) => {
                              if (t !== null && t !== undefined) setNotes((all) => ({ ...all, [qi]: t.replace(/\r\n/g, '\n').replace(/\n+$/, '') }));
                              el.focus();
                            });
                          }
                        }}
                      />
                    ) : (
                      <span className="dim ask-notes-v">{notes[qi] || 'press n to add notes'}</span>
                    )}
                  </div>
                  <ImageChips f={pics.field(`notes:${qi}`)} focused={notesOn} />
                </div>
              </div>
              <div className="cmenu">
                <div className="cmenu-rule" aria-hidden="true" />
                <button
                  role="option"
                  tabIndex={-1}
                  aria-selected={cursor === options.length - 1}
                  className={`cmenu-row${cursor === options.length - 1 ? ' on' : ''}`}
                  onMouseMove={() => setCursor(options.length - 1)}
                  onClick={(e) => guard.may(e) && chat()}
                >
                  <span className="cur" aria-hidden="true">{cursor === options.length - 1 ? '❯' : ' '}</span>
                  <span className="txt">Chat about this</span>
                </button>
              </div>
            </>
          ) : (
            <Menu
              options={options}
              cursor={cursor}
              setCursor={setCursor}
              guard={guard}
              editing={editing ? typeRow : undefined}
              placeholder="Type something."
              onEdit={own}
              initial={draft}
              onEditor={laneId ? toEditor : undefined}
              onCancel={() => {
                setEditing(false);
                box.current?.focus();
              }}
            />
          )}
        </>
      ) : (
        <>
          <div className="cbox-q">
            <b>Review your answers</b>
          </div>
          {questions.some((_, i) => !answered(picked, i)) && <div className="warn">You have not answered all questions</div>}
          <div className="qreview">
            {questions.map((x, i) =>
              answered(picked, i) ? (
                <div key={i}>
                  <div>{x.question}</div>
                  <div className="cli-picked qreview-a">
                    {'→'} {answerOf(i)}
                  </div>
                </div>
              ) : null,
            )}
          </div>
          <div className="cbox-q dim">Ready to submit your answers?</div>
          <Menu options={options} cursor={cursor} setCursor={setCursor} guard={guard} />
        </>
      )}
      {previewMode ? (
        <Keys
          items={[
            ['Enter', 'to select'],
            ['↑/↓', 'to navigate'],
            ['n', 'to add notes'],
            n > 1 && ['Tab', 'to switch questions'],
            notesOn && !!editor && ['ctrl+g', `to edit in ${editor}`],
            ['Esc', 'to cancel'],
          ]}
        />
      ) : (
        <Keys
          items={[
            ['Enter', 'to select'],
            [n > 1 ? 'Tab/Arrow keys' : '↑/↓', 'to navigate'],
            typeRow >= 0 && cursor === typeRow && !!editor && ['ctrl+g', `to edit in ${editor}`],
            ['Esc', 'to cancel'],
          ]}
        />
      )}
    </section>
  );
}

// ---------------------------------------------------------------- dialogs Claude Code asks the app to draw

const pstr = (p: WirePending, k: string) => str(p.dialog?.payload[k]);
/** Esc settles a dialog as dismissed: Claude Code then applies the dialog's default. */
const dismiss = (respond: (d: Decision) => void) => respond({ behavior: 'answer', cancelled: true });

/**
 * auto_mode_outside_reads (claude.exe 2.1.325): 'Read outside the working directories' / 'Allow this read
 * outside the working directories?', the options in the order and words Claude Code sends (allow, block,
 * ask_again, allow_once), its explainer dim under the read. The answer is the option's value.
 */
function OutsideReadsCard({ p, waiting, respond, active = true, home }: CardProps) {
  const box = useRef<HTMLElement>(null);
  const [cursor, setCursor] = useState(0);
  const raw = Array.isArray(p.dialog?.payload.options) ? (p.dialog!.payload.options as { value?: unknown; label?: unknown }[]) : [];
  const options: Option[] = raw
    .filter((o) => typeof o.value === 'string' && typeof o.label === 'string')
    .map((o) => ({ label: o.label as string, run: () => respond({ behavior: 'answer', value: o.value }) }));
  const guard = useCardKeys(box, { ...menuKeys(options, cursor, setCursor), Escape: () => dismiss(respond) }, active, p.id);
  const path = pstr(p, 'path');
  const tool = pstr(p, 'toolName') || 'Read';
  return (
    <section ref={box} className="pcard cbox dlg dlg-warn" tabIndex={-1} aria-label={pstr(p, 'title') || 'Read outside the working directories'}>
      <DlgHead r={riskOf(p)} title={pstr(p, 'title') || 'Read outside the working directories'} since={p.since} waiting={waiting} />
      <div className="cbox-inner">
        <div className="cmd">
          {tool}({tildePath(path, home)})
        </div>
        {pstr(p, 'explainer') && <div className="dim">{pstr(p, 'explainer')}</div>}
      </div>
      <div className="cbox-q">{pstr(p, 'question') || 'Allow this read outside the working directories?'}</div>
      <Menu options={options} cursor={cursor} setCursor={setCursor} guard={guard} />
      <Keys items={[['Esc', 'to cancel']]} />
    </section>
  );
}

/** 'claude-opus-5-5' -> 'Opus 5.5', as Claude Code names a model in its dialogs. */
const modelDisplay = (m: string) => {
  const x = /^claude-([a-z]+)-(\d+)(?:-(\d+))?/i.exec(m);
  return x ? `${x[1][0].toUpperCase()}${x[1].slice(1)} ${x[2]}${x[3] && x[3].length < 3 ? `.${x[3]}` : ''}` : m;
};
/** Claude Code's support pages for a flagged message (claude.exe 2.1.325 njs()). */
const refusalUrl = (model: string) => (/^claude-opus-5(?:-|$)/.test(model) ? 'https://support.claude.com/en/articles/16049681' : 'https://support.claude.com/en/articles/8106465');

/**
 * refusal_fallback_prompt (claude.exe 2.1.325 HEe): the warning-coloured 'Session paused' box when the
 * model's safeguards flag a message: '<Model>'s safeguards flagged this message...', any guidance text dim,
 * then 'Switch to <fallback>' / 'Edit prompt and retry with <model>'. Esc cancels (the classic refusal).
 * The CLI's per-category paragraphs (cyber, bio...) are not copied: only the general lead is.
 */
function RefusalCard({ p, waiting, respond, active = true }: CardProps) {
  const box = useRef<HTMLElement>(null);
  const [cursor, setCursor] = useState(0);
  const orig = pstr(p, 'originalModel');
  const fb = pstr(p, 'fallbackModel');
  const options: Option[] = [
    { label: fb ? `Switch to ${modelDisplay(fb)}` : 'Switch to the fallback model', run: () => respond({ behavior: 'answer', value: 'retry_fallback' }) },
    { label: orig ? `Edit prompt and retry with ${modelDisplay(orig)}` : 'Edit prompt and retry', run: () => respond({ behavior: 'answer', value: 'edit_prompt' }) },
  ];
  const guard = useCardKeys(box, { ...menuKeys(options, cursor, setCursor), Escape: () => dismiss(respond) }, active, p.id);
  const lead = orig
    ? `${modelDisplay(orig)}'s safeguards flagged this message. This sometimes happens with safe, normal conversations.`
    : "This model's safeguards flagged this message. This sometimes happens with safe, normal conversations.";
  return (
    <section ref={box} className="pcard cbox dlg cbox-warn" tabIndex={-1} aria-label="Session paused">
      <DlgHead title="Session paused" since={p.since} waiting={waiting} />
      <div>
        {lead} You can learn more: {refusalUrl(orig)}
      </div>
      {pstr(p, 'guidanceText') && <div className="dim">{pstr(p, 'guidanceText').slice(0, 512)}</div>}
      <Menu options={options} cursor={cursor} setCursor={setCursor} guard={guard} />
      <Keys items={[['Esc', 'to cancel']]} />
    </section>
  );
}

type FieldSchema = { type?: string; title?: string; description?: string; enum?: unknown[]; enumNames?: string[]; oneOf?: { const?: unknown; title?: string }[]; items?: { enum?: unknown[]; anyOf?: { const?: unknown; title?: string }[] }; default?: unknown; format?: string };
type Field = { name: string; schema: FieldSchema; required: boolean };
/** An enum field's choices as [value, label] (enum + enumNames, or oneOf const/title). */
const choicesOf = (f: FieldSchema): [unknown, string][] =>
  f.oneOf ? f.oneOf.map((o) => [o.const, o.title ?? String(o.const)]) : f.enum ? f.enum.map((v, i) => [v, f.enumNames?.[i] ?? String(v)]) : [];
const multiOf = (f: FieldSchema): [unknown, string][] =>
  f.type === 'array' ? (f.items?.anyOf ? f.items.anyOf.map((o) => [o.const, o.title ?? String(o.const)]) : (f.items?.enum ?? []).map((v) => [v, String(v)])) : [];

/**
 * An MCP server asks for input (claude.exe 2.1.325): 'MCP server "<name>" requests your input' in the
 * permission colour, its message under the title, one row per field ('❯' on the current one, a red '*' while
 * a required one is unset, a green '✔' once set, 'not set' dim), the field's description dim under it, then
 * 'Accept' / 'Decline'. URL mode: 'MCP server "<name>" wants to open a URL', the URL, then 'Open in browser'
 * (then 'Open again' / 'I'm done, continue') or 'Cancel'. Esc cancels.
 */
function ElicitationCard({ p, waiting, respond, active = true }: CardProps) {
  const box = useRef<HTMLElement>(null);
  const pl = p.dialog?.payload ?? {};
  const server = pstr(p, 'displayName') || pstr(p, 'serverName');
  const schema = (pl.requestedSchema ?? {}) as { properties?: Record<string, FieldSchema>; required?: string[] };
  const fields: Field[] = Object.entries(schema.properties ?? {}).map(([name, s]) => ({ name, schema: s ?? {}, required: (schema.required ?? []).includes(name) }));
  const [values, setValues] = useState<Record<string, unknown>>(() =>
    Object.fromEntries(fields.filter((f) => f.schema.default !== undefined).map((f) => [f.name, f.schema.default])),
  );
  const [at, setAt] = useState(0); // fields, then the button row
  const [btn, setBtn] = useState<'accept' | 'decline'>('accept');
  const [open, setOpen] = useState<string>(); // the expanded choice list
  const [opt, setOpt] = useState(0);
  const [errs, setErrs] = useState<Set<string>>(new Set());
  const [opened, setOpened] = useState(false);
  const url = pl.mode === 'url' ? pstr(p, 'url') : '';
  const isSet = (v: unknown) => v !== undefined && v !== '' && !(Array.isArray(v) && v.length === 0);
  const set = (name: string, v: unknown) => {
    setValues((x) => {
      const y = { ...x };
      if (isSet(v)) y[name] = v;
      else delete y[name];
      return y;
    });
    setErrs((e) => (e.has(name) ? new Set([...e].filter((n) => n !== name)) : e));
  };
  const accept = () => {
    const missing = fields.filter((f) => f.required && !isSet(values[f.name])).map((f) => f.name);
    if (missing.length) {
      setErrs(new Set(missing));
      setAt(fields.findIndex((f) => f.name === missing[0]));
      return;
    }
    const content: Record<string, unknown> = {};
    for (const f of fields) {
      const v = values[f.name];
      if (!isSet(v)) continue;
      content[f.name] = (f.schema.type === 'number' || f.schema.type === 'integer') && typeof v === 'string' ? Number(v) : v;
    }
    respond({ behavior: 'answer', action: 'accept', content });
  };
  const cur = at < fields.length ? fields[at] : undefined;
  const list = cur ? (cur.schema.type === 'array' ? multiOf(cur.schema) : choicesOf(cur.schema)) : [];
  const keys: Record<string, () => void> = url
    ? {
        arrowleft: () => setBtn((b) => (b === 'accept' ? 'decline' : 'accept')),
        arrowright: () => setBtn((b) => (b === 'accept' ? 'decline' : 'accept')),
        enter: () => {
          if (btn === 'decline') return respond({ behavior: 'answer', action: opened ? 'accept' : 'decline' });
          window.open(url);
          setOpened(true);
        },
        Escape: () => respond({ behavior: 'answer', action: 'cancel' }),
      }
    : {
        Escape: () => (open ? setOpen(undefined) : respond({ behavior: 'answer', action: 'cancel' })),
        arrowup: () => (open ? setOpt((i) => Math.max(0, i - 1)) : setAt((i) => Math.max(0, i - 1))),
        arrowdown: () => (open ? setOpt((i) => Math.min(list.length - 1, i + 1)) : setAt((i) => Math.min(fields.length, i + 1))),
        arrowleft: () => (open ? setOpen(undefined) : at === fields.length ? setBtn((b) => (b === 'accept' ? 'decline' : 'accept')) : undefined),
        arrowright: () => {
          if (at === fields.length) return setBtn((b) => (b === 'accept' ? 'decline' : 'accept'));
          if (cur && list.length && !open) setOpen(cur.name), setOpt(Math.max(0, list.findIndex(([v]) => v === values[cur.name])));
        },
        ' ': () => {
          if (!cur) return;
          if (cur.schema.type === 'boolean') return set(cur.name, values[cur.name] === undefined ? true : !values[cur.name]);
          if (open && list[opt]) {
            const v = list[opt][0];
            if (cur.schema.type === 'array') {
              const was = Array.isArray(values[cur.name]) ? (values[cur.name] as unknown[]) : [];
              set(cur.name, was.includes(v) ? was.filter((x) => x !== v) : [...was, v]);
            } else set(cur.name, v), setOpen(undefined);
          }
        },
        enter: () => {
          if (at === fields.length) return btn === 'accept' ? accept() : respond({ behavior: 'answer', action: 'decline' });
          if (open && cur && cur.schema.type !== 'array' && list[opt]) set(cur.name, list[opt][0]);
          setOpen(undefined);
          setAt((i) => Math.min(fields.length, i + 1));
        },
        backspace: () => cur && !open && cur.schema.type !== 'string' && cur.schema.type !== 'number' && cur.schema.type !== 'integer' && set(cur.name, undefined),
      };
  const guard = useCardKeys(box, keys, active, p.id);
  useEffect(() => {
    if (active && !(cur && (cur.schema.type === 'string' || cur.schema.type === 'number' || cur.schema.type === 'integer') && !choicesOf(cur.schema).length)) box.current?.focus();
  }, [at, active]);
  const title = url ? `MCP server “${server}” wants to open a URL` : pstr(p, 'title') || `MCP server “${server}” requests your input`;
  const label = (f: Field, v: unknown) => {
    const c = (f.schema.type === 'array' ? multiOf(f.schema) : choicesOf(f.schema)).find(([x]) => x === v);
    return c ? c[1] : String(v);
  };
  const Btn = ({ on, text, kind }: { on: boolean; text: string; kind: 'ok' | 'bad' }) => (
    <span className={`elic-btn${on ? ` on ${kind}` : ''}`}>
      {on ? '❯' : ' '} {text}
    </span>
  );
  return (
    <section ref={box} className="pcard cbox dlg dlg-warn" tabIndex={-1} aria-label={title}>
      <DlgHead r={riskOf(p)} title={title} since={p.since} waiting={waiting} />
      <Why r={riskOf(p)} />
      {pstr(p, 'message') && <div className="cbox-reason">{pstr(p, 'message')}</div>}
      {url ? (
        <>
          <div className="cbox-inner">
            <div className="cmd">{url}</div>
          </div>
          {opened && <div className="dim">Waiting for the server to confirm completion…</div>}
          <div className="elic-btns">
            <Btn on={btn === 'accept'} text={opened ? 'Open again' : 'Open in browser'} kind="ok" />
            <Btn on={btn === 'decline'} text={opened ? "I'm done, continue" : 'Cancel'} kind={opened ? 'ok' : 'bad'} />
          </div>
          <Keys
            items={[
              ['Enter', 'to select'],
              ['←/→', 'to choose'],
              ['Esc', 'to cancel'],
            ]}
          />
        </>
      ) : (
        <>
          <div className="elic-fields">
            {fields.map((f, i) => {
              const on = i === at;
              const v = values[f.name];
              const hasV = isSet(v);
              const err = errs.has(f.name);
              const mark = err ? <span className="elic-err">‼</span> : hasV ? <span className="elic-ok">✔</span> : f.required ? <span className="elic-err">*</span> : ' ';
              const t = f.schema.type;
              const choices = t === 'array' ? multiOf(f.schema) : choicesOf(f.schema);
              let value: React.ReactNode;
              if (t === 'boolean') value = hasV ? (v ? '☒' : '☐') : on ? <span className="dim">☐</span> : <span className="dim elic-unset">not set</span>;
              else if (choices.length)
                value = (
                  <>
                    {on && <span className="dim">{open === f.name ? '▾' : '▸'} </span>}
                    {hasV ? (Array.isArray(v) ? v.map((x) => label(f, x)).join(', ') : label(f, v)) : <span className="dim elic-unset">not set</span>}
                  </>
                );
              else if (on)
                value = (
                  <input
                    className="cmenu-input cmenu-inline elic-input"
                    autoFocus
                    type={f.schema.format === 'password' ? 'password' : 'text'}
                    value={typeof v === 'string' || typeof v === 'number' ? String(v) : ''}
                    placeholder="Type something…"
                    aria-label={f.schema.title || f.name}
                    spellCheck={false}
                    onChange={(e) => set(f.name, e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Escape') {
                        e.preventDefault();
                        e.stopPropagation();
                        if (e.key === 'Escape') respond({ behavior: 'answer', action: 'cancel' });
                        else setAt((x) => (e.key === 'ArrowUp' ? Math.max(0, x - 1) : Math.min(fields.length, x + 1)));
                      }
                    }}
                  />
                );
              else value = hasV ? String(f.schema.format === 'password' ? '••••••' : v) : <span className="dim elic-unset">not set</span>;
              return (
                <div key={f.name} className="elic-field">
                  <div className={`elic-row${on ? ' on' : ''}`} onMouseDown={() => setAt(i)}>
                    <span className="cur">{on ? '❯' : ' '}</span> {mark} <span className="elic-name">{f.schema.title || f.name}</span>: {value}
                  </div>
                  {open === f.name && on && (
                    <div className="elic-opts">
                      {choices.map(([cv, cl], k) => {
                        const picked = t === 'array' ? Array.isArray(v) && v.includes(cv) : v === cv;
                        return (
                          <div key={k} className={`elic-opt${k === opt ? ' on' : ''}`}>
                            <span className="cur">{k === opt ? '❯' : ' '}</span> <span className={picked ? 'elic-ok' : ''}>{t === 'array' ? (picked ? '☒' : '☐') : picked ? '◉' : '◯'}</span> {cl}
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {f.schema.description && <div className="dim elic-desc">{f.schema.description}</div>}
                </div>
              );
            })}
          </div>
          <div className="elic-btns" onMouseDown={() => setAt(fields.length)}>
            <Btn on={at === fields.length && btn === 'accept'} text="Accept" kind="ok" />
            <Btn on={at === fields.length && btn === 'decline'} text="Decline" kind="bad" />
          </div>
          <Keys
            items={[
              ['Esc', 'to cancel'],
              ['↑/↓', 'to navigate'],
              !!cur && cur.schema.type === 'boolean' && ['Space', 'to toggle'],
              !!cur && list.length > 0 && (open ? ['Space', 'to select'] : ['→', 'to expand']),
            ]}
          />
        </>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- batch approvals (app extra: the CLI has no batch dialog)

/** A tool permission ask (not a plan, question or dialog): the kind a batch can hold. */
const isToolAsk = (p: WirePending) => !p.dialog && p.tool !== 'ExitPlanMode' && p.tool !== 'EnterPlanMode' && p.tool !== 'AskUserQuestion';

/** Sessions where you picked 'One by one': the standard box walks the queue until it is down to one ask. */
const oneByOne = new Set<string>();

/** Lines an edit or write would add and remove (the hunks main sent, else the edit text itself). */
function changeCounts(p: WirePending): { add: number; del: number } | undefined {
  if (p.hunks?.length) {
    let add = 0;
    let del = 0;
    for (const h of p.hunks) for (const l of h.lines) l.startsWith('+') ? add++ : l.startsWith('-') ? del++ : 0;
    return { add, del };
  }
  const edits = p.tool === 'Edit' ? [p.input] : p.tool === 'MultiEdit' && Array.isArray(p.input.edits) ? (p.input.edits as Record<string, unknown>[]) : undefined;
  if (edits)
    return edits.reduce<{ add: number; del: number }>((a, e) => {
      const d = diffParts(str(e.old_string), str(e.new_string));
      return { add: a.add + d.added.length, del: a.del + d.removed.length };
    }, { add: 0, del: 0 });
  if (p.tool === 'Write') return { add: str(p.input.content).replace(/\n$/, '').split('\n').length, del: p.existingLines ?? 0 };
  return undefined;
}

/** A batch row's short text: 'Read StoreDrill.tsx', 'Search "labor_pct" in src/reports', 'Run npm run build'. */
function shortAsk(p: WirePending, root?: string): string {
  const i = p.input;
  const file = base(str(i.file_path) || str(i.notebook_path));
  switch (p.tool) {
    case 'Read':
    case 'NotebookRead':
      return `Read ${file}`;
    case 'Glob':
      return `Find ${str(i.pattern)}${str(i.path) ? ` in ${relPath(str(i.path), root)}` : ''}`;
    case 'Grep':
      return `Search "${str(i.pattern)}"${str(i.path) ? ` in ${relPath(str(i.path), root)}` : ''}`;
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return `Edit ${file}`;
    case 'Write':
      return `${p.existingLines === null || p.existingLines === undefined ? 'Create' : 'Overwrite'} ${file}`;
    case 'Bash':
    case 'PowerShell':
      return `Run ${str(i.command).split('\n')[0]}`;
    case 'WebFetch': {
      try {
        return `Fetch ${new URL(str(i.url)).host}`;
      } catch {
        return `Fetch ${str(i.url)}`;
      }
    }
    case 'WebSearch':
      return `Search the web for "${str(i.query)}"`;
    default: {
      const mcp = mcpParts(p);
      if (mcp) return `${mcp.server} - ${mcp.tool}`;
      const c = cliTool(p.tool, i, root);
      return c.arg ? `${c.label}(${c.arg})` : c.label;
    }
  }
}

/**
 * Several asks queued at once (parallel agents): one box with a short row per ask (badge, what, which agent,
 * how long it waited, its own Yes / No). 'Approve N' allows the safe rows that are ticked (reads and edits
 * inside the project); shell, network, MCP and anything outside the project never get a tick and need their
 * own answer. 'One by one' walks them in the standard box; 'Deny all' is the CLI's Esc (deny with interrupt,
 * which denies every queued ask). A row's No denies only that ask, without stopping the turn.
 */
function BatchCard({ p, asks, laneId, respond, active = true, root, waiting, onOneByOne }: CardProps & { asks: WirePending[]; onOneByOne: () => void }) {
  const box = useRef<HTMLElement>(null);
  const [cursor, setCursor] = useState(0);
  const [off, setOff] = useState<Set<number>>(new Set());
  const [open, setOpen] = useState<number>();
  const at = Math.min(cursor, asks.length - 1);
  const risks = asks.map((a) => riskOf(a, root)!);
  const answer = (a: WirePending, d: Decision) => (a.id === p.id ? respond(d) : laneId && window.quill.respond(laneId, a.id, d));
  const yes = (a: WirePending) => answer(a, { behavior: 'allow', user: true });
  const no = (a: WirePending) => answer(a, { behavior: 'deny', user: true });
  const bulk = asks.filter((a, i) => risks[i].safe && !off.has(a.id));
  // The asks behind the front one first, so the front box does not jump while they settle.
  const approve = () => [...bulk].reverse().forEach(yes);
  const denyAll = () => respond({ behavior: 'deny', interrupt: true, user: true });
  const tick = (a: WirePending) => setOff((s) => (s.has(a.id) ? new Set([...s].filter((x) => x !== a.id)) : new Set([...s, a.id])));
  const guard = useCardKeys(
    box,
    {
      arrowup: () => setCursor((at + asks.length - 1) % asks.length),
      arrowdown: () => setCursor((at + 1) % asks.length),
      y: () => yes(asks[at]),
      n: () => no(asks[at]),
      ' ': () => risks[at].safe && tick(asks[at]),
      enter: () => setOpen((o) => (o === asks[at].id ? undefined : asks[at].id)),
      ...(bulk.length ? { a: approve } : {}),
      o: onOneByOne,
      d: denyAll,
      Escape: denyAll,
    },
    active,
    `${asks.map((a) => a.id)}|${bulk.map((a) => a.id)}`,
  );
  const agents = new Set(asks.map((a) => a.agent ?? 'main')).size;
  const oldest = Math.min(...asks.map((a) => a.since ?? Date.now()));
  const hidden = (waiting ?? 0) + 1 - asks.length;
  return (
    <section ref={box} className="pcard cbox dlg dlg-batch" tabIndex={-1} aria-label={`${asks.length} permission requests`}>
      <DlgHead r={{ label: 'BATCH', icon: 'batch', warn: false, safe: false }} title={`${asks.length} permission requests`} waiting={hidden > 0 ? hidden : undefined}>
        {agents > 1 && <span className="dim dlg-batch-n">{agents} agents</span>}
        <span className="dlg-tag">APP EXTRA</span>
      </DlgHead>
      <div className={`dlg-batch-rows${guard.armed ? '' : ' off'}`} role="listbox">
        {asks.map((a, i) => {
          const c = changeCounts(a);
          return (
            <React.Fragment key={a.id}>
              <div role="option" aria-selected={i === at} className={`dlg-batch-row${i === at ? ' on' : ''}`} onMouseMove={() => i !== at && setCursor(i)}>
                {risks[i].safe ? (
                  <button role="checkbox" aria-checked={!off.has(a.id)} aria-label="Include in Approve" tabIndex={-1} className={`dlg-check${off.has(a.id) ? '' : ' on'}`} onClick={() => tick(a)}>
                    {off.has(a.id) ? '' : '✔'}
                  </button>
                ) : (
                  <span />
                )}
                <Badge r={risks[i]} />
                <span className="dlg-batch-what">
                  <span className="ellipsis">{shortAsk(a, root)}</span>
                  {c && EDIT.has(a.tool) && (
                    <span className="dlg-batch-count">
                      <span className="dlg-add">+{c.add}</span> <span className="dlg-del">−{c.del}</span>
                    </span>
                  )}
                  <button className="dlg-link" tabIndex={-1} onClick={() => setOpen(open === a.id ? undefined : a.id)}>
                    {open === a.id ? 'hide' : EDIT.has(a.tool) || a.tool === 'Write' ? 'diff' : 'details'}
                  </button>
                </span>
                <span className="dim ellipsis">{a.agent ?? 'main'}</span>
                <span className="dim">
                  <Waited since={a.since} word="" />
                </span>
                <span className="dlg-batch-yn">
                  <button className="dlg-btn dlg-btn-sm" tabIndex={-1} onClick={(e) => guard.may(e) && yes(a)}>
                    Yes
                  </button>
                  <button className="dlg-btn dlg-btn-sm" tabIndex={-1} onClick={(e) => guard.may(e) && no(a)}>
                    No
                  </button>
                </span>
              </div>
              {open === a.id && (
                <div className="dlg-batch-detail">
                  <Why r={risks[i]} />
                  <ToolDetail p={a} root={root} />
                </div>
              )}
            </React.Fragment>
          );
        })}
      </div>
      <div className="dlg-batch-foot">
        <button
          className="dlg-btn pri"
          tabIndex={-1}
          disabled={!bulk.length}
          onClick={(e) => guard.may(e) && approve()}
          title={`Safe = reads and edits inside ${root ? base(root) : 'the project'}. Shell, network and MCP are never included.`}
        >
          Approve {bulk.length} <kbd className="dlg-kbd">A</kbd>
        </button>
        <button className="dlg-btn" tabIndex={-1} onClick={(e) => guard.may(e) && onOneByOne()}>
          One by one <kbd className="dlg-kbd">O</kbd>
        </button>
        <button className="dlg-btn" tabIndex={-1} onClick={(e) => guard.may(e) && denyAll()}>
          Deny all <kbd className="dlg-kbd">D</kbd>
        </button>
        <span className="dlg-fill" />
        <Keys
          items={[
            ['↑↓', 'row'],
            ['y / n', 'answer row'],
            ['Esc', 'to cancel'],
          ]}
        />
      </div>
    </section>
  );
}

export function PendingCard(props: CardProps) {
  const [, redraw] = useState(0);
  const lane = props.laneId;
  const asks = [props.p, ...(props.p.queued ?? [])].filter(isToolAsk);
  if (lane && asks.length < 2) oneByOne.delete(lane);
  if (lane && isToolAsk(props.p) && asks.length > 1 && !oneByOne.has(lane))
    return (
      <BatchCard
        {...props}
        asks={asks}
        onOneByOne={() => {
          oneByOne.add(lane);
          redraw((x) => x + 1);
        }}
      />
    );
  if (props.p.dialog?.kind === 'auto_mode_outside_reads') return <OutsideReadsCard {...props} />;
  if (props.p.dialog?.kind === 'refusal_fallback_prompt') return <RefusalCard {...props} />;
  if (props.p.dialog?.kind === 'mcp_elicitation') return <ElicitationCard {...props} />;
  if (props.p.tool === 'ExitPlanMode') return <PlanCard {...props} />;
  if (props.p.tool === 'EnterPlanMode') return <EnterPlanCard {...props} />;
  if (props.p.tool === 'AskUserQuestion') return <QuestionCard {...props} />;
  return <ToolCard {...props} />;
}

// ---------------------------------------------------------------- workspace trust

/**
 * The CLI's first-run question for a folder, shown in place of the prompt when the session opens someone
 * else's repo: what its project settings switch on (allow rules, hooks, MCP servers) before anything runs.
 * 'Yes, proceed' remembers the folder; 'No, exit' closes the session.
 */
export function TrustCard({ note, home, active = true, agent = 'Claude', onYes, onNo }: {
  note: { dir: string; allow: string[]; hooks: string[]; mcp: string[]; files: string[] };
  home?: string;
  active?: boolean;
  /** The agent's name, as in the boxes. */
  agent?: string;
  onYes: () => void;
  onNo: () => void;
}) {
  const box = useRef<HTMLElement>(null);
  const [cursor, setCursor] = useState(0);
  const options: Option[] = [
    { label: 'Yes, proceed', run: onYes },
    { label: 'No, exit', hint: '(esc)', run: onNo },
  ];
  const guard = useCardKeys(box, { ...menuKeys(options, cursor, setCursor), Escape: onNo }, active, note.dir);
  useEffect(() => {
    if (active) requestAnimationFrame(() => box.current?.focus());
  }, [active]);
  const tilde = (p: string) => (home && p.toLowerCase().startsWith(home.toLowerCase()) ? `~${p.slice(home.length)}` : p).replace(/\\/g, '/');
  const group = (title: string, xs: string[]) =>
    xs.length > 0 && (
      <div className="trustc-group">
        <div className="dim">{title}</div>
        {xs.map((x, i) => (
          <div key={i} className="cmd">{x}</div>
        ))}
      </div>
    );
  return (
    <section ref={box} className="pcard cbox dlg trustc" tabIndex={-1} aria-label="Do you trust the files in this folder?">
      <DlgHead title="Do you trust the files in this folder?" />
      <div className="dim trustc-dir">{tilde(note.dir)}</div>
      <div className="cbox-q">
        {agent === 'Claude' ? 'Claude Code' : agent} may read, write, or execute files contained in this directory. This can pose security risks, so only use files from trusted sources.
      </div>
      <div className="cbox-inner">
        {group('Allow rules (run without asking)', note.allow)}
        {group('Hooks (run on their own)', note.hooks)}
        {group('MCP servers', note.mcp)}
        <div className="dim trustc-from">From {note.files.map(tilde).join(', ')}</div>
      </div>
      <Menu options={options} cursor={cursor} setCursor={setCursor} guard={guard} />
      <Keys
        items={[
          ['Enter', 'to confirm'],
          ['Esc', 'to exit'],
        ]}
      />
    </section>
  );
}

/**
 * Esc Esc on an empty prompt: the CLI's message selector. Your messages, newest last with the cursor on it;
 * Up / Down move, Enter continues to the restore options, Esc cancels. It replaces the prompt like a dialog.
 */
export function RewindPicker({ items, onPick, onCancel }: { items: { id: number; text: string; at?: Date }[]; onPick: (i: number) => void; onCancel: () => void }) {
  const box = useRef<HTMLElement>(null);
  const [cur, setCur] = useState(items.length - 1);
  useEffect(() => box.current?.focus(), []);
  useEffect(() => {
    box.current?.querySelector('.cmenu-row.on')?.scrollIntoView({ block: 'nearest' });
  }, [cur]);
  return (
    <section
      ref={box}
      className="pcard cbox st-rw"
      tabIndex={-1}
      aria-label="Rewind"
      onKeyDown={(e) => {
        if (e.ctrlKey || e.altKey || e.metaKey) return;
        const stop = () => (e.preventDefault(), e.stopPropagation());
        if (e.key === 'ArrowUp') stop(), setCur(Math.max(0, cur - 1));
        else if (e.key === 'ArrowDown') stop(), setCur(Math.min(items.length - 1, cur + 1));
        else if (e.key === 'Enter') stop(), onPick(cur);
        else if (e.key === 'Escape') stop(), onCancel();
      }}
    >
      <div className="cbox-title">Rewind</div>
      <div className="cbox-sub">Restore the code and/or conversation to the point before{'\u2026'}</div>
      <div className="cmenu rw-pick" role="listbox">
        {items.map((m, i) => (
          <button key={m.id} role="option" tabIndex={-1} aria-selected={i === cur} className={`cmenu-row${i === cur ? ' on' : ''}`} onMouseMove={() => i !== cur && setCur(i)} onClick={() => onPick(i)}>
            <span className="cur" aria-hidden="true">{i === cur ? '\u276f' : ' '}</span>
            <span className="st-rw-n" aria-hidden="true">{i + 1}</span>
            <span className="txt ellipsis">{m.text.replace(/\s+/g, ' ').trim()}</span>
            {m.at && <span className="st-rw-t">{new Date(m.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>}
          </button>
        ))}
      </div>
      <div className="cbox-foot st-rw-foot"><kbd>{'\u2191\u2193'}</kbd> pick a message <kbd>Enter</kbd> to continue <kbd>Esc</kbd> to cancel</div>
    </section>
  );
}
