// Usage (docs/systems/accounts-and-limits.md, design Y2 + 6A, 2026-12-09): which session used how much of which
// account, when. Two logs in %APPDATA%/quill/usage.json, kept 35 days: each finished turn (its session, the account
// its process ran on, its tokens and API-equivalent cost) and each change of an account's 5-hour / weekly % as Claude
// reports it (samples). Claude reports only an account's total, so a session's share of a 5-hour window is an
// estimate: the window's rise (its last % in the range, minus where it stood before the range) split between the
// sessions that ran on it in proportion to their cost. Use from outside the app shows up as the part no session got.
import { readFileSync, writeFileSync } from 'node:fs';

export type UsageTurn = { at: number; sid: string; name: string; root: string; acct: string; tokens: number; cost: number };
export type UsageSample = { at: number; acct: string; five?: number; week?: number; reset?: number };
type File = { turns: UsageTurn[]; samples: UsageSample[] };

const KEEP_MS = 35 * 86_400_000;
let file = '';
let data: File = { turns: [], samples: [] };
let writable = true;
let timer: ReturnType<typeof setTimeout> | undefined;

export function loadUsage(path: string, canWrite: boolean) {
  file = path;
  writable = canWrite;
  try {
    const j = JSON.parse(readFileSync(path, 'utf8')) as Partial<File>;
    data = { turns: Array.isArray(j.turns) ? j.turns : [], samples: Array.isArray(j.samples) ? j.samples : [] };
  } catch {
    data = { turns: [], samples: [] };
  }
}

/** Written at most every 5 s (samples can come often). */
function save() {
  if (!writable || !file || timer) return;
  timer = setTimeout(() => {
    timer = undefined;
    const cut = Date.now() - KEEP_MS;
    data.turns = data.turns.filter((t) => t.at >= cut);
    data.samples = data.samples.filter((s) => s.at >= cut);
    try {
      writeFileSync(file, JSON.stringify(data));
    } catch {
      /* next write tries again */
    }
  }, 5000);
}

export function addTurn(t: UsageTurn) {
  if (!t.acct || (t.tokens <= 0 && t.cost <= 0)) return;
  data.turns.push(t);
  save();
}

/** An account's limits as last reported; kept only when a number moved. */
export function addSample(acct: string, five?: number, week?: number, reset?: number) {
  if (!acct || (five === undefined && week === undefined)) return;
  const last = [...data.samples].reverse().find((s) => s.acct === acct);
  const r = (v?: number) => (v === undefined ? undefined : Math.round(v * 10) / 10);
  if (last && r(last.five) === r(five) && r(last.week) === r(week) && last.reset === reset) return;
  data.samples.push({ at: Date.now(), acct, five: r(five), week: r(week), reset });
  save();
}

/** Where an account's 5-hour window is heading (the limits hover card): its rise over the last hour of samples in
 *  the current window, carried on to the reset. pace: the % it would read at the reset (over 100 means it runs out
 *  first, at outAt). None while there is under ten minutes of movement to go on. */
export type LimitPace = { pace: number; outAt?: number };
export function limitPace(now = Date.now()): Record<string, LimitPace> {
  const out: Record<string, LimitPace> = {};
  const byAcct = new Map<string, UsageSample[]>();
  for (const s of data.samples) if (s.five !== undefined && s.at >= now - 3_600_000) (byAcct.get(s.acct) ?? byAcct.set(s.acct, []).get(s.acct)!).push(s);
  for (const [acct, list] of byAcct) {
    const last = list[list.length - 1];
    if (!last.reset || last.reset * 1000 <= now) continue;
    const win = list.filter((s) => s.reset === last.reset);
    const first = win[0];
    if (!first || last.at - first.at < 600_000) continue;
    const rate = (last.five! - first.five!) / (last.at - first.at);
    const left = last.reset * 1000 - now;
    const pace = Math.max(last.five!, last.five! + rate * left);
    out[acct] = { pace: Math.round(pace), outAt: rate > 0 && pace > 100 ? Math.round(now + (100 - last.five!) / rate) : undefined };
  }
  return out;
}

export type UsageRow = { sid: string; name: string; root: string; acct: string; from: number; to: number; tokens: number; cost: number; turns: number; share: number; turnTimes: number[] };
export type UsageAccount = { acct: string; share: number; now?: number; week?: number; reset?: number; cost: number };
export type UsageWire = { from: number; to: number; slotMs: number; samples: UsageSample[]; rows: UsageRow[]; accounts: UsageAccount[]; cost: number };

/** Everything the Usage screen draws for [from, to]: the samples in it (plus the last one before, so lines start
 *  where they stood), one row per session per account with its estimated share, and each account's totals. */
export function usageIn(from: number, to: number, slotMs: number): UsageWire {
  const turns = data.turns.filter((t) => t.at >= from && t.at <= to);
  const samples = data.samples.filter((s) => s.at >= from && s.at <= to);
  const before = new Map<string, UsageSample>();
  for (const s of data.samples) if (s.at < from) before.set(s.acct, s);
  for (const s of before.values()) samples.unshift({ ...s, at: from });
  // Each account's rise in the range, window by window: a reset (the % falls) starts again from zero.
  const rise = new Map<string, number>();
  const accts = new Set([...turns.map((t) => t.acct), ...samples.map((s) => s.acct)]);
  for (const a of accts) {
    let total = 0;
    let prev: number | undefined;
    for (const s of samples.filter((x) => x.acct === a && x.five !== undefined)) {
      if (prev !== undefined) total += s.five! >= prev ? s.five! - prev : s.five!;
      prev = s.five;
    }
    rise.set(a, total);
  }
  const rows = new Map<string, UsageRow>();
  for (const t of turns) {
    const k = `${t.sid}|${t.acct}`;
    const r = rows.get(k) ?? { sid: t.sid, name: t.name, root: t.root, acct: t.acct, from: t.at, to: t.at, tokens: 0, cost: 0, turns: 0, share: 0, turnTimes: [] };
    r.name = t.name;
    r.to = Math.max(r.to, t.at);
    r.from = Math.min(r.from, t.at);
    r.tokens += t.tokens;
    r.cost += t.cost;
    r.turns++;
    r.turnTimes.push(t.at);
    rows.set(k, r);
  }
  const accounts: UsageAccount[] = [];
  for (const a of accts) {
    const mine = [...rows.values()].filter((r) => r.acct === a);
    const cost = mine.reduce((n, r) => n + r.cost, 0);
    const up = rise.get(a) ?? 0;
    for (const r of mine) r.share = cost > 0 ? (up * r.cost) / cost : 0;
    const last = [...data.samples].reverse().find((s) => s.acct === a);
    accounts.push({ acct: a, share: up, now: last?.five, week: last?.week, reset: last?.reset, cost });
  }
  return {
    from,
    to,
    slotMs,
    samples,
    rows: [...rows.values()].sort((x, y) => y.share - x.share || y.cost - x.cost),
    accounts,
    cost: turns.reduce((n, t) => n + t.cost, 0),
  };
}

/** Demo and screenshot runs: a made-up day for two accounts (never written; demo loads the file read-only). */
export function demoUsage(names: string[], now = Date.now()) {
  if (data.turns.length || data.samples.length) return;
  const start = now - 9 * 3_600_000;
  const accts: [string, number][] = [['default', 0], ['demo-ops', 1]];
  for (const [acct, k] of accts) {
    let five = 0;
    let week = k ? 30 : 48;
    let windowStart = start;
    for (let at = start; at <= now; at += 600_000) {
      if (at - windowStart > 5 * 3_600_000) {
        five = 0;
        windowStart = at;
      }
      const busy = Math.sin((at - start) / 3_600_000 + k * 2) > -0.2;
      const step = busy ? 1.4 + (k ? 1.1 : 0.6) * Math.abs(Math.sin(at / 1_700_000)) : 0.1;
      five = Math.min(99, five + step);
      week = Math.min(99, week + step / 9);
      data.samples.push({ at, acct, five: Math.round(five * 10) / 10, week: Math.round(week * 10) / 10, reset: Math.floor((windowStart + 5 * 3_600_000) / 1000) });
      if (busy) {
        // A few sessions per account, each working in a block of about an hour and a half.
        const mine = names.filter((_, j) => j % 2 === k);
        const list = mine.length ? mine : names;
        const name = list[Math.floor((at - start) / 5_400_000 + k) % list.length] ?? 'Session';
        data.turns.push({ at, sid: `demo-${acct}-${name}`, name, root: '', acct, tokens: 20_000 + Math.round(Math.abs(Math.sin(at)) * 60_000), cost: 0.05 + Math.abs(Math.sin(at / 7)) * 0.3 });
      }
    }
  }
}
