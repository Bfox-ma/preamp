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
type FileInput = { path: string; added?: number; removed?: number };

export type NowInput = {
  taskList?: readonly Pick<TaskItem, 'id' | 'subject' | 'activeForm' | 'status'>[];
  todos?: readonly Todo[];
  agents?: readonly AgentInput[] | number;
  servers?: readonly ServerInput[];
  ports?: readonly { port: number; name?: string; server?: string }[];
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
type Agent = { id: string; name: string; doing: string; ms: number };
type Server = { id: string; name: string; port: number; url?: string; state: 'starting' | 'running' | 'crashed' };
type Changes = { files: number; added: number; removed: number; rows: Required<FileInput>[] };

export type Now = {
  plan: Plan | null;
  agents: Agent[];
  agentCount: number;
  servers: Server[];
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

function serversOf({ servers = [], ports = [], crashed = [] }: NowInput): Server[] {
  const active: Server[] = [];
  const exited: Server[] = [];
  for (const { id, name, port, url, status, code } of servers) {
    const row = { id, name, port, ...(url === undefined ? {} : { url }) };
    if (status !== 'exited') active.push({ ...row, state: status });
    else if (code != null && code !== 0) exited.push({ ...row, state: 'crashed' });
  }
  // Full server records, then app-owned ports, then discovered listeners.
  const listeners = [...ports].sort((a, b) => Number(!!b.server) - Number(!!a.server) || Number(!!b.name) - Number(!!a.name));
  for (const { server, name, port } of listeners) {
    active.push({ id: server ?? `port:${port}`, name: name || 'dev server', port, url: `http://localhost:${port}`, state: 'running' });
  }
  for (const { server, name, port, code } of crashed) {
    if (code != null && code !== 0) exited.push({ id: server, name, port, state: 'crashed' });
  }
  const seen = new Set<number>();
  return [...active, ...exited].filter(({ port }) => {
    if (seen.has(port)) return false;
    seen.add(port);
    return true;
  });
}

function changesOf({ files, touched, peek }: NowInput): Changes | null {
  const source = files ?? (touched ?? peek?.edited ?? []).map((path): FileInput => ({ path }));
  const count = files || touched ? source.length : peek?.editedN ?? source.length;
  if (!count) return null;
  const rows = source.map(({ path, added = 0, removed = 0 }) => ({ path, added, removed }));
  rows.sort((a, b) => b.added + b.removed - a.added - a.removed || a.path.localeCompare(b.path));
  return {
    files: count,
    added: rows.reduce((sum, row) => sum + row.added, 0),
    removed: rows.reduce((sum, row) => sum + row.removed, 0),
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
      doing: a.summary || a.lastTool || a.description,
      ms: (a.priorMs ?? 0) + Math.max(0, now - (a.runFrom ?? a.startedAt)),
    }));
  const agentCount = typeof input.agents === 'number' ? input.agents : agents.length;
  const servers = serversOf(input);
  const changes = changesOf(input);
  return {
    plan,
    agents,
    agentCount,
    servers,
    changes,
    needsYou: !!input.pending || input.status === 'waiting',
    quiet: !plan && !agentCount && !servers.length && !changes,
  };
}

export const planLine = (plan: Now['plan']): string =>
  !plan ? '' : plan.step === null ? `${plan.done} of ${plan.total} complete` : `Step ${plan.step} of ${plan.total}`;

export const diffLine = (changes: Now['changes']): string =>
  changes ? `+${changes.added} \u2212${changes.removed}` : '';
