// Cross-engine orchestration (ADR 0032, docs/systems/orchestration.md): the tools that let any session (Claude, Codex
// or Antigravity) consult another agent read-only (consult_agent). Every engine reaches them the same way, through the
// app's MCP server (walkServer; over the localhost bridge for Codex and Antigravity), so the rules live here, in main.
import { askOpinion, consultPrompt, type OpinionBy } from '../core/opinion';
import { CONSULT_AGENT, engineLabel, WAIT_SESSIONS } from '../core/tools';
import type { ProjectAsk } from '../core/walkthrough';
import { APP_NAME } from '../core/app';
import { isAbsolute } from 'node:path';
import { capDiff, cleanFiles, HOPS_SPENT, lastReply, PENDING_TURN_MS, type Peer, recentErrors, turnsText, waitProgress, resolveRef, shouldVerify, fromLine, inspectText, MAX_WORKERS, ORCH_ASK, VERIFY_TRIES, verifyFailed, waitOver, waitSeconds, type WaitState, workerBrief } from '../core/orchestration';
import { readSetup, recordRun, runCheck } from './projectsetup';
import type { State } from '../core/state';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { CODEX_ID } from './codexAccount';
import { AGY_ID } from './agyAccount';
import { createWorktree, gitErr, repoOf } from './worktrees';
import { gitWrite } from './ipc-worktrees';
import { listAccounts } from './accounts';
import { addLane, askSession, repoRootOf, DEMO, engineOf, gitRun, type Lane, laneName, lanes, push, refreshGit, SNAPSHOT, statusOf, summary } from './index';
import { gitAt } from './ipc-files';
import { claudeAccountFor, claudeEnvFor } from './ipc-review';
import { projectCheckRun } from './agenttools';
import { enlist, goalAround, goalMessaged, goalOf, recordWorkerInspected, spawnRefusal, workKey } from './goals';
import { commitsOf, editedIn, hopsSpent, linked, linkPeers, recordTeamEvent, spendHop, startWatch, stopTurn, team, watchEvent } from './team';

type Reply = { ok: boolean; text: string };

/** A session an agent names: spawn_agent's session_id, or a close match of its name. */
export const resolveSession = (pool: Lane[], ref: string) => resolveRef(pool, ref, laneName);

/** A message was just typed into x: until its turn visibly starts, wait_for_sessions counts it as running. */
export const markPending = (x: Lane) => (x.pendingTurn = Date.now());

/** The agent's name for an engine id ('codex' -> 'Codex'). */
export const agentName = (e: OpinionBy) => engineLabel(e);

/** Whether an agent can be used at all: Claude needs a saved account, Codex and Antigravity their sign-in. */
export function signedIn(e: OpinionBy): boolean {
  const acc = listAccounts();
  return e === 'claude' ? acc.accounts.length > 0 : e === 'codex' ? !!acc.codex : !!acc.agy;
}

/**
 * An abort signal for a long tool call on `l`: fires when the session's turn ends (Esc, an error) or it is closed,
 * so a consult or a wait never outlives the call that asked for it.
 */
export function callSignal(l: Lane): { signal: AbortSignal; done: () => void } {
  const ctl = new AbortController();
  const check = () => {
    if (!lanes.includes(l) || !l.session.state.busy) ctl.abort();
  };
  const off = l.session.subscribe(check);
  return { signal: ctl.signal, done: off };
}

const DEMO_CONSULT =
  'Sound overall. Two things first:\n\n- `retarget()` keeps the old project when the folder moves (src/main/ipc-start.ts); pass the new one.\n- The cap check runs after the spawn, so a fifth worker starts before the message: check first.';

/** consult_agent: one read-only turn on the named agent in this session's folder; its progress shows under the call. */
export async function consult(l: Lane, a: Extract<ProjectAsk, { kind: 'consult' }>): Promise<Reply> {
  const by = a.agent;
  if (!['claude', 'codex', 'antigravity'].includes(by)) return { ok: false, text: `Unknown agent "${by}": use claude, codex or antigravity.` };
  if (!a.question.trim()) return { ok: false, text: 'Ask a question: the goal, the constraints, your hypothesis, what to check.' };
  const name = agentName(by);
  if (DEMO || SNAPSHOT) return { ok: true, text: `${name} answered (demo run):\n\n${DEMO_CONSULT}` };
  if (!signedIn(by)) return { ok: false, text: `${name} is not signed in in ${APP_NAME} (Settings > Accounts). Consult another agent, or tell the user.` };
  const env = by === 'claude' ? claudeEnvFor(l) : undefined;
  if (by === 'claude' && !env) return { ok: false, text: 'No Claude account has room right now. Consult Codex or Antigravity instead.' };
  const author = `${engineLabel(engineOf(l) ?? 'claude')} (in the session "${laneName(l)}")`;
  const { signal, done } = callSignal(l);
  try {
    const r = await askOpinion(by, l.meta.cwd, consultPrompt(a.question, author, cleanFiles(a.files)), {
      signal,
      env,
      model: a.model?.trim() || undefined,
      clientName: APP_NAME,
      onProgress: (line) => l.session.callProgress(CONSULT_AGENT, `${name} · ${line}`.slice(0, 160)),
    });
    if (signal.aborted) return { ok: false, text: 'Cancelled: the turn ended.' };
    if (r.error || !r.text?.trim()) return { ok: false, text: `${name} could not answer: ${r.error ?? 'no reply'}` };
    const meta = [r.model, r.ms ? `${Math.round(r.ms / 1000)}s` : ''].filter(Boolean).join(', ');
    return { ok: true, text: `${name} answered${meta ? ` (${meta})` : ''}. It read the code but did not see your conversation; weigh it, do not just follow it.\n\n${r.text.trim()}` };
  } finally {
    done();
  }
}

/**
 * The host's own permission box for orchestration (ADR 0032), the same on every engine: Allow once, Allow
 * orchestration in this session (no more asks), or No with a reason. Undefined = allowed; else why not.
 */
export function gate(l: Lane, summary: string, input: Record<string, unknown>, reason: string): Promise<string | undefined> {
  // One box at a time per session: parallel spawns queue here, and each looks at allowOrchestration again when its
  // turn comes, so 'Allow orchestration in this session' on the first lets the rest through without asking.
  const ask = () => askGate(l, summary, input, reason);
  const next = (l.gateChain ?? Promise.resolve()).then(ask, ask);
  l.gateChain = next.then(
    () => {},
    () => {},
  );
  return next;
}
async function askGate(l: Lane, summary: string, input: Record<string, unknown>, reason: string): Promise<string | undefined> {
  if (l.allowOrchestration) return undefined;
  if (!lanes.includes(l)) return 'Your session was closed.';
  const d = await l.session.hostAsk(ORCH_ASK, summary, input, reason);
  if (d.behavior === 'allow') {
    if (d.always) l.allowOrchestration = true;
    return undefined;
  }
  if (d.behavior !== 'deny') return 'The user did not allow it.';
  return d.message?.trim() && d.typed ? `The user said no: ${d.message.trim()}` : 'The user said no. Do not retry; ask them or carry on without it.';
}

/** work_with_session: inspect, ask, message, stop or check another open session (any engine), by id or a close match of its name. */
export async function workWith(l: Lane, a: Extract<ProjectAsk, { kind: 'work' }>): Promise<Reply> {
  const others = lanes.filter((x) => x !== l);
  const to = resolveSession(others, a.session);
  if (!to) return { ok: false, text: `No open session called "${a.session}". Open sessions: ${others.map((x) => laneName(x)).join(', ') || 'none'}.` };
  const name = laneName(to);
  if (a.action === 'ask') {
    if (!a.message?.trim()) return { ok: false, text: 'ask needs message: the question, self-contained.' };
    return askSession(l, name, a.message);
  }
  if (a.action === 'message') {
    const text = a.message?.trim();
    if (!text) return { ok: false, text: 'message needs message: what to type into it.' };
    // Its own worker: free. A peer, or anyone once you allowed orchestration: counted, so two agents never talk forever.
    // A message you approve in the box is yours, and is not counted.
    const own = to.orchestratorId === l.id;
    const counted = !own && (linked(l, to) || !!l.allowOrchestration);
    if (!own && !counted) {
      const no = await gate(l, `Message "${name}"${a.watch ? ' and watch it' : ''}`, { session: name, message: text }, `${laneName(l)} wants to type this into the session "${name}" as its next message${a.watch ? ', and to be woken when it finishes, fails or needs you' : ''}.`);
      if (no) return { ok: false, text: no };
    }
    if (!lanes.includes(to)) return { ok: false, text: `${name} was closed.` };
    if (counted && !spendHop(l, to)) {
      hopsSpent(l, to);
      return { ok: false, text: HOPS_SPENT };
    }
    const unwatched = a.watch ? (l.orchestratorId ? 'Workers cannot watch sessions.' : startWatch(l, to)) : undefined;
    const queued = to.session.state.busy;
    markPending(to);
    void to.session.send(fromLine(laneName(l), text), { queue: true });
    recordTeamEvent({ kind: 'message', from: l, to, summary: text, detail: text });
    const warning = goalMessaged(l, to);
    push();
    return { ok: true, text: JSON.stringify({ ...(warning ? { warning } : {}), delivered: true, targetStatus: statusOf(to), queued, ...(a.watch ? { watching: !unwatched, ...(unwatched ? { why: unwatched } : {}) } : {}) }) };
  }
  if (a.action === 'stop') {
    if (!linked(l, to)) {
      const no = await gate(l, `Stop "${name}"`, { session: name }, `${laneName(l)} wants to interrupt the session "${name}".`);
      if (no) return { ok: false, text: no };
      if (!lanes.includes(to)) return { ok: false, text: `${name} was closed.` };
    }
    const busy = to.session.state.busy;
    stopTurn(to);
    // The agent settles its turn a moment later.
    for (let i = 0; busy && i < 20 && lanes.includes(to) && to.session.state.busy; i++) await new Promise((r) => setTimeout(r, 100));
    return { ok: true, text: JSON.stringify({ stopped: busy, status: lanes.includes(to) ? statusOf(to) : 'closed' }) };
  }
  if (a.action === 'check') {
    const root = repoRootOf(to);
    const cmd = root && readSetup(root).check;
    if (!root || !cmd) return { ok: false, text: `${name}'s project has no check set ("check" in the repo's .claude/project.json).` };
    if (!linked(l, to) && repoRootOf(l) !== root) {
      const no = await gate(l, `Run ${cmd} in "${name}"`, { session: name, command: cmd, folder: to.meta.cwd }, `${laneName(l)} wants to run the check of another project, in the folder of "${name}".`);
      if (no) return { ok: false, text: no };
    }
    if (DEMO || SNAPSHOT) return { ok: true, text: JSON.stringify({ ok: true, code: 0, ms: 4200, output: 'demo run: nothing ran' }) };
    const r = await projectCheckRun(to, root, cmd);
    if (!r) return { ok: false, text: 'The check is already running for this project; try again in a minute.' };
    return { ok: true, text: JSON.stringify({ ok: r.ok, code: r.code, ms: r.ms, output: r.tail.slice(-3000) }) };
  }
  // Noted before the diff is read: an edit made meanwhile has to be looked at again.
  if (a.includeDiff !== false) await recordWorkerInspected(l, to);
  return { ok: true, text: await inspect(to, a.includeDiff !== false, a.turns) };
}

/** What inspect says about a session: engine, folder, git, state, its last reply (or turns), commits, and its diff
 *  (capped): what is uncommitted, or the latest commit's when nothing is. */
export async function inspect(to: Lane, withDiff: boolean, turns = 1): Promise<string> {
  const s = to.session.state;
  const sum = summary(to);
  let stat: string | undefined;
  let diff: string | undefined;
  const wt = to.meta.worktree;
  let sinceBase = false;
  let headDiff = false;
  const commits = await commitsOf(to, 3);
  if (to.meta.branch !== undefined || wt) {
    const git = gitAt(to.meta.cwd);
    // A worker commits when it is done (workerBrief), so a worktree is diffed from where its branch left `into`:
    // its commits and anything still uncommitted. Elsewhere, the uncommitted edits.
    const mb = wt ? (await git(['merge-base', wt.into, 'HEAD']).catch(() => '')).trim() : '';
    sinceBase = !!mb;
    const from = mb || 'HEAD';
    stat = (await git(['diff', from, '--stat']).catch(() => '')).trim() || undefined;
    if (withDiff && stat) diff = capDiff(await git(['diff', from]).catch(() => '')) || undefined;
    if (!stat && !wt && commits.length) {
      // All committed on its branch: show the latest commit, or there would be nothing to review.
      headDiff = true;
      stat = (await git(['show', '--no-color', '--format=', '--stat', 'HEAD']).catch(() => '')).trim() || undefined;
      if (withDiff) diff = capDiff((await git(['show', '--no-color', '--format=', '--patch', 'HEAD']).catch(() => '')).trim()) || undefined;
    }
  }
  return inspectText({
    name: laneName(to),
    id: to.id,
    engine: engineLabel(engineOf(to) ?? 'claude'),
    folder: to.meta.cwd,
    status: sum.status,
    branch: to.meta.branch,
    worktree: wt ? { branch: wt.branch, into: wt.into, ahead: wt.ahead, behind: wt.behind } : undefined,
    sinceBase,
    now: sum.now,
    last: lastReply(s.entries),
    turns: turns > 1 ? turnsText(s.entries, turns) : undefined,
    errors: recentErrors(s.entries),
    files: editedIn(to, 20),
    commits,
    headDiff,
    stat,
    diff,
  });
}

/** A session's open workers (spawn_agent), in the order they were started. */
export const workersOf = (l: Lane) => lanes.filter((x) => x.orchestratorId === l.id);

const ENGINES = ['claude', 'codex', 'antigravity'] as const;

/** spawn_agent: a worker on any engine, in its own worktree by default, briefed and started; returns at once. */
export async function spawn(l: Lane, a: Extract<ProjectAsk, { kind: 'spawn' }>): Promise<Reply> {
  if (l.orchestratorId) return { ok: false, text: 'Workers cannot start workers. Do the work yourself, or tell the session that started you.' };
  if (!ENGINES.includes(a.engine)) return { ok: false, text: `Unknown engine "${a.engine}": use claude, codex or antigravity.` };
  if (!a.task?.trim()) return { ok: false, text: 'task is empty: give the worker a self-contained task.' };
  const early = spawnRefusal(l);
  if (early) return { ok: false, text: early };
  const open = workersOf(l);
  if (open.length >= MAX_WORKERS) return { ok: false, text: `You already have ${open.length} open workers (${open.map(laneName).join(', ')}), the most allowed. Wait for them, or ask the user to merge or close one.` };
  const engine = agentName(a.engine);
  if (!signedIn(a.engine)) return { ok: false, text: `${engine} is not signed in in ${APP_NAME}. Use another engine, or tell the user.` };
  const accountId = a.engine === 'codex' ? CODEX_ID : a.engine === 'antigravity' ? AGY_ID : claudeAccountFor(l);
  if (!accountId) return { ok: false, text: 'No Claude account has room right now. Use Codex or Antigravity.' };
  const base = l.meta.worktree?.repo ?? l.meta.root;
  const folder = a.folder?.trim() ? resolve(base, a.folder.trim()) : base;
  if (!existsSync(folder)) return { ok: false, text: `No folder ${folder}.` };
  const repo = await repoOf(gitRun, folder).catch(() => undefined);
  const inTree = a.worktree !== false && !!repo;
  // Who it works with: open sessions of this team, or ones the box below lets into it.
  const peers: Lane[] = [];
  const noPeer: string[] = [];
  for (const ref of a.peers ?? []) {
    const x = resolveSession(lanes, ref);
    if (x && (x === l || x.orchestratorId === l.id)) peers.includes(x) || peers.push(x);
    else noPeer.push(ref);
  }
  const role = a.role?.trim().slice(0, 80) || undefined;
  const name = a.name?.trim() || a.task.trim().split('\n')[0].replace(/\s+/g, ' ').slice(0, 34);
  const no = await gate(
    l,
    `Start ${engine} worker "${name}"${inTree ? ' in a new worktree' : ` in ${folder}`}`,
    { engine, name, folder, worktree: inTree, ...(role ? { role } : {}), ...(peers.length ? { peers: peers.map(laneName).join(', ') } : {}), task: a.task.trim() },
    `${laneName(l)} wants to start a new ${engine} session to work on this task${inTree ? ' in its own git worktree' : ''}.`,
  );
  if (no) return { ok: false, text: no };
  if (!lanes.includes(l)) return { ok: false, text: 'Your session was closed.' };
  if (workersOf(l).length >= MAX_WORKERS) return { ok: false, text: `You already have ${MAX_WORKERS} open workers.` };
  if (DEMO || SNAPSHOT) return { ok: true, text: JSON.stringify({ session_id: 'demo', name, engine: a.engine, folder, branch: inTree ? `wt/${name}` : undefined, worktree: inTree, note: 'demo run: no session started' }) };
  let cwd = folder;
  let wt: { path: string; branch: string } | undefined;
  if (inTree) {
    try {
      wt = await createWorktree(gitWrite, repo!);
      cwd = wt.path;
    } catch (e) {
      return { ok: false, text: `Could not make a worktree: ${gitErr(e)}. Try worktree: false.` };
    }
  }
  const at = lanes.indexOf(l) + 1 + workersOf(l).length;
  const w = addLane(cwd, { name: a.name?.trim() || undefined, autoName: name, focus: false, accountId, at, projectId: l.projectId, orchestratorId: l.id });
  w.role = role;
  if (a.model?.trim()) w.session.setModel(a.model.trim());
  if (a.effort) w.session.setEffort(a.effort as State['effort']);
  // Under a goal, in a worktree of its own: it runs its own checks without a box nobody is there to answer. Codex has no
  // auto mode; its accept edits runs commands in Codex's sandbox without asking.
  const alone = goalOf(l)?.status === 'active' && !!wt && a.engine !== 'codex';
  w.session.setPermissionMode((a.mode as State['mode']) || (alone ? 'auto' : 'acceptEdits'));
  await refreshGit(w).catch(() => {});
  const into = w.meta.worktree?.into ?? 'main';
  markPending(w);
  // The brief first: a peer told about it may write to it at once.
  const intro: Peer[] = peers.map((x) => ({ name: laneName(x), engine: engineLabel(engineOf(x) ?? 'claude'), branch: x.meta.worktree?.branch ?? x.meta.branch, role: x.role }));
  void w.session.send(workerBrief({ role, peers: intro, orchestrator: laneName(l), engine: engineLabel(engineOf(l) ?? 'claude'), worktree: wt ? { branch: wt.branch, into } : undefined, folder: cwd, task: a.task }));
  if (peers.length) linkPeers(laneName(l), [...peers.filter((x) => lanes.includes(x)), w], undefined, [l, w]);
  recordTeamEvent({ kind: 'spawn', from: l, to: w, summary: role ? `Started it as ${role}` : 'Started it as a worker', detail: a.task });
  const goal = enlist(l, w);
  const watch = a.watch || goal;
  const unwatched = a.watch && !goal ? startWatch(l, w) : undefined;
  push();
  return { ok: true, text: JSON.stringify({ session_id: w.id, name: laneName(w), engine: a.engine, folder: cwd, branch: wt?.branch ?? w.meta.branch, worktree: !!wt, ...(watch ? { watching: !unwatched } : {}), ...(noPeer.length ? { peers_not_linked: noPeer, hint: 'Peers must be you or your own workers: link others with link_sessions.' } : {}) }) };
}

/** Where a session stands for wait_for_sessions: done once it has had a turn and is not busy or asking. */
function waitState(x: Lane): WaitState {
  if (!lanes.includes(x)) return 'done';
  if (x.pendingTurn && Date.now() - x.pendingTurn < PENDING_TURN_MS) return 'running';
  const s = x.session.state;
  if (s.pending) return 'waiting';
  if (s.busy || x.verify?.running || !s.entries.some((e) => e.kind === 'user')) return 'running';
  return 'done';
}

/** What a finished session reports back. */
async function report(x: Lane) {
  const closed = !lanes.includes(x);
  if (!closed && x.meta.worktree) await refreshGit(x).catch(() => {});
  // What it hands over is for the Lead to review, as after a watch.
  if (!closed && x.orchestratorId && goalAround(x)) x.review = 'open';
  const s = x.session.state;
  const [commit] = closed ? [] : await commitsOf(x, 1);
  const base = x.meta.cwd.toLowerCase();
  return {
    id: x.id,
    name: laneName(x),
    engine: engineOf(x) ?? 'claude',
    status: closed ? 'closed' : statusOf(x),
    summary: lastReply(s.entries, 2500),
    check: x.checked && { command: x.checked.cmd, passed: x.checked.ok },
    latest_commit: commit && `${commit.hash} \u00b7 ${commit.subject}`,
    files_changed: s.touched.map((p) => (isAbsolute(p) && p.toLowerCase().startsWith(base) ? p.slice(base.length + 1) : p).replace(/\\/g, '/')).slice(-30),
    branch: x.meta.worktree?.branch ?? x.meta.branch,
    ahead: x.meta.worktree?.ahead,
    error: statusOf(x) === 'error' ? 'stopped with an error' : undefined,
  };
}

/** wait_for_sessions: event-driven (each session's own updates), cancelled with the turn, capped at 300 s. */
export async function waitFor(l: Lane, a: Extract<ProjectAsk, { kind: 'wait' }>): Promise<Reply> {
  const pool = lanes.filter((x) => x !== l);
  const picked: Lane[] = [];
  const missing: string[] = [];
  for (const n of a.sessions) {
    const x = resolveSession(pool, n);
    if (!x) missing.push(n);
    else if (!picked.includes(x)) picked.push(x);
  }
  if (!picked.length) return { ok: false, text: `No open session matches ${missing.join(', ')}. Use the sessions tool for names and ids.` };
  const mode = a.mode === 'any' ? 'any' : 'all';
  const secs = waitSeconds(a.timeoutSeconds);
  const { signal, done } = callSignal(l);
  // A watch on one of these stays quiet meanwhile: the wait brings the same news.
  l.waitingOn = new Set([...(l.waitingOn ?? []), ...picked.map((x) => x.id)]);
  const progress = () =>
    l.session.callProgress(WAIT_SESSIONS, waitProgress(picked.map((x) => ({ name: laneName(x), state: waitState(x), now: lanes.includes(x) ? summary(x).now : undefined, ms: x.session.state.startedAt ? Date.now() - x.session.state.startedAt : undefined }))));
  const timedOut = await new Promise<boolean>((res) => {
    const offs: (() => void)[] = [];
    const finish = (t: boolean) => {
      clearTimeout(timer);
      for (const off of offs) off();
      signal.removeEventListener('abort', onAbort);
      res(t);
    };
    const check = () => {
      if (waitOver(picked.map(waitState), mode)) finish(false);
      else progress();
    };
    const onAbort = () => finish(false);
    const timer = setTimeout(() => finish(true), secs * 1000);
    signal.addEventListener('abort', onAbort);
    for (const x of picked) offs.push(x.session.subscribe(check));
    // A closed session sends no more updates, and the clock moves on: look every 2 s too.
    const tick = setInterval(check, 2000);
    offs.push(() => clearInterval(tick));
    check();
  });
  done();
  // A turn's end is told to watches in the same update that ends the wait, maybe just after it.
  setTimeout(() => picked.forEach((x) => l.waitingOn?.delete(x.id)), 500);
  if (signal.aborted) return { ok: false, text: 'Cancelled: the turn ended.' };
  const states = picked.map((x) => [x, waitState(x)] as const);
  const completed = await Promise.all(states.filter(([, s]) => s === 'done').map(([x]) => report(x)));
  return {
    ok: true,
    text: JSON.stringify({
      timed_out: timedOut,
      completed,
      still_running: states.filter(([, s]) => s === 'running').map(([x]) => ({ id: x.id, name: laneName(x), now: summary(x).now })),
      waiting_on_user: states.filter(([, s]) => s === 'waiting').map(([x]) => ({ id: x.id, name: laneName(x), asks: x.session.state.pending?.summary })),
      ...(missing.length ? { not_found: missing } : {}),
    }),
  };
}

/** Whether this finished turn starts the check: then who watches the session hears of it once the check is over. */
export function willVerify(l: Lane): boolean {
  const v = l.verify;
  const s = l.session.state;
  if (!v || DEMO || SNAPSHOT || s.turnError || s.pending || s.follow || l.stopped) return false;
  if (!v.running && !v.always && !shouldVerify(v, s.touched.length)) return false; // nothing edited this turn, and no failed check being fixed
  return !!readSetup(repoRootOf(l) ?? l.meta.root).check;
}
/**
 * Verify before done (opt-in per session, Session menu; on for a goal's workers): after a turn that edited files, the
 * project's check runs; a failure goes back to the agent up to VERIFY_TRIES times, then the user is told. Whoever watches
 * the session is woken when it passed or the tries are spent, not before. Nothing runs in demo runs.
 */
export async function verifyAfterTurn(l: Lane) {
  const v = l.verify;
  const s = l.session.state;
  if (!v || v.running) return; // the running one looks again at its end
  if (!willVerify(l)) {
    if (!DEMO && !SNAPSHOT && !s.turnError && !s.pending && !s.follow && !l.stopped && shouldVerify(v, s.touched.length)) {
      v.seen = s.touched.length;
      l.session.note('Verify before done: this project has no check ("check" in .claude/project.json), so nothing ran.');
    }
    return;
  }
  v.seen = s.touched.length;
  const root = repoRootOf(l) ?? l.meta.root;
  const cmd = readSetup(root).check!;
  const turn = l.finishedAt;
  const tell = () => watchEvent(l, 'done', `turn:${l.finishedAt}`);
  let again = false;
  v.running = true;
  push();
  try {
    const work = v.always || goalAround(l) ? await workKey(l) : undefined;
    // A turn that changed nothing since the last green check (an answer, a question) has nothing to check.
    if (v.always && work && ((l.meta.worktree && !work.changed) || (l.checked?.ok && l.checked.key === work.key && l.checked.cmd === cmd))) {
      if (l.finishedAt === turn && !s.busy) tell();
      else again = !s.busy;
      return;
    }
    l.session.note(`Verify before done: running ${cmd}`);
    const r = await runCheck(l.meta.cwd, cmd, 20 * 60_000);
    recordRun(root, { at: r.at, ok: r.ok, ms: r.ms, code: r.code, tail: r.tail });
    if (!lanes.includes(l) || l.verify !== v) return;
    // It went on meanwhile: this result is of older code, and the newer turn is checked instead.
    if (s.busy || l.finishedAt !== turn) {
      v.seen = -1;
      again = !s.busy;
      return;
    }
    if (work) l.checked = { key: work.key, cmd, ok: r.ok, at: r.at, ms: r.ms };
    if (r.ok) {
      v.tries = 0;
      l.session.note(`Verify before done: ${cmd} passed in ${Math.round(r.ms / 1000)}s.`);
      return tell();
    }
    if (v.tries >= VERIFY_TRIES) {
      v.tries = 0;
      l.session.note(`Verify before done: ${cmd} still fails after ${VERIFY_TRIES} tries; over to ${v.always ? 'the session that leads the goal' : 'you'}.`);
      return tell();
    }
    v.tries++;
    markPending(l);
    void l.session.send(verifyFailed(cmd, r.code, r.tail, v.tries));
  } finally {
    v.running = false;
    push();
    if (again && l.verify === v) void verifyAfterTurn(l);
  }
}
