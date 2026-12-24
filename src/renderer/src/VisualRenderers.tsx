// Chat renderers that draw what a block already is (ADR 0027, docs/systems/chat-transcript.md): an SVG as its picture,
// a folder tree you can open files from, JSON as a tree and a local HTTP request with Send.
// Nothing here is a syntax of its own: Rich.tsx routes ordinary fenced blocks to them, and what
// does not parse stays a code block. What each accepts is src/core/renderers.ts; diagrams are MermaidRack.tsx.
import React, { createContext, useContext, useMemo, useEffect, useState } from 'react';
import { type HttpAsk, jsonPath, parseJson, svgSize, svgUrl, type TreeRow, underRoot } from '../../core/renderers';
import type { HttpReply } from '../../main/httpask';
import { DraftLane } from './Draft';
import { Ico } from './icons';
import { Rack } from './Renderers';
import { CodeBlock, OpenFile } from './Rich';
import { CopyButton } from './ui';

/** The files this session edited, relative to its folder (Pane), for a tree's marks. */
export const EditedFiles = createContext<string[]>([]);

/** Two or more ways to look at one thing, as the racks' small keys. */
export function Views<T extends string>({ of, at, onPick, label }: { of: readonly T[]; at: T; onPick: (v: T) => void; label: string }) {
  return (
    <span className="rr-views" role="group" aria-label={label}>
      {of.map((v) => (
        <button key={v} className={`rr-btn${v === at ? ' on' : ''}`} aria-pressed={v === at} onClick={() => onPick(v)}>
          {v}
        </button>
      ))}
    </span>
  );
}

// ---------------------------------------------------------------- svg

/** An ```svg block as its picture. Only ever an <img>, so nothing in it can run or load anything. */
export function SvgRack({ svg, src }: { svg: string; src: string }) {
  const [view, setView] = useState<'Preview' | 'Code'>('Preview');
  const [back, setBack] = useState<'Dark' | 'Grid'>('Dark');
  const [bad, setBad] = useState(false);
  // A reply still arriving: the next version of the block gets its own try.
  useEffect(() => setBad(false), [src]);
  const size = svgSize(svg);
  if (bad) return <CodeBlock code={src} lang="svg" />;
  return (
    <Rack name="SVG" lamp="var(--hf-silver)" className="vr-svg">
      {view === 'Preview' ? (
        <div className={`vr-pic${back === 'Grid' ? ' grid' : ''}`}>
          <img src={svgUrl(svg)} alt="SVG" width={size?.w} onError={() => setBad(true)} />
        </div>
      ) : (
        <CodeBlock code={src} lang="svg" />
      )}
      <div className="rr-row rr-tfoot">
        <Views label="Show" of={['Preview', 'Code']} at={view} onPick={setView} />
        {view === 'Preview' && <Views label="Background" of={['Dark', 'Grid']} at={back} onPick={setBack} />}
        <span className="rr-dim rr-grow">{size ? `${size.w} × ${size.h}` : ''}</span>
        <CopyButton className="rr-btn" label="Copy SVG" title="Copy the SVG" text={() => src} />
      </div>
    </Rack>
  );
}

// ---------------------------------------------------------------- folder tree

/** A drawn folder tree: a click on a file opens it, a dot marks the ones this session edited. */
export function TreeRack({ rows, src }: { rows: TreeRow[]; src: string }) {
  const lane = useContext(DraftLane);
  const open = useContext(OpenFile);
  const edited = useContext(EditedFiles);
  const [view, setView] = useState<'Tree' | 'Raw'>('Tree');
  const [missing, setMissing] = useState('');
  /** The edited file a row stands for: the same path, or one that ends with it (a tree of a folder further in). */
  const editOf = (r: TreeRow): string | undefined => {
    if (r.dir || !edited.length) return undefined;
    const p = r.path.toLowerCase();
    const q = underRoot(p);
    return edited.find((e) => {
      const x = e.toLowerCase();
      return x === p || x === q || (p.includes('/') && x.endsWith(`/${p}`));
    });
  };
  const go = async (r: TreeRow) => {
    setMissing('');
    // As the tree says, then without its first folder (a tree headed by the project's own name).
    for (const p of [editOf(r), r.path, underRoot(r.path)]) {
      if (!p) continue;
      const got = await window.quill.openPathFromChat(lane, p).catch(() => 'missing' as const);
      if (got === 'preview') open?.(p);
      if (got !== 'missing') return;
    }
    setMissing(r.path);
  };
  return (
    <Rack name="Tree" lamp="var(--hf-silver)" className="vr-tree">
      {view === 'Raw' ? (
        <CodeBlock code={src} />
      ) : (
        <div className="vr-rows">
          {rows.map((r, i) => {
            const body = (
              <>
                <Ico n={r.dir ? 'folder' : 'file'} size={12} />
                <span className="vr-name">{r.name}</span>
                {editOf(r) && <span className="vr-dot" title="Edited in this session" />}
                {r.note && <span className="vr-note">{r.note}</span>}
              </>
            );
            const pad = { paddingLeft: 12 + r.depth * 16 };
            return r.dir || !lane ? (
              <div key={i} className={`vr-tr${r.dir ? ' dir' : ''}`} style={pad}>{body}</div>
            ) : (
              <button key={i} className="vr-tr" style={pad} title={`Open ${r.path}`} onClick={() => void go(r)}>{body}</button>
            );
          })}
        </div>
      )}
      <div className="rr-row rr-tfoot">
        <Views label="Show" of={['Tree', 'Raw']} at={view} onPick={setView} />
        <span className="rr-dim rr-grow">{missing ? `No such file: ${missing}` : ''}</span>
        <CopyButton className="rr-btn" title="Copy the tree" text={() => src} />
      </div>
    </Rack>
  );
}

// ---------------------------------------------------------------- json

const SHOW = 100;
const isNode = (v: unknown): v is object => !!v && typeof v === 'object';

/** JSON as a tree: objects and lists fold with their counts; a click on a name copies its path (data.items[0].id). */
export function JsonTree({ value }: { value: object }) {
  return (
    <div className="vr-json">
      <JsonKids v={value} path="" depth={0} />
    </div>
  );
}
function JsonKids({ v, path, depth }: { v: object; path: string; depth: number }) {
  const [max, setMax] = useState(SHOW);
  const keys: (string | number)[] = Array.isArray(v) ? Array.from({ length: Math.min(v.length, max) }, (_, i) => i) : Object.keys(v).slice(0, max);
  const n = Array.isArray(v) ? v.length : Object.keys(v).length;
  return (
    <>
      {keys.map((k) => (
        <JsonRow key={k} k={k} v={(v as Record<string | number, unknown>)[k]} path={jsonPath(path, k)} depth={depth} />
      ))}
      {n > max && (
        <button className="vr-more" style={{ marginLeft: 14 + depth * 14 }} onClick={() => setMax(max + SHOW * 5)}>
          {n - max} more
        </button>
      )}
    </>
  );
}
function JsonRow({ k, v, path, depth }: { k: string | number; v: unknown; path: string; depth: number }) {
  const [open, setOpen] = useState(depth < 1);
  const [copied, setCopied] = useState(false);
  const node = isNode(v);
  const n = node ? (Array.isArray(v) ? v.length : Object.keys(v).length) : 0;
  const count = node ? (Array.isArray(v) ? `${n} ${n === 1 ? 'item' : 'items'}` : `${n} ${n === 1 ? 'key' : 'keys'}`) : '';
  return (
    <>
      <div className="vr-jr" style={{ paddingLeft: depth * 14 }}>
        {node && n > 0 ? (
          <button className={`vr-tw${open ? ' open' : ''}`} aria-label={open ? 'Fold' : 'Unfold'} aria-expanded={open} onClick={() => setOpen(!open)}>
            <Ico n="chevron-right" size={9} />
          </button>
        ) : (
          <span className="vr-tw" />
        )}
        <button
          className={`vr-k${typeof k === 'number' ? ' ix' : ''}`}
          title={`Copy ${path}`}
          onClick={() => navigator.clipboard.writeText(path).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1200)), () => {})}
        >
          {copied ? 'copied' : k}
        </button>
        {node ? (
          <button className="vr-count" onClick={() => setOpen(!open)}>{Array.isArray(v) ? `[${n ? count : ''}]` : `{${n ? count : ''}}`}</button>
        ) : (
          <span className={`vr-v ${v === null ? 'null' : typeof v}`}>{typeof v === 'string' ? JSON.stringify(v) : String(v)}</span>
        )}
      </div>
      {node && open && <JsonKids v={v} path={path} depth={depth + 1} />}
    </>
  );
}

// ---------------------------------------------------------------- local http requests

const sizeOf = (n: number) => (n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} KB`);

/** A short ```http block that asks a server on this machine: Send, then its status, time, size and answer. */
export function HttpRack({ ask }: { ask: HttpAsk }) {
  const lane = useContext(DraftLane);
  const [busy, setBusy] = useState(false);
  const [r, setR] = useState<HttpReply>();
  const json = useMemo(() => (r && 'text' in r && !r.cut ? parseJson(r.text) : undefined), [r]);
  const [view, setView] = useState<'Tree' | 'Raw'>('Tree');
  const send = async () => {
    setBusy(true);
    const got = await window.quill.httpSend(lane, ask).catch((e: Error): HttpReply => ({ error: e.message }));
    setR(got);
    setBusy(false);
  };
  const lamp = busy ? 'var(--work)' : !r ? undefined : 'error' in r || r.status >= 400 ? 'var(--need)' : r.status >= 300 ? 'var(--warn)' : 'var(--done)';
  const heads = Object.entries(ask.headers);
  return (
    <Rack name="Request" lamp={lamp} className="vr-http">
      <div className="rr-row">
        <b className="vr-method">{ask.method}</b>
        <span className="rr-url" title={ask.url}>{ask.url}</span>
        <button className="rr-btn acc" disabled={!lane || busy} title="Send it from this computer" onClick={() => void send()}>
          {busy ? 'Sending' : 'Send'}
        </button>
      </div>
      {(heads.length > 0 || ask.body) && (
        <pre className="vr-ask">
          {heads.map(([k, v]) => (
            <div key={k}><span className="rr-dim">{k}:</span> {v}</div>
          ))}
          {ask.body}
        </pre>
      )}
      {r && 'error' in r && <div className="rr-row vr-bad">{r.error}</div>}
      {r && 'status' in r && (
        <>
          <div className="rr-row rr-tfoot">
            <b className={r.status >= 400 ? 'vr-bad' : 'vr-ok'}>{r.status} {r.statusText}</b>
            <span className="rr-dim">{r.ms} ms</span>
            <span className="rr-dim">{sizeOf(r.size)}{r.cut ? ' (the start of it)' : ''}</span>
            <span className="rr-dim rr-grow vr-url">{r.location ? `to ${r.location}` : r.type}</span>
            {json && <Views label="Show" of={['Tree', 'Raw']} at={view} onPick={setView} />}
            {r.text && <CopyButton className="rr-btn" title="Copy the answer" text={() => r.text} />}
          </div>
          {json && view === 'Tree' ? (
            <JsonTree value={json} />
          ) : r.text ? (
            <pre className="vr-body">{r.text.slice(0, 50_000)}{r.text.length > 50_000 ? `\n... ${r.text.length - 50_000} more characters (Copy has them)` : ''}</pre>
          ) : (
            <div className="rr-row rr-dim">{r.size ? 'The answer is not text' : 'No body'}</div>
          )}
        </>
      )}
    </Rack>
  );
}
