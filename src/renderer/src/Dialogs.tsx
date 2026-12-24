import { CLAUDE_MEMORY } from '../../core/engine';
import { engineLabel } from '../../core/tools';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { PermBehavior, PermRules, ModelUse, PermSource, ResumeScope, SessionSummary, StatsRange, StatusInfo, UsageStats, WireState, HookRow, PreviewRow, ConfigRow, AutoModeInfo, AutoEntry, AutoOp, AutoSection, AutoSource, MemoryToggles } from '../../main/index';
import type { ContextGrid, McpServer } from '../../core/session';
import { APP_NAME } from '../../core/app';
import { cached, focusSession, openConversation, remember } from './instant';
import { taskText, taskTime, TASK_WORD } from './Tasks';
import type { Cmd } from './Commands';
import { compact, copyLines, linesToPng, modelName, span, tokenChart, TokensPerDay } from './StatsChart';

/*
 * The CLI's slash-command dialogs (2.1.x), drawn as its fullscreen draws them: in place of the prompt under one
 * rule in the dialog's theme colour, the title in that colour, cursor rows with '❯' in the suggestion colour and
 * dim key hints in the CLI's words. Tabbed ones (/status /config /usage, /help, /permissions) put the tabs on the
 * title line; the current tab is inverse. Each dialog hands its result line back through onDone (printed under
 * the command, as the CLI prints it), or nothing.
 */

/** The user's Claude Code theme colours (Arctic Slate) for the names Claude Code reports (/context's grid). */
const THEME: Record<string, string> = {
  claude: '#88C0D0', text: '#ECEFF4', inactive: '#848A94', subtle: '#8E99B3', suggestion: '#88C0D0', permission: '#B48EAD', remember: '#B48EAD',
  success: '#74BA68', error: '#D9564E', warning: '#EBCB8B', promptBorder: '#7B88A1', planMode: '#8FBCBB', autoAccept: '#A3BE8C', bashBorder: '#D08770',
  professionalBlue: '#5E81AC', ide: '#5E81AC', fastMode: '#EBCB8B', skill: '#8FBCBB', merged: '#B48EAD', chromeYellow: '#EBCB8B',
  red_FOR_SUBAGENTS_ONLY: '#BF616A', blue_FOR_SUBAGENTS_ONLY: '#81A1C1', green_FOR_SUBAGENTS_ONLY: '#A3BE8C', yellow_FOR_SUBAGENTS_ONLY: '#EBCB8B',
  purple_FOR_SUBAGENTS_ONLY: '#B48EAD', orange_FOR_SUBAGENTS_ONLY: '#D08770', pink_FOR_SUBAGENTS_ONLY: '#C7A2C1', cyan_FOR_SUBAGENTS_ONLY: '#88C0D0',
};
const themed = (c: string) => THEME[c] ?? (c.startsWith('#') || c.startsWith('rgb') ? c : undefined);
/** Studio's lamps for the same names: from the Display in use. */
const STUDIO_LAMP: Record<string, string> = {
  claude: 'var(--done)', suggestion: 'var(--hf-silver)', promptBorder: 'var(--ink-3)', inactive: 'var(--ink-4)', subtle: 'var(--ink-3)', text: 'var(--ink-1)',
  permission: 'var(--zone-2)', remember: 'var(--work)', planMode: 'var(--done)', skill: 'var(--done)', autoAccept: 'var(--done)', success: 'var(--done)',
  warning: 'var(--zone-1)', fastMode: 'var(--zone-1)', chromeYellow: 'var(--zone-1)', bashBorder: 'var(--zone-2)', error: 'var(--err)',
  cyan_FOR_SUBAGENTS_ONLY: 'var(--work)', blue_FOR_SUBAGENTS_ONLY: 'var(--zone-0)', purple_FOR_SUBAGENTS_ONLY: 'var(--zone-1)', orange_FOR_SUBAGENTS_ONLY: 'var(--zone-2)',
};
const C = { permission: '#B48EAD', help: '#5E81AC', suggestion: '#88C0D0', background: '#88C0D0', error: '#D9564E', remember: '#B48EAD' };

/** Claude Code's token count: 1234 -> 1.2k. */
export const tok = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}m` : n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k` : String(n));
const dirOf = (p: string) => p.replace(/[\\/][^\\/]+$/, '');
const tildeOf = (p: string, home?: string) => (home && p.toLowerCase().startsWith(home.toLowerCase()) ? `~${p.slice(home.length)}` : p).replace(/\\/g, '/');

type Done = (text?: string) => void;

/** Keys a dialog section handles; true = used (stopped there). */
const stop = (ev: React.KeyboardEvent) => {
  ev.preventDefault();
  ev.stopPropagation();
};
const plain = (ev: React.KeyboardEvent) => !ev.ctrlKey && !ev.altKey && !ev.metaKey;

/** The dialog frame: one rule in the dialog colour on top, the title (and subtitle) under it, the body, dim key hints. */
function Frame({
  color = C.permission,
  label,
  head,
  sub,
  foot,
  onKey,
  children,
  className = '',
}: {
  color?: string;
  label: string;
  head: React.ReactNode;
  sub?: React.ReactNode;
  foot?: React.ReactNode;
  onKey: (ev: React.KeyboardEvent) => void;
  children?: React.ReactNode;
  className?: string;
}) {
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!box.current?.contains(document.activeElement)) box.current?.focus();
  }, []);
  return (
    <section ref={box} className={`cbox dlg-box ${className}`} style={{ '--dlg': color } as React.CSSProperties} tabIndex={-1} aria-label={label} onKeyDown={onKey}>
      <div>
        {typeof head === 'string' ? <div className="dlg-title">{head}</div> : head}
        {sub !== undefined && <div className="dim">{sub}</div>}
      </div>
      {children}
      {foot !== undefined && <div className="dim dlg-foot">{foot}</div>}
    </section>
  );
}

/** The tab line: the bold coloured title, then each tab padded; the current one inverse (in the dialog colour while the tabs have focus). */
function TabHead({ title, tabs, at, focused, onPick }: { title: string; tabs: string[]; at: number; focused: boolean; onPick: (i: number) => void }) {
  return (
    <div className="dlg-tabs" role="tablist" aria-label={title}>
      <span className="dlg-title">{title}</span>
      {tabs.map((t, i) => (
        <span
          key={t}
          role="tab"
          aria-selected={i === at}
          className={`dlg-tab${i === at ? (focused ? ' dlg-tab-on dlg-tab-focus' : ' dlg-tab-on') : ''}`}
          onMouseDown={(e) => {
            e.preventDefault();
            onPick(i);
          }}
        >
          {' '}
          {t}{' '}
        </span>
      ))}
    </div>
  );
}

/** One list row as the CLI's selects draw it: '❯' on the cursor row, optional number, label, dim description or meta. */
function Row({
  sel,
  num,
  label,
  desc,
  meta,
  icon,
  onHover,
  onPick,
  stacked,
}: {
  sel: boolean;
  num?: number;
  label: React.ReactNode;
  desc?: React.ReactNode;
  meta?: string;
  icon?: React.ReactNode;
  onHover?: () => void;
  onPick?: () => void;
  stacked?: boolean;
}) {
  return (
    <div
      role="option"
      aria-selected={sel}
      className={`dlg-row${sel ? ' dlg-sel' : ''}${stacked ? ' dlg-stacked' : ''}`}
      onMouseMove={onHover}
      onMouseDown={(e) => {
        if (!onPick) return;
        e.preventDefault();
        onPick();
      }}
      ref={(el) => {
        if (sel) el?.scrollIntoView({ block: 'nearest' });
      }}
    >
      <span className="dlg-ptr">{sel ? '❯' : ' '}</span>
      {num !== undefined && <span className="dlg-num">{num}.</span>}
      {icon}
      <span className="dlg-label">{label}</span>
      {meta && <span className="dim dlg-meta"> · {meta}</span>}
      {desc !== undefined && desc !== '' && <span className="dim dlg-desc">{desc}</span>}
    </div>
  );
}

/** Up / Down / Home / End / digits over n rows; true when the key moved the cursor. */
function moveKey(ev: React.KeyboardEvent, at: number, n: number, set: (i: number) => void, digits = false): boolean {
  const k = ev.key;
  if (k === 'ArrowDown' || (ev.ctrlKey && k === 'n')) set(Math.min(n - 1, at + 1));
  else if (k === 'ArrowUp' || (ev.ctrlKey && k === 'p')) set(Math.max(0, at - 1));
  else if (k === 'Home') set(0);
  else if (k === 'End') set(n - 1);
  else if (digits && plain(ev) && /^[1-9]$/.test(k) && Number(k) <= n) set(Number(k) - 1);
  else return false;
  return true;
}

/** The CLI's search box: a rounded box, '⌕ Search…' until you type, its border in the suggestion colour while focused. */
function SearchBox({ q, focused, placeholder = 'Search…' }: { q: string; focused: boolean; placeholder?: string }) {
  return (
    <div className={`dlg-search${focused ? ' dlg-search-on' : ''}`}>
      <span className="dim">⌕ </span>
      {q ? <span>{q}</span> : <span className="dim">{placeholder}</span>}
      {focused && <span className="dlg-caret" aria-hidden="true" />}
    </div>
  );
}

/** A one-line text field in the CLI's rounded box (used by the add-rule, add-directory and file-name steps). */
function TextBox({ value, setValue, placeholder, onEnter, onEsc, prefix }: { value: string; setValue: (v: string) => void; placeholder?: string; onEnter: () => void; onEsc: () => void; prefix?: string }) {
  return (
    <div className={prefix ? 'dlg-field-row' : 'dlg-field'}>
      {prefix && <span>{prefix}</span>}
      <input
        autoFocus
        className="dlg-input"
        value={value}
        placeholder={placeholder}
        spellCheck={false}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') stop(e), onEnter();
          else if (e.key === 'Escape') stop(e), onEsc();
          else e.stopPropagation();
        }}
      />
    </div>
  );
}

// ---------------------------------------------------------------- shortcuts grid (/help, the '?' panel)

/** The CLI's shortcuts, in its three columns (help General tab and the footer's '?' panel). */
export const SHORTCUTS: string[][] = [
  ['! for shell mode', '/ for commands', '@ for file paths', '/btw for side question', 'double tap esc to clear input'],
  [
    'shift+tab to auto-accept edits',
    'ctrl+o for verbose output',
    'ctrl+t to toggle tasks',
    'alt+v to paste images',
    'alt+p to switch model',
    'alt+o to toggle fast mode',
    'ctrl+g to edit in $EDITOR',
    'shift+↑/↓ change effort',
  ],
  ['ctrl+x tab focus next panel', 'ctrl+x x close focused panel', '/keybindings to customize'],
];

/** The shortcuts as the CLI lays them out: three columns, two cells apart. */
export function ShortcutsGrid({ className = '' }: { className?: string }) {
  return (
    <div className={`dlg-shortcuts ${className}`}>
      {SHORTCUTS.map((col, i) => (
        <div key={i} className="dlg-shortcuts-col">
          {col.map((t) => (
            <div key={t}>{t}</div>
          ))}
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- Settings: /status /config /usage /stats

export type SettingsTab = 'Status' | 'Config' | 'Usage' | 'Stats';
const SETTINGS_TABS: SettingsTab[] = ['Status', 'Config', 'Usage', 'Stats'];
const SUBS: Record<string, string> = { max: 'Claude Max', pro: 'Claude Pro', team: 'Claude Team', enterprise: 'Claude Enterprise', free: 'Claude Free' };

/** 'Resets 3pm (Europe/London)', with the date when it is not today (or always, for the weekly windows). */
function resetText(at: number, withDate: boolean): string {
  const d = new Date(at < 1e12 ? at * 1000 : at);
  const h = d.getHours() % 12 || 12;
  const m = d.getMinutes();
  const time = `${h}${m ? `:${String(m).padStart(2, '0')}` : ''}${d.getHours() < 12 ? 'am' : 'pm'}`;
  const today = new Date().toDateString() === d.toDateString();
  const date = withDate || !today ? `${d.toLocaleString('en-US', { month: 'short' })} ${d.getDate()}, ` : '';
  return `Resets ${date}${time} (${Intl.DateTimeFormat().resolvedOptions().timeZone})`;
}

/** A plan limit as the CLI's Usage tab: bold title, a 50-cell bar with 'N% used', the dim reset line. */
function LimitBar({ title, pct, resetsAt, withDate }: { title: string; pct: number; resetsAt?: number; withDate: boolean }) {
  const cells = 50;
  const exact = (Math.max(0, Math.min(100, pct)) / 100) * cells;
  const full = Math.floor(exact);
  const part = ' ▏▎▍▌▋▊▉'[Math.round((exact - full) * 8)] ?? '';
  return (
    <div>
      <div className="dlg-strong">{title}</div>
      <div className="dlg-bar-row">
        <span className="dlg-bar">
          <span className="dlg-bar-fill">{'█'.repeat(full)}</span>
          {full < cells && part.trim() && <span className="dlg-bar-fill dlg-bar-part">{part}</span>}
          <span className="dlg-bar-empty">{'█'.repeat(Math.max(0, cells - full - (part.trim() ? 1 : 0)))}</span>
        </span>{' '}
        {Math.floor(pct)}% used
      </div>
      {resetsAt !== undefined && <div className="dim">{resetText(resetsAt, withDate)}</div>}
    </div>
  );
}

// ---------------------------------------------------------------- /stats (the Settings dialog's Stats tab)

type StatsRangeKey = 'all' | 'd7' | 'd30';
const RANGES: StatsRangeKey[] = ['all', 'd7', 'd30'];
const RANGE_WORD: Record<StatsRangeKey, string> = { all: 'All time', d7: 'Last 7 days', d30: 'Last 30 days' };
const useTotal = (u: ModelUse) => u.inputTokens + u.outputTokens + u.cacheReadInputTokens + u.cacheCreationInputTokens;
const shortDay = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

/** Claude Code's comparisons under the Overview (claude.exe 2.1.325 Fi), one picked at random. */
const BOOKS: [string, number][] = [
  ['The Little Prince', 22000], ['The Old Man and the Sea', 35000], ['A Christmas Carol', 37000], ['Animal Farm', 39000], ['Fahrenheit 451', 60000],
  ['The Great Gatsby', 62000], ['Slaughterhouse-Five', 64000], ['Brave New World', 83000], ['The Catcher in the Rye', 95000],
  ["Harry Potter and the Philosopher's Stone", 103000], ['The Hobbit', 123000], ['1984', 123000], ['To Kill a Mockingbird', 130000],
  ['Pride and Prejudice', 156000], ['Dune', 244000], ['Moby-Dick', 268000], ['Crime and Punishment', 274000], ['A Game of Thrones', 381000],
  ['Anna Karenina', 468000], ['Don Quixote', 520000], ['The Lord of the Rings', 576000], ['The Count of Monte Cristo', 603000],
  ['Les Misérables', 689000], ['War and Peace', 730000],
];
const SPANS: [string, number][] = [
  ['a TED talk', 18], ['an episode of The Office', 22], ['listening to Abbey Road', 47], ['a yoga class', 60], ['a World Cup soccer match', 90],
  ['a half marathon (average time)', 120], ['the movie Inception', 148], ['watching Titanic', 195], ['a transatlantic flight', 420], ['a full night of sleep', 480],
];
function funFact(r: StatsRange): string {
  const out: string[] = [];
  const io = Object.values(r.modelUsage).reduce((n, u) => n + u.inputTokens + u.outputTokens, 0);
  if (io > 0)
    for (const [name, t] of BOOKS.filter(([, t]) => io >= t)) {
      const x = io / t;
      out.push(x >= 2 ? `Your input and output are ~${Math.floor(x)}x the tokens in ${name}` : `Your input and output are about as many tokens as ${name}`);
    }
  if (r.longestSessionMs)
    for (const [name, min] of SPANS) {
      const x = r.longestSessionMs / 60000 / min;
      if (x >= 2) out.push(`Your longest session is ~${Math.floor(x)}x longer than ${name}`);
    }
  return out.length ? out[Math.floor(Math.random() * out.length)] : '';
}

/** The activity heatmap: 52 weeks to this one, Sun..Sat rows, quartile shades of messages per day. */
function Heatmap({ daily }: { daily: StatsRange['daily'] }) {
  const weeks = 52;
  const by = new Map(daily.map((d) => [d.date, d.messages]));
  const counts = daily.map((d) => d.messages).filter((n) => n > 0).sort((a, b) => a - b);
  const q = (p: number) => counts[Math.min(counts.length - 1, Math.floor(p * counts.length))] ?? 0;
  const [p25, p50, p75] = [q(0.25), q(0.5), q(0.75)];
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const start = new Date(today);
  start.setDate(today.getDate() - today.getDay() - (weeks - 1) * 7);
  const rows: React.ReactNode[][] = Array.from({ length: 7 }, () => []);
  const months: { m: number; w: number }[] = [];
  const day = new Date(start);
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  for (let w = 0; w < weeks; w++)
    for (let r = 0; r < 7; r++) {
      if (day > today) rows[r].push(' ');
      else {
        if (r === 0 && months.at(-1)?.m !== day.getMonth()) months.push({ m: day.getMonth(), w });
        const n = by.get(iso(day)) ?? 0;
        const lvl = !n ? 0 : n >= p75 ? 4 : n >= p50 ? 3 : n >= p25 ? 2 : 1;
        rows[r].push(lvl ? <span key={w} className="stats-heat">{' ░▒▓█'[lvl]}</span> : <span key={w} className="dim">·</span>);
      }
      day.setDate(day.getDate() + 1);
    }
  const NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const each = Math.floor(weeks / Math.max(months.length, 1));
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  return (
    <div className="stats-heatmap">
      <div>{'    ' + months.map((x) => NAMES[x.m].padEnd(each)).join('')}</div>
      {rows.map((cells, r) => (
        <div key={r}>
          {([1, 3, 5].includes(r) ? DAYS[r] : '   ') + ' '}
          {cells}
        </div>
      ))}
      <div>&nbsp;</div>
      <div>
        {'    Less '}
        {['░', '▒', '▓', '█'].map((c, i) => (
          <React.Fragment key={i}>
            <span className="stats-heat">{c}</span>{' '}
          </React.Fragment>
        ))}
        More
      </div>
    </div>
  );
}

/**
 * The CLI's Stats tab (claude.exe 2.1.325): an Overview (heatmap, range selector, favourite model, totals,
 * streaks, token split, a random comparison) and Models (the Tokens per Day chart, then the share of tokens
 * per model). Numbers come from the transcripts on this machine, worked out in main (src/main/stats.ts);
 * the dialog loads them and owns ctrl+s (the tab copied as a picture, src/renderer/src/StatsChart.tsx).
 */
function StatsView({ sub, range, data, fact }: { sub: 'Overview' | 'Models'; range: StatsRangeKey; data: UsageStats | null | undefined; fact: string }) {
  const r = data?.[range];
  if (data === undefined) return <div className="dim">Loading your Claude Code stats…</div>;
  if (data === null) return <div className="dlg-err">Failed to load stats</div>;
  if (!data.all.totalSessions) return <div className="dlg-warn">No stats available yet. Start using Claude Code!</div>;
  if (!r) return null;
  const models = Object.entries(r.modelUsage).sort((a, b) => useTotal(b[1]) - useTotal(a[1]));
  const total = models.reduce((n, [, u]) => n + useTotal(u), 0);
  const sum = (k: keyof ModelUse) => models.reduce((n, [, u]) => n + u[k], 0);
  const V = ({ children, bold }: { children: React.ReactNode; bold?: boolean }) => <span className={`stats-v${bold ? ' stats-b' : ''}`}>{children}</span>;
  const ranges = (
    <div className="stats-ranges">
      {RANGES.map((k, i) => (
        <React.Fragment key={k}>
          {i > 0 && <span className="dim"> · </span>}
          <span className={k === range ? 'stats-v stats-b' : 'dim'}>{RANGE_WORD[k]}</span>
        </React.Fragment>
      ))}
    </div>
  );
  const days = range === 'd7' ? 7 : range === 'd30' ? 30 : r.totalDays;
  return (
    <div className="dlg-col stats">
      <div className="stats-sub" role="tablist">
        {(['Overview', 'Models'] as const).map((t) => (
          <span key={t} className={t === sub ? 'stats-tab on' : 'stats-tab'}>
            {t}
          </span>
        ))}
      </div>
      {sub === 'Overview' ? (
        <>
          {data.all.daily.length > 0 && <Heatmap daily={data.all.daily} />}
          {ranges}
          <div className="stats-grid">
            <span>{models[0] && <>Favorite model: <V bold>{modelName(models[0][0])}</V></>}</span>
            <span>Total tokens: <V>{compact(total)}</V></span>
            <span>Sessions: <V>{compact(r.totalSessions)}</V></span>
            <span>{r.longestSessionMs !== undefined && <>Longest session: <V>{span(r.longestSessionMs)}</V></>}</span>
            <span>Active days: <V>{r.activeDays}</V><span className="dim">/{days}</span></span>
            <span>Longest streak: <V bold>{r.longestStreak}</V> {r.longestStreak === 1 ? 'day' : 'days'}</span>
            <span>{r.peakDay && <>Most active day: <V>{shortDay(r.peakDay)}</V></>}</span>
            <span>Current streak: <V bold>{data.all.currentStreak}</V> {data.all.currentStreak === 1 ? 'day' : 'days'}</span>
          </div>
          {total > 0 && (
            <div className="dim">
              Input {compact(sum('inputTokens'))} · Output {compact(sum('outputTokens'))} · Cache read {compact(sum('cacheReadInputTokens'))} · Cache write {compact(sum('cacheCreationInputTokens'))}
            </div>
          )}
          {fact && <div className="stats-fact">{fact}</div>}
        </>
      ) : models.length === 0 ? (
        <div className="dim">No model usage data available</div>
      ) : (
        <>
          {(() => {
            const chart = tokenChart(r.dailyTokens, models.map(([m]) => m), 80);
            return chart && <TokensPerDay chart={chart} />;
          })()}
          {ranges}
          <div className="stats-models">
            {models.map(([m, u]) => (
              <div key={m}>
                <div>
                  <b className="dlg-strong">{modelName(m)}</b> <span className="dim">({total ? ((useTotal(u) / total) * 100).toFixed(1) : '0.0'}%)</span>
                </div>
                <div className="dim">  In: {compact(u.inputTokens)} · Out: {compact(u.outputTokens)}</div>
                <div className="dim">  Cache: {compact(u.cacheReadInputTokens)} read · {compact(u.cacheCreationInputTokens)} write</div>
              </div>
            ))}
          </div>
        </>
      )}
      {data.partial && <div className="dim">Counted from the newest transcripts only (the rest were past the read limit).</div>}
    </div>
  );
}

/** /status, /config, /usage (/cost), /stats: the CLI's tabbed Settings dialog in the permission colour. */
// /config's rows (claude.exe 2.1.325): how a value reads (the CLI's _a()), what changing it logs, and the result line.
const THEME_LABEL: Record<string, string> = {
  auto: 'Auto (match terminal)',
  dark: 'Dark mode',
  light: 'Light mode',
  'dark-daltonized': 'Dark mode (colorblind-friendly)',
  'light-daltonized': 'Light mode (colorblind-friendly)',
  'dark-ansi': 'Dark mode (ANSI colors only)',
  'light-ansi': 'Light mode (ANSI colors only)',
};
const NOTIF_LABEL: Record<string, string> = {
  auto: 'Auto',
  iterm2: 'iTerm2 (OSC 9)',
  terminal_bell: 'Terminal Bell (\\a)',
  kitty: 'Kitty (OSC 99)',
  ghostty: 'Ghostty (OSC 777)',
  iterm2_with_bell: 'iTerm2 w/ Bell',
  notifications_disabled: 'Disabled',
};
const MODE_TITLE: Record<string, string> = { default: 'Manual', plan: 'Plan', acceptEdits: 'Accept edits', bypassPermissions: 'Bypass Permissions', dontAsk: "Don't Ask", auto: 'Auto' };
const SIZE_AGENTS: Record<string, number> = { small: 5, medium: 10, large: 50 };
function cfgShow(r: ConfigRow, v: string): string {
  if (r.id === 'theme') return THEME_LABEL[v] ?? v;
  if (r.id === 'permissionMode') {
    const t = MODE_TITLE[v] ?? v;
    return r.isDefault && v === r.value ? `${t} (default)` : t;
  }
  if (r.id === 'workflowSizeGuideline') return r.isDefault && v === r.value && v !== 'unrestricted' ? `${v} (default)` : SIZE_AGENTS[v] ? `${v} (aim for <${SIZE_AGENTS[v]} agents)` : v;
  if (r.id === 'notifChannel') return NOTIF_LABEL[v] ?? v;
  return v;
}
/** The control a row draws: a toggle, a ‹ select ›, a link that opens a picker ('value ›'), or a plain button. */
const cfgKind = (r: ConfigRow): 'toggle' | 'select' | 'button' | 'link' =>
  r.type === 'boolean'
    ? 'toggle'
    : r.type === 'enum' && !r.pickToCommit && r.options?.includes(String(r.value))
      ? 'select'
      : (r.type === 'enum' && !r.pickToCommit) || (r.id === 'autoUpdatesChannel' && r.value !== 'latest')
        ? 'button'
        : 'link';
/** The CLI's close summary (its kd()): the change log first, then each compared setting that differs, in its order. */
const CFG_COMPARE: [string, (v: ConfigRow['value']) => string][] = [
  ['theme', (v) => `Set theme to **${v}**`],
  ['notifChannel', (v) => `Set notifications to **${v}**`],
  ['outputStyle', (v) => `Set output style to **${v}**`],
  ['language', (v) => `Set response language to **${v}**`],
  ['editor', (v) => `Set editor mode to **${v || 'emacs'}**`],
  ['autoConnectIde', (v) => `${v ? 'Enabled' : 'Disabled'} auto-connect to IDE`],
  ['autoCompact', (v) => `${v ? 'Enabled' : 'Disabled'} auto-compact`],
  ['autoScroll', (v) => `${v ? 'Enabled' : 'Disabled'} auto-scroll`],
  ['gitignore', (v) => `${v ? 'Enabled' : 'Disabled'} respect .gitignore in file picker`],
  ['copyFullResponse', (v) => `${v ? 'Enabled' : 'Disabled'} always copy full response`],
  ['copyOnSelect', (v) => `${v ? 'Enabled' : 'Disabled'} copy on select`],
  ['leftArrowOpensAgents', (v) => `${v ? 'Enabled' : 'Disabled'} ← opens agents`],
  ['defaultToAgentsView', (v) => `${v ? 'Enabled' : 'Disabled'} open agents view by default`],
  ['progressBar', (v) => `${v ? 'Enabled' : 'Disabled'} terminal progress bar`],
  ['showStatusInTerminalTab', (v) => `${v ? 'Enabled' : 'Disabled'} terminal tab status`],
  ['turnDuration', (v) => `${v ? 'Enabled' : 'Disabled'} turn duration`],
  ['timestamps', (v) => `${v ? 'Enabled' : 'Disabled'} message timestamps`],
  ['autoUpdatesChannel', (v) => `Set auto-update channel to **${v}**`],
];
const THINKING_NOTICE = '⚠ Changing thinking mode mid-conversation will increase latency and may reduce quality.';
type CfgSub =
  | { k: 'pick'; row: ConfigRow; title: string; sub?: string; opts: { value: string; label: string; desc?: string }[]; at: number }
  | { k: 'language'; text: string }
  | { k: 'channel'; at: number };

export function SettingsDialog({ laneId, s, name, tab, onDone }: { laneId: string; s: WireState; name?: string; tab: SettingsTab; onDone: Done }) {
  const [at, setAt] = useState(Math.max(0, SETTINGS_TABS.indexOf(tab)));
  const [header, setHeader] = useState(tab !== 'Config');
  // What the last open read for this session shows at once; the fresh read replaces it (rows you have not touched).
  const seen = cached<StatusInfo>(`status:${laneId}`);
  const [info, setInfo] = useState<StatusInfo | null | undefined>(seen);
  const [q, setQ] = useState('');
  const [row, setRow] = useState(0);
  // Config: the rows as last written, their values when the dialog opened, the CLI's change log, search focus.
  const [rows, setRows] = useState<ConfigRow[]>(() => seen?.config ?? []);
  const shownRows = useRef(rows);
  const first = useRef<Map<string, ConfigRow['value']> | null>(seen ? new Map(seen.config.map((r) => [r.id, r.value])) : null);
  const [log, setLog] = useState<[string, string][]>([]);
  const [searching, setSearching] = useState(true);
  const [cfgSub, setCfgSub] = useState<CfgSub | null>(null);
  const [cfgErr, setCfgErr] = useState<string>();
  // Stats: its own Overview / Models tabs (Left / Right once below the header) and the date range ('r').
  const [statsSub, setStatsSub] = useState<'Overview' | 'Models'>('Overview');
  const [range, setRange] = useState<StatsRangeKey>('all');
  /** The stats, read once the tab is first shown; the random comparison is picked per range shown. */
  const [stats, setStats] = useState<UsageStats | null>();
  const statsAsked = useRef(false);
  const statsRange = stats?.[range];
  const fact = useMemo(() => (statsRange ? funFact(statsRange) : ''), [statsRange]);
  /** ctrl+s: 'copying…', then 'copied!' or 'copy failed' for 2 s after the footer, as the CLI. */
  const [copyNote, setCopyNote] = useState<string | null>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(copyTimer.current), []);
  const copyStats = () => {
    const r = stats?.[range];
    if (!r) return;
    setCopyNote('copying\u2026');
    const days = range === 'd7' ? 7 : range === 'd30' ? 30 : r.totalDays;
    let url = '';
    try {
      url = linesToPng(copyLines(statsSub, r, days, fact));
    } catch {
      /* drawn below as failed */
    }
    void (url ? window.quill.copyImage(url) : Promise.resolve(false)).then(
      (ok) => setCopyNote(ok ? 'copied!' : 'copy failed'),
      () => setCopyNote('copy failed'),
    ).finally(() => {
      clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopyNote(null), 2000);
    });
  };
  useEffect(() => {
    let on = true;
    window.quill.statusInfo(laneId).then(
      (x) => {
        if (!on) return;
        setInfo((cur) => (x ? remember(`status:${laneId}`, x) : (cur ?? null)));
        const list = x?.config ?? [];
        setRows((cur) => (cur === shownRows.current ? list : cur));
        if (!first.current) first.current = new Map(list.map((r) => [r.id, r.value]));
        // The account comes from Claude's process (slow when busy or starting): filled in when it answers.
        // Its plan can change a row's default, so the rows follow unless you've already changed one.
        window.quill.statusAccount(laneId).then(
          (y) => {
            if (!on || !y) return;
            setInfo(remember(`status:${laneId}`, y));
            setRows((cur) => (cur === list ? y.config : cur));
          },
          () => {},
        );
      },
      () => on && setInfo((cur) => cur ?? null),
    );
    return () => void (on = false);
  }, [laneId]);
  const cur = SETTINGS_TABS[at];
  useEffect(() => {
    if (cur !== 'Stats' || statsAsked.current) return;
    statsAsked.current = true;
    window.quill.usageStats().then(setStats, () => setStats(null));
  }, [cur]);
  const modelWord = (v: string) => (v === 'default' ? 'Default (recommended)' : (s.models?.find((m) => m.value === v)?.label ?? v));
  // The Model row reads the session's model, as the CLI's does.
  const shown = useMemo(() => rows.map((r) => (r.id === 'model' ? { ...r, value: s.modelChoice === 'default' || !s.modelChoice ? 'default' : s.modelChoice } : r)), [rows, s.modelChoice]);
  const config = useMemo(() => {
    const k = q.toLowerCase();
    return shown.filter((r) => !k || r.id.toLowerCase().includes(k) || r.label.toLowerCase().includes(k) || (r.type === 'enum' && (r.options ?? []).some((o) => o.toLowerCase().includes(k))));
  }, [shown, q]);
  useEffect(() => setRow(0), [q, at]);
  const flip = (d: number) => {
    setAt((a) => (a + d + SETTINGS_TABS.length) % SETTINGS_TABS.length);
    setHeader(true);
    setQ('');
    setCfgSub(null);
  };
  const closeConfig = () => {
    const lines = log.map(([k, v]) => `Set ${k} to **${v}**`);
    const was = first.current ?? new Map();
    for (const [id, say] of CFG_COMPARE) {
      const r = rows.find((x) => x.id === id);
      if (r && was.has(id) && was.get(id) !== r.value) lines.push(say(r.value));
    }
    onDone(lines.length ? lines.join('\n') : 'Config dialog dismissed');
  };
  /** The CLI's change log: record(key, value) sets (model moves to the end); toggle(key, value) undoes a second toggle. */
  const record = (key: string, v: string, toEnd = false) => setLog((xs) => [...(toEnd ? xs.filter(([k]) => k !== key) : xs.map(([k, x]) => [k, k === key ? v : x] as [string, string])), ...(toEnd || !xs.some(([k]) => k === key) ? [[key, v] as [string, string]] : [])]);
  const toggleLog = (key: string, v: boolean) => setLog((xs) => (xs.some(([k]) => k === key) ? xs.filter(([k]) => k !== key) : [...xs, [key, String(v)]]));
  /** Write one value where the CLI writes it; on failure the row goes back and the error shows under the list. */
  const change = (r: ConfigRow, v: boolean | string, write?: string) => {
    const before = r.value;
    setRows((rs) => rs.map((x) => (x.id === r.id ? { ...x, value: v, isDefault: false } : x)));
    setCfgErr(undefined);
    // As the CLI's rows do, these two also change the running session.
    if (r.id === 'thinking') window.quill.setThinking(laneId, v === true);
    if (r.id === 'model') window.quill.setModel(laneId, String(v));
    const word = typeof v === 'boolean' ? (v ? 'on' : 'off') : v;
    if (r.id === 'idleCompaction' || r.id === 'verbose') toggleLog(r.id, v === true);
    else if (r.id === 'workflows') record('workflows', word);
    else if (r.id === 'workflowKeywordTriggerEnabled') record('ultracodeKeywordTrigger', word);
    else if (['workflowSizeGuideline', 'timeFormat', 'permissionMode', 'worktreeBaseRef'].includes(r.id)) record(r.id, String(v));
    else if (r.id === 'useAutoModeDuringPlan') record('Use auto mode during plan', String(v));
    else if (r.id === 'model') record('model', modelWord(String(v)), true);
    void window.quill.configSet(laneId, r.id, write ?? v).then((err) => {
      if (!err) return;
      setCfgErr(err);
      setRows((rs) => rs.map((x) => (x.id === r.id ? { ...x, value: before } : x)));
    });
  };
  /** Enter / Space on a row (the CLI's Bn()): toggle, cycle, or open the row's picker. */
  const activate = (r: ConfigRow, dir = 1) => {
    const kind = cfgKind(r);
    if (kind === 'toggle') return change(r, !r.value);
    if (kind === 'select') {
      const o = r.options ?? [];
      return change(r, o[(o.indexOf(String(r.value)) + dir + o.length) % o.length]);
    }
    if (r.id === 'autoUpdatesChannel') return r.value === 'latest' ? setCfgSub({ k: 'channel', at: 0 }) : change(r, 'latest');
    if (r.id === 'language') return setCfgSub({ k: 'language', text: r.value === 'Default (English)' ? '' : String(r.value) });
    const pick = (title: string, opts: { value: string; label: string; desc?: string }[], sub?: string) => setCfgSub({ k: 'pick', row: r, title, sub, opts, at: Math.max(0, opts.findIndex((o) => o.value === r.value)) });
    if (r.id === 'theme') return pick('Theme', (r.options ?? []).map((o) => ({ value: o, label: THEME_LABEL[o] ?? o })));
    if (r.id === 'model') return pick('Select model', [{ value: 'default', label: 'Default (recommended)' }, ...(s.models ?? []).filter((m) => m.value !== 'default').map((m) => ({ value: m.value, label: m.label, desc: m.description }))]);
    if (r.id === 'outputStyle')
      return void window.quill.outputStyles(laneId).then((st) => pick('Output style', st.map((o) => ({ value: o.value, label: o.label, desc: o.description })), 'This changes how Claude Code communicates with you'));
    if (r.options?.length) pick(r.label, r.options.map((o) => ({ value: o, label: o })));
  };
  const subKey = (ev: React.KeyboardEvent, sub: CfgSub) => {
    const k = ev.key;
    if (k === 'Escape') setCfgSub(null);
    else if (sub.k === 'pick') {
      if (k === 'Enter') {
        const o = sub.opts[sub.at];
        setCfgSub(null);
        if (o && o.value !== sub.row.value) change(sub.row, o.value);
      } else if (!moveKey(ev, sub.at, sub.opts.length, (i) => setCfgSub({ ...sub, at: i }), true)) return;
    } else if (sub.k === 'channel') {
      const r = rows.find((x) => x.id === 'autoUpdatesChannel');
      if (k === 'Enter' && r) {
        setCfgSub(null);
        change(r, 'stable', sub.at === 0 ? 'stable' : `stable:${s.version ?? ''}`);
      } else if (!moveKey(ev, sub.at, 2, (i) => setCfgSub({ ...sub, at: i }), true)) return;
    } else return;
    stop(ev);
  };
  const onKey = (ev: React.KeyboardEvent) => {
    const k = ev.key;
    if (cur === 'Config' && cfgSub) return subKey(ev, cfgSub);
    if (k === 'Escape') {
      if (cur === 'Config' && !header && searching) {
        if (q) setQ('');
        else setSearching(false);
      } else if (cur === 'Config') closeConfig();
      else onDone(undefined);
    } else if (cur === 'Config' && !header) {
      const r = config[row];
      if (searching) {
        if ((k === 'Enter' || k === 'ArrowDown') && config.length) setSearching(false), setRow(0);
        else if (k === 'ArrowUp') setHeader(true);
        else if (k === 'Tab') flip(ev.shiftKey ? -1 : 1);
        else if (k === 'Backspace') setQ((x) => x.slice(0, -1));
        else if (plain(ev) && k.length === 1) setQ((x) => x + k);
        else return;
      } else if (k === 'ArrowUp' && row === 0) setSearching(true);
      else if (moveKey(ev, row, config.length, setRow)) {
        /* moved */
      } else if ((k === 'Enter' || k === ' ') && r) activate(r);
      else if ((k === 'ArrowLeft' || k === 'ArrowRight') && r) {
        const kind = cfgKind(r);
        if (kind === 'toggle' || kind === 'select') activate(r, k === 'ArrowLeft' ? -1 : 1);
        else if (kind === 'link' && k === 'ArrowRight') activate(r);
      } else if (k === 'Tab') {
        /* the CLI keeps Tab off the tabs while the list has focus */
      } else if (plain(ev) && k.length === 1) setSearching(true), setQ(k === '/' ? '' : k);
      else return;
    } else if (k === 'Tab') flip(ev.shiftKey ? -1 : 1);
    else if (cur === 'Stats' && !header && (k === 'ArrowLeft' || k === 'ArrowRight')) setStatsSub((t) => (t === 'Overview' ? 'Models' : 'Overview'));
    else if (cur === 'Stats' && !header && k === 'ArrowUp') setHeader(true);
    else if (cur === 'Stats' && header && k === 'ArrowDown') setHeader(false);
    else if (cur === 'Stats' && plain(ev) && k === 'r') setRange((x) => RANGES[(RANGES.indexOf(x) + 1) % RANGES.length]);
    else if (cur === 'Stats' && !header && ev.ctrlKey && !ev.altKey && !ev.metaKey && k.toLowerCase() === 's') copyStats();
    else if (k === 'ArrowLeft' || k === 'ArrowRight') flip(k === 'ArrowLeft' ? -1 : 1);
    else if (cur === 'Config' && header && k === 'ArrowDown') setHeader(false);
    else return;
    stop(ev);
  };
  const eff = s.modelChoice === 'default' ? `Default${s.model && s.model !== 'default' ? ` (${s.model})` : ''}` : s.model;
  const mcp = (() => {
    const n = (st: string) => s.mcp.filter((m) => m.status === st).length;
    const parts: React.ReactNode[] = [];
    if (n('connected')) parts.push(<span key="c" className="dlg-ok">{n('connected')} connected</span>);
    if (n('needs-auth')) parts.push(<span key="a" className="dlg-warn">{n('needs-auth')} need auth</span>);
    if (n('pending')) parts.push(<span key="p" className="dim">{n('pending')} pending</span>);
    if (n('disabled')) parts.push(<span key="d" className="dim">{n('disabled')} disabled</span>);
    if (n('failed')) parts.push(<span key="f" className="dlg-err">{n('failed')} failed</span>);
    return parts.length ? (
      <>
        {parts.map((p, i) => (
          <React.Fragment key={i}>
            {i > 0 && ', '}
            {p}
          </React.Fragment>
        ))}{' '}
        <span className="dim">· /mcp</span>
      </>
    ) : undefined;
  })();
  const a = info?.account;
  const groups: [string, React.ReactNode | undefined][][] = [
    [
      ['Version', s.version],
      ['Session name', name ?? <span className="dim">/rename to add a name</span>],
      ['Session ID', s.sessionId],
      ['Session kind', 'interactive'],
      ['cwd', s.cwd],
      ['Login method', a?.subscriptionType ? `${SUBS[a.subscriptionType] ?? a.subscriptionType} account` : undefined],
      ['Auth token', a?.tokenSource && a.tokenSource !== 'none' ? a.tokenSource : undefined],
      ['API key', a?.apiKeySource && a.apiKeySource !== 'none' ? a.apiKeySource : undefined],
      ['Organization', a?.organization],
      ['Email', a?.email],
    ],
    [
      ['Model', eff],
      ['MCP servers', mcp],
      ['Setting sources', info?.sources.length ? info.sources.join(', ') : undefined],
    ],
  ];
  const lim = s.limits ?? {};
  const bars: [string, string, boolean][] = [
    ['five_hour', 'Current session', false],
    ['seven_day', 'Current week (all models)', true],
    ['seven_day_sonnet', 'Current week (Sonnet only)', true],
    ['seven_day_opus', 'Current week (Opus only)', true],
  ];
  const cost = s.costUsd ?? 0;
  const midConversation = s.entries.some((e) => e?.kind === 'assistant');
  const foot =
    cur === 'Config'
      ? cfgSub
        ? 'Enter to confirm · Esc to cancel'
        : header
          ? '←/→/tab to switch · ↓ to return · Esc to close'
          : searching
            ? 'Type to filter · Enter/↓ to select · ↑ to tabs · Esc to clear'
            : 'Enter/Space to change · / to search · Esc to close'
      : cur === 'Stats'
        ? header
          ? '↓ stats'
          : `↑ tabs · r to cycle dates · ctrl+s to copy${copyNote ? ` · ${copyNote}` : ''}`
        : 'Esc to cancel';
  const cfgBody = () => {
    if (cfgSub?.k === 'pick')
      return (
        <div className="dlg-col">
          <div className="dlg-strong">{cfgSub.title}</div>
          {cfgSub.sub && <div className="dim">{cfgSub.sub}</div>}
          <div className="dlg-list" role="listbox" aria-label={cfgSub.title}>
            {cfgSub.opts.map((o, i) => (
              <Row
                key={o.value}
                sel={i === cfgSub.at}
                num={i + 1}
                label={
                  <>
                    {o.label}
                    {o.value === cfgSub.row.value && <span className="dlg-ok"> ✔</span>}
                  </>
                }
                desc={o.desc}
                onHover={() => setCfgSub({ ...cfgSub, at: i })}
                onPick={() => {
                  setCfgSub(null);
                  if (o.value !== cfgSub.row.value) change(cfgSub.row, o.value);
                }}
              />
            ))}
          </div>
        </div>
      );
    if (cfgSub?.k === 'language') {
      const r = rows.find((x) => x.id === 'language');
      return (
        <div className="dlg-col dlg-gap">
          <div>Enter your preferred response and voice language:</div>
          <TextBox
            prefix="❯"
            value={cfgSub.text}
            setValue={(t) => setCfgSub({ k: 'language', text: t })}
            placeholder="e.g., Japanese, 日本語, Español…"
            onEnter={() => {
              const t = cfgSub.text.trim();
              setCfgSub(null);
              if (r) change(r, t || 'Default (English)', t);
            }}
            onEsc={() => setCfgSub(null)}
          />
          <div className="dim">Leave empty for default (English)</div>
        </div>
      );
    }
    if (cfgSub?.k === 'channel')
      return (
        <div className="dlg-col dlg-gap">
          <div className="dlg-strong" style={{ color: C.permission }}>
            Switch to Stable Channel
          </div>
          <div>The stable channel may have an older version than what you&apos;re currently running ({s.version}).</div>
          <div className="dim">How would you like to handle this?</div>
          <div className="dlg-list" role="listbox">
            {['Allow possible downgrade to stable version', `Stay on current version (${s.version}) until stable catches up`].map((t, i) => (
              <Row key={t} sel={i === cfgSub.at} num={i + 1} label={t} onHover={() => setCfgSub({ k: 'channel', at: i })} />
            ))}
          </div>
        </div>
      );
    return (
      <div className="dlg-col">
        <SearchBox q={q} focused={!header && searching} placeholder="Search settings…" />
        <div className={`dlg-list dlg-cfg-list${info === undefined ? ' dlg-cfg-wait' : ''}`} role="listbox" aria-label="Settings">
          {info === undefined && <div className="dim">Loading…</div>}
          {config.map((r, i) => {
            const sel = !header && !searching && i === row;
            const kind = cfgKind(r);
            const v = typeof r.value === 'boolean' ? String(r.value) : r.id === 'model' ? modelWord(r.value) : cfgShow(r, r.value);
            const desc = r.id === 'thinking' && sel && midConversation && first.current?.get('thinking') !== r.value ? THINKING_NOTICE : undefined;
            return (
              <div
                key={r.id}
                role="option"
                aria-selected={sel}
                className={`dlg-row dlg-cfg${sel ? ' dlg-sel' : ''}`}
                onMouseMove={() => (setRow(i), setHeader(false), setSearching(false))}
                onMouseDown={(e) => {
                  e.preventDefault();
                  setRow(i);
                  setSearching(false);
                  activate(r);
                }}
                ref={(el) => {
                  if (sel) el?.scrollIntoView({ block: 'nearest' });
                }}
              >
                <span className="dlg-ptr">{sel ? '❯' : ' '}</span>
                <span className="dlg-cfg-k">{r.label}</span>
                <span className="dlg-cfg-v">
                  {kind === 'select' && sel ? <span className="dim">‹ </span> : null}
                  {v}
                  {kind === 'select' && sel ? <span className="dim"> ›</span> : null}
                  {kind === 'link' ? ' ›' : null}
                </span>
                {desc && <span className="dim dlg-cfg-desc">{desc}</span>}
              </div>
            );
          })}
          {info && !config.length && <div className="dim">No settings match &quot;{q}&quot;</div>}
        </div>
        {cfgErr && <div className="dlg-warn">{cfgErr}</div>}
      </div>
    );
  };
  return (
    <Frame label="Settings" head={<TabHead title="Settings" tabs={SETTINGS_TABS} at={at} focused={header} onPick={(i) => (setAt(i), setHeader(true), setCfgSub(null))} />} foot={foot} onKey={onKey}>
      {cur === 'Status' && (
        <div className="dlg-table">
          {groups.map((g, gi) => (
            <React.Fragment key={gi}>
              {gi > 0 && <div className="dlg-table-gap" />}
              {g
                .filter(([, v]) => v !== undefined && v !== '')
                .map(([k, v]) => (
                  <React.Fragment key={k}>
                    <span className="dlg-strong">{k}:</span>
                    <span className="dlg-val">{v}</span>
                  </React.Fragment>
                ))}
            </React.Fragment>
          ))}
        </div>
      )}
      {cur === 'Config' && cfgBody()}
      {cur === 'Usage' && (
        <div className="dlg-col dlg-gap">
          <div>
            <div className="dlg-strong">Session</div>
            <div className="dim dlg-pre">{`Total cost:            $${cost >= 0.5 ? cost.toFixed(2) : cost.toFixed(4)}`}</div>
          </div>
          {bars.filter(([k]) => lim[k]).map(([k, t, wd]) => (
            <LimitBar key={k} title={t} pct={lim[k].pct} resetsAt={lim[k].resetsAt} withDate={wd} />
          ))}
          {!bars.some(([k]) => lim[k]) && <div className="dim">No usage limits to show for this sign-in.</div>}
        </div>
      )}
      {cur === 'Stats' && <StatsView sub={statsSub} range={range} data={stats} fact={fact} />}
    </Frame>
  );
}

// ---------------------------------------------------------------- /help

/** /help: tabs General (what Claude Code is, /powerup, the shortcuts) · Commands · Custom commands, in professionalBlue. */
export function HelpDialog({ commands, onDone }: { commands: Cmd[]; onDone: Done }) {
  const tabs = ['General', 'Commands', 'Custom commands'];
  const [at, setAt] = useState(0);
  const [header, setHeader] = useState(true);
  const [row, setRow] = useState(0);
  const lists = useMemo(() => {
    const seen = new Set<string>();
    const all = commands.filter((c) => !seen.has(c.name) && seen.add(c.name)).sort((a, b) => a.name.localeCompare(b.name));
    return [[], all.filter((c) => c.builtin), all.filter((c) => !c.builtin)];
  }, [commands]);
  const list = lists[at];
  useEffect(() => setRow(0), [at]);
  const onKey = (ev: React.KeyboardEvent) => {
    const k = ev.key;
    if (k === 'Escape') onDone('Help dialog dismissed');
    else if (k === 'Tab') setAt((a) => (a + (ev.shiftKey ? 2 : 1)) % 3), setHeader(true);
    else if (k === 'ArrowLeft' || k === 'ArrowRight') setAt((a) => (a + (k === 'ArrowLeft' ? 2 : 1)) % 3), setHeader(true);
    else if (at > 0 && list.length) {
      if (header && k === 'ArrowDown') setHeader(false);
      else if (!header && k === 'ArrowUp' && row === 0) setHeader(true);
      else if (!header && moveKey(ev, row, list.length, setRow)) {
        /* moved */
      } else return;
    } else return;
    stop(ev);
  };
  const ROWS = 10;
  const start = Math.max(0, Math.min(row - Math.floor(ROWS / 2), list.length - ROWS));
  return (
    <Frame color={C.help} label="Help" head={<TabHead title="Help" tabs={tabs} at={at} focused={header} onPick={(i) => (setAt(i), setHeader(true))} />} onKey={onKey}>
      {at === 0 ? (
        <div className="dlg-col dlg-gap">
          <div>Claude understands your codebase, makes edits with your permission, and executes commands — right from your terminal.</div>
          <div className="dim">
            New here? Run <span className="dlg-sugg">/powerup</span> to learn the features most people miss.
          </div>
          <div>
            <div className="dlg-strong">Shortcuts</div>
            <ShortcutsGrid />
          </div>
        </div>
      ) : list.length === 0 ? (
        <div className="dim">No custom commands found</div>
      ) : (
        <div className="dlg-col">
          <div>{at === 1 ? 'Browse default commands' : 'Browse custom commands'}</div>
          <div className="dlg-list" role="listbox" aria-label="Commands">
            {list.slice(start, start + ROWS).map((c, i) => (
              <Row key={c.name} sel={!header && start + i === row} label={`/${c.name}`} desc={c.description} onHover={() => (setRow(start + i), setHeader(false))} />
            ))}
          </div>
        </div>
      )}
      <div>
        For more help: <span className="dlg-link">https://code.claude.com/docs/en/overview</span>
      </div>
      <div className="dim dlg-italic">Esc to cancel</div>
    </Frame>
  );
}

// ---------------------------------------------------------------- /permissions

const SRC_WORD: Record<PermSource | 'session', string> = { userSettings: 'user settings', projectSettings: 'shared project settings', localSettings: 'project local settings', session: 'this session' };
const BEHAVIOR_WORD: Record<PermBehavior, string> = { allow: 'allowed', deny: 'denied', ask: 'ask' };
const PERM_TABS = ['Recently blocked', 'Allow', 'Ask', 'Deny', 'Auto mode', 'Workspace'] as const;
const PERM_TEXT: Record<PermBehavior, string> = {
  allow: "Claude Code won't ask before using allowed tools.",
  ask: 'Claude Code will always ask for confirmation before using these tools.',
  deny: 'Claude Code will always reject requests to use denied tools.',
};
const WHERE: { src: PermSource; label: string; desc: string }[] = [
  { src: 'localSettings', label: 'Project settings (local)', desc: 'Saved in .claude/settings.local.json' },
  { src: 'projectSettings', label: 'Project settings', desc: 'Checked in at .claude/settings.json' },
  { src: 'userSettings', label: 'User settings', desc: 'Saved in at ~/.claude/settings.json' },
];
type PermView =
  | { v: 'list' }
  | { v: 'add'; b: PermBehavior; text: string }
  | { v: 'where'; b: PermBehavior; rule: string; at: number }
  | { v: 'del'; r: PermRules['rules'][number]; at: number }
  | { v: 'addDir' }
  | { v: 'rmDir'; dir: string; at: number }
  | { v: 'amPick'; at: number }
  | { v: 'amInput'; section: AutoSection; text: string; editing?: AutoEntry; err?: string }
  | { v: 'amDetails'; e: AutoEntry; at: number }
  | { v: 'amDelete'; e: AutoEntry; at: number }
  | { v: 'amBuiltins'; section: AutoSection; at: number; note?: string }
  | { v: 'amEnvConfirm'; at: number }
  | { v: 'amEnvProblem'; problem: string; draft: string[]; expected: string[]; canReopen: boolean; at: number };

// /permissions Auto mode (claude.exe 2.1.325): the extra auto mode rules from user and managed settings, the built-in
// rules per section, the environment document. Words, colours and steps are the CLI's.
const AM_SECTIONS: AutoSection[] = ['allow', 'soft_deny', 'hard_deny', 'environment'];
const AM_NAME: Record<AutoSection, string> = { allow: 'Soft allow', soft_deny: 'Soft deny', hard_deny: 'Hard deny', environment: 'Environment' };
const AM_CLASS: Record<AutoSection, string> = { allow: 'dlg-ok', soft_deny: 'dlg-warn', hard_deny: 'dlg-err', environment: '' };
const AM_DESC: Record<AutoSection, string> = {
  allow: 'Actions auto mode lets run without blocking',
  soft_deny: 'Actions auto mode blocks, unless a soft allow rule or your explicit direction applies',
  hard_deny: 'Actions auto mode always blocks — soft allow rules cannot override',
  environment: 'Facts about this machine or project auto mode should take into account',
};
const AM_FROM: Record<AutoSource, string> = { userSettings: 'user settings', policySettings: 'managed settings' };
const AM_EXAMPLE: Record<AutoSection, string> = {
  allow: 'Database Writes: UPDATE statements against the local dev database.',
  soft_deny: 'Database Writes: UPDATE statements against the local dev database.',
  hard_deny: 'Database Writes: UPDATE statements against the local dev database.',
  environment: 'Deploys from this machine only reach the staging cluster.',
};
const amOneLine = (t: string) => t.replace(/\s*\n\s*/g, ' ');
/** The rows in order: section, then user / managed (the CLI's Et()). */
const amOrder = (xs: AutoEntry[]) => AM_SECTIONS.flatMap((sec) => (['userSettings', 'policySettings'] as const).flatMap((src) => xs.filter((e) => e.section === sec && e.source === src)));
type AmItem = { k: 'add' } | { k: 'builtins'; section: AutoSection } | { k: 'entry'; e: AutoEntry } | { k: 'env' };
/** The tab's list (the CLI's In()): Add a new rule…, then per section its built-ins row and rules; the environment document. */
function amItems(d: AutoModeInfo | null | undefined, q: string): AmItem[] {
  if (!d) return [];
  const k = q.toLowerCase();
  const rules = amOrder(d.entries.filter((e) => e.section !== 'environment')).filter((e) => !q || e.text.toLowerCase().includes(k));
  const envText = [...d.entries.filter((e) => e.section === 'environment').map((e) => e.text), ...d.defaults.environment];
  if (q) return [...rules.map((e) => ({ k: 'entry', e }) as AmItem), ...(envText.some((t) => t.toLowerCase().includes(k)) ? [{ k: 'env' } as AmItem] : [])];
  const shownBuiltins = (sec: AutoSection) => !(d.builtins[sec].control === 'otherSource' && !d.builtins[sec].enabled);
  return [
    { k: 'add' },
    ...AM_SECTIONS.flatMap((sec): AmItem[] => {
      if (sec === 'environment') return [{ k: 'env' }];
      const mine = rules.filter((e) => e.section === sec).map((e) => ({ k: 'entry', e }) as AmItem);
      return shownBuiltins(sec) ? [{ k: 'builtins', section: sec }, ...mine] : mine;
    }),
  ];
}
/** The section name padded to the CLI's 20 cells, in its colour, with ' · org' for managed rules. */
function AmSection({ e }: { e: { section: AutoSection; source?: AutoSource } }) {
  return (
    <span className="pm-am-sec">
      <span className={AM_CLASS[e.section]}>{AM_NAME[e.section]}</span>
      {e.source === 'policySettings' && <span className="dim"> · org</span>}
    </span>
  );
}
function AmItemLabel({ it, d }: { it: AmItem; d: AutoModeInfo }) {
  if (it.k === 'add') return <>Add a new rule…</>;
  if (it.k === 'entry')
    return (
      <span className="pm-am-line">
        <AmSection e={it.e} />
        <span className="pm-am-text">{it.e.text}</span>
      </span>
    );
  if (it.k === 'builtins') {
    const b = d.builtins[it.section];
    return (
      <span className="pm-am-line">
        <AmSection e={{ section: it.section }} />
        <span>
          {b.enabled ? '[x]' : '[ ]'} Built-in rules
          <span className="dim">
            {` · ${d.defaults[it.section].length}${b.enabled ? '' : ' · off'}`}
            {b.control === 'user' || b.control === 'empty' ? '' : ` · from ${AM_FROM[b.source ?? 'policySettings']}`}
          </span>
        </span>
      </span>
    );
  }
  const env = d.entries.filter((e) => e.section === 'environment');
  const st = d.builtins.environment;
  const sources = [...new Set(env.map((e) => AM_FROM[e.source]))].join(' and ');
  const mine = env.some((e) => e.source === 'userSettings');
  const others = env.some((e) => e.source !== 'userSettings');
  const how = !others ? 'enter to edit' : mine ? 'enter to edit your entries' : 'enter to add your own';
  const head = env.length
    ? `${st.enabled ? 'Extends' : 'Replaces'} the built-in default · from ${sources} · ${how}`
    : `Built-in default document${st.control === 'otherSource' ? ` · kept by ${AM_FROM[st.source ?? 'userSettings']}` : ''} · enter to edit`;
  const lines = env.length ? env.map((e) => ({ tag: e.source === 'policySettings' ? 'org' : '', text: amOneLine(e.text) })) : d.defaults.environment.map((t) => ({ tag: '', text: amOneLine(t) }));
  const more = lines.length - 5;
  return (
    <span className="pm-am-line">
      <span className="pm-am-sec">Environment</span>
      <span className="dim pm-am-env">
        <span className="pm-am-text1">{head}</span>
        {lines.slice(0, 5).map((x, i) => (
          <span key={i} className="pm-am-envline">
            <span className="pm-am-tag">{x.tag ? ` · ${x.tag}` : ''}</span>
            <span className="pm-am-text1">{x.text}</span>
          </span>
        ))}
        {more > 0 && <span className="pm-am-envline">{`… (+${more} more ${more === 1 ? 'line' : 'lines'})`}</span>}
      </span>
    </span>
  );
}
/** A rule as the CLI's Ot() shows it: the text bold, then '<Section> rule for auto mode · From <source>'. */
function AmRule({ e }: { e: AutoEntry }) {
  return (
    <div className="dlg-indent dlg-col">
      <div className="dlg-strong dlg-pre-wrap">{e.text}</div>
      <div>
        <span className={AM_CLASS[e.section]}>{AM_NAME[e.section]}</span>
        <span className="dim">
          {' '}
          {e.structure ? 'section header' : 'rule'} for auto mode · From {AM_FROM[e.source]}
        </span>
      </div>
    </div>
  );
}
/** The built-in rules as the CLI's zn() lists them: up to 3200 characters, struck through when switched off. */
function AmBuiltinList({ rules, on }: { rules: string[]; on: boolean }) {
  const shown: string[] = [];
  let used = 0;
  for (const r of rules) {
    if (used + r.length > 3200 && shown.length) break;
    shown.push(r);
    used += r.length;
  }
  if (shown.length === 1 && shown[0].length > 3200) shown[0] = `${shown[0].slice(0, 3200)}… +${shown[0].length - 3200} more characters — View in editor for the full text.`;
  const more = rules.length - shown.length;
  return (
    <div className="dlg-col dlg-gap pm-am-builtins">
      {shown.map((r, i) => (
        <div key={i} className={`dim dlg-pre-wrap${on ? '' : ' pm-am-off'}`}>
          - {r}
        </div>
      ))}
      {more > 0 && <div className="dim pm-am-note">{`… +${more} more ${more === 1 ? 'rule' : 'rules'} — run \`claude auto-mode defaults\` to print the full set.`}</div>}
    </div>
  );
}

/**
 * /permissions: the CLI's tabbed Permissions dialog. Rules come from the user, project and local settings
 * files; adding one asks which file, deleting one asks first (both write that file). Workspace lists the extra
 * directories; Add directory… adds one (this session or remembered). Auto mode lists the extra auto mode rules
 * (user and managed settings), each section's built-in rules (on / off) and the environment document; rules are
 * added, edited and deleted in the user settings file, the environment in the external editor.
 */
export function PermissionsDialog({ laneId, s, onDone }: { laneId: string; s: WireState; onDone: Done }) {
  const [data, setData] = useState<PermRules | null>();
  const [at, setAt] = useState(1);
  const [header, setHeader] = useState(true);
  const [row, setRow] = useState(0);
  const [q, setQ] = useState('');
  const [searching, setSearching] = useState(false);
  const [view, setView] = useState<PermView>({ v: 'list' });
  const [said, setSaid] = useState<string[]>([]);
  const [err, setErr] = useState<string>();
  const load = () => window.quill.permRules(laneId).then((d) => setData(d ?? null), () => setData(null));
  useEffect(() => void load(), [laneId, s.addDirs.length]);
  const [auto, setAuto] = useState<AutoModeInfo | null>();
  const loadAuto = () => window.quill.autoModeInfo(laneId).then((d) => setAuto(d ?? null), () => setAuto(null));
  useEffect(() => void loadAuto(), [laneId]);
  const tab = PERM_TABS[at];
  const behavior: PermBehavior | undefined = tab === 'Allow' ? 'allow' : tab === 'Ask' ? 'ask' : tab === 'Deny' ? 'deny' : undefined;
  const rules = useMemo(
    () =>
      behavior
        ? (data?.rules ?? [])
            .filter((r) => r.behavior === behavior && (!q || r.rule.toLowerCase().includes(q.toLowerCase())))
            .sort((x, y) => x.rule.toLowerCase().localeCompare(y.rule.toLowerCase()))
        : [],
    [data, behavior, q],
  );
  const dirs = data?.dirs ?? [];
  const amList = useMemo(() => (tab === 'Auto mode' ? amItems(auto, q) : []), [tab, auto, q]);
  const n = behavior ? rules.length + (q ? 0 : 1) : tab === 'Workspace' ? dirs.length + 1 : tab === 'Auto mode' ? amList.length : 0;
  useEffect(() => setRow(0), [at, q]);
  const close = () => onDone(said.length ? said.join('\n') : 'Permissions dialog dismissed');
  const flip = (d: number) => {
    setAt((a) => (a + d + PERM_TABS.length) % PERM_TABS.length);
    setHeader(true);
    setQ('');
    setSearching(false);
  };
  const amOpen = (it: AmItem) => {
    if (it.k === 'add') setView({ v: 'amPick', at: 0 });
    else if (it.k === 'builtins') setView({ v: 'amBuiltins', section: it.section, at: 0 });
    else if (it.k === 'entry') setView({ v: 'amDetails', e: it.e, at: 0 });
    else amEnvStart();
  };
  const pick = () => {
    if (tab === 'Auto mode') {
      const it = amList[row];
      if (it) amOpen(it);
    } else if (behavior) {
      if (!q && row === 0) return setView({ v: 'add', b: behavior, text: '' });
      const r = rules[row - (q ? 0 : 1)];
      if (r) setView({ v: 'del', r, at: 0 });
    } else if (tab === 'Workspace') {
      if (row === dirs.length) return setView({ v: 'addDir' });
      const d = dirs[row];
      if (d?.source === 'session') setView({ v: 'rmDir', dir: d.dir, at: 1 });
    }
  };
  const listKey = (ev: React.KeyboardEvent) => {
    const k = ev.key;
    if (searching) {
      if (k === 'Escape') setQ(''), setSearching(false);
      else if (k === 'Enter' || k === 'ArrowDown') setSearching(false);
      else if (k === 'ArrowUp') setSearching(false), setHeader(true);
      else if (k === 'Backspace') setQ((x) => x.slice(0, -1));
      else if (plain(ev) && k.length === 1) setQ((x) => x + k);
      else return;
    } else if (k === 'Escape') close();
    else if (k === 'Tab') flip(ev.shiftKey ? -1 : 1);
    else if (k === 'ArrowLeft' || k === 'ArrowRight') flip(k === 'ArrowLeft' ? -1 : 1);
    else if (header) {
      if (k === 'ArrowDown' && n) setHeader(false);
      else return;
    } else if (k === 'ArrowUp' && row === 0) setHeader(true);
    else if (moveKey(ev, row, n, setRow)) {
      /* moved */
    } else if (k === 'Enter') pick();
    else if ((behavior || tab === 'Auto mode') && plain(ev) && k.length === 1 && !'jkmir '.includes(k)) setSearching(true), setQ(k === '/' ? '' : k);
    else return;
    stop(ev);
  };
  const save = async (op: 'add' | 'delete', b: PermBehavior, rule: string, src: PermSource) => {
    setView({ v: 'list' }); // back to the list in this frame; the write's outcome lands under it
    const e = await window.quill.permEdit(laneId, op, b, rule, src);
    if (e) {
      setErr(op === 'add' ? `Could not add ${rule} — ${e}` : `Could not delete ${rule} — the rule is unchanged`);
    } else {
      setErr(undefined);
      setSaid((xs) => [...xs, op === 'add' ? `Added ${b} rule **${rule}**` : `Deleted ${b} rule **${rule}**`]);
    }
    void load();
  };
  // Sub-steps replace the tabs, as the CLI's.
  if (view.v === 'add')
    return (
      <Frame label={`Add ${view.b} permission rule`} head={`Add ${view.b} permission rule`} foot="Enter to submit · Esc to cancel" onKey={(e) => e.key === 'Escape' && (stop(e), setView({ v: 'list' }))}>
        <div className="dlg-col">
          <div>
            Permission rules are a tool name, optionally followed by a specifier in parentheses.
            <br />
            e.g., <b className="dlg-strong">WebFetch</b> or <b className="dlg-strong">Bash(ls *)</b>
          </div>
          <TextBox value={view.text} setValue={(t) => setView({ ...view, text: t })} placeholder="Enter permission rule…" onEnter={() => view.text.trim() && setView({ v: 'where', b: view.b, rule: view.text.trim(), at: 0 })} onEsc={() => setView({ v: 'list' })} />
        </div>
      </Frame>
    );
  if (view.v === 'where') {
    const go = (i: number) => void save('add', view.b, view.rule, WHERE[i].src);
    return (
      <Frame
        label={`Add ${view.b} permission rule`}
        head={`Add ${view.b} permission rule`}
        foot="Enter to confirm · Esc to cancel"
        onKey={(e) => {
          if (e.key === 'Escape') setView({ v: 'list' });
          else if (e.key === 'Enter') go(view.at);
          else if (!moveKey(e, view.at, WHERE.length, (i) => setView({ ...view, at: i }), true)) return;
          stop(e);
        }}
      >
        <div className="dlg-indent dlg-strong">{view.rule}</div>
        <div className="dlg-col">
          <div>Where should this rule be saved?</div>
          <div className="dlg-list" role="listbox">
            {WHERE.map((w, i) => (
              <Row key={w.src} sel={i === view.at} num={i + 1} label={w.label} desc={w.desc} onHover={() => setView({ ...view, at: i })} onPick={() => go(i)} />
            ))}
          </div>
        </div>
      </Frame>
    );
  }
  if (view.v === 'del') {
    const r = view.r;
    const go = (i: number) => (i === 0 ? void save('delete', r.behavior, r.rule, r.source) : setView({ v: 'list' }));
    return (
      <Frame
        label={`Delete ${BEHAVIOR_WORD[r.behavior]} tool?`}
        head={`Delete ${BEHAVIOR_WORD[r.behavior]} tool?`}
        foot="Enter to confirm · Esc to cancel"
        onKey={(e) => {
          if (e.key === 'Escape') setView({ v: 'list' });
          else if (e.key === 'Enter') go(view.at);
          else if (!moveKey(e, view.at, 2, (i) => setView({ ...view, at: i }), true)) return;
          stop(e);
        }}
      >
        <div className="dlg-indent">
          <div className="dlg-strong">{r.rule}</div>
          <div className="dim">From {SRC_WORD[r.source]}</div>
        </div>
        <div>Are you sure you want to delete this permission rule?</div>
        <div className="dlg-list" role="listbox">
          {['Yes', 'No'].map((t, i) => (
            <Row key={t} sel={i === view.at} num={i + 1} label={t} onHover={() => setView({ ...view, at: i })} onPick={() => go(i)} />
          ))}
        </div>
      </Frame>
    );
  }
  if (view.v === 'addDir')
    return (
      <AddDirDialog
        laneId={laneId}
        onDone={(t) => {
          if (t) setSaid((xs) => [...xs, t]);
          setView({ v: 'list' });
          void load();
        }}
        phrase={(dir, remember) => `Added directory **${dir}** to workspace${remember ? ' and saved to local settings' : ' for this session'}`}
      />
    );
  if (view.v === 'rmDir') {
    const go = (i: number) => {
      if (i === 0)
        void window.quill.removeDir(laneId, view.dir).then((ok) => {
          if (ok) setSaid((xs) => [...xs, `Removed directory **${view.dir}** from workspace`]);
          void load();
        });
      setView({ v: 'list' });
    };
    return (
      <Frame
        color={C.error}
        label="Remove directory from workspace?"
        head="Remove directory from workspace?"
        foot="Enter to confirm · Esc to cancel"
        onKey={(e) => {
          if (e.key === 'Escape') setView({ v: 'list' });
          else if (e.key === 'Enter') go(view.at);
          else if (!moveKey(e, view.at, 2, (i) => setView({ ...view, at: i }), true)) return;
          stop(e);
        }}
      >
        <div className="dlg-indent dlg-strong">{view.dir}</div>
        <div>Claude Code will no longer have access to files in this directory.</div>
        <div className="dlg-list" role="listbox">
          {['Yes', 'No'].map((t, i) => (
            <Row key={t} sel={i === view.at} label={t} onHover={() => setView({ ...view, at: i })} onPick={() => go(i)} />
          ))}
        </div>
      </Frame>
    );
  }
  // Auto mode sub-steps (the CLI's modes pick-section, input, details, delete, builtins, env-first-confirm, env-problem).
  const amSaid = (line: string) => setSaid((xs) => [...xs, line]);
  const amEdit = async (op: AutoOp, ok: string, fail: string): Promise<string | undefined> => {
    const e = await window.quill.autoModeEdit(laneId, op);
    if (e) amSaid(`${fail} — ${e}`);
    else amSaid(ok);
    void loadAuto();
    return e;
  };
  const amEnv = async (draft: string[], expected: string[]) => {
    setView({ v: 'list' });
    const r = await window.quill.autoModeEnvEdit(laneId, draft, expected);
    if (r.saved) amSaid(r.saved === 'replaced' ? 'Replaced the built-in auto mode environment with your own document' : 'Saved your auto mode environment document');
    else if (r.problem) setView({ v: 'amEnvProblem', problem: r.problem, draft: r.draft ?? draft, expected, canReopen: r.canReopen !== false, at: 0 });
    void loadAuto();
  };
  const amEnvStart = () => {
    if (!auto) return;
    if (auto.userEnv.length === 0 && auto.builtins.environment.enabled) setView({ v: 'amEnvConfirm', at: 1 });
    else void amEnv(auto.userEnv, auto.userEnv);
  };
  const amEditor = auto?.editor ? ` (${auto.editor})` : '';
  const choose = (opts: string[], cur: number, set: (i: number) => void, go: (i: number) => void, back: () => void) => (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') back();
    else if (e.key === 'Enter') go(cur);
    else if (!moveKey(e, cur, opts.length, set, true)) return;
    stop(e);
  };
  const optRows = (opts: { label: string; desc?: string }[], cur: number, set: (i: number) => void, go: (i: number) => void, numbered = true) => (
    <div className="dlg-list" role="listbox">
      {opts.map((o, i) => (
        <Row key={o.label} sel={i === cur} num={numbered ? i + 1 : undefined} label={o.label} desc={o.desc} onHover={() => set(i)} onPick={() => go(i)} />
      ))}
    </div>
  );
  if (view.v === 'amPick') {
    const go = (i: number) => {
      const sec = AM_SECTIONS[i];
      if (sec === 'environment') return amEnvStart();
      setView({ v: 'amInput', section: sec, text: '' });
    };
    const set = (i: number) => setView({ v: 'amPick', at: i });
    return (
      <Frame label="Add auto mode rule" head="Add auto mode rule" foot="Enter to confirm · Esc to cancel" onKey={choose(AM_SECTIONS, view.at, set, go, () => setView({ v: 'list' }))}>
        <div>What kind of rule is this?</div>
        {optRows(AM_SECTIONS.map((sec) => ({ label: AM_NAME[sec], desc: AM_DESC[sec] })), view.at, set, go)}
      </Frame>
    );
  }
  if (view.v === 'amInput') {
    const v = view;
    const word = AM_NAME[v.section].toLowerCase();
    const title = `${v.editing ? 'Edit' : 'Add'} ${word} rule`;
    const back = () => setView(v.editing ? { v: 'amDetails', e: v.editing, at: 0 } : { v: 'list' });
    const submit = async () => {
      const text = v.text.trim();
      if (!text) return;
      if (v.editing && text === v.editing.text) return setView({ v: 'list' });
      const op: AutoOp = v.editing ? { op: 'update', section: v.section, index: v.editing.index, old: v.editing.text, text } : { op: 'add', section: v.section, text };
      const e = await window.quill.autoModeEdit(laneId, op);
      if (e) return setView({ ...v, err: e });
      amSaid(`${v.editing ? 'Updated' : 'Added'} auto mode ${word} rule **${amOneLine(text)}**`);
      setView({ v: 'list' });
      void loadAuto();
    };
    return (
      <Frame label={title} head={title} foot="Enter to save · shift+enter to new line · Esc to cancel" onKey={(e) => e.key === 'Escape' && (stop(e), back())}>
        <div className="dlg-col">
          <div>
            Write the rule as a plain sentence. A short label up front helps, e.g.,
            <br />
            <b className="dlg-strong">{AM_EXAMPLE[v.section]}</b>
          </div>
          <div className="dlg-field">
            <textarea
              autoFocus
              className="dlg-input pm-am-input"
              rows={Math.min(8, Math.max(1, v.text.split('\n').length))}
              value={v.text}
              placeholder="Enter rule…"
              spellCheck={false}
              onChange={(e) => setView({ ...v, text: e.target.value, err: undefined })}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) stop(e), void submit();
                else if (e.key === 'Escape') stop(e), back();
                else e.stopPropagation();
              }}
            />
          </div>
          {v.err && <div className="dlg-err">{v.err}</div>}
          <div className="dim">Saved to your user settings file</div>
        </div>
      </Frame>
    );
  }
  if (view.v === 'amDetails') {
    const v = view;
    const mine = v.e.source === 'userSettings';
    const opts = mine ? ['Edit', 'Delete', 'Cancel'] : [`View the full text in editor${amEditor}`, 'Cancel'];
    const go = (i: number) => {
      const o = opts[i];
      if (o === 'Edit') setView({ v: 'amInput', section: v.e.section, text: v.e.text, editing: v.e });
      else if (o === 'Delete') setView({ v: 'amDelete', e: v.e, at: 1 });
      else if (o.startsWith('View')) void window.quill.autoModeView(laneId, v.e.text);
      else setView({ v: 'list' });
    };
    const set = (i: number) => setView({ ...v, at: i });
    return (
      <Frame label="Rule details" head="Rule details" foot="Esc to cancel" onKey={choose(opts, v.at, set, go, () => setView({ v: 'list' }))}>
        <AmRule e={v.e} />
        {!mine && (
          <div className="pm-am-note">
            This rule is configured by managed settings and cannot be modified.
            <br />
            Contact your system administrator for more information.
          </div>
        )}
        {optRows(opts.map((label) => ({ label })), v.at, set, go)}
      </Frame>
    );
  }
  if (view.v === 'amDelete') {
    const v = view;
    const last = (auto?.entries ?? []).filter((x) => x.section === v.e.section && !(x.structure && x.source === 'userSettings')).length === 1;
    const word = AM_NAME[v.e.section].toLowerCase();
    const go = (i: number) => {
      setView(i === 0 ? { v: 'list' } : { v: 'amDetails', e: v.e, at: 0 });
      if (i === 0) void amEdit({ op: 'delete', section: v.e.section, index: v.e.index, old: v.e.text }, `Deleted auto mode ${word} rule **${amOneLine(v.e.text)}**`, `Could not delete **${amOneLine(v.e.text)}**`);
    };
    const set = (i: number) => setView({ ...v, at: i });
    return (
      <Frame color={C.error} label="Delete auto mode rule?" head="Delete auto mode rule?" foot="Enter to confirm · Esc to cancel" onKey={choose(['Yes', 'No'], v.at, set, go, () => setView({ v: 'amDetails', e: v.e, at: 0 }))}>
        <AmRule e={v.e} />
        <div>
          Are you sure you want to delete this rule? Auto mode stops applying it on your next request.
          {last && ` This is your last ${word} rule — without it, only the built-in rules apply for this section.`}
        </div>
        {optRows([{ label: 'Yes' }, { label: 'No' }], v.at, set, go, false)}
      </Frame>
    );
  }
  if (view.v === 'amBuiltins' && auto) {
    const v = view;
    const b = auto.builtins[v.section];
    const rules = auto.defaults[v.section];
    const word = AM_NAME[v.section].toLowerCase();
    const opts = [...(b.control === 'user' ? [b.enabled ? 'Disable built-in rules for this section' : 'Enable built-in rules for this section'] : []), `View in editor${amEditor}`, 'Cancel'];
    const go = (i: number) => {
      const o = opts[i];
      if (o.startsWith('View')) return void window.quill.autoModeView(laneId, rules.map((r) => `- ${r}`).join('\n\n')).then((t) => setView({ ...v, note: t }));
      setView({ v: 'list' });
      if (o === 'Cancel') return;
      const on = !b.enabled;
      void amEdit({ op: 'toggle', section: v.section, enable: on }, `${on ? 'Enabled' : 'Disabled'} the built-in auto mode ${word} rules`, `Could not ${on ? 'enable' : 'disable'} the built-in ${word} rules`);
    };
    const set = (i: number) => setView({ ...v, at: i });
    return (
      <Frame label="Built-in rules" head="Built-in rules" foot="Esc to cancel" onKey={choose(opts, v.at, set, go, () => setView({ v: 'list' }))}>
        <div>
          <span className={AM_CLASS[v.section]}>{AM_NAME[v.section]}</span>
          <span className="dim">{` · ${rules.length} built-in ${rules.length === 1 ? 'rule' : 'rules'} · ${b.enabled ? 'in effect' : 'switched off'}`}</span>
        </div>
        <AmBuiltinList rules={rules} on={b.enabled} />
        {b.control === 'empty' && <div className="pm-am-note">This section has no configured rules, so the built-ins apply. Add a rule to customize it.</div>}
        {b.control === 'otherSource' && (
          <div className="pm-am-note">
            {b.enabled
              ? `Kept on by ${AM_FROM[b.source ?? 'policySettings']} — it cannot be switched off here.`
              : `Replaced by rules from ${AM_FROM[b.source ?? 'policySettings']}. This control follows that configuration; add your own rules to customize the section.`}
          </div>
        )}
        {optRows(opts.map((label) => ({ label })), v.at, set, go)}
        {v.note && <div className="dim">{v.note}</div>}
      </Frame>
    );
  }
  if (view.v === 'amEnvConfirm') {
    const v = view;
    const go = (i: number) => (i === 0 ? void amEnv(auto?.defaults.environment ?? [], []) : setView({ v: 'list' }));
    const set = (i: number) => setView({ ...v, at: i });
    return (
      <Frame label="Replace the built-in environment?" head="Replace the built-in environment?" foot="Enter to confirm · Esc to cancel" onKey={choose(['Yes', 'No'], v.at, set, go, () => setView({ v: 'list' }))}>
        <div>
          Writing your own environment replaces the built-in default document — the auto mode context that defines trusted hosts, sensitive targets, and repository scope. The editor starts from the full default text so you can edit rather than rewrite;
          deleting all your environment entries later restores the default.
        </div>
        {optRows([{ label: 'Yes' }, { label: 'No' }], v.at, set, go, false)}
      </Frame>
    );
  }
  if (view.v === 'amEnvProblem') {
    const v = view;
    const opts = [...(v.canReopen ? [`Reopen in ${auto?.editor ?? 'your editor'}`] : []), 'Cancel'];
    const go = (i: number) => (opts[i] === 'Cancel' ? setView({ v: 'list' }) : void amEnv(v.draft, v.expected));
    const set = (i: number) => setView({ ...v, at: i });
    return (
      <Frame label="Edit environment" head="Edit environment" foot="Enter to confirm · Esc to cancel" onKey={choose(opts, v.at, set, go, () => setView({ v: 'list' }))}>
        <div className="dlg-err">{v.problem}</div>
        {optRows(opts.map((label) => ({ label })), v.at, set, go)}
      </Frame>
    );
  }
  const foot = header
    ? '←/→ to switch · ↓ to select · Esc to cancel'
    : searching
      ? 'Type to filter · Enter/↓ to select · ↑ to tabs · Esc to clear'
      : tab === 'Recently blocked'
        ? 'Esc to close'
        : '↑/↓ to navigate · Enter to select · ←/→ to switch · Esc to cancel';
  return (
    <Frame label="Permissions" head={<TabHead title="Permissions" tabs={[...PERM_TABS]} at={at} focused={header} onPick={(i) => (setAt(i), setHeader(true))} />} foot={foot} onKey={listKey}>
      {tab === 'Recently blocked' &&
        (s.blocked?.length ? (
          // The CLI's list (claude.exe 2.1.325): the refused call, 'Auto mode: <reason>' dim under it. Approving or
          // retrying a row (Space / r, then Esc) is not copied: the list is read-only here.
          <div className="dlg-col">
            <div>Commands auto mode recently blocked. Approving adds no rule.</div>
            <div className="dlg-list" aria-label="Recently blocked">
              {s.blocked
                .slice()
                .reverse()
                .slice(0, 10)
                .map((b) => (
                  <div key={b.id} className="dlg-row">
                    <span className="dlg-ptr"> </span>
                    <span>
                      <span className="dlg-err">✗</span> {b.label}
                      {b.reason && <div className="dim">Auto mode: {b.reason}</div>}
                    </span>
                  </div>
                ))}
            </div>
          </div>
        ) : (
          <div className="dim">No recent blocks. Commands auto mode blocks will appear here.</div>
        ))}
      {behavior && (
        <div className="dlg-col">
          <div>{PERM_TEXT[behavior]}</div>
          <SearchBox q={q} focused={searching} />
          <div className="dlg-list" role="listbox" aria-label={`${tab} rules`}>
            {data === undefined && <div className="dim">Loading…</div>}
            {!q && <Row sel={!header && !searching && row === 0} num={1} label="Add a new rule…" onHover={() => (setRow(0), setHeader(false))} onPick={() => setView({ v: 'add', b: behavior, text: '' })} />}
            {rules.map((r, i) => {
              const idx = i + (q ? 0 : 1);
              return <Row key={`${r.source}:${r.rule}`} sel={!header && !searching && row === idx} num={idx + 1} label={r.rule} onHover={() => (setRow(idx), setHeader(false))} onPick={() => setView({ v: 'del', r, at: 0 })} />;
            })}
          </div>
        </div>
      )}
      {tab === 'Auto mode' && (
        <div className="dlg-col">
          <div>Extra rules for auto mode. Rules are plain sentences; new rules are saved to your user settings.</div>
          <SearchBox q={q} focused={searching} />
          <div className="dlg-list pm-am-list" role="listbox" aria-label="Auto mode rules">
            {auto === undefined && <div className="dim">Loading…</div>}
            {auto &&
              amList.map((it, i) => (
                <Row
                  key={it.k === 'entry' ? `${it.e.section}:${it.e.source}:${it.e.index}` : it.k === 'builtins' ? `builtins:${it.section}` : it.k}
                  sel={!header && !searching && row === i}
                  num={i + 1}
                  label={<AmItemLabel it={it} d={auto} />}
                  onHover={() => (setRow(i), setHeader(false))}
                  onPick={() => (setRow(i), amOpen(it))}
                />
              ))}
          </div>
        </div>
      )}
      {tab === 'Workspace' && (
        <div className="dlg-col">
          <div>Claude Code can read files in the workspace, and make edits when auto-accept edits is on.</div>
          <div className="dlg-indent">
            -  {data?.cwd ?? s.cwd} <span className="dim">(Original working directory)</span>
          </div>
          <div className="dlg-list" role="listbox" aria-label="Directories">
            {dirs.map((d, i) => (
              <Row key={d.dir} sel={!header && row === i} num={i + 1} label={d.dir} desc={d.source === 'session' ? undefined : `From ${SRC_WORD[d.source]}`} onHover={() => (setRow(i), setHeader(false))} />
            ))}
            <Row sel={!header && row === dirs.length} num={dirs.length + 1} label="Add directory…" onHover={() => (setRow(dirs.length), setHeader(false))} onPick={() => setView({ v: 'addDir' })} />
          </div>
        </div>
      )}
      {err && <div className="dlg-err">{err}</div>}
    </Frame>
  );
}

// ---------------------------------------------------------------- /add-dir

/**
 * /add-dir: 'Enter the path to the directory:' (no argument), then the CLI's confirm: Yes, for this session /
 * Yes, and remember this directory (local settings) / No.
 */
export function AddDirDialog({ laneId, engine, initial, onDone, phrase }: { laneId: string; engine?: WireState['engine']; initial?: string; onDone: Done; phrase: (dir: string, remember: boolean) => string }) {
  const [text, setText] = useState(initial ?? '');
  const [dir, setDir] = useState<string>();
  const [err, setErr] = useState<string>();
  const [at, setAt] = useState(0);
  const check = (p: string) =>
    window.quill.addDir(laneId, p, 'check').then((r) => {
      if (r.ok && r.dir) setDir(r.dir), setErr(undefined);
      else if (initial !== undefined && !dir) onDone(r.error ?? 'Could not add that directory');
      else setErr(r.error);
    });
  useEffect(() => {
    if (initial) void check(initial);
  }, []);
  // Remembering is Claude Code's own setting: another agent has it for the session.
  const OPTS = engine ? ['Yes, for this session', 'No'] : ['Yes, for this session', 'Yes, and remember this directory', 'No'];
  const what = engine ? `${engineLabel(engine)} will be able to edit files in this directory, from its next turn.` : 'Claude Code will be able to read files in this directory and make edits when auto-accept edits is on.';
  const go = (i: number) => {
    if (!dir || i === OPTS.length - 1) return onDone();
    void window.quill.addDir(laneId, dir, i === 1 ? 'remember' : undefined).then((r) => onDone(r.ok && r.dir ? phrase(r.dir, i === 1) : (r.error ?? 'Could not add that directory')));
  };
  if (initial && !dir && !err) return null;
  return (
    <Frame
      label="Add directory to workspace"
      head="Add directory to workspace"
      foot={dir ? '↑/↓ to navigate · Enter to confirm · Esc to cancel' : 'Enter to add · Esc to cancel'}
      onKey={(e) => {
        if (e.key === 'Escape') onDone();
        else if (dir && e.key === 'Enter') go(at);
        else if (!dir || !moveKey(e, at, OPTS.length, setAt, true)) return;
        stop(e);
      }}
    >
      {dir ? (
        <div className="dlg-col dlg-gap">
          <div className="dlg-perm">{dir}</div>
          <div className="dim">{what}</div>
          <div className="dlg-list" role="listbox">
            {OPTS.map((t, i) => (
              <Row key={t} sel={i === at} num={i + 1} label={t} onHover={() => setAt(i)} onPick={() => go(i)} />
            ))}
          </div>
        </div>
      ) : (
        <div className="dlg-col dlg-gap">
          <div className="dim">{what}</div>
          <div className="dlg-col">
            <div>Enter the path to the directory:</div>
            <TextBox value={text} setValue={setText} placeholder="Directory path…" onEnter={() => text.trim() && void check(text.trim())} onEsc={() => onDone()} />
            {err && <div className="dlg-err">{err}</div>}
          </div>
        </div>
      )}
    </Frame>
  );
}

// ---------------------------------------------------------------- /context (printed in the transcript)

/**
 * /context as the CLI's fullscreen prints it: the coloured grid ('⛁' filled, '⛀' partly, '⛶' free, '⛝' the
 * autocompact buffer), and beside it the model, the total, the estimated usage by category; then the collapsed
 * MCP tools / Custom agents / Memory files / Skills sections and '/context all to expand'.
 */
export function ContextGridView({ c }: { c: ContextGrid }) {
  const BUF = 'Autocompact buffer';
  const pct = (n: number) => `${((n / c.rawMaxTokens) * 100).toFixed(1)}%`;
  const used = c.categories.filter((x) => x.tokens > 0 && x.name !== 'Free space' && x.name !== BUF && !x.isDeferred);
  const free = c.categories.find((x) => x.name === 'Free space');
  const buf = c.categories.find((x) => x.name === BUF);
  const sections: [string, string, number, string, number][] = [
    ['MCP tools', '· /mcp', c.mcpTools, 'tool', c.mcpTokens],
    ['Custom agents', '· .claude/agents/', c.agents, 'agent', c.agentTokens],
    ['Memory files', '· /memory', c.memoryFiles, 'file', c.memoryTokens],
    ['Skills', '· /skills', c.skills, 'skill', c.skillTokens],
  ];
  const shown = sections.filter(([, , n, , t]) => n > 0 && (t > 0 || n > 0));
  const lit = (c: string) => STUDIO_LAMP[c] ?? themed(c) ?? 'var(--ink-3)';
  const rows: { name: string; tokens: number; color?: string; dim?: boolean }[] = [
      ...used.map((x) => ({ name: x.name, tokens: x.tokens, color: lit(x.color) })),
      ...(free && free.tokens > 0 ? [{ name: free.name, tokens: free.tokens }] : []),
      ...(buf && buf.tokens > 0 ? [{ name: buf.name, tokens: buf.tokens, color: lit(buf.color), dim: true }] : []),
    ];
  return (
      <div className="ctx-box st-ctx">
        <div className="st-ctx-hd">
          <span className="st-ctx-t">Context usage</span>
          <span className="st-ctx-model">{c.model}</span>
          <span className="st-ctx-fill" />
          <span className="st-ctx-pct">{c.percentage}%</span>
          <span className="st-ctx-of">
            {tok(c.totalTokens)} / {tok(c.rawMaxTokens)}
          </span>
        </div>
        <div className="st-ctx-body">
          <div className="st-ctx-grid" aria-hidden="true" style={{ gridTemplateColumns: `repeat(${c.gridRows[0]?.length ?? 10}, 11px)` }}>
            {c.gridRows.flatMap((r, i) =>
              r.map((cell, j) => {
                const kind = cell.categoryName === 'Free space' ? 'f' : cell.categoryName === BUF ? 'b' : cell.squareFullness >= 0.7 ? '' : 'p';
                return <i key={`${i}.${j}`} className={kind} style={kind === 'f' ? undefined : ({ '--c': lit(cell.color) } as React.CSSProperties)} />;
              }),
            )}
          </div>
          <div className="st-ctx-legend">
            {rows.map((x) => (
              <div key={x.name} className={`st-ctx-row${x.dim ? ' dim' : ''}`}>
                <i className={x.color ? '' : 'f'} style={x.color ? ({ '--c': x.color } as React.CSSProperties) : undefined} />
                <span className="st-ctx-name">{x.name}</span>
                <span className="st-ctx-tok">{tok(x.tokens)}</span>
                <span className="st-ctx-share">{pct(x.tokens)}</span>
              </div>
            ))}
          </div>
        </div>
        {shown.length > 0 && (
          <div className="st-ctx-secs">
            {shown.map(([t, hint, n, noun, tokens]) => (
              <div key={t} className="st-ctx-sec">
                <span className="st-ctx-name">{t}</span>
                <span className="st-ctx-hint">{hint}</span>
                <span className="st-ctx-fill" />
                <span className="st-ctx-tok">
                  {n} {n === 1 ? noun : `${noun}s`} {'·'} {tok(tokens)} tokens
                </span>
              </div>
            ))}
            <div className="st-ctx-more">/context all to expand</div>
          </div>
        )}
      </div>
    );
}

// ---------------------------------------------------------------- /mcp

const MCP_GROUPS: [string, string, string?][] = [
  ['project', 'Project MCPs'],
  ['local', 'Local MCPs'],
  ['user', 'User MCPs'],
  ['enterprise', 'Enterprise MCPs'],
  ['managed', 'Managed MCPs', 'provided by your organization'],
  ['claudeai', 'claude.ai'],
  ['plugin', 'Plugin MCPs'],
  ['dynamic', 'Built-in MCPs', 'always available'],
];
function mcpIcon(m: McpServer) {
  if (m.status === 'connected') return <span className="dlg-ok dlg-icon">✔</span>;
  if (m.status === 'needs-auth') return <span className="dlg-warn dlg-icon">⚠</span>;
  if (m.status === 'failed') return <span className="dlg-err dlg-icon">✘</span>;
  if (m.status === 'pending') return <span className="dim dlg-icon">◌</span>;
  return <span className="dim dlg-icon">○</span>;
}
const mcpMeta = (m: McpServer) => (m.status === 'connected' && m.tools !== undefined ? `${m.tools} ${m.tools === 1 ? 'tool' : 'tools'}` : m.status === 'needs-auth' ? 'needs authentication' : undefined);

/** /mcp: 'Manage MCP servers', grouped by where each is configured; Enter opens one (reconnect, enable, disable, sign in). */
export function McpDialog({ laneId, s, onDone }: { laneId: string; s: WireState; onDone: Done }) {
  const [at, setAt] = useState(0);
  const [open, setOpen] = useState<string>();
  const [act, setAct] = useState(0);
  const [busy, setBusy] = useState<string>();
  useEffect(() => void window.quill.mcpRefresh(laneId, true), [laneId]);
  const groups = MCP_GROUPS.map(([k, label, path]) => ({ label, path, items: s.mcp.filter((m) => (m.scope ?? 'user') === k).sort((a, b) => a.name.localeCompare(b.name)) })).filter((g) => g.items.length);
  const known = new Set(MCP_GROUPS.map((g) => g[0]));
  const other = s.mcp.filter((m) => !known.has(m.scope ?? 'user'));
  if (other.length) groups.push({ label: 'Other MCPs', path: undefined, items: other });
  const flat = groups.flatMap((g) => g.items);
  const srv = open ? s.mcp.find((m) => m.name === open) : undefined;
  if (srv) {
    const acts: [string, () => void][] = [];
    const own = !!s.engine; // another agent's: its config file is the only place to change it
    const run = (action: 'reconnect' | 'enable' | 'disable') => {
      setBusy(action);
      void window.quill.mcpAction(laneId, srv.name, action).then((e) => {
        setBusy(undefined);
        onDone(e ? `Failed to ${action} ${srv.name}: ${e}` : action === 'reconnect' ? `Reconnected to ${srv.name}.` : `MCP server "${srv.name}" ${action}d`);
      });
    };
    if (srv.status === 'needs-auth' && srv.scope === 'claudeai') acts.push(['Authenticate', () => window.quill.openConnectorSettings()]);
    if (!own && srv.status !== 'disabled') acts.push(['Reconnect', () => run('reconnect')]);
    if (!own) acts.push(srv.status === 'disabled' ? ['Enable', () => run('enable')] : ['Disable', () => run('disable')]);
    acts.push(['Back', () => setOpen(undefined)]);
    return (
      <Frame
        label={`${srv.name} MCP Server`}
        head={`${srv.name} MCP Server`}
        foot="↑/↓ to navigate · Enter to confirm · Esc to go back"
        onKey={(e) => {
          if (e.key === 'Escape') setOpen(undefined);
          else if (e.key === 'Enter') acts[act]?.[1]();
          else if (!moveKey(e, act, acts.length, setAct, true)) return;
          stop(e);
        }}
      >
        <div className="dlg-table">
          <span className="dlg-strong">Status:</span>
          <span>
            {mcpIcon(srv)} {busy ? `${busy}…` : srv.status === 'needs-auth' ? 'needs authentication' : srv.status}
          </span>
          {srv.tools !== undefined && (
            <>
              <span className="dlg-strong">Tools:</span>
              <span>{srv.tools} {srv.tools === 1 ? 'tool' : 'tools'}</span>
            </>
          )}
          {srv.file && (
            <>
              <span className="dlg-strong">Config:</span>
              <span>{tildeOf(srv.file, s.home)}</span>
            </>
          )}
          {srv.error && (
            <>
              <span className="dlg-strong">Error:</span>
              <span className="dlg-err">{srv.error}</span>
            </>
          )}
        </div>
        <div className="dlg-list" role="listbox">
          {acts.map(([t, f], i) => (
            <Row key={t} sel={i === act} num={i + 1} label={t} onHover={() => setAct(i)} onPick={f} />
          ))}
        </div>
      </Frame>
    );
  }
  let idx = -1;
  const agent = s.engine && engineLabel(s.engine);
  const config = s.engine === 'codex' ? '~/.codex/config.toml' : '~/.gemini/config/mcp_config.json';
  const title = agent ? `${agent}'s MCP servers` : 'Manage MCP servers';
  return (
    <Frame
      label={title}
      head={title}
      sub={`${flat.length} ${flat.length === 1 ? 'server' : 'servers'}`}
      onKey={(e) => {
        if (e.key === 'Escape') onDone('MCP dialog dismissed');
        else if (e.key === 'Enter' && flat[at]) setOpen(flat[at].name), setAct(0);
        else if (!moveKey(e, at, flat.length, setAt)) return;
        stop(e);
      }}
    >
      {flat.length === 0 ? (
        agent ? <div className="dim">No MCP servers configured. {agent} reads them from {config}.</div> :
        <div className="dim">No MCP servers configured. Please run /doctor if this is unexpected. Otherwise, run `claude mcp --help` or visit https://code.claude.com/docs/en/mcp to learn more.</div>
      ) : (
        <div className="dlg-list" role="listbox" aria-label="MCP servers">
          {groups.map((g, gi) => (
            <React.Fragment key={g.label}>
              {gi > 0 && <div> </div>}
              <div className="dlg-heading">
                <span className="dlg-strong">{g.label}</span>
                {g.path && <span className="dim"> · {g.path}</span>}
              </div>
              {g.items.map((m) => {
                const i = ++idx;
                return <Row key={m.name} sel={i === at} icon={mcpIcon(m)} label={m.name} meta={mcpMeta(m)} onHover={() => setAt(i)} onPick={() => (setOpen(m.name), setAct(0))} />;
              })}
            </React.Fragment>
          ))}
        </div>
      )}
      <div className="dim">
        {s.mcp.some((m) => m.status === 'failed') && <div>※ Run claude --debug to see error logs</div>}
        <div>{agent ? !!flat.length && `Read-only here: ${agent} runs them, and ${[...new Set(flat.map((m) => (m.file ? tildeOf(m.file, s.home) : config)))].join(', ') || config} is where to change them.` : 'https://code.claude.com/docs/en/mcp for help'}</div>
      </div>
      <div className="dim dlg-italic">↑/↓ to navigate · Enter to confirm · Esc to cancel</div>
    </Frame>
  );
}

// ---------------------------------------------------------------- /tasks

/** /tasks: the CLI's 'Background' dialog: shells and background agents; Enter opens one, x stops a running one. */
export function TasksDialog({ laneId, s, onOpenTask, onOpenAgent, onDone }: { laneId: string; s: WireState; onOpenTask: (id: string) => void; onOpenAgent: (id: string) => void; onDone: Done }) {
  const shells = s.tasks.filter((t) => t.background);
  const agents = s.agents.filter((a) => a.background || a.status === 'running');
  type It = { id: string; kind: 'shell' | 'agent'; label: string; meta: string; running: boolean };
  const items: It[] = [
    ...agents.map((a): It => ({ id: a.id, kind: 'agent', label: a.description || a.name, meta: a.status === 'running' ? 'running' : a.status, running: a.status === 'running' })),
    ...shells.map((t): It => ({ id: t.id, kind: 'shell', label: taskText(t), meta: `${TASK_WORD[t.status]} · ${taskTime(t)}`, running: t.status === 'running' })),
  ];
  const [at, setAt] = useState(0);
  const cur = items[Math.min(at, items.length - 1)];
  const nSh = shells.filter((t) => t.status === 'running').length;
  const nAg = agents.filter((a) => a.status === 'running').length;
  const sub = [nSh && `${nSh} ${nSh === 1 ? 'active shell' : 'active shells'}`, nAg && `${nAg} ${nAg === 1 ? 'active agent' : 'active agents'}`].filter(Boolean).join(', ');
  const both = agents.length > 0 && shells.length > 0;
  const view = (it?: It) => {
    if (!it) return;
    onDone();
    if (it.kind === 'shell') onOpenTask(it.id);
    else onOpenAgent(it.id);
  };
  const foot = ['↑/↓ to select', cur && 'Enter to view', cur?.running && cur.kind === 'shell' && 'x to stop', 'Esc to close'].filter(Boolean).join(' · ');
  return (
    <Frame
      color={C.background}
      label="Background"
      head="Background"
      sub={sub || undefined}
      foot={foot}
      onKey={(e) => {
        if (e.key === 'Escape') onDone(); // the CLI's 'Background dialog dismissed' is display: skip
        else if (e.key === 'Enter') view(cur);
        else if (plain(e) && e.key === 'x' && cur?.running && cur.kind === 'shell') void window.quill.stopTask(laneId, cur.id);
        else if (!moveKey(e, at, items.length, setAt)) return;
        stop(e);
      }}
    >
      {items.length === 0 ? (
        <div className="dim">No tasks currently running</div>
      ) : (
        <div className="dlg-list" role="listbox" aria-label="Background tasks">
          {items.map((it, i) => (
            <React.Fragment key={`${it.kind}:${it.id}`}>
              {both && (i === 0 || items[i - 1].kind !== it.kind) && (
                <>
                  {i > 0 && <div> </div>}
                  <div className="dlg-strong">
                    {it.kind === 'agent' ? 'Agents' : 'Shells'} ({it.kind === 'agent' ? agents.length : shells.length})
                  </div>
                </>
              )}
              <Row sel={i === at} label={it.label} meta={it.meta} onHover={() => setAt(i)} onPick={() => view(it)} />
            </React.Fragment>
          ))}
        </div>
      )}
    </Frame>
  );
}

// ---------------------------------------------------------------- /resume (bottom pane)

const genericTitle = (t: string) => /^(dev|claude|untitled|new lane|new session)$/i.test(t.trim());
const agoShort = (ms: number) => {
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h}h ago` : `${Math.round(h / 24)}d ago`;
};
const bytes = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)}MB` : n >= 1024 ? `${(n / 1024).toFixed(1)}KB` : `${n}B`);
const samePath = (a?: string, b?: string) => !!a && !!b && a.replace(/[\\/]+$/, '').toLowerCase() === b.replace(/[\\/]+$/, '').toLowerCase();

/**
 * /resume [query]: the CLI's 'Resume session' pane in place of the prompt. The same session files as the CLI;
 * typing searches; ctrl+a every project, ctrl+w every worktree of this repo, ctrl+b only this branch. Enter
 * opens it here (another folder's opens as a new session there; one open elsewhere is focused). ctrl+e
 * archives / unarchives the selected one (the CLI's archived.json beside its transcript); archived ones are
 * hidden until ctrl+s ('show archived'), and read ' · archived'.
 */
export function ResumePane({
  laneId,
  cwd,
  home,
  branch,
  query,
  live,
  onDone,
}: {
  laneId: string;
  cwd: string;
  home?: string;
  branch?: string;
  query: string;
  live: (sessionId: string) => string | undefined;
  onDone: Done;
}) {
  const [scope, setScope] = useState<ResumeScope>('folder');
  const [onlyBranch, setOnlyBranch] = useState(false);
  /** The list: the last one read for this folder and scope at once, refreshed behind it (null until any is in). */
  const [all, setAll] = useState<SessionSummary[] | null>(() => cached<SessionSummary[]>(`sessions:folder:${cwd}`) ?? null);
  const [q, setQ] = useState(query);
  const [searching, setSearching] = useState(!!query);
  const [at, setAt] = useState(0);
  /** Ctrl+R: 'Rename session:' for the selected row; Space: its preview. */
  const [rename, setRename] = useState<{ id: string; dir?: string; text: string; placeholder: string }>();
  const [preview, setPreview] = useState<{ x: SessionSummary; rows?: PreviewRow[]; count?: number }>();
  const [reload, setReload] = useState(0);
  /** ctrl+s shows archived conversations; ctrl+e's changes show at once (put back if the write fails, with the error in the footer). */
  const [showArchived, setShowArchived] = useState(false);
  const [archOver, setArchOver] = useState<Map<string, boolean>>(() => new Map());
  const [err, setErr] = useState<string | null>(null);
  const box = useRef<HTMLElement>(null);
  useEffect(() => box.current?.focus(), [rename, preview]);
  useEffect(() => {
    let on = true;
    const key = `sessions:${scope}:${cwd}`;
    setAll(cached<SessionSummary[]>(key) ?? null);
    window.quill.listSessions(laneId, scope).then(
      (x) => on && setAll(remember(key, x)),
      () => on && setAll((cur) => cur ?? []),
    );
    return () => void (on = false);
  }, [scope, reload]);
  const openPreview = (x?: SessionSummary) => {
    if (!x) return;
    setPreview({ x });
    void window.quill.sessionPreview(laneId, x.id, x.cwd).then((r) => setPreview((p) => (p?.x.id === x.id ? { x, rows: r?.rows ?? [], count: r?.count ?? 0 } : p)));
  };
  const saveRename = () => {
    const r = rename;
    setRename(undefined);
    if (!r || !r.text.trim()) return;
    void window.quill.renameSession(laneId, r.id, r.text.trim(), r.dir).then((ok) => ok && setReload((n) => n + 1));
  };
  const isArchived = (x: SessionSummary) => archOver.get(x.id) ?? x.archived ?? false;
  const base = useMemo(() => (all ?? []).filter((x) => !onlyBranch || !branch || x.branch === branch), [all, onlyBranch, branch]);
  const archivedIds = useMemo(() => new Set(base.filter(isArchived).map((x) => x.id)), [base, archOver]);
  const list = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return base
      .filter((x) => showArchived || !archivedIds.has(x.id))
      .filter((x) => words.every((w) => `${x.title} ${x.id} ${x.branch ?? ''}`.toLowerCase().includes(w)))
      .slice(0, 400);
  }, [base, q, showArchived, archivedIds]);
  useEffect(() => setAt(0), [q, scope, onlyBranch]);
  useEffect(() => setAt((i) => Math.max(0, Math.min(i, list.length - 1))), [list.length]);
  /** ctrl+e: flip the selected row; archiving while archived ones are hidden moves the cursor to the next row still shown. */
  const toggleArchive = (x?: SessionSummary) => {
    if (!x) return;
    const next = !isArchived(x);
    setArchOver((m) => new Map(m).set(x.id, next));
    if (next && !showArchived) {
      const i = list.indexOf(x);
      const after = [...list.slice(i + 1), ...list.slice(0, Math.max(i, 0)).reverse()].find((y) => !isArchived(y));
      const left = list.filter((y) => y !== x);
      if (after) setAt(Math.max(0, left.indexOf(after)));
    }
    void window.quill.archiveSession(laneId, x.id, next, x.cwd).then(
      (ok) => {
        if (ok) return;
        setArchOver((m) => new Map(m).set(x.id, !next));
        setErr(next ? "Couldn't archive the session. Try again." : "Couldn't unarchive the session. Try again.");
      },
      () => {
        setArchOver((m) => new Map(m).set(x.id, !next));
        setErr(next ? "Couldn't archive the session. Try again." : "Couldn't unarchive the session. Try again.");
      },
    );
  };
  const open = (x?: SessionSummary) => {
    if (!x) return;
    onDone();
    const other = live(x.id);
    if (other) focusSession(other);
    else if (x.cwd && !samePath(x.cwd, cwd)) void window.quill.openSessionIn(x.cwd, x.id, laneId);
    else openConversation(laneId, x);
  };
  const ROWS = Math.max(3, Math.floor((window.innerHeight * 0.5) / 16 / 3));
  const start = Math.max(0, Math.min(at - Math.floor(ROWS / 2), list.length - ROWS));
  const onKey = (ev: React.KeyboardEvent) => {
    const k = ev.key;
    const ctrl = ev.ctrlKey && !ev.altKey && !ev.metaKey;
    if (preview) {
      if (k === 'Escape') setPreview(undefined);
      else if (k === 'Enter') open(preview.x);
      else return;
      return stop(ev);
    }
    if (rename) return; // the name field has the keys
    setErr(null);
    if (ctrl && k.toLowerCase() === 's') setShowArchived((v) => !v);
    else if (ctrl && k.toLowerCase() === 'e' && !searching && list[at]) toggleArchive(list[at]);
    else if (ctrl && k.toLowerCase() === 'r' && !searching && list[at]) {
      const x = list[at];
      setRename({ id: x.id, dir: x.cwd, text: '', placeholder: genericTitle(x.title) ? 'Enter new session name' : x.title });
    } else if (plain(ev) && k === ' ' && !searching && list[at]) openPreview(list[at]);
    else if (ctrl && k.toLowerCase() === 'a') setScope((s) => (s === 'all' ? 'folder' : 'all'));
    else if (ctrl && k.toLowerCase() === 'w' && !searching) setScope((s) => (s === 'repo' ? 'folder' : 'repo'));
    else if (ctrl && k.toLowerCase() === 'b' && !searching && branch) setOnlyBranch((b) => !b);
    else if (searching) {
      if (k === 'Escape') q ? setQ('') : setSearching(false);
      else if (k === 'Enter') open(list[at]);
      else if (k === 'ArrowDown' || k === 'ArrowUp') setSearching(false);
      else if (k === 'Backspace') setQ((x) => x.slice(0, -1));
      else if (plain(ev) && k.length === 1) setQ((x) => x + k);
      else return;
    } else if (k === 'Escape') onDone();
    else if (k === 'Enter') open(list[at]);
    else if (k === 'ArrowUp' && at === 0) setSearching(true);
    else if (moveKey(ev, at, list.length, setAt)) {
      /* moved */
    } else if (plain(ev) && k === '/') setSearching(true);
    else if (plain(ev) && k.length === 1 && k !== ' ') setSearching(true), setQ(k);
    else return;
    stop(ev);
  };
  const folderName = (p: string) => p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? p;
  const filters = [scope !== 'all' && folderName(cwd), onlyBranch && branch].filter(Boolean) as string[];
  const archHint = archivedIds.size > 0 && `ctrl+s to ${showArchived ? 'hide archived' : 'show archived'}`;
  const foot = searching
    ? ['Type to Search', archHint, 'Enter to select', 'Esc to clear'].filter(Boolean)
    : [
        scope === 'all' ? 'ctrl+a to only show current repo' : 'ctrl+a to show all projects',
        branch && (onlyBranch ? 'ctrl+b to show all branches' : 'ctrl+b to only show current branch'),
        scope === 'repo' ? 'ctrl+w to only show current worktree' : 'ctrl+w to show all worktrees',
        list[at] && 'space to preview',
        list[at] && 'ctrl+r to rename',
        list[at] && `ctrl+e to ${isArchived(list[at]) ? 'unarchive' : 'archive'}`,
        archHint,
        'Type to search',
        'Esc to cancel',
      ].filter(Boolean);
  if (preview)
    return (
      <section className="dlg-resume dlg-preview" tabIndex={-1} aria-label="Session preview" onKeyDown={onKey} ref={box}>
        {!preview.rows ? (
          <div className="dlg-col">
            <div className="dim">Loading session…</div>
            <div className="dim">Esc to cancel</div>
          </div>
        ) : (
          <>
            <div className="dlg-preview-body">
              {preview.rows.map((r, i) =>
                r.role === 'tool' ? (
                  <div key={i} className="dlg-preview-row dim">
                    <span className="dlg-preview-mark">⏺</span>
                    <span>{r.text}</span>
                  </div>
                ) : (
                  <div key={i} className={`dlg-preview-row${r.role === 'user' ? ' dlg-preview-user' : ''}`}>
                    <span className="dlg-preview-mark">{r.role === 'user' ? '❯' : '⏺'}</span>
                    <span className="dlg-preview-text">{r.text}</span>
                  </div>
                ),
              )}
            </div>
            <div className="dlg-preview-foot">
              <div>
                {agoShort(preview.x.modified)} · {preview.count} messages{preview.x.branch && preview.x.branch !== 'HEAD' ? ` · ${preview.x.branch}` : ''}
              </div>
              <div className="dim">Enter to resume · Esc to cancel</div>
            </div>
          </>
        )}
      </section>
    );
  return (
    <section className="dlg-resume" tabIndex={-1} aria-label="Resume session" onKeyDown={onKey} ref={box}>
      <div className="dlg-resume-title">
        Resume session
        {!searching && list.length > ROWS && (
          <span className="dim">
            {' '}
            ({at + 1} of {list.length})
          </span>
        )}
        {all === null && <span className="dim"> · Refreshing…</span>}
      </div>
      <SearchBox q={q} focused={searching} />
      {filters.length > 0 && !searching && <div className="dim dlg-indent2">{filters.join(' · ')}</div>}
      {rename && (
        <div className="dlg-indent2 dlg-col">
          <div> </div>
          <div className="dlg-strong-b">Rename session:</div>
          <div> </div>
          <TextBox
            value={rename.text}
            setValue={(text) => setRename({ ...rename, text })}
            placeholder={rename.placeholder}
            onEnter={saveRename}
            onEsc={() => setRename(undefined)}
          />
          <div className="dim">Enter to save · Esc to cancel</div>
        </div>
      )}
      <div> </div>
      {all !== null && q.trim() && list.length === 0 && <div className="dim dlg-indent1">No sessions match &quot;{q}&quot;.</div>}
      {all !== null && !searching && !q.trim() && list.length === 0 && archivedIds.size > 0 && <div className="dim dlg-indent1">Archived sessions are hidden.</div>}
      {all !== null && !q.trim() && (all ?? []).length === 0 && (
        <div className="dim dlg-indent1">{scope === 'all' ? 'No conversations found.' : 'No conversations found in this project.'}</div>
      )}
      {!rename && <div className="dlg-list" role="listbox" aria-label="Sessions">
        {list.slice(start, start + ROWS).map((x, i) => {
          const n = start + i;
          const desc = [agoShort(x.modified), x.branch && x.branch !== 'HEAD' ? x.branch : '', x.size !== undefined ? bytes(x.size) : '', scope === 'all' && x.cwd ? tildeOf(x.cwd, home) : '', live(x.id) ? 'open' : '', archivedIds.has(x.id) ? 'archived' : ''].filter(Boolean).join(' · ');
          return (
            <Row
              key={x.id}
              stacked
              sel={!searching && n === at}
              num={n + 1}
              label={genericTitle(x.title) ? 'Untitled conversation' : x.title}
              desc={desc}
              onHover={() => (setAt(n), setSearching(false))}
              onPick={() => open(x)}
            />
          );
        })}
      </div>}
      {!rename && (err ? <div className="dlg-err dlg-indent2">{err}</div> : <div className="dim dlg-indent2">{foot.join(' · ')}</div>)}
    </section>
  );
}

// ---------------------------------------------------------------- /memory

/**
 * /memory: the CLI's toggles on top (Auto-memory, and Auto-dream where Claude Code offers it; true / false, written to
 * ~/.claude/settings.json), then User instructions, Project instructions, the other CLAUDE.md files loaded here and the
 * auto-memory folder. The list has the cursor first; Up from its top row goes to the toggles, Down from the last back.
 */
export function MemoryDialog({ laneId, engine, files, cwd, home, onOpen, onDone }: { laneId: string; engine?: WireState['engine']; files: { path: string; label: string }[]; cwd: string; home?: string; onOpen: (path: string) => void; onDone: Done }) {
  const norm = (p: string) => p.replace(/\\/g, '/').toLowerCase();
  const rows = files.map((f) => {
    if (f.label === 'User memory') return { path: f.path, label: 'User instructions', desc: engine ? `Saved in ${tildeOf(f.path, home)}` : 'Saved in ~/.claude/CLAUDE.md' };
    if (f.label === 'Auto memory') return { path: f.path.replace(/[\\/][^\\/]+$/, ''), label: 'Open auto-memory folder', desc: '' };
    if (engine && f.label === 'Project memory' && norm(dirOf(f.path)) === norm(cwd)) return { path: f.path, label: 'Project instructions', desc: `Checked in at ./${f.path.slice(dirOf(f.path).length + 1)}` };
    if (!engine && norm(f.path) === norm(`${cwd}/CLAUDE.md`)) return { path: f.path, label: 'Project instructions', desc: 'Checked in at ./CLAUDE.md' };
    if (f.label === CLAUDE_MEMORY) return { path: f.path, label: tildeOf(f.path, home), desc: `Claude Code's; ${engineLabel(engine ?? 'claude')} does not load it by itself` };
    const rel = norm(f.path).startsWith(norm(cwd) + '/') ? `./${f.path.slice(cwd.length + 1).replace(/\\/g, '/')}` : tildeOf(f.path, home);
    return { path: f.path, label: rel, desc: '' };
  });
  const auto = rows.findIndex((r) => r.label === 'Open auto-memory folder');
  if (auto >= 0) rows.push(...rows.splice(auto, 1));
  const [at, setAt] = useState(0);
  const [tg, setTg] = useState<MemoryToggles>();
  const [zone, setZone] = useState<'toggles' | 'list'>('list');
  const [tAt, setTAt] = useState(0);
  useEffect(() => {
    if (engine) return; // auto-memory and auto-dream are Claude Code's
    let on = true;
    window.quill.memoryToggles(laneId).then(
      (x) => on && setTg(x),
      () => {},
    );
    return () => void (on = false);
  }, [laneId]);
  // The CLI's par() / mar(): a dim status only when the toggle can't be changed.
  const toggles: { key: 'autoMemory' | 'autoDream'; label: string; value: boolean; desc?: string; disabled: boolean }[] = tg
    ? [
        { key: 'autoMemory', label: 'Auto-memory', value: tg.autoMemory, desc: tg.autoMemoryLocked, disabled: !!tg.autoMemoryLocked },
        ...(tg.dream !== undefined
          ? [{ key: 'autoDream' as const, label: 'Auto-dream', value: tg.autoMemory && tg.dream, desc: tg.autoMemory ? '…' : 'off while auto-memory is off', disabled: !tg.autoMemory }]
          : []),
      ]
    : [];
  const flip = (i: number) => {
    const t = toggles[i];
    if (!t || t.disabled || !tg) return;
    const next = !t.value;
    setTg(t.key === 'autoMemory' ? { ...tg, autoMemory: next } : { ...tg, dream: next });
    void window.quill.setMemoryToggle(laneId, t.key, next);
  };
  return (
    <Frame
      color={C.remember}
      label="Memory"
      head="Memory"
      foot="Enter to confirm · Esc to cancel"
      onKey={(e) => {
        const k = e.key;
        if (k === 'Escape') onDone();
        else if (zone === 'toggles') {
          if (k === 'ArrowDown' && tAt === toggles.length - 1) setZone('list'), setAt(0);
          else if (k === 'Enter' || k === ' ') flip(tAt);
          else if (!moveKey(e, tAt, toggles.length, setTAt)) return;
        } else if (k === 'ArrowUp' && at === 0 && toggles.length) setZone('toggles'), setTAt(toggles.length - 1);
        else if (k === 'Enter' && rows[at]) onOpen(rows[at].path);
        else if (!moveKey(e, at, rows.length, setAt, true)) return;
        stop(e);
      }}
    >
      {toggles.length > 0 && (
        <div className="dlg-list dlg-cfg-list" role="listbox" aria-label="Memory settings">
          {toggles.map((t, i) => {
            const sel = zone === 'toggles' && i === tAt;
            return (
              <div
                key={t.key}
                role="option"
                aria-selected={sel}
                className={`dlg-row dlg-cfg${sel ? ' dlg-sel' : ''}${t.disabled ? ' dim' : ''}`}
                onMouseMove={() => (setZone('toggles'), setTAt(i))}
                onMouseDown={(e) => (e.preventDefault(), flip(i))}
              >
                <span className="dlg-ptr">{sel ? '❯' : ' '}</span>
                <span className="dlg-cfg-k">{t.label}</span>
                <span className="dlg-cfg-v">{String(t.value)}</span>
                {t.desc && <span className="dim dlg-cfg-desc">{t.desc}</span>}
              </div>
            );
          })}
        </div>
      )}
      <div className="dlg-list" role="listbox" aria-label="Memory files">
        {rows.length === 0 && <div className="dim">{engine ? `No instruction files found. ${engineLabel(engine)} reads ${engine === 'codex' ? 'AGENTS.md' : 'GEMINI.md and AGENTS.md'}.` : 'No memory files found for this session.'}</div>}
        {rows.map((r, i) => (
          <Row key={r.path} sel={zone === 'list' && i === at} num={i + 1} label={r.label} desc={r.desc} onHover={() => (setZone('list'), setAt(i))} onPick={() => onOpen(r.path)} />
        ))}
      </div>
      {!engine && (
        <div className="dim">
          Learn more: <span className="dlg-link">https://code.claude.com/docs/en/memory</span>
        </div>
      )}
    </Frame>
  );
}

// ---------------------------------------------------------------- /effort

const EFFORT_LEVELS = [
  { value: 'low', color: '#EBCB8B' },
  { value: 'medium', color: '#74BA68' },
  { value: 'high', color: '#B48EAD' },
  { value: 'xhigh', color: '#A3BE8C' },
  { value: 'max', color: '#88C0D0' },
];
/** Claude Code's words for each level (the /effort result line). */
export const EFFORT_TEXT: Record<string, string> = {
  low: 'Quick, straightforward implementation',
  medium: 'Balanced approach with standard testing',
  high: 'Comprehensive implementation with extensive testing',
  xhigh: 'Extended reasoning with thorough analysis (on supported models)',
  max: 'Maximum capability with deepest reasoning (on supported models)',
};

/**
 * /effort with no argument: the CLI's slider ('Faster' ... 'Smarter', the ▲ under the level). ←/→ adjust, Enter
 * sets it as the default for new sessions, s for this session only, Esc cancels.
 */
export function EffortDialog({ current, onPick, onDone }: { current?: string; onPick: (level: string, save: boolean) => void; onDone: Done }) {
  const start = EFFORT_LEVELS.findIndex((l) => l.value === current);
  const [at, setAt] = useState(start >= 0 ? start : 2);
  const TRI = [1, 10, 20, 30, 40];
  const WIDTH = 42;
  const SPACERS = [5, 5, 5, 6];
  return (
    <Frame
      label="Effort"
      head="Effort"
      foot="←/→ to adjust · Enter to confirm · s for this session only · Esc to cancel"
      onKey={(e) => {
        const k = e.key;
        if (k === 'Escape') onDone('Cancelled');
        else if (k === 'ArrowLeft') setAt((a) => Math.max(0, a - 1));
        else if (k === 'ArrowRight') setAt((a) => Math.min(EFFORT_LEVELS.length - 1, a + 1));
        else if (k === 'Enter') onPick(EFFORT_LEVELS[at].value, true);
        else if (plain(e) && k === 's') onPick(EFFORT_LEVELS[at].value, false);
        else return;
        stop(e);
      }}
    >
      <div className="eff-slider" style={{ width: `${WIDTH}ch` }}>
        <div className="eff-ends">
          <span>Faster</span>
          <span>Smarter</span>
        </div>
        <div>
          <span className="dim">{'─'.repeat(TRI[at])}</span>
          <span className="dlg-strong">▲</span>
          <span className="dim">{'─'.repeat(WIDTH - TRI[at] - 1)}</span>
        </div>
        <div className="eff-labels">
          {EFFORT_LEVELS.map((l, i) => (
            <React.Fragment key={l.value}>
              {i > 0 && ' '.repeat(SPACERS[i - 1])}
              {i === at ? (
                <span className="dlg-strong" style={{ color: l.color }}>
                  {l.value}
                </span>
              ) : (
                <span className="dim">{l.value}</span>
              )}
            </React.Fragment>
          ))}
        </div>
      </div>
    </Frame>
  );
}

// ---------------------------------------------------------------- Alt+T thinking

/**
 * Alt+T: the CLI's 'Toggle thinking mode' select (Enabled / Disabled). Mid-conversation, picking the other value
 * first shows its latency warning; Enter proceeds, Esc goes back to the list.
 */
export function ThinkingDialog({ on, midConversation, onPick, onDone }: { on: boolean; midConversation: boolean; onPick: (on: boolean) => void; onDone: Done }) {
  const OPTS = [
    { on: true, label: 'Enabled', desc: 'Claude will think before responding' },
    { on: false, label: 'Disabled', desc: 'Claude will respond without extended thinking' },
  ];
  const [at, setAt] = useState(on ? 0 : 1);
  const [confirm, setConfirm] = useState<boolean>();
  const go = (i: number) => {
    const v = OPTS[i].on;
    if (midConversation && v !== on) setConfirm(v);
    else onPick(v);
  };
  return (
    <Frame
      label="Toggle thinking mode"
      head="Toggle thinking mode"
      sub="Enable or disable thinking for this session."
      foot="Enter to confirm · Esc to cancel"
      onKey={(e) => {
        if (e.key === 'Escape') confirm !== undefined ? setConfirm(undefined) : onDone();
        else if (e.key === 'Enter') confirm !== undefined ? onPick(confirm) : go(at);
        else if (confirm !== undefined || !moveKey(e, at, 2, setAt, true)) return;
        stop(e);
      }}
    >
      {confirm !== undefined ? (
        <div className="dlg-col dlg-gap">
          <div className="dlg-warn">Changing thinking mode mid-conversation will increase latency and may reduce quality. For best results, set this at the start of a session.</div>
          <div className="dlg-warn">Do you want to proceed?</div>
        </div>
      ) : (
        <div className="dlg-list" role="listbox">
          {OPTS.map((o, i) => (
            <Row key={o.label} sel={i === at} num={i + 1} label={o.label} desc={o.desc} onHover={() => setAt(i)} onPick={() => go(i)} />
          ))}
        </div>
      )}
    </Frame>
  );
}

// ---------------------------------------------------------------- /export

/** /export with no file name: 'Export conversation' · Copy to clipboard / Save to file, then 'Enter filename:'. */
export function ExportDialog({ laneId, onDone }: { laneId: string; onDone: Done }) {
  const [at, setAt] = useState(0);
  const [file, setFile] = useState<string>();
  const [data, setData] = useState<{ text: string; name: string }>();
  useEffect(() => {
    void window.quill.transcriptText(laneId).then(setData);
  }, [laneId]);
  const OPTS = [
    { label: 'Copy to clipboard', desc: 'Copy the conversation to your system clipboard' },
    { label: 'Save to file', desc: 'Save the conversation to a file in the current directory' },
  ];
  const go = (i: number) => {
    if (i === 1) return setFile(data?.name ?? 'conversation.txt');
    if (!data) return;
    navigator.clipboard.writeText(data.text).then(
      () => onDone('Conversation copied to clipboard'),
      () => onDone('Failed to export conversation: Unknown error'),
    );
  };
  const save = () => {
    const name = file?.trim();
    if (!name) return;
    void window.quill.exportTranscript(laneId, name).then((r) => onDone(r.ok && r.path ? `Conversation exported to: ${r.path}` : `Failed to export conversation: ${r.error ?? 'Unknown error'}`));
  };
  return (
    <Frame
      label="Export conversation"
      head="Export conversation"
      sub="Select export method"
      foot={file !== undefined ? 'Enter to save · Esc to go back' : 'Esc to cancel'}
      onKey={(e) => {
        if (file !== undefined) return;
        if (e.key === 'Escape') onDone('Export cancelled');
        else if (e.key === 'Enter') go(at);
        else if (!moveKey(e, at, 2, setAt, true)) return;
        stop(e);
      }}
    >
      {file === undefined ? (
        <div className="dlg-list" role="listbox">
          {OPTS.map((o, i) => (
            <Row key={o.label} sel={i === at} num={i + 1} label={o.label} desc={o.desc} onHover={() => setAt(i)} onPick={() => go(i)} />
          ))}
        </div>
      ) : (
        <div className="dlg-col">
          <div>Enter filename:</div>
          <TextBox prefix=">" value={file} setValue={setFile} onEnter={save} onEsc={() => setFile(undefined)} />
        </div>
      )}
    </Frame>
  );
}

// ---------------------------------------------------------------- /copy

/** Code blocks in a reply (the /copy picker's rows): text, language. */
export function codeBlocks(md: string): { text: string; lang: string }[] {
  const out: { text: string; lang: string }[] = [];
  const re = /^ {0,3}(`{3,}|~{3,})([^\n`]*)\n([\s\S]*?)\n {0,3}\1[ \t]*$/gm;
  for (let m = re.exec(md); m; m = re.exec(md)) out.push({ text: m[3], lang: m[2].trim().split(/\s+/)[0] ?? '' });
  return out;
}
export const copiedText = (t: string) => `Copied to clipboard (${t.length} characters, ${t.split('\n').length} lines)`;

/** The CLI's file name for a block written with 'w': copy.<lang>, else .txt; the full reply is response.md. */
const copyExt = (lang: string) => {
  const a = lang.replace(/[^a-zA-Z0-9]/g, '');
  return a && a !== 'plaintext' ? `.${a}` : '.txt';
};

/**
 * /copy when the reply has code blocks: 'Select content to copy:' Full response, each block, then 'Always copy
 * full response' (Claude Code's copyFullResponse: later /copy skips the picker). w writes the row to a file.
 */
export function CopyPicker({ laneId, text, onDone }: { laneId: string; text: string; onDone: Done }) {
  const blocks = useMemo(() => codeBlocks(text), [text]);
  const rows = [
    { label: 'Full response', meta: `${text.length} chars · ${text.split('\n').length} lines`, text, file: 'response.md', desc: undefined as string | undefined },
    ...blocks.map((b) => {
      const first = b.text.split('\n').find((l) => l.trim()) ?? '(code block)';
      const n = b.text.split('\n').length;
      return { label: first.length > 120 ? `${first.slice(0, 120)}…` : first, meta: [b.lang, n > 1 ? `${n} lines` : ''].filter(Boolean).join(', '), text: b.text, file: `copy${copyExt(b.lang)}`, desc: undefined as string | undefined };
    }),
    { label: 'Always copy full response', meta: '', text, file: 'response.md', desc: 'Skip this picker in the future (revert via /config)' },
  ];
  const always = rows.length - 1;
  const [at, setAt] = useState(0);
  const go = (i: number) =>
    navigator.clipboard.writeText(rows[i].text).then(
      async () => {
        if (i !== always) return onDone(copiedText(rows[i].text));
        await window.quill.copyFullResponse(laneId, true);
        onDone(`${copiedText(rows[i].text)} Preference saved. Use /config to change copyFullResponse`);
      },
      () => onDone('Could not copy to the clipboard'),
    );
  const write = (i: number) =>
    void window.quill.writeCopy(laneId, rows[i].text, rows[i].file).then((f) => onDone(f ? `Written to ${f}` : 'Failed to write file: could not write it'));
  return (
    <Frame
      label="Copy"
      head={<div className="dim">Select content to copy:</div>}
      foot="Enter to copy · w to write to file · Esc to cancel"
      onKey={(e) => {
        if (e.key === 'Escape') onDone('Copy cancelled');
        else if (e.key === 'Enter') void go(at);
        else if (plain(e) && e.key === 'w') write(at);
        else if (!moveKey(e, at, rows.length, setAt)) return;
        stop(e);
      }}
    >
      <div className="dlg-list" role="listbox">
        {rows.map((r, i) => (
          <Row key={i} sel={i === at} label={r.label} meta={r.meta || undefined} desc={r.desc} onHover={() => setAt(i)} onPick={() => void go(i)} />
        ))}
      </div>
    </Frame>
  );
}

// ---------------------------------------------------------------- /hooks

/** Claude Code 2.1.325's hook events (its /hooks metadata, in its order): name, summary, description, takes a matcher. */
export const HOOK_EVENTS: [string, string, string, boolean][] = [
  ["PreToolUse", "Before tool execution", "Input to command is JSON of tool call arguments.\nExit code 0 - stdout/stderr not shown\nExit code 2 - show stderr to model and block tool call\nOther exit codes - show stderr to user only but continue with tool call", true],
  ["PostToolUse", "After tool execution", "Input to command is JSON with fields \"inputs\" (tool call arguments) and \"response\" (tool call response).\nExit code 0 - stdout shown in transcript mode (ctrl+o)\nExit code 2 - show stderr to model immediately\nOther exit codes - show stderr to user only", true],
  ["PostToolUseFailure", "After tool execution fails", "Input to command is JSON with tool_name, tool_input, tool_use_id, error, error_type, is_interrupt, and is_timeout.\nExit code 0 - stdout shown in transcript mode (ctrl+o)\nExit code 2 - show stderr to model immediately\nOther exit codes - show stderr to user only", true],
  ["PostToolBatch", "After a batch of tool calls resolves", "Fires once after every tool call in a batch has resolved, before the next model request. Input includes tool_calls (array of {tool_name, tool_input, tool_use_id, tool_response}).\nReturn additionalContext via hookSpecificOutput to inject context once for the whole batch.\nExit code 2 - stop the agentic loop (stderr shown to user only)\nOther exit codes - show stderr to user only", false],
  ["PermissionDenied", "After auto mode denies a tool call", "Input to command is JSON with tool_name, tool_input, tool_use_id, and reason.\nReturn {\"hookSpecificOutput\":{\"hookEventName\":\"PermissionDenied\",\"retry\":true}} to tell the model it may retry.\nExit code 0 - stdout shown in transcript mode (ctrl+o)\nOther exit codes - show stderr to user only", true],
  ["Notification", "When notifications are sent", "Input to command is JSON with notification message and type.\nExit code 0 - stdout/stderr not shown\nOther exit codes - show stderr to user only", true],
  ["UserPromptSubmit", "When the user submits a prompt", "Input to command is JSON with original user prompt text.\nExit code 0 - stdout shown to Claude\nExit code 2 - block processing, erase original prompt, and show stderr to user only\nOther exit codes - show stderr to user only", false],
  ["UserPromptExpansion", "When a user-typed slash command expands into a prompt", "Input to command is JSON with expansion_type, command_name, command_args, command_source, and original prompt.\nExit code 0 - stdout shown to Claude\nExit code 2 - block expansion and show stderr to user only\nOther exit codes - show stderr to user only", true],
  ["SessionStart", "When a new session is started", "Input to command is JSON with session start source.\nExit code 0 - stdout shown to Claude\nExit code 2 - show stderr to user only\nOther exit codes - show stderr to user only", true],
  ["Stop", "Right before Claude concludes its response", "Exit code 0 - stdout/stderr not shown\nExit code 2 - show stderr to model and continue conversation\nOther exit codes - show stderr to user only", false],
  ["StopFailure", "When the turn ends due to an API error", "Fires instead of Stop when an API error (rate limit, auth failure, etc.) ended the turn. Fire-and-forget — hook output and exit codes are ignored.", true],
  ["SubagentStart", "When a subagent (Agent tool call) is started", "Input to command is JSON with agent_id and agent_type.\nExit code 0 - JSON additionalContext shown to subagent\nExit code 2 - show stderr to user only\nOther exit codes - show stderr to user only", true],
  ["SubagentStop", "Right before a subagent (Agent tool call) concludes its response", "Input to command is JSON with agent_id, agent_type, and agent_transcript_path.\nExit code 0 - stdout/stderr not shown\nExit code 2 - show stderr to subagent and continue having it run\nOther exit codes - show stderr to user only", true],
  ["PreCompact", "Before conversation compaction", "Input to command is JSON with compaction details.\nExit code 0 - stdout appended as custom compact instructions\nExit code 2 - block compaction\nOther exit codes - show stderr to user only but continue with compaction", true],
  ["PostCompact", "After conversation compaction", "Input to command is JSON with compaction details and the summary.\nExit code 0 - stdout shown to user\nOther exit codes - show stderr to user only", true],
  ["PreModelSwitch", "Before a requested model switch (/model, model picker, set_model)", "Input to command is JSON with from_model, to_model, requested_model, source, context_tokens and the estimated re-cache cost.\nExit code 0 - switch proceeds; JSON permissionDecision allow/deny/ask as for PreToolUse\nExit code 2 - block the switch and show stderr to user\nOther exit codes - show stderr to user only and continue", true],
  ["PostModelSwitch", "After the session model changes (any cause)", "Input to command is JSON with from_model, to_model, requested_model, source, context_tokens and the estimated re-cache cost.\nExit code 0 - stdout shown to Claude on the next request\nOther exit codes - show stderr to user only", true],
  ["SessionEnd", "When a session is ending", "Input to command is JSON with session end reason.\nExit code 0 - command completes successfully\nOther exit codes - show stderr to user only", true],
  ["PermissionRequest", "When a permission dialog is displayed", "Input to command is JSON with tool_name, tool_input, and tool_use_id.\nOutput JSON with hookSpecificOutput containing decision to allow or deny.\nExit code 0 - use hook decision if provided\nOther exit codes - show stderr to user only", true],
  ["Setup", "Repo setup hooks for init and maintenance", "Input to command is JSON with trigger (init or maintenance).\nExit code 0 - JSON additionalContext shown to Claude\nExit code 2 - show stderr to user only\nOther exit codes - show stderr to user only", true],
  ["TeammateIdle", "When a teammate is about to go idle", "Input to command is JSON with teammate_name and team_name.\nExit code 0 - stdout/stderr not shown\nExit code 2 - show stderr to teammate and prevent idle (teammate continues working)\nOther exit codes - show stderr to user only", false],
  ["TaskCreated", "When a task is being created", "Input to command is JSON with task_id, task_subject, task_description, teammate_name, and team_name.\nExit code 0 - stdout/stderr not shown\nExit code 2 - show stderr to model and prevent task creation\nOther exit codes - show stderr to user only", false],
  ["TaskCompleted", "When a task is being marked as completed", "Input to command is JSON with task_id, task_subject, task_description, teammate_name, and team_name.\nExit code 0 - stdout/stderr not shown\nExit code 2 - show stderr to model and prevent task completion\nOther exit codes - show stderr to user only", false],
  ["Elicitation", "When an MCP server requests user input (elicitation)", "Input to command is JSON with mcp_server_name, message, and requested_schema.\nOutput JSON with hookSpecificOutput containing action (accept/decline/cancel) and optional content.\nExit code 0 - use hook response if provided\nExit code 2 - deny the elicitation\nOther exit codes - show stderr to user only", true],
  ["ElicitationResult", "After a user responds to an MCP elicitation", "Input to command is JSON with mcp_server_name, action, content, mode, and elicitation_id.\nOutput JSON with hookSpecificOutput containing optional action and content to override the response.\nExit code 0 - use hook response if provided\nExit code 2 - block the response (action becomes decline)\nOther exit codes - show stderr to user only", true],
  ["ConfigChange", "When configuration files change during a session", "Input to command is JSON with source (user_settings, project_settings, local_settings, policy_settings, skills) and file_path.\nExit code 0 - allow the change\nExit code 2 - block the change from being applied to the session\nOther exit codes - show stderr to user only", true],
  ["InstructionsLoaded", "When an instruction file (CLAUDE.md or rule) is loaded", "Input to command is JSON with file_path, memory_type (User, Project, Local, Managed), load_reason (session_start, nested_traversal, path_glob_match, include, compact), globs (optional — the paths: frontmatter patterns that matched), trigger_file_path (optional — the file Claude touched that caused the load), and parent_file_path (optional — the file that @-included this one).\nExit code 0 - command completes successfully\nOther exit codes - show stderr to user only\nThis hook is observability-only and does not support blocking.", true],
  ["WorktreeCreate", "Create an isolated worktree for VCS-agnostic isolation", "Input to command is JSON with name (suggested worktree slug).\nStdout should contain the absolute path to the created worktree directory.\nExit code 0 - worktree created successfully\nOther exit codes - worktree creation failed", false],
  ["WorktreeRemove", "Remove a previously created worktree", "Input to command is JSON with worktree_path (absolute path to worktree).\nExit code 0 - worktree removed successfully\nOther exit codes - show stderr to user only", false],
  ["CwdChanged", "After the working directory changes", "Input to command is JSON with old_cwd and new_cwd.\nCLAUDE_ENV_FILE is set — write bash exports there to apply env to subsequent BashTool commands.\nHook output can include hookSpecificOutput.watchPaths (array of absolute paths) to register with the FileChanged watcher.\nExit code 0 - command completes successfully\nOther exit codes - show stderr to user only", false],
  ["FileChanged", "When a watched file changes", "Input to command is JSON with file_path and event (change, add, unlink).\nCLAUDE_ENV_FILE is set — write bash exports there to apply env to subsequent BashTool commands.\nThe matcher field specifies filenames to watch in the current directory (e.g. \".envrc|.env\").\nHook output can include hookSpecificOutput.watchPaths (array of absolute paths) to dynamically update the watch list.\nExit code 0 - command completes successfully\nOther exit codes - show stderr to user only", false],
  ["DirectoryAdded", "After a working directory is added mid-session", "Fires after /add-dir or the register_repo_root SDK control request registers a new working directory, after the sandbox configuration has been refreshed — so sandboxed tools and permission state already see the new directory (hook commands themselves run unsandboxed).\nInput to command is JSON with directory (absolute path) and source (\"slash_command\" or \"register_repo_root\").\nExit code 0 - command completes successfully\nOther exit codes - stderr is debug-logged on both paths; for /add-dir, a failure count is summarized to Claude and hook systemMessage output reaches Claude as bounded context; for register_repo_root, everything is debug-logged only", true],
  ["MessageDisplay", "While assistant message text is displayed", "Input to command is JSON with turn_id, message_id, index, final, and delta (the newly completed lines).\nOutput JSON with hookSpecificOutput containing displayContent to replace the delta on screen.\nDisplay-only: the stored message and what the model sees are untouched.\nExit code 0 - use hook response if provided\nOther exit codes - display the original delta", false],
];

/** Where a hook comes from, in the CLI's words: inline tag, header, description. */
const HOOK_SOURCE: Record<HookRow['source'], [string, string, string]> = {
  userSettings: ['User', 'User Settings', 'User settings (~/.claude/settings.json)'],
  projectSettings: ['Project', 'Project Settings', 'Project settings (.claude/settings.json)'],
  localSettings: ['Local', 'Local Settings', 'Local settings (.claude/settings.local.json)'],
  policySettings: ['policySettings', 'policySettings', 'policySettings'],
  pluginHook: ['Plugin', 'Plugin Hooks', 'Plugin hooks (~/.claude/plugins/*/hooks/hooks.json)'],
};
/** The hook's header in the event's list: 'Plugin Hooks (name)' for a plugin's, else the source header. */
const hookHeader = (h: HookRow) => (h.source === 'pluginHook' && h.pluginName ? `${HOOK_SOURCE.pluginHook[1]} (${h.pluginName})` : HOOK_SOURCE[h.source][1]);
/** Where to change a hook, in the CLI's words for its source (its vn()). */
const hookWhere = (h: HookRow, home?: string) =>
  h.source === 'pluginHook'
    ? h.pluginName
      ? `This hook comes from the ${h.pluginName} plugin and stops running when that plugin is disabled (/plugin).`
      : 'This hook comes from a plugin and stops running when that plugin is disabled (/plugin).'
    : h.source === 'policySettings'
      ? "This hook is set by your organization's managed settings and can't be changed here."
      : `To change or remove this hook, edit ${tildeOf(h.file, home)} or ask Claude.`;
const HOOK_TYPE: Record<string, [string, string]> = {
  command: ['Command hook', 'Command'],
  prompt: ['Prompt hook', 'Prompt'],
  agent: ['Agent hook', 'Prompt'],
  http: ['HTTP hook', 'URL'],
  mcp_tool: ['MCP tool hook', 'MCP tool'],
  script: ['Script hook', 'Script'],
};
const SOURCE_ORDER: HookRow['source'][] = ['userSettings', 'projectSettings', 'localSettings', 'policySettings', 'pluginHook'];
const hookLabel = (h: HookRow) => h.statusMessage || h.text;
const lowerFirst = (t: string) => t.replace(/^\p{Lu}(?=\p{Ll}|\s)/u, (c) => c.toLowerCase());
const plural2 = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

type HookView = { v: 'main' } | { v: 'events' } | { v: 'matchers'; event: string } | { v: 'hooks'; event: string; matcher?: string | null } | { v: 'hook'; h: HookRow; back: HookView };

/**
 * /hooks as the CLI's read-only menu: 'Hooks' (N hooks on M events), each event with hooks and its hooks
 * ('[User] command · matcher · type'), then 'All events' → 'Hook events' (every event, its hook count) → an
 * event's matchers → its hooks → one hook (source, command, where to change it). From the settings files, managed
 * settings and the enabled plugins' hooks.json ([Plugin], with the plugin's name).
 */
export function HooksDialog({ laneId, home, onDone }: { laneId: string; home?: string; onDone: Done }) {
  const [rows, setRows] = useState<HookRow[] | null>(null);
  const [view, setView] = useState<HookView>({ v: 'main' });
  const [at, setAt] = useState(0);
  useEffect(() => {
    void window.quill.hooksInfo(laneId).then((r) => setRows(r?.rows ?? []));
  }, [laneId]);
  const go = (v: HookView) => {
    setView(v);
    setAt(0);
  };
  const all = rows ?? [];
  const meta = (e: string) => HOOK_EVENTS.find((x) => x[0] === e);
  const byEvent = (e: string) => all.filter((h) => h.event === e).sort((a, b) => SOURCE_ORDER.indexOf(a.source) - SOURCE_ORDER.indexOf(b.source) || (a.matcher ?? '').localeCompare(b.matcher ?? ''));
  const withHooks = HOOK_EVENTS.filter(([e]) => all.some((h) => h.event === e));
  const foot = (enter: string | undefined, esc: string) => [enter && `Enter to ${enter}`, `Esc to ${esc}`].filter(Boolean).join(' · ');
  let body: React.ReactNode;
  let head = 'Hooks';
  let sub: React.ReactNode;
  let footText = foot('view', 'close');
  let n = 0;
  let pick: (i: number) => void = () => {};
  const back = () => {
    if (view.v === 'main') return onDone();
    if (view.v === 'events') return go({ v: 'main' });
    if (view.v === 'matchers') return go({ v: 'events' });
    if (view.v === 'hooks') return go(meta(view.event)?.[3] ? { v: 'matchers', event: view.event } : { v: 'events' });
    return go(view.back);
  };
  if (view.v === 'main') {
    const flat = withHooks.flatMap(([e]) => byEvent(e));
    sub = rows === null ? '' : flat.length === 0 ? 'no hooks yet' : `${plural2(flat.length, 'hook')} on ${plural2(withHooks.length, 'event')}`;
    n = flat.length + 1;
    pick = (i) => (i < flat.length ? go({ v: 'hook', h: flat[i], back: { v: 'main' } }) : go({ v: 'events' }));
    let k = 0;
    body = (
      <div className="dlg-col dlg-gap">
        <div className="dim">
          This menu is read-only. To add or change a hook, edit settings.json or ask Claude. <span className="dlg-link">Learn more</span>
        </div>
        <div className="dlg-list" role="listbox" aria-label="Hooks">
          {withHooks.map(([e, summary], gi) => (
            <React.Fragment key={e}>
              {gi > 0 && <div> </div>}
              <div className="dlg-heading">
                <b>{e}</b>
                <span className="dim">{'  '}{lowerFirst(summary)}</span>
              </div>
              {byEvent(e).map((h) => {
                const i = k++;
                return (
                  <Row
                    key={i}
                    sel={i === at}
                    icon={<span className="dim dlg-icon">[{HOOK_SOURCE[h.source][0]}]</span>}
                    label={h.text}
                    meta={[h.source === 'pluginHook' ? h.pluginName : undefined, h.matcher, h.type].filter(Boolean).join(' · ')}
                    onHover={() => setAt(i)}
                    onPick={() => pick(i)}
                  />
                );
              })}
            </React.Fragment>
          ))}
          {flat.length > 0 && <div> </div>}
          <Row sel={at === flat.length} label="All events" onHover={() => setAt(flat.length)} onPick={() => pick(flat.length)} />
        </div>
      </div>
    );
  } else if (view.v === 'events') {
    head = 'Hook events';
    sub = `${plural2(HOOK_EVENTS.length, 'event')} · ${withHooks.length} with hooks`;
    footText = foot('open', 'go back');
    n = HOOK_EVENTS.length;
    pick = (i) => {
      const [e, , , matcher] = HOOK_EVENTS[i];
      go(matcher ? { v: 'matchers', event: e } : { v: 'hooks', event: e });
    };
    body = (
      <div className="dlg-list" role="listbox" aria-label="Hook events">
        {HOOK_EVENTS.map(([e, summary], i) => {
          const c = all.filter((h) => h.event === e).length;
          return <Row key={e} sel={i === at} label={e} meta={c > 0 ? plural2(c, 'hook') : undefined} desc={summary} onHover={() => setAt(i)} onPick={() => pick(i)} />;
        })}
      </div>
    );
  } else if (view.v === 'matchers') {
    const ev = view.event;
    const hs = byEvent(ev);
    const matchers = [...new Set(hs.map((h) => h.matcher ?? ''))];
    head = `${ev} - Matchers`;
    sub = <span className="dlg-pre-wrap">{meta(ev)?.[2]}</span>;
    footText = matchers.length ? foot('select', 'go back') : foot(undefined, 'go back');
    n = matchers.length;
    pick = (i) => go({ v: 'hooks', event: ev, matcher: matchers[i] });
    body = matchers.length ? (
      <div className="dlg-list" role="listbox" aria-label="Matchers">
        {matchers.map((m, i) => {
          const these = hs.filter((h) => (h.matcher ?? '') === m);
          const srcs = [...new Set(these.map((h) => HOOK_SOURCE[h.source][0]))].join(', ');
          return <Row key={m || '(all)'} sel={i === at} icon={<span className="dim dlg-icon">[{srcs}]</span>} label={m || '(all)'} meta={plural2(these.length, 'hook')} onHover={() => setAt(i)} onPick={() => pick(i)} />;
        })}
      </div>
    ) : (
      <div className="dlg-col">
        <div className="dim">No hooks configured for this event</div>
        <div className="dim">To add hooks, edit settings.json directly or ask Claude</div>
      </div>
    );
  } else if (view.v === 'hooks') {
    const ev = view.event;
    const hasMatcher = !!meta(ev)?.[3];
    const hs = byEvent(ev).filter((h) => !hasMatcher || view.matcher === undefined || (h.matcher ?? '') === view.matcher);
    head = hasMatcher ? `${ev} - Matcher: ${view.matcher ? view.matcher : '(all)'}` : ev;
    sub = <span className="dlg-pre-wrap">{meta(ev)?.[2]}</span>;
    footText = hs.length ? foot('select', 'go back') : foot(undefined, 'go back');
    n = hs.length;
    pick = (i) => go({ v: 'hook', h: hs[i], back: view });
    body = hs.length ? (
      <div className="dlg-list" role="listbox" aria-label="Hooks">
        {hs.map((h, i) => (
          <Row key={i} sel={i === at} label={hookLabel(h)} meta={h.type} desc={hookHeader(h)} onHover={() => setAt(i)} onPick={() => pick(i)} />
        ))}
      </div>
    ) : (
      <div className="dlg-col">
        <div className="dim">No hooks configured for this event</div>
        <div className="dim">To add hooks, edit settings.json directly or ask Claude</div>
      </div>
    );
  } else {
    const h = view.h;
    const hasMatcher = !!meta(h.event)?.[3];
    head = HOOK_TYPE[h.type]?.[0] ?? `${h.type} hook`;
    sub = hasMatcher ? `${h.event} · ${h.matcher || 'matches everything'}` : h.event;
    footText = foot(undefined, 'go back');
    body = (
      <div className="dlg-col dlg-gap">
        <div className="dlg-table">
          <b>Source:</b>
          <span className="dim dlg-val">{HOOK_SOURCE[h.source][2]}</span>
          {h.pluginName && (
            <>
              <b>Plugin:</b>
              <span className="dim dlg-val">{h.pluginName}</span>
            </>
          )}
          {h.statusMessage && (
            <>
              <b>Status message:</b>
              <span className="dim dlg-val">{h.statusMessage}</span>
            </>
          )}
        </div>
        <div className="dlg-col">
          <div className="dim">{HOOK_TYPE[h.type]?.[1] ?? h.type}</div>
          <div className="dlg-hook-box">{h.text}</div>
        </div>
        <div className="dim">{hookWhere(h, home)}</div>
      </div>
    );
  }
  return (
    <Frame
      label={head}
      head={head}
      sub={sub}
      foot={footText}
      onKey={(e) => {
        if (e.key === 'Escape') back();
        else if (e.key === 'Enter' && n > 0) pick(at);
        else if (!moveKey(e, at, n, setAt)) return;
        stop(e);
      }}
    >
      {body}
    </Frame>
  );
}
