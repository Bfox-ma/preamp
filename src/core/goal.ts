/**
 * Goals (docs/systems/orchestration.md, Goals): you set an objective, a Lead session owns it, its workers do the work.
 * What a goal is, the words the Lead gets, and the rules that let it be signed off. No Electron and no sessions here:
 * src/main/goals.ts keeps the goals and finds out the facts these rules judge.
 */

export type GoalStatus = 'active' | 'waiting_plan' | 'escalated' | 'ready' | 'abandoned';
export type GoalCriterion = { text: string; status: 'open' | 'met' | 'blocked'; evidence?: string };
export type GoalReview = { round: number; at: number; worker?: string; verdict: 'revise' | 'ok'; summary: string };
export type GoalBranch = { laneId: string; name: string; branch: string; into: string; ahead: number };
export type GoalDeliverable = {
  summary: string;
  reviewedFiles: string[];
  caughtAndFixed: string[];
  branches: GoalBranch[];
  check?: { cmd: string; ok: boolean; at: number; ms: number };
  mergeClean: boolean;
  completedAt: number;
};
export type GoalEscalation = { question: string; recommendation?: string; options?: string[]; at: number };
export type Goal = {
  id: string;
  leadId: string;
  root: string;
  objective: string;
  criteria: GoalCriterion[];
  /** The Lead proposes its plan once, and starts nothing until you approve it. */
  planGate: boolean;
  planApproved?: boolean;
  planProposed?: string;
  requireCheck: boolean;
  maxRounds: number;
  rounds: number;
  status: GoalStatus;
  createdAt: number;
  updatedAt: number;
  reviews: GoalReview[];
  deliverable?: GoalDeliverable;
  escalation?: GoalEscalation;
  /** The code in the Lead's folder when it began (workKey): changed since, that folder's check counts too. */
  startKey?: string;
  /** Setting the goal is what let the Lead orchestrate without asking: that ends with the goal. */
  grantedOrchestration?: boolean;
};
/** What you set in the dialog. */
export type GoalInput = { objective: string; criteria: string[]; planGate?: boolean; requireCheck?: boolean; maxRounds?: number };

export const MAX_CRITERIA = 12;
export const MAX_LOCKED = 6;
export const MAX_ROUNDS = 6;
export const DEFAULT_ROUNDS = 3;
const REVIEWS_KEPT = 30;
/** A project's standards (src/main/projectsetup.ts): how many, and how long each may be. */
export const MAX_STANDARDS = 15;
export const STANDARD_CAP = 140;

const line = (t: string, max: number) => {
  const s = t.replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 3).trimEnd()}...` : s;
};
export const clampRounds = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) ? Math.min(MAX_ROUNDS, Math.max(1, Math.round(n))) : DEFAULT_ROUNDS);

/** A goal from what you typed; what is wrong with it otherwise. */
export function newGoal(i: GoalInput, o: { id: string; leadId: string; root: string; at: number }): Goal | string {
  const objective = line(typeof i.objective === 'string' ? i.objective : '', 200);
  const criteria = (Array.isArray(i.criteria) ? i.criteria : []).filter((c) => typeof c === 'string').map((c) => line(c, 300)).filter(Boolean).slice(0, MAX_CRITERIA);
  if (!objective) return 'Write the objective first.';
  if (!criteria.length) return 'Add at least one acceptance criterion: it is what the goal is checked against.';
  return {
    id: o.id,
    leadId: o.leadId,
    root: o.root,
    objective,
    criteria: criteria.map((text) => ({ text, status: 'open' })),
    planGate: i.planGate === true,
    requireCheck: i.requireCheck !== false,
    maxRounds: clampRounds(i.maxRounds),
    rounds: 0,
    status: 'active',
    createdAt: o.at,
    updatedAt: o.at,
    reviews: [],
  };
}

const plain = (t: string) =>
  t
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|`)(.+?)\1/g, '$2')
    .replace(/^\[[ xX]\]\s+/, '')
    .trim();
/** A goal read out of a reply or plan (Goal on a reply): its first heading, else its first sentence, and up to six list lines. */
export function extractGoalFromText(text: string): { objective: string; criteria: string[] } {
  const lines = text.replace(/\r\n/g, '\n').replace(/^(```|~~~)[\s\S]*?^\1.*$/gm, '').split('\n');
  const item = /^(\s*)(?:[-*+]|\d{1,2}[.)])\s+(\S.*)$/;
  const items = lines.flatMap((l) => {
    const m = item.exec(l);
    return m ? [{ indent: m[1].replace(/\t/g, '    ').length, text: line(plain(m[2]), 300) }] : [];
  }).filter((i) => i.text);
  // Nested lines are details of the ones above them.
  const least = Math.min(...items.map((i) => i.indent));
  const criteria = [...new Set(items.filter((i) => i.indent <= least + 1).map((i) => i.text))].slice(0, MAX_LOCKED);
  const heading = lines.map((l) => /^#{1,6}\s+(.+?)\s*#*$/.exec(l)?.[1]).find(Boolean);
  const prose = lines.find((l) => l.trim() && !item.test(l) && !/^\s*([-*_])(\s*\1){2,}\s*$/.test(l) && !/^\s*[|>]/.test(l));
  const first = heading ? plain(heading).replace(/^(plan|goal|objective)\s*[:\u2013-]\s*/i, '') : plain(prose ?? '').split(/(?<=[.!?])\s+/)[0].replace(/[:.]$/, '');
  return { objective: line(first || (criteria[0] ?? ''), 200), criteria };
}

// ---------------------------------------------------------------- the Lead's words

/** How a message about a goal starts: from you (the brief, an answer), drawn as a card in the chat. */
export const GOAL_TAG = '[Goal]';
const listed = (xs: string[]) => xs.map((x) => `- ${x}`).join('\n');
const criteriaLines = (g: Goal) => g.criteria.map((c, i) => `${i + 1}. [${c.status}] ${c.text}${c.evidence ? ` (${line(c.evidence, 140)})` : ''}`).join('\n');
const needsPlan = (g: Goal) => g.planGate && !g.planApproved;

export function goalBriefText(goal: Goal, o: { standards: string[]; check?: string }): string {
  return [
    `${GOAL_TAG} ${goal.objective}`,
    '',
    'You lead this goal: the user is the Director, you are the engineering manager. Own the objective and every criterion until they are met; the user may be away.',
    '',
    `Acceptance criteria:\n${goal.criteria.map((c, i) => `${i + 1}. ${c.text}`).join('\n')}`,
    '',
    [
      needsPlan(goal) ? '- First outline the plan and who does what, and call propose_goal_plan once. Edit nothing and start no worker until it is approved.' : '',
      '- Decide whether to do it yourself or delegate with spawn_agent. Default to one worker per repo; use more only for tasks that touch strictly separate files, otherwise do them one after the other.',
      '- Workers get their own worktree, may run commands there, and you are woken when they are done: end your turn then, do not poll.',
      '- Review every worker as a skeptic: inspect the changed files and the diff (work_with_session inspect), never only its summary. Hold it to each criterion and standard, send specific fixes back when anything is missing or sloppy, and log each review with update_goal.',
      `- At most ${goal.maxRounds} revision ${goal.maxRounds === 1 ? 'round' : 'rounds'}; after that fix it yourself, switch agents or call escalate_goal.`,
      '- Do not stop to ask whether to continue. Call escalate_goal only for a real product decision, scope that grew far beyond this, or a hard blocker.',
      '- Finish with complete_goal, with evidence for each criterion. The app checks it: worktrees committed, branches that merge, your inspection after the last edit' + (goal.requireCheck && o.check ? `, and \`${o.check}\` passing on the final code.` : '.') + ' Never merge or push: the user does.',
    ].filter(Boolean).join('\n'),
    o.standards.length ? `\nProject standards (enforce them in reviews):\n${listed(o.standards)}` : '',
  ].join('\n').trim();
}

/** Goes with every message that wakes the Lead, so a long goal never drifts from what was asked. */
export function goalStateHeader(goal: Goal, o: { standards: string[]; check?: { cmd: string; ok: boolean; at?: number }; now?: string }): string {
  return [
    '<goal-state>',
    `Goal: ${goal.objective} (${goal.status}, revision round ${goal.rounds}/${goal.maxRounds})`,
    `Criteria:\n${criteriaLines(goal)}`,
    o.check ? `Check \`${o.check.cmd}\`: ${o.check.ok ? 'passed' : 'FAILED'}${o.check.at ? ` at ${new Date(o.check.at).toTimeString().slice(0, 5)}` : ''}` : goal.requireCheck ? 'Check: no result yet' : '',
    o.standards.length ? `Standards:\n${listed(o.standards)}` : '',
    o.now ? `Team now:\n${o.now}` : '',
    needsPlan(goal) ? 'The plan is not approved yet: call propose_goal_plan before anything is edited or started.' : '',
    '</goal-state>',
  ].filter(Boolean).join('\n');
}

export const roundCapText = (g: Goal) => `Revision round ${g.rounds} of ${g.maxRounds}: no more rounds after this. If it still falls short, fix it yourself, switch to another agent, or call escalate_goal.`;
export function goalReviewWakeNote(goal: Goal, workerName: string, standards: string[]): string {
  return [
    `Review ${workerName} now, as a skeptic: work_with_session inspect "${workerName}", and read the changed files, not its summary.`,
    `Audit them against each of the ${goal.criteria.length} criteria${standards.length ? ` and ${standards.length === 1 ? 'the standard' : `all ${standards.length} standards`}` : ''}. Anything missed, sloppy or untested goes back with specific fixes (work_with_session message). Log the verdict with update_goal.`,
    goal.rounds >= goal.maxRounds ? roundCapText(goal) : '',
    'Carry on until every criterion is met, then call complete_goal.',
  ].filter(Boolean).join('\n');
}

const GOAL_STATE = /\n*<goal-state>[\s\S]*?<\/goal-state>[\s\S]*$/;
/** A message without the goal state that travelled with it. */
export const withoutGoalState = (t: string) => t.replace(GOAL_STATE, '');

// ---------------------------------------------------------------- changing a goal

export type CriterionUpdate = { index: number; status: GoalCriterion['status']; evidence?: string };
/** Criteria by their number in the goal (from 1); what is wrong with the update otherwise. Changes nothing itself. */
export function withCriteria(goal: Goal, updates: CriterionUpdate[]): GoalCriterion[] | string {
  const next = goal.criteria.map((c) => ({ ...c }));
  for (const u of updates) {
    const c = next[u.index - 1];
    if (!c) return `There is no criterion ${u.index}: they are numbered 1 to ${next.length}.`;
    c.status = u.status;
    c.evidence = u.evidence?.trim() ? line(u.evidence, 500) : u.status === 'open' ? undefined : c.evidence;
  }
  return next;
}

/** Where the Lead stands with one worker's latest turn: not looked at, sent back by a message, or its round counted. */
export type ReviewState = 'open' | 'messaged' | 'counted' | undefined;
/** Whether sending it back is a new revision round. A message and a logged 'revise' for the same turn are one round. */
export function countRound(state: ReviewState, by: 'message' | 'review'): { counts: boolean; next: ReviewState } {
  if (by === 'message') return state === 'open' ? { counts: true, next: 'messaged' } : { counts: false, next: state };
  return { counts: state !== 'messaged' && state !== 'counted', next: 'counted' };
}
export function addReview(goal: Goal, r: Omit<GoalReview, 'round'>) {
  goal.reviews = [...goal.reviews, { ...r, summary: line(r.summary, 600), round: goal.rounds }].slice(-REVIEWS_KEPT);
}

// ---------------------------------------------------------------- the sign-off gate

/** The facts at sign-off, found out by the app and not taken from the Lead. */
export type CompletionCheck = {
  /** The goal asks for the project's check and the project has one. */
  checkRequired: boolean;
  /** It passed on the code as it is now. */
  checkFreshOk: boolean;
  /** Why it is not fresh or not green (the end of its output). */
  checkWhy?: string;
  /** Workers still at work, waiting on the user or stopped with an error, and ones with uncommitted changes. */
  activeWorkers: string[];
  dirtyWorkers: string[];
  /** Branches that do not merge, with their conflicting files. */
  mergeConflicts: string[];
  /** A worker changed something; the Lead looked at all of it after the last change; if not, whose is unseen. */
  workerEdited: boolean;
  inspectedAfterEdit: boolean;
  uninspected?: string[];
  reviewedFiles: string[];
};
/** Why the goal cannot be signed off yet; undefined when it can. */
export function validateCompletion(goal: Goal, ctx: CompletionCheck): string | undefined {
  const open = goal.criteria.flatMap((c, i) => (c.status === 'met' ? [] : [`${i + 1} (${c.status})`]));
  if (open.length) return `Not every criterion is met: ${open.join(', ')}. Finish them, or call escalate_goal if one is blocked.`;
  const bare = goal.criteria.flatMap((c, i) => (c.evidence?.trim() ? [] : [i + 1]));
  if (bare.length) return `No evidence for ${bare.length === 1 ? 'criterion' : 'criteria'} ${bare.join(', ')}: name the file, commit or test that shows it.`;
  if (ctx.activeWorkers.length) return `Not settled yet: ${ctx.activeWorkers.join(', ')}. Wait for them, stop them, or unlink one you no longer need.`;
  if (ctx.dirtyWorkers.length) return `Uncommitted changes in the worktree of ${ctx.dirtyWorkers.join(', ')}: have them committed or removed.`;
  if (ctx.workerEdited && !ctx.inspectedAfterEdit) return `You have not looked at the latest changes of ${ctx.uninspected?.join(', ') || 'your worker'}: inspect them (work_with_session inspect) and read the diff first.`;
  if (ctx.workerEdited && !ctx.reviewedFiles.some((f) => f.trim())) return 'reviewed_files is empty: list the changed files you read.';
  if (ctx.mergeConflicts.length) return `These do not merge: ${ctx.mergeConflicts.join('; ')}. Have the branch rebased or the conflict solved.`;
  if (ctx.checkRequired && !ctx.checkFreshOk) return `The project check has not passed on the final code${ctx.checkWhy ? `: ${ctx.checkWhy}` : '.'}`;
  return undefined;
}

// ---------------------------------------------------------------- notifications

/** How long a permission box stands before it is news outside the window. */
export const STALL_MS = 15_000;
/** Whether a finished turn is worth a toast while the window is away. In a running goal it is not, unless the Lead
 *  stopped with nobody left to wake it: then the goal stands still and only you can move it. */
export function doneToast(o: { goal?: GoalStatus; lead: boolean; teamBusy: boolean; saidThisTurn: boolean }): 'toast' | 'stalled' | undefined {
  if (!o.goal || o.goal === 'abandoned') return 'toast';
  if (o.saidThisTurn) return undefined; // ready, a plan or a question: that toast said it
  if (o.goal === 'ready') return 'toast';
  if (o.goal !== 'active' || !o.lead || o.teamBusy) return undefined;
  return 'stalled';
}

/** The one-line sum for the strip and the rail. */
export const metOf = (g: Pick<Goal, 'criteria'>) => `${g.criteria.filter((c) => c.status === 'met').length}/${g.criteria.length}`;
export const GOAL_WORD: Record<GoalStatus, string> = { active: 'In progress', waiting_plan: 'Plan to approve', escalated: 'Needs your call', ready: 'Ready for review', abandoned: 'Dismissed' };
