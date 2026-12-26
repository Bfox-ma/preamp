// The Context display (docs/systems/chat-transcript.md, Context; design M3, 2026-12-10): opened from Details' context
// readout, beside it. Built from the Details display's parts: VFD readouts (used, compacts in, waste), annunciators
// that light for what is off (an MCP server this session never called, a file read again unchanged), LED columns of
// the context per request with the biggest steps named, LED meters per category as a share of what is used, and the
// fixes (turn an unused MCP server off for this session, Compact). The breakdown is Claude Code's own
// (getContextUsage, when a Claude process is up); the per-request sizes and step costs are the app's measure
// (core/ctxsteps.ts).
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ContextReport } from '../../core/session';
import type { LaneSummary } from '../../main/index';
import { meterTone } from './common';
import { CompactKey } from './CompactKey';
import { Vfd } from './ui';

const k = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));
const CELLS = 30;

function Segs({ pct, n = CELLS, hot }: { pct: number; n?: number; hot?: boolean }) {
  const cells: React.ReactNode[] = [];
  for (let i = 0; i < n; i++) {
    const p = ((i + 1) / n) * 100;
    const on = p <= Math.max(pct, pct > 0 ? 100 / n : 0);
    cells.push(<i key={i} className={on ? (hot ? 'hot' : p <= 50 ? 'z0' : p <= 80 ? 'z1' : 'z2') : undefined} />);
  }
  return <span className="cx-segs">{cells}</span>;
}

/** The context per request, as LED columns on a fixed scale (the auto-compact point at the top, so the top edge is
 *  where it compacts); the steps that added most are lit brighter. */
function Columns({ r }: { r: ContextReport }) {
  const steps = r.steps.slice(-60);
  const most = Math.max(...steps.map((s) => s.tokens), 1);
  const scale = r.compactAt && r.compactAt >= most ? r.compactAt : Math.max(most, r.max ? r.max / 4 : most);
  const big = new Set(r.costs.slice(0, 4).map((c) => c.step));
  const off = r.steps.length - steps.length;
  const ROWS = 16;
  return (
    <div className="cx-chart">
      <div className={`cx-cols${r.compactAt === scale ? ' cmp' : ''}`} aria-hidden="true">
        {steps.map((s, i) => {
          const lit = Math.max(1, Math.round((s.tokens / scale) * ROWS));
          const hi = big.has(i + off);
          return (
            <span key={i} className="cx-col" title={`${k(s.tokens)}${s.label ? ` · after ${s.label}` : ''}`}>
              {Array.from({ length: ROWS }, (_, j) => (
                <i key={j} className={j < lit ? (hi ? 'z1' : 'z0') : undefined} />
              ))}
            </span>
          );
        })}
      </div>
      <div className="cx-yax" aria-hidden="true">
        <span className={r.compactAt === scale ? 'cmp' : undefined}>{r.compactAt === scale ? `compact ${k(scale)}` : k(scale)}</span>
        <span>{k(scale / 2)}</span>
        <span>0</span>
      </div>
    </div>
  );
}

/** A memory file's short name: 'MEMORY.md', 'quill/CLAUDE.md', '~/CLAUDE.md'. */
const memName = (p: string) => {
  const parts = p.split(/[\\/]/).filter(Boolean);
  const f = parts.pop() ?? p;
  const dir = parts.pop() ?? '';
  return f === 'CLAUDE.md' && dir ? `${dir === '.claude' ? '~' : dir}/${f}` : f;
};
const mins = (ms: number) => (ms < 90_000 ? `${Math.max(1, Math.round(ms / 1000))} s` : ms < 5_400_000 ? `${Math.round(ms / 60_000)} min` : `${(ms / 3_600_000).toFixed(1)} h`);

/** Opens the Context display for a session beside the element clicked (Details' readout, the Details rail, the
 *  prompt's context cell). One host in App draws it, so it opens whether Details is open or collapsed. */
const OPEN_CONTEXT = 'quill:open-context';
export function openContext(laneId: string, el: Element) {
  window.dispatchEvent(new CustomEvent(OPEN_CONTEXT, { detail: { laneId, rect: el.getBoundingClientRect() } }));
}
export function ContextHost({ lanes }: { lanes: readonly LaneSummary[] }) {
  const [open, setOpen] = useState<{ laneId: string; rect: DOMRect } | null>(null);
  useEffect(() => {
    const on = (e: Event) => setOpen((e as CustomEvent<{ laneId: string; rect: DOMRect }>).detail);
    window.addEventListener(OPEN_CONTEXT, on);
    return () => window.removeEventListener(OPEN_CONTEXT, on);
  }, []);
  const close = useCallback(() => setOpen(null), []);
  return open ? <ContextPanel key={open.laneId + open.rect.top} laneId={open.laneId} me={lanes.find((l) => l.id === open.laneId)} at={open.rect} onClose={close} /> : null;
}

export function ContextPanel({ laneId, me, at, onClose }: { laneId: string; me?: LaneSummary; at: DOMRect; onClose: () => void }) {
  const [r, setR] = useState<ContextReport | null>(null);
  const [busy, setBusy] = useState<string>();
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: Math.max(8, at.left - 452), top: at.top });
  const load = () => window.quill.contextReport(laneId).then(setR, () => setR(null));
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [laneId]);
  // Beside the readout, kept inside the window.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const h = el.offsetHeight;
    const w = el.offsetWidth;
    // From the prompt (low on the screen): above it, its right edge on the cell's. From Details: to its left.
    const low = at.top > window.innerHeight * 0.6;
    const left = low ? at.right - w : at.left - w - 10;
    const top = low ? at.top - h - 8 : at.top;
    setPos({ left: Math.max(8, Math.min(left, window.innerWidth - w - 8)), top: Math.max(8, Math.min(top, window.innerHeight - h - 8)) });
  }, [r, at]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    const down = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) onClose();
    };
    window.addEventListener('keydown', key, true);
    window.addEventListener('mousedown', down, true);
    return () => {
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('mousedown', down, true);
    };
  }, [onClose]);

  const used = r?.used ?? 0;
  const pct = r && r.max ? Math.round((used / r.max) * 100) : 0;
  const unused = (r?.mcp ?? []).filter((m) => !m.used);
  const rereads = (r?.costs ?? []).filter((c) => c.reread);
  const rereadN = (r?.totals ?? []).reduce((n, t) => n + t.rereads, 0) || rereads.length;
  const waste = unused.reduce((n, m) => n + m.tokens, 0) + rereads.reduce((n, c) => n + c.tokens, 0);
  // Requests until it compacts, at the pace of the last ten.
  let left: number | undefined;
  let leftMs: number | undefined;
  if (r?.compactAt && r.steps.length > 3) {
    const tail = r.steps.slice(-11);
    const per = (tail[tail.length - 1].tokens - tail[0].tokens) / (tail.length - 1);
    const each = (tail[tail.length - 1].at - tail[0].at) / (tail.length - 1);
    if (per > 0) {
      left = Math.max(0, Math.round((r.compactAt - used) / per));
      if (each > 0) leftMs = left * each;
    }
  }
  const cat = (ids: string[]) => (r?.cats ?? []).filter((c) => ids.includes(c.id)).reduce((n, c) => n + c.tokens, 0);
  const rows: { label: string; tokens: number; sub?: boolean; hot?: boolean }[] = [];
  if (r) {
    const sys = cat(['system_prompt', 'system_tools']);
    if (sys) rows.push({ label: 'system', tokens: sys });
    const mcp = cat(['mcp_tools', 'mcp_instructions']);
    if (mcp) {
      rows.push({ label: 'MCP', tokens: mcp });
      for (const m of r.mcp.slice(0, 4)) rows.push({ label: m.server, tokens: m.tokens, sub: true, hot: !m.used });
    }
    const items = (kind: 'skill' | 'tool' | 'agent') => (r.items ?? []).filter((x) => x.kind === kind).slice(0, 2);
    const sysAt = rows.findIndex((y) => y.label === 'system');
    if (sysAt >= 0) rows.splice(sysAt + 1, 0, ...items('tool').map((x) => ({ label: x.name, tokens: x.tokens, sub: true })));
    for (const [id, label] of [['memory_files', 'memory'], ['skills', 'skills'], ['custom_agents', 'agents'], ['messages', 'messages']] as const) {
      const t = cat([id]);
      if (!t) continue;
      rows.push({ label, tokens: t });
      if (id === 'memory_files') for (const f of r.memory.slice(0, 4)) rows.push({ label: memName(f.path), tokens: f.tokens, sub: true });
      if (id === 'skills') for (const x of items('skill')) rows.push({ label: x.name, tokens: x.tokens, sub: true });
      if (id === 'custom_agents') for (const x of items('agent')) rows.push({ label: x.name, tokens: x.tokens, sub: true });
      if (id === 'messages' && r.messages) {
        const m = r.messages;
        const parts: [string, number][] = [
          ['tool results', m.toolResults],
          ['claude', m.assistant],
          ['you', m.user],
          ['attachments', m.attachments],
          ['tool calls', m.toolCalls],
        ];
        for (const [n, v] of parts.filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1])) rows.push({ label: n, tokens: v, sub: true });
      }
    }
  }
  const lit = (id: string) => (r?.cats ?? []).some((c) => c.id === id && c.tokens > 0);

  const off = async (server: string) => {
    setBusy(server);
    const err = await window.quill.mcpAction(laneId, server, 'disable');
    setBusy(undefined);
    if (!err) void load();
  };

  return createPortal(
    <div ref={box} className="cx-panel" role="dialog" aria-label="Context" style={{ left: pos.left, top: pos.top }}>
      <span className="cx-lamp" aria-hidden="true" />
      <span className="cx-vt" aria-hidden="true">context</span>
      {!r ? (
        <div className="cx-empty">Reading the context…</div>
      ) : (
        <>
          <div className="cx-reads">
            <div className={meterTone(pct, 'context').trim()}>
              <span className="cx-k">used</span>
              <Vfd text={`${pct}%`} />
              <span className="cx-sub">
                {k(used)} / {k(r.max)}
              </span>
            </div>
            <div>
              <span className="cx-k">compacts in</span>
              {left !== undefined ? <Vfd text={String(Math.min(left, 999))} /> : <span className="cx-dash">-</span>}
              <span className="cx-sub">{left !== undefined ? `requests${leftMs ? ` · ~${mins(leftMs)}` : ''}` : r.compactAt ? 'not enough steps yet' : 'auto-compact off'}</span>
            </div>
            <div className={waste ? 'cx-bad' : undefined}>
              <span className="cx-k">waste</span>
              {waste ? <Vfd text={k(waste)} /> : <Vfd text="0" />}
              <span className="cx-sub">{unused.length + rereadN ? [unused.length ? `${unused.length} mcp` : '', rereadN ? `${rereadN} re-read` : ''].filter(Boolean).join(' · ') : 'none found'}</span>
            </div>
          </div>
          <div className="cx-ann" aria-label="What is in it">
            <span className={lit('system_prompt') ? 'on' : undefined}>system</span>
            <span className={lit('system_tools') ? 'on' : undefined}>tools</span>
            <span className={unused.length ? 'err' : lit('mcp_tools') ? 'on' : undefined}>{unused.length ? 'MCP unused' : 'MCP'}</span>
            <span className={lit('memory_files') ? 'on' : undefined}>memory</span>
            <span className={lit('skills') ? 'on' : undefined}>skills</span>
            <span className={rereads.length ? 'err' : undefined}>re-read</span>
          </div>
          {r.steps.length > 1 && (
            <div className="cx-blk">
              <span className="cx-k">per request</span>
              <Columns r={r} />
            </div>
          )}
          {r.totals.length > 0 && (
            <div className="cx-blk">
              <span className="cx-k">what went in · since the last compact</span>
              {r.totals.map((t) => (
                <div key={t.label} className={`cx-step${t.rereads ? ' bad' : ''}`} title={t.rereads ? `${t.rereads} of these ${t.rereads === 1 ? 'was a re-read' : 'were re-reads'} of an unchanged file` : undefined}>
                  <span className="cx-t">{t.count > 1 ? `x${t.count}` : ''}</span>
                  <span className="cx-l">
                    {t.label}
                    {t.rereads ? <span className="cx-rr"> · {t.rereads} re-read</span> : null}
                  </span>
                  <span className="cx-r">{k(t.tokens)}</span>
                </div>
              ))}
            </div>
          )}
          {rows.length > 0 && (
            <div className="cx-blk">
              <span className="cx-k">share of what is used</span>
              {rows.map((x) => (
                <div key={x.label + (x.sub ? '-s' : '')} className={`cx-mtr${x.sub ? ' sub' : ''}${x.hot ? ' hot' : ''}`} title={x.hot ? 'This session never called it' : undefined}>
                  <span className="cx-k">{x.label}</span>
                  <Segs pct={used ? (x.tokens / used) * 100 : 0} hot={x.hot} />
                  <span className="cx-r">{k(x.tokens)}</span>
                </div>
              ))}
              <div className="cx-scale" aria-hidden="true">
                <span />
                {['0', '25', '50', '75', '100'].map((t) => (
                  <span key={t}>{t}</span>
                ))}
                <span />
              </div>
            </div>
          )}
          {!r.cats.length && <div className="cx-note">{r.why ?? "Claude Code's breakdown is not available."}</div>}
          <div className="cx-acts">
            {unused.slice(0, 2).map((m) => (
              <button key={m.server} className="rr-btn on" disabled={busy === m.server} onClick={() => void off(m.server)} title={`Turn the ${m.server} MCP server off for this session`}>
                {m.server} off here · -{k(m.tokens)}
              </button>
            ))}
            {me && <CompactKey l={me} className="rr-btn" onDone={onClose} />}
          </div>
        </>
      )}
    </div>,
    document.body,
  );
}
