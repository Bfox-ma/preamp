/** IPC: /btw side questions, Second opinion and /codex-review. */
import { APP_NAME } from '../core/app';
import { accountEnv, listAccounts } from './accounts';
import { byId, DEMO, engineOf, type Lane, SNAPSHOT, win } from './index';
import { handoffOptions } from './limits';
import { initOpinions } from './opinions';
import { gitAt, hasHead } from './ipc-files';
import { handle, on, push as pushTo } from './ipc';

// ---- /btw side questions (one per session at a time; a new one replaces the old)
const btwRuns = new Map<string, AbortController>();
handle('btw', async (laneId: string, question: string) => {
  const l = byId(laneId);
  if (!l) return { error: 'That session was closed.' };
  btwRuns.get(laneId)?.abort();
  const ctl = new AbortController();
  btwRuns.set(laneId, ctl);
  try {
    return await l.session.btw(question, ctl.signal);
  } finally {
    if (btwRuns.get(laneId) === ctl) btwRuns.delete(laneId);
  }
});
on('btwCancel', (laneId: string) => {
  btwRuns.get(laneId)?.abort();
  btwRuns.delete(laneId);
});

// ---- Second opinion and /codex-review (src/main/opinions.ts): another agent reviews the session's plan or changes,
// read-only; one per session at a time. Progress lines go to the window as 'codexProgress'. Demo runs start nothing.
const DEMO_REVIEW =
  '- [P1] `retryAfter()` can return a negative delay when the reset time is in the past (src/core/limits.ts:42). Clamp it at zero.\n- [P2] The new IPC handler reads `laneOr()` instead of `byId()` (src/main/index.ts:1310), so a closed session falls back to the focused one.';
const DEMO_OPINION =
  'Mostly sound, three things first:\n\n- **Step 2 misses a caller.** `limitReset()` is also used by `apiErrorNote()` (src/core/limits.ts), which would keep the old wording.\n- **No test for the past reset time.** Add one in tests/engines.test.ts beside the LIMIT_RE cases.\n- **Step 4 is over-built.** The new setting is not needed: the clamp alone fixes the bug.';
/** Claude as a reviewer or consultant for a session: its own account when it is a Claude session, else the first
 *  Claude account with room (undefined: none signed in). */
export function claudeEnvFor(l: Lane): Record<string, string> | undefined {
  const id = claudeAccountFor(l);
  return id ? accountEnv(id) : undefined;
}
/** The Claude account for work on behalf of `l`: its own when it is a Claude session, else the first with room. */
export function claudeAccountFor(l: Lane): string | undefined {
  if (!engineOf(l)) return l.meta.accountId;
  return handoffOptions(l, '').find((id) => listAccounts().accounts.some((a) => a.id === id));
}
const DEMO_ASK =
  'Keep the cap in main, not in the tool: `spawnWorker()` is the one place every engine reaches (src/main/orchestrate.ts), so a check there covers Claude, Codex and Antigravity alike. Count only workers still open.';
initOpinions({
  lane(laneId) {
    const l = byId(laneId);
    return l && { cwd: l.meta.cwd, engine: engineOf(l) ?? 'claude', author: engineOf(l) === 'codex' ? 'Codex' : engineOf(l) === 'antigravity' ? 'Antigravity' : 'Claude' };
  },
  // A Claude session's own account; for another agent's session, the first Claude account with room.
  claudeEnv(laneId) {
    const l = byId(laneId);
    return l && claudeEnvFor(l);
  },
  git: gitAt,
  hasHead,
  progress: (laneId, line) => pushTo(win, 'codexProgress', laneId, line),
  demo: (by, what) => (DEMO || SNAPSHOT ? { text: 'plan' in what ? DEMO_OPINION : 'ask' in what ? DEMO_ASK : DEMO_REVIEW, model: by === 'codex' ? 'gpt-6.2-sol' : by === 'antigravity' ? 'gemini-4-neon' : 'claude-opus-5-5', ms: 94_000 } : undefined),
  clientName: APP_NAME,
});
