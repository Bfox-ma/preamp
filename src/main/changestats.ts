/** Lines added and removed per file against HEAD (the changeStats channel). No Electron: tests/changestats.test.ts runs it on real repos. */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { ChangeStat } from './wire';

type Git = (args: string[]) => Promise<string>;
/** Keyed by lower-case relative path. No entry: not measured. */
export async function changeStatsOf(cwd: string, paths: string[], git: Git, hasHead: () => Promise<boolean>, countLines: (full: string) => Promise<{ lines: number; binary: boolean }>): Promise<Record<string, ChangeStat>> {
  const map: Record<string, ChangeStat> = {};
  const key = (p: string) => p.replace(/\\/g, '/').toLowerCase();
  // 'src/{a.ts => b.ts}' or 'a.ts => b.ts' -> the new name.
  const renamed = (p: string) => (p.includes('{') ? p.replace(/\{[^{}]* => ([^{}]*)\}/, '$1').replace(/\/\//g, '/') : p.split(' => ').pop()!);
  try {
    const head = await hasHead();
    if (head) {
      // One git run for both: --raw lines (':<modes> <shas> <status>\t<path>[\t<new path>]') give the status,
      // --numstat lines the counts.
      const out = await git(['diff', '--raw', '--numstat', '-M', '--relative', 'HEAD']);
      const statusOf = new Map<string, string>();
      const movedTo = new Map<string, string>();
      for (const line of out.split(/\r?\n/)) {
        if (!line) continue;
        if (line.startsWith(':')) {
          const [meta, a, b] = line.split('\t');
          statusOf.set(key(b ?? a ?? ''), meta.split(' ').pop() ?? '');
          if (b) movedTo.set(key(a ?? ''), key(b));
          continue;
        }
        const [a, d, ...rest] = line.split('\t');
        if (!rest.length) continue;
        map[key(renamed(rest.join('\t')))] = { add: Number(a) || 0, del: Number(d) || 0, binary: a === '-' };
      }
      for (const [k, st] of statusOf) {
        const m = map[k];
        if (!m) continue;
        m.status = st[0] === 'A' ? 'new' : st[0] === 'D' ? 'deleted' : st[0] === 'R' ? 'renamed' : undefined;
      }
      // Git counts a rename under its new name. Asked for by the old one alone, that count is all there is of it.
      const asked = new Set(paths.map(key));
      for (const [from, to] of movedTo) if (!map[from] && map[to]) map[from] = asked.has(to) ? { add: 0, del: 0, status: 'renamed' } : map[to];
    }
    const want = paths.filter((p) => !map[key(p)]).slice(0, 200);
    if (want.length) {
      const fresh = (await git(['ls-files', '--others', '--exclude-standard', '--', ...want])) + (head ? '' : await git(['ls-files', '--cached', '--', ...want]));
      for (const f of new Set(fresh.split(/\r?\n/).filter(Boolean))) {
        const c = await countLines(join(cwd, f));
        map[key(f)] = { add: c.lines, del: 0, status: 'new', binary: c.binary || undefined };
      }
      const left = head ? want.filter((p) => !map[key(p)]) : [];
      if (left.length) {
        const committed = new Set((await git(['ls-tree', '-r', '--name-only', 'HEAD', '--', ...left])).split(/\r?\n/).filter(Boolean).map(key));
        // In HEAD and in no diff, or in neither HEAD nor the folder. There but not in HEAD: git ignores it, nothing measured it.
        for (const p of left) if (committed.has(key(p)) || !existsSync(join(cwd, p))) map[key(p)] = { add: 0, del: 0, status: 'same' };
      }
    }
  } catch {
    // Not a repo, or git missing: no counts (the preview says why).
  }
  return map;
}
