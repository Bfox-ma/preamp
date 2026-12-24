// Sub-agents the way Claude Code shows them: the transcript row, the panel under the prompt, the Details
// list and the agent's own transcript.
import React, { useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Rich } from './Rich';
import type { AgentWire, WorkflowRunWire } from '../../main/index';
import type { AgentItem, BgTask, ToolCall } from '../../core/session';
import { agentLabel, fmtDuration, plural } from '../../core/tools';
import { TASK_WORD, taskKind, taskSt, taskText, taskTime } from './Tasks';
import { WorkflowCard } from './Workflow';
import { CallHead, Ro } from './ui';

/** Opens a session's agent view from outside its pane (Details, screenshots): detail = { laneId, agentId }. */
export const AGENT_EVENT = 'quill:agent';
/** Open an agent's view in that session's pane; agentId '' goes back to the main chat. */
export const openAgentIn = (laneId: string, agentId: string) => window.dispatchEvent(new CustomEvent(AGENT_EVENT, { detail: { laneId, agentId } }));

/** Which agent each session's pane shows ('' = the main chat), so Details can say where your typing goes. */
const viewing = new Map<string, string>();
const viewSubs = new Set<() => void>();
export const setViewingAgent = (laneId: string, agentId: string | undefined) => {
  if ((viewing.get(laneId) ?? '') === (agentId ?? '')) return;
  if (agentId) viewing.set(laneId, agentId);
  else viewing.delete(laneId);
  viewSubs.forEach((f) => f());
};
const viewSub = (f: () => void) => {
  viewSubs.add(f);
  return () => void viewSubs.delete(f);
};
export const useViewingAgent = (laneId: string) => useSyncExternalStore(viewSub, () => viewing.get(laneId) ?? '');

/** '12.1k' as the CLI prints token counts. */
export const tok = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
/** Its working time: earlier runs (when SendMessage resumed it) plus this one. */
const agentMs = (a: AgentWire) => (a.priorMs ?? 0) + (a.endedAt ?? Date.now()) - (a.runFrom ?? a.startedAt);
export const agentTime = (a: AgentWire) => fmtDuration(agentMs(a));
const STATUS_WORD: Record<AgentWire['status'], string> = { running: 'Running', done: 'Done', error: 'Failed', interrupted: 'Stopped' };
/** The lamp class for an agent's or task's state (interrupted / stopped is unlit). */
const LAMP: Record<string, string> = { running: 'working', done: 'done', completed: 'done', error: 'error', failed: 'error' };
/** 'Done (14 tool uses · 32.1k tokens · 1m 12s)', the Task result's own line. */
export const doneLine = (a: AgentWire) => `Done (${plural(a.toolUses, 'tool use')} · ${tok(a.tokens)} tokens · ${agentTime(a)})`;

// The shared clock (useTick) and its pause for kept panes (TickPause) live in instant.ts; re-exported here.
import { TickPause, useTick } from './instant';
export { TickPause, useTick };

function Elbow({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={`cli-out ${className}`}>
      <span className="elbow" aria-hidden="true">{'⎿'}</span>
      <div className="cli-out-body">{children}</div>
    </div>
  );
}

const callLine = (c: AgentWire['calls'][number]) => `${c.label ?? c.name}${c.arg ? `(${c.arg})` : ''}`;

/** The end of an agent: its Done line, the error, or the interrupt. */
function AgentEnd({ a, result }: { a: AgentWire; result?: string }) {
  if (a.status === 'error') return <Elbow className="bad">{a.note ?? 'Error'}</Elbow>;
  if (a.status === 'interrupted') return <Elbow className="dim">Interrupted · What should Claude do instead?</Elbow>;
  return <Elbow>{result && result.startsWith('Done') ? result : a.background && a.status === 'running' ? <>Backgrounded agent<span className="dim"> (↓ to manage · ctrl+o to expand)</span></> : doneLine(a)}</Elbow>;
}

/**
 * The Task call in a transcript: '● Explore(Find where voids are flagged) (34s · ↓ 12.1k tokens)', its latest
 * tool rows while it runs, then the Done line. Ctrl O shows every tool row. Click opens the agent view.
 */
export function AgentRow({ c, a, expanded, onOpen }: { c: ToolCall; a: AgentWire; expanded: boolean; onOpen: (id: string) => void }) {
  const running = a.status === 'running';
  useTick(running);
  const st = running ? 'running' : a.status === 'done' ? 'ok' : 'error';
  const shown = expanded ? a.calls : running ? a.calls.slice(-3) : [];
  const more = Math.max(0, a.toolUses - shown.length);
  return (
    <div
      className={`cli-tool agent-row st-${st}`}
      role="button"
      tabIndex={0}
      title="Open this agent's transcript"
      onClick={() => onOpen(a.id)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && e.target === e.currentTarget) {
          e.preventDefault();
          onOpen(a.id);
        }
      }}
    >
      <CallHead
        label={agentLabel(a.name)}
        arg={a.description}
        lamp={running ? 'working' : a.status === 'done' ? 'done' : 'error'}
        right={
          running ? (
            <span className="cli-agent-ro">
              <Ro text={agentTime(a)} /> {'·'} {'↓'} <Ro text={tok(a.tokens)} /> tokens
            </span>
          ) : undefined
        }
      />
      {running && !shown.length && <Elbow className="dim">Initializing{'…'}</Elbow>}
      {shown.length > 0 && (
        <Elbow className="dim">
          {shown.map((x) => (
            <div key={x.id} className="agent-step">{callLine(x)}</div>
          ))}
          {running && more > 0 && (
            <div className="cli-more">
              +{more} more tool {more === 1 ? 'use' : 'uses'}
            </div>
          )}
        </Elbow>
      )}
      {!running && <AgentEnd a={a} result={c.result?.summary} />}
    </div>
  );
}

/** What an agent is doing now, for the panel: Claude Code's summary, its latest tool as an activity, or its task (its error once failed). */
const activity = (a: AgentWire) =>
  a.status === 'running' ? (a.summary ?? a.lastTool ?? a.description) : a.status === 'error' ? (a.note ?? a.description) : a.description;

/** How long a finished agent stays in the panel (the CLI drops finished agents shortly after). */
// Deliberate: see docs/decisions/0015-finished-agents-leave-panel.md
export const PANEL_KEEP_MS = 30_000;
/**
 * The agents the panel lists: every running one, and those that finished in the last 30s, but not past your
 * next prompt (turnFrom: when the current prompt was sent; a followed conversation passes none).
 */
export const panelAgents = (agents: AgentWire[], turnFrom?: number, now = Date.now()) =>
  agents.filter((a) => a.status === 'running' || (a.endedAt !== undefined && now - a.endedAt < PANEL_KEEP_MS && (turnFrom === undefined || a.endedAt >= turnFrom)));

/**
 * Under the prompt, as the CLI lists them: '● main' then one row per agent with its live activity, time and
 * tokens. The filled dot marks what the pane shows. Up / Down walk the rows, Enter opens, Esc goes back.
 */
export function AgentPanel({
  agents,
  tasks = [],
  runs = [],
  currentRun,
  current,
  onOpen,
  onOpenTask,
  onOpenRun,
  onMain,
  onLeave,
}: {
  agents: AgentWire[];
  /** Background shells and other tasks, listed after the agents. */
  tasks?: BgTask[];
  /** Workflow runs (visibleRuns()): a row each, with its phase tree under it unless its run view is open. */
  runs?: WorkflowRunWire[];
  /** The run whose view is open, if any. */
  currentRun?: string;
  onOpenRun?: (id: string) => void;
  /** The agent or task whose view is open, if any. */
  current?: string;
  onOpen: (id: string) => void;
  onOpenTask?: (id: string) => void;
  onMain: () => void;
  /** Up from the first row: back to the prompt. */
  onLeave: () => void;
}) {
  useTick(agents.some((a) => a.status === 'running') || tasks.some((t) => t.status === 'running') || runs.some((r) => r.status === 'running'));
  return (
    <div
      className="agent-panel"
      role="listbox"
      aria-label="Agents"
      onKeyDown={(e) => {
        // The run rows' agent lines (.wf-click) are on the same path as the agent rows.
        const rows = [...e.currentTarget.querySelectorAll<HTMLElement>('.agent-pick, .wf-click')];
        const i = rows.indexOf(document.activeElement as HTMLElement);
        if (i < 0) return;
        // Ctrl+O on a run row opens that run (the app-wide Ctrl+O would pick the newest one).
        const run = rows[i].dataset.run;
        if (run && e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'o') {
          e.preventDefault();
          e.stopPropagation();
          onOpenRun?.(run);
        } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          e.stopPropagation();
          if (e.key === 'ArrowUp' && i === 0) onLeave();
          else rows[Math.min(rows.length - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          onMain();
          onLeave();
        }
      }}
    >
      {/* HiFi Round 5: an AGENTS label over a machined rule; each row's mark is a lamp in its state colour (main
          silver) and the row you are viewing has the selected fill; times and tokens are readouts. */}
      <div className="agent-panel-head">
        <span className="hf-label" aria-hidden="true">Agents</span>
        <span className="hf-rule" aria-hidden="true" />
        {/* Back to the main conversation, only while an agent or a run is open: a quiet link at the rule's end. */}
        {(current || currentRun) && (
          <button className="agent-back" tabIndex={-1} title="Back to the main conversation (Esc)" onClick={onMain}>
            {'←'} main
          </button>
        )}
      </div>
      {/* Design K3 (2026-11-25): running agents as cards (type, task, what it is doing now, time, tools, tokens);
          finished ones shrink to chips until they leave (ADR 0015). Shells live in Details, not here. */}
      {(agents.some((a) => a.status === 'running') || runs.some((r) => r.status === 'running')) && (
        <div className="agent-cards">
          {runs
            .filter((r) => r.status === 'running')
            .map((r) => (
              <WorkflowCard key={r.id} r={r} open={currentRun === r.id} onOpen={() => onOpenRun?.(r.id)} />
            ))}
          {agents
            .filter((a) => a.status === 'running')
            .map((a) => (
              <button
                key={a.id}
                className={`agent-pick agent-card st-${a.status}${current === a.id ? ' agent-sel' : ''}`}
                role="option"
                aria-selected={current === a.id}
                tabIndex={-1}
                title={`${a.name}: ${a.description}\nEnter for its transcript`}
                onClick={() => onOpen(a.id)}
              >
                <span className="agent-card-top">
                  <span className="hf-lamp working" aria-hidden="true" />
                  <span className="hf-label">{agentLabel(a.name)}</span>
                </span>
                <span className="agent-card-task">{a.description}</span>
                <span className="agent-card-now">{activity(a)}</span>
                <span className="agent-card-meta">
                  <Ro className="agent-n" text={agentTime(a)} />
                  <span className="agent-card-grow" />
                  {a.toolUses} {a.toolUses === 1 ? 'tool' : 'tools'} {'·'} <Ro className="agent-n" text={tok(a.tokens)} />
                </span>
              </button>
            ))}
        </div>
      )}
      {(agents.some((a) => a.status !== 'running') || runs.some((r) => r.status !== 'running')) && (
        <div className="agent-chips">
          {runs
            .filter((r) => r.status !== 'running')
            .map((r) => (
              <WorkflowCard key={r.id} r={r} open={currentRun === r.id} onOpen={() => onOpenRun?.(r.id)} />
            ))}
          {agents
            .filter((a) => a.status !== 'running')
            .map((a) => (
              <button
                key={a.id}
                className={`agent-pick agent-chip st-${a.status}${current === a.id ? ' agent-sel' : ''}`}
                role="option"
                aria-selected={current === a.id}
                tabIndex={-1}
                title={`${a.name}: ${a.description}\n${STATUS_WORD[a.status]} · Enter for its transcript`}
                onClick={() => onOpen(a.id)}
              >
                <span className={`hf-lamp ${LAMP[a.status] ?? 'off'}`} aria-hidden="true" />
                <span className="ellipsis">{a.description || agentLabel(a.name)}</span>
                <Ro className="agent-n" text={agentTime(a)} />
              </button>
            ))}
        </div>
      )}    </div>
  );
}

/** Details: every agent this conversation had, running first, then the newest finished. */
export function AgentsSection({ agents, onOpen }: { agents: AgentWire[]; onOpen: (id: string) => void }) {
  useTick(agents.some((a) => a.status === 'running'));
  if (!agents.length) return null;
  const sorted = [...agents].sort((x, y) => {
    const rx = x.status === 'running' ? 0 : 1;
    const ry = y.status === 'running' ? 0 : 1;
    return rx - ry || (rx === 0 ? x.startedAt - y.startedAt : (y.endedAt ?? 0) - (x.endedAt ?? 0));
  });
  return (
    <section>
      <div className="insp-head">
        <span className="lbl">Agents</span>
      </div>
      <div className="mini-list">
        {sorted.map((a) => (
          <button key={a.id} className="mini-row agent-item" title={`${a.name}: ${a.description}\n${STATUS_WORD[a.status]} · click to open`} onClick={() => onOpen(a.id)}>
            <span className={`agent-lamp st-${a.status}`} aria-label={STATUS_WORD[a.status]} />
            <span className="ellipsis">
              {a.name} <span className="dim">{'·'} {a.description}</span>
            </span>
            <span className="meta">
              <span className={`agent-word st-${a.status}`}>{STATUS_WORD[a.status]}</span> {'·'} {agentTime(a)} {'·'} {tok(a.tokens)}
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

/**
 * One agent's own transcript in the chat area: back control, '● Explore(...)' with its status, the prompt it
 * was given, its tool rows and text, and how it ended. Re-reads its log whenever it changes.
 */
export function AgentView({
  laneId,
  a,
  agents,
  expanded,
  renderCall,
  onBack,
  onOpen,
  children,
}: {
  laneId: string;
  a: AgentWire;
  agents: Map<string, AgentWire>;
  expanded: boolean;
  renderCall: (c: ToolCall) => React.ReactNode;
  onBack: () => void;
  onOpen: (id: string) => void;
  /** A permission box waiting in this session (it replaces the prompt, so it shows here too). */
  children?: React.ReactNode;
}) {
  const [data, setData] = useState<{ log: AgentItem[]; dropped: number; prompt?: string }>();
  const [fullPrompt, setFullPrompt] = useState(false);
  const running = a.status === 'running';
  useTick(running);
  useEffect(() => {
    let gone = false;
    window.quill.agentLog(laneId, a.id).then((d) => !gone && setData(d), () => {});
    return () => {
      gone = true;
    };
  }, [laneId, a.id, a.rev]);
  const scroller = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [data, expanded, !!children]);
  // A workflow agent's full prompt comes with its log (the wire carries a preview).
  const prompt = data?.prompt ?? a.prompt;
  const promptLines = prompt.split('\n');
  const long = promptLines.length > 4 || prompt.length > 400;
  return (
    <div
      ref={scroller}
      className="transcript agent-view"
      onScroll={(e) => {
        const el = e.currentTarget;
        pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
      }}
    >
      <div className="agent-head st-ah">
          <span className="st-ah-g" aria-hidden="true">
            <span className={`hf-lamp ${running ? 'working' : a.status === 'done' ? 'done' : 'error'}`} />
            <span className="st-ah-lb">Agent</span>
          </span>
          <span className="st-ah-c">
            <span className="st-ah-t">
              <span className={`st-ah-tag st-${a.status}`}>{a.name}</span>
              <span className="st-ah-task">{a.description}</span>
            </span>
            <span className={`st-ah-st agent-word st-${a.status}`}>{STATUS_WORD[a.status]}</span>
          </span>
          <span className="st-ah-r">
            <span><span className="st-ah-k">time</span><span className="st-ah-v">{agentTime(a)}</span></span>
            <span><span className="st-ah-k">tools</span><span className="st-ah-v">{a.toolUses}</span></span>
            <span><span className="st-ah-k">tok</span><span className="st-ah-v">{tok(a.tokens)}</span></span>
          </span>
          <button className="agent-back st-ah-back" onClick={onBack} title="Back to the session (esc)">
            <kbd>Esc</kbd> back to session
          </button>
        </div>
      {prompt && (
        <div className="you agent-prompt">
          <div className="you-line">
            <span className="gt" aria-hidden="true">❯</span>
            <span className={`you-text${long && !fullPrompt ? ' agent-clamp' : ''}`}>{prompt}</span>
          </div>
          {long && (
            <button className="agent-more-btn" onClick={() => setFullPrompt(!fullPrompt)}>
              {fullPrompt ? 'Show less' : `Show all (${promptLines.length} ${promptLines.length === 1 ? 'line' : 'lines'})`}
            </button>
          )}
        </div>
      )}
      {data && data.dropped > 0 && <div className="cli-more">{'…'} {plural(data.dropped, 'earlier step')} not kept</div>}
      {data?.log.map((it, i) =>
        it.kind === 'text' ? (
          <div key={`t${i}`} className="reply">
            <span className="bullet" aria-hidden="true">{'●'}</span>
            <Rich text={it.text} />
          </div>
        ) : it.kind === 'user' ? (
          <div key={`u${i}`} className="you">
            <div className="you-line">
              <span className="gt" aria-hidden="true">❯</span>
              <span className="you-text">{it.text}</span>
            </div>
          </div>
        ) : agents.get(it.call.id) ? (
          <AgentRow key={it.call.id} c={it.call} a={agents.get(it.call.id)!} expanded={expanded} onOpen={onOpen} />
        ) : (
          <React.Fragment key={it.call.id}>{renderCall(it.call)}</React.Fragment>
        ),
      )}
      {data && !data.log.length && running && <Elbow className="dim">Initializing{'…'}</Elbow>}
      {!running && <AgentEnd a={a} />}
      {children}
    </div>
  );
}
