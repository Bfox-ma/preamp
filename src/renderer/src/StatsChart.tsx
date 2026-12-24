// /stats extras copied from Claude Code 2.1.325: the Models tab's 'Tokens per Day' chart (its asciichart plot,
// date labels and legend) and ctrl+s, which draws the tab as a PNG (its ansiToPng) and puts it on the clipboard.
import React from 'react';
import type { ModelUse, StatsRange } from '../../main/index';

/** One run of text in one colour: a stats line for the screen and for the PNG alike. */
export type Seg = { t: string; c?: string; b?: boolean };
export type Line = Seg[];

/** The theme's suggestion, success and warning colours (Arctic Slate), the CLI's series colours in that order. */
export const SERIES = ['#88c0d0', '#74ba68', '#ebcb8b'];
/** The theme's claude colour (values), Claude Code's heatmap orange, ANSI gray / magenta as its PNG draws them. */
const CLAUDE = '#88c0d0';
const HEAT = '#da7756';
const GRAY = '#666666';
const MAGENTA = '#bc3fbc';

const useTotal = (u: ModelUse) => u.inputTokens + u.outputTokens + u.cacheReadInputTokens + u.cacheCreationInputTokens;
/** Claude Code's compact number: 1234 -> 1.2k, 16546824829 -> 16.5b. */
export const compact = (n: number) => new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(n).toLowerCase();
export const modelName = (m: string) => {
  const x = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/i.exec(m);
  return x ? `${x[1][0].toUpperCase()}${x[1].slice(1)} ${x[2]}${x[3] ? `.${x[3]}` : ''}` : m;
};
/** '9d 23h 35m', '2h 4m', '45s'. */
export const span = (ms: number) => {
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return [d && `${d}d`, (d || h) && `${h}h`, `${m}m`].filter(Boolean).join(' ');
};
const shortDay = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
export const sortedModels = (u: Record<string, ModelUse>) => Object.entries(u).sort((a, b) => useTotal(b[1]) - useTotal(a[1]));
const pct = (u: ModelUse, total: number) => (total <= 0 ? '0.0' : ((useTotal(u) / total) * 100).toFixed(1));

// ---------------------------------------------------------------- the chart

/** asciichart's plot() as Claude Code bundles it: rows of cells, each cell one Seg (a y label is one cell). */
function plot(series: number[][], height: number, colors: string[], format: (v: number) => string): Line[] {
  let min = series[0][0];
  let max = series[0][0];
  for (const s of series) for (const v of s) (min = Math.min(min, v)), (max = Math.max(max, v));
  const range = Math.abs(max - min);
  const offset = 3;
  const ratio = range !== 0 ? height / range : 1;
  const min2 = Math.round(min * ratio);
  const max2 = Math.round(max * ratio);
  const rows = Math.abs(max2 - min2);
  const width = Math.max(...series.map((s) => s.length)) + offset;
  const z: Seg[][] = Array.from({ length: rows + 1 }, () => Array.from({ length: width }, () => ({ t: ' ' })));
  for (let y = min2; y <= max2; ++y) {
    const label = format(rows > 0 ? max - ((y - min2) * range) / rows : y);
    z[y - min2][Math.max(offset - label.length, 0)] = { t: label };
    z[y - min2][offset - 1] = { t: y === 0 ? '┼' : '┤' };
  }
  series.forEach((s, j) => {
    const c = colors[j % colors.length];
    const y0 = Math.round(s[0] * ratio) - min2;
    z[rows - y0][offset - 1] = { t: '┼', c };
    for (let x = 0; x < s.length - 1; x++) {
      const a = Math.round(s[x] * ratio) - min2;
      const b = Math.round(s[x + 1] * ratio) - min2;
      if (a === b) z[rows - a][x + offset] = { t: '─', c };
      else {
        z[rows - b][x + offset] = { t: a > b ? '╰' : '╭', c };
        z[rows - a][x + offset] = { t: a > b ? '╮' : '╯', c };
        for (let y = Math.min(a, b) + 1; y < Math.max(a, b); y++) z[rows - y][x + offset] = { t: '│', c };
      }
    }
  });
  return z;
}

const yLabel = (v: number) => (v >= 999950000 ? `${(v / 1e9).toFixed(1)}B` : v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : v >= 1000 ? `${(v / 1000).toFixed(0)}k` : v.toFixed(0)).padStart(6);

/** The dates under the chart: two to four of them, from 'pad' columns in. */
function xLabels(days: { date: string }[], pad: number): string {
  if (!days.length) return '';
  const n = Math.min(4, Math.max(2, Math.floor(days.length / 8)));
  const step = Math.floor((days.length - 6) / (n - 1)) || 1;
  let out = ' '.repeat(pad);
  let end = 0;
  for (let i = 0; i < n; i++) {
    const pos = Math.min(i * step, days.length - 1);
    const label = shortDay(days[pos].date);
    out += ' '.repeat(Math.max(1, pos - end)) + label;
    end = pos + label.length;
  }
  return out;
}

export type TokenChart = { rows: Line[]; xAxis: string; legend: { model: string; color: string }[] };

/**
 * The CLI's 'Tokens per Day' (claude.exe Wi): the last 52 days with tokens (fewer are stretched to fill), one
 * line for each of the top three models that used any, eight rows high. null when under two days or no models.
 */
export function tokenChart(daily: StatsRange['dailyTokens'], models: string[], columns = 80): TokenChart | null {
  if (daily.length < 2 || !models.length) return null;
  const pad = 7;
  const want = Math.min(52, Math.max(20, columns - pad));
  let days = daily;
  if (daily.length >= want) days = daily.slice(-want);
  else {
    const each = Math.floor(want / daily.length);
    days = daily.flatMap((d) => Array.from({ length: each }, () => d));
  }
  const series: number[][] = [];
  const legend: TokenChart['legend'] = [];
  for (const m of models.slice(0, 3)) {
    const s = days.map((d) => d.byModel[m] || 0);
    if (!s.some((v) => v > 0)) continue;
    series.push(s);
    legend.push({ model: modelName(m), color: SERIES[(series.length - 1) % SERIES.length] });
  }
  if (!series.length) return null;
  return { rows: plot(series, 8, SERIES.slice(0, series.length), yLabel), xAxis: xLabels(days, pad), legend };
}

/** The chart block above the Models tab's range selector: bold title, the plot, dim dates, the legend. */
export function TokensPerDay({ chart }: { chart: TokenChart }) {
  return (
    <div className="stats-chart">
      <div className="stats-b">Tokens per Day</div>
      <div className="stats-plot">
        {chart.rows.map((r, i) => (
          <div key={i}>
            <Segs line={r} />
          </div>
        ))}
      </div>
      <div className="dim stats-plot">{chart.xAxis}</div>
      <div>
        {chart.legend.map((l, i) => (
          <React.Fragment key={l.model}>
            {i > 0 && ' · '}
            <span style={{ color: l.color }}>●</span> {l.model}
          </React.Fragment>
        ))}
      </div>
    </div>
  );
}

function Segs({ line }: { line: Line }) {
  return (
    <>
      {line.map((s, i) =>
        s.c || s.b ? (
          <span key={i} style={s.c ? { color: s.c } : undefined} className={s.b ? 'stats-b' : undefined}>
            {s.t}
          </span>
        ) : (
          <React.Fragment key={i}>{s.t}</React.Fragment>
        ),
      )}
    </>
  );
}

// ---------------------------------------------------------------- ctrl+s: the tab as a picture

const width = (l: Line) => l.reduce((n, s) => n + [...s.t].length, 0);
const plain = (t: string): Seg => ({ t });

/** The heatmap as the CLI's copy draws it (Zo at 56 columns: 52 weeks), with its quartile shades. */
function heatLines(daily: StatsRange['daily']): Line[] {
  const weeks = 52;
  const by = new Map(daily.map((d) => [d.date, d.messages]));
  const counts = daily.map((d) => d.messages).filter((n) => n > 0).sort((a, b) => a - b);
  const q = (p: number) => counts[Math.floor(counts.length * p)] ?? 0;
  const [p25, p50, p75] = [q(0.25), q(0.5), q(0.75)];
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const start = new Date(today);
  start.setDate(today.getDate() - today.getDay() - (weeks - 1) * 7);
  const rows: Line[] = Array.from({ length: 7 }, () => []);
  const months: number[] = [];
  let last = -1;
  const day = new Date(start);
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  for (let w = 0; w < weeks; w++)
    for (let r = 0; r < 7; r++) {
      if (day > today) rows[r].push(plain(' '));
      else {
        if (r === 0 && day.getMonth() !== last) months.push((last = day.getMonth()));
        const n = by.get(iso(day)) ?? 0;
        const lvl = !n || !counts.length ? 0 : n >= p75 ? 4 : n >= p50 ? 3 : n >= p25 ? 2 : 1;
        rows[r].push(lvl ? { t: ' ░▒▓█'[lvl], c: HEAT } : { t: '·', c: GRAY });
      }
      day.setDate(day.getDate() + 1);
    }
  const NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const each = Math.floor(weeks / Math.max(months.length, 1));
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  return [
    [plain('    ' + months.map((m) => NAMES[m].padEnd(each)).join(''))],
    ...rows.map((cells, r) => [plain(([1, 3, 5].includes(r) ? DAYS[r] : '   ') + ' '), ...cells]),
    [],
    [plain('    Less '), ...['░', '▒', '▓', '█'].flatMap((c, i) => [...(i ? [plain(' ')] : []), { t: c, c: HEAT }]), plain(' More')],
  ];
}

/** The Overview as the CLI copies it (claude.exe kf): heatmap, the two-column facts, token split, the comparison. */
function overviewLines(r: StatsRange, days: number, fact: string): Line[] {
  const out: Line[] = [];
  const pair = (k1: string, v1: string, k2: string, v2: string): Line => {
    const left = `${k1}:`.padEnd(18);
    return [plain(left), { t: v1, c: CLAUDE }, plain(' '.repeat(Math.max(2, 40 - (left.length + v1.length))) + `${k2}:`.padEnd(18)), { t: v2, c: CLAUDE }];
  };
  if (r.daily.length) out.push(...heatLines(r.daily), []);
  const models = sortedModels(r.modelUsage);
  const total = models.reduce((n, [, u]) => n + useTotal(u), 0);
  if (models[0]) out.push(pair('Favorite model', modelName(models[0][0]), 'Total tokens', compact(total)));
  out.push([]);
  out.push(pair('Sessions', compact(r.totalSessions), 'Longest session', r.longestSessionMs !== undefined ? span(r.longestSessionMs) : 'N/A'));
  const dd = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;
  out.push(pair('Current streak', dd(r.currentStreak), 'Longest streak', dd(r.longestStreak)));
  out.push(pair('Active days', `${r.activeDays}/${days}`, 'Peak hour', r.peakHour !== undefined ? `${r.peakHour}:00-${r.peakHour + 1}:00` : 'N/A'));
  if (total > 0) {
    const sum = (k: keyof ModelUse) => models.reduce((n, [, u]) => n + u[k], 0);
    out.push([{ t: `Input ${compact(sum('inputTokens'))} · Output ${compact(sum('outputTokens'))} · Cache read ${compact(sum('cacheReadInputTokens'))} · Cache write ${compact(sum('cacheCreationInputTokens'))}`, c: GRAY }]);
  }
  out.push([]);
  out.push([{ t: fact, c: CLAUDE }]);
  out.push([{ t: `Stats from the last ${days} ${days === 1 ? 'day' : 'days'}`, c: GRAY }]);
  return out;
}

/** The Models tab as the CLI copies it (claude.exe Tf): the chart, favourite and total, the top three models. */
function modelLines(r: StatsRange): Line[] {
  const models = sortedModels(r.modelUsage);
  if (!models.length) return [[{ t: 'No model usage data available', c: GRAY }]];
  const total = models.reduce((n, [, u]) => n + useTotal(u), 0);
  const out: Line[] = [];
  const chart = tokenChart(r.dailyTokens, models.map(([m]) => m), 80);
  if (chart) {
    out.push([{ t: 'Tokens per Day', b: true }], ...chart.rows, [{ t: chart.xAxis, c: GRAY }]);
    out.push(chart.legend.flatMap((l, i) => [...(i ? [plain(' · ')] : []), { t: '●', c: l.color }, plain(` ${l.model}`)]), []);
  }
  out.push([plain('★ Favorite: '), { t: modelName(models[0][0]), c: MAGENTA, b: true }, plain(' · ◯ Total: '), { t: compact(total), c: MAGENTA }, plain(' tokens')], []);
  for (const [m, u] of models.slice(0, 3)) {
    out.push([plain('● '), { t: modelName(m), b: true }, plain(' '), { t: `(${pct(u, total)}%)`, c: GRAY }]);
    out.push([plain(`  In: ${compact(u.inputTokens)} · Out: ${compact(u.outputTokens)}`)]);
    out.push([plain(`  Cache: ${compact(u.cacheReadInputTokens)} read · ${compact(u.cacheCreationInputTokens)} write`)]);
  }
  return out;
}

/** What ctrl+s copies (claude.exe wf): the tab's lines, trailing blanks dropped, a gray '/stats' at the end of the last. */
export function copyLines(tab: 'Overview' | 'Models', r: StatsRange, days: number, fact: string): Line[] {
  const lines = tab === 'Overview' ? overviewLines(r, days, fact) : modelLines(r);
  while (lines.length && !lines[lines.length - 1].map((s) => s.t).join('').trim()) lines.pop();
  if (lines.length) {
    const lastLine = lines[lines.length - 1];
    const w = tab === 'Overview' ? 70 : 80;
    lines[lines.length - 1] = [...lastLine, plain(' '.repeat(Math.max(2, w - width(lastLine) - 6))), { t: '/stats', c: GRAY }];
  }
  return lines;
}

/**
 * The lines as Claude Code's ansiToPng draws them: 24 x 48 px cells, 48 px padding, #1e1e1e with 16 px round
 * corners, #e5e5e5 text, shade blocks as filled cells at 25 / 50 / 75 / 100 %. Returns a PNG data URL.
 */
export function linesToPng(lines: Line[]): string {
  const CW = 24;
  const CH = 48;
  const PAD = 48;
  const cols = Math.max(1, ...lines.map(width));
  const c = document.createElement('canvas');
  c.width = cols * CW + PAD * 2;
  c.height = Math.max(1, lines.length) * CH + PAD * 2;
  const g = c.getContext('2d')!;
  g.fillStyle = '#1e1e1e';
  g.beginPath();
  g.roundRect(0, 0, c.width, c.height, 16);
  g.fill();
  g.textBaseline = 'middle';
  const SHADE: Record<string, number> = { '░': 0.25, '▒': 0.5, '▓': 0.75, '█': 1 };
  lines.forEach((line, row) => {
    let col = 0;
    for (const s of line) {
      g.font = `${s.b ? 700 : 400} 40px 'Cascadia Code', Consolas, monospace`;
      for (const ch of s.t) {
        const x = PAD + col * CW;
        const y = PAD + row * CH;
        const shade = SHADE[ch];
        if (shade !== undefined) {
          g.globalAlpha = shade;
          g.fillStyle = s.c ?? '#e5e5e5';
          g.fillRect(x, y, CW, CH);
          g.globalAlpha = 1;
        } else if (ch !== ' ') {
          g.fillStyle = s.c ?? '#e5e5e5';
          g.fillText(ch, x, y + CH / 2, CW);
        }
        col++;
      }
    }
  });
  return c.toDataURL('image/png');
}
