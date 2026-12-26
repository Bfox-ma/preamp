/**
 * Goals (docs/systems/orchestration.md, Goals): the goals you set, kept in goals.json; the Lead's four tools; the facts
 * its sign-off is judged by (the check on the final code, clean worktrees, branches that merge, what it looked at);
 * and your answers. The rules and the words are src/core/goal.ts.
 */
import { app } from 'electron';
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { APP_NAME } from '../core/app';
import {
  addReview, countRound, type CompletionCheck, type Goal, type GoalBranch, GOAL_TAG, goalBriefText, type GoalInput, goalReviewWakeNote, goalStateHeader, newGoal, roundCapText, validateCompletion, withCriteria,
} from '../core/goal';
import { fromAgent, PENDING_TURN_MS, resolveRef } from '../core/orchestration';
import type { ProjectAsk } from '../core/walkthrough';
import { projectCheckRun } from './agenttools';
import { execOff } from './exec';
import { alertGoal, byId, DEMO, GIT_ENV, type Lane, laneName, lanes, push, refreshGit, repoRootOf, save, SNAPSHOT, statusOf } from './index';
import { handle, on } from './ipc';
import { markPending } from './orchestrate';
import { laterWriter } from './laterwriter';
import { readSetup } from './projectsetup';
import { humanPrompt, recordTeamEvent, startWatch } from './team';
import { gitErr } from './worktrees';

type Reply = { ok: boolean; text: string };
let goals: Goal[] = [];

// ---- kept across restarts, in this run's session ids

const store = () => join(app.getPath('userData'), 'goals.json');
export const goalsWriter = laterWriter(store, () => JSON.stringify(goals.filter((g) => byId(g.leadId)), null, 2), 300);
function changed(g?: Goal) {
  if (g) g.updatedAt = Date.now();
  if (!DEMO && !SNAPSHOT) goalsWriter.schedule();
  push();
}
/** Last run's goals, their sessions by this run's ids (`now`); one whose Lead is gone is dropped. */
export function restoreGoals(now: ReadonlyMap<string, string>) {
  if (DEMO || SNAPSHOT) return;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(store(), 'utf8'));
  } catch {
    return;
  }
  goals = (Array.isArray(raw) ? (raw as Goal[]) : []).flatMap((g) => {
    const leadId = g && now.get(g.leadId);
    if (!leadId || typeof g.objective !== 'string' || !Array.isArray(g.criteria) || !Array.isArray(g.reviews)) return [];
    return [{ ...g, leadId, deliverable: g.deliverable && { ...g.deliverable, branches: g.deliverable.branches.map((b) => ({ ...b, laneId: now.get(b.laneId) ?? '' })) } }];
  });
  changed();
}
/** A session replaced by another (Undo close, another agent on a blank one): its goal and its branches go along. */
export function moveGoals(from: string, to: string) {
  for (const g of goals) {
    if (g.leadId === from) g.leadId = to;
    for (const b of g.deliverable?.branches ?? []) if (b.laneId === from) b.laneId = to;
  }
  changed();
}
/** Demo runs show goals without starting anything. */
export const seedGoals = (list: Goal[]) => void (goals = list);

export const goalsWire = () => {
  const open = goals.filter((g) => g.status !== 'abandoned' && byId(g.leadId));
  return open.length ? open : undefined;
};
/** The goal a session leads. */
export const goalOf = (l: Lane) => goals.find((g) => g.leadId === l.id && g.status !== 'abandoned');
const bossOf = (l: Lane) => (l.orchestratorId ? byId(l.orchestratorId) : undefined);
/** The goal a session is part of, as its Lead or one of its workers. */
export const goalAround = (l: Lane) => goalOf(l) ?? (bossOf(l) && goalOf(bossOf(l)!));
const workersOf = (l: Lane) => lanes.filter((x) => x.orchestratorId === l.id);
const setupOf = (g: Goal) => readSetup(g.root);
const standardsOf = (g: Goal) => setupOf(g).standards ?? [];
/** The check this goal is held to. */
const checkOf = (g: Goal) => (g.requireCheck ? setupOf(g).check : undefined);

// ---- what a session's code is right now

const git = (cwd: string, args: string[]) => execOff('git', args, { cwd, env: GIT_ENV, timeout: 60_000, maxBuffer: 256 * 1024 * 1024 });
/**
 * A fingerprint of a session's work: its worktree against where the branch began (so a commit alone changes nothing),
 * or, in a shared folder, HEAD and what is not committed. The same key: the same code that was checked or looked at.
 */
export async function workKey(l: Lane): Promise<{ key: string; changed: boolean }> {
  const cwd = l.meta.cwd;
  const wt = l.meta.worktree;
  try {
    const head = (await git(cwd, ['rev-parse', 'HEAD'])).trim();
    const base = wt ? (await git(cwd, ['merge-base', wt.into, 'HEAD'])).trim() : head;
    const [diff, others] = await Promise.all([git(cwd, ['diff', '--no-ext-diff', '--no-textconv', '--binary', base]), git(cwd, ['ls-files', '--others', '--exclude-standard', '-z'])]);
    const h = createHash('sha1').update(base).update(diff);
    for (const f of others.split('\0').filter(Boolean)) {
      try {
        const s = statSync(resolve(cwd, f));
        h.update(`${f}\0${s.size}\0${s.mtimeMs}\0`);
      } catch {
        h.update(f);
      }
    }
    return { key: h.digest('hex'), changed: !!diff || !!others || (!wt && l.session.state.touched.length > 0) };
  } catch {
    // Not a git folder: its last turn is all there is to go by.
    return { key: `turn:${l.finishedAt ?? 0}`, changed: l.session.state.touched.length > 0 };
  }
}
/** What a look at a worker's changes is good for: its worktree as it is, or, in a folder others write to too, its last turn. */
const seenKey = async (w: Lane) => (w.meta.worktree ? await workKey(w) : { key: `turn:${w.finishedAt ?? 0}`, changed: w.session.state.touched.length > 0 });
/** The Lead looked at a worker's changes as they are now. */
export async function recordWorkerInspected(lead: Lane, w: Lane) {
  if (w.orchestratorId !== lead.id || !goalOf(lead)) return;
  w.inspectedKey = (await seenKey(w)).key;
}
/** Or read its files itself, in its folder, since its last turn ended. */
function readItsFiles(lead: Lane, w: Lane): boolean {
  const dir = basename(w.meta.cwd).toLowerCase();
  if (!w.meta.worktree || !w.finishedAt) return false;
  for (const e of lead.session.state.entries.slice(-400))
    if (e.kind === 'tools') for (const c of e.calls) if (c.status === 'ok' && c.at.getTime() > w.finishedAt && `${c.arg ?? ''} ${c.summary ?? ''}`.toLowerCase().includes(dir)) return true;
  return false;
}

// ---- the team under a goal

const isBusy = (w: Lane) => statusOf(w) === 'working' || statusOf(w) === 'waiting' || !!w.verify?.running || (!!w.pendingTurn && Date.now() - w.pendingTurn < PENDING_TURN_MS);
/** Something is still going on that will wake the Lead. */
export const teamBusy = (lead: Lane) => lead.session.state.busy || lead.session.state.queue.length > 0 || (!lead.watchPaused && workersOf(lead).some(isBusy));
/** A worker of an active goal: its check runs before the Lead hears of a finished turn, and the Lead is woken by it. */
export function enlist(lead: Lane, w: Lane): boolean {
  const g = goalOf(lead);
  if (!g || g.status !== 'active') return false;
  if (checkOf(g) && !w.verify) w.verify = { tries: 0, seen: 0, always: true };
  return !!lead.watches?.has(w.id) || !startWatch(lead, w);
}
/** The goal is over: what it switched on goes off again. */
function disband(g: Goal) {
  const lead = byId(g.leadId);
  if (!lead) return;
  for (const w of workersOf(lead)) if (w.verify?.always) w.verify = undefined;
  if (g.grantedOrchestration) lead.allowOrchestration = g.grantedOrchestration = undefined;
  save();
}
/** Why the Lead may not start workers yet. */
export function spawnRefusal(l: Lane): string | undefined {
  const g = goalOf(l);
  if (!g) return undefined;
  if (g.status === 'escalated') return 'You asked the user a question and it is not answered yet: end your turn.';
  if (g.status === 'waiting_plan') return 'The plan waits for approval: end your turn, you hear when it is approved.';
  if (g.status === 'active' && g.planGate && !g.planApproved) return 'This goal wants its plan approved first: call propose_goal_plan.';
  return undefined;
}
const teamNow = (lead: Lane) =>
  workersOf(lead)
    .map((w) => `- ${laneName(w)}: ${statusOf(w)}${w.meta.worktree?.ahead ? `, ${w.meta.worktree.ahead} commits ahead` : ''}${w.checked ? `, check ${w.checked.ok ? 'passed' : 'failed'}` : ''}`)
    .join('\n');
/** What goes with a message that wakes the Lead: the goal as it stands, and how to review a worker that just finished. */
export function goalWakeBlock(l: Lane, finished?: Lane): string {
  const g = goalOf(l);
  if (!g || g.status !== 'active') return '';
  const mine = finished?.orchestratorId === l.id ? finished : undefined;
  if (mine) mine.review = 'open';
  const c = mine?.checked;
  return `\n\n${goalStateHeader(g, { standards: standardsOf(g), check: c && { cmd: c.cmd, ok: c.ok, at: c.at } })}${mine ? `\n${goalReviewWakeNote(g, laneName(mine), standardsOf(g))}` : ''}`;
}
/** The Lead sent a worker back with a message: a revision round, once per turn it reviewed. The warning at the cap. */
export function goalMessaged(l: Lane, to: Lane): string | undefined {
  const g = goalOf(l);
  if (!g || g.status !== 'active' || to.orchestratorId !== l.id) return undefined;
  const r = countRound(to.review, 'message');
  to.review = r.next;
  if (!r.counts) return undefined;
  g.rounds++;
  changed(g);
  return g.rounds >= g.maxRounds ? roundCapText(g) : undefined;
}
/** You wrote to the Lead (humanPrompt): its workers are watched again, unless it still waits for your answer. */
export function goalPrompted(l: Lane) {
  const g = goalOf(l);
  if (!g) return;
  if (g.status === 'waiting_plan' || g.status === 'escalated') l.watchPaused = true;
  else if (g.status === 'active') for (const w of workersOf(l)) enlist(l, w);
}
/** Typed straight into the Lead's prompt while it waits for your call: that is the answer. */
export function goalAnswered(l: Lane, text: string) {
  const g = goalOf(l);
  if (g?.status !== 'escalated' || /^[/!]/.test(text.trim())) return;
  g.status = 'active';
  g.escalation = undefined;
  changed(g);
}

// ---- the Lead's tools

/** It waits for you now: nothing wakes it, and updates already queued would only talk past your answer. */
function hold(l: Lane) {
  l.watchPaused = true;
  l.goalSaid = true;
  const queue = l.session.state.queue;
  for (let i = queue.length - 1; i >= 0; i--) if (fromAgent(queue[i])) l.session.unqueue(i);
}
export async function goalTool(l: Lane, a: Extract<ProjectAsk, { kind: 'goal' }>): Promise<Reply> {
  const g = goalOf(l);
  if (!g) return { ok: false, text: 'No goal is set for this session. Only the user sets one; carry on as usual.' };
  if (g.status !== 'active') return { ok: false, text: g.status === 'ready' ? 'This goal is signed off and waits for the user\u2019s review.' : 'This goal waits for the user\u2019s answer: end your turn.' };
  if (a.op === 'update') return updateGoal(l, g, a);
  if (a.op === 'plan') {
    if (!a.plan.trim()) return { ok: false, text: 'plan is empty.' };
    if (g.planApproved) return { ok: false, text: 'The plan is approved already: carry it out.' };
    g.planProposed = a.plan.trim().slice(0, 20_000);
    g.status = 'waiting_plan';
    hold(l);
    recordTeamEvent({ kind: 'goal', from: l, summary: 'Proposed a plan', detail: g.planProposed, tone: 'warn' });
    changed(g);
    alertGoal(l, 'plan', g.objective);
    return { ok: true, text: 'The plan is with the user. End your turn; you get a message when it is approved or changed.' };
  }
  if (a.op === 'escalate') {
    if (!a.question.trim()) return { ok: false, text: 'question is empty.' };
    g.escalation = { question: a.question.trim().slice(0, 4000), recommendation: a.recommendation?.trim().slice(0, 4000) || undefined, options: a.options?.map((o) => o.trim().slice(0, 200)).filter(Boolean).slice(0, 6), at: Date.now() };
    g.status = 'escalated';
    hold(l);
    recordTeamEvent({ kind: 'goal', from: l, summary: `Needs your call: ${g.escalation.question}`, detail: g.escalation.recommendation, tone: 'warn' });
    changed(g);
    alertGoal(l, 'escalated', g.escalation.question);
    return { ok: true, text: 'The user was asked. End your turn; the answer comes as a message.' };
  }
  return completeGoal(l, g, a);
}
function updateGoal(l: Lane, g: Goal, a: Extract<ProjectAsk, { kind: 'goal'; op: 'update' }>): Reply {
  if (!a.criteria?.length && !a.review) return { ok: false, text: 'Give criteria, a review, or both.' };
  const next = withCriteria(g, a.criteria ?? []);
  if (typeof next === 'string') return { ok: false, text: next };
  g.criteria = next;
  let cap = '';
  if (a.review) {
    const { verdict, summary } = a.review;
    const mine = workersOf(l);
    const seen = mine.filter((w) => w.review);
    const w = a.review.worker ? resolveRef(mine, a.review.worker, laneName) : seen.length === 1 ? seen[0] : undefined;
    if (verdict === 'revise') {
      const r = countRound(w?.review, 'review');
      if (w) w.review = r.next;
      if (r.counts) g.rounds++;
      if (g.rounds >= g.maxRounds) cap = ` ${roundCapText(g)}`;
    }
    const who = w ? laneName(w) : a.review.worker;
    addReview(g, { at: Date.now(), worker: who, verdict, summary });
    recordTeamEvent({ kind: 'goal', from: l, to: w, summary: `${verdict === 'ok' ? 'Review passed' : `Sent back, round ${g.rounds}/${g.maxRounds}`}: ${summary}`, detail: summary, tone: verdict === 'ok' ? 'ok' : 'warn' });
  } else recordTeamEvent({ kind: 'goal', from: l, summary: `Criteria: ${g.criteria.filter((c) => c.status === 'met').length} of ${g.criteria.length} met` });
  changed(g);
  return { ok: true, text: `Saved. ${g.criteria.filter((c) => c.status === 'met').length} of ${g.criteria.length} criteria met, revision round ${g.rounds}/${g.maxRounds}.${cap}` };
}

/** Do these branches merge, one after the other, into what the main checkout has? In git's object store only: no
 *  branch, index or file changes. Why not, per branch. */
export async function mergeDryRun(repo: string, into: string, branches: string[], run = git): Promise<string[]> {
  const bad: string[] = [];
  let tip = into;
  for (const b of branches) {
    try {
      const tree = (await run(repo, ['merge-tree', '--write-tree', '--name-only', '--no-messages', tip, b])).split('\n')[0].trim();
      if (branches.length > 1) tip = (await run(repo, ['-c', `user.name=${APP_NAME}`, '-c', 'user.email=dry-run@localhost', 'commit-tree', tree, '-p', tip, '-p', b, '-m', 'merge dry run'])).trim();
    } catch (e) {
      const { code, stdout } = e as { code?: number | string; stdout?: string };
      const files = code === 1 ? [...new Set((stdout ?? '').split('\n').slice(1).map((f) => f.trim()).filter(Boolean))] : [];
      bad.push(code === 1 ? `${b} into ${into}${tip === into ? '' : ' after the other branches'} (conflicts in ${files.slice(0, 8).join(', ') || 'unknown files'})` : `${b}: the merge could not be tried (${gitErr(e)})`);
    }
  }
  return bad;
}

type Facts = { ctx: CompletionCheck; workers: Lane[]; branches: GoalBranch[] };
/** Everything but the check, read from git and the sessions. */
async function factsOf(l: Lane, g: Goal, reviewedFiles: string[]): Promise<Facts> {
  const team = workersOf(l);
  const active = team.filter((w) => isBusy(w) || statusOf(w) === 'error').map((w) => `${laneName(w)} (${statusOf(w) === 'error' ? 'stopped with an error' : w.verify?.running ? 'its check runs' : statusOf(w) === 'done' || statusOf(w) === 'idle' ? 'about to start on a message' : statusOf(w)})`);
  const dirty: string[] = [];
  const unseen: string[] = [];
  const changed: Lane[] = [];
  const branches: GoalBranch[] = [];
  const perRepo = new Map<string, { repo: string; into: string; names: string[] }>();
  for (const w of team) {
    await refreshGit(w).catch(() => {});
    const now = await seenKey(w);
    const wt = w.meta.worktree;
    if (wt && (await git(w.meta.cwd, ['status', '--porcelain']).catch(() => '?')).trim()) dirty.push(laneName(w));
    // A worker from before the goal that did nothing in it is not this goal's to review.
    if (!now.changed || ((w.finishedAt ?? 0) < g.createdAt && !wt?.ahead)) continue;
    changed.push(w);
    if (w.inspectedKey !== now.key && !readItsFiles(l, w)) unseen.push(laneName(w));
    if (!wt?.ahead) continue;
    branches.push({ laneId: w.id, name: laneName(w), branch: wt.branch, into: wt.into, ahead: wt.ahead });
    const k = `${wt.repo.toLowerCase()}\n${wt.into}`;
    const r = perRepo.get(k) ?? { repo: wt.repo, into: wt.into, names: [] };
    r.names.push(wt.branch);
    perRepo.set(k, r);
  }
  const conflicts = (await Promise.all([...perRepo.values()].map((r) => mergeDryRun(r.repo, r.into, r.names)))).flat();
  return {
    workers: changed,
    branches,
    ctx: { checkRequired: false, checkFreshOk: false, activeWorkers: active, dirtyWorkers: dirty, mergeConflicts: conflicts, workerEdited: changed.length > 0, inspectedAfterEdit: !unseen.length, uninspected: unseen, reviewedFiles },
  };
}
/** The check on the code as it is: each folder the goal changed, run again where the last green one is of older code. */
async function checkAll(l: Lane, g: Goal, cmd: string, workers: Lane[]): Promise<{ ok: boolean; why?: string; at: number; ms: number }> {
  const own = (g.startKey !== undefined && (await workKey(l)).key !== g.startKey) || [...l.touchedAt.values()].some((t) => t >= g.createdAt);
  const folders = new Map<string, Lane>();
  for (const x of own || !workers.length ? [l, ...workers] : workers) folders.set(resolve(x.meta.cwd).toLowerCase(), x);
  let at = 0;
  let ms = 0;
  for (const x of folders.values()) {
    const { key } = await workKey(x);
    if (!x.checked?.ok || x.checked.key !== key || x.checked.cmd !== cmd) {
      l.session.callProgress('complete_goal', `Running ${cmd} in ${laneName(x)}`);
      const r = await projectCheckRun(x, g.root, cmd);
      if (!r) return { ok: false, why: 'it is already running for this project; try again in a minute.', at, ms };
      if (!r.ok) return { ok: false, why: `it failed${r.code === null ? '' : ` (exit ${r.code})`} in ${laneName(x)}. The end of its output:\n${r.tail.slice(-2500)}`, at, ms };
    }
    at = Math.max(at, x.checked?.at ?? Date.now());
    ms += x.checked?.ms ?? 0;
  }
  return { ok: true, at, ms };
}
const completing = new Set<string>();
async function completeGoal(l: Lane, g: Goal, a: Extract<ProjectAsk, { kind: 'goal'; op: 'complete' }>): Promise<Reply> {
  if (!a.summary.trim()) return { ok: false, text: 'summary is empty: what was done, for the user who was away.' };
  const criteria = withCriteria(g, a.criteria);
  if (typeof criteria === 'string') return { ok: false, text: criteria };
  if (completing.has(g.id)) return { ok: false, text: 'The sign-off is already running.' };
  completing.add(g.id);
  try {
    const as = { ...g, criteria };
    const reviewed = a.reviewedFiles.map((f) => f.trim()).filter(Boolean).slice(0, 200);
    let facts = await factsOf(l, g, reviewed);
    const no = validateCompletion(as, facts.ctx);
    if (no) return { ok: false, text: no };
    const cmd = checkOf(g);
    let check: Awaited<ReturnType<typeof checkAll>> | undefined;
    if (cmd) {
      check = await checkAll(l, g, cmd, facts.workers);
      // The check can take minutes: someone may have gone back to work meanwhile.
      facts = await factsOf(l, g, reviewed);
      const late = validateCompletion(as, { ...facts.ctx, checkRequired: true, checkFreshOk: check.ok, checkWhy: check.why });
      if (late) return { ok: false, text: late };
    }
    if (g.status !== 'active' || !goals.includes(g)) return { ok: false, text: 'The goal was ended or changed meanwhile.' };
    g.criteria = criteria;
    g.status = 'ready';
    g.deliverable = {
      summary: a.summary.trim().slice(0, 6000),
      reviewedFiles: reviewed,
      caughtAndFixed: (a.caughtAndFixed ?? []).map((c) => c.trim().slice(0, 400)).filter(Boolean).slice(0, 20),
      branches: facts.branches,
      check: cmd && check ? { cmd, ok: true, at: check.at, ms: check.ms } : undefined,
      mergeClean: true,
      completedAt: Date.now(),
    };
    l.goalSaid = true;
    disband(g);
    recordTeamEvent({ kind: 'goal', from: l, summary: `Ready for review: ${g.objective}`, detail: g.deliverable.summary, tone: 'ok' });
    changed(g);
    alertGoal(l, 'ready', g.objective);
    return { ok: true, text: 'Signed off: the user sees it as ready for review. End with a line or two; do not merge.' };
  } finally {
    completing.delete(g.id);
  }
}

// ---- what you do

/** A message of yours about the goal into the Lead, with the goal as it stands. */
function tellLead(l: Lane, g: Goal, text: string) {
  humanPrompt(l);
  if (DEMO || SNAPSHOT) return;
  markPending(l);
  void l.session.send(`${GOAL_TAG} ${text}\n\n${goalStateHeader(g, { standards: standardsOf(g), now: teamNow(l) || undefined })}`, { queue: true });
}
const NOT_OPEN = 'That goal is not open any more.';
const find = (id: string): [Goal, Lane] | undefined => {
  const g = goals.find((x) => x.id === id);
  const l = g && byId(g.leadId);
  return g && l ? [g, l] : undefined;
};
handle('startGoal', async (leadId: string, input: GoalInput) => {
  const l = byId(leadId);
  if (!l) return 'That session is closed.';
  if (bossOf(l)) return 'A worker cannot lead a goal: pick the session it works for.';
  if (l.session.state.follow) return 'That session is read-only while it runs in the terminal.';
  const was = goalOf(l);
  if (was && was.status !== 'ready') return `${laneName(l)} already leads a goal: end that one first.`;
  const g = newGoal(input ?? ({} as GoalInput), { id: `g${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, leadId, root: repoRootOf(l) ?? l.meta.root, at: Date.now() });
  if (typeof g === 'string') return g;
  goals = goals.filter((x) => x !== was);
  goals.push(g);
  if (!l.allowOrchestration) l.allowOrchestration = g.grantedOrchestration = true;
  humanPrompt(l);
  recordTeamEvent({ kind: 'goal', to: l, summary: `Set a goal: ${g.objective}`, detail: g.criteria.map((c, i) => `${i + 1}. ${c.text}`).join('\n') });
  save();
  changed(g);
  if (DEMO || SNAPSHOT) return undefined;
  // Before the brief goes: the Lead may edit in its first seconds.
  g.startKey = (await workKey(l)).key;
  if (!lanes.includes(l) || !goals.includes(g)) return NOT_OPEN;
  markPending(l);
  void l.session.send(goalBriefText(g, { standards: standardsOf(g), check: checkOf(g) }), { queue: true });
  return undefined;
});
handle('approveGoalPlan', (goalId: string, feedback?: string) => {
  const [g, l] = find(goalId) ?? [];
  if (!g || !l || g.status !== 'waiting_plan') return NOT_OPEN;
  const notes = typeof feedback === 'string' ? feedback.trim() : '';
  g.status = 'active';
  g.planApproved = true;
  recordTeamEvent({ kind: 'goal', to: l, summary: `Approved the plan${notes ? `: ${notes}` : ''}`, tone: 'ok' });
  tellLead(l, g, `Plan approved: carry it out.${notes ? `\n\nNotes from the Director:\n${notes}` : ''}`);
  changed(g);
  return undefined;
});
handle('replyGoal', (goalId: string, text: string) => {
  const [g, l] = find(goalId) ?? [];
  if (!g || !l || g.status === 'active') return NOT_OPEN;
  const said = typeof text === 'string' ? text.trim() : '';
  if (!said) return 'Write something first.';
  const was = g.status;
  g.status = 'active';
  g.escalation = undefined;
  if (was === 'ready') {
    // Tweaks are held to the same gate: one more criterion, and rounds of their own.
    g.criteria = [...g.criteria, { text: `Requested after review: ${said.replace(/\s+/g, ' ').slice(0, 260)}`, status: 'open' }];
    g.rounds = 0;
    g.deliverable = undefined;
    if (!l.allowOrchestration) l.allowOrchestration = g.grantedOrchestration = true;
  }
  recordTeamEvent({ kind: 'goal', to: l, summary: `${was === 'ready' ? 'Asked for tweaks' : was === 'escalated' ? 'Answered' : 'Asked for a changed plan'}: ${said}`, detail: said });
  tellLead(l, g, was === 'ready' ? `Not done yet, the Director asks for tweaks:\n\n${said}` : was === 'escalated' ? `The Director answers:\n\n${said}` : `Change the plan, then call propose_goal_plan again:\n\n${said}`);
  save();
  changed(g);
  return undefined;
});
/** Your end of it: worktrees and sessions stay as they are. */
on('dismissGoal', (goalId: string) => {
  const g = goals.find((x) => x.id === goalId);
  if (!g) return;
  const l = byId(g.leadId);
  if (l) {
    if (g.status !== 'ready') {
      recordTeamEvent({ kind: 'goal', to: l, summary: `Ended the goal: ${g.objective}` });
      l.session.tellClaude('The user ended the goal you were leading. Do not carry on with it.');
    }
    disband(g);
  }
  g.status = 'abandoned';
  goals = goals.filter((x) => x !== g);
  changed();
});
