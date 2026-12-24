// The preview column's editor: CodeMirror 6 in the app's graphite palette and the chat's monospace.
// Kept small on purpose (no autocomplete, no folding, no minimap): it is for quick fixes, not an IDE.
import { useEffect, useRef } from 'react';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { python } from '@codemirror/lang-python';
import { sql } from '@codemirror/lang-sql';
import { bracketMatching, HighlightStyle, indentOnInput, syntaxHighlighting, type LanguageSupport } from '@codemirror/language';
import { unifiedMergeView } from '@codemirror/merge';
import { search, searchKeymap } from '@codemirror/search';
import { Compartment, EditorState, RangeSet, RangeSetBuilder, StateEffect, StateField, Text, type Extension, type Range } from '@codemirror/state';
import { Decoration, drawSelection, EditorView, gutter, GutterMarker, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, keymap, lineNumbers, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { tags as t } from '@lezer/highlight';
import type { Hunk } from '../../core/tools';
import { getWrap, onWrap } from './ui';

/** A language for the file name, or none (plain text). */
function langFor(path: string): LanguageSupport | null {
  const name = (path.split('/').pop() ?? '').toLowerCase();
  const ext = name.includes('.') ? name.split('.').pop()! : '';
  switch (ext) {
    case 'js': case 'mjs': case 'cjs': return javascript();
    case 'jsx': return javascript({ jsx: true });
    case 'ts': case 'mts': case 'cts': return javascript({ typescript: true });
    case 'tsx': return javascript({ typescript: true, jsx: true });
    case 'json': case 'jsonc': return json();
    case 'md': case 'mdx': return markdown();
    case 'css': case 'scss': case 'less': return css();
    case 'html': case 'htm': case 'vue': case 'svelte': return html();
    case 'py': return python();
    case 'sql': return sql();
    default: return null;
  }
}

// The same syntax colours as the read-only preview (Shiki's GitHub Dark Default), so a file looks the
// same in File, Diff and the editor.
const colours = HighlightStyle.define([
  { tag: [t.keyword, t.operatorKeyword, t.modifier, t.controlKeyword, t.definitionKeyword, t.moduleKeyword], color: '#ff7b72' },
  { tag: [t.string, t.special(t.string), t.regexp, t.url], color: '#a5d6ff' },
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: '#8b949e', fontStyle: 'italic' },
  { tag: [t.number, t.bool, t.null, t.atom, t.constant(t.name), t.standard(t.name)], color: '#79c0ff' },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.macroName], color: '#d2a8ff' },
  { tag: [t.typeName, t.className, t.namespace, t.definition(t.typeName)], color: '#ffa657' },
  { tag: [t.propertyName, t.attributeName], color: '#79c0ff' },
  { tag: [t.tagName, t.angleBracket], color: '#7ee787' },
  { tag: [t.heading], color: '#79c0ff', fontWeight: '600' },
  { tag: [t.strong], fontWeight: '700' },
  { tag: [t.emphasis], fontStyle: 'italic' },
  { tag: [t.link], color: '#a5d6ff', textDecoration: 'underline' },
  { tag: [t.invalid], color: '#f6a8b8' },
]);

const graphite = EditorView.theme(
  {
    '&': { height: '100%', color: 'var(--ink-2)', backgroundColor: 'transparent', fontSize: '12.5px' },
    '&.cm-focused': { outline: 'none' },
    '.cm-scroller': { fontFamily: "'Cascadia Code', var(--mono)", lineHeight: '1.6', overflow: 'auto' },
    '.cm-content': { caretColor: 'var(--ink-0)', padding: '8px 0' },
    '.cm-line': { padding: '0 14px 0 2px' },
    '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--ink-0)' },
    '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': { backgroundColor: 'rgb(var(--tint-rgb) / 0.14)' },
    '.cm-gutters': { backgroundColor: 'transparent', color: 'var(--ink-4)', border: 'none' },
    '.cm-lineNumbers .cm-gutterElement': { padding: '0 14px 0 14px' },
    '.cm-activeLine': { backgroundColor: 'rgb(var(--tint-rgb) / 0.035)' },
    '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--ink-2)' },
    '.cm-matchingBracket, &.cm-focused .cm-matchingBracket': { backgroundColor: 'rgb(var(--tint-rgb) / 0.12)', color: 'inherit', outline: 'none' },
    '.cm-nonmatchingBracket': { color: 'var(--err-text)' },
    '.cm-searchMatch': { backgroundColor: 'rgb(var(--tint-rgb) / 0.12)', outline: '1px solid var(--line-4)' },
    '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'rgb(var(--tint-rgb) / 0.26)' },
    '.cm-panels': { backgroundColor: 'var(--plate)', color: 'var(--ink-2)' },
    '.cm-panels.cm-panels-top': { borderBottom: '1px solid var(--line-2)' },
    '.cm-panel.cm-search': { padding: '6px 8px', fontFamily: 'var(--font)', fontSize: '12px' },
    '.cm-panel.cm-search input, .cm-panel.cm-search button': { fontFamily: 'inherit', fontSize: '12px', color: 'var(--ink-1)' },
    '.cm-textfield': { backgroundColor: 'rgb(var(--c-080809-rgb) / 0.5)', border: '1px solid var(--line-3)', borderRadius: '6px', padding: '3px 6px' },
    '.cm-textfield:focus': { outline: 'none', borderColor: 'var(--line-4)' },
    '.cm-button': { backgroundImage: 'none', backgroundColor: 'var(--lift)', border: '1px solid var(--line-3)', borderRadius: '6px', padding: '3px 8px' },
    '.cm-button:hover': { backgroundColor: 'var(--lift-2)' },
    '.cm-panel.cm-search label': { color: 'var(--ink-3)' },
    '.cm-panel.cm-search [name=close]': { color: 'var(--ink-3)', fontSize: '16px' },
    // Compare (disk vs mine): the same tints as the Diff view.
    '.cm-insertedLine, .cm-changedLine': { backgroundColor: 'rgb(var(--done-rgb) / 0.12)' },
    '.cm-deletedChunk': { backgroundColor: 'rgb(var(--err-rgb) / 0.12)', color: 'var(--err-text)' },
    '.cm-changedText': { background: 'rgb(var(--done-rgb) / 0.22)' },
    '.cm-deletedChunk .cm-deletedText': { background: 'rgb(var(--err-rgb) / 0.24)' },
    '.cm-changeGutter': { width: '3px', paddingLeft: '0' },
    '.cm-changedLineGutter': { backgroundColor: 'var(--done)' },
    '.cm-deletedLineGutter': { backgroundColor: 'var(--err)' },
  },
  { dark: true },
);

// Soft wrapping: a wrapped line's continuation rows start under its own indentation (a hanging indent),
// so wrapped code still reads as nested. Each visible line gets padding = its indent and a negative
// text-indent of the same, so the first row stays put. Line numbers sit on the first row (CodeMirror's
// gutter aligns to the top of the line block).
const indentCache = new Map<number, Decoration>();
const hangFor = (cols: number) => {
  let d = indentCache.get(cols);
  if (!d) indentCache.set(cols, (d = Decoration.line({ attributes: { style: `padding-left: calc(${cols}ch + 2px); text-indent: -${cols}ch` } })));
  return d;
};
function hangDecos(view: EditorView): DecorationSet {
  const b = new RangeSetBuilder<Decoration>();
  const tab = view.state.tabSize;
  let last = -1;
  for (const { from, to } of view.visibleRanges) {
    for (let pos = from; pos <= to; ) {
      const line = view.state.doc.lineAt(pos);
      pos = line.to + 1;
      if (line.from <= last) continue;
      last = line.from;
      let cols = 0;
      let i = 0;
      for (; i < line.text.length; i++) {
        const c = line.text[i];
        if (c === ' ') cols++;
        else if (c.charCodeAt(0) === 9) cols += tab - (cols % tab);
        else break;
      }
      if (cols > 0 && i < line.length) b.add(line.from, line.from, hangFor(Math.min(cols, 40)));
    }
  }
  return b.finish();
}
const hangingIndent = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = hangDecos(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged) this.decorations = hangDecos(u.view);
    }
  },
  { decorations: (v) => v.decorations },
);
const wrapExt = (on: boolean): Extension => (on ? [EditorView.lineWrapping, hangingIndent] : []);
/** Follow the app-wide wrap setting (Alt+Z) in this view; returns the unsubscribe. */
function followWrap(view: EditorView, slot: Compartment) {
  return onWrap(() => view.dispatch({ effects: slot.reconfigure(wrapExt(getWrap())) }));
}

const base = (path: string): Extension[] => {
  const lang = langFor(path);
  return [
    lineNumbers(),
    highlightSpecialChars(),
    drawSelection(),
    bracketMatching(),
    syntaxHighlighting(colours),
    graphite,
    EditorView.editorAttributes.of({ class: 'ed-cm' }),
    ...(lang ? [lang] : []),
  ];
};

// ---- marks Claude puts on the file: an edit landing (follow edits) and a walkthrough step's range.
/** A decoration layer that a single effect replaces; mapped through edits so it stays on its lines. */
function layer() {
  const set = StateEffect.define<DecorationSet>();
  const field = StateField.define<DecorationSet>({
    create: () => Decoration.none,
    update: (deco, tr) => {
      for (const e of tr.effects) if (e.is(set)) return e.value;
      return deco.map(tr.changes);
    },
    provide: (f) => EditorView.decorations.from(f),
  });
  return { set, field };
}
const flashLayer = layer();
const rangeLayer = layer();
/** How long an edit's highlight stays (the CSS fade runs over the same time). */
export const FLASH_MS = 2400;
const addLine = Decoration.line({ class: 'fe-add' });
const rangeLine = Decoration.line({ class: 'wt-range' });
/** Lines an edit removed, shown where they were (red), fading out. */
class Removed extends WidgetType {
  constructor(readonly lines: string[]) {
    super();
  }
  eq(o: Removed) {
    return o.lines.join('\n') === this.lines.join('\n');
  }
  toDOM() {
    const box = document.createElement('div');
    box.className = 'fe-del';
    for (const l of this.lines) {
      const row = document.createElement('div');
      row.className = 'fe-del-line';
      row.textContent = l || ' ';
      box.appendChild(row);
    }
    return box;
  }
}
/** The decorations for an edit that just landed, against the file as it is now (the hunks' new side). */
function flashDecos(doc: Text, hunks: Hunk[] | undefined, created: boolean): { deco: DecorationSet; first?: number } {
  const out: Range<Decoration>[] = [];
  let first: number | undefined;
  if (created || !hunks?.length) {
    if (!created) return { deco: Decoration.none };
    for (let n = 1; n <= Math.min(doc.lines, 400); n++) out.push(addLine.range(doc.line(n).from));
    return { deco: Decoration.set(out), first: 1 };
  }
  for (const h of hunks) {
    let n = h.newStart;
    let del: string[] = [];
    const flush = () => {
      if (!del.length) return;
      const inside = n <= doc.lines;
      out.push(Decoration.widget({ widget: new Removed(del), block: true, side: inside ? -1 : 1 }).range(inside ? doc.line(n).from : doc.length));
      first ??= Math.min(n, doc.lines);
      del = [];
    };
    for (const l of h.lines) {
      const c = l[0];
      if (c === '\\') continue; // '\ No newline at end of file'
      if (c === '-') {
        del.push(l.slice(1));
        continue;
      }
      flush();
      if (c === '+' && n <= doc.lines) {
        out.push(addLine.range(doc.line(n).from));
        first ??= n;
      }
      n++;
    }
    flush();
  }
  return { deco: Decoration.set(out, true), first };
}

// ---- the change gutter (follow edits): a bar beside the line numbers for lines changed this turn and
// lines changed earlier (since the last commit). Mapped through edits, so it stays on its lines while
// Claude's next edit lands or you type.
class ChangeMark extends GutterMarker {
  constructor(readonly cls: string) {
    super();
  }
  eq(o: ChangeMark) {
    return o.cls === this.cls;
  }
  toDOM() {
    const d = document.createElement('div');
    d.className = this.cls;
    return d;
  }
}
const nowMark = new ChangeMark('fe-gm fe-gm-now');
const earlierMark = new ChangeMark('fe-gm fe-gm-before');
const setChangeMarks = StateEffect.define<RangeSet<GutterMarker>>();
const changeMarks = StateField.define<RangeSet<GutterMarker>>({
  create: () => RangeSet.empty,
  update: (v, tr) => {
    for (const e of tr.effects) if (e.is(setChangeMarks)) return e.value;
    return v.map(tr.changes);
  },
});
const changeGutter = [changeMarks, gutter({ class: 'fe-gutter', markers: (v) => v.state.field(changeMarks) })];
/** Line numbers (1-based) changed this turn and earlier; a line in both counts as this turn. */
export type ChangeLines = { now: number[]; earlier: number[] };
function changeMarkSet(doc: Text, m: ChangeLines | null): RangeSet<GutterMarker> {
  if (!m) return RangeSet.empty;
  const now = new Set(m.now);
  const all = [...new Set([...m.now, ...m.earlier])].filter((n) => n >= 1 && n <= doc.lines).sort((a, b) => a - b);
  const b = new RangeSetBuilder<GutterMarker>();
  for (const n of all) {
    const at = doc.line(n).from;
    b.add(at, at, now.has(n) ? nowMark : earlierMark);
  }
  return b.finish();
}

export type EditorApi = {
  text: () => string;
  /** The current text is what's on disk now (after a save or a reload). */
  markClean: (savedText?: string) => void;
  /** Swap in the disk text with the smallest change, so the cursor and scroll stay put. */
  replace: (text: string) => void;
  focus: () => void;
  /** An edit just landed: scroll to it, new lines fade in green and removed ones flash red, then clear. */
  flash: (hunks: Hunk[] | undefined, created?: boolean) => void;
  /** Highlight lines start..end (a walkthrough step) and bring them into view; null clears. */
  mark: (range: { start: number; end: number } | null) => void;
  /** The change gutter: lines changed this turn / earlier (null clears). */
  changes: (m: ChangeLines | null) => void;
};

/** The smallest single change turning a into b (common prefix and suffix kept). */
function minimalChange(a: string, b: string) {
  let from = 0;
  const max = Math.min(a.length, b.length);
  while (from < max && a.charCodeAt(from) === b.charCodeAt(from)) from++;
  let ea = a.length;
  let eb = b.length;
  while (ea > from && eb > from && a.charCodeAt(ea - 1) === b.charCodeAt(eb - 1)) ea--, eb--;
  return { from, to: ea, insert: b.slice(from, eb) };
}

/** An editable file. initial: the text to start with; clean: the text on disk (dirty when they differ). */
export function CodeEditor({ path, initial, clean, line, onDirty, onSave, onReady, onCursor, apiRef }: {
  path: string;
  initial: string;
  clean: string;
  /** Put the cursor on this line (1-based) and centre it. */
  line?: number;
  onDirty: (dirty: boolean) => void;
  /** The cursor's line and column and the line count, on every move (Studio's status line). */
  onCursor?: (ln: number, col: number, lines: number) => void;
  onSave: () => void;
  /** The editor is up and apiRef is set (a flash or range waiting for it can apply now). */
  onReady?: () => void;
  apiRef: React.MutableRefObject<EditorApi | null>;
}) {
  const host = useRef<HTMLDivElement>(null);
  const cb = useRef({ onDirty, onSave, onReady, onCursor });
  cb.current = { onDirty, onSave, onReady, onCursor };

  useEffect(() => {
    let baseline = Text.of(clean.split(/\r?\n/));
    const wrapSlot = new Compartment();
    const view = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: initial,
        extensions: [
          changeGutter,
          ...base(path),
          wrapSlot.of(wrapExt(getWrap())),
          history(),
          highlightActiveLine(),
          highlightActiveLineGutter(),
          indentOnInput(),
          search({ top: true }),
          keymap.of([
            { key: 'Mod-s', preventDefault: true, run: () => (cb.current.onSave(), true) },
            ...searchKeymap,
            ...historyKeymap,
            ...defaultKeymap,
            indentWithTab,
          ]),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) cb.current.onDirty(!u.state.doc.eq(baseline));
            if (cb.current.onCursor && (u.selectionSet || u.docChanged)) {
              const head = u.state.selection.main.head;
              const l = u.state.doc.lineAt(head);
              cb.current.onCursor(l.number, head - l.from + 1, u.state.doc.lines);
            }
          }),
          flashLayer.field,
          rangeLayer.field,
        ],
      }),
    });
    const dirty = () => !view.state.doc.eq(baseline);
    apiRef.current = {
      text: () => view.state.doc.toString(),
      markClean: (saved) => {
        baseline = saved === undefined ? view.state.doc : Text.of(saved.split(/\r?\n/));
        cb.current.onDirty(dirty());
      },
      replace: (text) => {
        const lf = text.replace(/\r\n/g, '\n');
        const { scrollTop, scrollLeft } = view.scrollDOM;
        const c = minimalChange(view.state.doc.toString(), lf);
        baseline = Text.of(lf.split('\n'));
        if (c.from !== c.to || c.insert) view.dispatch({ changes: c });
        view.scrollDOM.scrollTop = scrollTop;
        view.scrollDOM.scrollLeft = scrollLeft;
        cb.current.onDirty(dirty());
      },
      focus: () => view.focus(),
      flash: (hunks, created = false) => {
        const { deco, first } = flashDecos(view.state.doc, hunks, created);
        if (first === undefined) return;
        const at = view.state.doc.line(first).from;
        view.dispatch({ effects: [flashLayer.set.of(deco), EditorView.scrollIntoView(at, { y: 'center' })] });
        clearTimeout(flashTimer);
        flashTimer = setTimeout(() => !gone && view.dispatch({ effects: flashLayer.set.of(Decoration.none) }), FLASH_MS);
      },
      mark: (range) => {
        const doc = view.state.doc;
        if (!range || range.start > doc.lines) return void view.dispatch({ effects: rangeLayer.set.of(Decoration.none) });
        const end = Math.min(range.end, doc.lines);
        const lines: Range<Decoration>[] = [];
        for (let n = range.start; n <= end; n++) lines.push(rangeLine.range(doc.line(n).from));
        const at = doc.line(range.start).from;
        // A short range sits in the middle; a long one starts near the top so its first lines show.
        const fits = (end - range.start + 1) * view.defaultLineHeight < view.scrollDOM.clientHeight * 0.7;
        view.dispatch({ effects: [rangeLayer.set.of(Decoration.set(lines)), EditorView.scrollIntoView(at, fits ? { y: 'center' } : { y: 'start', yMargin: 24 })] });
      },
      changes: (m) => view.dispatch({ effects: setChangeMarks.of(changeMarkSet(view.state.doc, m)) }),
    };
    let flashTimer: ReturnType<typeof setTimeout> | undefined;
    let gone = false;
    const offWrap = followWrap(view, wrapSlot);
    cb.current.onDirty(dirty());
    if (line && line <= view.state.doc.lines) {
      const at = view.state.doc.line(line).from;
      view.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: 'center' }) });
    }
    cb.current.onReady?.();
    return () => {
      gone = true;
      clearTimeout(flashTimer);
      offWrap();
      apiRef.current = null;
      view.destroy();
    };
  }, []);

  return <div className="ed-host" ref={host} />;
}

/** Read-only: your text with the disk version's lines shown where they differ (red = disk, green = yours). */
export function CompareView({ path, disk, mine }: { path: string; disk: string; mine: string }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const wrapSlot = new Compartment();
    const view = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: mine,
        extensions: [...base(path), wrapSlot.of(wrapExt(getWrap())), EditorState.readOnly.of(true), EditorView.editable.of(false), unifiedMergeView({ original: disk.replace(/\r\n/g, '\n'), mergeControls: false, gutter: true })],
      }),
    });
    const offWrap = followWrap(view, wrapSlot);
    return () => {
      offWrap();
      view.destroy();
    };
  }, [path, disk, mine]);
  return <div className="ed-host" ref={host} />;
}
