// Background tasks, the todo checklist and MCP connectors, the way Claude Code shows them: task rows under the
// prompt (next to the agents), a task's live output, and the Details sections.
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { BgTask, McpServer, RetryState, TaskItem, Todo } from '../../core/session';
import { fmtDuration } from '../../core/tools';
import { useTick } from './Agents';
import { CallHead } from './ui';

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07|\r(?!\n)/g;

export const taskTime = (t: BgTask) => fmtDuration((t.endedAt ?? Date.now()) - t.startedAt);
/** The name column: 'shell' for a background command, else Claude Code's task type. */
export const taskKind = (t: BgTask) => (t.type === 'local_bash' ? 'shell' : t.type === 'mcp_task' ? 'mcp' : t.type.replace(/^local_/, ''));
/** What the row says: the command for a shell, else the task's description. */
export const taskText = (t: BgTask) => t.command ?? t.description;
export const TASK_WORD: Record<BgTask['status'], string> = { running: 'running', done: 'completed', error: 'failed', stopped: 'stopped' };
/** The agent status classes the panel's styles already have. */
export const taskSt = (t: BgTask) => (t.status === 'stopped' ? 'interrupted' : t.status);

/** Tasks the panel lists: background ones still running, and any that started this turn. */
export const panelTasks = (tasks: BgTask[], turnFrom?: number) =>
  tasks.filter((t) => t.background && (t.status === 'running' || (turnFrom !== undefined && t.startedAt >= turnFrom - 1000)));

/** /tasks: the CLI's list of background work, as command output. */
export function tasksText(tasks: BgTask[], agents: { name: string; description: string; status: string; background?: boolean }[]): string {
  const shells = tasks.filter((t) => t.background);
  const bgAgents = agents.filter((a) => a.background || a.status === 'running');
  if (!shells.length && !bgAgents.length) return 'No tasks currently running';
  const rows = [
    ...shells.map((t) => `- \`${taskText(t).replace(/`/g, "'").slice(0, 120)}\` (${TASK_WORD[t.status]} · ${taskTime(t)})`),
    ...bgAgents.map((a) => `- ${a.name}: ${a.description} (${a.status === 'running' ? 'running' : a.status})`),
  ];
  return `**Background tasks**\n\n${rows.join('\n')}\n\nOpen one from the list under the prompt to see its output or stop it.`;
}

/**
 * One task's live output in the chat area, as the CLI's /tasks detail: the command, status and time, the end
 * of what it printed (re-read each second while it runs), and Stop.
 */
export function TaskView({ laneId, t, onBack }: { laneId: string; t: BgTask; onBack: () => void }) {
  const [out, setOut] = useState<{ output: string; total: number } | null>();
  const [stopping, setStopping] = useState(false);
  const running = t.status === 'running';
  useTick(running);
  useEffect(() => {
    let gone = false;
    const load = () => window.quill.taskOutput(laneId, t.id).then((r) => !gone && setOut(r ?? null), () => {});
    load();
    if (!running) return () => void (gone = true);
    const iv = setInterval(load, 1000);
    return () => {
      gone = true;
      clearInterval(iv);
    };
  }, [laneId, t.id, running]);
  const scroller = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [out]);
  const text = out?.output.replace(ANSI, '') ?? '';
  const st = running ? 'running' : t.status === 'done' ? 'ok' : 'error';
  return (
    <div
      ref={scroller}
      className="transcript agent-view"
      onScroll={(e) => {
        const el = e.currentTarget;
        pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
      }}
    >
      <div className="agent-head">
        <button className="agent-back" onClick={onBack} title="Back to the session (esc)">
          {'←'} Back to session <span className="dim">(esc)</span>
        </button>
        <div className={`cli-tool st-${st}`}>
          <CallHead label={t.type === 'local_bash' ? 'Shell' : taskKind(t)} arg={taskText(t)} lamp={st === 'running' ? 'working' : st === 'ok' ? 'done' : 'error'} />
        </div>
        <div className="agent-sub">
          <span className={`agent-word st-${taskSt(t)}`}>{TASK_WORD[t.status][0].toUpperCase() + TASK_WORD[t.status].slice(1)}</span> {'·'} {taskTime(t)}
          {t.command && t.description !== t.command && <> {'·'} {t.description}</>}
          {running && (
            <>
              {' '}
              {'·'}{' '}
              <button
                className="bg-stop"
                disabled={stopping}
                onClick={() => {
                  setStopping(true);
                  window.quill.stopTask(laneId, t.id).finally(() => setStopping(false));
                }}
              >
                {stopping ? 'Stopping…' : 'Stop'}
              </button>
            </>
          )}
        </div>
      </div>
      {out === undefined ? (
        <div className="cli-more">Reading output{'…'}</div>
      ) : out === null ? (
        <div className="cli-more">Output not available{t.status === 'stopped' ? ' (the Claude process that ran it has ended)' : ''}</div>
      ) : (
        <>
          {out.total > out.output.length && <div className="cli-more">{'…'} showing the last {Math.round(out.output.length / 1024)} KB of {Math.max(1, Math.round(out.total / 1024))} KB</div>}
          <pre className="bg-out">{text || (running ? 'No output yet' : 'No output')}</pre>
        </>
      )}
      {t.summary && !running && <div className="cli-out"><span className="elbow" aria-hidden="true">{'⎿'}</span><div className="cli-out-body">{t.summary}</div></div>}
    </div>
  );
}

/** Details: background tasks this Claude process ran, running first. */
export function TasksSection({ tasks, onOpen }: { tasks: BgTask[]; onOpen: (id: string) => void }) {
  const shown = tasks.filter((t) => t.background);
  useTick(shown.some((t) => t.status === 'running'));
  if (!shown.length) return null;
  const sorted = [...shown].sort((x, y) => (x.status === 'running' ? 0 : 1) - (y.status === 'running' ? 0 : 1) || y.startedAt - x.startedAt);
  return (
    <section>
      <div className="insp-head">
        <span className="lbl">Background tasks</span>
      </div>
      <div className="mini-list">
        {sorted.map((t) => (
          <button key={t.id} className="mini-row agent-item" title={`${taskText(t)}\n${TASK_WORD[t.status]} · click for output`} onClick={() => onOpen(t.id)}>
            <span className={`agent-lamp st-${taskSt(t)}`} aria-label={TASK_WORD[t.status]} />
            <span className="ellipsis mono bg-cmd">{taskText(t)}</span>
            <span className="meta">{taskTime(t)}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- the CLI's task list (Ctrl+T)

/**
 * The list the CLI's task list, 'Next:' line and spinner verb read: Claude's TaskCreate / TaskUpdate list,
 * else its TodoWrite checklist (numbered from 1, as tasks are).
 */
export function taskItems(taskList: TaskItem[] | undefined, todos: Todo[]): TaskItem[] {
  if (taskList?.length) return taskList;
  return todos.map((t, i) => ({ id: String(i + 1), subject: t.content, activeForm: t.activeForm, status: t.status }));
}
/** The task Claude is on (the CLI's spinner verb: its activeForm, else its subject). */
export function currentTask(tasks: TaskItem[]): TaskItem | undefined {
  return tasks.find((t) => t.status !== 'pending' && t.status !== 'completed');
}
export const taskVerb = (t: TaskItem) => [t.activeForm, t.subject].map((x) => x?.replace(/\s+/g, ' ').trim()).find(Boolean);
/** The CLI's 'Next:' task: the first pending one not blocked by an open task, else the first pending. */
export function nextTask(tasks: TaskItem[]): TaskItem | undefined {
  const pending = tasks.filter((t) => t.status === 'pending');
  if (!pending.length) return undefined;
  const open = new Set(tasks.filter((t) => t.status !== 'completed').map((t) => t.id));
  return pending.find((t) => !(t.blockedBy ?? []).some((b) => open.has(b))) ?? pending[0];
}
const byId = (a: TaskItem, b: TaskItem) => {
  const x = parseInt(a.id, 10);
  const y = parseInt(b.id, 10);
  return !isNaN(x) && !isNaN(y) ? x - y : a.id.localeCompare(b.id);
};
/** Recently completed tasks stay at the top this long (the CLI's 30 s). */
const RECENT_MS = 30_000;
/** Rows the list shows before ' … +N in progress, N pending, N completed' (the CLI's 5 on a tall terminal). */
const TASK_ROWS = 5;
const TASK_ICON: Record<TaskItem['status'], string> = { completed: '✔', in_progress: '◼', pending: '◻' };

/**
 * The CLI's task list: '✔' done (struck through, dim), '◼' in progress (bold, Claude colour), '◻' open,
 * ' › blocked by #a, #b'. Standalone (no turn running) it has the 'N tasks (…)' header.
 */
export function TaskList({ tasks, standalone }: { tasks: TaskItem[]; standalone?: boolean }) {
  // When each task completed (null: it already was when the list first showed).
  const doneAt = useRef<Map<string, number | null>>(undefined);
  doneAt.current ??= new Map(tasks.filter((t) => t.status === 'completed').map((t) => [t.id, null]));
  const [, rerender] = useState(0);
  const now = Date.now();
  const done = new Set(tasks.filter((t) => t.status === 'completed').map((t) => t.id));
  const at = doneAt.current;
  for (const id of done) if (!at.has(id)) at.set(id, now);
  for (const id of [...at.keys()]) if (!done.has(id)) at.delete(id);
  useEffect(() => {
    const t = Date.now();
    let next = Infinity;
    for (const v of at.values()) if (v !== null && v + RECENT_MS > t) next = Math.min(next, v + RECENT_MS);
    if (next === Infinity) return;
    const h = setTimeout(() => rerender((n) => n + 1), next - t);
    return () => clearTimeout(h);
  });
  if (!tasks.length) return null;
  const nDone = done.size;
  const nOpen = tasks.filter((t) => t.status === 'pending').length;
  const nProg = tasks.length - nDone - nOpen;
  const open = new Set(tasks.filter((t) => t.status !== 'completed').map((t) => t.id));
  let shown: TaskItem[];
  let rest: TaskItem[] = [];
  if (tasks.length > TASK_ROWS) {
    const recent: TaskItem[] = [];
    const old: TaskItem[] = [];
    for (const t of tasks.filter((x) => x.status === 'completed')) {
      const v = at.get(t.id);
      (typeof v === 'number' && now - v < RECENT_MS ? recent : old).push(t);
    }
    const blocked = (t: TaskItem) => (t.blockedBy ?? []).some((b) => open.has(b));
    const prog = tasks.filter((t) => t.status === 'in_progress').sort(byId);
    const pend = tasks.filter((t) => t.status === 'pending').sort((a, b) => (blocked(a) !== blocked(b) ? (blocked(a) ? 1 : -1) : byId(a, b)));
    const all = [...recent.sort(byId), ...prog, ...pend, ...old.sort(byId)];
    shown = all.slice(0, TASK_ROWS);
    rest = all.slice(TASK_ROWS);
  } else shown = [...tasks].sort(byId);
  let more = '';
  if (rest.length) {
    const parts: string[] = [];
    const c = (st: TaskItem['status']) => rest.filter((t) => t.status === st).length;
    if (c('in_progress')) parts.push(`${c('in_progress')} in progress`);
    if (c('pending')) parts.push(`${c('pending')} pending`);
    if (c('completed')) parts.push(`${c('completed')} completed`);
    more = ` … +${parts.join(', ')}`;
  }
  const rows = (
    <>
      {shown.map((t) => {
        const blockers = (t.blockedBy ?? []).filter((b) => open.has(b)).sort((a, b) => parseInt(a, 10) - parseInt(b, 10));
        const dim = t.status === 'completed' || blockers.length > 0;
        return (
          <div key={t.id} className={`tl-row tl-${t.status}`}>
            <span className="tl-icon" aria-hidden="true">{TASK_ICON[t.status]} </span>
            <span className={`tl-subject${dim ? ' tl-dim' : ''}`}>{t.subject}</span>
            {blockers.length > 0 && <span className="tl-dim"> {'›'} blocked by {blockers.map((b) => `#${b}`).join(', ')}</span>}
          </div>
        );
      })}
      {more && <div className="tl-dim">{more}</div>}
    </>
  );
  if (!standalone) return <div className="tl-list">{rows}</div>;
  return (
    <div className="tl-list tl-standalone" aria-label="Tasks">
      <div className="tl-dim">
        <b>{tasks.length}</b> tasks (<b>{nDone}</b> done, {nProg > 0 && <><b>{nProg}</b> in progress, </>}<b>{nOpen}</b> open)
      </div>
      {rows}
    </div>
  );
}

const TIP_BTW = "Use /btw to ask a quick side question without interrupting Claude's current work";
const TIP_CLEAR = 'Use /clear to start fresh when switching topics and free up context';
const BTW_KEY = 'quill.btwUsed';
/** /btw was used on this machine (the CLI's btwUseCount): its tip stops showing. */
export function markBtwUsed() {
  try {
    localStorage.setItem(BTW_KEY, '1');
  } catch {
    /* per-machine convenience only */
  }
}
const btwUsed = () => {
  try {
    return localStorage.getItem(BTW_KEY) === '1';
  } catch {
    return false;
  }
};

/**
 * The '⎿' line under the spinner, in the CLI's order: the task list (Ctrl+T), the overload hint during an API
 * retry, else 'Next: <task>', else a tip ('Use /btw …' after 30 s, 'Use /clear …' after 30 min).
 */
export function SpinnerSub({ tasks, showTasks, retry, elapsed }: { tasks: TaskItem[]; showTasks: boolean; retry?: RetryState; elapsed: number }) {
  let body: React.ReactNode = null;
  if (showTasks && tasks.length) body = <TaskList tasks={tasks} />;
  else if (retry) {
    const overload = retry.status === 529 || /overload/i.test(retry.error ?? '');
    if (overload && retry.attempt >= Math.min(3, retry.maxAttempts ?? 10)) body = <span className="tl-dim">If it persists, check https://status.claude.com.</span>;
  } else {
    const next = nextTask(tasks);
    const tip = next ? undefined : elapsed > 1_800_000 ? TIP_CLEAR : elapsed > 30_000 && !btwUsed() ? TIP_BTW : undefined;
    // 'Tip' is a silkscreen label (HiFi Round 5); the tip's words are the CLI's.
    if (next) body = <span className="tl-dim ellipsis">Next: {next.subject.replace(/\s+/g, ' ').trim()}</span>;
    else if (tip) body = <span className="tl-dim spin-tip"><span className="hf-label">Tip</span> {tip}</span>;
  }
  if (!body) return null;
  return (
    <div className="spin-sub">
      <span className="elbow" aria-hidden="true">{'⎿'}</span>
      <div className="spin-sub-body">{body}</div>
    </div>
  );
}

/** Details: the same task list (TaskCreate / TaskUpdate, else TodoWrite) with the CLI's glyphs. */
export function TodoSection({ tasks }: { tasks: TaskItem[] }) {
  if (!tasks.length) return null;
  const done = tasks.filter((t) => t.status === 'completed').length;
  return (
    <section>
      <div className="insp-head">
        <span className="lbl">Tasks</span>
        <span className="meta mono faint">{done}/{tasks.length}</span>
      </div>
      <div className="todo-list">
        {tasks.map((t) => (
          <div key={t.id} className={`todo-row todo-${t.status}`}>
            <span aria-hidden="true">{TASK_ICON[t.status]}</span> <span>{t.subject}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

const MCP_WORD: Record<string, string> = { connected: 'connected', failed: 'failed', 'needs-auth': 'needs authentication', pending: 'connecting…', disabled: 'disabled' };
const mcpSt = (s: string) => (s === 'connected' ? 'done' : s === 'failed' ? 'error' : s === 'needs-auth' ? 'needs' : s === 'pending' ? 'running' : 'idle');

/** /mcp as command output: each server and its status. */
export function mcpText(servers: McpServer[]): string {
  if (!servers.length) return 'No MCP servers configured';
  const rows = servers.map((m) => `- **${m.name}** · ${MCP_WORD[m.status] ?? m.status}${m.scope ? ` · ${m.scope}` : ''}${m.error ? ` · ${m.error}` : ''}`);
  return `**MCP servers**\n\n${rows.join('\n')}\n\nReconnect or sign in from Connectors in Details (Ctrl I), or \`/mcp reconnect <name>\`, \`/mcp enable|disable <name>\`.`;
}

/**
 * Details: the session's MCP servers with their status. Reconnect a failed one; a claude.ai connector that
 * needs sign-in opens its claude.ai settings (where the CLI sends you too).
 */
export function ConnectorsSection({ laneId, servers }: { laneId: string; servers: McpServer[] }) {
  const [busy, setBusy] = useState<string>();
  const [err, setErr] = useState<{ name: string; text: string }>();
  // Fresh status when Details opens on a session whose Claude process is already running.
  useEffect(() => {
    void window.quill.mcpRefresh(laneId, false);
  }, [laneId]);
  const act = (name: string, action: 'reconnect' | 'enable' | 'disable') => {
    setBusy(name);
    setErr(undefined);
    window.quill.mcpAction(laneId, name, action).then(
      (e) => e && setErr({ name, text: e }),
      () => {},
    ).finally(() => setBusy(undefined));
  };
  return (
    <section>
      <div className="insp-head">
        <span className="lbl">Connectors</span>
        <button className="link" title="Ask Claude Code for each server's status (starts Claude here if needed)" onClick={() => void window.quill.mcpRefresh(laneId, true)}>
          Refresh
        </button>
      </div>
      <div className="mini-list">
        {!servers.length && <div className="faint" style={{ fontSize: 12.5, padding: '4px 8px' }}>None yet. They show once Claude starts here.</div>}
        {servers.map((m) => (
          <div key={m.name} className="mcp-row" title={`${m.name}${m.scope ? ` (${m.scope})` : ''}: ${MCP_WORD[m.status] ?? m.status}${m.error ? `\n${m.error}` : ''}${m.tools ? `\n${m.tools} tools` : ''}`}>
            <span className={`mcp-lamp mcp-${mcpSt(m.status)}`} aria-hidden="true" />
            <span className="ellipsis mcp-name">{m.name.replace(/^claude\.ai /, '')}</span>
            <span className={`mcp-word mcp-${mcpSt(m.status)}`}>{busy === m.name ? '…' : MCP_WORD[m.status] ?? m.status}</span>
            {m.status === 'needs-auth' && m.scope === 'claudeai' ? (
              <button className="link" onClick={() => window.quill.openConnectorSettings()}>Sign in</button>
            ) : m.status === 'failed' || m.status === 'needs-auth' ? (
              <button className="link" disabled={!!busy} onClick={() => act(m.name, 'reconnect')}>Reconnect</button>
            ) : m.status === 'disabled' ? (
              <button className="link" disabled={!!busy} onClick={() => act(m.name, 'enable')}>Enable</button>
            ) : null}
          </div>
        ))}
        {err && <div className="mcp-err">{err.name}: {err.text}</div>}
      </div>
    </section>
  );
}
