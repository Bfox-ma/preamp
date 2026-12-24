// Pure rules for cross-engine orchestration (ADR 0032, docs/systems/orchestration.md): no Electron, no sessions, so
// tests/orchestration.test.ts can check them. src/main/orchestrate.ts and src/main/team.ts apply them to real sessions.
import type { Entry } from './state';
import { withoutGoalState } from './goal';
import { fmtDuration } from './tools';

/** Paths a consulted agent should read first: relative ones inside the folder only, at most 20. */
export function cleanFiles(files: string[] = []): string[] {
  return files
    .map((f) => f.trim().replace(/\\/g, '/'))
    .filter((f) => f && !/^([a-z]:)?\//i.test(f) && !f.split('/').includes('..'))
    .slice(0, 20);
}

/** The permission box's tool name for orchestration asks (spawning a session, typing into another): the host's own. */
export const ORCH_ASK = 'Orchestrate';

/** A session by name the way people write it: exact, then starts with, then contains (case-insensitive, '@' ignored). */
export function findByName<T>(items: T[], name: string, nameOf: (x: T) => string): T | undefined {
  const n = name.trim().replace(/^@/, '').toLowerCase();
  if (!n) return undefined;
  const nm = (x: T) => nameOf(x).toLowerCase();
  return items.find((x) => nm(x) === n) ?? items.find((x) => nm(x).startsWith(n)) ?? items.find((x) => nm(x).includes(n));
}

/** How much of another session's `git diff` an inspect returns. */
export const DIFF_CAP = 6000;
export function capDiff(diff: string, max = DIFF_CAP): string {
  const d = diff.trimEnd();
  if (d.length <= max) return d;
  const cut = d.lastIndexOf('\n', max);
  return `${d.slice(0, cut > max / 2 ? cut : max)}\n... (${d.length - (cut > max / 2 ? cut : max)} more characters; read the files for the rest)`;
}

/** What work_with_session inspect tells the caller about another session. */
export type InspectInfo = {
  name: string;
  id: string;
  engine: string;
  folder: string;
  status: string;
  branch?: string;
  worktree?: { branch: string; into: string; ahead: number; behind: number };
  /** stat and diff run from the branch's merge-base with its target, so they include its commits, not only edits. */
  sinceBase?: boolean;
  now?: string;
  /** The end of its last reply (lastReply()). */
  last?: string;
  /** Its last few turns (turnsText()), instead of only the last reply. */
  turns?: string;
  /** Errors since its last prompt. */
  errors?: string[];
  files: string[];
  /** The newest commits on its branch, newest first. */
  commits?: Commit[];
  stat?: string;
  diff?: string;
  /** Nothing is uncommitted: diff is the latest commit's. */
  headDiff?: boolean;
};
export type Commit = { hash: string; subject: string; when: string };
/** `git log --format=%h%x1f%s%x1f%cr`. */
export const COMMIT_FORMAT = '--format=%h%x1f%s%x1f%cr';
export const parseCommits = (log: string): Commit[] =>
  log.split('\n').map((l) => l.split('\x1f')).filter((p) => p.length === 3 && p[0]).map(([hash, subject, when]) => ({ hash, subject, when: when.trim() }));
const commitLine = (c: Commit) => `${c.hash} ${c.subject} (${c.when})`;

/** The end of a text, marked when its start is cut. */
export const tailOf = (text: string, max: number) => (text.length > max ? `...${text.slice(-max)}` : text);

/** How much of a session's last reply, and of several turns together, an inspect returns. */
export const REPLY_CAP = 4000;
export const TURNS_CAP = 8000;
export const MAX_TURNS = 8;
export function lastReply(entries: readonly Entry[], max = REPLY_CAP): string {
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e.kind === 'assistant' && !e.narration && e.text.trim()) return tailOf(e.text.trim(), max);
  }
  return '';
}
/** Errors since the session's last prompt, the newest three. */
export function recentErrors(entries: readonly Entry[]): string[] {
  const out: string[] = [];
  for (let i = entries.length - 1; i >= 0 && out.length < 3; i--) {
    const e = entries[i];
    if (e.kind === 'user' && !e.steer) break;
    if (e.kind === 'error') out.unshift(e.text.replace(/\s+/g, ' ').trim().slice(0, 300));
  }
  return out;
}
/** The last n turns, oldest first: each prompt and the end of what was answered, sharing max characters. */
export function turnsText(entries: readonly Entry[], n: number, max = TURNS_CAP): string {
  const want = Math.min(MAX_TURNS, Math.max(1, Math.round(n) || 1));
  const turns: { ask: string; replies: string[] }[] = [];
  for (const e of entries) {
    if (e.kind === 'user' && !e.steer) turns.push({ ask: e.text.replace(/\s+/g, ' ').trim(), replies: [] });
    else if (e.kind === 'assistant' && !e.narration && e.text.trim()) turns.at(-1)?.replies.push(e.text.trim());
  }
  const last = turns.slice(-want);
  const each = Math.floor(max / Math.max(1, last.length)) - 40;
  return last
    .map((t) => {
      const ask = t.ask.length > each / 4 ? `${t.ask.slice(0, Math.floor(each / 4))}...` : t.ask;
      return `Prompt: ${ask}\nReply: ${tailOf(t.replies.join('\n\n'), each - ask.length) || '(none yet)'}`;
    })
    .join('\n---\n');
}
export function inspectText(i: InspectInfo): string {
  const wt = i.worktree ? `worktree on ${i.worktree.branch} (${i.worktree.ahead} ahead of ${i.worktree.into}${i.worktree.behind ? `, ${i.worktree.behind} behind` : ''})` : i.branch ? `branch ${i.branch}` : 'not in git';
  return [
    `${i.name} [${i.id}]: ${i.engine}, ${i.status}`,
    `Folder: ${i.folder}; ${wt}`,
    i.now ? `Doing: ${i.now}` : '',
    i.errors?.length ? `Errors: ${i.errors.join(' | ')}` : '',
    i.turns ? `Its last turns, oldest first:\n${i.turns}` : i.last ? `Last reply:\n${i.last}` : '',
    i.files.length ? `Edited: ${i.files.join(', ')}` : 'Edited nothing yet.',
    i.commits?.length ? `Latest commits:\n${i.commits.map(commitLine).join('\n')}` : '',
    i.stat ? `${i.headDiff ? 'Nothing uncommitted; the latest commit changed' : i.sinceBase ? `Changes on the branch (commits and edits) since it left ${i.worktree?.into ?? 'its base'}` : 'Uncommitted'}:\n${i.stat}` : '',
    i.diff ? `${i.headDiff ? 'Latest commit diff (HEAD)' : 'Diff'}:\n${i.diff}` : '',
  ].filter(Boolean).join('\n');
}

/** A message typed into another session on the caller's behalf, so its agent knows who sent it. */
export const fromLine = (caller: string, message: string) => `[From ${caller}] ${message.trim()}`;

/** At most this many open workers per orchestrator; workers cannot start workers (depth 1). */
export const MAX_WORKERS = 4;

/** wait_for_sessions' timeout: 180 s by default, 300 s at most (an engine's own MCP call limit may be lower). */
export const waitSeconds = (n?: number) => Math.min(300, Math.max(5, Math.round(n && Number.isFinite(n) ? n : 180)));

/** Where a waited-on session stands. */
export type WaitState = 'running' | 'done' | 'waiting';
/**
 * Whether wait_for_sessions can answer now: every one done, or with any the first one done. A session waiting on a
 * permission box is still at work (the user answers it; Ctrl+J finds it), so it keeps the wait going; a timeout then
 * reports it under waiting_on_user.
 */
export function waitOver(states: WaitState[], mode: 'all' | 'any'): boolean {
  if (!states.length) return true;
  if (mode === 'any') return states.some((s) => s === 'done');
  return states.every((s) => s === 'done');
}

/** A session named by an agent: its exact id first (spawn_agent's session_id), then a close match of its name. */
export function resolveRef<T extends { id: string }>(pool: T[], ref: string, nameOf: (x: T) => string): T | undefined {
  const r = ref.trim();
  return pool.find((x) => x.id === r) ?? findByName(pool, r, nameOf);
}

/** How long a message just typed into a session counts as its next turn before that turn has visibly started. */
export const PENDING_TURN_MS = 60_000;

/** Verify before done: run the check after this turn? Always while fixing a failed check; else only after new edits. */
export const shouldVerify = (v: { tries: number; seen: number }, touched: number) => v.tries > 0 || touched !== v.seen;

/** The first message a worker gets: who started it, where it works, the rules, then the task. */
export function workerBrief(o: { orchestrator: string; engine: string; worktree?: { branch: string; into: string }; folder: string; task: string; role?: string; peers?: Peer[] }): string {
  return [
    `You are a worker session started by "${o.orchestrator}" (${o.engine}), another agent session in this desktop app. The user can see and talk to you.`,
    o.role?.trim() ? `Your role: ${o.role.trim()}.` : '',
    o.peers?.length ? `You work with these sessions as peers:\n${o.peers.map(peerLine).join('\n')}` : '',
    o.worktree
      ? `You work in your own git worktree (${o.folder}) on branch ${o.worktree.branch}. Commit your work on this branch when it is done; never merge it into ${o.worktree.into} or push: the user merges.`
      : `You work in ${o.folder}, which other sessions may share: keep to your task's files and do not commit unless the task says so.`,
    'When you finish, end with a short summary: what you did, the files you changed, anything left or uncertain. You cannot start workers of your own.',
    TEAM_TOOLS,
  ]
    .filter(Boolean)
    .concat('', o.task.trim())
    .join('\n');
}

// ---- teams (docs/systems/orchestration.md): workers, peers, who watches whom, and what keeps them from running away

/** One session another works with, as it is introduced. */
export type Peer = { name: string; engine: string; branch?: string; role?: string };
const peerLine = (p: Peer) => `- ${p.name}: ${[p.engine, p.role?.trim(), p.branch && `branch ${p.branch}`].filter(Boolean).join(', ')}`;
const TEAM_TOOLS =
  'Share decisions, contracts and findings in the team note (team_note: read it first, append to it); reach a peer with work_with_session (inspect, ask, message). Messages between peers are limited, so make each one count.';
/** What a session is told when it is linked with others. */
export const peerIntroText = (by: string, peers: Peer[], reason?: string) =>
  `${by} linked you with ${peers.length === 1 ? 'another session' : 'other sessions'} to work together${reason?.trim() ? ` (${reason.trim()})` : ''}:\n${peers.map(peerLine).join('\n')}\n${TEAM_TOOLS}`;

/** What the team rules read of a session. Peers are linked both ways. */
export type TeamLane = { id: string; orchestratorId?: string; peers?: readonly string[] };
/** Everyone a session is linked with, directly or through others, itself included, in the list's order. */
export function teamOf<T extends TeamLane>(lanes: readonly T[], id: string): T[] {
  const seen = new Set([id]);
  const todo = [id];
  for (let at = todo.pop(); at !== undefined; at = todo.pop()) {
    const me = lanes.find((l) => l.id === at);
    for (const l of lanes)
      if (!seen.has(l.id) && (l.orchestratorId === at || me?.orchestratorId === l.id || l.peers?.includes(at) || me?.peers?.includes(l.id))) {
        seen.add(l.id);
        todo.push(l.id);
      }
  }
  return lanes.filter((l) => seen.has(l.id));
}
/** Who holds a team's note: the session with workers, else the first of the peers. */
export function teamOwner<T extends TeamLane>(lanes: readonly T[], id: string): T | undefined {
  const team = teamOf(lanes, id);
  return team.find((l) => team.some((w) => w.orchestratorId === l.id)) ?? team[0];
}
/** Why b cannot become a's worker, or a's peer; undefined when it can. Workers stay one level deep, one orchestrator a team. */
export function linkRefusal<T extends TeamLane>(lanes: readonly T[], a: string, b: string, as: 'worker' | 'peer', nameOf: (l: T) => string): string | undefined {
  const by = (id?: string) => lanes.find((l) => l.id === id);
  const [la, lb] = [by(a), by(b)];
  if (!la || !lb) return 'That session is closed.';
  if (la === lb) return 'A session cannot be linked with itself.';
  const workers = (id: string) => lanes.filter((l) => l.orchestratorId === id);
  const boss = by(lb.orchestratorId);
  const lead = (id: string) => teamOf(lanes, id).find((l) => workers(l.id).length);
  const [xa, xb] = [lead(a), lead(b)];
  const apart = (x: T, y: T) => `${nameOf(la)} and ${nameOf(lb)} would join two teams (${nameOf(x)}'s and ${nameOf(y)}'s): unlink one first.`;
  if (as === 'worker') {
    if (boss === la) return undefined;
    if (by(la.orchestratorId)) return `${nameOf(la)} is a worker itself: workers cannot have workers.`;
    if (boss) return `${nameOf(lb)} already works for ${nameOf(boss)}: unlink it there first.`;
    if (workers(b).length) return `${nameOf(lb)} has workers of its own: it cannot be a worker.`;
    if (workers(a).length >= MAX_WORKERS) return `${nameOf(la)} already has ${MAX_WORKERS} workers, the most allowed.`;
    // Peers bring their team along: it cannot have an orchestrator of its own.
    const other = [xa, xb].find((x) => x && x !== la);
    return other && apart(la, other);
  }
  return xa && xb && xa !== xb ? apart(xa, xb) : undefined;
}
/** Sessions linked as peers at once, the caller counted when it is one of them. */
export const MAX_PEERS = 4;

/** Messages agents may type to each other per team between two of your prompts. A session's messages to its own
 *  worker are not counted: they only happen in a turn that you, a watch or a counted message started. */
export const MAX_PEER_HOPS = 6;
export const HOPS_SPENT = `Peer message limit (${MAX_PEER_HOPS}) reached. Summarize where things stand and let the orchestrator or user decide next steps.`;
/** One more agent message among these sessions, or false when the budget is spent. Every member carries the count, so
 *  linking and unlinking never wins a fresh one. */
export function takeHop(team: { peerHops?: number }[]): boolean {
  const used = Math.max(0, ...team.map((l) => l.peerHops ?? 0));
  if (used >= MAX_PEER_HOPS) return false;
  for (const l of team) l.peerHops = used + 1;
  return true;
}

export type WatchEvent = 'done' | 'error' | 'waiting';
export const WATCH_EVENTS: WatchEvent[] = ['done', 'error', 'waiting'];
/** How often watches may wake one session between two of your prompts to it. */
export const MAX_WATCH_WAKES = 12;
/** A watched session's update, once: the event wanted, not seen yet, and room left in the observer's budget. */
export function watchDue(w: { events: readonly WatchEvent[]; lastEventKey?: string }, ev: WatchEvent, key: string): boolean {
  return w.events.includes(ev) && w.lastEventKey !== key;
}
export const wakeVerdict = (o: { watchWakes?: number; watchPaused?: boolean }): 'wake' | 'pause' | 'quiet' => (o.watchPaused ? 'quiet' : (o.watchWakes ?? 0) >= MAX_WATCH_WAKES ? 'pause' : 'wake');
export const watchPausedText = (name: string) => `Paused watching ${name} after ${MAX_WATCH_WAKES} updates; send a message to resume`;
/** Why from cannot watch to: itself, or a circle (to already watches from, directly or through others). */
export function watchRefusal(watching: (id: string) => readonly string[], from: string, to: string): string | undefined {
  if (from === to) return 'A session cannot watch itself.';
  const seen = new Set<string>();
  const todo = [to];
  for (let at = todo.pop(); at !== undefined; at = todo.pop()) {
    if (at === from) return 'That session already watches this one, directly or through others: watching back would wake them in circles.';
    if (seen.has(at)) continue;
    seen.add(at);
    todo.push(...watching(at));
  }
  return undefined;
}
/** How an update to an observer starts; an older one still queued is replaced by the newer. */
export const watchTag = (name: string) => `[Watching ${name}]`;
export type WatchInfo = {
  name: string;
  engine: string;
  event: WatchEvent;
  branch?: string;
  commit?: Commit;
  stat?: string;
  files: string[];
  errors?: string[];
  asks?: string;
  last?: string;
  background?: number;
  note?: string;
};
export function watchUpdateText(i: WatchInfo): string {
  const what = i.event === 'done' ? 'finished its turn' : i.event === 'error' ? 'stopped with an error' : 'is waiting on the user';
  return [
    `${watchTag(i.name)} ${i.name} (${i.engine}) ${what}.`,
    i.asks ? `Asks: ${i.asks.replace(/\s+/g, ' ').slice(0, 300)}` : '',
    i.errors?.length ? `Error: ${i.errors.join(' | ')}` : '',
    i.background ? `${i.background} background ${i.background === 1 ? 'task' : 'tasks'} still running.` : '',
    i.branch ? `Branch: ${i.branch}` : '',
    i.commit ? `Latest commit: ${commitLine(i.commit)}` : '',
    i.stat ? `Uncommitted:\n${i.stat}` : '',
    i.files.length ? `Edited so far: ${i.files.join(', ')}` : '',
    i.last ? `The end of its last reply:\n${i.last}` : '',
    i.note?.trim() ? `Your note for this: ${i.note.trim()}` : '',
    'work_with_session inspects or messages it. If nothing needs doing, say so in a line and stop.',
  ].filter(Boolean).join('\n');
}
/** Something an agent queued in a session, not you: Stop all drops it. */
export const fromAgent = (queued: string) => /^\[(From|Watching) [^\]]+\]/.test(queued.trimStart());

// ---- the same messages read back, for the transcript (AgentCommsCard) and the pinned prompt

export type AgentMessage =
  | { kind: 'message'; from: string; body: string }
  | { kind: 'team'; body: string }
  | { kind: 'goal'; headline: string; body: string }
  | {
      kind: 'watch';
      from: string;
      engine?: string;
      event: WatchEvent | 'update';
      headline: string;
      branch?: string;
      commit?: string;
      files?: string[];
      asks?: string;
      errors?: string;
      stat?: string;
      last?: string;
      note?: string;
      raw: string;
    }
  | { kind: 'brief'; from: string; engine?: string; role?: string; branch?: string; task: string; rules: string };

const WATCH_END = 'work_with_session inspects or messages it.';
const REPLY_HEAD = 'The end of its last reply:\n';
const NOTE_HEAD = 'Your note for this: ';
/** What another session (or the app for it) typed as a prompt, in its parts; undefined for your own words. */
export function parseAgentMessage(text: string): AgentMessage | undefined {
  const t = text.replace(/\r\n/g, '\n').trim();
  const team = /^\[From your team\] ([\s\S]+)$/.exec(t);
  if (team) return { kind: 'team', body: withoutGoalState(team[1]).trim() };
  const goal = /^\[Goal\] ([^\n]+)([\s\S]*)$/.exec(t);
  if (goal) return { kind: 'goal', headline: withoutGoalState(goal[1]).trim(), body: withoutGoalState(goal[2]).trim() };
  const msg = /^\[From ([^\n]+?)\] ([\s\S]+)$/.exec(t);
  if (msg) return { kind: 'message', from: msg[1], body: msg[2].trim() };
  const watch = /^\[Watching ([^\n]+?)\] ([\s\S]+)$/.exec(t);
  if (watch) return watchParts(watch[1], watch[2], t);
  const brief = /^You are a worker session started by "([^\n]+)" \(([^)\n]+)\), another agent session in this desktop app\./.exec(t);
  if (!brief) return undefined;
  const cut = t.indexOf('\n\n');
  const rules = cut < 0 ? t : t.slice(0, cut);
  return {
    kind: 'brief',
    from: brief[1],
    engine: brief[2],
    role: /^Your role: (.+)\.$/m.exec(rules)?.[1],
    branch: /^You work in your own git worktree .* on branch (\S+)\. Commit/m.exec(rules)?.[1],
    task: cut < 0 ? '' : t.slice(cut).trim(),
    rules,
  };
}
function watchParts(from: string, body: string, raw: string): AgentMessage {
  let rest = body;
  const end = rest.lastIndexOf(`\n${WATCH_END}`);
  if (end >= 0) rest = rest.slice(0, end);
  // From the end back: the reply is free text and may hold any of the other lines.
  const noteAt = rest.lastIndexOf(`\n${NOTE_HEAD}`);
  const note = noteAt < 0 ? undefined : rest.slice(noteAt + 1 + NOTE_HEAD.length).trim();
  if (noteAt >= 0) rest = rest.slice(0, noteAt);
  const lastAt = rest.indexOf(`\n${REPLY_HEAD}`);
  const last = lastAt < 0 ? undefined : rest.slice(lastAt + 1 + REPLY_HEAD.length).trim();
  if (lastAt >= 0) rest = rest.slice(0, lastAt);
  const [headline, ...lines] = rest.split('\n');
  const field = (label: string) => lines.find((l) => l.startsWith(label))?.slice(label.length).trim() || undefined;
  const statAt = lines.indexOf('Uncommitted:');
  const statEnd = lines.findIndex((l, i) => i > statAt && l.startsWith('Edited so far: '));
  const stat = statAt < 0 ? undefined : lines.slice(statAt + 1, statEnd < 0 ? undefined : statEnd).join('\n') || undefined;
  const engine = headline.startsWith(`${from} (`) ? /^\(([^)]+)\)/.exec(headline.slice(from.length + 1))?.[1] : undefined;
  return {
    kind: 'watch',
    from,
    engine,
    event: /finished its turn\.$/.test(headline) ? 'done' : /stopped with an error\.$/.test(headline) ? 'error' : /is waiting on the user\.$/.test(headline) ? 'waiting' : 'update',
    headline: engine ? headline.replace(` (${engine})`, '') : headline,
    branch: field('Branch: '),
    commit: field('Latest commit: '),
    files: field('Edited so far: ')?.split(', '),
    asks: field('Asks: '),
    errors: field('Error: '),
    stat,
    last,
    note,
    raw,
  };
}
/** An agent message on one line: a tag for who, and its words without the brackets. */
export function agentLine(m: AgentMessage): { tag: string; text: string } {
  if (m.kind === 'message') return { tag: `From ${m.from}`, text: m.body };
  if (m.kind === 'team') return { tag: 'Team', text: m.body };
  if (m.kind === 'goal') return { tag: 'Goal', text: m.headline };
  if (m.kind === 'brief') return { tag: 'Brief', text: m.task };
  return { tag: `Watch ${m.from}`, text: m.headline };
}

// ---- links as the window shows them

type LinkLane = { id: string; name: string; status: string; orchestratorId?: string; peers?: { id: string }[]; watching?: { id: string }[]; watchPaused?: boolean };
export type LinkInfo = {
  /** Who it is in its team, the most telling first. */
  role: 'Lead' | 'Worker' | 'Peer' | 'Watching' | 'Watched';
  /** The other sessions it has a link with, either way. */
  ids: string[];
  /** live: it watches, or a linked one works or waits on you; paused: its watches are held. */
  tone: 'live' | 'paused' | 'still';
  /** 'Coordinates Opus \u00b7 Watching Opus'. */
  title: string;
};
/** A session's links, for its badge in the rail; undefined when it has none. */
export function linkInfo(lanes: readonly LinkLane[], id: string): LinkInfo | undefined {
  const me = lanes.find((l) => l.id === id);
  if (!me) return undefined;
  const others = lanes.filter((l) => l !== me);
  const workers = others.filter((l) => l.orchestratorId === id);
  const boss = others.filter((l) => l.id === me.orchestratorId);
  const peers = others.filter((l) => me.peers?.some((p) => p.id === l.id) || l.peers?.some((p) => p.id === id));
  const watching = others.filter((l) => me.watching?.some((w) => w.id === l.id));
  const watchers = others.filter((l) => l.watching?.some((w) => w.id === id));
  const all = [...new Set([...workers, ...boss, ...peers, ...watching, ...watchers])];
  if (!all.length) return undefined;
  const names = (ls: LinkLane[]) => ls.map((l) => l.name).join(', ');
  const say = (ls: LinkLane[], word: string) => (ls.length ? `${word} ${names(ls)}` : '');
  return {
    role: workers.length ? 'Lead' : boss.length ? 'Worker' : peers.length ? 'Peer' : watching.length ? 'Watching' : 'Watched',
    ids: all.map((l) => l.id),
    tone: me.watchPaused && watching.length ? 'paused' : watching.length || all.some((l) => l.status === 'working' || l.status === 'waiting') ? 'live' : 'still',
    title: [say(workers, 'Coordinates'), say(boss, 'Worker of'), say(peers, 'Paired with'), say(watching, me.watchPaused ? 'Watching (paused)' : 'Watching'), say(watchers, 'Watched by')].filter(Boolean).join(' \u00b7 '),
  };
}
/** The open sessions in their teams, a team's lead first, then its workers, then its other peers; and those with no
 *  link. A session that is only watched stays out of the watcher's team. */
export function teamGroups<T extends { id: string; teamId?: string; orchestratorId?: string }>(lanes: readonly T[]): { teams: { id: string; lead: T; rows: T[] }[]; loose: T[] } {
  const teams: { id: string; lead: T; rows: T[] }[] = [];
  for (const lead of lanes) {
    if (lead.teamId !== lead.id) continue;
    const rest = lanes.filter((l) => l !== lead && l.teamId === lead.id);
    const mine = (l: T) => l.orchestratorId === lead.id;
    teams.push({ id: lead.id, lead, rows: [...rest.filter(mine), ...rest.filter((l) => !mine(l))] });
  }
  return { teams, loose: lanes.filter((l) => !teams.some((t) => t.id === l.teamId)) };
}

/** Whether an event of the feed is about any of these sessions. */
export const eventOf = (e: { fromId?: string; toId?: string; teamId?: string }, ids: ReadonlySet<string>) => [e.fromId, e.toId, e.teamId].some((x) => !!x && ids.has(x));

/** A team's shared note. */
export const TEAM_NOTE_CAP = 16_000;
/** An agent's addition, stamped with who and when; an error when the note is full. */
export function appendNote(note: string, o: { by: string; at: Date; heading?: string; content: string }): { note: string } | { error: string } {
  const hm = `${String(o.at.getHours()).padStart(2, '0')}:${String(o.at.getMinutes()).padStart(2, '0')}`;
  const add = [`[${o.by} \u00b7 ${hm}]${o.heading?.trim() ? ` ${o.heading.trim()}` : ''}`, o.content.trim()].join('\n');
  const next = note.trim() ? `${note.trimEnd()}\n\n${add}` : add;
  if (next.length > TEAM_NOTE_CAP) return { error: `The team note is full (${note.length} of ${TEAM_NOTE_CAP} characters): shorten the entry, or have the orchestrator prune it with set.` };
  return { note: next };
}
/** Your edit of the note, saved over `now`: what agents appended since you started (`base`) is kept under it. */
export function mergeNote(base: string, now: string, mine: string): string {
  const added = now !== base && now.startsWith(base) ? now.slice(base.length) : '';
  return `${mine.trimEnd()}${added && mine.trim() ? added : added.trimStart()}`.slice(0, TEAM_NOTE_CAP);
}

/** What a wait shows under its row: the one session's step, or how many are where. */
export function waitProgress(list: { name: string; state: WaitState; now?: string; ms?: number }[]): string {
  if (list.length === 1) {
    const [x] = list;
    const what = x.state === 'waiting' ? 'needs you' : x.state === 'done' ? 'done' : x.now ?? 'working';
    return `${x.name} \u00b7 ${what}${x.state === 'running' && x.ms !== undefined ? ` (${fmtDuration(x.ms)})` : ''}`.slice(0, 160);
  }
  const n = (s: WaitState) => list.filter((x) => x.state === s).length;
  return [n('running') && `${n('running')} running`, n('waiting') && `${n('waiting')} needs you`, n('done') && `${n('done')} done`].filter(Boolean).join(' \u00b7 ');
}

/** The links of sessions saved in the last run, in this run's ids; a link to one that did not come back is dropped. */
export function relink(saved: { savedId?: string; orchestratorId?: string; peers?: unknown }[], ids: (string | undefined)[]): { orchestratorId?: string; peers?: string[] }[] {
  const now = new Map(saved.flatMap((s, i) => (s.savedId && ids[i] ? [[s.savedId, ids[i]!] as const] : [])));
  return saved.map((s, i) => {
    const peers = Array.isArray(s.peers) ? s.peers.flatMap((p) => now.get(String(p)) ?? []).filter((p) => p !== ids[i]) : [];
    const boss = s.orchestratorId ? now.get(s.orchestratorId) : undefined;
    return { orchestratorId: boss === ids[i] ? undefined : boss, peers: peers.length ? peers : undefined };
  });
}

/**
 * Critique & revise (ADR 0032): the review ends with a verdict line so the loop knows when to stop. OK means nothing
 * blocking is left; REVISE means the author should change something first.
 */
export const VERDICT_ASK = 'End with one line on its own: "VERDICT: OK" if nothing blocking is left, or "VERDICT: REVISE" if it should change first.';
export function verdictOf(text: string): 'ok' | 'revise' | undefined {
  const m = /VERDICT:\s*\**\s*(OK|REVISE)\b/gi;
  let last: string | undefined;
  for (const x of text.matchAll(m)) last = x[1].toLowerCase();
  return last as 'ok' | 'revise' | undefined;
}
/** How many review rounds Critique & revise runs at most. */
export const REVISE_ROUNDS = 2;

/** Verify before done: how many times a failing check goes back to the agent before the user is told. */
export const VERIFY_TRIES = 3;
/** The message a failed check sends back to the agent. */
export function verifyFailed(cmd: string, code: number | null, tail: string, attempt: number): string {
  return `The project check \`${cmd}\` failed${code === null ? '' : ` (exit ${code})`} after your changes (verify before done, attempt ${attempt} of ${VERIFY_TRIES}). Find the cause, fix it, and finish your turn; the check runs again when you stop.\n\n<check-output>\n${tail.trim().slice(-3000)}\n</check-output>`;
}

// ---- /race (ADR 0034): two agents, one prompt, two worktrees, one winner merged

export type RaceEngine = 'claude' | 'codex' | 'antigravity';
const RACE_ENGINES: RaceEngine[] = ['claude', 'codex', 'antigravity'];
const engineWord = (w = ''): RaceEngine | undefined => (/^(agy|antigravity|gemini)$/i.test(w) ? 'antigravity' : /^(codex|gpt)$/i.test(w) ? 'codex' : /^claude$/i.test(w) ? 'claude' : undefined);

/** The two agents a race starts with when none are named: the first two signed in; undefined with fewer. */
export function raceDefaults(signed: RaceEngine[]): [RaceEngine, RaceEngine] | undefined {
  const [a, b] = RACE_ENGINES.filter((e) => signed.includes(e));
  return a && b ? [a, b] : undefined;
}

/** '/race [engineA] [engineB] <prompt>': who runs and what they get, or why not. */
export function parseRace(args: string, signed: RaceEngine[]): { a: RaceEngine; b: RaceEngine; prompt: string } | { error: string } {
  let rest = args.trim();
  const named: RaceEngine[] = [];
  while (named.length < 2) {
    const m = /^(\S+)(?:\s+([\s\S]*))?$/.exec(rest);
    const e = engineWord(m?.[1]);
    if (!m || !e) break;
    named.push(e);
    rest = (m[2] ?? '').trim();
  }
  const a = named[0] ?? raceDefaults(signed)?.[0];
  const b = named[1] ?? RACE_ENGINES.find((e) => e !== a && signed.includes(e));
  if (!a || !b) return { error: 'A race needs two agents signed in: Settings > Accounts' };
  if (a === b) return { error: 'Race two different agents' };
  const out = [a, b].find((e) => !signed.includes(e));
  if (out) return { error: `${out === 'antigravity' ? 'Antigravity' : out === 'codex' ? 'Codex' : 'Claude'} is not signed in: Settings > Accounts` };
  if (!rest) return { error: 'Usage: /race <claude|codex|agy> <claude|codex|agy> <prompt>' };
  return { a, b, prompt: rest };
}

/** The same first message for both racers: the prompt, then what makes the branch mergeable. */
export const raceBrief = (prompt: string) =>
  `${prompt.trim()}\n\n(You work in your own git worktree. When it is done, commit your work on this branch; do not merge or push. End with a short summary.)`;

/** `git diff --numstat` added up; binary files count as files only. */
export function sumNumstat(text: string): { files: number; add: number; del: number } {
  const sum = { files: 0, add: 0, del: 0 };
  for (const l of text.split('\n')) {
    const m = /^(\d+|-)\t(\d+|-)\t/.exec(l);
    if (!m) continue;
    sum.files++;
    sum.add += +m[1] || 0;
    sum.del += +m[2] || 0;
  }
  return sum;
}

/** One racer: working, its finished branch being checked, or done with what it changed. */
export type RaceSide = {
  /** Bumped at every turn's start and end, so a check that finishes late is not taken for the newer work. */
  turn: number;
  state: 'working' | 'checking' | 'done';
  files: number;
  add: number;
  del: number;
  /** Work not committed yet: Merge would leave it behind, so it is refused. */
  dirty: boolean;
  /** Its last turn stopped with an error. */
  failed: boolean;
  /** The project's check on the branch; none: no check is set, or nothing changed. */
  check?: { ok: boolean; ms: number; timedOut?: boolean };
};
export const newSide = (): RaceSide => ({ turn: 0, state: 'working', files: 0, add: 0, del: 0, dirty: false, failed: false });
export const sideStarted = (s: RaceSide): RaceSide => ({ ...s, turn: s.turn + 1, state: 'working', check: undefined, failed: false });
/** The turn ended with these changes; checking only when there is a check and something to check. */
export const sideEnded = (s: RaceSide, d: { files: number; add: number; del: number; dirty: boolean }, o: { failed: boolean; hasCheck: boolean }): RaceSide => ({
  ...s,
  ...d,
  turn: s.turn + 1,
  failed: o.failed,
  check: undefined,
  state: o.hasCheck && d.files > 0 && !o.failed ? 'checking' : 'done',
});
/** A check finished: kept only when the racer has not moved on since (`turn` it was started for). */
export const sideChecked = (s: RaceSide, turn: number, check: NonNullable<RaceSide['check']>): RaceSide => (s.turn === turn ? { ...s, state: 'done', check } : s);

/** Why a racer cannot be merged now, or undefined when it can. */
export function raceBlock(s: RaceSide): string | undefined {
  if (s.state === 'working') return 'Still working';
  if (!s.files) return 'It changed nothing';
  if (s.dirty) return 'Its work is not committed yet: ask it to commit';
  return undefined;
}
