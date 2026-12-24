// Chat renderers (ADR 0027, docs/systems/chat-transcript.md): patterns in a reply that the chat draws as something you
// can use, in the rack look of the app's menus and rails. Each one is a pattern and a component; Rich.tsx routes to
// them. Claude is told the explicit ones (a ```choices block) in its briefing; the rest are recognised in plain text.
import React, { useContext, useEffect, useState, useSyncExternalStore } from 'react';
import type { CommitInfo, LaneSummary, PrInfo, ServersOverview } from '../../main/index';
import { colorsIn, htmlPagesIn, namedText, timesIn } from '../../core/renderers';
import { langForPath, tokenize, tokenStyle, type ThemedToken } from './highlight';
import { focusSession, useTick } from './instant';
import { StripWave, railKind } from './SessionList';
import { bgLive } from './SessionRail';
import { CopyButton, Modal } from './ui';
import { CodeBlock } from './Rich';
import { DraftLane } from './Draft';
import { OPEN_SERVERS } from './Servers';

/** A rack: a gutter with a lamp and a name reading down, the content beside it (the menus' and rails' unit). */
export function Rack({ name, lamp, children, className }: { name: string; lamp?: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={`rr-rack${className ? ` ${className}` : ''}`}>
      <div className="rr-gut" aria-hidden="true">
        <span className="rr-lamp" style={lamp ? { background: lamp, boxShadow: `0 0 6px ${lamp}` } : undefined} />
        <span className="rr-name">{name}</span>
      </div>
      <div className="rr-body">{children}</div>
    </div>
  );
}

// ---------------------------------------------------------------- 1 decision forms (design 1A)

export type Choice = { q: string; options: string[] };
/** A ```choices block: one question per line, `Question? | Option | Option`; lines without options are skipped. */
export function parseChoices(src: string): Choice[] {
  return src
    .split('\n')
    .map((l) => l.trim().replace(/^\d+[.)]\s*/, ''))
    .filter(Boolean)
    .map((l) => {
      const [q, ...opts] = l.split('|').map((x) => x.trim());
      return { q, options: opts.filter(Boolean).slice(0, 6) };
    })
    .filter((c) => c.q && c.options.length > 0);
}

/**
 * Questions for you as one rack: each a row with its options as buttons and Other (type your own); a count of what is
 * answered; Send answers sends them as your next message, numbered as asked ("1. Usage view: Both").
 */
export function Choices({ src }: { src: string }) {
  const lane = useContext(DraftLane);
  const qs = parseChoices(src);
  const [pick, setPick] = useState<Record<number, string>>({});
  const [other, setOther] = useState<number | null>(null);
  const [sent, setSent] = useState(false);
  if (!qs.length) return null;
  const done = qs.filter((_, i) => pick[i]?.trim()).length;
  const send = () => {
    if (!lane || !done) return;
    const text = qs
      .map((c, i) => (pick[i]?.trim() ? `${i + 1}. ${c.q.replace(/\?$/, '')}: ${pick[i].trim()}` : ''))
      .filter(Boolean)
      .join('\n');
    window.quill.send(lane, text, true);
    setSent(true);
  };
  return (
    <Rack name="To decide" lamp={sent ? 'var(--done)' : 'var(--need)'} className="rr-choices">
      {qs.map((c, i) => (
        <div key={i} className="rr-row rr-q">
          <span className="rr-n">{i + 1}</span>
          <span className="rr-qt">{c.q}</span>
          <span className="rr-opts">
            {c.options.map((o) => (
              <button key={o} className={`rr-btn${pick[i] === o ? ' on' : ''}`} disabled={sent} onClick={() => setPick({ ...pick, [i]: pick[i] === o ? '' : o })}>
                {o}
              </button>
            ))}
            {other === i ? (
              <input
                className="rr-in"
                autoFocus
                placeholder="Your answer"
                value={c.options.includes(pick[i] ?? '') ? '' : pick[i] ?? ''}
                onChange={(e) => setPick({ ...pick, [i]: e.currentTarget.value })}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Enter' || e.key === 'Escape') setOther(null);
                }}
                onBlur={() => setOther(null)}
              />
            ) : (
              <button className={`rr-btn ghost${pick[i] && !c.options.includes(pick[i]) ? ' on' : ''}`} disabled={sent} onClick={() => setOther(i)} title="Type your own answer">
                {pick[i] && !c.options.includes(pick[i]) ? pick[i] : 'Other...'}
              </button>
            )}
          </span>
        </div>
      ))}
      <div className="rr-row rr-foot">
        <span className="rr-dim">{sent ? 'Sent as your next message' : `${done} of ${qs.length} answered`}</span>
        <button className="rr-btn acc" disabled={sent || !done || !lane} onClick={send}>
          {sent ? 'SENT' : 'SEND ANSWERS'}
        </button>
      </div>
    </Rack>
  );
}

// ---------------------------------------------------------------- 2 command blocks (design 2B)

/** Fence languages that hold a command to run (a short block in one of these is drawn as a Command rack). */
export const SHELL_LANGS = new Set(['powershell', 'pwsh', 'ps1', 'ps', 'bash', 'sh', 'shell', 'console', 'cmd', 'bat', 'zsh']);

/**
 * A short command block as a Command rack: each line after a $, Run (sends it to this session as a ! shell command, as
 * typing !cmd does; its output goes to Claude with your next message) and Copy.
 */
export function Command({ src }: { src: string }) {
  const lane = useContext(DraftLane);
  /** Just sent: the key says RAN for a moment, then it can run again. */
  const [ran, setRan] = useState(false);
  useEffect(() => {
    if (!ran) return;
    const t = setTimeout(() => setRan(false), 1500);
    return () => clearTimeout(t);
  }, [ran]);
  const lines = src.replace(/\n$/, '').split('\n');
  const cmd = lines.map((l) => l.replace(/^\s*(?:\$|PS [^>]*>)\s?/, '')).join('\n');
  return (
    <Rack name="Command" lamp={ran ? 'var(--work)' : undefined} className="rr-cmd">
      <div className="rr-row">
        <pre className="rr-code">
          {lines.map((l, i) => (
            <div key={i}>
              <span className="rr-ps">$</span> {l.replace(/^\s*(?:\$|PS [^>]*>)\s?/, '')}
            </div>
          ))}
        </pre>
        <span className="rr-acts">
          <button className="rr-btn" disabled={!lane || ran} title="Run it in this session as a ! shell command" onClick={() => (window.quill.shell(lane, cmd), setRan(true))}>
            {ran ? 'RAN' : 'RUN'}
          </button>
          <CopyButton className="rr-btn" text={() => cmd} />
        </span>
      </div>
    </Rack>
  );
}

// ---------------------------------------------------------------- 3 server cards (design 3B)

/** Local URLs a reply names (http://localhost:5173, 127.0.0.1:8000), each once. */
export function localUrls(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/https?:\/\/(?:localhost|127\.0\.0\.1):(\d{2,5})[^\s)`'"<>]*/g)) out.add(m[0].replace(/[.,;:]+$/, ''));
  return [...out].slice(0, 3);
}

let overview: { at: number; p: Promise<ServersOverview> } | undefined;
/** The servers screen's data, shared by every card for a few seconds. */
const servers = () => {
  if (!overview || Date.now() - overview.at > 5000) overview = { at: Date.now(), p: window.quill.serversOverview() };
  return overview.p;
};
const ago = (t: number) => {
  const m = Math.round((Date.now() - t) / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${m}m` : `${Math.round(m / 60)}h`;
};

/**
 * A local URL as a Server rack: the URL and Open (your browser); whether anything listens on its port, the server's name, the session
 * that started it and for how long; Logs (the Servers screen) and Stop for servers the app runs.
 */
export function ServerCard({ url }: { url: string }) {
  const port = Number(/:(\d+)/.exec(url.replace(/^https?:\/\//, ''))?.[1]);
  const [o, setO] = useState<ServersOverview>();
  const [stopped, setStopped] = useState(false);
  useEffect(() => {
    let live = true;
    void servers().then((x) => live && setO(x));
    return () => {
      live = false;
    };
  }, [port]);
  const own = o?.servers.find((s) => s.port === port && s.status !== 'exited');
  const found = o?.found.find((f) => f.port === port);
  const up = !stopped && (!!own || !!found);
  const who = own ? `${own.name} · started by ${own.laneName} · up ${ago(own.startedAt)}` : found ? `${found.process}${found.laneName ? ` · under ${found.laneName}` : ''}` : o ? 'Nothing is listening on this port' : 'Checking...';
  return (
    <Rack name="Server" lamp={up ? 'var(--done)' : undefined} className="rr-server">
      <div className="rr-row">
        <a className="rr-url" href={url} target="_blank" rel="noreferrer">
          {url}
        </a>
        <a className="rr-btn acc" href={url} target="_blank" rel="noreferrer">
          OPEN
        </a>
      </div>
      <div className="rr-row">
        <span className="rr-dim rr-grow">{who}</span>
        <button className="rr-btn" onClick={() => window.dispatchEvent(new Event(OPEN_SERVERS))}>
          LOGS
        </button>
        {own && !stopped && (
          <button className="rr-btn" onClick={() => (window.quill.stopServer(own.laneId, own.id), setStopped(true))}>
            STOP
          </button>
        )}
      </div>
    </Rack>
  );
}

/** What a finished reply names, drawn under it: its commits (5B), pull requests (6B) and local servers (3B). */
export function ReplyExtras({ text: all }: { text: string }) {
  const text = namedText(all);
  const urls = localUrls(text);
  const commits = hashesIn(text).length > 0;
  const prs = prNumbersIn(text).length > 0;
  const pages = htmlPagesIn(text);
  const named = namedIn(text).length > 0;
  if (!urls.length && !commits && !prs && !pages.length && !named) return null;
  return (
    <div className="rr-extras">
      {pages.map((p) => (
        <LivePage key={p} path={p} />
      ))}
      {commits && <CommitStrip text={text} />}
      {prs && <PrStrip text={text} />}
      {urls.map((u) => (
        <ServerCard key={u} url={u} />
      ))}
      {named && <NamedStrip text={text} />}
    </div>
  );
}

// ---------------------------------------------------------------- 4 checklist racks (design 4B)

/** A dot bar: n dots lit in proportion (the rails' and Usage's dots). */
export function Dots({ pct, n = 16, color }: { pct: number; n?: number; color?: string }) {
  const lit = Math.round((Math.max(0, Math.min(100, pct)) / 100) * n);
  return (
    <svg className="rr-dots" width={n * 5 - 2} height={5} aria-hidden="true">
      {Array.from({ length: n }, (_, i) => (
        <rect key={i} x={i * 5} y={1} width={3} height={3} className={i < lit ? 'on' : undefined} style={i < lit && color ? { fill: color } : undefined} />
      ))}
    </svg>
  );
}

/**
 * A task list (- [ ] / - [x]) as a Checklist rack: how many are done as dots, each item [x] or [ ] (a click ticks it
 * here, for your own tracking), and Do next on the first open one, which sends "Do this next: ..." to the session.
 */
export function Checklist({ items }: { items: { text: string; node: React.ReactNode; done: boolean }[] }) {
  const lane = useContext(DraftLane);
  const [done, setDone] = useState(() => items.map((i) => i.done));
  const [asked, setAsked] = useState(false);
  const n = done.filter(Boolean).length;
  const next = done.indexOf(false);
  return (
    <Rack name="Checklist" lamp={n === items.length ? 'var(--done)' : 'var(--warn)'} className="rr-check">
      <div className="rr-row">
        <span className="rr-lab rr-grow">
          {n} of {items.length}
        </span>
        <Dots pct={(n / Math.max(1, items.length)) * 100} />
      </div>
      {items.map((it, i) => (
        <div key={i} className={`rr-row rr-item${done[i] ? ' done' : ''}`}>
          <button className="rr-tick" aria-pressed={done[i]} title={done[i] ? 'Mark open' : 'Mark done'} onClick={() => setDone(done.map((d, j) => (j === i ? !d : d)))}>
            {done[i] ? '[x]' : '[ ]'}
          </button>
          <span className="rr-grow">{it.node}</span>
          {i === next && lane && (
            <button className="rr-btn" disabled={asked} onClick={() => (window.quill.send(lane, `Do this next: ${it.text}`, true), setAsked(true))}>
              {asked ? 'ASKED' : 'DO NEXT'}
            </button>
          )}
        </div>
      ))}
    </Rack>
  );
}

// ---------------------------------------------------------------- 5 commit strip (design 5B)

/** Short hashes a reply names (7-12 hex characters with a digit and a letter, not a #colour). */
export function hashesIn(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/(?<![#\w])[0-9a-f]{7,12}(?![\w])/g)) if (/\d/.test(m[0]) && /[a-f]/.test(m[0])) out.add(m[0]);
  return [...out].slice(0, 8);
}
const whenText = (t: number) => {
  const d = new Date(t);
  const today = new Date().toDateString() === d.toDateString();
  return `${today ? 'today' : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} ${d.toTimeString().slice(0, 5)}`;
};

/** The commits a reply names that exist in its session's repo, as one Commits rack: hash, subject, files, Diff. */
export function CommitStrip({ text }: { text: string }) {
  const lane = useContext(DraftLane);
  const [rows, setRows] = useState<CommitInfo[]>([]);
  const [diff, setDiff] = useState<{ hash: string; text: string }>();
  const key = hashesIn(text).join(',');
  useEffect(() => {
    if (!lane || !key) return;
    let live = true;
    void window.quill.commitsInfo(lane, key.split(',')).then((r) => live && setRows(r));
    return () => {
      live = false;
    };
  }, [lane, key]);
  if (!rows.length) return null;
  return (
    <>
      <Rack name="Commits" lamp="var(--done)" className="rr-commits">
        {rows.map((c) => (
          <div key={c.hash} className="rr-row" title={`${c.author} · ${whenText(c.at)}`}>
            <b className="rr-hash">{c.hash}</b>
            <span className="rr-grow rr-subj">{c.subject}</span>
            <span className="rr-stat">
              {c.files} {c.files === 1 ? 'file' : 'files'} <span className="rr-add">+{c.add}</span> <span className="rr-del">-{c.del}</span>
            </span>
            <button className="rr-btn" onClick={() => void window.quill.commitDiff(lane, c.hash).then((t) => setDiff({ hash: c.hash, text: t }))}>
              DIFF
            </button>
          </div>
        ))}
      </Rack>
      {diff && (
        <Modal label={`Commit ${diff.hash}`} wide onClose={() => setDiff(undefined)}>
          <div className="rr-diff">
            <CodeBlock code={diff.text || 'No diff.'} lang="diff" />
          </div>
        </Modal>
      )}
    </>
  );
}

// ---------------------------------------------------------------- 6 pull request strip (design 6B)

/** PR / issue numbers a reply names: #3967 or a github.com pull / issues link. */
export function prNumbersIn(text: string): number[] {
  const out = new Set<number>();
  for (const m of text.matchAll(/(?<![\w&/])#(\d{2,6})\b/g)) out.add(Number(m[1]));
  for (const m of text.matchAll(/github\.com\/[^\s/]+\/[^\s/]+\/(?:pull|issues)\/(\d+)/g)) out.add(Number(m[1]));
  return [...out].slice(0, 8);
}
const PR_STATE: Record<string, { lamp: string; tone: string }> = {
  OPEN: { lamp: 'var(--done)', tone: 'var(--done-text)' },
  MERGED: { lamp: 'var(--work)', tone: 'var(--work-text)' },
  CLOSED: { lamp: 'var(--ink-5)', tone: 'var(--ink-4)' },
};

/** The PRs and issues a reply names, from gh, as one Pull requests rack: lamp by state, number, title, state, checks. */
export function PrStrip({ text }: { text: string }) {
  const lane = useContext(DraftLane);
  const [rows, setRows] = useState<PrInfo[]>([]);
  const key = prNumbersIn(text).join(',');
  useEffect(() => {
    if (!lane || !key) return;
    let live = true;
    void window.quill.prsInfo(lane, key.split(',').map(Number)).then((r) => live && setRows(r));
    return () => {
      live = false;
    };
  }, [lane, key]);
  if (!rows.length) return null;
  const failing = rows.some((r) => (r.checks?.fail ?? 0) > 0);
  return (
    <Rack name={rows.every((r) => r.kind === 'issue') ? 'Issues' : 'Pull requests'} lamp={failing ? 'var(--need)' : 'var(--done)'} className="rr-prs">
      {rows.map((p) => {
        const s = PR_STATE[p.state] ?? PR_STATE.CLOSED;
        const fail = p.checks?.fail ?? 0;
        return (
          <a key={p.number} className="rr-row rr-link" href={p.url} target="_blank" rel="noreferrer">
            <span className="rr-dot" style={{ background: fail ? 'var(--need)' : s.lamp, boxShadow: `0 0 6px ${fail ? 'var(--need)' : s.lamp}` }} />
            <b className="rr-hash">#{p.number}</b>
            <span className="rr-grow rr-subj">{p.title}</span>
            <span className="rr-lab" style={{ color: fail ? 'var(--need-text)' : s.tone }}>
              {p.kind === 'issue' ? `ISSUE · ${p.state}` : p.state}
              {p.checks ? (fail ? ` · ${fail} FAILING` : p.checks.pending ? ` · ${p.checks.pending} RUNNING` : ` · ${p.checks.pass}/${p.checks.pass}`) : ''}
            </span>
          </a>
        );
      })}
    </Rack>
  );
}

// ---------------------------------------------------------------- 7 file:line fold-open (design 7B)

/**
 * A file:line folded open in the reply (Alt+click on the path): a rack named after the file and line with the lines
 * around it, the line itself marked, and Open (the file at that line beside the chat).
 */
export function FileFold({ path, line, onOpen }: { path: string; line: number; onOpen?: () => void }) {
  const lane = useContext(DraftLane);
  const [lines, setLines] = useState<string[] | null>();
  useEffect(() => {
    let live = true;
    void window.quill
      .readFile(path, lane || undefined)
      .then((v) => live && setLines(v.binary ? null : v.text.split(/\r?\n/)))
      .catch(() => live && setLines(null));
    return () => {
      live = false;
    };
  }, [path, lane]);
  const from = Math.max(1, line - 4);
  const shown = lines ? lines.slice(from - 1, line + 4) : [];
  // Coloured from the file's start, so a comment or string opened above reads right; a far line starts closer.
  const [toks, setToks] = useState<ThemedToken[][] | null>(null);
  useEffect(() => {
    if (!lines) return;
    let live = true;
    const start = Math.max(0, from - 1 - 2000);
    tokenize(lines.slice(start, line + 4).join('\n'), langForPath(path)).then((t) => live && setToks(t && t.slice(from - 1 - start)), () => {});
    return () => {
      live = false;
    };
  }, [lines, path, line]);
  return (
    <span className="rr-fold">
      <Rack name={`${path.split(/[\\/]/).pop()}:${line}`} lamp="var(--hf-silver)">
        {lines === undefined ? (
          <div className="rr-row rr-dim">Reading...</div>
        ) : lines === null ? (
          <div className="rr-row rr-dim">Could not read {path}</div>
        ) : (
          <pre className="rr-lines">
            {shown.map((t, i) => (
              <div key={i} className={from + i === line ? 'hl' : undefined}>
                <span className="rr-ln">{from + i}</span>
                {toks?.[i] && toks[i].map((x) => x.content).join('') === t ? toks[i].map((x, j) => <span key={j} style={tokenStyle(x)}>{x.content}</span>) : t}
              </div>
            ))}
          </pre>
        )}
        {onOpen && (
          <div className="rr-row rr-foot">
            <span className="rr-dim">{path}</span>
            <button className="rr-btn" onClick={onOpen}>
              OPEN
            </button>
          </div>
        )}
      </Rack>
    </span>
  );
}

// ---------------------------------------------------------------- 9 live mockup page (design 9A)

const fileUrl = (p: string) => `file:///${p.replace(/\\/g, '/').split('/').map(encodeURIComponent).join('/').replace(/^([A-Za-z])%3A/, '$1:')}`;

/**
 * A mockup page as a live rack: the page itself playing (waves roll, nothing to export), scaled to the chat's width;
 * Full screen (the page in a window at full size) and Browser (opens it in your browser).
 */
export function LivePage({ path }: { path: string }) {
  const lane = useContext(DraftLane);
  const [full, setFull] = useState(false);
  /** The page's full path, once main found it (a relative one is inside the session's folder). */
  const [file, setFile] = useState<string>();
  useEffect(() => {
    let live = true;
    void window.quill.pageFromChat(lane, path).then((p) => live && setFile(p), () => {});
    return () => {
      live = false;
    };
  }, [lane, path]);
  if (!file) return null;
  const url = fileUrl(file);
  const name = path.split(/[\\/]/).pop() ?? path;
  return (
    <>
      <Rack name={name} lamp="var(--hf-silver)" className="rr-live">
        <div className="rr-frame">
          <iframe src={url} title={name} sandbox="allow-scripts" loading="lazy" />
        </div>
        <div className="rr-row rr-tfoot">
          <span className="rr-lab rr-grow">live page</span>
          <button className="rr-btn" onClick={() => setFull(true)}>
            FULL SCREEN
          </button>
          <button className="rr-btn" disabled={!lane} onClick={() => void window.quill.openPathFromChat(lane, file)}>
            BROWSER
          </button>
        </div>
      </Rack>
      {full && (
        <Modal label={name} wide onClose={() => setFull(false)}>
          <iframe className="rr-fullframe" src={url} title={name} sandbox="allow-scripts" />
        </Modal>
      )}
    </>
  );
}

// ---------------------------------------------------------------- 11 the strip of what a reply names (design 11B)

/** The sessions on screen, for naming them in replies (App sets it on every lanes push). */
let chatLanes: LaneSummary[] = [];
const laneSubs = new Set<() => void>();
export const setChatLanes = (l: LaneSummary[]) => {
  chatLanes = l;
  laneSubs.forEach((f) => f());
};
/** Every session, for parts that are handed only their own (Details' suggestions). */
export const useChatLanes = () => useSyncExternalStore((f) => (laneSubs.add(f), () => void laneSubs.delete(f)), () => chatLanes);

type Named = { kind: 'hex'; hex: string } | { kind: 'time'; label: string; at: number } | { kind: 'session'; lane: LaneSummary };
/** The colours, times of day (today's) and open sessions' names a reply mentions, each once. */
export function namedIn(text: string): Named[] {
  const out: Named[] = [];
  for (const hex of colorsIn(text)) out.push({ kind: 'hex', hex });
  for (const t of timesIn(text)) {
    const d = new Date();
    d.setHours(t.h, t.min, 0, 0);
    out.push({ kind: 'time', label: t.label, at: d.getTime() });
  }
  for (const l of chatLanes) if (l.name.length >= 6 && text.includes(l.name)) out.push({ kind: 'session', lane: l });
  return out.slice(0, 10);
}

const until = (t: number) => {
  const m = Math.round((t - Date.now()) / 60000);
  if (Math.abs(m) < 1) return 'now';
  const span = Math.abs(m) < 60 ? `${Math.abs(m)}m` : `${Math.floor(Math.abs(m) / 60)}h ${Math.abs(m) % 60}m`;
  return m > 0 ? `in ${span}` : `${span} ago`;
};

/** What a reply names, as one Mentioned rack under it: colour swatches (a click copies), times with how long until
 *  or since, and sessions with their wave (a click opens one). The reply's text stays as written. */
export function NamedStrip({ text }: { text: string }) {
  const named = namedIn(text);
  const [copied, setCopied] = useState('');
  useTick(named.some((n) => n.kind === 'time'), 60_000);
  if (!named.length) return null;
  return (
    <Rack name="Named" lamp="var(--hf-silver)" className="rr-named">
      <div className="rr-row rr-chips">
        {named.map((n, i) =>
          n.kind === 'hex' ? (
            <button key={i} className="rr-chip" title="Copy" onClick={() => (void navigator.clipboard.writeText(n.hex), setCopied(n.hex), setTimeout(() => setCopied(''), 1200))}>
              <span className="rr-sw" style={{ background: n.hex }} />
              {copied === n.hex ? 'copied' : n.hex}
            </button>
          ) : n.kind === 'time' ? (
            <span key={i} className="rr-chip">
              {n.label} <span className="rr-dim">· {until(n.at)}</span>
            </span>
          ) : (
            <button key={i} className="rr-chip" title="Open this session" onClick={() => focusSession(n.lane.id)}>
              <StripWave kind={railKind(n.lane, bgLive(n.lane))} cells={5} />
              {n.lane.name}
            </button>
          ),
        )}
      </div>
    </Rack>
  );
}
