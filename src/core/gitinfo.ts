// The Git unit in Details (docs/systems/sessions-and-panes.md, Details): what `git status --porcelain=v2 --branch` and
// `git log` print, read into numbers and rows. Pure; main runs git (src/main/ipc-git.ts).

export type GitStatus = {
  /** Undefined on a detached HEAD. */
  branch?: string;
  /** The remote branch it follows ('origin/main'); undefined for a local one. */
  upstream?: string;
  ahead: number;
  behind: number;
  /** Tracked files that differ from the last commit, each once; staged and modified can both count the same file. */
  changed: number;
  staged: number;
  modified: number;
  untracked: number;
};
export type GitLogRow = { hash: string; subject: string; /** Seconds. */ at: number };
export type LaneGitInfo = GitStatus & { stashes: number; /** The newest stash's name, the one Pop brings back. */ stash?: string; commits: GitLogRow[] };
export const GIT_OPS = ['fetch', 'pull', 'stash', 'stash-pop'] as const;
/** What Details may do to the repo itself. There is no push: that is the user's (ADR 0010). */
export type GitOp = (typeof GIT_OPS)[number];
export const GIT_ARGS: Record<GitOp, string[]> = {
  fetch: ['fetch'],
  pull: ['pull', '--ff-only'],
  stash: ['stash', 'push'],
  'stash-pop': ['stash', 'pop'],
};

export function parseGitStatus(text: string): GitStatus {
  const s: GitStatus = { ahead: 0, behind: 0, changed: 0, staged: 0, modified: 0, untracked: 0 };
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('# branch.head ')) {
      const b = line.slice(14).trim();
      if (b !== '(detached)') s.branch = b;
    } else if (line.startsWith('# branch.upstream ')) s.upstream = line.slice(18).trim();
    else if (line.startsWith('# branch.ab ')) {
      const m = /\+(\d+) -(\d+)/.exec(line);
      if (m) (s.ahead = Number(m[1])), (s.behind = Number(m[2]));
    } else if (/^[12] /.test(line)) {
      s.changed++;
      if (line[2] !== '.') s.staged++;
      if (line[3] !== '.') s.modified++;
    } else if (line.startsWith('u ')) s.changed++, s.modified++; // a merge conflict
    else if (line.startsWith('? ')) s.untracked++;
  }
  return s;
}

/** `git log --format=%h%x1f%s%x1f%ct`. */
export function parseGitLog(raw: string): GitLogRow[] {
  const out: GitLogRow[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const [hash, subject, at] = line.split('\x1f');
    if (hash && subject !== undefined && at) out.push({ hash, subject, at: Number(at) });
  }
  return out;
}

/** 'Clean', or '3 modified · 1 untracked'. */
export const treeWords = (s: GitStatus): string => [s.changed && `${s.changed} modified`, s.untracked && `${s.untracked} untracked`].filter(Boolean).join(' \u00b7 ') || 'Clean';
