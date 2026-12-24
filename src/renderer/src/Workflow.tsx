// Workflow runs (the Workflow tool): the run row and phase tree in the agents dock, the compact tree in
// Details, the full run view in the chat pane, and the helpers they share. Data: WorkflowRunWire.
import React, { useEffect, useRef, useState } from 'react';
import type { WorkflowAgentWire, WorkflowRunWire } from '../../main/index';
import type { ToolCall } from '../../core/session';
import { fmtDuration } from '../../core/tools';
import { PANEL_KEEP_MS, tok, useTick } from './Agents';
import { Ro } from './ui';

type Run = WorkflowRunWire;
type WA = WorkflowAgentWire;

/** Opens a session's run view from outside its pane (Details): detail = { laneId, runId }. */
export const RUN_EVENT = 'quill:run';
export const openRunIn = (laneId: string, runId: string) => window.dispatchEvent(new CustomEvent(RUN_EVENT, { detail: { laneId, runId } }));

/** A run answers to any of its ids (its id moves from the call id to the task id to the run id as they arrive). */
export const runMatches = (r: Run, id: string) => r.id === id || r.runId === id || r.taskId === id || r.toolUseId === id;

/**
 * A run's id for the window's own bookkeeping (the run view's selection and folds): its call id, else its
 * task id, else its id. Unlike r.id it does not move as the task id and run id arrive.
 */
export const runKey = (r: Run) => r.toolUseId ?? r.taskId ?? r.id;

/**
 * An agent's key in the run view: its index in the run when known. A queued agent's id is '#<index>' until
 * it starts and gets Claude Code's agent id, and the selection and inline expand must not drop it then.
 */
const agentKey = (a: WA) => (a.index !== undefined ? `a:i${a.index}` : `a:${a.id}`);

/** After this long without a tool event a running agent reads 'idle 3m' (plain text; no colour yet). */
export const IDLE_AFTER_MS = 90_000;
const idleMs = (a: WA, now: number) => (a.state === 'running' && a.lastActivityAt && now - a.lastActivityAt > IDLE_AFTER_MS ? now - a.lastActivityAt : 0);
/** '52s', then whole minutes ('4m'), then '1h 12m': for the narrow places (Details, idle). */
export const shortMs = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`;
};
/** The tool name of an activity: 'Read' from 'Read(HelpPage.tsx)', else its first word. */
const toolWord = (t?: string) => (t ? (/^[\w.-]+(?=\()/.exec(t)?.[0] ?? t.split(' ')[0]) : '');

export const runMs = (r: Run, now = Date.now()) => r.durationMs ?? (r.endedAt ?? now) - r.startedAt;
const agentMs = (a: WA, now: number) => (a.state === 'queued' ? 0 : (a.endedAt ?? now) - a.startedAt);
const modelWord = (m?: string) => (m ? (/opus|sonnet|haiku/i.exec(m)?.[0].toLowerCase() ?? m.replace(/^claude-/, '')) : '');

const RUN_WORD: Record<Run['status'], string> = { running: 'Running', done: 'Done', error: 'Failed', stopped: 'Stopped' };
const RUN_ST: Record<Run['status'], string> = { running: 'running', done: 'done', error: 'error', stopped: 'interrupted' };

export function runCounts(r: Run) {
  const n = (s: WA['state']) => r.agents.filter((a) => a.state === s).length;
  return { done: n('done'), failed: n('failed'), running: n('running'), queued: n('queued'), total: r.agents.length };
}

export type Phase = {
  title: string;
  agents: WA[];
  done: number;
  failed: number;
  running: number;
  queued: number;
  idle: number;
  tokens: number;
  ms: number;
  state: 'done' | 'running' | 'waiting';
};

/** The run's phases in script order (plus any phase only its agents name), each with its agents and totals. */
export function phasesOf(r: Run, now = Date.now()): Phase[] {
  const names = [...new Set([...r.phases.map((p) => p.title), ...r.agents.map((a) => a.phase)])];
  return names
    .map((title) => {
      const agents = r.agents.filter((a) => a.phase === title);
      const count = (s: WA['state']) => agents.filter((a) => a.state === s).length;
      const started = agents.filter((a) => a.state !== 'queued');
      const running = count('running');
      const queued = count('queued');
      const from = Math.min(...started.map((a) => a.startedAt));
      const to = running ? now : Math.max(...started.map((a) => a.endedAt ?? now));
      return {
        title,
        agents,
        done: count('done'),
        failed: count('failed'),
        running,
        queued,
        idle: agents.filter((a) => idleMs(a, now) > 0).length,
        tokens: agents.reduce((s, a) => s + a.tokens, 0),
        ms: started.length ? to - from : 0,
        state: running ? 'running' : queued && queued === agents.length ? 'waiting' : queued ? 'running' : 'done',
      } satisfies Phase;
    })
    .filter((p) => p.agents.length || r.phases.some((x) => x.title === p.title));
}

/** The phase at work: the first running one, else the first waiting one, else the last. */
export const currentPhase = (ps: Phase[]) => ps.find((p) => p.state === 'running') ?? ps.find((p) => p.state === 'waiting') ?? ps.at(-1);

/**
 * The runs the dock lists: every live one, and one that ended in the last 30s but not past your next prompt
 * (the run row follows ADR 0015; its agents stay listed for as long as the run is live).
 */
export const visibleRuns = (runs: Run[], turnFrom?: number, now = Date.now()) =>
  runs.filter((r) => r.status === 'running' || (r.endedAt !== undefined && now - r.endedAt < PANEL_KEEP_MS && (turnFrom === undefined || r.endedAt >= turnFrom)));

/**
 * The runs Details shows ("only while a run exists"): every live one; an ended one of your own until your
 * next prompt (never one read back before your first turn here); in a followed session, the dock's 30s rule.
 */
export const detailsRuns = (runs: Run[], follow: boolean, turnFrom?: number, now = Date.now()) =>
  follow ? visibleRuns(runs, undefined, now) : runs.filter((r) => r.status === 'running' || (r.endedAt !== undefined && turnFrom !== undefined && r.endedAt >= turnFrom));

/**
 * What an agent is doing, in one short line: idle time, its latest tool, or how it ended. failWord: a failed
 * agent reads 'Failed · <tool>' (the run view, whose red ⎿ line carries the reason) instead of the reason.
 */
export function activityOf(a: WA, now = Date.now(), failWord = false): { text: string; idle?: string; bad?: boolean } {
  if (a.state === 'queued') return { text: 'queued' };
  if (a.state === 'failed') {
    if (failWord) return { text: a.lastTool ? `Failed · ${toolWord(a.lastTool)}` : 'Failed', bad: true };
    return { text: a.error ?? a.note ?? 'Failed', bad: true };
  }
  if (a.state === 'stopped') return { text: 'Stopped' };
  if (a.state === 'done') return { text: 'Done' };
  const quiet = idleMs(a, now);
  return { text: a.lastTool ?? 'Initializing…', idle: quiet ? `idle ${shortMs(quiet)}` : undefined };
}

// ---------------------------------------------------------------- Claude Code's workflow views (2.1.325)

/** Its compact elapsed time (glt): '42s', '1m32s', '2h05m', '1d03h'. */
export function compactMs(ms: number): string {
  const n = Math.max(0, Math.floor(ms / 1000));
  if (n < 60) return `${n}s`;
  const m = Math.floor(n / 60);
  if (m < 60) return `${m}m${String(n % 60).padStart(2, '0')}s`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h${String(m % 60).padStart(2, '0')}m`;
  return `${Math.floor(h / 24)}d${String(h % 24).padStart(2, '0')}h`;
}

/** 'claude-opus-5-5' -> 'Opus 5.5'. */
const displayModel = (m?: string) => {
  const x = m?.match(/(opus|sonnet|haiku|fable)-(\d+)-(\d+)/i);
  if (x) return `${x[1][0].toUpperCase()}${x[1].slice(1).toLowerCase()} ${x[2]}.${x[3]}`;
  return m ? m.replace(/^claude-/, '') : '';
};

/** Its duration words for an agent's time column (Sn). */
const agentTime = (a: WA, now: number) => (a.state === 'queued' ? '' : fmtDuration(agentMs(a, now)));

/** A phase as the detail view sees it: not started until an agent starts; done (or failed) once all ended. */
type PhaseState = 'not-started' | 'running' | 'done' | 'failed';
function phaseState(p: Phase): PhaseState {
  if (!p.agents.length || p.agents.every((a) => a.state === 'queued')) return 'not-started';
  if (p.agents.some((a) => a.state === 'running' || a.state === 'queued')) return 'running';
  return p.agents.some((a) => a.state === 'failed') ? 'failed' : 'done';
}

/** An agent's mark: ✓ done, ✗ failed, ◌ queued or stopped, ● running (the theme's subtle colour). */
const MARK: Record<WA['state'], [string, string]> = {
  done: ['✓', 'wfx-ok'],
  failed: ['✗', 'wfx-bad'],
  queued: ['◌', 'wfx-subtle'],
  stopped: ['◌', 'wfx-subtle'],
  running: ['●', 'wfx-subtle'],
};

/** Model, then '45.7k tok' / 'idle 2m' / 'queued' / 'stopped' / 'failed' (ya). */
function agentStats(a: WA, now: number): string {
  const d: string[] = [];
  if (a.tokens > 0) d.push(`${tok(a.tokens)} tok`);
  if (a.state === 'running' && a.lastActivityAt && now - a.lastActivityAt >= 30_000) d.push(`idle ${fmtDuration(now - a.lastActivityAt)}`);
  if (a.state === 'queued') d.push('queued');
  if (a.state === 'stopped') d.push('stopped');
  if (a.state === 'failed') d.push('failed');
  return [displayModel(a.model), d.join(' · ')].filter(Boolean).join(' · ');
}

/** The pill bar: ▰ filled in the text colour, ▱ empty and dim; filled = floor(done * width / total). */
function Pill({ done, total, width }: { done: number; total: number; width: number }) {
  const n = total > 0 ? Math.floor((done * width) / total) : 0;
  return (
    <span className="wfx-pill" aria-label={`${done} of ${total}`}>
      <span>{'▰'.repeat(n)}</span>
      <span className="wfx-empty">{'▱'.repeat(width - n)}</span>
    </span>
  );
}

/** Done and total the way its footer counts them (mft): done agents of max(agent count, listed agents). */
function footCounts(r: Run) {
  const done = r.agents.filter((a) => a.state === 'done').length;
  const failed = r.agents.filter((a) => a.state === 'failed').length;
  return { done, failed, total: r.agents.length };
}

/**
 * The run's line under the prompt (VY / $H): '❯ ○ name  ▰▰▱▱…  3/9 · 4m12s · ↓ 412.6k tokens'. Dim unless
 * selected or hovered; the ○ is green when it completed, red when it failed or was stopped, red while running
 * with a failed agent. An .agent-pick, so the dock's Up / Down walk it; Enter (or a click) opens the run view.
 */
export function WorkflowPick({ r, open, onOpen }: { r: Run; open: boolean; style?: React.CSSProperties; onOpen: () => void }) {
  const c = footCounts(r);
  const bullet = r.status === 'done' ? 'wfx-ok' : r.status === 'error' || r.status === 'stopped' ? 'wfx-bad' : c.failed > 0 ? 'wfx-bad' : '';
  const parts = [c.total > 0 ? `${c.done}/${c.total}` : '', compactMs(runMs(r)), r.totalTokens > 0 ? `↓ ${tok(r.totalTokens)} tokens` : ''].filter(Boolean);
  return (
    <button className={`agent-pick wfx-row${open ? ' agent-sel' : ''}`} data-run={r.id} role="option" aria-selected={open} tabIndex={-1} title={`${r.name}: ${r.description}`} onClick={onOpen}>
      <span className="wfx-ptr">{open ? '❯ ' : '  '}</span>
      <span className={`wfx-bullet ${bullet}`}>{'○'} </span>
      <span className="wfx-name">{r.name}</span>
      <span className="wfx-tail">
        {c.total > 0 && <Pill done={c.done} total={c.total} width={20} />}
        {c.total > 0 && '  '}
        {parts.join(' · ')}
      </span>
    </button>
  );
}

/**
 * A run under the prompt as a card (design K3, like the agent cards): WORKFLOW and the run's name, the phase at
 * work and its agents, a segmented phase bar (done green, at work teal), time and tokens. Finished runs are chips.
 */
export function WorkflowCard({ r, open, onOpen }: { r: Run; open: boolean; onOpen: () => void }) {
  const ps = phasesOf(r);
  const at = Math.max(0, ps.findIndex((p) => phaseState(p) === 'running'));
  const cur = ps[at];
  const c = footCounts(r);
  if (r.status !== 'running') {
    return (
      <button className={`agent-pick agent-chip st-${RUN_ST[r.status]}${open ? ' agent-sel' : ''}`} data-run={r.id} role="option" aria-selected={open} tabIndex={-1} title={`${r.name}: ${r.description}
${RUN_WORD[r.status]} · Enter for the run`} onClick={onOpen}>
        <span className={`hf-lamp ${r.status === 'done' ? 'done' : 'error'}`} aria-hidden="true" />
        <span className="ellipsis">{r.name}</span>
        <Ro className="agent-n" text={compactMs(runMs(r))} />
      </button>
    );
  }
  return (
    <button className={`agent-pick agent-card wf-card${open ? ' agent-sel' : ''}`} data-run={r.id} role="option" aria-selected={open} tabIndex={-1} title={`${r.name}: ${r.description}
Enter for the run`} onClick={onOpen}>
      <span className="agent-card-top">
        <span className="hf-lamp working" aria-hidden="true" />
        <span className="hf-label">Workflow</span>
      </span>
      <span className="agent-card-task">{r.name}</span>
      <span className="agent-card-now">
        {cur ? `${cur.title} · ${cur.done}/${cur.agents.length} agents` : r.description}
        {c.failed > 0 ? ` · ${c.failed} failed` : ''}
      </span>
      <span className="wf-card-bar" aria-hidden="true">
        {ps.map((p, i) => (
          <i key={p.title} className={phaseState(p) === 'done' ? 'd' : phaseState(p) === 'failed' ? 'f' : i === at ? 'r' : ''} />
        ))}
      </span>
      <span className="agent-card-meta">
        <Ro className="agent-n" text={compactMs(runMs(r))} />
        <span className="agent-card-grow" />
        phase {at + 1}/{ps.length}
        {r.totalTokens > 0 && <> {'·'} <Ro className="agent-n" text={tok(r.totalTokens)} /></>}
      </span>
    </button>
  );
}

/** One phase row of the Phases box (ii): pointer, ✓ / ✗ / its number, title, done/total once started. */
function PhaseLine({ p, i, sel, pointer }: { p: Phase; i: number; sel: boolean; pointer: boolean }) {
  const st = phaseState(p);
  const mark = st === 'done' ? '✓' : st === 'failed' ? '✗' : String(i + 1);
  const markCls = sel ? 'wfx-sel' : st === 'done' ? 'wfx-ok' : st === 'failed' ? 'wfx-bad' : 'wfx-inactive';
  return (
    <>
      <span className={sel ? 'wfx-sel' : ''}>{pointer && sel ? '❯ ' : '  '}</span>
      <span className={markCls}>{mark} </span><span className={`wfx-ptitle${sel ? ' wfx-sel' : st === 'not-started' ? ' wfx-dim' : ''}`}>{p.title}</span>
      {st !== 'not-started' && p.agents.length > 0 && <span className={`wfx-count ${sel ? 'wfx-sel' : 'wfx-inactive'}`}>{p.agents.filter((a) => a.state === 'done').length}/{p.agents.length}</span>}
    </>
  );
}

/** One agent row of the right box (li): pointer, mark, label (dim while it runs), model · stats, time on the right. */
function AgentLine({ a, sel, now, labelCh }: { a: WA; sel: boolean; now: number; labelCh: number }) {
  const [glyph, cls] = MARK[a.state];
  const quiet = !sel;
  return (
    <>
      <span className="wfx-sel">{sel ? '❯' : ' '}</span>
      <span className={cls}>{glyph}</span>
      <span className={`wfx-label${sel ? ' wfx-sel' : a.state === 'running' ? ' wfx-dim' : ''}`} style={{ width: `${labelCh}ch` }}>{a.label}</span>
      <span className={`wfx-stats${sel ? ' wfx-sel' : quiet ? ' wfx-dim' : ''}`}>{agentStats(a, now)}</span>
      <span className={`wfx-time${sel ? ' wfx-sel' : quiet ? ' wfx-dim' : ''}`}>{agentTime(a, now)}</span>
    </>
  );
}

export type RunViewMem = { sel?: string; open?: string; toggled: Record<string, boolean> };

/**
 * The run's detail view in the chat pane (qr): two rounded boxes, 'Phases' and '<phase> · N agents'.
 * Up / Down move in the focused box; Right, Tab or Enter go from the phases to their agents; Enter on an
 * agent opens its transcript; Left, Tab or Esc go back to the phases; Esc there goes back to the session.
 */
export function WorkflowView({
  r,
  mem,
  onBack,
  onAgent,
  children,
}: {
  laneId: string;
  r: Run;
  /** The pane's memory of this run's view (it outlives the view). */
  mem: RunViewMem;
  expanded?: boolean;
  initialOpen?: string;
  renderCall?: (c: ToolCall) => React.ReactNode;
  onBack: () => void;
  onAgent: (id: string) => void;
  /** A permission box waiting in this session. */
  children?: React.ReactNode;
}) {
  const live = r.status === 'running';
  useTick(live);
  const now = Date.now();
  const ps = phasesOf(r, now);
  const cur = Math.max(0, ps.indexOf(currentPhase(ps) as Phase));
  const saved = mem.sel?.split('|');
  const [phase, setPhaseS] = useState(() => (saved ? Math.min(Number(saved[0]) || 0, Math.max(0, ps.length - 1)) : cur));
  const [level, setLevelS] = useState<'phases' | 'agents'>(() => (saved?.[1] === 'agents' ? 'agents' : 'phases'));
  const [agent, setAgentS] = useState(() => Number(saved?.[2]) || 0);
  const remember = (p: number, l: string, a: number) => (mem.sel = `${p}|${l}|${a}`);
  const setPhase = (p: number) => (setPhaseS(p), setAgentS(0), remember(p, level, 0));
  const setLevel = (l: 'phases' | 'agents') => (setLevelS(l), remember(phase, l, agent));
  const setAgent = (a: number) => (setAgentS(a), remember(phase, level, a));
  const root = useRef<HTMLDivElement>(null);
  // A waiting permission box takes the focus (its keys must work at once, as under the prompt); else the view.
  useEffect(() => (root.current?.querySelector<HTMLElement>('.pcard') ?? root.current)?.focus(), []);
  const p = ps[Math.min(phase, ps.length - 1)];
  const agents = p?.agents ?? [];
  const ai = Math.min(agent, Math.max(0, agents.length - 1));
  const openAgent = (a?: WA) => a && !a.id.startsWith('#') && onAgent(a.id);
  const onKey = (e: React.KeyboardEvent) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.target !== root.current && (e.target as HTMLElement).closest('button, input, textarea, select, .pcard')) return;
    const stop = () => (e.preventDefault(), e.stopPropagation());
    const k = e.key;
    if (k === 'ArrowDown' || k === 'ArrowUp') {
      stop();
      const d = k === 'ArrowDown' ? 1 : -1;
      if (level === 'phases') setPhase(Math.min(ps.length - 1, Math.max(0, phase + d)));
      else setAgent(Math.min(agents.length - 1, Math.max(0, ai + d)));
    } else if (level === 'phases' && (k === 'ArrowRight' || k === 'Tab' || k === 'Enter')) {
      stop();
      if (agents.length) setLevel('agents');
    } else if (level === 'agents' && k === 'Enter') {
      stop();
      openAgent(agents[ai]);
    } else if (level === 'agents' && (k === 'ArrowLeft' || k === 'Tab' || k === 'Escape')) {
      stop();
      setLevel('phases');
    }
  };
  const word = p ? `${p.title} · ${agents.length} ${agents.length === 1 ? 'agent' : 'agents'}` : 'No phases';
  const c = footCounts(r);
  const lampOf = (s: WA['state']) => (s === 'done' ? 'd' : s === 'running' ? 'n' : s === 'failed' ? 'e' : '');
  const phaseLamp = (x: Phase) => ({ done: 'd', running: 'n', failed: 'e', 'not-started': '' })[phaseState(x)];
  const shown = agents[ai];
  const pick = (i: number) => (setPhase(i), setLevel('phases'), root.current?.focus());
  // Design M1 (2026-11-25): the phase bar with names and a dot per agent on top; the phase rail and the chosen phase's
  // agent rows; then the selected agent in full (its task, what it is doing, its recent steps), filling the pane.
  return (
    <div ref={root} className="transcript wf-view wfm" tabIndex={0} aria-label={`Workflow ${r.name}`} onKeyDown={onKey}>
      <div className="wfm-head">
        <button className="agent-back" onClick={onBack} title="Back to the session (esc)">
          {'←'} Back to session <span className="dim">(esc)</span>
        </button>
        <div className="wfm-title">
          <span className={`wfm-lamp ${r.status === 'running' ? 'n' : r.status === 'done' ? 'd' : 'e'}`} aria-hidden="true" />
          <span className="wfm-name">{r.name}</span>
          <span className={`wfm-state st-${RUN_ST[r.status]}`}>{RUN_WORD[r.status]}</span>
          <span className="wfm-grow" />
          <span className="wfm-meta">
            {compactMs(runMs(r, now))} {'·'} {tok(r.totalTokens)} tokens {'·'} {c.done} of {c.total} agents done{c.failed ? ` · ${c.failed} failed` : ''}
          </span>
        </div>
        {r.description && <div className="wfm-desc">{r.description}</div>}
        {r.error && <div className="agent-sub wf-bad">{r.error}</div>}
      </div>
      {ps.length > 0 && (
        <div className="wfm-bar">
          {ps.map((x, i) => (
            <button key={x.title} className={`wfm-seg${i === phase ? ' sel' : ''}`} title={`${x.title}: ${x.done} of ${x.agents.length} done`} onClick={() => pick(i)}>
              <i className={phaseLamp(x)} />
              <span>
                {x.title} <span className="wfm-segc">{x.done}/{x.agents.length}</span>
              </span>
            </button>
          ))}
        </div>
      )}
      {r.agents.length > 0 && (
        <div className="wfm-dots" aria-hidden="true">
          {r.agents.map((a) => (
            <i key={agentKey(a)} className={lampOf(a.state)} />
          ))}
        </div>
      )}
      <div className="wfm-main">
        <div className="wfm-rail">
          {ps.map((x, i) => (
            <button key={x.title} className={`wfm-prow${i === phase ? ' sel' : ''}${level === 'phases' && i === phase ? ' focus' : ''}`} onClick={() => pick(i)}>
              <span className={`wfm-lamp ${phaseLamp(x)}`} aria-hidden="true" />
              <span className="wfm-ptitle">{x.title}</span>
              <span className="wfm-pc">{x.done}/{x.agents.length}</span>
            </button>
          ))}
        </div>
        <div className="wfm-rows">
          <div className="wfm-rows-head">
            <span className="hf-label">{word}</span>
            {p && <span className="wfm-sub">{p.running} running{p.queued ? ` · ${p.queued} queued` : ''}{p.failed ? ` · ${p.failed} failed` : ''}</span>}
          </div>
          {!agents.length && <div className="wfm-empty">{p && phaseState(p) === 'not-started' ? 'Not started yet' : 'No agents'}</div>}
          {agents.map((a, i) => (
            <button
              key={agentKey(a)}
              className={`wfm-arow st-${a.state}${i === ai ? ' sel' : ''}${level === 'agents' && i === ai ? ' focus' : ''}`}
              title={`${a.label}\nClick again (or Enter) for its transcript`}
              onClick={() => {
                if (level === 'agents' && i === ai) openAgent(a);
                setLevelS('agents');
                setAgent(i);
                root.current?.focus();
              }}
            >
              <span className={`wfm-lamp ${lampOf(a.state)}`} aria-hidden="true" />
              <span className="wfm-alabel">{a.label}</span>
              <span className="wfm-now">{a.state === 'running' ? (a.summary ?? a.lastTool ?? 'Initializing…') : a.state === 'failed' ? (a.error ?? 'Failed') : a.state}</span>
              <span className="wfm-num">{a.tokens > 0 ? tok(a.tokens) : ''}</span>
              <span className="wfm-num">{agentTime(a, now)}</span>
            </button>
          ))}
        </div>
      </div>
      {shown && (
        <div className="wfm-detail">
          <div className="wfm-detail-head">
            <span className={`wfm-lamp ${lampOf(shown.state)}`} aria-hidden="true" />
            <span className="wfm-dname">{shown.label}</span>
            <span className="wfm-sub">{agentStats(shown, now)}</span>
            <span className="wfm-grow" />
            {!shown.id.startsWith('#') && (
              <button className="ci-btn" onClick={() => openAgent(shown)}>Open transcript</button>
            )}
          </div>
          {(shown.prompt || shown.description) && (
            <div className="wfm-block">
              <span className="hf-label">Task</span>
              <div className="wfm-text">{shown.prompt || shown.description}</div>
            </div>
          )}
          {shown.state === 'running' && (shown.summary || shown.lastTool) && (
            <div className="wfm-block">
              <span className="hf-label">Now</span>
              <div className="wfm-text">{shown.summary ?? shown.lastTool}</div>
            </div>
          )}
          {shown.calls.length > 0 && (
            <div className="wfm-block">
              <span className="hf-label">Recent steps</span>
              <div className="wfm-steps">
                {shown.calls.slice(-8).map((x) => (
                  <div key={x.id} className="wfm-step">{`${x.label ?? x.name}${x.arg ? `(${x.arg})` : ''}`}</div>
                ))}
              </div>
            </div>
          )}
          {(shown.result || shown.error) && (
            <div className="wfm-block">
              <span className="hf-label">{shown.error ? 'Error' : 'Result'}</span>
              <div className={`wfm-text${shown.error ? ' wf-bad' : ''}`}>{shown.error ?? shown.result}</div>
            </div>
          )}
        </div>
      )}
      <div className="wf-keys">
        {'↑↓'} select {'·'} {level === 'phases' ? `→ agents · esc back` : `enter transcript · ← phases · esc phases`}
      </div>
      {children}
    </div>
  );
}
/**
 * Details (design W1 + W2): one recessed panel per run. The run's name (click opens the run view), its lamp and
 * time; a phase bar (done green, at work teal, to come unlit) with the phase names under it (click one to show its
 * agents); a dot per agent across the run, done/total; the shown phase's agents as lamp rows with their times
 * (click one for its transcript); then time and tokens.
 */
export function WorkflowSection({ runs, onRun, onAgent }: { runs: Run[]; onRun: (id: string) => void; onAgent: (id: string) => void }) {
  useTick(runs.some((r) => r.status === 'running'));
  const [picked, setPicked] = useState<Record<string, number>>({});
  if (!runs.length) return null;
  const now = Date.now();
  const dot = (s: WA['state']) => (s === 'done' ? 'd' : s === 'running' ? 'n' : s === 'failed' ? 'e' : '');
  return (
    <section className="wfd">
      {runs.map((r) => {
        const c = footCounts(r);
        const ps = phasesOf(r, now);
        const cur = Math.max(0, ps.indexOf(currentPhase(ps) as Phase));
        const pi = Math.min(picked[r.id] ?? cur, Math.max(0, ps.length - 1));
        const p = ps[pi];
        const runLamp = r.status === 'running' ? 'n' : r.status === 'error' ? 'e' : r.status === 'done' ? 'd' : '';
        return (
          <div key={r.id} className="wfd-run">
            <div className="wfd-head">
              <span className="hf-label">Workflow</span>
              <span className="wfd-grow" />
              <span className={`wfd-lamp ${runLamp}`} aria-hidden="true" />
              <span className="wfd-t">{RUN_WORD[r.status] === 'Running' ? compactMs(runMs(r, now)) : RUN_WORD[r.status]}</span>
            </div>
            <button className="wfd-name" title={`${r.description}\nClick to open the run`} onClick={() => onRun(r.id)}>
              <span className="ellipsis">{r.name}</span>
              <span className="wfd-n">
                {c.done}
                <span className="hf-u">/{c.total}</span>
              </span>
            </button>
            {ps.length > 0 && (
              <div className="wfd-phases">
                {ps.map((x, i) => (
                  <button key={x.title} className={`wfd-ph${i === pi ? ' sel' : ''}`} title={`${x.title}: ${x.done} of ${x.agents.length} done${x.failed ? `, ${x.failed} failed` : ''}`} onClick={() => setPicked({ ...picked, [r.id]: i })}>
                    <i className={x.state === 'done' ? (x.failed ? 'e' : 'd') : x.state === 'running' ? 'n' : ''} />
                    <span>{x.title}</span>
                  </button>
                ))}
              </div>
            )}
            {r.agents.length > 0 && (
              <div className="wfd-dots" aria-hidden="true">
                {r.agents.map((a) => (
                  <i key={agentKey(a)} className={dot(a.state)} />
                ))}
              </div>
            )}
            {p && p.agents.length > 0 && (
              <div className="wfd-agents">
                {p.agents.map((a) => (
                  <button key={agentKey(a)} className={`wfd-agent st-${a.state}`} title={`${a.label}\n${agentStats(a, now)}\nClick for its transcript`} onClick={() => !a.id.startsWith('#') && onAgent(a.id)}>
                    <span className={`wfd-lamp ${dot(a.state)}`} aria-hidden="true" />
                    <span className="wfd-label">{a.label}</span>
                    <span className="wfd-t">{agentTime(a, now)}</span>
                  </button>
                ))}
              </div>
            )}
            <div className="wfd-foot">
              {compactMs(runMs(r, now))} {'·'} {tok(r.totalTokens)} tokens{c.failed ? <span className="wfd-bad"> {'·'} {c.failed} failed</span> : null}
            </div>
          </div>
        );
      })}
    </section>
  );
}
/** The transcript's Workflow row, after its call: ' (4m 12s · ↓ 412.6k tokens)', live while the run is. */
export function WorkflowCallTail({ r }: { r: Run }) {
  useTick(r.status === 'running');
  return (
    <span className="dim">
      {' '}({fmtDuration(runMs(r))} {'·'} {'↓'} {tok(r.totalTokens)} tokens)
    </span>
  );
}
