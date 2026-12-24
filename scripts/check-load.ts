// Resume load path: times Session.load on real transcripts and fingerprints the final entries, so a change to
// the load path can be proved to give the same transcript. Prints only timings and hashes, never content.
//
//   npx tsx scripts/check-load.ts <configDir> <cwd> <sessionId>[:follow] ... [--save f | --compare f] [--module m]
//
// <configDir> is a scratch CLAUDE_CONFIG_DIR holding copies of real transcripts (projects/<cwd-dir>/<id>.jsonl
// plus <id>/subagents). Never point it at your real ~/.claude: a ':follow' load tails the file. --save writes
// the per-entry hashes and timings; --compare checks a later run against them (exit 1 on any difference).
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const flag = (n: string) => {
  const i = args.indexOf(n);
  if (i < 0) return undefined;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
};
const save = flag('--save');
const compare = flag('--compare');
// Another copy of session.ts to time instead (e.g. `git show HEAD~1:src/core/session.ts > src/core/session-old.ts`, deleted after).
const modulePath = flag('--module');
const [configDir, cwd, ...ids] = args;
if (!configDir || !cwd || !ids.length) {
  console.error('usage: check-load.ts <configDir> <cwd> <sessionId>[:follow] ... [--save f | --compare f]');
  process.exit(2);
}
process.env.CLAUDE_CONFIG_DIR = configDir;

type Run = { id: string; firstMs: number; totalMs: number; maxLagMs: number; loadingSeen: boolean; entries: string[]; agents: string; count: number };

/** Stable JSON: Maps, Sets and Dates spelled out; 'Resumed conversation' carries the load's own clock. */
function stable(v: unknown): string {
  return JSON.stringify(v, function (this: unknown, k, x) {
    const raw = (this as Record<string, unknown>)[k];
    if (raw instanceof Date) return `D${raw.getTime()}`;
    if (x instanceof Map) return { M: [...x.entries()] };
    if (x instanceof Set) return { S: [...x] };
    if (typeof x === 'function') return undefined;
    return x;
  });
}
const hash = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 16);

async function main() {
  const { Session } = (await import(modulePath ? pathToFileURL(resolve(modulePath)).href : '../src/core/session.js')) as typeof import('../src/core/session.js');
  const runs: Run[] = [];
  for (const spec of ids) {
    const [id, mode] = spec.split(':');
    const s = new Session(cwd);
    let first = 0;
    let loadingSeen = false;
    const t0 = performance.now();
    s.subscribe(() => {
      const st = s.state as { loading?: unknown; entries: unknown[] };
      if (st.loading) loadingSeen = true;
      if (!first && !st.loading && st.entries.length) first = performance.now() - t0;
    });
    // Event-loop stalls while loading: the longest gap between 5 ms ticks (what an IPC reply would wait).
    let last = performance.now();
    let maxLag = 0;
    const tick = setInterval(() => {
      const now = performance.now();
      maxLag = Math.max(maxLag, now - last - 5);
      last = now;
    }, 5);
    await s.load(id, 0, undefined, mode === 'follow' ? 'terminal' : undefined);
    const total = performance.now() - t0;
    clearInterval(tick);
    const st = s.state;
    const entries = st.entries.map((e) => {
      const x = { ...e } as Record<string, unknown>;
      if (x.kind === 'info' && x.text === 'Resumed conversation') delete x.at;
      return hash(stable(x));
    });
    const agents = hash(stable({ agents: st.agents, workflows: st.workflows, title: st.title, sessionId: st.sessionId, ctx: st.ctxTokens, follow: st.follow, tasks: st.tasks }));
    s.dispose();
    runs.push({ id: spec, firstMs: Math.round(first || total), totalMs: Math.round(total), maxLagMs: Math.round(maxLag), loadingSeen, entries, agents, count: entries.length });
  }

  const base: Run[] | undefined = compare ? JSON.parse(readFileSync(compare, 'utf8')) : undefined;
  let bad = false;
  for (const r of runs) {
    const b = base?.find((x) => x.id === r.id);
    let verdict = '';
    if (b) {
      const i = r.entries.findIndex((h, k) => h !== b.entries[k]);
      const same = i < 0 && r.count === b.count && r.agents === b.agents;
      if (!same) bad = true;
      verdict = same
        ? 'SAME'
        : `DIFF (${r.count} vs ${b.count} entries; first differing entry ${i < 0 ? Math.min(r.count, b.count) : i}; agents ${r.agents === b.agents ? 'same' : 'differ'})`;
      verdict += ` | before: first ${b.firstMs} ms, total ${b.totalMs} ms, max stall ${b.maxLagMs} ms`;
    }
    console.log(`${r.id}: ${r.count} entries | first entries ${r.firstMs} ms, total ${r.totalMs} ms, max stall ${r.maxLagMs} ms, loading flag ${r.loadingSeen ? 'seen' : 'not seen'}${verdict ? ` | ${verdict}` : ''}`);
  }
  if (save) writeFileSync(save, JSON.stringify(runs));
  process.exit(bad ? 1 : 0);
}
void main();
