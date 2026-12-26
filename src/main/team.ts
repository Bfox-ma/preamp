/**
 * Teams of sessions (docs/systems/orchestration.md): who works for whom, who are peers, who watches whom, and the note
 * they share. The tools watch_session, link_sessions and team_note, your own Pair / Send to / Stop all keys, and the
 * budgets that end agent-to-agent traffic until you write again. Rules without sessions: src/core/orchestration.ts.
 */
import {
  appendNote, type Commit, COMMIT_FORMAT, fromAgent, fromLine, lastReply, linkRefusal, MAX_PEER_HOPS, MAX_PEERS, MAX_WORKERS, mergeNote, parseCommits, type Peer, peerIntroText,
  recentErrors, resolveRef, takeHop, TEAM_NOTE_CAP, teamOf, teamOwner, watchDue, type WatchEvent, WATCH_EVENTS, watchPausedText, watchRefusal, watchTag, watchUpdateText, wakeVerdict,
} from '../core/orchestration';
import { engineLabel } from '../core/tools';
import type { ProjectAsk } from '../core/walkthrough';
import { isAbsolute } from 'node:path';
import { alertGoal, byId, DEMO, engineOf, type Lane, laneName, lanes, push, save, SNAPSHOT, statusOf } from './index';
import { gitAt } from './ipc-files';
import { notice } from './ipc-servers';
import { goalPrompted, goalOf, goalWakeBlock, moveGoals } from './goals';
import { handle, on } from './ipc';
import { gate, markPending } from './orchestrate';
import type { LaneSummary, TeamEvent } from './wire';

type Reply = { ok: boolean; text: string };
/** One session this one watches. Not saved: nothing watches by itself after a restart. */
export type Watch = { events: WatchEvent[]; note?: string; lastEventKey?: string };

const engineWord = (l: Lane) => engineLabel(engineOf(l) ?? 'claude');
const asPeer = (l: Lane): Peer => ({ name: laneName(l), engine: engineWord(l), branch: l.meta.worktree?.branch ?? l.meta.branch, role: l.role });
export const bossOf = (l: Lane) => lanes.find((x) => x.id === l.orchestratorId);
const workersOf = (l: Lane) => lanes.filter((x) => x.orchestratorId === l.id);
export const arePeers = (a: Lane, b: Lane) => !!a.peers?.includes(b.id) || !!b.peers?.includes(a.id);
/** Its own worker, or a peer: approved once, when they were linked. */
export const linked = (l: Lane, to: Lane) => to.orchestratorId === l.id || arePeers(l, to);
/** Every session in this one's team, itself included. */
export const team = (l: Lane) => teamOf(lanes, l.id);
const owner = (l: Lane) => teamOwner(lanes, l.id) ?? l;

// ---- the feed: what sessions did with each other since the app started

const EVENTS_KEPT = 120;
const EVENTS_SENT = 60;
let eventId = 0;
const events: TeamEvent[] = [];
/** Add to the feed. No `from`: you did it. */
export function recordTeamEvent(e: { kind: TeamEvent['kind']; from?: Lane; to?: Lane; summary: string; detail?: string; tone?: TeamEvent['tone'] }) {
  const { from, to } = e;
  const last = events.at(-1);
  // The same refusal over and over is one line.
  if (e.kind === 'budget' && last?.kind === 'budget' && last.fromId === from?.id && last.toId === to?.id && last.summary === e.summary) return;
  const line = (t: string, max: number) => (t.length > max ? `${t.slice(0, max)}...` : t);
  events.push({
    id: ++eventId,
    at: Date.now(),
    teamId: from ? owner(from).id : to ? owner(to).id : undefined,
    kind: e.kind,
    fromId: from?.id,
    from: from ? laneName(from) : 'You',
    fromEngine: from && (engineOf(from) ?? 'claude'),
    toId: to?.id,
    to: to && laneName(to),
    toEngine: to && (engineOf(to) ?? 'claude'),
    summary: line(e.summary.replace(/\s+/g, ' ').trim(), 200),
    detail: e.detail?.trim() ? line(e.detail.trim(), 600) : undefined,
    tone: e.tone,
  });
  if (events.length > EVENTS_KEPT) events.splice(0, events.length - EVENTS_KEPT);
}
export const teamEvents = () => (events.length ? events.slice(-EVENTS_SENT) : undefined);

/** Files a session edited, relative to its folder, the newest last. */
export function editedIn(l: Lane, max: number): string[] {
  const base = (l.meta.cwd || l.meta.root).toLowerCase();
  return l.session.state.touched
    .filter((p) => !isAbsolute(p) || p.toLowerCase().startsWith(base))
    .map((p) => (isAbsolute(p) ? p.slice(base.length + 1) : p).replace(/\\/g, '/'))
    .slice(-max);
}
/** The newest commits on its branch; none outside git. */
export async function commitsOf(l: Lane, n: number): Promise<Commit[]> {
  if (l.meta.branch === undefined && !l.meta.worktree) return [];
  return parseCommits(await gitAt(l.meta.cwd)(['log', '-n', String(n), COMMIT_FORMAT]).catch(() => ''));
}

// ---- your own prompts give every budget back

/** You wrote to this session: it may be woken again, and its team may message each other again. */
export function humanPrompt(l: Lane) {
  l.watchWakes = 0;
  l.watchPaused = undefined;
  for (const x of team(l)) (x.peerHops = 0), (x.hopsTold = undefined);
  goalPrompted(l);
}

/** Counts a message one session types into another. False: the team's budget is spent. */
export const spendHop = (l: Lane, to: Lane) => takeHop([...new Set([...team(l), ...team(to)])]);
/** The budget ran out: the orchestrator hears it once, when it watches one of the two. */
export function hopsSpent(l: Lane, to: Lane) {
  recordTeamEvent({ kind: 'budget', from: l, to, summary: `Out of messages between agents (${MAX_PEER_HOPS} per prompt of yours)`, tone: 'warn' });
  push();
  const boss = bossOf(l) ?? bossOf(to);
  if (!boss || boss === l || boss.hopsTold || !(boss.watches?.has(l.id) || boss.watches?.has(to.id))) return;
  boss.hopsTold = true;
  deliver(boss, `[From your team] ${laneName(l)} and ${laneName(to)} used their ${MAX_PEER_HOPS} messages to each other. Read the team note and inspect them, then decide the next step or tell the user.`, laneName(l), false);
}

/** Stop a session's turn: a stopped turn wakes nobody. */
export function stopTurn(l: Lane) {
  if (l.session.state.busy) l.stopped = true;
  l.wrapup.stop();
  l.session.interrupt();
}

// ---- watching

/** Start (or change) a watch; why not, when it cannot. */
export function startWatch(l: Lane, to: Lane, o: { events?: WatchEvent[]; note?: string } = {}): string | undefined {
  const no = watchRefusal((id) => [...(byId(id)?.watches?.keys() ?? [])], l.id, to.id);
  if (no) return no;
  l.watches ??= new Map();
  if (!l.watches.has(to.id)) recordTeamEvent({ kind: 'link', from: l, to, summary: 'Watches it', detail: o.note });
  const events = o.events?.filter((e) => WATCH_EVENTS.includes(e));
  l.watches.set(to.id, { events: events?.length ? events : WATCH_EVENTS, note: o.note?.trim().slice(0, 1000) || undefined, lastEventKey: l.watches.get(to.id)?.lastEventKey });
  push();
  return undefined;
}
export async function watchTool(l: Lane, a: Extract<ProjectAsk, { kind: 'watch' }>): Promise<Reply> {
  const others = lanes.filter((x) => x !== l);
  const to = resolveRef(others, a.session, laneName);
  if (!to) return noSession(a.session, others);
  const name = laneName(to);
  if (!a.active) {
    const was = l.watches?.delete(to.id);
    if (was) recordTeamEvent({ kind: 'unlink', from: l, to, summary: 'No longer watches it' });
    push();
    return { ok: true, text: was ? `Stopped watching ${name}.` : `You were not watching ${name}.` };
  }
  if (bossOf(l)) return { ok: false, text: 'Workers cannot watch sessions. Finish your task; the session that started you decides what is next.' };
  if (!linked(l, to) && !l.watches?.has(to.id)) {
    const no = await gate(l, `Watch "${name}"`, { session: name, note: a.note ?? '' }, `${laneName(l)} wants to be woken when the session "${name}" finishes, fails or needs you.`);
    if (no) return { ok: false, text: no };
    if (!lanes.includes(to)) return { ok: false, text: `${name} was closed.` };
  }
  const no = startWatch(l, to, a);
  if (no) return { ok: false, text: no };
  return { ok: true, text: `Watching ${name} (${statusOf(to)} now). You get a message when it finishes, fails or needs the user: end your turn, do not poll.` };
}

/** How long a turn's end or an ask must stand before it counts: a queued message starts the next turn right away. */
const SETTLE_MS = 1500;
/** A session finished a turn or started waiting on you (onLaneChange): wake who watches it, once per event. */
export function watchEvent(to: Lane, ev: WatchEvent, key: string) {
  if (DEMO || SNAPSHOT || to.session.state.follow) return;
  for (const l of lanes) {
    const w = l.watches?.get(to.id);
    if (!w || !watchDue(w, ev, key)) continue;
    w.lastEventKey = key;
    // A wait_for_sessions running on it hands the same news over itself; a turn that was stopped is no news.
    if (ev !== 'waiting' && (l.waitingOn?.has(to.id) || to.stopped)) continue;
    setTimeout(() => void wake(l, to, w, ev, key), SETTLE_MS);
  }
}
async function wake(l: Lane, to: Lane, w: Watch, ev: WatchEvent, key: string) {
  const s = to.session.state;
  const still = () => lanes.includes(l) && lanes.includes(to) && l.watches?.get(to.id) === w && (ev === 'waiting' ? `ask:${to.session.state.pending?.id}` === key : !to.session.state.busy && `turn:${to.finishedAt}` === key);
  if (!still()) return;
  const git = to.meta.branch !== undefined || to.meta.worktree ? gitAt(to.meta.cwd) : undefined;
  const [[commit], stat] = await Promise.all([commitsOf(to, 1), git ? git(['diff', 'HEAD', '--stat']).catch(() => '') : '']);
  if (!still()) return;
  const last = ev === 'waiting' ? undefined : lastReply(s.entries, 1500);
  const asks = ev === 'waiting' ? s.pending?.summary || s.pending?.tool : undefined;
  const errors = ev === 'error' ? recentErrors(s.entries) : undefined;
  const woke = deliver(
    l,
    watchUpdateText({
      name: laneName(to),
      engine: engineWord(to),
      event: ev,
      branch: to.meta.worktree?.branch ?? to.meta.branch,
      commit,
      stat: stat.trim().split('\n').slice(-12).join('\n') || undefined,
      files: editedIn(to, 12),
      errors,
      asks,
      last,
      background: to.session.runningInBackground(),
      note: w.note,
    }),
    laneName(to),
    true,
    ev === 'done' ? to : undefined,
  );
  if (!woke) return;
  recordTeamEvent({ kind: 'watch', from: to, to: l, summary: ev === 'done' ? 'Finished its turn' : ev === 'error' ? 'Stopped with an error' : 'Is waiting on you', detail: asks ?? (errors?.join('\n') || last), tone: ev === 'done' ? 'ok' : ev === 'error' ? 'err' : 'warn' });
  push();
}
/** An update into the observer, as a queued message (it never cuts into its turn), within its budget; whether it went. */
function deliver(l: Lane, update: string, about: string, replaces = true, finished?: Lane): boolean {
  const v = wakeVerdict(l);
  if (v === 'quiet') return false;
  if (v === 'pause') {
    l.watchPaused = true;
    l.session.note(watchPausedText(about));
    recordTeamEvent({ kind: 'budget', from: l, summary: watchPausedText(about), tone: 'warn' });
    if (goalOf(l)?.status === 'active') alertGoal(l, 'stalled', watchPausedText(about));
    push();
    return false;
  }
  // A Lead gets its goal with every update, and how to review a worker that just finished.
  const text = update + goalWakeBlock(l, finished);
  // Waiting at a usage limit: a message now would only fail and end the wait, so it goes along when it carries on.
  if (l.session.state.autoContinueAt !== undefined) return l.session.tellClaude(text), true;
  // Only the newest update about a session waits in the queue.
  const queue = l.session.state.queue;
  for (let i = queue.length - 1; replaces && i >= 0; i--) if (queue[i].startsWith(watchTag(about))) l.session.unqueue(i);
  l.watchWakes = (l.watchWakes ?? 0) + 1;
  void l.session.send(text, { queue: true, auto: true });
  return true;
}

// ---- links

/** Tell a session something without spending a turn on it, unless it is at work and can only hear it as a message. */
function tell(l: Lane, text: string) {
  if (l.session.state.busy && engineOf(l)) void l.session.send(text);
  else l.session.tellClaude(text);
}
function addPeer(a: Lane, b: Lane) {
  if (!a.peers?.includes(b.id)) a.peers = [...(a.peers ?? []), b.id];
  if (!b.peers?.includes(a.id)) b.peers = [...(b.peers ?? []), a.id];
}
function dropPeer(a: Lane, b: Lane) {
  const less = (x: Lane, id: string) => void (x.peers = x.peers?.filter((p) => p !== id).length ? x.peers.filter((p) => p !== id) : undefined);
  less(a, b.id);
  less(b, a.id);
}
/** After a link: one note per team, held by its owner, and one shared count of messages. */
function settle(l: Lane) {
  const all = team(l);
  const o = owner(l);
  for (const x of all) {
    if (x === o || !x.teamNote) continue;
    o.teamNote = [o.teamNote, x.teamNote].filter(Boolean).join('\n\n').slice(0, TEAM_NOTE_CAP);
    x.teamNote = undefined;
  }
  const hops = Math.max(0, ...all.map((x) => x.peerHops ?? 0));
  for (const x of all) x.peerHops = hops;
  save();
  push();
}
/** Link these as peers of each other; each is told who the others are. `quiet`: these know already (the caller, a worker from its brief). */
export function linkPeers(by: string, group: Lane[], reason?: string, quiet: Lane[] = []) {
  for (const a of group) for (const b of group) if (a !== b) addPeer(a, b);
  settle(group[0]);
  for (const x of group) if (!quiet.includes(x)) tell(x, peerIntroText(by, group.filter((y) => y !== x).map(asPeer), reason));
}
/** b out of a's team as a worker: its links to a's other workers go with it, and who watched whom. */
function unlinkPair(a: Lane, b: Lane) {
  dropPeer(a, b);
  for (const [boss, w] of [[a, b], [b, a]])
    if (w.orchestratorId === boss.id) {
      w.orchestratorId = undefined;
      for (const x of workersOf(boss)) dropPeer(x, w);
    }
  a.watches?.delete(b.id);
  b.watches?.delete(a.id);
}

const noSession = (ref: string, pool: Lane[]): Reply => ({ ok: false, text: `No open session called "${ref}". Open sessions: ${pool.map(laneName).join(', ') || 'none'}.` });

/** link_sessions. */
export async function linkTool(l: Lane, a: Extract<ProjectAsk, { kind: 'link' }>): Promise<Reply> {
  if (bossOf(l)) return { ok: false, text: 'Workers cannot link sessions: ask the session that started you.' };
  const picked: Lane[] = [];
  for (const ref of a.sessions) {
    const x = resolveRef(lanes, ref, laneName);
    if (!x) return noSession(ref, lanes);
    if (!picked.includes(x)) picked.push(x);
  }
  const names = picked.map(laneName).join(', ');
  if (a.mode === 'unlink') {
    const mine = team(l);
    if (picked.some((x) => !mine.includes(x))) return { ok: false, text: 'You can only unlink sessions of your own team.' };
    if (picked.length === 1) for (const x of mine) x !== picked[0] && unlinkPair(x, picked[0]);
    else for (const x of picked) for (const y of picked) x !== y && unlinkPair(x, y);
    for (const x of picked) if (x !== l) recordTeamEvent({ kind: 'unlink', from: l, to: x, summary: picked.length === 1 ? 'Took it out of the team' : `Unlinked ${names}` });
    save();
    push();
    return { ok: true, text: `Unlinked ${names}.` };
  }
  const others = picked.filter((x) => x !== l);
  if (!others.length) return { ok: false, text: 'Name another session to link.' };
  if (a.mode === 'peers' && (picked.length < 2 || picked.length > MAX_PEERS)) return { ok: false, text: `Name 2 to ${MAX_PEERS} sessions to link as peers (your own name counts).` };
  // Peers other than the caller join its team as workers do, so its prompts, Stop all and note reach them.
  const fresh = others.filter((x) => x.orchestratorId !== l.id && !(a.mode === 'peers' && picked.includes(l) && arePeers(l, x)));
  const refusal = () => {
    if (fresh.some((x) => !lanes.includes(x))) return 'One of the sessions was closed.';
    const left = Math.max(0, MAX_WORKERS - workersOf(l).length);
    if ((a.mode === 'worker' || !picked.includes(l)) && fresh.length > left) return `You have room for ${left} more ${left === 1 ? 'session' : 'sessions'} in your team.`;
    if (a.mode === 'peers' && picked.includes(l)) for (const x of picked) for (const y of picked) if (x !== y) { const r = linkRefusal(lanes, x.id, y.id, 'peer', laneName); if (r) return r; }
    return fresh.map((x) => linkRefusal(lanes, l.id, x.id, picked.includes(l) && a.mode === 'peers' ? 'peer' : 'worker', laneName)).find(Boolean);
  };
  let no = refusal();
  if (!no && fresh.length) {
    no = await gate(
      l,
      a.mode === 'worker' ? `Pair ${fresh.map((x) => `"${laneName(x)}"`).join(', ')} as ${fresh.length === 1 ? 'its worker' : 'its workers'}` : `Link ${picked.map((x) => `"${laneName(x)}"`).join(', ')} as peers`,
      { sessions: names, mode: a.mode, reason: a.reason ?? '' },
      a.mode === 'worker' ? `${laneName(l)} wants to message, stop and check ${names} without asking again.` : `${laneName(l)} wants these sessions to work together: they may then message each other without asking, up to ${MAX_PEER_HOPS} times per prompt of yours.`,
    );
    no ??= refusal();
  }
  if (no) return { ok: false, text: no };
  if (a.mode === 'worker' || !picked.includes(l)) for (const x of fresh) x.orchestratorId = l.id;
  for (const x of others) recordTeamEvent({ kind: 'link', from: l, to: x, summary: a.mode === 'worker' ? 'Took it on as a worker' : `Linked ${names} as peers`, detail: a.reason });
  if (a.mode === 'worker') {
    settle(l);
    for (const x of fresh) tell(x, `The session "${laneName(l)}" (${engineWord(l)}) coordinates you from now on${a.reason?.trim() ? ` (${a.reason.trim()})` : ''}: its messages start with [From ${laneName(l)}]. The user can still talk to you.`);
    return { ok: true, text: `${names} ${others.length === 1 ? 'works' : 'work'} for you now: message, stop and check ${others.length === 1 ? 'it' : 'them'} with work_with_session, or watch with watch_session.` };
  }
  linkPeers(laneName(l), picked, a.reason, [l]);
  return { ok: true, text: `Linked ${names} as peers. Each was told about the others; they share the team note and may message each other up to ${MAX_PEER_HOPS} times per user prompt.` };
}

/** team_note. */
export function noteTool(l: Lane, a: Extract<ProjectAsk, { kind: 'note' }>): Reply {
  const o = owner(l);
  const now = o.teamNote ?? '';
  if (a.action === 'read') return { ok: true, text: now || 'The team note is empty.' };
  if (a.action === 'set') {
    if (bossOf(l)) return { ok: false, text: 'Only the orchestrator replaces the note: use append.' };
    const text = a.content ?? '';
    if (text.length > TEAM_NOTE_CAP) return { ok: false, text: `Too long: ${text.length} characters of at most ${TEAM_NOTE_CAP}.` };
    o.teamNote = text.trim() ? text : undefined;
  } else {
    if (!a.content?.trim()) return { ok: false, text: 'append needs content.' };
    const r = appendNote(now, { by: laneName(l), at: new Date(), heading: a.heading, content: a.content });
    if ('error' in r) return { ok: false, text: r.error };
    o.teamNote = r.note;
  }
  recordTeamEvent({ kind: 'note', from: l, to: o === l ? undefined : o, summary: a.action === 'set' ? 'Rewrote the team note' : `Added to the team note${a.heading?.trim() ? `: ${a.heading.trim()}` : ''}`, detail: a.content });
  save();
  push();
  return { ok: true, text: `Saved (${(o.teamNote ?? '').length} of ${TEAM_NOTE_CAP} characters).` };
}

// ---- what the window sees and does

/** The team parts of a session's summary. */
export function teamWire(l: Lane): Pick<LaneSummary, 'orchestratorId' | 'allowOrchestration' | 'peers' | 'watching' | 'watchPaused' | 'teamId' | 'teamNote' | 'teamRole' | 'watchWakes' | 'peerHops'> {
  const named = (ids: Iterable<string>) => {
    const out = [...ids].flatMap((id) => {
      const x = byId(id);
      return x ? [{ id, name: laneName(x) }] : [];
    });
    return out.length ? out : undefined;
  };
  const inTeam = team(l).length > 1;
  return {
    orchestratorId: bossOf(l)?.id,
    allowOrchestration: l.allowOrchestration || undefined,
    peers: named(l.peers ?? []),
    watching: named(l.watches?.keys() ?? []),
    watchPaused: l.watchPaused,
    teamId: inTeam ? owner(l).id : undefined,
    teamNote: l.teamNote,
    teamRole: inTeam ? l.role : undefined,
    watchWakes: l.watchWakes || undefined,
    peerHops: (inTeam && l.peerHops) || undefined,
  };
}
/** A session gone or replaced: links to the old id go, or move to the new one (Undo close, another agent on a blank one). */
export function moveLinks(from: string, to?: Lane) {
  if (to) moveGoals(from, to.id);
  for (const l of lanes) {
    if (l === to) continue;
    if (to && l.orchestratorId === from) l.orchestratorId = to.id;
    if (to && l.peers?.includes(from)) l.peers = l.peers.map((p) => (p === from ? to.id : p));
    if (!to) l.watches?.delete(from);
  }
}

on('setOrchestration', (laneId: string, allow: boolean) => {
  const l = byId(laneId);
  if (!l) return;
  l.allowOrchestration = allow === true || undefined;
  save();
  push();
});
on('setTeamNote', (laneId: string, text: string, base: string) => {
  const l = byId(laneId);
  if (!l || typeof text !== 'string') return;
  const o = owner(l);
  o.teamNote = mergeNote(typeof base === 'string' ? base : '', o.teamNote ?? '', text).trim() || undefined;
  recordTeamEvent({ kind: 'note', to: o, summary: o.teamNote ? 'Edited the team note' : 'Cleared the team note' });
  save();
  push();
});
/** Pair two sessions yourself: b as a's worker, as peers, or a watching b. No box: you clicked it. */
handle('pairSessions', (a: string, b: string, as: 'worker' | 'peer' | 'watch') => {
  const [l, to] = [byId(a), byId(b)];
  if (!l || !to) return 'That session is closed.';
  const no = as === 'watch' ? startWatch(l, to) : linkRefusal(lanes, a, b, as, laneName);
  if (no) notice(no);
  if (no || as === 'watch') return no;
  if (!linked(l, to)) recordTeamEvent({ kind: 'link', to: l, summary: as === 'peer' ? `Paired it with ${laneName(to)}` : `Made ${laneName(to)} its worker` });
  if (as === 'peer') linkPeers('The user', [l, to]);
  else if (to.orchestratorId !== l.id) {
    to.orchestratorId = l.id;
    settle(l);
    tell(to, `The user paired you with the session "${laneName(l)}" (${engineWord(l)}), which coordinates you from now on.`);
    tell(l, `The user paired the session "${laneName(to)}" (${engineWord(to)}) with you as your worker: message, stop, check or inspect it with work_with_session, or watch it with watch_session.`);
  }
  return undefined;
});
on('unpairSessions', (a: string, b: string) => {
  const [l, to] = [byId(a), byId(b)];
  if (!l || !to) return;
  unlinkPair(l, to);
  recordTeamEvent({ kind: 'unlink', to: l, summary: `Unlinked it from ${laneName(to)}` });
  save();
  push();
});
on('unwatchSession', (laneId: string, target: string) => {
  const l = byId(laneId);
  const to = byId(target);
  if (l?.watches?.delete(target) && to) recordTeamEvent({ kind: 'unlink', to: l, summary: `Stopped its watch on ${laneName(to)}` });
  push();
});
/** Resume: its watches and its team's messages start over, as a prompt of yours would do. */
on('resumeWatches', (laneId: string) => {
  const l = byId(laneId);
  if (!l) return;
  humanPrompt(l);
  push();
});
/** Stop all: every turn in the team stops, what agents queued for each other is dropped, and no watch or peer message
 *  starts another until you write again. Sessions that are only watched keep going. */
on('stopTeam', (laneId: string) => {
  const l = byId(laneId);
  if (!l) return;
  for (const x of team(l)) {
    x.watchPaused = true;
    x.peerHops = MAX_PEER_HOPS;
    const queue = x.session.state.queue;
    for (let i = queue.length - 1; i >= 0; i--) if (fromAgent(queue[i])) x.session.unqueue(i);
    x.pendingTurn = undefined;
    // A check still running for it sends nothing back when it is done.
    if (x.verify) x.verify = { ...x.verify, tries: 0, running: false };
    // One waiting for its usage limit to reset would start again by itself.
    x.session.cancelAutoContinue();
    stopTurn(x);
  }
  recordTeamEvent({ kind: 'stop', to: owner(l), summary: 'Stopped the whole team', tone: 'warn' });
  push();
});
/** Send to: a reply of one session as a message in another; watch: then wake this one when that one is done. */
handle('sendToSession', (from: string, toId: string, text: string, watch?: boolean) => {
  const [l, to] = [byId(from), byId(toId)];
  if (!l || !to || l === to || typeof text !== 'string' || !text.trim()) return 'That session is closed.';
  if (to.session.state.follow) return 'That session is read-only while it runs in the terminal.';
  humanPrompt(to);
  humanPrompt(l);
  const no = watch ? startWatch(l, to) : undefined;
  markPending(to);
  void to.session.send(fromLine(laneName(l), text), { queue: true });
  recordTeamEvent({ kind: 'message', from: l, to, summary: text, detail: text });
  push();
  notice(`Sent to ${laneName(to)}${no ? `, not watching: ${no}` : watch ? ', watching it' : ''}`);
  return undefined;
});
