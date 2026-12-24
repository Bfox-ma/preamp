// Workflow runs (Claude Code's Workflow tool): the run model and how it is read from Claude Code's own files.
// A run writes, under the conversation's folder <project>/<session>/:
//   workflows/scripts/<name>-<runId>.js        the script, at launch (its `meta` names the run and its phases)
//   subagents/workflows/<runId>/journal.jsonl  launched / started / result lines while it runs
//   subagents/workflows/<runId>/agent-<id>.jsonl (+ .meta.json)  each agent's transcript, as it runs
//   workflows/<runId>.json                     the whole run with every agent's totals, only once it ends
// The app's own sessions also get Claude Code's live list (task_progress workflow_progress); see Session.
import { existsSync } from 'node:fs';
import { open, readdir, readFile, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import type { AgentItem, SubAgent, ToolCall } from './session.js';
import { cliTool, describeTool, toolResult } from './tools.js';

/** One agent's place in its run: queued (not started yet), running, done, failed, stopped (cancelled / never finished). */
export type WorkflowAgentState = 'queued' | 'running' | 'done' | 'failed' | 'stopped';

/**
 * An agent of a workflow run. It is a SubAgent (so the agent view opens it as one: name is its phase,
 * description its label, id Claude Code's agent id) with its run's extras. log stays empty here: the agent
 * view reads the full log on demand (Session.workflowAgentLog).
 */
export type WorkflowAgent = SubAgent & {
  /** The run this agent belongs to (WorkflowRun.id). */
  run: string;
  /** Claude Code's 1-based index of the agent in its run, when known (queued agents have no agent id yet). */
  index?: number;
  label: string;
  phase: string;
  phaseIndex?: number;
  state: WorkflowAgentState;
  model?: string;
  queuedAt?: number;
  /** Its latest sign of life (a transcript line, a progress report), ms: the window says 'idle' after a quiet spell. */
  lastActivityAt?: number;
  attempt?: number;
  /** What it returned (capped), once done. */
  result?: string;
  /** Why it failed. */
  error?: string;
};

export type WorkflowRun = {
  /** runId ('wf_...') once known, else Claude Code's task id, else the Workflow call id. */
  id: string;
  runId?: string;
  /** Claude Code's task id (TaskStop / Session.stopTask take it). */
  taskId?: string;
  /** The Workflow tool call that launched it (its row in the transcript). */
  toolUseId?: string;
  /** meta.name of the script ('critique-layout'). */
  name: string;
  description: string;
  status: 'running' | 'done' | 'error' | 'stopped';
  startedAt: number;
  endedAt?: number;
  durationMs?: number;
  phases: { title: string }[];
  agents: WorkflowAgent[];
  totalTokens: number;
  toolUses: number;
  /** The script's return value (capped), once done. */
  result?: string;
  /** Why the run failed (the script's error), once it has. */
  error?: string;
  /** Bumped on every change. */
  rev: number;
};

const RESULT_CAP = 4000;
const cap = (t: string, n = RESULT_CAP) => (t.length > n ? `${t.slice(0, n)}...` : t);
const str = (v: unknown) => (typeof v === 'string' ? v : v === undefined || v === null ? '' : JSON.stringify(v));
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

export function agentStateOf(s: unknown): WorkflowAgentState {
  switch (s) {
    case 'queued':
    case 'pending':
    case 'waiting':
      return 'queued';
    case 'running':
    case 'start':
    case 'started':
    case 'retrying':
      return 'running';
    case 'done':
    case 'completed':
    case 'success':
    case 'cached':
      return 'done';
    case 'failed':
    case 'error':
      return 'failed';
    default:
      return 'stopped';
  }
}
const runStatusOf = (s: unknown): WorkflowRun['status'] =>
  s === 'completed' || s === 'done' ? 'done' : s === 'failed' || s === 'error' ? 'error' : s === 'running' || s === 'pending' ? 'running' : 'stopped';
const subStatus = (st: WorkflowAgentState): SubAgent['status'] => (st === 'done' ? 'done' : st === 'failed' ? 'error' : st === 'stopped' ? 'interrupted' : 'running');

/** The script's `meta = { name, description, phases: [{ title }] }` (a pure literal, as the Workflow tool requires). */
export function scriptMeta(text: string): { name?: string; description?: string; phases: { title: string }[] } {
  const m = text.match(/export\s+const\s+meta\s*=\s*\{([\s\S]*?)\n\}/);
  const body = m?.[1] ?? text.slice(0, 4000);
  const field = (k: string) => {
    const r = body.match(new RegExp(`\\b${k}\\s*:\\s*(['"\`])((?:\\\\.|(?!\\1)[\\s\\S])*)\\1`));
    return r ? r[2].replace(/\\(.)/g, '$1') : undefined;
  };
  const ph = body.match(/\bphases\s*:\s*\[([\s\S]*?)\]/)?.[1] ?? '';
  const phases = [...ph.matchAll(/\btitle\s*:\s*(['"`])((?:\\.|(?!\1)[\s\S])*)\1/g)].map((x) => ({ title: x[2].replace(/\\(.)/g, '$1') }));
  return { name: field('name'), description: field('description'), phases };
}

/** What the Workflow tool's result says about the run (structured, else parsed from its text). */
export function launchOf(out: unknown, text: string): { runId?: string; taskId?: string; dir?: string; scriptPath?: string; name?: string; summary?: string } {
  const o = (out && typeof out === 'object' ? out : {}) as Record<string, unknown>;
  const line = (k: string) => text.match(new RegExp(`^${k}:\\s*(.+)$`, 'm'))?.[1]?.trim();
  return {
    runId: (typeof o.runId === 'string' && o.runId) || line('Run ID'),
    taskId: (typeof o.taskId === 'string' && o.taskId) || line('Task ID'),
    dir: (typeof o.transcriptDir === 'string' && o.transcriptDir) || line('Transcript dir'),
    scriptPath: (typeof o.scriptPath === 'string' && o.scriptPath) || line('Script file'),
    name: typeof o.workflowName === 'string' ? o.workflowName : undefined,
    summary: (typeof o.summary === 'string' && o.summary) || line('Summary'),
  };
}

/** The harness line that carries a workflow agent's task. */
const COMPUTED = /^\[Workflow harness[^\]\n]*computed task\]/;

/** A workflow agent's prompt without the harness's frame (its first line and the two-space indent). */
export function cleanAgentPrompt(t: string): string {
  const m = t.match(/^\[Workflow harness[^\n]*\n/);
  if (!m) return t;
  return t
    .slice(m[0].length)
    .split('\n')
    .map((l) => (l.startsWith('  ') ? l.slice(2) : l))
    .join('\n')
    .trim();
}

export function newRun(id: string, init: Partial<WorkflowRun> = {}): WorkflowRun {
  return { id, name: 'workflow', description: '', status: 'running', startedAt: Date.now(), phases: [], agents: [], totalTokens: 0, toolUses: 0, rev: 1, ...init };
}

function newAgent(run: WorkflowRun, id: string, label: string, phase: string): WorkflowAgent {
  return {
    run: run.id,
    id,
    name: phase || 'Workflow',
    description: label,
    prompt: '',
    label,
    phase,
    state: 'queued',
    startedAt: Date.now(),
    status: 'running',
    tokens: 0,
    toolUses: 0,
    log: [],
    dropped: 0,
    rev: 1,
  };
}

const OVER = new Set<WorkflowAgentState>(['done', 'failed', 'stopped']);
function setState(a: WorkflowAgent, st: WorkflowAgentState, endedAt?: number) {
  if (a.state === st) return;
  // A list written earlier (the run's json can lag the live list) never brings a finished agent back.
  if (OVER.has(a.state) && !OVER.has(st)) return;
  a.state = st;
  a.status = subStatus(st);
  if (st === 'done' || st === 'failed' || st === 'stopped') a.endedAt ??= endedAt ?? Date.now();
}

/** Find an agent by Claude Code's agent id, else by its index (a queued one gets its id when it starts). */
function agentFor(run: WorkflowRun, agentId: string | undefined, index: number | undefined, label: string, phase: string): WorkflowAgent {
  let a = (agentId ? run.agents.find((x) => x.id === agentId) : undefined) ?? (index !== undefined ? run.agents.find((x) => x.index === index) : undefined);
  // A journal line names only id and label: an agent known by index alone (from a progress list) with that label is it.
  a ??= agentId ? run.agents.find((x) => x.label === label && x.id.startsWith('#')) : undefined;
  if (!a) {
    a = newAgent(run, agentId ?? `#${index ?? run.agents.length + 1}`, label, phase);
    run.agents.push(a);
  }
  if (agentId && a.id !== agentId) a.id = agentId;
  if (index !== undefined) a.index = index;
  return a;
}

/** Agents whose lastTool came from their transcript (Tool(arg), as the transcript's rows read). */
const fileTool = new WeakSet<WorkflowAgent>();

/** The fields a progress list can change, to tell a real change from a repeat. */
const agentSig = (a: WorkflowAgent) =>
  JSON.stringify([a.id, a.index, a.label, a.phase, a.phaseIndex, a.model, a.queuedAt, a.attempt, a.startedAt, a.endedAt, a.tokens, a.toolUses, a.lastTool, a.lastActivityAt, a.prompt.length, a.result?.length, a.error, a.state]);

/**
 * Merge Claude Code's workflow progress list (workflowProgress in the run's json, workflow_progress on a live
 * task_progress): phase rows and agent rows, matched by index (a list may be whole or only what changed).
 */
export function mergeProgress(run: WorkflowRun, items: unknown): boolean {
  if (!Array.isArray(items)) return false;
  let changed = false;
  for (const raw of items) {
    const p = raw as Record<string, unknown>;
    if (p?.type === 'workflow_phase') {
      const i = num(p.index);
      const title = str(p.title);
      if (i === undefined || !title) continue;
      if (run.phases[i - 1]?.title !== title) {
        while (run.phases.length < i - 1) run.phases.push({ title: '' });
        run.phases[i - 1] = { title };
        changed = true;
      }
    } else if (p?.type === 'workflow_agent') {
      const phase = str(p.phaseTitle) || (num(p.phaseIndex) ? (run.phases[num(p.phaseIndex)! - 1]?.title ?? '') : '');
      const label = str(p.label) || 'agent';
      const n = run.agents.length;
      const a = agentFor(run, typeof p.agentId === 'string' && p.agentId ? p.agentId : undefined, num(p.index), label, phase);
      const was = n !== run.agents.length ? '' : agentSig(a);
      a.label = label;
      a.description = label;
      if (phase) a.phase = a.name = phase;
      a.phaseIndex = num(p.phaseIndex) ?? a.phaseIndex;
      if (typeof p.model === 'string') a.model = p.model;
      a.queuedAt = num(p.queuedAt) ?? a.queuedAt;
      a.attempt = num(p.attempt) ?? a.attempt;
      const started = num(p.startedAt);
      if (started) a.startedAt = started;
      else if (a.state === 'queued' && a.queuedAt) a.startedAt = a.queuedAt;
      const tokens = num(p.tokens);
      if (tokens !== undefined) a.tokens = tokens;
      const tools = num(p.toolCalls);
      if (tools !== undefined) a.toolUses = Math.max(a.toolUses, tools);
      // The transcript's Tool(arg) form (RunFiles) wins over the live list's own wording.
      const tool = str(p.lastToolSummary) || str(p.lastToolName);
      if (tool && !fileTool.has(a)) a.lastTool = tool;
      const at = num(p.lastProgressAt);
      if (at) a.lastActivityAt = Math.max(a.lastActivityAt ?? 0, at);
      if (!a.prompt && typeof p.promptPreview === 'string') a.prompt = p.promptPreview;
      const res = p.resultPreview ?? p.result;
      if (res !== undefined && res !== null && !a.result) a.result = cap(str(res));
      const err = p.error ?? p.errorMessage ?? p.failureReason;
      if (err) a.error = a.note = cap(str(err), 400);
      const st = agentStateOf(p.state);
      const dur = num(p.durationMs);
      setState(a, st, started && dur !== undefined ? started + dur : undefined);
      // A list repeats every agent on each report: only a real change bumps rev (an open agent re-reads its log on it).
      if (agentSig(a) !== was) {
        a.rev++;
        changed = true;
      }
    }
  }
  if (changed) run.rev++;
  return changed;
}

/** A finished run's json (workflows/<runId>.json): everything, final. */
export function applyRunJson(run: WorkflowRun, j: Record<string, unknown>): void {
  if (typeof j.runId === 'string') run.runId = j.runId;
  if (typeof j.taskId === 'string') run.taskId ??= j.taskId;
  if (typeof j.workflowName === 'string') run.name = j.workflowName;
  if (typeof j.summary === 'string') run.description = j.summary;
  if (Array.isArray(j.phases)) run.phases = (j.phases as { title?: unknown }[]).map((p) => ({ title: str(p?.title) }));
  mergeProgress(run, j.workflowProgress);
  const start = num(j.startTime);
  if (start) run.startedAt = start;
  run.durationMs = num(j.durationMs) ?? run.durationMs;
  const end = typeof j.timestamp === 'string' ? Date.parse(j.timestamp) : NaN;
  run.endedAt = !Number.isNaN(end) ? end : run.durationMs !== undefined ? run.startedAt + run.durationMs : Date.now();
  run.status = runStatusOf(j.status);
  run.totalTokens = num(j.totalTokens) ?? run.totalTokens;
  run.toolUses = num(j.totalToolCalls) ?? run.toolUses;
  if (j.result !== undefined && j.result !== null) run.result = cap(str(j.result));
  if (j.error) run.error = cap(str(j.error), 1000);
  // Anything the list left running ended with the run.
  for (const a of run.agents) if (a.state === 'running' || a.state === 'queued') setState(a, run.status === 'done' ? 'done' : 'stopped', run.endedAt);
  if (!num(j.totalTokens)) sumTotals(run);
  run.rev++;
}

/** The run ended (a task notification, or the Claude process went away): its unfinished agents with it. */
export function endRun(run: WorkflowRun, status: WorkflowRun['status'], at = Date.now()): boolean {
  if (run.status !== 'running') return false;
  run.status = status;
  run.endedAt = at;
  run.durationMs ??= at - run.startedAt;
  for (const a of run.agents) if (a.state === 'running' || a.state === 'queued') setState(a, status === 'done' ? 'done' : 'stopped', at);
  run.rev++;
  return true;
}

/**
 * A run stopped for going quiet wrote again (a long tool call came back): it is running again, and so are
 * the agents that stop ended. endRun and setState never bring a finished agent back; this is the one way.
 */
export function reviveRun(run: WorkflowRun): boolean {
  if (run.status !== 'stopped' || run.endedAt === undefined) return false;
  const at = run.endedAt;
  for (const a of run.agents)
    if (a.state === 'stopped' && a.endedAt === at) {
      a.state = 'running';
      a.status = 'running';
      a.endedAt = undefined;
      a.rev++;
    }
  run.status = 'running';
  run.endedAt = undefined;
  run.durationMs = undefined;
  run.rev++;
  return true;
}

/** Totals from the agents when Claude Code has not given its own. */
function sumTotals(run: WorkflowRun) {
  const t = run.agents.reduce((s, a) => s + a.tokens, 0);
  const u = run.agents.reduce((s, a) => s + a.toolUses, 0);
  if (t > run.totalTokens) run.totalTokens = t;
  if (u > run.toolUses) run.toolUses = u;
}

async function tail(file: string, from: number): Promise<{ lines: string[]; next: number; mtime: number }> {
  const st = await stat(file);
  if (st.size < from) from = 0;
  if (st.size === from) return { lines: [], next: from, mtime: st.mtimeMs };
  const len = Math.min(st.size - from, 32 * 1024 * 1024);
  const fh = await open(file, 'r');
  try {
    const buf = Buffer.alloc(len);
    const { bytesRead } = await fh.read(buf, 0, len, from);
    const nl = bytesRead ? buf.lastIndexOf(10, bytesRead - 1) : -1;
    if (nl < 0) return { lines: [], next: from, mtime: st.mtimeMs };
    return { lines: buf.subarray(0, nl).toString('utf8').split('\n'), next: from + nl + 1, mtime: st.mtimeMs };
  } finally {
    await fh.close();
  }
}

type Line = {
  type?: string;
  isMeta?: boolean;
  parentUuid?: string | null;
  timestamp?: string;
  toolUseResult?: unknown;
  message?: { content?: unknown; usage?: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null } };
};
const usageSum = (u: NonNullable<Line['message']>['usage']) =>
  u ? (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.output_tokens ?? 0) : 0;

/**
 * Follows one run on disk. refresh() reads what is new: the json when the run has ended (then it is final),
 * else the script's meta, the journal, and the new lines of each agent's transcript (prompt, latest tool,
 * tokens, tool uses, last activity). Cheap to call every couple of seconds.
 */
export class RunFiles {
  /** Each agent's transcript and how far it was read. */
  readonly files = new Map<string, { file: string; offset: number }>();
  final = false;
  /**
   * Not run by this process and stopped for going quiet (one agent in a long tool call writes nothing): the
   * session still looks now and then for its json or new writes (Session.readRuns).
   */
  stalled = false;
  stalledCheck = 0;
  private metaRead = false;
  private journalOffset = 0;
  /** Tool uses counted from each agent's transcript, kept apart: the live list counts the same ones. */
  private fileTools = new Map<string, number>();
  /** Agents whose prompt came from their transcript (any line / the computed-task line). */
  private prompted = new Set<string>();
  private tasked = new Set<string>();
  constructor(
    readonly run: WorkflowRun,
    /** subagents/workflows/<runId> */
    readonly dir: string,
    private scriptPath?: string,
    /** The session's folder: tool args read relative to it, as in the transcript. */
    private cwd?: string,
  ) {}

  /** workflows/<runId>.json, next to workflows/scripts/. */
  get jsonFile(): string | undefined {
    const id = this.run.runId ?? basename(this.dir);
    if (!/^wf_[\w-]+$/.test(id)) return undefined;
    return join(dirname(dirname(dirname(this.dir))), 'workflows', `${id}.json`);
  }

  /** The newest write to the run's folder (ms), 0 when there is none. */
  async lastWrite(): Promise<number> {
    let m = 0;
    try {
      for (const n of await readdir(this.dir)) {
        try {
          m = Math.max(m, (await stat(join(this.dir, n))).mtimeMs);
        } catch {
          /* gone */
        }
      }
    } catch {
      /* no folder */
    }
    return m;
  }

  /** True when something changed. agents false reads only the json, the meta and the journal (a run gone quiet). */
  async refresh(agents = true): Promise<boolean> {
    if (this.final) return false;
    const run = this.run;
    const before = run.rev;
    const jf = this.jsonFile;
    if (jf && existsSync(jf)) {
      try {
        applyRunJson(run, JSON.parse(await readFile(jf, 'utf8')) as Record<string, unknown>);
        this.final = true;
        return true;
      } catch {
        /* half written: next time */
      }
    }
    if (!this.metaRead) {
      this.metaRead = true;
      const sp = this.scriptPath ?? (await this.findScript());
      if (sp) {
        try {
          const m = scriptMeta(await readFile(sp, 'utf8'));
          if (m.name && (run.name === 'workflow' || !run.name)) run.name = m.name;
          if (m.description && !run.description) run.description = m.description;
          if (m.phases.length && !run.phases.length) run.phases = m.phases;
          run.rev++;
        } catch {
          /* no script */
        }
      }
    }
    await this.readJournal();
    if (agents) await this.readAgents();
    sumTotals(run);
    return run.rev !== before;
  }

  private async findScript(): Promise<string | undefined> {
    const id = this.run.runId ?? basename(this.dir);
    const sd = join(dirname(dirname(dirname(this.dir))), 'workflows', 'scripts');
    try {
      const n = (await readdir(sd)).find((x) => x.endsWith(`-${id}.js`));
      return n ? join(sd, n) : undefined;
    } catch {
      return undefined;
    }
  }

  private async readJournal() {
    let r: Awaited<ReturnType<typeof tail>>;
    try {
      r = await tail(join(this.dir, 'journal.jsonl'), this.journalOffset);
    } catch {
      return;
    }
    this.journalOffset = r.next;
    const run = this.run;
    for (const line of r.lines) {
      if (!line.trim()) continue;
      let j: { type?: string; agentId?: string; label?: string; phase?: string; result?: unknown; error?: unknown };
      try {
        j = JSON.parse(line);
      } catch {
        continue;
      }
      if (!j.agentId) continue;
      const a = agentFor(run, j.agentId, undefined, j.label ?? 'agent', j.phase ?? '');
      if (j.label && a.label !== j.label) a.label = a.description = j.label;
      if (j.phase && !a.phase) a.phase = a.name = j.phase;
      const was = `${a.state}|${a.result?.length ?? 0}|${a.error ?? ''}`;
      if (j.type === 'started' && a.state === 'queued') setState(a, 'running');
      else if (j.type === 'result') {
        const err = (j.result as { error?: unknown } | null)?.error ?? j.error;
        if (err) {
          a.error = a.note = cap(str(err), 400);
          setState(a, 'failed');
        } else {
          if (j.result !== undefined && j.result !== null) a.result = cap(str(j.result));
          setState(a, 'done');
        }
      } else if (j.type === 'failed' || j.type === 'error') {
        a.error = a.note = cap(str(j.error ?? j.result ?? 'failed'), 400);
        setState(a, 'failed');
      }
      if (`${a.state}|${a.result?.length ?? 0}|${a.error ?? ''}` !== was) {
        a.rev++;
        run.rev++;
      }
    }
  }

  private async readAgents() {
    const run = this.run;
    let names: string[];
    try {
      names = await readdir(this.dir);
    } catch {
      return;
    }
    for (const n of names) {
      const m = n.match(/^agent-([\w-]+)\.jsonl$/);
      if (!m) continue;
      const id = m[1];
      let a = run.agents.find((x) => x.id === id);
      if (!a) {
        // Not in the journal yet: its meta names its label and phase.
        try {
          const meta = JSON.parse(await readFile(join(this.dir, `agent-${id}.meta.json`), 'utf8')) as { description?: string; workflowPhase?: string };
          a = agentFor(run, id, undefined, meta.description ?? 'agent', meta.workflowPhase ?? '');
          setState(a, 'running');
        } catch {
          continue;
        }
      }
      let f = this.files.get(id);
      if (!f) this.files.set(id, (f = { file: join(this.dir, n), offset: 0 }));
      let r: Awaited<ReturnType<typeof tail>>;
      try {
        r = await tail(f.file, f.offset);
      } catch {
        continue;
      }
      if (!r.lines.length) continue;
      f.offset = r.next;
      for (const line of r.lines) {
        if (!line.includes('"message"')) continue;
        let j: Line;
        try {
          j = JSON.parse(line);
        } catch {
          continue;
        }
        const t = j.timestamp ? Date.parse(j.timestamp) : NaN;
        if (!Number.isNaN(t)) {
          a.lastActivityAt = Math.max(a.lastActivityAt ?? 0, t);
          if (j.parentUuid === null && (!a.startedAt || a.state === 'queued' || t < a.startedAt)) a.startedAt = t;
        }
        const c = j.message?.content;
        // Its task is the harness's 'computed task' line (a 'user request' line can come first); else its first prompt.
        if (j.type === 'user' && typeof c === 'string' && !j.isMeta && !this.tasked.has(id)) {
          if (COMPUTED.test(c)) {
            this.tasked.add(id);
            a.prompt = cleanAgentPrompt(c);
          } else if (!this.prompted.has(id)) a.prompt = cleanAgentPrompt(c);
          this.prompted.add(id);
        }
        if (j.type === 'assistant' && Array.isArray(c)) {
          const u = usageSum(j.message?.usage);
          if (u > a.tokens) a.tokens = u;
          for (const b of c as { type?: string; name?: string; input?: Record<string, unknown> }[]) {
            if (b?.type !== 'tool_use' || !b.name) continue;
            const n = (this.fileTools.get(id) ?? 0) + 1;
            this.fileTools.set(id, n);
            a.toolUses = Math.max(a.toolUses, n);
            const t = cliTool(b.name, b.input ?? {}, this.cwd);
            a.lastTool = t.arg ? `${t.label}(${t.arg})` : t.label;
            fileTool.add(a);
          }
        }
      }
      a.rev++;
      run.rev++;
    }
  }
}

/**
 * One workflow agent's whole transcript as an agent log (text and tool calls with results), for the agent
 * view, plus its full prompt. Read on demand: these files run to megabytes.
 */
export async function readAgentLog(file: string, cwd?: string): Promise<{ log: AgentItem[]; dropped: number; prompt?: string }> {
  const text = await readFile(file, 'utf8');
  const log: AgentItem[] = [];
  const calls = new Map<string, { call: ToolCall; input: Record<string, unknown> }>();
  let prompt: string | undefined;
  let tasked = false;
  for (const line of text.split('\n')) {
    if (!line.includes('"message"')) continue;
    let j: Line;
    try {
      j = JSON.parse(line);
    } catch {
      continue;
    }
    const t = j.timestamp ? Date.parse(j.timestamp) : NaN;
    const at = new Date(Number.isNaN(t) ? Date.now() : t);
    const c = j.message?.content;
    if (j.type === 'user' && typeof c === 'string') {
      if (!j.isMeta && !tasked && (prompt === undefined || COMPUTED.test(c))) {
        tasked = COMPUTED.test(c);
        prompt = cleanAgentPrompt(c);
      }
      continue;
    }
    if (!Array.isArray(c)) continue;
    if (j.type === 'assistant') {
      for (const b of c as { type?: string; text?: string; id?: string; name?: string; input?: Record<string, unknown> }[]) {
        if (b?.type === 'text' && b.text?.trim()) log.push({ kind: 'text', at, text: b.text.trim() });
        else if (b?.type === 'tool_use' && b.id && b.name) {
          const input = b.input ?? {};
          const call: ToolCall = { id: b.id, name: b.name, summary: describeTool(b.name, input), at, status: 'running', ...cliTool(b.name, input, cwd) };
          calls.set(b.id, { call, input });
          log.push({ kind: 'call', call });
        }
      }
    } else if (j.type === 'user') {
      for (const b of c as { type?: string; tool_use_id?: string; is_error?: boolean; content?: unknown }[]) {
        const k = b?.type === 'tool_result' && b.tool_use_id ? calls.get(b.tool_use_id) : undefined;
        if (!k) continue;
        k.call.status = b.is_error ? 'error' : 'ok';
        k.call.result = toolResult(k.call.name, k.input, j.toolUseResult, b.content, !!b.is_error, cwd);
      }
    }
  }
  const CAP = 500;
  const dropped = Math.max(0, log.length - CAP);
  return { log: dropped ? log.slice(dropped) : log, dropped, prompt };
}
