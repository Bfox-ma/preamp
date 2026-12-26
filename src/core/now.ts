import type { SubAgent, TaskItem, Todo } from './state';

type AgentInput = Pick<SubAgent, 'id' | 'name' | 'given' | 'description' | 'summary' | 'lastTool' | 'startedAt' | 'runFrom' | 'priorMs' | 'status'>;
type ServerInput = {
  id: string;
  name: string;
  port: number;
  url?: string;
  status: 'starting' | 'running' | 'exited';
  code?: number | null;
};
/** No counts: not measured (outside the project, binary, no git). Never read as zero. */
type FileInput = { path: string; added?: number; removed?: number };

export type NowInput = {
  taskList?: readonly Pick<TaskItem, 'id' | 'subject' | 'activeForm' | 'status'>[];
  todos?: readonly Todo[];
  agents?: readonly AgentInput[] | number;
  servers?: readonly ServerInput[];
  ports?: readonly { port: number; name?: string; server?: string; starting?: boolean }[];
  crashed?: readonly { server: string; name: string; port: number; code?: number | null }[];
  files?: readonly FileInput[];
  touched?: readonly string[];
  peek?: { edited: readonly string[]; editedN: number };
  pending?: object;
  status?: string;
};

type Plan = {
  done: number;
  total: number;
  step: number | null;
  current: string | null;
  items: { id: string; text: string; state: 'done' | 'current' | 'next' }[];
};
type Agent = { id: string; name: string; task: string; step?: string; ms: number };
type Server = { id: string; name: string; port: number; url?: string; state: 'starting' | 'running' | 'crashed' };
type Changes = { files: number; added: number; removed: number; unmeasured: number; rows: FileInput[] };

export type Now = {
  plan: Plan | null;
  agents: Agent[];
  agentCount: number;
  /** Starting and running only. */
  servers: Server[];
  /** Until restarted or dismissed, whatever listens on the port since. */
  crashed: Server[];
  changes: Changes | null;
  needsYou: boolean;
  quiet: boolean;
};

function planOf({ taskList, todos }: NowInput): Plan | null {
  const tasks = taskList?.length ? taskList : todos?.map((t, i) => ({ ...t, id: String(i + 1), subject: t.content }));
  if (!tasks?.length) return null;
  const index = tasks.findIndex((t) => t.status === 'in_progress');
  const items: Plan['items'] = tasks.map((t, i) => ({
    id: t.id,
    text: i === index ? t.activeForm ?? t.subject : t.subject,
    state: i === index ? 'current' : t.status === 'completed' ? 'done' : 'next',
  }));
  return {
    done: items.filter((t) => t.state === 'done').length,
    total: items.length,
    step: index < 0 ? null : index + 1,
    current: items[index]?.text ?? null,
    items,
  };
}

function serversOf({ servers = [], ports = [], crashed = [] }: NowInput): { live: Server[]; down: Server[] } {
  const active: Server[] = [];
  const down: Server[] = [];
  for (const { id, name, port, url, status, code } of servers) {
    const row = { id, name, port, ...(url === undefined ? {} : { url }) };
    if (status !== 'exited') active.push({ ...row, state: status });
    else if (code != null && code !== 0) down.push({ ...row, state: 'crashed' });
  }
  // Full server records, then app-owned ports, then discovered listeners.
  const listeners = [...ports].sort((a, b) => Number(!!b.server) - Number(!!a.server) || Number(!!b.name) - Number(!!a.name));
  for (const { server, name, port, starting } of listeners) {
    active.push({ id: server ?? `port:${port}`, name: name || 'dev server', port, url: `http://localhost:${port}`, state: starting ? 'starting' : 'running' });
  }
  for (const { server, name, port, code } of crashed) {
    if (code != null && code !== 0 && !down.some((x) => x.id === server)) down.push({ id: server, name, port, state: 'crashed' });
  }
  const seen = new Set<number>();
  const live = active.filter(({ port }) => {
    if (seen.has(port)) return false;
    seen.add(port);
    return true;
  });
  return { live, down };
}

function changesOf({ files, touched, peek }: NowInput): Changes | null {
  const source = files ?? (touched ?? peek?.edited ?? []).map((path): FileInput => ({ path }));
  const count = files || touched ? source.length : peek?.editedN ?? source.length;
  if (!count) return null;
  const measured = ({ added, removed }: FileInput) => added !== undefined && removed !== undefined;
  const churn = (f: FileInput) => (measured(f) ? f.added! + f.removed! : -1);
  const rows = source.map((f): FileInput => (measured(f) ? { path: f.path, added: f.added, removed: f.removed } : { path: f.path }));
  rows.sort((a, b) => churn(b) - churn(a) || a.path.localeCompare(b.path));
  return {
    files: count,
    added: rows.reduce((sum, row) => sum + (row.added ?? 0), 0),
    removed: rows.reduce((sum, row) => sum + (row.removed ?? 0), 0),
    unmeasured: count - rows.filter(measured).length,
    rows,
  };
}

export function nowSummary(input: NowInput, now: number): Now {
  const plan = planOf(input);
  const agents: Agent[] = typeof input.agents === 'number' ? [] : (input.agents ?? [])
    .filter((a) => a.status === 'running')
    .sort((a, b) => a.startedAt - b.startedAt)
    .map((a) => ({
      id: a.id,
      name: a.given || a.name,
      task: a.description,
      ...(a.summary || a.lastTool ? { step: a.summary || a.lastTool } : {}),
      ms: (a.priorMs ?? 0) + Math.max(0, now - (a.runFrom ?? a.startedAt)),
    }));
  const agentCount = typeof input.agents === 'number' ? input.agents : agents.length;
  const { live: servers, down: crashed } = serversOf(input);
  const changes = changesOf(input);
  return {
    plan,
    agents,
    agentCount,
    servers,
    crashed,
    changes,
    needsYou: !!input.pending || input.status === 'waiting',
    quiet: !plan && !agentCount && !servers.length && !crashed.length && !changes,
  };
}

export const planLine = (plan: Now['plan']): string =>
  !plan ? '' : plan.step === null ? `${plan.done} of ${plan.total} complete` : `Step ${plan.step} of ${plan.total}`;

export const diffLine = (changes: Now['changes']): string =>
  changes && changes.unmeasured < changes.files ? `+${changes.added} \u2212${changes.removed}` : '';

const RESULT_MAX = 200;
/** What a reply came to, for a summary card: its first two sentences as plain text, without code, tables or markdown. */
export function resultText(entries: readonly ({ kind: string; text?: string } | undefined)[]): string {
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e?.kind !== 'assistant' || !e.text) continue;
    const text = e.text
      .replace(/^[ \t]*(`{3,}|~{3,})[^\n]*(?:\n[\s\S]*?(?:^[ \t]*\1[ \t]*$|(?![\s\S]))|(?![\s\S]))/gm, '\n')
      .replace(/^[ \t]*\|.*$/gm, '')
      // A heading or list item ends its sentence, or the pieces run together.
      .replace(/^[ \t]*(?:#{1,6}|[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\] )?(.*?)[:;,]?[ \t]*$/gm, (_, x: string) => (/[.?!]$/.test(x) ? x : `${x}.`))
      .replace(/^[ \t]*>[ \t]?/gm, '')
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\*\*|__|`/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!text) continue;
    // Not at 'e.g. this' nor in 'v2.4 is': a sentence ends before a space and what is no small letter.
    const [one, two] = text.split(/(?<=[.!?]["')]?) (?![a-z])/);
    const both = two ? `${one} ${two}` : one;
    if (both.length <= RESULT_MAX) return both;
    return one.length <= RESULT_MAX ? one : `${one.slice(0, RESULT_MAX).replace(/\s+\S*$/, '')}\u2026`;
  }
  return '';
}

/** As main cuts LaneAsk.body (askOf). */
export const ASK_BODY_MAX = 600;
/**
 * Whether a card that draws `ask` shows all that a yes would allow; else it only leads to the full box. An MCP tool's
 * line has three of its arguments, a notebook edit none of its text.
 */
export function showsAll(tool: string, input: Record<string, unknown>, ask: { body?: string; hunks?: readonly unknown[]; cut: number }): boolean {
  switch (tool) {
    case 'Bash':
    case 'PowerShell':
      return !!ask.body && ask.body.length < ASK_BODY_MAX && ask.body === input.command;
    case 'WebFetch':
      return !!ask.body && ask.body.length < ASK_BODY_MAX && ask.body === input.url;
    case 'Write':
      return !!ask.body && ask.body.length < ASK_BODY_MAX && ask.body === input.content;
    case 'Edit':
    case 'MultiEdit':
      return !!ask.hunks?.length && ask.cut === 0;
    case 'Read':
    case 'NotebookRead':
    case 'Glob':
    case 'Grep':
    case 'WebSearch':
      return true;
    default:
      return false;
  }
}
