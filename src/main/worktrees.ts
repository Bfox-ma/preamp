// Worktree sessions: a session working in its own git worktree of a repo, so several sessions in one repo never
// edit the same checkout. Made under <repo>/.claude/worktrees/ (Claude Code's own place for them), with the
// repo's ignored dependency folders (node_modules, venvs) linked in as junctions and its .env files copied, so a
// dev server starts without an install. Ends by Merge (into the branch the repo has checked out) or Discard; a
// worktree whose branch is merged is removed by sweep() once no session has it open. See docs/systems/worktrees.md.
import { appendFileSync, copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmdirSync, symlinkSync, unlinkSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

export type Git = (cwd: string, args: string[]) => Promise<string>;

/** A session folder that is a linked worktree under .claude/worktrees: what the Details row and the menus show. */
export type WorktreeInfo = {
  /** The main checkout's folder. */
  repo: string;
  /** This worktree's branch, and the branch the main checkout has (what Merge merges into). */
  branch: string;
  into: string;
  /** Commits on this branch that `into` lacks, and the other way round. */
  ahead: number;
  behind: number;
  /** The branch had commits and all of them are in `into` now (merged here or pulled after a PR). */
  merged: boolean;
};

/** Ignored folders linked into a new worktree instead of installed again, and files copied. */
const LINK_DIRS = new Set(['node_modules', '.venv', 'venv']);
const COPY_FILE = /(^|\/)\.env(\.[\w.-]+)?$/;

const norm = (p: string) => resolve(p).toLowerCase();
/** Is this folder (or a folder inside it) one of a repo's .claude/worktrees/<name> folders? */
export const inWorktreeDir = (p: string) => /[\\/]\.claude[\\/]worktrees[\\/][^\\/]+/i.test(p);
/** The worktree folder a path is in (its .claude/worktrees/<name> part), else undefined. */
export const worktreeRootOf = (p: string) => /^(.*[\\/]\.claude[\\/]worktrees[\\/][^\\/]+)/i.exec(p)?.[1];
/** Branches the removed Queue made (queue/*, ADR 0033): left alone, they may hold unmerged work. */
const queueBranch = (b: string) => b.startsWith('queue/');

/** The main checkout of the repo a folder is in (for a worktree, the repo it belongs to). */
export async function repoOf(git: Git, folder: string): Promise<string | undefined> {
  try {
    const common = (await git(folder, ['rev-parse', '--path-format=absolute', '--git-common-dir'])).trim();
    if (basename(common).toLowerCase() !== '.git') return undefined; // a bare repo or a submodule: not ours to manage
    return resolve(dirname(common));
  } catch {
    return undefined;
  }
}

/** A new branch wt/<id> from the repo's HEAD in <repo>/.claude/worktrees/session-<id>, ready to work in. */
export async function createWorktree(git: Git, folder: string): Promise<{ path: string; branch: string; repo: string }> {
  const repo = await repoOf(git, folder);
  if (!repo) throw new Error('Not a git repository: a worktree needs one.');
  try {
    await git(repo, ['rev-parse', '--verify', 'HEAD']);
  } catch {
    throw new Error('The repository has no commits yet: a worktree needs one.');
  }
  let id = '';
  let path = '';
  for (let i = 0; i < 8; i++) {
    id = Math.random().toString(36).slice(2, 6);
    path = join(repo, '.claude', 'worktrees', `session-${id}`);
    if (!existsSync(path)) break;
  }
  const branch = `wt/${id}`;
  excludeWorktrees(repo);
  await git(repo, ['worktree', 'add', '-b', branch, path, 'HEAD']);
  await shareIgnored(git, repo, path);
  return { path, branch, repo };
}

/** Link the repo's dependency folders into the worktree and copy its .env files (both ignored, so git skips them). */
async function shareIgnored(git: Git, repo: string, path: string) {
  let list = '';
  try {
    list = await git(repo, ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '--no-empty-directory']);
  } catch {
    return;
  }
  for (const raw of list.split('\n')) {
    const rel = raw.trim().replace(/\/$/, '');
    if (!rel || rel.startsWith('.claude/worktrees') || rel.split('/').length > 3) continue;
    const name = rel.split('/').pop()!;
    const from = join(repo, rel);
    const to = join(path, rel);
    try {
      if (LINK_DIRS.has(name) && raw.endsWith('/')) {
        if (existsSync(to)) continue;
        mkdirSync(dirname(to), { recursive: true });
        symlinkSync(from, to, 'junction');
      } else if (COPY_FILE.test(rel) && !raw.endsWith('/') && !existsSync(to)) {
        mkdirSync(dirname(to), { recursive: true });
        copyFileSync(from, to);
      }
    } catch {
      /* best effort: the session can install what is missing */
    }
  }
}

/** Keep .claude/worktrees out of the repo's git status (the local exclude file, never .gitignore). */
export function excludeWorktrees(repo: string) {
  try {
    if (!existsSync(join(repo, '.git'))) return;
    const info = join(repo, '.git', 'info');
    mkdirSync(info, { recursive: true });
    const ex = join(info, 'exclude');
    const text = existsSync(ex) ? readFileSync(ex, 'utf8') : '';
    if (!/^\/?\.claude\/worktrees\/?$/m.test(text)) appendFileSync(ex, `${text && !text.endsWith('\n') ? '\n' : ''}.claude/worktrees/\n`);
  } catch {
    /* git status may list the worktree folder; harmless */
  }
}

/** The branch has had commits of its own (its reflog has more than the line that created it). */
async function worked(git: Git, repo: string, branch: string) {
  try {
    return (await git(repo, ['reflog', 'show', '--format=%H', `refs/heads/${branch}`, '--'])).trim().split('\n').filter(Boolean).length > 1;
  } catch {
    return false;
  }
}

/** What a session folder's worktree is, or undefined when the folder is not one (a plain checkout). */
export async function infoOf(git: Git, folder: string): Promise<WorktreeInfo | undefined> {
  const top = worktreeRootOf(folder);
  if (!top) return undefined;
  const repo = await repoOf(git, top);
  if (!repo || norm(repo) === norm(top)) return undefined;
  try {
    const [branch, into] = await Promise.all([git(top, ['rev-parse', '--abbrev-ref', 'HEAD']), git(repo, ['rev-parse', '--abbrev-ref', 'HEAD'])]).then((r) => r.map((x) => x.trim()));
    if (branch === 'HEAD' || into === 'HEAD') return { repo, branch, into, ahead: 0, behind: 0, merged: false }; // detached
    const counts = (await git(top, ['rev-list', '--left-right', '--count', `${branch}...${into}`])).trim().split(/\s+/).map(Number);
    const [ahead, behind] = [counts[0] || 0, counts[1] || 0];
    return { repo, branch, into, ahead, behind, merged: ahead === 0 && branch !== into && (await worked(git, repo, branch)) };
  } catch {
    return undefined;
  }
}

/**
 * Remove a worktree and its branch. The linked dependency folders go first (removing the link only, never
 * what it points at); Windows holds a folder a process still uses, so the removal retries for a few seconds.
 * force: also when it has uncommitted changes or an unmerged branch.
 */
export async function removeWorktree(git: Git, repo: string, path: string, branch: string | undefined, force: boolean) {
  if (existsSync(path)) {
    unlinkJunctions(path, 0);
    let err: unknown;
    for (let i = 0; i < 6; i++) {
      if (i) await new Promise((r) => setTimeout(r, 1000));
      try {
        await git(repo, ['worktree', 'remove', ...(force ? ['--force'] : []), path]);
        err = undefined;
        break;
      } catch (e) {
        err = e;
        if (/modified or untracked|is dirty|is locked/i.test(gitErr(e))) break; // refused: retrying will not change that
      }
    }
    if (err) throw err;
  }
  await git(repo, ['worktree', 'prune']).catch(() => {});
  if (branch && !queueBranch(branch)) await git(repo, ['branch', force ? '-D' : '-d', branch]).catch(() => {});
}

/** Delete every junction or symlink in the top levels of a worktree (not following it): git would leave them behind. */
function unlinkJunctions(dir: string, depth: number) {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  for (const n of names) {
    if (n === '.git') continue;
    const p = join(dir, n);
    try {
      const st = lstatSync(p);
      if (st.isSymbolicLink()) {
        try {
          rmdirSync(p); // a junction or directory link: removes the link itself
        } catch {
          unlinkSync(p);
        }
      } else if (st.isDirectory() && depth < 3 && !LINK_DIRS.has(n)) unlinkJunctions(p, depth + 1);
    } catch {
      /* left for git to report */
    }
  }
}

/** Merge a worktree's branch into what the main checkout has, then remove the worktree and branch. Returns an error to show. */
export async function mergeWorktree(git: Git, folder: string, beforeRemove: () => Promise<void>): Promise<string | undefined> {
  const w = await infoOf(git, folder);
  if (!w) return 'This session is not in a worktree.';
  const top = worktreeRootOf(folder)!;
  if ((await git(top, ['status', '--porcelain'])).trim()) return 'The worktree has uncommitted changes: commit them (or ask Claude to) first.';
  if (w.ahead > 0) {
    if ((await git(w.repo, ['status', '--porcelain', '--untracked-files=no'])).trim()) return `${basename(w.repo)} has uncommitted changes on ${w.into}: commit or stash them first.`;
    try {
      await git(w.repo, ['merge', '--no-ff', '-m', `Merge ${w.branch}`, w.branch]);
    } catch (e) {
      await git(w.repo, ['merge', '--abort']).catch(() => {});
      return `Conflicts with ${w.into}; nothing was merged. Ask the session to rebase on ${w.into}. (${gitErr(e)})`;
    }
  }
  try {
    await beforeRemove();
    await removeWorktree(git, w.repo, top, w.branch, false);
  } catch (e) {
    return `Merged, but the worktree could not be removed: ${gitErr(e)}`;
  }
}

/** Remove a worktree and its branch whatever they hold. */
export async function discardWorktree(git: Git, folder: string, beforeRemove: () => Promise<void>): Promise<string | undefined> {
  const top = worktreeRootOf(folder);
  const repo = top && (await repoOf(git, top));
  if (!top || !repo) return 'This session is not in a worktree.';
  const branch = (await git(top, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => '')).trim();
  try {
    await beforeRemove();
    await removeWorktree(git, repo, top, branch && branch !== 'HEAD' ? branch : undefined, true);
  } catch (e) {
    return `Could not remove the worktree: ${gitErr(e)}`;
  }
}

/** A worktree nothing was done in (no commits of its own, nothing uncommitted): safe to drop when its session closes. */
export async function untouched(git: Git, folder: string): Promise<boolean> {
  const w = await infoOf(git, folder);
  if (!w || w.ahead > 0 || queueBranch(w.branch)) return false;
  const top = worktreeRootOf(folder)!;
  try {
    return !(await git(top, ['status', '--porcelain'])).trim() && !(await worked(git, w.repo, w.branch));
  } catch {
    return false;
  }
}

/**
 * Tidy a repo's .claude/worktrees: remove worktrees whose branch is merged into what the main checkout has and
 * which are clean and not open in a session (`open`: folders in use), and folders git no longer knows that hold
 * nothing but links. Never touches the Queue's worktrees. Returns the names removed.
 */
export async function sweep(git: Git, repo: string, open: string[]): Promise<string[]> {
  const base = join(repo, '.claude', 'worktrees');
  if (!existsSync(base)) return [];
  const used = open.map(norm);
  const isOpen = (p: string) => used.some((u) => u === norm(p) || u.startsWith(norm(p) + '\\'));
  const removed: string[] = [];
  let list = '';
  try {
    list = await git(repo, ['worktree', 'list', '--porcelain']);
  } catch {
    return [];
  }
  const known = new Set<string>();
  for (const block of list.split(/\n\n+/)) {
    const path = /^worktree (.+)$/m.exec(block)?.[1]?.trim();
    const branch = /^branch refs\/heads\/(.+)$/m.exec(block)?.[1]?.trim();
    if (!path) continue;
    known.add(norm(path));
    if (!inWorktreeDir(path) || !branch || queueBranch(branch) || isOpen(path) || /^locked/m.test(block)) continue;
    const w = await infoOf(git, resolve(path));
    if (!w?.merged) continue;
    try {
      if ((await git(path, ['status', '--porcelain'])).trim()) continue;
      await removeWorktree(git, repo, resolve(path), branch, false);
      removed.push(basename(path));
    } catch {
      /* in use or refused: next sweep */
    }
  }
  // Leftovers git has forgotten (an earlier removal that could not delete links): only links inside, so nothing to lose.
  for (const n of readdirSync(base)) {
    const p = join(base, n);
    if (known.has(norm(p)) || isOpen(p)) continue;
    try {
      if (!lstatSync(p).isDirectory()) continue;
      const inside = readdirSync(p);
      if (!inside.every((x) => lstatSync(join(p, x)).isSymbolicLink())) continue;
      for (const x of inside) {
        try {
          rmdirSync(join(p, x));
        } catch {
          unlinkSync(join(p, x));
        }
      }
      rmdirSync(p);
      removed.push(n);
    } catch {
      /* leave it */
    }
  }
  return removed;
}

export const gitErr = (e: unknown) => {
  const x = e as { stderr?: string; stdout?: string; message?: string };
  return (x.stderr || x.message || String(e)).trim().split('\n').slice(-2).join(' ').slice(0, 300);
};
