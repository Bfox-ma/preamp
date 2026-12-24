/** IPC: worktree sessions: new, move, merge, discard, the sweep (docs/systems/worktrees.md). */
import { APP_NAME } from '../core/app';
import { addLane, byId, closeLane, DEMO, DEV, gitRun, type Lane, laneName, lanes, refreshGit, SNAPSHOT, win } from './index';
import { allServers, stopServer } from './devservers';
import { createWorktree, discardWorktree, gitErr, infoOf as worktreeInfoOf, mergeWorktree, removeWorktree, repoOf, sweep as sweepWorktrees, untouched, worktreeRootOf } from './worktrees';
import { dialog, shell } from 'electron';
import { execOff } from './exec';
import { githubEnv, githubFor } from './github';
import { handle, on } from './ipc';
import { notice } from './ipc-servers';
import { resolve, sep } from 'node:path';
import { retarget } from './ipc-start';

// ---- worktree sessions (src/main/worktrees.ts, docs/systems/worktrees.md)

/** git for changes (worktree add, merge, remove): a longer timeout than the read-only gitRun. */
export const gitWrite = (cwd: string, args: string[]) => execOff('git', args, { cwd, timeout: 120_000 });
/** Worktree folders a merge, discard or close is removing right now. */
const wtBusy = new Set<string>();
const sameDir = (a: string, b: string) => resolve(a).toLowerCase() === resolve(b).toLowerCase();
const usesTree = (l: Lane, top: string) => [l.meta.cwd, l.meta.root].some((p) => sameDir(p, top) || resolve(p).toLowerCase().startsWith(resolve(top).toLowerCase() + sep));
/** Close every session in a worktree, then give Windows a moment to let go of the folder. */
async function closeTree(top: string) {
  for (const o of lanes.filter((x) => usesTree(x, top))) closeLane(o.id, { remember: false });
  await new Promise((r) => setTimeout(r, 600));
}
/** A closed session's worktree nothing was done in goes with it (no commits, nothing uncommitted). */
export function dropIfUntouched(l: Lane) {
  const top = worktreeRootOf(l.meta.cwd);
  if (!top || DEMO || SNAPSHOT || wtBusy.has(top.toLowerCase()) || lanes.some((o) => usesTree(o, top))) return;
  setTimeout(async () => {
    if (wtBusy.has(top.toLowerCase()) || lanes.some((o) => usesTree(o, top)) || !(await untouched(gitRun, top))) return;
    const w = await worktreeInfoOf(gitRun, top);
    if (w) await removeWorktree(gitWrite, w.repo, top, w.branch, false).catch(() => {});
  }, 1500);
}
/** A new session in its own worktree of this session's repo, placed after it and focused. */
on('newWorktreeSession', async (laneId: string) => {
  const src = byId(laneId);
  if (!src || DEMO || SNAPSHOT) return;
  const folder = src.meta.worktree?.repo ?? src.meta.root;
  if (sameDir(folder, DEV)) return void notice('Pick a project first: a worktree is made from its repository.');
  try {
    const w = await createWorktree(gitWrite, folder);
    const l = addLane(w.path, { accountId: src.meta.accountId, at: lanes.indexOf(src) + 1 });
    const was = src.session.state;
    if (was.modelChoice !== 'default') l.session.setModel(was.modelChoice);
    if (was.effort !== 'default') l.session.setEffort(was.effort);
    void refreshGit(l);
  } catch (e) {
    notice(`Could not make a worktree: ${gitErr(e)}`);
  }
});
/** The start screen's Use worktree: a blank session in a repo moves to a worktree of its own. */
on('moveToWorktree', async (laneId: string) => {
  const l = byId(laneId);
  if (!l || DEMO || SNAPSHOT || l.session.state.entries.length || l.session.state.busy) return;
  try {
    const w = await createWorktree(gitWrite, l.meta.root);
    if (lanes.includes(l)) retarget(l, w.path);
  } catch (e) {
    notice(`Could not make a worktree: ${gitErr(e)}`);
  }
});
/** Merge: the branch into what the repo has checked out, then the session closes and the worktree and branch go. */
export async function mergeLane(laneId: string): Promise<string | undefined> {
  const l = byId(laneId);
  const top = l && worktreeRootOf(l.meta.cwd);
  if (!l || !top) return 'This session is not in a worktree.';
  if (lanes.some((o) => usesTree(o, top) && (o.session.state.busy || o.session.state.pending))) return 'Wait for the turn to finish.';
  if (wtBusy.has(top.toLowerCase())) return 'A merge or discard is already running there.';
  wtBusy.add(top.toLowerCase());
  try {
    const name = laneName(l);
    const err = await mergeWorktree(gitWrite, top, () => closeTree(top));
    notice(err ?? `Merged ${name}; its worktree is removed.`);
    return err;
  } catch (e) {
    notice(gitErr(e));
    return gitErr(e);
  } finally {
    wtBusy.delete(top.toLowerCase());
    void refreshGit();
  }
}
handle('mergeWorktree', mergeLane);
/** Discard: after a confirm that says what is lost, the session closes and the worktree and branch go. */
handle('discardWorktree', async (laneId: string): Promise<string | undefined> => {
  const l = byId(laneId);
  const top = l && worktreeRootOf(l.meta.cwd);
  if (!l || !top) return 'This session is not in a worktree.';
  if (wtBusy.has(top.toLowerCase())) return;
  const w = await worktreeInfoOf(gitRun, top);
  const dirty = (await gitRun(top, ['status', '--porcelain']).catch(() => '')).trim() !== '';
  const lost = [w?.ahead ? `${w.ahead} commit${w.ahead === 1 ? '' : 's'} on ${w.branch}` : '', dirty ? 'uncommitted changes' : ''].filter(Boolean).join(' and ');
  if (lost && win) {
    const r = await dialog.showMessageBox(win, {
      type: 'warning',
      buttons: ['Discard', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      title: APP_NAME,
      message: `Discard ${laneName(l)}'s worktree?`,
      detail: `This deletes ${lost}, the folder ${top} and the session. It cannot be undone.`,
    });
    if (r.response !== 0) return;
  }
  return dropLaneTree(laneId);
});
/** Discard without asking: only after a box that said what is lost (discardWorktree above, a race's Merge winner). */
export async function dropLaneTree(laneId: string): Promise<string | undefined> {
  const l = byId(laneId);
  const top = l && worktreeRootOf(l.meta.cwd);
  if (!top) return 'This session is not in a worktree.';
  if (wtBusy.has(top.toLowerCase())) return;
  wtBusy.add(top.toLowerCase());
  try {
    const err = await discardWorktree(gitWrite, top, () => closeTree(top));
    if (err) notice(err);
    return err;
  } finally {
    wtBusy.delete(top.toLowerCase());
  }
}
/**
 * Open PR: push the worktree's branch to origin and open GitHub's new pull request page in the browser, where the user
 * writes and submits it. Only ever from the user's click, and only after this box names what is pushed where.
 */
handle('openPr', async (laneId: string): Promise<string | undefined> => {
  const l = byId(laneId);
  const top = l && worktreeRootOf(l.meta.cwd);
  if (!l || !top || !win || DEMO || SNAPSHOT) return 'This session is not in a worktree.';
  if (l.session.state.busy || l.session.state.pending) return 'Wait for the turn to finish.';
  if (wtBusy.has(top.toLowerCase())) return;
  wtBusy.add(top.toLowerCase());
  const fail = (e: string) => (notice(`Could not open a pull request: ${e}`), e);
  try {
    const w = await worktreeInfoOf(gitRun, top);
    if (!w?.ahead) return fail('the branch has no commits of its own.');
    const origin = (await gitRun(top, ['remote', 'get-url', 'origin']).catch(() => '')).trim();
    const repo = /github\.com[:/]+([^/]+\/[^/]+?)(?:\.git)?\/?$/i.exec(origin)?.[1];
    if (!repo) return fail('origin is not a GitHub repository.');
    const who = githubFor(w.repo);
    if (!who) return fail('sign in to GitHub first (gh auth login).');
    // The branch it was made from may never have been pushed: then GitHub's default branch is the base.
    const base = await gitRun(top, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${w.into}`]).then(() => w.into, () => undefined);
    const dirty = (await gitRun(top, ['status', '--porcelain']).catch(() => '')).trim() !== '';
    const r = await dialog.showMessageBox(win, {
      type: 'question',
      buttons: ['Push and open', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      title: APP_NAME,
      message: `Push ${w.branch} to ${repo}?`,
      detail: [
        `This pushes ${w.ahead} commit${w.ahead === 1 ? '' : 's'} to GitHub as ${who.login}, then opens the new pull request page in your browser, into ${base ?? "the repository's default branch"}. You submit it there.`,
        base ? '' : `${w.into} is not on origin.`,
        dirty ? 'Uncommitted changes in the worktree are not included.' : '',
      ].filter(Boolean).join('\n\n'),
    });
    if (r.response !== 0) return;
    const env = { ...process.env, ...githubEnv(w.repo) };
    await execOff('git', ['push', '-u', 'origin', w.branch], { cwd: top, env, timeout: 120_000 });
    try {
      await execOff('gh', ['pr', 'create', '--web', '--head', w.branch, ...(base ? ['--base', base] : [])], { cwd: top, env, timeout: 60_000 });
    } catch (e) {
      // There is one already: open it instead.
      const url = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/.exec(gitErr(e) + String(e))?.[0];
      if (!url) throw e;
      void shell.openExternal(url);
    }
    notice(`Pushed ${w.branch} to ${repo}.`);
  } catch (e) {
    return fail(gitErr(e));
  } finally {
    wtBusy.delete(top.toLowerCase());
    void refreshGit();
  }
});
/** Every few minutes: remove merged, clean worktrees no session has open, and folders git forgot that hold only links. */
const repoOfRoot = new Map<string, string | null>();
async function sweepAll() {
  if (DEMO || SNAPSHOT) return;
  const repos = new Set<string>();
  for (const l of lanes) {
    const root = l.meta.worktree?.repo ?? l.meta.root;
    if (sameDir(root, DEV)) continue;
    const k = root.toLowerCase();
    if (!repoOfRoot.has(k)) repoOfRoot.set(k, (await repoOf(gitRun, root)) ?? null);
    const r = repoOfRoot.get(k);
    if (r) repos.add(r);
  }
  const open = lanes.flatMap((l) => [l.meta.cwd, l.meta.root]);
  const removed: string[] = [];
  for (const r of repos) removed.push(...(await sweepWorktrees(gitWrite, r, open).catch(() => [] as string[])));
  if (removed.length) notice(`Removed ${removed.length} merged worktree${removed.length === 1 ? '' : 's'}: ${removed.slice(0, 4).join(', ')}${removed.length > 4 ? '…' : ''}`);
}
setTimeout(() => void sweepAll(), 30_000).unref();
setInterval(() => void sweepAll(), 5 * 60_000).unref();

/** Stop (or, for one that exited, dismiss) a server the app ran. laneId: the session it belongs to. */
on('stopServer', (laneId: string, serverId: string) => {
  if (allServers().some((s) => s.id === serverId && s.laneId === laneId)) void stopServer(serverId);
});
