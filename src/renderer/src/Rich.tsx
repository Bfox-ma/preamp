import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { tokenize, tokenizeCached, tokenStyle, type ThemedToken } from './highlight';
import { hasPlaceholder, jsonBlock, measures, parseDiffBlock, parseHttp, type DiffRow, parseTree, svgOf } from '../../core/renderers';
import { CopyButton, Modal } from './ui';
import { DraftLane } from './Draft';
import { IMAGE_PATH, viewImage } from './ChatImages';
import { MermaidRack } from './MermaidRack';
import { HttpRack, JsonTree, SvgRack, TreeRack } from './VisualRenderers';
import { Checklist, Choices, Command, Dots, FileFold, Rack, ReplyExtras, SHELL_LANGS } from './Renderers';

/** Opens a file link from a reply in the pane's Files preview (at the line, when the link gives one). */
export const OpenFile = createContext<((path: string, line?: number) => void) | null>(null);

/** True around the part of a reply still being written: its blocks stay code until they are whole. */
const Streaming = createContext(false);

/** A code block coloured with the same theme as the file preview. tree: another way to see it (JSON as a tree), shown
 *  first, with Tree | Raw in the block's head. */
export function CodeBlock({ code, lang, maxLines, tree }: { code: string; lang?: string; maxLines?: number; tree?: React.ReactNode }) {
  const [raw, setRaw] = useState(false);
  // Keep the previous colouring until the new one is ready, so streaming code doesn't flicker plain. Code seen
  // before (a remount, a finished reply) colours on the first render from the tokenize cache.
  const [tokens, setTokens] = useState<ThemedToken[][] | null>(() => tokenizeCached(code, lang) ?? null);
  /** When Shiki last ran for this block: a block still streaming is tokenized at most every 250 ms. */
  const lastRun = useRef(0);
  useEffect(() => {
    const hit = tokenizeCached(code, lang);
    if (hit !== undefined) return void setTokens(hit);
    let live = true;
    const run = () => {
      lastRun.current = Date.now();
      tokenize(code, lang).then((t) => live && setTokens(t), () => {});
    };
    const wait = lastRun.current + 250 - Date.now();
    const t = wait > 0 ? setTimeout(run, wait) : (run(), undefined);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [code, lang]);
  const all = code.split('\n');
  const lines = maxLines ? all.slice(0, maxLines) : all;
  return (
    <div className="codeblock" data-lang={lang || undefined}>
      {!maxLines && (
        <div className="codeblock-head">
          <span className="codeblock-lang">{lang ?? ''}</span>
          {tree && (
            <span className="codeblock-views" role="group" aria-label="Show">
              <button className={`codeblock-copy${raw ? '' : ' on'}`} aria-pressed={!raw} onClick={() => setRaw(false)}>Tree</button>
              <button className={`codeblock-copy${raw ? ' on' : ''}`} aria-pressed={raw} onClick={() => setRaw(true)}>Raw</button>
            </span>
          )}
          <CopyButton className="codeblock-copy" text={() => code} title="Copy code" />
        </div>
      )}
      {maxLines && lang && <div className="codeblock-lang">{lang}</div>}
      {tree && !raw ? tree : <pre className="code">
        {lines.map((l, i) => (
          <div key={i} className="code-line">
            {tokens?.[i] && tokens[i].map((t) => t.content).join('') === l
              ? tokens[i].map((t, j) => <span key={j} style={tokenStyle(t)}>{t.content}</span>)
              : l || ' '}
          </div>
        ))}
        {maxLines && all.length > maxLines && <div className="code-line faint">... {all.length - maxLines} more lines</div>}
      </pre>}
    </div>
  );
}

/** A ```diff block as a diff: green and red rows with their line numbers, or Raw as it was written. */
function DiffBlock({ rows, src }: { rows: DiffRow[]; src: string }) {
  const [raw, setRaw] = useState(false);
  const width = Math.max(0, ...rows.map((r) => String(r.n ?? '').length));
  return (
    <div className="codeblock diffblock" data-lang="diff">
      <div className="codeblock-head">
        <span className="codeblock-lang">diff</span>
        <span className="codeblock-views">
          <button className={`codeblock-copy${raw ? ' on' : ''}`} aria-pressed={raw} title="The diff as text" onClick={() => setRaw(!raw)}>Raw</button>
        </span>
        <CopyButton className="codeblock-copy" text={() => src} title="Copy the diff" />
      </div>
      {raw ? (
        <pre className="code">{src.split('\n').map((l, i) => <div key={i} className="code-line">{l || ' '}</div>)}</pre>
      ) : (
        <div className={`cdiff${width ? '' : ' no-ln'}`} style={{ ['--lnw' as string]: `${width}ch` }}>
          {rows.map((r, i) =>
            r.kind === 'add' || r.kind === 'del' || r.kind === 'ctx' ? (
              <div key={i} className={`cdl ${r.kind}`}>
                <span className="cln">{r.n ?? ''}</span>
                <span className="sg">{r.kind === 'add' ? '+' : r.kind === 'del' ? '-' : ' '}</span>
                <span className="tx">{r.text}</span>
              </div>
            ) : (
              <div key={i} className={`cdb-${r.kind}`}>{r.text}</div>
            ),
          )}
        </div>
      )}
    </div>
  );
}

// Stable across renders: react-markdown rebuilds everything when these identities change.
const PLUGINS = [remarkGfm];
/** Inline code that reads as a file path: C:\x\y, ~/x, ./x, or a relative path with a folder and a file
 *  name (src/a.ts, docs/x.md:12). */
const PATH_LIKE = /^(?:[a-z]:[\\/]|~[\\/]|\.{1,2}[\\/]|(?:[\w.@-]+[\\/])+[\w.@ -]+\.\w+(?::\d+(?::\d+)?)?$)[^\n<>|"*?]*$/i;

/** A path in a reply: Ctrl+click opens it (a text file of this project in Files, anything else in its Windows app). */
function PathCode({ text }: { text: string }) {
  const open = useContext(OpenFile);
  const lane = useContext(DraftLane);
  const [note, setNote] = useState('');
  const [fold, setFold] = useState(false);
  // file:line: Alt+click folds the lines open right here (ADR 0027, design 7B).
  const at = /^(.*?):(\d+)(?::\d+)?$/.exec(text.trim());
  const lineRef = at && !/^[a-z]$/i.test(at[1]) ? { path: at[1], line: Number(at[2]) } : undefined;
  return (
    <>
    <code
      className="inline-code path-code"
      title={note || (IMAGE_PATH.test(text.trim()) ? 'Ctrl+click to view' : lineRef ? 'Ctrl+click to open · Alt+click to show the lines here' : 'Ctrl+click to open')}
      onClick={(e) => {
        if (e.altKey && lineRef) {
          e.preventDefault();
          setFold(!fold);
          return;
        }
        if (!(e.ctrlKey || e.metaKey) || !lane) return;
        e.preventDefault();
        const raw = text.trim();
        // An image opens in the app's own viewer, not Photos.
        if (IMAGE_PATH.test(raw)) return viewImage(lane, raw);
        void window.quill.openPathFromChat(lane, raw).then((r) => {
          if (r === 'preview' && open) {
            const m = /^(.*?):(\d+)(?::\d+)?$/.exec(raw);
            open(m && !/^[a-z]$/i.test(m[1]) ? m[1] : raw, m ? Number(m[2]) : undefined);
          } else if (r === 'missing') setNote('No such file');
        });
      }}
    >
      {text}
    </code>
    {fold && lineRef && <FileFold path={lineRef.path} line={lineRef.line} onOpen={open ? () => open(lineRef.path, lineRef.line) : undefined} />}
    </>
  );
}

const PLAIN = new Set(['', 'text', 'txt', 'plain', 'plaintext', 'tree']);
/** An ordinary fenced block: drawn as what it is once it is whole and reads as that (VisualRenderers.tsx), else code. */
function Fenced({ src, lang }: { src: string; lang?: string }) {
  const streaming = useContext(Streaming);
  const code = <CodeBlock code={src} lang={lang} />;
  const kind = (lang ?? '').toLowerCase();
  const read = useMemo(() => {
    if (streaming) return undefined;
    if (kind === 'json') return { json: jsonBlock(src) };
    if (kind === 'svg') return { svg: svgOf(src) };
    if (kind === 'http') return { http: parseHttp(src) };
    if (kind === 'diff' || kind === 'patch') return { diff: parseDiffBlock(src) };
    return PLAIN.has(kind) ? { tree: parseTree(src) } : undefined;
  }, [src, kind, streaming]);
  if (streaming) return code;
  if (kind === 'mermaid') return <MermaidRack src={src} />;
  if (read?.json) return <CodeBlock code={src} lang={lang} tree={<JsonTree value={read.json} />} />;
  if (read?.diff) return <DiffBlock rows={read.diff} src={src} />;
  if (read?.svg) return <SvgRack svg={read.svg} src={src} />;
  if (read?.http) return <HttpRack ask={read.http} />;
  if (read?.tree) return <TreeRack rows={read.tree} src={src} />;
  return code;
}

const COMPONENTS: Components = {
  pre: ({ children }) => <>{children}</>,
  code: ({ className, children }) => {
    const src = String(children ?? '');
    const lang = /language-([\w#+.-]+)/.exec(className ?? '')?.[1];
    // Chat renderers (ADR 0027, Renderers.tsx): fenced blocks Claude writes for the app.
    if (lang === 'choices') return <Choices src={src} />;
    if (lang && SHELL_LANGS.has(lang.toLowerCase()) && src.replace(/\n$/, '').split('\n').length <= 6 && !hasPlaceholder(src)) return <Command src={src} />;
    if (lang || src.includes('\n')) return <Fenced src={src.replace(/\n$/, '')} lang={lang} />;
    return PATH_LIKE.test(src.trim()) ? <PathCode text={src} /> : <code className="inline-code">{src}</code>;
  },
  a: ({ href, children }) => <Link href={href}>{children}</Link>,
  // Task items print as text, as the CLI draws them.
  input: ({ type, checked }) => (type === 'checkbox' ? <>{checked ? '[x] ' : '[ ] '}</> : null),
  table: ({ node }) => <DocTable node={node as unknown as HNode} />,
  // A task list is a Checklist rack (ADR 0027, design 4B).
  ul: ({ node, className, children }) => {
    if (!String(className ?? '').includes('contains-task-list')) return <ul className={className}>{children}</ul>;
    const lis = kids(node as unknown as HNode, 'li');
    const items = lis.map((li) => {
      const box = (li.children ?? []).find((c) => c.type === 'element' && c.tagName === 'input');
      const rest = (li.children ?? []).filter((c) => c !== box);
      const flat = rest.flatMap((c) => (c.type === 'element' && c.tagName === 'p' ? (c.children ?? []) : [c]));
      return { done: !!box?.properties?.checked, text: flat.map(textOf).join('').trim(), node: flat.map((c, i) => hastToReact(c, i)) };
    });
    return <Checklist items={items} />;
  },
};

/** A hast node, as react-markdown hands it over. */
type HNode = { type: string; tagName?: string; value?: string; properties?: Record<string, unknown>; children?: HNode[] };
const textOf = (n: HNode): string => (n.type === 'text' ? (n.value ?? '') : (n.children ?? []).map(textOf).join(''));
const kids = (n: HNode | undefined, tag: string): HNode[] => (n?.children ?? []).filter((c) => c.type === 'element' && c.tagName === tag);

/** A hast element's children back as React (cell content keeps its inline code, bold and links). */
function hastToReact(n: HNode, key: number | string): React.ReactNode {
  if (n.type === 'text') return n.value;
  if (n.type !== 'element') return null;
  const ch = (n.children ?? []).map((c, i) => hastToReact(c, i));
  if (n.tagName === 'code') return <code key={key} className="inline-code">{ch}</code>;
  if (n.tagName === 'strong') return <strong key={key}>{ch}</strong>;
  if (n.tagName === 'em') return <em key={key}>{ch}</em>;
  if (n.tagName === 'a') return <Link key={key} href={String(n.properties?.href ?? '')}>{ch}</Link>;
  return <React.Fragment key={key}>{ch}</React.Fragment>;
}

/**
 * A markdown table as a real table (2026-11-25, the user's ask; ADR 0026 amendment): a recessed well, the header in
 * printed labels, a machined rule between rows, cells that wrap instead of running off the side, the markdown's
 * alignment kept.
 */
function DocTable({ node }: { node: HNode }) {
  const head = kids(kids(node, 'thead')[0], 'tr')[0];
  const body = kids(kids(node, 'tbody')[0], 'tr');
  const cells = (tr?: HNode) => (tr?.children ?? []).filter((c) => c.type === 'element' && (c.tagName === 'th' || c.tagName === 'td'));
  const hcells = cells(head);
  const rows = body.map(cells);
  const cols = Math.max(hcells.length, ...rows.map((r) => r.length));
  if (!cols) return null;
  const align = Array.from({ length: cols }, (_, i) => String((rows[0]?.[i] ?? hcells[i])?.properties?.align ?? 'left') as React.CSSProperties['textAlign']);
  return <TableRack hcells={hcells} rows={rows} cols={cols} align={align} />;
}

/** A cell's number: 22.5% -> 22.5, $15.20 -> 15.2, 1,204 -> 1204, 2.1M -> 2100000; undefined when it isn't one. */
const numOf = (s: string): number | undefined => {
  const m = /^[^\d-]*(-?[\d,]*\.?\d+)\s*([kmb])?\b/i.exec(s.trim());
  if (!m) return undefined;
  const n = Number(m[1].replace(/,/g, ''));
  const mult = { k: 1e3, m: 1e6, b: 1e9 }[(m[2] ?? '').toLowerCase() as 'k' | 'm' | 'b'] ?? 1;
  return Number.isFinite(n) ? n * mult : undefined;
};

/**
 * A markdown table as a Table rack (ADR 0027, design 8B): the header as printed labels you click to sort by (again to
 * flip), a column whose cells are mostly percentages drawn with lit dot bars beside the value (scaled to the column's
 * largest) and, with Bars, the columns of measures too; numbers set in mono; Copy as CSV and Open wide (the table in a window) at the foot.
 */
function TableRack({ hcells, rows, cols, align, wide, wideBars }: { hcells: HNode[]; rows: HNode[][]; cols: number; align: React.CSSProperties['textAlign'][]; wide?: boolean; /** The bars as the chat's own table had them. */ wideBars?: boolean }) {
  const [sort, setSort] = useState<{ col: number; dir: 1 | -1 } | null>(null);
  const [big, setBig] = useState(false);
  const [bars, setBars] = useState(false);
  const texts = rows.map((r) => Array.from({ length: cols }, (_, i) => (r[i] ? textOf(r[i]).trim() : '')));
  // Measures (ms, KB, lines, $) in one unit, so 1.4s sorts above 120ms; other numbers as they read.
  const measured = Array.from({ length: cols }, (_, i) => measures(hcells[i] ? textOf(hcells[i]) : '', texts.map((t) => t[i])));
  const nums = Array.from({ length: cols }, (_, i) => measured[i] ?? texts.map((t) => numOf(t[i])));
  const numeric = nums.map((col) => col.filter((v) => v !== undefined).length >= Math.max(1, Math.ceil(rows.length * 0.6)));
  const pctCol = Array.from({ length: cols }, (_, i) => numeric[i] && texts.filter((t) => /%\s*$/.test(t[i])).length >= Math.ceil(rows.length * 0.6));
  const max = nums.map((col) => Math.max(0, ...col.filter((v): v is number => v !== undefined)));
  // Bars asks for them on the columns of measures too, not only the percentages.
  const barsOn = wideBars ?? bars;
  /** How much of its column's largest a cell is, 0-100; undefined: no bar in this cell. */
  const barOf = (k: number, i: number): number | undefined => {
    const v = pctCol[i] || (barsOn && measured[i]) ? nums[i][k] : undefined;
    return v === undefined || max[i] <= 0 ? undefined : (v / max[i]) * 100;
  };
  const order = rows.map((_, k) => k);
  if (sort) {
    const { col, dir } = sort;
    order.sort((a, b) => {
      const x = nums[col][a];
      const y = nums[col][b];
      if (numeric[col] && x !== undefined && y !== undefined) return (x - y) * dir;
      return texts[a][col].localeCompare(texts[b][col]) * dir;
    });
  }
  const head = (i: number) => (hcells[i] ? (hcells[i].children ?? []).map((c, j) => hastToReact(c, j)) : null);
  const csv = () =>
    [hcells.map(textOf), ...texts]
      .map((r) => r.map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(','))
      .join('\n');
  const table = (
    <div className={`doc-table rr-table${wide ? ' wide' : ''}`}>
      <table>
        {hcells.length > 0 && (
          <thead>
            <tr>
              {Array.from({ length: cols }, (_, i) => (
                <th key={i} style={{ textAlign: align[i] }}>
                  <button className="rr-sort" title="Sort by this column" onClick={() => setSort(sort?.col === i ? { col: i, dir: sort.dir === 1 ? -1 : 1 } : { col: i, dir: numeric[i] ? -1 : 1 })}>
                    {head(i)}
                    {sort?.col === i ? (sort.dir === 1 ? ' ▴' : ' ▾') : ''}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
        )}
        <tbody>
          {order.map((k) => (
            <tr key={k}>
              {Array.from({ length: cols }, (_, i) => (
                <td key={i} style={{ textAlign: align[i] }} className={numeric[i] ? 'num' : undefined}>
                  {barOf(k, i) !== undefined && <Dots pct={barOf(k, i)!} n={14} />}
                  {rows[k][i] ? (rows[k][i].children ?? []).map((c, j) => hastToReact(c, j)) : null}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
  if (wide) return table;
  return (
    <Rack name="Table" lamp="var(--hf-silver)" className="rr-tablerack">
      {table}
      <div className="rr-row rr-tfoot">
        <span className="rr-dim rr-grow">
          {rows.length} {rows.length === 1 ? 'row' : 'rows'}
        </span>
        {measured.some(Boolean) && (
          <button className={`rr-btn${bars ? ' on' : ''}`} aria-pressed={bars} title="Draw the numbers as bars, each column scaled to its largest" onClick={() => setBars(!bars)}>
            BARS
          </button>
        )}
        <CopyButton className="rr-btn" title="Copy as CSV" label="COPY AS CSV" text={csv} />
        <button className="rr-btn" onClick={() => setBig(true)}>
          OPEN WIDE
        </button>
      </div>
      {big && (
        <Modal label="Table" wide onClose={() => setBig(false)}>
          <TableRack hcells={hcells} rows={rows} cols={cols} align={align} wide wideBars={bars} />
        </Modal>
      )}
    </Rack>
  );
}

/** 'src/x.tsx', 'src/x.tsx:42', 'src/x.tsx#L42' or a file:// URL -> path + line; web links -> undefined. */
function fileTarget(href?: string): { path: string; line?: number } | undefined {
  if (!href || /^(https?|mailto):/i.test(href) || href.startsWith('#')) return undefined;
  let h = href.replace(/^file:\/\/\/?/i, '');
  try {
    h = decodeURI(h);
  } catch {
    /* keep as written */
  }
  let line: number | undefined;
  const hash = h.indexOf('#');
  if (hash >= 0) {
    line = Number(/^L(\d+)/.exec(h.slice(hash + 1))?.[1]) || undefined;
    h = h.slice(0, hash);
  }
  const m = /^(.*?):(\d+)(?::\d+)?$/.exec(h);
  if (m && !/^[a-z]$/i.test(m[1])) {
    h = m[1];
    line ??= Number(m[2]);
  }
  return h ? { path: h, line } : undefined;
}

function Link({ href, children }: { href?: string; children?: React.ReactNode }) {
  const open = useContext(OpenFile);
  const file = open ? fileTarget(href) : undefined;
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      title={file ? `Open ${file.path}${file.line ? ` at line ${file.line}` : ''} in Files` : href}
      onClick={(e) => {
        if (!file || !open) return;
        e.preventDefault();
        open(file.path, file.line);
      }}
    >
      {children}
    </a>
  );
}

/**
 * Markdown lets a numbered list interrupt a line of text only when it starts at 1, so a heading line followed by
 * "4. Set ..." (a list continued under a new heading) ran into one paragraph. A blank line goes before such an item
 * (outside code fences), so it starts its own list and keeps its number.
 */
const ITEM_N = /^ {0,3}\d{1,3}[.)][ \t]/;
const ANY_ITEM = /^\s*(?:[*+-]|\d{1,9}[.)])[ \t]/;
export function listBreaks(text: string): string {
  if (!/\n {0,3}\d{1,3}[.)][ \t]/.test(text)) return text;
  const lines = text.split('\n');
  let fence = '';
  for (let i = 1; i < lines.length; i++) {
    const prev = lines[i - 1]!;
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(prev);
    if (f) fence = fence ? (prev.trim().startsWith(fence) ? '' : fence) : f[1]!;
    if (fence || !ITEM_N.test(lines[i]!) || !prev.trim() || /^\s/.test(prev) || ANY_ITEM.test(prev)) continue;
    lines[i] = `\n${lines[i]}`;
  }
  return lines.join('\n');
}

/** One markdown parse, redone only when its text changes. */
const MdBlock = React.memo(
  function MdBlock({ text }: { text: string }) {
    return (
      <Markdown remarkPlugins={PLUGINS} components={COMPONENTS}>
        {listBreaks(text)}
      </Markdown>
    );
  },
  (a, b) => a.text === b.text,
);

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const BLOCK_START = /^(\s|[-*+]\s|\d+[.)]\s|$)/;
/**
 * Where a streaming reply can be cut so the part before it is finished markdown: the last blank line outside a
 * code fence that is followed by a line starting a new top-level block (not indented, not a list item). 0 when
 * there is none.
 */
export function stableCut(text: string): number {
  let fence = '';
  let cut = 0;
  let pos = 0;
  const lines = text.split('\n');
  for (let i = 0; i < lines.length - 1; i++) {
    const l = lines[i];
    const f = FENCE.exec(l)?.[1];
    if (f) {
      if (!fence) fence = f;
      else if (f[0] === fence[0] && f.length >= fence.length) fence = '';
    } else if (!fence && i > 0 && !l.trim() && !BLOCK_START.test(lines[i + 1])) cut = pos;
    pos += l.length + 1;
  }
  return cut;
}

/**
 * Reply text rendered as GitHub-flavoured markdown, with coloured code blocks. Re-renders only when the text
 * changes. While a reply streams, its finished part (up to stableCut) is one memoised parse and only the growing
 * tail is parsed again on each delta; the whole text is parsed once more when the reply ends.
 */
export const Rich = React.memo(
  function Rich({ text, streaming }: { text: string; streaming?: boolean }) {
    const cut = streaming ? stableCut(text) : 0;
    return (
      <div className="md">
        {cut > 0 && <MdBlock text={text.slice(0, cut)} />}
        <Streaming.Provider value={!!streaming}>
          <MdBlock text={cut > 0 ? text.slice(cut) : text} />
        </Streaming.Provider>
        {!streaming && <ReplyExtras text={text} />}
      </div>
    );
  },
  (a, b) => a.text === b.text && a.streaming === b.streaming,
);
