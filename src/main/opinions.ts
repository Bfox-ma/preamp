// Second opinion (docs/systems/commands.md): another agent reviews a session's plan or its changes, read-only, and
// the answer shows in the note over the prompt (never in the conversation until Send). Any engine reviews any
// other: a Claude session asks Codex or Antigravity, a Codex session asks Claude or Antigravity, and so on. Codex on
// changes keeps its own review mode (codexReview); everything else is one read-only turn (askOpinion in
// src/core/opinion.ts). One review per session at a time; the IPC lives here, wired by initOpinions().
import { codexReview, parseReview, reviewGitArgs, reviewInstructions, UNTRACKED_GIT_ARGS } from '../core/codex';
import { VERDICT_ASK } from '../core/orchestration';
import { askOpinion, changesPrompt, consultPrompt, planPrompt, type OpinionBy, type OpinionResult } from '../core/opinion';
import { handle, on } from './ipc';

export type { OpinionBy, OpinionResult };
/** What to review: the plan's text, the changes (the /codex-review scope words: '', 'base main', 'commit abc', a focus),
 *  or a question (/ask: the agent answers it from the code). */
/** loop: Critique & revise, so the review ends with a verdict line (VERDICT_ASK). */
export type OpinionWhat = { plan: string; loop?: boolean } | { changes: string; loop?: boolean } | { ask: string };

export interface OpinionHost {
  /** The session's folder, its agent and that agent's name; undefined when it was closed. */
  lane(laneId: string): { cwd: string; engine: OpinionBy; author: string } | undefined;
  /** Claude as the reviewer: the environment of the account to use (the session's own when it is a Claude session). */
  claudeEnv(laneId: string): Record<string, string> | undefined;
  /** git in a folder; hasHead: false in a repo with no commits (throws outside a repo). */
  git(cwd: string): (args: string[]) => Promise<string>;
  hasHead(git: (args: string[]) => Promise<string>, cwd: string): Promise<boolean>;
  progress(laneId: string, line: string): void;
  /** Demo / snapshot runs: a fixed review (nothing starts); undefined in a real run. Asked per call, since the
   *  demo flag is not set yet when this module loads. */
  demo(by: OpinionBy, what: OpinionWhat): OpinionResult | undefined;
  clientName: string;
}

const runs = new Map<string, AbortController>();

/** Stop a session's running review (it closed, or the app quits). */
export function cancelOpinion(laneId?: string) {
  for (const [id, c] of runs) if (!laneId || id === laneId) (c.abort(), runs.delete(id));
}

/** The changes as review instructions, or an error line ('Nothing to review: ...'). */
async function collectChanges(host: OpinionHost, cwd: string, args: string): Promise<{ instructions: string } | { error: string }> {
  const scope = parseReview(args);
  const git = host.git(cwd);
  let diff: string;
  let untracked: string[] = [];
  try {
    // A repo with no commits yet has no HEAD: its staged changes plus the untracked files.
    const head = await host.hasHead(git, cwd);
    if (!head && scope.kind !== 'uncommitted') return { error: 'Nothing to review: this repo has no commits yet.' };
    diff = await git(reviewGitArgs(scope, head));
    if (scope.kind === 'uncommitted') untracked = (await git(UNTRACKED_GIT_ARGS)).split('\n').filter(Boolean).slice(0, 200);
  } catch (e) {
    const msg = String((e as Error)?.message ?? e);
    if ((e as NodeJS.ErrnoException)?.code === 'ENOENT') return { error: 'git not found: a review of the changes needs git to collect them.' };
    if (/not a git repository/i.test(msg)) return { error: 'Not in a git repo: there are no changes to review.' };
    return { error: `git could not collect the changes: ${msg.split('\n')[0]}` };
  }
  // A commit's header is always there; only a file diff counts.
  if (!/^diff --git /m.test(diff) && !untracked.length)
    return { error: scope.kind === 'uncommitted' ? 'Nothing to review: no uncommitted changes.' : 'Nothing to review: that diff is empty.' };
  return { instructions: reviewInstructions(scope, diff, untracked) };
}

const withVerdict = (prompt: string, loop?: boolean) => (loop ? `${prompt}\n\n${VERDICT_ASK}` : prompt);

export function initOpinions(host: OpinionHost) {
  handle('secondOpinion', async (laneId: string, by: OpinionBy, what: OpinionWhat): Promise<OpinionResult> => {
    const l = host.lane(laneId);
    if (!l) return { error: 'That session was closed.' };
    const fixed = host.demo(by, what);
    if (fixed) return fixed;
    runs.get(laneId)?.abort();
    const ctl = new AbortController();
    runs.set(laneId, ctl);
    const opts = { signal: ctl.signal, onProgress: (line: string) => host.progress(laneId, line), clientName: host.clientName, env: by === 'claude' ? host.claudeEnv(laneId) : undefined };
    try {
      if ('ask' in what) {
        if (!what.ask.trim()) return { error: 'Ask a question: /ask codex <question>.' };
        return await askOpinion(by, l.cwd, consultPrompt(what.ask, `The user (in ${l.author}'s session)`), opts);
      }
      if ('plan' in what) {
        if (!what.plan.trim()) return { error: 'There is no plan to review.' };
        return await askOpinion(by, l.cwd, withVerdict(planPrompt(what.plan, l.author), what.loop), opts);
      }
      const c = await collectChanges(host, l.cwd, what.changes);
      if ('error' in c) return c;
      if (ctl.signal.aborted) return { error: 'Cancelled.' };
      // Codex has a review mode of its own: the same instructions as a custom target.
      if (by === 'codex') return await codexReview(l.cwd, { type: 'custom', instructions: withVerdict(c.instructions, what.loop) }, opts);
      return await askOpinion(by, l.cwd, withVerdict(changesPrompt(c.instructions, l.author), what.loop), opts);
    } finally {
      if (runs.get(laneId) === ctl) runs.delete(laneId);
    }
  });
  on('secondOpinionCancel', (laneId: string) => cancelOpinion(laneId));
}
