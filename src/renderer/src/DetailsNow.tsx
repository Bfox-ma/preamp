/*
 * The Now block at the top of Details (ADR 0044): what this session is doing, from nowSummary() (src/core/now.ts).
 * A section with nothing to show is absent. useNow() also feeds the slim strip (DetailsRail in Rails.tsx).
 */
import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { ChangeStat, LaneSummary, WireState } from '../../main/index';
import { nowSummary, planLine, type Now } from '../../core/now';
import { agentLabel, fmtDuration } from '../../core/tools';
import { INITIAL_VIEW, k, leftOf, meterTone, openChangeIn, resetsPhrase, splitTouched, tilde } from './common';
import { openAgentIn, useTick } from './Agents';
import { openContext } from './Context';
import type { Limits } from './Accounts';
import { Ico } from './icons';
import { ServerKeys, ServerLog } from './Servers';
import { OPEN_USAGE } from './Usage';
import { toolName } from './ui';

// ---------------------------------------------------------------- open, dismissed

/** By session and section, for the window's life: Details unmounts whenever it collapses. */
const kept = new Map<string, boolean | string>();
const subs = new Set<() => void>();
const keep = (key: string, v: boolean | string) => (kept.set(key, v), subs.forEach((f) => f()));
const useKept = (key: string) => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => kept.get(key));
/** The 'details-open' screenshot: everything unfolded, one server's log showing. */
export const SHOT_OPEN = INITIAL_VIEW === 'details-open';
function useFold(laneId: string, id: string, fallback = SHOT_OPEN): [boolean, () => void] {
  const open = (useKept(`${laneId}:${id}`) as boolean | undefined) ?? fallback;
  return [open, () => keep(`${laneId}:${id}`, !open)];
}
const planKey = (plan: Now['plan']) => plan?.items.map((t) => `${t.id}:${t.state}`).join('|') ?? '';

// ---------------------------------------------------------------- reaching a section from outside

/** Where the full Details should go next: a Now section, a unit or a row. `focus`: the keyboard asked, so it goes along. */
export const detailsNext: { group?: string; focus?: boolean } = {};
/** An open Details goes there at once; a collapsed one hears nothing and reads detailsNext when it mounts. */
export const REVEAL_EVENT = 'quill:details-reveal';
export function revealInDetails(group: string) {
  detailsNext.group = group;
  window.dispatchEvent(new Event(REVEAL_EVENT));
}
export function revealPlan(laneId: string) {
  keep(`${laneId}:plan`, true);
  revealInDetails('plan');
}

/** The one visible collapse / open key: at the same spot in both forms, so a second click undoes the first. */
export function DetailsToggle({ open, onClick }: { open: boolean; onClick: () => void }) {
  const key = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!detailsNext.focus || detailsNext.group) return;
    detailsNext.focus = false;
    key.current?.focus();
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

// ---------------------------------------------------------------- the data

const NO_STATS: Record<string, ChangeStat> = {};
/** changeStats keys its answer in lower case. */
const statOf = (stats: Record<string, ChangeStat>, path: string): ChangeStat | undefined => stats[path.toLowerCase()];
export type NowData = {
  now: Now;
  edited: string[];
  outside: string[];
  stats: Record<string, ChangeStat>;
  /** False until git has counted: 0 lines would be a claim. */
  counted: boolean;
};

/** Details and its strip are never mounted together: this is the only changeStats read either makes. */
export function useNow(s: WireState, me?: LaneSummary): NowData {
  const [edited, outside] = useMemo(() => splitTouched(s.touched, s.root), [s.touched, s.root]);
  const [got, setGot] = useState<{ lane: string; stats: Record<string, ChangeStat> }>();
  useEffect(() => {
    if (!edited.length) return setGot(undefined);
    let on = true;
    window.quill.changeStats(s.laneId, edited).then((x) => on && setGot({ lane: s.laneId, stats: x ?? {} }), () => {});
    return () => void (on = false);
  }, [s.laneId, edited.join('|'), s.busy]);
  // Two sessions can both have a src/App.tsx: never one's counts on the other.
  const stats = got?.lane === s.laneId ? got.stats : NO_STATS;
  const all = nowSummary(
    {
      taskList: s.taskList,
      todos: s.todos,
      agents: s.agents,
      ports: me?.ports,
      crashed: me?.crashed,
      files: edited.map((path) => ({ path, added: statOf(stats, path)?.add, removed: statOf(stats, path)?.del })),
      pending: s.pending,
      status: me?.status,
    },
    Date.now(),
  );
  const gone = useKept(`${s.laneId}:dismissed`);
  const now = all.plan && gone === planKey(all.plan) ? { ...all, plan: null } : all;
  return { now, edited, outside, stats, counted: !!all.changes && all.changes.added + all.changes.removed > 0 };
}

/** The ask, as a Details row says it: 'Approve edit to App.tsx'. */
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
/** '2 running', '1 running, 1 crashed'. */
export function serverWords(servers: Now['servers']): string {
  const crashed = servers.filter((x) => x.state === 'crashed').length;
  const up = servers.length - crashed;
  return [up > 0 && `${up} running`, crashed > 0 && `${crashed} crashed`].filter(Boolean).join(', ');
}

// ---------------------------------------------------------------- pieces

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

/** A section's figure as the key that opens what is behind it. */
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
        <ol className="now-steps now-in">
          {plan.items.map((t) => (
            <li key={t.id} className={t.state} title={t.text} aria-current={t.state === 'current' ? 'step' : undefined}>
              <span className="now-mark" aria-hidden="true">{t.state === 'done' && <Ico n="check" size={11} />}</span>
              <span className="now-t">{t.text}</span>
            </li>
          ))}
        </ol>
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
        const name = agentLabel(a.name);
        return (
          <div key={a.id} className="now-row">
            <button className="now-b now-agent" title={`${a.name}: ${full?.description ?? a.doing}\nOpen it`} onClick={() => openAgentIn(s.laneId, a.id)}>
              <i className="now-dot working" aria-hidden="true" />
              <span className="now-t">{name}</span>
              <span className="now-n"><RunTime from={at - a.ms} /></span>
              <span className="now-d">{a.doing}</span>
            </button>
            {!s.follow && full?.background && (
              <button className="df-x bad now-hov" title="Stop this agent" aria-label={`Stop ${name}`} onClick={() => void window.quill.stopTask(s.laneId, a.id)}>Stop</button>
            )}
          </div>
        );
      })}
      <More hidden={now.agents.length - CAP} open={open} onToggle={toggle} />
    </Sec>
  );
}

function ChangesSec({ s, data: { now, outside, stats, counted } }: { s: WireState; data: NowData }) {
  const [open, toggle] = useFold(s.laneId, 'changes');
  const [all, toggleAll] = useFold(s.laneId, 'files');
  const c = now.changes;
  const rows = c?.rows ?? [];
  return (
    <Sec id="changes" label="Changes">
      <Fold open={open} onToggle={toggle} what="the files">
        {c && counted ? (
          <>
            <span className="now-big now-diff"><span className="df-add">+{c.added}</span> <span className="df-del">{'\u2212'}{c.removed}</span></span>
            <span className="now-a">{files(c.files)}</span>
          </>
        ) : (
          <>
            <span className="now-big">{files(c?.files ?? outside.length)}</span>
            {!c && <span className="now-a">outside the project</span>}
          </>
        )}
      </Fold>
      {open && (
        <div className="now-in">
          {(all ? rows : rows.slice(0, FILES_CAP)).map((f) => {
            const st = statOf(stats, f.path);
            const cut = f.path.lastIndexOf('/') + 1;
            return (
              <button key={f.path} className="now-b now-file" title={`${f.path}\nOpen the diff`} onClick={() => openChangeIn(s.laneId, f.path)}>
                <span className="now-t">{f.path.slice(cut)}{cut > 0 && <span className="now-dir"> {f.path.slice(0, cut - 1)}</span>}</span>
                {st?.status === 'new' && <span className="now-n">new</span>}
                {st && <span className="now-n">{st.binary ? 'binary' : <>{st.add > 0 && <span className="df-add">+{st.add}</span>}{st.del > 0 && <span className="df-del"> {'\u2212'}{st.del}</span>}</>}</span>}
              </button>
            );
          })}
          <More hidden={rows.length - FILES_CAP} open={all} onToggle={toggleAll} />
          {outside.length > 0 && (
            <button className="now-b now-file" title={`${outside.map((p) => tilde(p, s.home)).join('\n')}\nOpen them in Changes`} onClick={() => openChangeIn(s.laneId, `outside:${outside[0]}`)}>
              <span className="now-t">{c ? `${files(outside.length)} outside the project` : 'All changes'}</span>
            </button>
          )}
        </div>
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
  const down = now.servers.every((x) => x.state === 'crashed');
  return (
    <Sec id="servers" label="Servers">
      <div className={`now-big${down ? ' bad' : ''}`}>{down ? serverWords(now.servers) : `${now.servers.filter((x) => x.state !== 'crashed').length} running`}</div>
      {rows.map((x) => {
        const url = x.url ?? `http://localhost:${x.port}`;
        const bad = x.state === 'crashed';
        // Only a server the app runs has a log and keys.
        const own = bad || !!me?.ports.some((p) => p.server === x.id);
        const on = shown === x.id;
        const name = <><i className={`now-dot ${x.state}`} aria-hidden="true" /><span className="now-t">{x.name}</span></>;
        return (
          <React.Fragment key={x.id}>
            <div className="now-row">
              {own ? (
                <button className="now-b now-srv" aria-expanded={on} title={`${on ? 'Hide' : 'Show'} its output, ${bad ? 'Restart, Dismiss' : 'Restart, Stop'}`} onClick={() => onShow(on ? undefined : x.id)}>{name}</button>
              ) : (
                <span className="now-srv" title="Not started by the app">{name}</span>
              )}
              {!own && (
                <button className="df-x now-hov" title={`Copy ${url}`} onClick={() => navigator.clipboard.writeText(url).then(() => setCopied(x.port), () => {})}>{copied === x.port ? 'Copied' : 'Copy'}</button>
              )}
              {bad ? (
                <span className="now-n bad">exit {me?.crashed?.find((c) => c.server === x.id)?.code}</span>
              ) : (
                <button className="now-b now-port" title={`Open ${url} in the browser`} onClick={() => window.open(url)}>:{x.port}</button>
              )}
            </div>
            {on && own && (
              <div className="srv-open in-df now-in">
                <ServerLog id={x.id} live={!bad} />
                <ServerKeys laneId={s.laneId} id={x.id} url={url} exited={bad} />
              </div>
            )}
          </React.Fragment>
        );
      })}
      <More hidden={now.servers.length - CAP} open={open} onToggle={toggle} />
    </Sec>
  );
}

// ---------------------------------------------------------------- usage

/** How far through its window a limit is (0-100), from its reset time: the even-pace mark on the meter. */
function paceOf(resetsAt: number | undefined, windowSec: number): number | undefined {
  if (!resetsAt) return undefined;
  const left = resetsAt - Date.now() / 1000;
  if (left <= 0 || left > windowSec) return undefined;
  return Math.round((1 - left / windowSec) * 100);
}
const openUsage = () => window.dispatchEvent(new Event(OPEN_USAGE));
const resetWord = (sec?: number) => (!sec ? '' : sec * 1000 - Date.now() >= 86_400_000 ? new Date(sec * 1000).toLocaleDateString([], { weekday: 'short' }) : leftOf(sec));

function SegMeter({ label, pct, pace, right, title, onClick }: { label: string; pct?: number; pace?: number; right: string; title: string; onClick: (el: HTMLElement) => void }) {
  const n = 30;
  const lit = Math.round((Math.max(0, Math.min(100, pct ?? 0)) / 100) * n);
  const mark = pace === undefined ? -1 : Math.min(n - 1, Math.round((pace / 100) * n));
  return (
    <button className="now-b sd-meter" title={title} onClick={(e) => onClick(e.currentTarget)}>
      <span className="sd-k">{label}</span>
      <span className={`sd-segs${meterTone(pct, label === 'Context' ? 'context' : 'usage')}`} aria-hidden="true">
        {Array.from({ length: n }, (_, i) => <i key={i} className={`${i < lit ? 'on ' : ''}z${Math.min(2, Math.floor((i * 3) / n))}${i === mark ? ' pace' : ''}`} />)}
      </span>
      <span className="sd-r">{right}</span>
    </button>
  );
}

export type UsageKey = { id: string; label: React.ReactNode; title?: string; disabled?: boolean; run?: () => void };
function UsageSec({ s, lim, slim, keys }: { s: WireState; lim?: Limits; slim: boolean; keys: UsageKey[] }) {
  const started = s.ctxTokens > 0;
  const ctx = started ? Math.round((s.ctxTokens / s.ctxMax) * 100) : undefined;
  const window5 = lim?.five_hour;
  const week = lim?.seven_day;
  const meter = (label: string, what: string, w: { pct: number; resetsAt?: number }, sec: number) => {
    const pct = Math.round(w.pct);
    return <SegMeter label={label} onClick={openUsage} pct={w.pct} pace={paceOf(w.resetsAt, sec)} right={[`${pct}%`, resetWord(w.resetsAt)].filter(Boolean).join(' \u00b7 ')} title={`${what}: ${pct}% used${w.resetsAt ? `, resets ${resetsPhrase(w.resetsAt)}` : ''}. The mark is where an even pace would be by now.\nOpen Usage`} />;
  };
  return (
    <Sec id="usage" label="Usage">
      <SegMeter label="Context" onClick={(el) => started && openContext(s.laneId, el)} pct={ctx} right={ctx === undefined ? 'Not started' : `${ctx}% \u00b7 ${k(s.ctxTokens)}`} title={started ? `Context: ${k(s.ctxTokens)} of ${k(s.ctxMax)}\n${k(s.totalTokens)} tokens written in this session\nShow what fills it` : 'Context: nothing sent yet'} />
      {!slim && window5 && meter('5 hours', '5-hour window', window5, 5 * 3600)}
      {!slim && week && meter('Week', 'Weekly window', week, 7 * 86400)}
      <div className="sd-foot">
        {keys.map((r) => <button key={r.id} title={r.title} disabled={r.disabled} onClick={r.run}>{r.label}</button>)}
      </div>
    </Sec>
  );
}

// ---------------------------------------------------------------- the block

export function NowBlock({ s, me, data, needs, suggest, server, onServer, usage }: {
  s: WireState;
  me?: LaneSummary;
  data: NowData;
  /** The rows that wait on you, drawn by Details; undefined when there are none. */
  needs?: React.ReactNode;
  suggest: React.ReactNode;
  /** The server whose log is open. */
  server?: string;
  onServer: (id: string | undefined) => void;
  /** Left out while the rack has it off. */
  usage?: { lim?: Limits; slim: boolean; keys: UsageKey[] };
}) {
  const { now, outside } = data;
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
      {(now.changes || outside.length > 0) && <ChangesSec s={s} data={data} />}
      {now.servers.length > 0 && <ServersSec s={s} me={me} now={now} shown={server} onShow={onServer} />}
      {usage && <UsageSec s={s} {...usage} />}
    </div>
  );
}
