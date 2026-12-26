/*
 * The Now block at the top of Details (ADR 0044): what this session is doing, from nowSummary() (src/core/now.ts).
 * A section with nothing to show is absent. useNow() also feeds the slim strip (DetailsRail in Rails.tsx).
 */
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { ChangeStat, LaneSummary, WireState } from '../../main/index';
import { nowSummary, planLine, type Now } from '../../core/now';
import { agentLabel, fmtDuration } from '../../core/tools';
import { INITIAL_VIEW, k, meterTone, openChangeIn, resetsPhrase, splitTouched, tilde } from './common';
import { openAgentIn, useTick } from './Agents';
import { openContext } from './Context';
import type { Limits } from './Accounts';
import { Hover } from './Hover';
import { Ico } from './icons';
import { arrive } from './instant';
import { ServerKeys, ServerLog } from './Servers';
import { OPEN_USAGE } from './Usage';
import { toolName } from './ui';

/** By session and section, for the window's life: Details unmounts whenever it collapses. */
const kept = new Map<string, boolean | string>();
const subs = new Set<() => void>();
const keep = (key: string, v: boolean | string) => (kept.set(key, v), subs.forEach((f) => f()));
const useKept = (key: string) => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => kept.get(key));
/** The 'details-open' screenshot: everything unfolded, one server's log showing. */
export const SHOT_OPEN = INITIAL_VIEW === 'details-open';
function useFold(laneId: string, id: string, fallback = SHOT_OPEN): [boolean, () => void] {
  const open = (useKept(`${laneId}:${id}`) as boolean | undefined) ?? fallback;
  return [open, () => (open || openBy(`${laneId}:${id}`), keep(`${laneId}:${id}`, !open))];
}
let opening: string | undefined;
/** By the press that opens section `k`, for that press alone. */
export function openBy(k: string) {
  opening = k;
  setTimeout(() => (opening = undefined));
}
/** What a section opens to. It slides in when openBy() named it; drawn open by a push or another session it stands still. */
export function Opened({ k, className, children }: { k: string; className?: string; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (opening === k) arrive(box.current!, 'slide');
  }, []);
  return <div ref={box} className={`now-open${className ? ` ${className}` : ''}`}>{children}</div>;
}
const planKey = (plan: Now['plan']) => plan?.items.map((t) => `${t.id}:${t.state}`).join('|') ?? '';

/** Where the full Details should go next: a Now section, a unit or a row. `focus`: the keyboard asked, so it goes along. */
export const detailsNext: { group?: string; focus?: boolean } = {};
/** Heard by an open Details; a collapsed one reads detailsNext when it mounts. */
export const REVEAL_EVENT = 'quill:details-reveal';
export function revealInDetails(group: string) {
  detailsNext.group = group;
  window.dispatchEvent(new Event(REVEAL_EVENT));
}
/** Before Details changes form under the keyboard: what has the focus is about to go, so the toggle takes it. */
export function holdDetailsFocus() {
  if (document.activeElement?.closest('.df-tab')) detailsNext.focus = true;
}
export function revealPlan(laneId: string) {
  keep(`${laneId}:plan`, true);
  kept.delete(`${laneId}:dismissed`);
  revealInDetails('plan');
}

/** The one visible collapse / open key: at the same spot in both forms, so a second click undoes the first. */
export function DetailsToggle({ open, onClick }: { open: boolean; onClick: () => void }) {
  const key = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!detailsNext.focus) return;
    key.current?.focus();
    // With a section to go to, the focus waits here until that is drawn.
    if (!detailsNext.group) detailsNext.focus = false;
  }, []);
  const label = open ? 'Collapse Details' : 'Open Details';
  return (
    <button
      ref={key}
      className="dt-toggle"
      aria-label={label}
      aria-expanded={open}
      title={`${label} (Ctrl I)`}
      onClick={(e) => {
        // detail 0: Enter or Space. A mouse click leaves the focus free for the prompt.
        detailsNext.focus = e.detail === 0;
        onClick();
      }}
    >
      <Ico n={open ? 'panel-right-collapse' : 'panel-right-expand'} size={15} />
    </button>
  );
}

/** Apart from Details' props: they change many times a second. */
let tokens = { laneId: '', n: 0 };
const tokenSubs = new Set<() => void>();
export function noteTokens(s: WireState) {
  // Claude's two are both output tokens. Codex's total has the running turn in it already; Antigravity's is all tokens,
  // reported as a turn ends, while its turnTokens is output only: the two do not add up.
  const n = s.totalTokens + (s.busy && !s.engine ? s.turnTokens - (s.turnCounted ?? 0) : 0);
  if (tokens.laneId === s.laneId && tokens.n === n) return;
  tokens = { laneId: s.laneId, n };
  tokenSubs.forEach((f) => f());
}
const useTokens = () => useSyncExternalStore((f) => (tokenSubs.add(f), () => void tokenSubs.delete(f)), () => tokens);

const NO_STATS: Record<string, ChangeStat> = {};
const STATS_WAIT = 200;
/** changeStats keys its answer in lower case. */
const statOf = (stats: Record<string, ChangeStat>, path: string): ChangeStat | undefined => stats[path.toLowerCase()];
export type NowData = {
  now: Now;
  edited: string[];
  outside: string[];
  stats: Record<string, ChangeStat>;
  /** The counts are for these very files: only then is a missing one 'not measured' rather than on its way. */
  settled: boolean;
};

/** Details and its strip are never mounted together: this is the only changeStats read either makes. */
export function useNow(s: WireState, me?: LaneSummary): NowData {
  const [edited, outside] = useMemo(() => splitTouched(s.touched, s.root), [s.touched, s.root]);
  const [got, setGot] = useState<{ at: string; key: string; stats: Record<string, ChangeStat> }>();
  // Two sessions can both have a src/App.tsx: never one's counts on the other.
  const at = `${s.laneId}|${s.root}`;
  const key = `${at}|${edited.join('|')}`;
  const asked = useRef('');
  useEffect(() => {
    if (!edited.length) return setGot(undefined);
    let on = true;
    const ask = () => {
      asked.current = at;
      window.quill.changeStats(s.laneId, edited).then(
        (stats) => on && setGot({ at, key, stats: stats ?? NO_STATS }),
        () => on && setGot({ at, key, stats: NO_STATS }),
      );
    };
    const t = setTimeout(ask, asked.current === at ? STATS_WAIT : 0);
    return () => {
      on = false;
      clearTimeout(t);
    };
  }, [key, me?.changeRev, s.dirty]);
  const stats = got?.at === at ? got.stats : NO_STATS;
  const all = nowSummary(
    {
      taskList: s.taskList,
      todos: s.todos,
      agents: s.agents,
      ports: me?.ports,
      crashed: me?.crashed,
      files: [
        ...edited.map((path) => {
          const st = statOf(stats, path);
          return st && !st.binary ? { path, added: st.add, removed: st.del } : { path };
        }),
        ...outside.map((path) => ({ path })),
      ],
      pending: s.pending,
      status: me?.status,
    },
    Date.now(),
  );
  const gone = useKept(`${s.laneId}:dismissed`);
  const now = all.plan && gone === planKey(all.plan) ? { ...all, plan: null } : all;
  return { now, edited, outside, stats, settled: !edited.length || got?.key === key };
}

export function askWords(p: NonNullable<WireState['pending']>): string {
  const i = p.input ?? {};
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  const path = str(i.file_path) || str(i.notebook_path) || str(i.path);
  const file = path.replace(/\\/g, '/').split('/').pop() ?? '';
  const one = (t: string) => t.replace(/\s+/g, ' ').trim();
  if (p.tool === 'ExitPlanMode') return 'Review the plan';
  if (p.tool === 'AskUserQuestion') return 'Answer the question';
  if (p.tool === 'Write') return file ? `Approve write to ${file}` : 'Approve a write';
  if (/^(Edit|MultiEdit|NotebookEdit)$/.test(p.tool)) return file ? `Approve edit to ${file}` : 'Approve an edit';
  if (/^(Bash|PowerShell)$/.test(p.tool) && str(i.command)) return `Approve: ${one(str(i.command))}`;
  if (p.tool === 'WebFetch' && str(i.url)) return `Approve fetch ${one(str(i.url))}`;
  return `Approve ${toolName(p.tool)}`;
}

export const files = (n: number) => `${n} ${n === 1 ? 'file' : 'files'}`;
export function serverWords(servers: Now['servers']): string {
  const starting = servers.filter((x) => x.state === 'starting').length;
  const up = servers.length - starting;
  return [up > 0 && `${up} running`, starting > 0 && `${starting} starting`].filter(Boolean).join(', ');
}

const CAP = 3;
const FILES_CAP = 8;

/** Ticks on its own: Details does not re-render each second. */
export function RunTime({ from }: { from: number }) {
  useTick(true);
  return <>{fmtDuration(Date.now() - from).replace(/ /g, '')}</>;
}

function Sec({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  return (
    <section className={`now-sec now-${id}`} data-now={id} aria-label={label}>
      <h3 className="now-l">{label}</h3>
      {children}
    </section>
  );
}

function Fold({ open, onToggle, what, children }: { open: boolean; onToggle: () => void; what: string; children: React.ReactNode }) {
  return (
    <button className="now-b now-fold" aria-expanded={open} title={`${open ? 'Hide' : 'Show'} ${what}`} onClick={onToggle}>
      {children}
      <Ico n="chevron-right" size={11} className="now-chev" />
    </button>
  );
}

function More({ hidden, open, onToggle }: { hidden: number; open: boolean; onToggle: () => void }) {
  if (hidden <= 0) return null;
  return (
    <button className="now-b now-more" aria-expanded={open} onClick={onToggle}>
      {open ? 'Show fewer' : `Show ${hidden} more`}
    </button>
  );
}

function PlanSec({ laneId, plan }: { laneId: string; plan: NonNullable<Now['plan']> }) {
  const [open, toggle] = useFold(laneId, 'plan', SHOT_OPEN || plan.total <= 5);
  const all = plan.done === plan.total;
  return (
    <Sec id="plan" label="Plan">
      <div className="now-row">
        <Fold open={open} onToggle={toggle} what="the steps">
          <span className="now-big">{planLine(plan)}</span>
        </Fold>
        {all && (
          <button className="now-x" aria-label="Dismiss the finished plan" title="Done: dismiss (it comes back when the list changes)" onClick={() => keep(`${laneId}:dismissed`, planKey(plan))}>
            <Ico n="close" size={11} />
          </button>
        )}
      </div>
      {plan.current && !open && <p className="now-step" title={plan.current}>{plan.current}</p>}
      <div className={`now-bar${plan.total > 24 ? ' many' : ''}`} aria-hidden="true">
        {plan.items.map((t) => <i key={t.id} className={t.state} />)}
      </div>
      {open && (
        <Opened k={`${laneId}:plan`}><ol className="now-steps">
          {plan.items.map((t) => (
            <li key={t.id} className={t.state} title={t.text} aria-current={t.state === 'current' ? 'step' : undefined}>
              <span className="now-mark" aria-hidden="true">{t.state === 'done' && <Ico n="check" size={11} />}</span>
              <span className="now-t">{t.text}</span>
            </li>
          ))}
        </ol></Opened>
      )}
    </Sec>
  );
}

function AgentsSec({ s, now }: { s: WireState; now: Now }) {
  const [open, toggle] = useFold(s.laneId, 'agents');
  const at = Date.now();
  return (
    <Sec id="agents" label="Agents">
      <div className="now-big">{now.agentCount} running</div>
      {(open ? now.agents : now.agents.slice(0, CAP)).map((a) => {
        const full = s.agents.find((x) => x.id === a.id);
        const kind = a.name === 'general-purpose' ? '' : a.name;
        const task = a.task || agentLabel(a.name);
        return (
          <div key={a.id} className="now-row">
            <button className="now-b now-agent" title={`${a.name}: ${task}${a.step ? `\n${a.step}` : ''}\nOpen it`} onClick={() => openAgentIn(s.laneId, a.id)}>
              <i className="now-dot working" aria-hidden="true" />
              <span className="now-t">{task}</span>
              <span className="now-n"><RunTime from={at - a.ms} /></span>
              {(kind || a.step) && <span className="now-d">{[kind, a.step].filter(Boolean).join(' \u00b7 ')}</span>}
            </button>
            {!s.follow && full?.background && (
              <button className="df-x bad now-hov" title="Stop this agent" aria-label={`Stop: ${task}`} onClick={() => void window.quill.stopTask(s.laneId, a.id)}>Stop</button>
            )}
          </div>
        );
      })}
      <More hidden={now.agents.length - CAP} open={open} onToggle={toggle} />
    </Sec>
  );
}

function ChangesSec({ s, c, data: { outside, stats, settled } }: { s: WireState; c: NonNullable<Now['changes']>; data: NowData }) {
  const [open, toggle] = useFold(s.laneId, 'changes');
  const [all, toggleAll] = useFold(s.laneId, 'files');
  const far = new Set(outside);
  const rows = c.rows.filter((f) => !far.has(f.path));
  const missing = settled ? c.unmeasured : 0;
  const none = c.unmeasured === c.files;
  return (
    <Sec id="changes" label="Changes">
      <Fold open={open} onToggle={toggle} what="the files">
        {none ? (
          <>
            <span className="now-big">{files(c.files)}</span>
            {missing > 0 && <span className="now-a">{rows.length ? 'not measured' : 'outside, not measured'}</span>}
          </>
        ) : (
          <>
            <span className="now-big now-diff"><span className="df-add">+{c.added}</span> <span className="df-del">{'\u2212'}{c.removed}</span></span>
            <span className="now-a">{files(c.files)}</span>
          </>
        )}
      </Fold>
      {!none && missing > 0 && <p className="now-note" title="No line counts: outside the project, binary, or ignored by git">{missing} not measured</p>}
      {open && (
        <Opened k={`${s.laneId}:changes`}>
          {(all ? rows : rows.slice(0, FILES_CAP)).map((f) => {
            const st = statOf(stats, f.path);
            const cut = f.path.lastIndexOf('/') + 1;
            const word = st?.binary ? 'binary' : st?.status === 'same' ? 'unchanged' : st?.status === 'new' || st?.status === 'renamed' ? st.status : undefined;
            return (
              <button key={f.path} className="now-b now-file" title={`${f.path}\nOpen the diff`} onClick={() => openChangeIn(s.laneId, f.path)}>
                <span className="now-t">{f.path.slice(cut)}{cut > 0 && <span className="now-dir"> {f.path.slice(0, cut - 1)}</span>}</span>
                {word && <span className="now-n">{word}</span>}
                {(!!f.added || !!f.removed) && <span className="now-n">{!!f.added && <span className="df-add">+{f.added}</span>}{!!f.removed && <span className="df-del"> {'\u2212'}{f.removed}</span>}</span>}
              </button>
            );
          })}
          <More hidden={rows.length - FILES_CAP} open={all} onToggle={toggleAll} />
          {outside.length > 0 && (
            <button className="now-b now-file" title={`${outside.map((p) => tilde(p, s.home)).join('\n')}\nOpen them in Changes`} onClick={() => openChangeIn(s.laneId, `outside:${outside[0]}`)}>
              <span className="now-t">{files(outside.length)} outside the project</span>
            </button>
          )}
        </Opened>
      )}
    </Sec>
  );
}

function ServersSec({ s, me, now, shown, onShow }: { s: WireState; me?: LaneSummary; now: Now; shown?: string; onShow: (id: string | undefined) => void }) {
  const [open, toggle] = useFold(s.laneId, 'servers');
  const [copied, setCopied] = useState<number>();
  useEffect(() => {
    if (copied === undefined) return;
    const t = setTimeout(() => setCopied(undefined), 1400);
    return () => clearTimeout(t);
  }, [copied]);
  const rows = open ? now.servers : now.servers.filter((x, i) => i < CAP || x.id === shown);
  return (
    <Sec id="servers" label="Servers">
      <div className="now-big">{serverWords(now.servers)}</div>
      {rows.map((x) => {
        const url = x.url ?? `http://localhost:${x.port}`;
        // Only a server the app runs has a log and keys.
        const own = !!me?.ports.some((p) => p.server === x.id);
        const on = shown === x.id;
        const name = <><i className={`now-dot ${x.state}`} aria-hidden="true" /><span className="now-t">{x.name}</span></>;
        return (
          <React.Fragment key={x.id}>
            <div className="now-row">
              {own ? (
                <button className="now-b now-srv" aria-expanded={on} title={`${on ? 'Hide' : 'Show'} its output, Restart, Stop`} onClick={() => (on || openBy(`srv:${x.id}`), onShow(on ? undefined : x.id))}>{name}</button>
              ) : (
                <span className="now-srv" title="Not started by the app">{name}</span>
              )}
              {!own && (
                <button className="df-x now-hov" title={`Copy ${url}`} onClick={() => navigator.clipboard.writeText(url).then(() => setCopied(x.port), () => {})}>{copied === x.port ? 'Copied' : 'Copy'}</button>
              )}
              <button className="now-b now-port" title={`Open ${url} in the browser`} onClick={() => window.open(url)}>:{x.port}</button>
            </div>
            {on && own && (
              <Opened k={`srv:${x.id}`} className="srv-open in-df">
                <ServerLog id={x.id} live />
                <ServerKeys laneId={s.laneId} id={x.id} url={url} exited={false} />
              </Opened>
            )}
          </React.Fragment>
        );
      })}
      <More hidden={now.servers.length - CAP} open={open} onToggle={toggle} />
    </Sec>
  );
}

/** 0-100: how far through its window a limit is, so where an even use would be. */
function paceOf(resetsAt: number | undefined, windowSec: number): number | undefined {
  if (!resetsAt) return undefined;
  const left = resetsAt - Date.now() / 1000;
  if (left <= 0 || left > windowSec) return undefined;
  return Math.round((1 - left / windowSec) * 100);
}
const openUsage = () => window.dispatchEvent(new Event(OPEN_USAGE));

function SegMeter({ label, pct, pace, right, more, onClick }: { label: string; pct?: number; pace?: number; right: string; more: string[]; onClick: (el: HTMLElement) => void }) {
  const n = 30;
  const lit = Math.round((Math.max(0, Math.min(100, pct ?? 0)) / 100) * n);
  const mark = pace === undefined ? -1 : Math.min(n - 1, Math.round((pace / 100) * n));
  return (
    <Hover side="left" card={() => more.map((x, i) => <div key={i} className={i ? 'hv-item' : 'hv-title'}>{x}</div>)}>
    <button className="now-b sd-meter" aria-label={more.join(', ')} onClick={(e) => onClick(e.currentTarget)}>
      <span className="sd-k">{label}</span>
      <span className={`sd-segs${meterTone(pct, label === 'Context' ? 'context' : 'usage')}`} aria-hidden="true">
        {Array.from({ length: n }, (_, i) => <i key={i} className={`${i < lit ? 'on ' : ''}z${Math.min(2, Math.floor((i * 3) / n))}${i === mark ? ' pace' : ''}`} />)}
      </span>
      <span className="sd-r">{right}</span>
    </button>
    </Hover>
  );
}

export type UsageKey = { id: string; label: React.ReactNode; title?: string; disabled?: boolean; run?: (e?: React.MouseEvent) => void };
function ContextMeter({ s }: { s: WireState }) {
  const live = useTokens();
  const pct = s.ctxTokens > 0 ? Math.round((s.ctxTokens / s.ctxMax) * 100) : undefined;
  const n = live.laneId === s.laneId ? live.n : s.totalTokens;
  const total = `${k(n)} tokens ${s.engine ? 'used' : 'written'} in this session${s.engine === 'antigravity' && s.busy ? ', before this turn' : ''}`;
  return <SegMeter label="Context" onClick={(el) => pct !== undefined && openContext(s.laneId, el)} pct={pct} right={pct === undefined ? '-' : `${pct}%`} more={pct === undefined ? ['Context: nothing sent yet'] : [`Context: ${pct}% used`, `${k(s.ctxTokens)} of ${k(s.ctxMax)} tokens`, total]} />;
}

function UsageSec({ s, lim, slim, keys }: { s: WireState; lim?: Limits; slim: boolean; keys: UsageKey[] }) {
  const meter = (label: string, what: string, w: { pct: number; resetsAt?: number } | undefined, sec: number) => {
    if (slim || !w) return null;
    const pct = Math.round(w.pct);
    const pace = paceOf(w.resetsAt, sec);
    return <SegMeter label={label} onClick={openUsage} pct={w.pct} pace={pace} right={`${pct}%`} more={[`${what}: ${pct}% used`, ...(w.resetsAt ? [resetsPhrase(w.resetsAt)] : []), ...(pace === undefined ? [] : [`An even pace would be at ${pace}%`])]} />;
  };
  return (
    <Sec id="usage" label="Usage">
      <ContextMeter s={s} />
      {meter('5 hours', '5-hour window', lim?.five_hour, 5 * 3600)}
      {meter('Week', 'Weekly window', lim?.seven_day, 7 * 86400)}
      <div className="sd-foot">
        {keys.map((r) => <button key={r.id} title={r.title} disabled={r.disabled} onClick={r.run}>{r.label}</button>)}
      </div>
    </Sec>
  );
}

export function NowBlock({ s, me, data, needs, suggest, server, onServer, usage }: {
  s: WireState;
  me?: LaneSummary;
  data: NowData;
  needs?: React.ReactNode;
  suggest: React.ReactNode;
  server?: string;
  onServer: (id: string | undefined) => void;
  /** Left out while the rack has it off. */
  usage?: { lim?: Limits; slim: boolean; keys: UsageKey[] };
}) {
  const { now } = data;
  return (
    <div className="now" role="group" aria-label="Now">
      {needs && (
        <section className="now-needs" data-now="needs" aria-label="Needs you">
          <h3 className="now-l">Needs you</h3>
          {needs}
        </section>
      )}
      {suggest}
      {now.plan && <PlanSec laneId={s.laneId} plan={now.plan} />}
      {now.agentCount > 0 && <AgentsSec s={s} now={now} />}
      {now.changes && <ChangesSec s={s} c={now.changes} data={data} />}
      {now.servers.length > 0 && <ServersSec s={s} me={me} now={now} shown={server} onShow={onServer} />}
      {usage && <UsageSec s={s} {...usage} />}
    </div>
  );
}
