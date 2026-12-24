/** IPC: the start screen's recent projects, and pointing a blank session at a folder. */
import { addLane, base, closeLane, DEV, focusLane, GROUPS, isDir, type Lane, lanes } from './index';
import { exists } from './ipc-settings';
import { projectForFolder } from './userprojects';
import { handle, on } from './ipc';
import { join, resolve } from 'node:path';
import { pool } from './conversations';
import { readdir, readFile, stat } from 'node:fs/promises';

// ---- start screen: recent projects under C:\Dev, and pointing a blank lane at one
export type RecentProject = { path: string; name: string; branch?: string; modified: number };
async function scanProjects(): Promise<RecentProject[]> {
  const out: RecentProject[] = [];
  const scan = async (dir: string, depth: number) => {
    let items;
    try {
      items = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    await pool(items, 16, async (d) => {
      if (!d.isDirectory() || d.name.startsWith('.') || d.name === 'node_modules') return;
      const p = join(dir, d.name);
      if (depth === 0 && GROUPS.has(d.name.toLowerCase())) return void (await scan(p, 1));
      // Count it as a project when it has a .git (repo or worktree file) or a package/pyproject.
      const marks = await Promise.all(['.git', 'package.json', 'pyproject.toml', 'CLAUDE.md'].map((m) => exists(join(p, m))));
      if (!marks.some(Boolean)) return;
      const modified = await lastActivity(p, marks[0]);
      out.push({ path: p, name: depth ? `${base(dir)}/${d.name}` : d.name, modified });
    });
  };
  await scan(DEV, 0);
  out.sort((a, b) => b.modified - a.modified || a.path.localeCompare(b.path));
  // Every project (the home screen searches them all); branches for the ones it shows first.
  const all = out.slice(0, 200);
  await Promise.all(all.slice(0, 30).map(async (r) => (r.branch = await headBranch(r.path))));
  return all;
}
/** Kept 30 s; an older list is answered at once while a fresh one is read for next time (up to 10 minutes old). */
let projectsCache: { at: number; list: Promise<RecentProject[]> } | undefined;
handle('recentProjects', (): Promise<RecentProject[]> => {
  const age = projectsCache ? Date.now() - projectsCache.at : Infinity;
  if (projectsCache && age < 30_000) return projectsCache.list;
  const fresh = { at: Date.now(), list: scanProjects() };
  const stale = projectsCache;
  fresh.list.then(
    () => (projectsCache = fresh),
    () => projectsCache === fresh && (projectsCache = undefined),
  );
  if (stale && age < 10 * 60_000) {
    stale.at = Date.now(); // one background read at a time
    return stale.list;
  }
  projectsCache = fresh;
  return fresh.list;
});
/** A repo's git directory (a worktree's .git is a pointer file). */
async function gitDirOf(repo: string): Promise<string | undefined> {
  let gitDir = join(repo, '.git');
  if ((await stat(gitDir)).isFile()) {
    const m = /gitdir:\s*(.+)/.exec(await readFile(gitDir, 'utf8'));
    if (!m) return undefined;
    gitDir = resolve(repo, m[1].trim());
  }
  return gitDir;
}
/** When a project last saw git activity (commit, checkout, staging), else when the folder changed. */
async function lastActivity(dir: string, hasGit: boolean): Promise<number> {
  let best = 0;
  try {
    const g = hasGit ? await gitDirOf(dir) : undefined;
    for (const f of g ? [join(g, 'index'), join(g, 'logs', 'HEAD'), join(g, 'HEAD')] : [dir]) {
      try {
        best = Math.max(best, (await stat(f)).mtimeMs);
      } catch {
        /* missing in a fresh repo */
      }
    }
  } catch {
    /* ignore */
  }
  return best;
}
/** The checked-out branch read straight from .git/HEAD (no git process; handles worktrees, where .git is a pointer file). */
async function headBranch(repo: string): Promise<string | undefined> {
  try {
    const gitDir = await gitDirOf(repo);
    if (!gitDir) return undefined;
    const head = (await readFile(join(gitDir, 'HEAD'), 'utf8')).trim();
    return head.startsWith('ref: refs/heads/') ? head.slice(16) : head.slice(0, 7);
  } catch {
    return undefined;
  }
}
/** A blank lane becomes a lane in that folder (it has no conversation, so nothing is lost). */
/** A blank session moves to another folder; '' moves it back to no project (DEV), the start screen's 'All projects'. */
on('retargetLane', (laneId: string, to: string) => {
  const l = lanes.find((x) => x.id === laneId);
  if (l) retarget(l, to || DEV);
});
/** The session keeps the project it is in (a folder never moves it, docs/systems/projects.md); one in none joins the folder's. */
export function retarget(l: Lane, dir: string, projectId?: string) {
  if (!isDir(dir) || l.session.state.entries.length || l.session.state.busy) return;
  const i = lanes.indexOf(l);
  const fresh = addLane(dir, { accountId: l.meta.accountId, focus: true, pinned: l.pinned, projectId: projectId ?? l.projectId ?? projectForFolder(dir) });
  const was = l.session.state;
  if (was.modelChoice !== 'default') fresh.session.setModel(was.modelChoice);
  if (was.effort !== 'default') fresh.session.setEffort(was.effort);
  if (was.thinking === false) fresh.session.setThinking(false);
  if (was.mode !== 'default') fresh.session.setPermissionMode(was.mode);
  lanes.splice(lanes.indexOf(fresh), 1);
  lanes.splice(i, 0, fresh);
  closeLane(l.id, { remember: false }); // a retarget is not a close: keep any pending 'Closed X · Undo'
  focusLane(fresh.id);
}
