// /stats: what Claude Code's Stats tab shows, worked out from its transcript files the way the CLI does
// (sessions, messages, active days, streaks, tokens by model). Read-only, bounded in files, bytes and time.
import { readdir, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

export type ModelUse = { inputTokens: number; outputTokens: number; cacheReadInputTokens: number; cacheCreationInputTokens: number };
/** One date range of the Stats tab (All time, Last 7 days, Last 30 days). Dates are UTC 'YYYY-MM-DD', as the CLI's. */
export type StatsRange = {
  totalSessions: number;
  totalMessages: number;
  /** Days from the first to the last session (All time), the denominator of 'Active days'. */
  totalDays: number;
  activeDays: number;
  currentStreak: number;
  longestStreak: number;
  longestSessionMs?: number;
  peakDay?: string;
  peakHour?: number;
  modelUsage: Record<string, ModelUse>;
  /** Messages per active day, oldest first (the heatmap). */
  daily: { date: string; messages: number }[];
  /** Tokens per model per day (input + output + cache read + cache write), oldest first, days with tokens only: the CLI's dailyModelTokens (the Models tab's 'Tokens per Day' chart). */
  dailyTokens: { date: string; byModel: Record<string, number> }[];
};
export type UsageStats = { all: StatsRange; d7: StatsRange; d30: StatsRange; partial: boolean };

const MAX_FILES = 8000;
const MAX_BYTES = 12 * 1024 * 1024 * 1024;
const MAX_FILE = 256 * 1024 * 1024;
const MAX_MS = 45_000;
/** Lines longer than this are not JSON-parsed (tool results); their few fields are read from the text. */
const BIG_LINE = 64 * 1024;
/** Claude Code's placeholder model on synthetic messages; never counted. */
const SYNTHETIC = '<synthetic>';

type Session = { date: string; ms: number; hour: number };
type Scan = { sessions: Session[]; messages: Map<string, number>; usage: Map<string, Record<string, ModelUse>>; partial: boolean };

const isoDate = (d: Date) => d.toISOString().slice(0, 10);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Every transcript: <projects>/<dir>/*.jsonl and <projects>/<dir>/<session>/subagents/agent-*.jsonl. */
async function transcripts(root: string): Promise<{ file: string; sub: boolean; mtime: number; size: number }[]> {
  const out: { file: string; sub: boolean; mtime: number; size: number }[] = [];
  let dirs: string[] = [];
  try {
    dirs = (await readdir(root, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => join(root, d.name));
  } catch {
    return out;
  }
  for (const dir of dirs) {
    let ents;
    try {
      ents = await readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    const add = async (file: string, sub: boolean) => {
      try {
        const st = await stat(file);
        out.push({ file, sub, mtime: st.mtimeMs, size: st.size });
      } catch {
        /* gone */
      }
    };
    for (const e of ents) {
      if (e.isFile() && e.name.endsWith('.jsonl')) await add(join(dir, e.name), false);
      else if (e.isDirectory()) {
        const sd = join(dir, e.name, 'subagents');
        try {
          for (const f of await readdir(sd)) if (f.startsWith('agent-') && f.endsWith('.jsonl')) await add(join(sd, f), true);
        } catch {
          /* none */
        }
      }
    }
  }
  return out;
}

type Entry = { at?: Date; model: string; usage?: Record<string, unknown> };

/** The JSON object that starts at text[from] ('{'), by brace depth (strings respected); undefined if cut. */
function objectAt(text: string, from: number): Record<string, unknown> | undefined {
  let depth = 0;
  let inStr = false;
  for (let i = from; i < text.length && i < from + 4000; i++) {
    const c = text[i];
    if (inStr) {
      if (c === '\\') i++;
      else if (c === '"') inStr = false;
    } else if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) {
      try {
        return JSON.parse(text.slice(from, i + 1)) as Record<string, unknown>;
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

/**
 * A user or assistant message line (main conversation only, unless sub is set): its time, and an assistant
 * reply's model and usage. Long lines (big tool results) skip JSON.parse and are read from the text: a user
 * line starts '..."type":"user","message":{', an assistant line puts its message first (model as the first
 * field, usage as the last object) and its own '"type":"assistant","uuid"' after it.
 */
function entry(line: string, sub: boolean): Entry | undefined {
  const user = line.includes('"type":"user"');
  const assistant = line.includes('"type":"assistant"');
  if (!user && !assistant) return undefined;
  if (line.length <= BIG_LINE) {
    let j: { type?: string; timestamp?: string; isSidechain?: boolean; message?: { model?: string; usage?: Record<string, unknown> } };
    try {
      j = JSON.parse(line);
    } catch {
      return undefined;
    }
    if ((j.type !== 'user' && j.type !== 'assistant') || typeof j.timestamp !== 'string') return undefined;
    if (sub && j.type !== 'assistant') return undefined; // a sub-agent's transcript adds tokens only
    if (!sub && j.isSidechain) return undefined;
    const at = new Date(j.timestamp);
    if (Number.isNaN(at.getTime())) return undefined;
    return { at, model: j.message?.model || 'unknown', usage: j.type === 'assistant' ? j.message?.usage : undefined };
  }
  const mi = line.indexOf('"message":{');
  if (mi < 0) return undefined;
  const head = line.slice(0, mi);
  if (!sub && head.includes('"isSidechain":true')) return undefined;
  if (head.endsWith('"type":"user",')) return sub ? undefined : { model: 'unknown' };
  if (!line.includes('"type":"assistant","uuid":"', mi)) return undefined;
  const mm = /"model":"([^"]{1,80})"/.exec(line.slice(mi, mi + 400));
  const ui = line.lastIndexOf('"usage":{');
  return { model: mm?.[1] ?? 'unknown', usage: ui > mi ? objectAt(line, ui + 8) : undefined };
}

async function scan(root: string, yieldable: boolean): Promise<Scan> {
  const started = Date.now();
  let slice = Date.now();
  const files = (await transcripts(root)).sort((a, b) => b.mtime - a.mtime);
  const res: Scan = { sessions: [], messages: new Map(), usage: new Map(), partial: files.length > MAX_FILES };
  let bytes = 0;
  for (const f of files.slice(0, MAX_FILES)) {
    if (Date.now() - started > MAX_MS || bytes + f.size > MAX_BYTES) {
      res.partial = true;
      break;
    }
    if (f.size > MAX_FILE) {
      res.partial = true;
      continue;
    }
    bytes += f.size;
    let text: string;
    try {
      text = await readFile(f.file, 'utf8');
    } catch {
      continue;
    }
    let first: Date | undefined;
    let last: Date | undefined;
    let n = 0;
    for (const line of text.split('\n')) {
      // On the main thread (no worker), yield every ~8 ms: a big transcript must not hold up the window.
      if (yieldable && ++n % 256 === 0 && Date.now() - slice > 8) {
        await new Promise((r) => setImmediate(r));
        slice = Date.now();
      }
      const e = entry(line, f.sub);
      if (!e) continue;
      // A huge line's own timestamp is not read: it lands on the one before it (transcripts are in order).
      const at = e.at ?? last;
      if (!at) continue;
      const day = isoDate(at);
      if (!first) first = at;
      last = at;
      if (!f.sub) res.messages.set(day, (res.messages.get(day) ?? 0) + 1);
      if (e.usage && e.model !== SYNTHETIC) {
        const byModel = res.usage.get(day) ?? {};
        const m = (byModel[e.model] ??= { inputTokens: 0, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 });
        m.inputTokens += num(e.usage.input_tokens);
        m.outputTokens += num(e.usage.output_tokens);
        m.cacheReadInputTokens += num(e.usage.cache_read_input_tokens);
        m.cacheCreationInputTokens += num(e.usage.cache_creation_input_tokens);
        res.usage.set(day, byModel);
      }
    }
    if (!f.sub && first && last) res.sessions.push({ date: isoDate(first), ms: last.getTime() - first.getTime(), hour: first.getHours() });
  }
  return res;
}

const dayNum = (d: string) => Math.floor(new Date(d).getTime() / 86_400_000);
const addDays = (d: string, n: number) => {
  const x = new Date(d);
  x.setUTCDate(x.getUTCDate() + n);
  return isoDate(x);
};

/** One range from the scan: sessions by their start date, messages and tokens by their own date (as the CLI). */
function range(sc: Scan, from?: string, days?: number): StatsRange {
  const inRange = (d: string) => !from || d >= from;
  const sessions = sc.sessions.filter((x) => inRange(x.date));
  const active = new Map<string, number>();
  for (const x of sessions) active.set(x.date, active.get(x.date) ?? 0);
  for (const [d, n] of sc.messages) if (inRange(d)) active.set(d, (active.get(d) ?? 0) + n);
  const daily = [...active].map(([date, messages]) => ({ date, messages })).sort((a, b) => a.date.localeCompare(b.date));
  const modelUsage: Record<string, ModelUse> = {};
  const dailyTokens: StatsRange['dailyTokens'] = [];
  for (const [d, byModel] of sc.usage) {
    if (!inRange(d)) continue;
    const day: Record<string, number> = {};
    for (const [m, u] of Object.entries(byModel)) {
      const n = u.inputTokens + u.outputTokens + u.cacheReadInputTokens + u.cacheCreationInputTokens;
      if (n > 0) day[m] = n;
    }
    if (Object.keys(day).length) dailyTokens.push({ date: d, byModel: day });
    for (const [m, u] of Object.entries(byModel)) {
      const t = (modelUsage[m] ??= { inputTokens: 0, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 });
      t.inputTokens += u.inputTokens;
      t.outputTokens += u.outputTokens;
      t.cacheReadInputTokens += u.cacheReadInputTokens;
      t.cacheCreationInputTokens += u.cacheCreationInputTokens;
    }
  }
  // Streaks: back from today over active dates; the longest run of consecutive ones.
  const set = new Set(daily.map((x) => x.date));
  let currentStreak = 0;
  for (let d = isoDate(new Date()); set.has(d); d = addDays(d, -1)) currentStreak++;
  let longestStreak = 0;
  let run = 0;
  let prev: string | undefined;
  for (const { date } of daily) {
    run = prev && dayNum(date) - dayNum(prev) === 1 ? run + 1 : 1;
    longestStreak = Math.max(longestStreak, run);
    prev = date;
  }
  const hours = new Map<number, number>();
  for (const x of sessions) hours.set(x.hour, (hours.get(x.hour) ?? 0) + 1);
  const peakHour = hours.size ? [...hours].reduce((a, b) => (b[1] > a[1] ? b : a))[0] : undefined;
  const peakDay = daily.length ? daily.reduce((a, b) => (b.messages > a.messages ? b : a)).date : undefined;
  const longest = sessions.reduce<number | undefined>((a, x) => (a === undefined || x.ms > a ? x.ms : a), undefined);
  let totalDays = days ?? 0;
  if (!days) {
    const firstSession = sessions.reduce<string | undefined>((a, x) => (!a || x.date < a ? x.date : a), undefined);
    const lastDay = daily.at(-1)?.date;
    totalDays = firstSession && lastDay ? dayNum(lastDay) - dayNum(firstSession) + 1 : 0;
  }
  return {
    totalSessions: sessions.length,
    totalMessages: [...sc.messages].reduce((n, [d, c]) => (inRange(d) ? n + c : n), 0),
    totalDays,
    activeDays: active.size,
    currentStreak,
    longestStreak,
    longestSessionMs: longest,
    peakDay,
    peakHour,
    modelUsage,
    daily,
    dailyTokens: dailyTokens.sort((a, b) => a.date.localeCompare(b.date)),
  };
}

/** All three ranges from one scan of a projects folder. yieldable: running on the main thread, so give way every ~8 ms. */
export async function computeStats(root: string, yieldable = false): Promise<UsageStats> {
  const sc = await scan(root, yieldable);
  const today = isoDate(new Date());
  return { all: range(sc), d7: range(sc, addDays(today, -6), 7), d30: range(sc, addDays(today, -29), 30), partial: sc.partial };
}

let cached: { at: number; stats: Promise<UsageStats> } | undefined;

/**
 * The Stats tab's numbers from one scan, kept for ten minutes so reopening /stats doesn't rescan. run does the
 * scan: main passes one that runs it in a worker thread (stats-worker.ts), so seconds of parsing never block IPC.
 */
export function usageStats(run: (root: string) => Promise<UsageStats> = (root) => computeStats(root, true)): Promise<UsageStats> {
  if (cached && Date.now() - cached.at < 10 * 60_000) return cached.stats;
  const root = join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'), 'projects');
  const stats = run(root);
  cached = { at: Date.now(), stats };
  stats.catch(() => (cached = undefined));
  return stats;
}

/** Fixed numbers for demo and screenshot runs (never the user's real transcripts). */
export function demoStats(): UsageStats {
  const today = new Date();
  const daily = Array.from({ length: 60 }, (_, i) => {
    const d = new Date(today);
    d.setUTCDate(d.getUTCDate() - (59 - i));
    return { date: isoDate(d), messages: (i * 37) % 11 === 0 ? 0 : 20 + ((i * 53) % 140) };
  }).filter((x) => x.messages > 0);
  const use = (i: number, o: number, r: number, w: number): ModelUse => ({ inputTokens: i, outputTokens: o, cacheReadInputTokens: r, cacheCreationInputTokens: w });
  const all: StatsRange = {
    totalSessions: 412,
    totalMessages: 18_930,
    totalDays: 60,
    activeDays: daily.length,
    currentStreak: 9,
    longestStreak: 21,
    longestSessionMs: 5 * 3_600_000 + 12 * 60_000,
    peakDay: daily[daily.length - 5]?.date,
    peakHour: 14,
    modelUsage: { 'claude-opus-5-5': use(2_100_000, 3_400_000, 210_000_000, 12_000_000), 'claude-sonnet-5': use(400_000, 900_000, 31_000_000, 2_500_000), 'claude-haiku-4-5': use(90_000, 120_000, 4_000_000, 300_000) },
    daily,
    dailyTokens: daily.map((d, i) => ({
      date: d.date,
      byModel: { 'claude-opus-5-5': d.messages * 41_000, ...(i % 3 ? { 'claude-sonnet-5': ((i * 71) % 90) * 9_000 } : {}), ...(i % 5 === 0 ? { 'claude-haiku-4-5': 300_000 + i * 4_000 } : {}) },
    })),
  };
  return { all, d7: { ...all, totalSessions: 51, totalMessages: 2_210, totalDays: 7, activeDays: 7, daily: daily.slice(-7), dailyTokens: all.dailyTokens.slice(-7) }, d30: { ...all, totalSessions: 190, totalMessages: 8_440, totalDays: 30, activeDays: 27, daily: daily.slice(-30), dailyTokens: all.dailyTokens.slice(-30) }, partial: false };
}
