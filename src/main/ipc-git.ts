/** IPC: commits and PRs named in chat (ADR 0027), the project brief and summary, Details' Git and Scripts units. */
import { existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { GIT_ARGS, GIT_OPS, type GitOp, type LaneGitInfo, parseGitLog, parseGitStatus } from '../core/gitinfo';
import { inFolder, type ProjectScript, projectScripts } from '../core/scripts';
import { byId, DEMO, GIT_ENV, type Lane, laneName, lanes, refreshGit, repoRootOf, SNAPSHOT } from './index';
import { execOff } from './exec';
import { insideRoot } from './files';
import { githubEnv } from './github';
import { handle } from './ipc';
import { gitAt } from './ipc-files';
import { dropChangeStats } from './ipc-session';
import { gitErr } from './worktrees';

/** Chat renderers (ADR 0027): the commits a reply names, the ones that exist in its session's repo (5B). */
export type CommitInfo = { hash: string; subject: string; at: number; author: string; files: number; add: number; del: number };
/**
 * Commit lookups by repo folder and hash: a commit never changes, so a transcript that names hundreds of hashes reads
 * each once, not on every remount of its replies (each lookup is a git process). Unknown hashes are re-asked after a
 * minute (the commit may land later). Bounded; oldest dropped first.
 */
const commitCache = new Map<string, { at: number; info: Promise<CommitInfo | null> }>();
const COMMIT_CACHE_MAX = 3000;
function commitInfo(root: string, h: string): Promise<CommitInfo | null> {
  const k = `${root.toLowerCase()}|${h}`;
  const c = commitCache.get(k);
  if (c) {
    const known = c.info.then((x) => x !== null || Date.now() - c.at < 60_000);
    return known.then((ok) => (ok ? c.info : (commitCache.delete(k), commitInfo(root, h))));
  }
  // One process per hash: the header line, then the --shortstat line. Off the main thread, with a time limit: these
  // must never hang the reply's strip.
  const info = execOff('git', ['-c', 'core.quotepath=off', 'show', '--shortstat', '--no-color', '--format=%h%x09%ct%x09%an%x09%s', `${h}^{commit}`], { cwd: root, env: GIT_ENV, timeout: 8000, maxBuffer: 4 << 20 })
    .catch(() => '')
    .then((r): CommitInfo | null => {
      const [head = '', ...rest] = r.replace(/\r/g, '').split('\n');
      const [hash, ct, author, ...subj] = head.split('\t');
      if (!hash || !ct) return null;
      const st = rest.join('\n');
      const n = (re: RegExp) => Number(re.exec(st)?.[1] ?? 0);
      return { hash, subject: subj.join('\t'), at: Number(ct) * 1000, author, files: n(/(\d+) files? changed/), add: n(/(\d+) insertions?/), del: n(/(\d+) deletions?/) };
    });
  commitCache.set(k, { at: Date.now(), info });
  if (commitCache.size > COMMIT_CACHE_MAX) commitCache.delete(commitCache.keys().next().value!);
  return info;
}
handle('commitsInfo', async (laneId: string, hashes: unknown): Promise<CommitInfo[]> => {
  const l = byId(laneId);
  if (!l || !Array.isArray(hashes)) return [];
  const list = hashes.filter((x): x is string => typeof x === 'string' && /^[0-9a-f]{7,40}$/.test(x)).slice(0, 8);
  const got = await Promise.all(list.map((h) => commitInfo(l.meta.root, h)));
  return got.filter((x): x is CommitInfo => !!x);
});
/** One commit's diff for the chat's Diff button (5B): its stat and patch, capped. */
handle('commitDiff', async (laneId: string, hash: unknown): Promise<string> => {
  const l = byId(laneId);
  if (!l || typeof hash !== 'string' || !/^[0-9a-f]{7,40}$/.test(hash)) return '';
  const r = await execOff('git', ['-c', 'core.quotepath=off', 'show', '--no-color', '--stat', '--patch', hash], { cwd: l.meta.root, env: GIT_ENV, timeout: 15000, maxBuffer: 16 << 20 }).catch(() => '');
  return r.length > 400_000 ? `${r.slice(0, 400_000)}\n... (cut at 400 KB)` : r;
});
/** The pull requests / issues a reply names, from gh in the session's folder (6B); kept a minute. */
export type PrInfo = { number: number; title: string; state: string; url: string; checks?: { pass: number; fail: number; pending: number }; kind: 'pr' | 'issue' };
const prCache = new Map<string, { at: number; info: PrInfo | null }>();
handle('prsInfo', async (laneId: string, nums: unknown): Promise<PrInfo[]> => {
  const l = byId(laneId);
  if (!l || !Array.isArray(nums) || DEMO || SNAPSHOT) return [];
  const out: PrInfo[] = [];
  for (const n of nums.filter((x): x is number => Number.isInteger(x) && x > 0).slice(0, 8)) {
    const key = `${l.meta.root}#${n}`;
    const hit = prCache.get(key);
    if (hit && Date.now() - hit.at < 60_000) {
      if (hit.info) out.push(hit.info);
      continue;
    }
    let info: PrInfo | null = null;
    const pr = await execOff('gh', ['pr', 'view', String(n), '--json', 'number,title,state,url,statusCheckRollup'], { cwd: l.meta.root, timeout: 15000 }).catch(() => '');
    try {
      if (pr) {
        const j = JSON.parse(pr) as { number: number; title: string; state: string; url: string; statusCheckRollup?: { conclusion?: string; status?: string; state?: string }[] };
        const roll = j.statusCheckRollup ?? [];
        const verdict = (c: { conclusion?: string; status?: string; state?: string }) => (c.conclusion ?? c.state ?? c.status ?? '').toUpperCase();
        info = {
          number: j.number,
          title: j.title,
          state: j.state,
          url: j.url,
          kind: 'pr',
          checks: roll.length ? { pass: roll.filter((c) => ['SUCCESS', 'NEUTRAL', 'SKIPPED'].includes(verdict(c))).length, fail: roll.filter((c) => ['FAILURE', 'ERROR', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED'].includes(verdict(c))).length, pending: roll.filter((c) => ['PENDING', 'IN_PROGRESS', 'QUEUED', 'EXPECTED', ''].includes(verdict(c))).length } : undefined,
        };
      } else {
        const is = await execOff('gh', ['issue', 'view', String(n), '--json', 'number,title,state,url'], { cwd: l.meta.root, timeout: 15000 }).catch(() => '');
        if (is) info = { ...(JSON.parse(is) as Omit<PrInfo, 'kind'>), kind: 'issue' };
      }
    } catch {
      info = null;
    }
    prCache.set(key, { at: Date.now(), info });
    if (info) out.push(info);
  }
  return out;
});

// ---- Details' Git and Scripts units

const DEMO_GIT: Omit<LaneGitInfo, 'branch'> = {
  upstream: 'origin/main', ahead: 2, behind: 1, changed: 3, staged: 0, modified: 3, untracked: 1, stashes: 1, stash: 'WIP on main: earlier try at the sync',
  commits: [
    { hash: '4f1c2ab', subject: 'Reach: the hero copy says what it does', at: Math.round(Date.now() / 1000) - 1500 },
    { hash: '9be03d1', subject: 'Segments load in one request', at: Math.round(Date.now() / 1000) - 9000 },
    { hash: 'c07e5f8', subject: 'Send window follows the store hours', at: Math.round(Date.now() / 1000) - 90_000 },
  ],
};
const demoGit = (l: Lane): Omit<LaneGitInfo, 'branch'> =>
  l.meta.root.endsWith('acme-atlas') ? { ...DEMO_GIT, behind: 0, changed: 5, modified: 5 }
  : l.meta.root.endsWith('acme-notes') ? { ...DEMO_GIT, ahead: 0, behind: 0, changed: 0, modified: 0, untracked: 0, stashes: 0, stash: undefined }
  : DEMO_GIT;
/** The session's repo now, read only: branch and sync, what is not committed, stashes, the last commits. Null outside a repo. */
handle('laneGitInfo', async (laneId: string): Promise<LaneGitInfo | null> => {
  const l = byId(laneId);
  if (!l) return null;
  if (DEMO) return l.meta.branch ? { ...demoGit(l), branch: l.meta.branch } : null;
  const git = gitAt(l.meta.root);
  try {
    const [status, stash, log] = await Promise.all([
      git(['status', '--porcelain=v2', '--branch']),
      git(['stash', 'list', '--format=%gs']).catch(() => ''),
      git(['log', '-n', '5', '--format=%h%x1f%s%x1f%ct']).catch(() => ''), // no commits yet
    ]);
    const stashes = stash.split(/\r?\n/).filter(Boolean);
    return { ...parseGitStatus(status), stashes: stashes.length, stash: stashes[0], commits: parseGitLog(log) };
  } catch {
    return null;
  }
});
/** Folders a git action runs in now. */
const acting = new Set<string>();
/** Fetch, Pull (fast-forward only), Stash (tracked files), Pop. Never a push (ADR 0010). The project's GitHub account is
 *  git's credential, as in its sessions; git never asks for a password here, it fails instead. */
handle('laneGitAction', async (laneId: string, op: GitOp): Promise<{ ok: boolean; note: string }> => {
  const l = byId(laneId);
  if (!l || !GIT_OPS.includes(op)) return { ok: false, note: 'No such action.' };
  if (DEMO || SNAPSHOT) return { ok: false, note: 'Demo run: nothing is changed.' };
  const root = l.meta.root;
  const k = resolve(root).toLowerCase();
  // Files must not move under an agent that is working in the same folder.
  const busy = op !== 'fetch' && lanes.find((o) => resolve(o.meta.root).toLowerCase() === k && o.session.state.busy);
  if (busy) return { ok: false, note: busy === l ? 'Wait for the turn to finish.' : `${laneName(busy)} is working in this folder: wait for its turn to finish.` };
  if (acting.has(k)) return { ok: false, note: 'Git is already busy here.' };
  acting.add(k);
  try {
    const out = await execOff('git', GIT_ARGS[op], { cwd: root, env: { ...process.env, ...githubEnv(repoRootOf(l) ?? root), GIT_TERMINAL_PROMPT: '0' }, timeout: 120_000 });
    const nothing = /^(Already up to date|No local changes)/m.exec(out)?.[0];
    return { ok: true, note: nothing ?? { fetch: 'Fetched', pull: 'Pulled', stash: 'Stashed', 'stash-pop': 'Stash restored' }[op] };
  } catch (e) {
    // Pop's conflicts are on stdout; git keeps the stash then.
    if (/^CONFLICT/m.test(String((e as { stdout?: string }).stdout ?? ''))) return { ok: false, note: 'Conflicts in the restored files: resolve them. The stash is kept.' };
    return { ok: false, note: gitErr(e) || `git ${op} failed` };
  } finally {
    acting.delete(k);
    dropChangeStats(l);
    await refreshGit(l).catch(() => {});
  }
});

const LOCKS = ['pnpm-lock.yaml', 'yarn.lock', 'bun.lockb', 'bun.lock'];
/** What the session's project can run (src/core/scripts.ts), as typed in its Terminal tab. */
handle('laneScripts', async (laneId: string): Promise<ProjectScript[]> => {
  const l = byId(laneId);
  if (!l) return [];
  if (DEMO) return projectScripts({ packageJson: '{"scripts":{"dev":"vite","build":"vite build","test":"vitest run","lint":"eslint .","typecheck":"tsc --noEmit"}}', names: [] });
  const { root, cwd } = l.meta;
  const text = async (name: string) => {
    try {
      const f = insideRoot(root, name);
      return (await stat(f)).size < 1_000_000 ? await readFile(f, 'utf8') : undefined;
    } catch {
      return undefined; // not there
    }
  };
  const [packageJson, makefile, pyproject] = await Promise.all([text('package.json'), text('Makefile'), text('pyproject.toml')]);
  const names = LOCKS.filter((n) => existsSync(join(root, n)));
  return projectScripts({ packageJson, makefile, pyproject, names }).map((s) => ({ ...s, cmd: inFolder(s.cmd, cwd, root) }));
});
