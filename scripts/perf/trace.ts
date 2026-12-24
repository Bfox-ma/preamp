// Chrome trace (renderer, Tracing domain) and CPU profile (main process, Profiler domain) capture,
// plus summaries: self / inclusive time per function and time per timeline event type.

import { writeFileSync } from 'node:fs';
import type { Cdp } from './cdp';

const CATEGORIES = [
  'devtools.timeline',
  'disabled-by-default-devtools.timeline',
  'disabled-by-default-devtools.timeline.frame',
  'disabled-by-default-devtools.timeline.stack',
  'v8.execute',
  'disabled-by-default-v8.cpu_profiler',
  'blink.user_timing',
  'latencyInfo',
  'toplevel',
  'loading',
];

export async function startTrace(page: Cdp) {
  await page.send('Tracing.start', {
    transferMode: 'ReportEvents',
    traceConfig: { includedCategories: CATEGORIES, recordMode: 'recordAsMuchAsPossible' },
  });
}

export async function stopTrace(page: Cdp): Promise<any[]> {
  const events: any[] = [];
  const offData = page.on('Tracing.dataCollected', (p) => events.push(...p.value));
  const done = new Promise<void>((res) => {
    const off = page.on('Tracing.tracingComplete', () => (off(), res()));
  });
  await page.send('Tracing.end');
  await done;
  offData();
  return events;
}

export function saveTrace(file: string, events: any[]) {
  writeFileSync(file, JSON.stringify({ traceEvents: events }));
}

export async function startMainProfile(main: Cdp) {
  await main.send('Profiler.enable');
  await main.send('Profiler.setSamplingInterval', { interval: 250 });
  await main.send('Profiler.start');
}

export async function stopMainProfile(main: Cdp): Promise<any> {
  const { profile } = await main.send('Profiler.stop');
  await main.send('Profiler.disable');
  return profile;
}

type Frame = { functionName?: string; url?: string; lineNumber?: number; columnNumber?: number };
type Node = { id: number; callFrame: Frame; parent?: number };
export type FnRow = { fn: string; selfMs: number; totalMs: number };

const keyOf = (f: Frame) => {
  let name = f.functionName || '(anonymous)';
  if (name.length > 60) name = `${name.slice(0, 57)}...`; // Shiki grammar RegExps are kilobytes long
  if (!f.url) return name;
  const file = f.url.split(/[\\/]/).pop()!.replace(/\?.*$/, '');
  return `${name} ${file}:${(f.lineNumber ?? 0) + 1}`;
};

/** Aggregate samples into self and inclusive time per function. dts in microseconds. */
function aggregate(nodes: Map<number, Node>, samples: number[], dts: number[]): { rows: FnRow[]; totalMs: number } {
  const self = new Map<string, number>();
  const total = new Map<string, number>();
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    const dt = (dts[i] ?? 0) / 1000;
    if (dt <= 0 || dt > 100) continue; // gaps between chunks
    const n = nodes.get(samples[i]);
    if (!n) continue;
    const k = keyOf(n.callFrame);
    if (k === '(idle)') continue;
    sum += dt;
    self.set(k, (self.get(k) ?? 0) + dt);
    const seen = new Set<string>();
    for (let p: Node | undefined = n; p; p = p.parent !== undefined ? nodes.get(p.parent) : undefined) {
      const pk = keyOf(p.callFrame);
      if (seen.has(pk)) continue;
      seen.add(pk);
      total.set(pk, (total.get(pk) ?? 0) + dt);
    }
  }
  const rows = [...self.keys(), ...total.keys()]
    .filter((k, i, a) => a.indexOf(k) === i && k !== '(root)')
    .map((fn) => ({ fn, selfMs: +(self.get(fn) ?? 0).toFixed(1), totalMs: +(total.get(fn) ?? 0).toFixed(1) }));
  return { rows, totalMs: +sum.toFixed(1) };
}

export function summarizeCpuProfile(profile: any) {
  const nodes = new Map<number, Node>();
  for (const n of profile.nodes) nodes.set(n.id, { id: n.id, callFrame: n.callFrame });
  for (const n of profile.nodes) for (const c of n.children ?? []) {
    const x = nodes.get(c);
    if (x) x.parent = n.id;
  }
  return aggregate(nodes, profile.samples, profile.timeDeltas);
}

/** Renderer main thread (CrRendererMain) of the busiest renderer: per-function CPU time and per-event-type time. */
export function summarizeTrace(events: any[]) {
  const threadName = new Map<string, string>();
  for (const e of events) if (e.ph === 'M' && e.name === 'thread_name') threadName.set(`${e.pid}:${e.tid}`, e.args?.name);
  // CPU samples per (pid, profile id).
  const profiles = new Map<string, { thread: string; nodes: Map<number, Node>; samples: number[]; dts: number[] }>();
  for (const e of events) {
    if (e.name !== 'Profile' && e.name !== 'ProfileChunk') continue;
    const key = `${e.pid}:${e.id}`;
    let p = profiles.get(key);
    if (!p) profiles.set(key, (p = { thread: `${e.pid}:${e.tid}`, nodes: new Map(), samples: [], dts: [] }));
    const cp = e.args?.data?.cpuProfile;
    if (cp?.nodes) for (const n of cp.nodes) p.nodes.set(n.id, { id: n.id, callFrame: n.callFrame, parent: n.parent });
    if (cp?.samples) p.samples.push(...cp.samples);
    if (e.args?.data?.timeDeltas) p.dts.push(...e.args.data.timeDeltas);
  }
  let best: { thread: string; nodes: Map<number, Node>; samples: number[]; dts: number[] } | undefined;
  for (const p of profiles.values()) {
    if (threadName.get(p.thread) !== 'CrRendererMain') continue;
    if (!best || p.samples.length > best.samples.length) best = p;
  }
  const cpu = best ? aggregate(best.nodes, best.samples, best.dts) : { rows: [], totalMs: 0 };
  // Timeline event types on that thread (complete events only).
  const mainTid = best?.thread ?? [...threadName.entries()].find(([, n]) => n === 'CrRendererMain')?.[0];
  const byName = new Map<string, number>();
  let busy = 0;
  for (const e of events) {
    if (`${e.pid}:${e.tid}` !== mainTid || e.ph !== 'X' || typeof e.dur !== 'number') continue;
    if (e.name === 'RunTask' || e.name === 'ThreadControllerImpl::RunTask') {
      busy += e.dur / 1000;
      continue;
    }
    byName.set(e.name, (byName.get(e.name) ?? 0) + e.dur / 1000);
  }
  const timeline = [...byName.entries()].sort((a, b) => b[1] - a[1]).slice(0, 14).map(([name, ms]) => ({ name, ms: +ms.toFixed(1) }));
  return { cpuTotalMs: cpu.totalMs, busyMs: +busy.toFixed(1), self: top(cpu.rows, 'selfMs'), inclusive: top(cpu.rows, 'totalMs'), timeline };
}

export const top = (rows: FnRow[], by: 'selfMs' | 'totalMs', n = 15) => [...rows].sort((a, b) => b[by] - a[by]).slice(0, n);
