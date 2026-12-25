// The Usage screen (docs/systems/accounts-and-limits.md; design Y2 + 6A, 2026-12-09; U1 2026-12-17). Go > Usage. In the rail's look:
// sections stacked like Details (a side gutter with a lamp and the name), the app's pixel dots for every graph.
// Now: each account's 5-hour % and week as glowing readouts, the range's cost. Graph: every account's 5-hour % on one
// axis as groups of dot columns (one column per account per slot), every session's dotted run under
// it in its account's colour with its share. List: each account's rule (its share of the window lit, where it stands
// now, its reset), then its sessions biggest first: when, tokens, cost, share as lit dots. Hovering a row lights its
// run; a click opens the session when it is open. Data: usage.ts in main (turns and limit samples, 35 days).
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { LaneSummary, UsageRow, UsageWire } from '../../main/index';
import type { AccountInfo } from '../../main/accounts';
import { focusSession, useTick } from './instant';
import { meterFill, meterTone } from './common';
import { BackToSessions, Vfd } from './ui';
import { AccountMark } from './icons';
import { colorSolid } from '../../core/app';

export const OPEN_USAGE = 'quill:usage-toggle';
let shown = false;
export const usageShown = () => shown;

/** App's center switch for the Usage screen, like Skills: Go > Usage toggles it. */
export function useUsageSwitch<V extends string>(view: V, setView: (v: V) => void) {
  const live = useRef({ view, setView });
  live.current = { view, setView };
  shown = view === 'usage';
  useEffect(() => {
    const toggle = () => live.current.setView((live.current.view === 'usage' ? 'lanes' : 'usage') as V);
    window.addEventListener(OPEN_USAGE, toggle);
    return () => window.removeEventListener(OPEN_USAGE, toggle);
  }, []);
}

type Range = 'today' | '7d' | '30d';
const RANGES: [Range, string][] = [['today', 'Today'], ['7d', '7 days'], ['30d', '30 days']];
const FALLBACK = ['var(--hf-silver)', 'var(--work)', 'var(--done)', '#c9a0ff', '#7fb4e0'];
const DOT = 3; // a dot's step: 2px dot, 1px gap
const ROWS = 36; // the graph's height in dots (100%)
const TOP_RUNS = 3; // sessions per account drawn under the graph

const hm = (t: number) => new Date(t).toTimeString().slice(0, 5);
const day = (t: number) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const when = (r: UsageRow, range: Range) => (range === 'today' ? `${hm(r.from)}-${hm(r.to)}` : `${day(r.from)} ${hm(r.from)}`);
const tok = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : `${n}`);
const usd = (n: number) => `$${n.toFixed(2)}`;
const pct = (n?: number) => (n === undefined ? '--' : n >= 10 ? `${Math.round(n)}%` : `${n.toFixed(1)}%`);

function Rack({ name, lamp, colour, children }: { name: string; lamp?: string; colour?: string; children: React.ReactNode }) {
  return (
    <section className="us-rack" style={colour ? ({ '--us-c': colour } as React.CSSProperties) : undefined} aria-label={name}>
      <span className="us-lamp" style={lamp ? { background: lamp, boxShadow: `0 0 6px ${lamp}` } : undefined} />
      <span className="us-vt">{name}</span>
      <div className="us-body">{children}</div>
    </section>
  );
}

/** Share as lit dots: 24 dots for 25% of a window (a fuller bar past that is clipped to full). */
function ShareDots({ v, colour }: { v: number; colour: string }) {
  const lit = Math.min(24, Math.round((v / 25) * 24));
  return (
    <svg width={120} height={6} aria-hidden="true">
      {Array.from({ length: 24 }, (_, i) => (
        <rect key={i} x={i * 5} y={2} width={3} height={3} fill={i < lit ? colour : 'var(--hf-unlit)'} />
      ))}
    </svg>
  );
}

export function UsageView({ accounts, lanes }: { accounts: AccountInfo[]; lanes: LaneSummary[] }) {
  const [range, setRange] = useState<Range>('today');
  const [u, setU] = useState<UsageWire>();
  const [hot, setHot] = useState('');
  useTick(true, 60_000);
  const tick = Math.floor(Date.now() / 60_000); // re-read once a minute
  useEffect(() => {
    let live = true;
    void window.quill.usage(range).then((x) => live && setU(x));
    return () => {
      live = false;
    };
  }, [range, tick]);
  // The graph's width follows the screen, less the rack's gutter and padding and the axis labels, so it never scrolls.
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(900);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(Math.max(400, el.clientWidth - 140)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const colourOf = useMemo(() => {
    const m = new Map<string, string>();
    accounts.forEach((a, i) => m.set(a.id, colorSolid(a.color) ?? FALLBACK[i % FALLBACK.length]));
    return (id: string) => m.get(id) ?? FALLBACK[(m.size + id.length) % FALLBACK.length];
  }, [accounts]);
  const rawColourOf = (id: string) => accounts.find((a) => a.id === id)?.color ?? colourOf(id);
  const label = (id: string) => accounts.find((a) => a.id === id)?.label ?? (id || 'Claude Code login');
  const kindOf = (id: string) => accounts.find((a) => a.id === id)?.kind ?? (id === 'codex' ? 'codex' : id === 'antigravity' ? 'antigravity' : 'claude');

  if (!u) return <div className="us-screen" ref={box} />;
  const accts = [...u.accounts].sort((a, b) => b.share - a.share || b.cost - a.cost).map((a) => a.acct);
  // Graph: from the first thing in the range (today: the hour before the first sample) to now, in slots.
  const first = Math.min(...u.samples.filter((s) => s.at > u.from).map((s) => s.at), ...u.rows.map((r) => r.from), u.to);
  const start = range === 'today' ? Math.max(u.from, Math.floor((first - 3_600_000) / 3_600_000) * 3_600_000) : u.from;
  const slots = Math.max(1, Math.ceil((u.to - start) / u.slotMs));
  const group = accts.length * (DOT + 1) + 2;
  const step = Math.max(group, Math.floor(w / slots));
  const shownSlots = Math.min(slots, Math.floor(w / step));
  const s0 = slots - shownSlots; // the newest slots when they don't all fit
  const xOf = (t: number) => Math.round(((t - start) / u.slotMs - s0) * step);
  const H = ROWS * DOT;
  const levels = accts.map((a) => {
    const mine = u.samples.filter((s) => s.acct === a && s.five !== undefined);
    return Array.from({ length: shownSlots }, (_, k) => {
      const end = start + (s0 + k + 1) * u.slotMs;
      let v: number | undefined;
      for (const s of mine) if (s.at <= end) v = s.five;
      return v;
    });
  });
  const ticks: { x: number; t: string }[] = [];
  const tickMs = range === 'today' ? 3_600_000 : 86_400_000;
  for (let t = Math.ceil(start / tickMs) * tickMs; t <= u.to; t += tickMs) {
    const x = xOf(t);
    if (x >= 0) ticks.push({ x, t: range === 'today' ? hm(t) : day(t) });
  }
  // Under the graph only each account's busiest few (design U1: every session made a staircase); a hovered row joins them.
  const runs = accts
    .flatMap((a) => u.rows.filter((r) => r.acct === a).sort((x, y) => y.share - x.share || y.cost - x.cost).slice(0, TOP_RUNS))
    .concat(u.rows.filter((r) => hot === `${r.sid}|${r.acct}`))
    .filter((r, i, all) => all.findIndex((x) => x.sid === r.sid && x.acct === r.acct) === i)
    .sort((a, b) => a.from - b.from);
  const runH = runs.length * 10 + 6;
  const lit = (r: UsageRow) => !hot || hot === `${r.sid}|${r.acct}`;
  const open = (r: UsageRow) => {
    const l = lanes.find((x) => x.sessionId === r.sid);
    if (l) focusSession(l.id);
  };
  const resets = u.accounts.filter((a) => a.reset).map((a) => `${label(a.acct)} ${hm(a.reset! * 1000)}`);

  return (
    <div className="us-screen" ref={box}>
      <div className="us-head">
        <BackToSessions />
        <span className="us-title">Usage</span>
        {RANGES.map(([k, t]) => (
          <button key={k} className={`us-tab${range === k ? ' on' : ''}`} onClick={() => setRange(k)}>
            {t}
          </button>
        ))}
        <span className="us-grow" />
        {resets.length > 0 && <span className="us-note">resets: {resets.join(' · ')}</span>}
      </div>
      <div className="us-scroll">
        <Rack name="Now" lamp="var(--hf-silver)">
          <div className="us-disp">
            {accts.map((a) => {
              const x = u.accounts.find((y) => y.acct === a)!;
              const c = colourOf(a);
              return (
                <span key={a} className="us-ac">
                  <span className="us-an">
                    <AccountMark kind={kindOf(a)} color={rawColourOf(a)} size={12} />
                    {label(a)}
                  </span>
                  <span className="us-pair">
                    <span className={`us-fig${meterTone(x.now)}`}>
                      <i>5 hours</i>
                      <Vfd text={x.now === undefined ? '--' : `${Math.round(x.now)}%`} />
                      <em>{x.reset ? `resets ${hm(x.reset * 1000)}` : ' '}</em>
                    </span>
                    <span className="us-fig">
                      <i>week</i>
                      <Vfd text={x.week === undefined ? '--' : `${Math.round(x.week)}%`} />
                      <em>{usd(x.cost)} {range === 'today' ? 'today' : 'in range'}</em>
                    </span>
                  </span>
                </span>
              );
            })}
            <span className="us-right">
              <i>{range === 'today' ? 'today' : range === '7d' ? '7 days' : '30 days'}</i>
              <span className="us-cost">
                <Vfd text={usd(u.cost)} />
              </span>
              <em>
                {u.rows.length} {u.rows.length === 1 ? 'session' : 'sessions'} · {accts.length} {accts.length === 1 ? 'account' : 'accounts'}
              </em>
              <span className="us-ann">
                {accts.map((a) => {
                  const now = u.accounts.find((y) => y.acct === a)?.now;
                  return (
                    <span key={a} className={now === undefined ? '' : `on${meterTone(now)}`}>
                      {label(a)}
                      {now !== undefined && now >= 70 ? ` ${Math.round(now)}` : ''}
                    </span>
                  );
                })}
              </span>
            </span>
          </div>
        </Rack>
        {!u.rows.length && !u.samples.length ? (
          <Rack name="Graph">
            <div className="us-empty">Nothing yet. Each turn a session finishes is logged here with the account it used.</div>
          </Rack>
        ) : (
          <>
            <Rack name="Graph" lamp={lanes.some((l) => l.status === 'working') ? 'var(--work)' : undefined}>
              <div className="us-gh">
                <b>Each account's 5-hour use</b>
                <span>yellow from 70%, rose from 90%, the tip in the account's colour; under it each account's busiest {TOP_RUNS} sessions (hover a row below to add one)</span>
              </div>
              <svg className="us-graph" width={shownSlots * step + 60} height={H + 18 + runH} aria-label="Each account's 5-hour use over time, and when each session ran">
                {[25, 50, 75, 100].map((p) => (
                  <g key={p}>
                    <line x1={0} x2={shownSlots * step} y1={H - (p / 100) * H} y2={H - (p / 100) * H} stroke="#fff" strokeOpacity={0.04} />
                    <text x={shownSlots * step + 6} y={H - (p / 100) * H + 3} className="us-ax">{p}%</text>
                  </g>
                ))}
                {ticks.map((t) => (
                  <g key={t.x}>
                    <line x1={t.x} x2={t.x} y1={0} y2={H + runH + 6} stroke="#fff" strokeOpacity={0.05} />
                    <text x={t.x + 2} y={H + 12} className="us-ax">{t.t}</text>
                  </g>
                ))}
                {levels.map((lv, ai) =>
                  lv.map((v, k) => {
                    if (v === undefined) return null;
                    const n = Math.max(1, Math.round((v / 100) * ROWS));
                    const own = colourOf(accts[ai]);
                    const x = k * step + ai * (DOT + 1);
                    return (
                      <g key={`${ai}-${k}`} fill={meterFill(v, own)}>
                        {Array.from({ length: n }, (_, r) => (
                          <rect key={r} x={x} y={H - (r + 1) * DOT} width={3} height={2} {...(r === n - 1 ? { fill: own } : { opacity: 0.5 })} />
                        ))}
                      </g>
                    );
                  }),
                )}
                {runs.map((r, i) => {
                  const y = H + 22 + i * 10;
                  const c = colourOf(r.acct);
                  const slotsOn = new Set(r.turnTimes.map((t) => Math.floor((t - start) / u.slotMs) - s0).filter((k) => k >= 0));
                  const last = Math.max(...slotsOn, 0);
                  // The label sits after the session's last turn; when it would run off the graph's right edge it goes
                  // before its first turn instead (or, when the session spans the whole graph, right-aligned at the edge).
                  const first = Math.min(...slotsOn, last);
                  const est = (r.name.length + 5) * 6;
                  const right = shownSlots * step + 56;
                  const after = (last + 1) * step + 6;
                  const label = after + est <= right ? { x: after, a: 'start' as const } : first * step - 6 >= est ? { x: first * step - 6, a: 'end' as const } : { x: right, a: 'end' as const };
                  return (
                    <g key={`${r.sid}|${r.acct}`} opacity={lit(r) ? 1 : 0.25} onMouseEnter={() => setHot(`${r.sid}|${r.acct}`)} onMouseLeave={() => setHot('')}>
                      {[...slotsOn].map((k) => (
                        <rect key={k} x={k * step} y={y} width={Math.min(step - 1, accts.length * (DOT + 1))} height={3} fill={c} />
                      ))}
                      <text x={label.x} y={y + 4} textAnchor={label.a} className="us-run">
                        {r.name} <tspan className="us-run-v">{pct(r.share)}</tspan>
                      </text>
                    </g>
                  );
                })}
              </svg>
            </Rack>
            <Rack name="List">
              <div className="us-row us-heads">
                <span />
                <span>Session</span>
                <span>When</span>
                <span>Tokens</span>
                <span>Cost</span>
                <span>Share of the 5-hour window</span>
                <span />
              </div>
              {accts.map((a) => {
                const x = u.accounts.find((y) => y.acct === a)!;
                const c = colourOf(a);
                const mine = u.rows.filter((r) => r.acct === a);
                return (
                  <div key={a} className="us-acct" style={{ '--us-c': c } as React.CSSProperties}>
                    <div className="us-rule">
                      <span className="us-rn">{label(a)}</span>
                      <b>{pct(x.share)}</b>
                      <span className="us-rd">
                        of its 5-hour window · now {pct(x.now)}
                        {x.reset ? ` · resets ${hm(x.reset * 1000)}` : ''} · {usd(x.cost)}
                      </span>
                      <span className="us-ln" />
                    </div>
                    {mine.map((r) => (
                      <button
                        key={r.sid}
                        className={`us-row${lit(r) ? '' : ' dim'}`}
                        onMouseEnter={() => setHot(`${r.sid}|${r.acct}`)}
                        onMouseLeave={() => setHot('')}
                        onClick={() => open(r)}
                        title={`${r.turns} turn${r.turns === 1 ? '' : 's'}: ${r.turnTimes.slice(-12).map(hm).join(', ')}${lanes.some((l) => l.sessionId === r.sid) ? '\nClick to open it' : ''}`}
                      >
                        <span className="us-bar" />
                        <span className="us-nm">{r.name}</span>
                        <span className="us-m">{when(r, range)}</span>
                        <span className="us-m">{tok(r.tokens)}</span>
                        <span className="us-m">{usd(r.cost)}</span>
                        <ShareDots v={r.share} colour={c} />
                        <span className="us-v">{pct(r.share)}</span>
                      </button>
                    ))}
                  </div>
                );
              })}
              <div className="us-foot">
                Shares are estimates: Claude reports only each account's total, so a window's rise is split between the sessions that ran on it by their cost. Use from outside the app counts toward them.
              </div>
            </Rack>
          </>
        )}
      </div>
    </div>
  );
}
