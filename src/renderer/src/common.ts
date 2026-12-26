/*
 * Small helpers the app's parts share (moved out of App.tsx): number and time formats, path helpers,
 * the per-machine store, the screenshot view (INITIAL_VIEW) and window event names.
 */
import type { LaneSummary } from '../../main/index';

/** Opens a session's task output view from outside its pane (Details): detail = { laneId, taskId }. */
export const TASK_EVENT = 'quill:task';
/** Details' Connectors row and tile: open the session's /mcp manage screen in its pane. */
export const MCP_EVENT = 'quill:open-mcp';
/** The plan box's Second opinion: detail { laneId, plan }; the session's pane asks another agent. */
export const OPINION_EVENT = 'quill:opinion';
/** Open a session's Changes tab, on a file's diff when given one (Details' changed files, the display, CHG). */
export const CHANGE_EVENT = 'quill:change';
export const openChangeIn = (laneId: string, path?: string) => window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: { laneId, path } }));
/** Details' Scripts: type a command into the session's Terminal tab (its pane opens it): detail = { laneId, cmd }. */
export const RUN_IN_TERM_EVENT = 'quill:run-in-term';
export const runInTerm = (laneId: string, cmd: string) => window.dispatchEvent(new CustomEvent(RUN_IN_TERM_EVENT, { detail: { laneId, cmd } }));
/** Details' Outline: the chat at one of your prompts: detail = { laneId, eid }. */
export const JUMP_TURN_EVENT = 'quill:jump-turn';
export const jumpToTurn = (laneId: string, eid: string) => window.dispatchEvent(new CustomEvent(JUMP_TURN_EVENT, { detail: { laneId, eid } }));
/** The Skills key: the '/' sheet to browse, on a session's prompt (the focused one when none is named). */
export const BROWSE_EVENT = 'quill:browse-commands';
export const browseCommands = (laneId?: string) => window.dispatchEvent(new CustomEvent<string | undefined>(BROWSE_EVENT, { detail: laneId }));
/** Commit in the Changes tab and Details: the session's own agent does it. */
export const COMMIT_PROMPT = 'Commit the uncommitted work in this session with a clear message.';
export const openMcpIn = (laneId: string) => window.dispatchEvent(new CustomEvent(MCP_EVENT, { detail: { laneId } }));

export const k = (n: number) => (n >= 1_000_000 ? `${+(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));
export const base = (p: string) => p.split(/[\\/]/).pop() ?? p;
/** Files the agent edited inside the session's folder (relative, forward slashes), and the ones it edited elsewhere. */
export function splitTouched(touched: string[], root: string): [string[], string[]] {
  const r = root.replace(/\\/g, '/').toLowerCase().replace(/\/$/, '') + '/';
  const all = touched.map((p) => p.replace(/\\/g, '/'));
  return [all.filter((p) => p.toLowerCase().startsWith(r)).map((p) => p.slice(r.length)), all.filter((p) => !p.toLowerCase().startsWith(r))];
}

export const tilde = (p: string, home: string) => (home && p.toLowerCase().startsWith(home.toLowerCase()) ? '~' + p.slice(home.length) : p);
const shortModel = (m: string) => (m && m !== 'default' ? m.replace(/^claude-/, '').replace(/-(\d)-(\d)$/, ' $1.$2').replace(/-(\d)$/, ' $1') : '');
/** 'Opus 5.5', 'Sonnet', or 'Default model' before the first turn says which. */
export const modelLabel = (m: string) => {
  const t = shortModel(m);
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : 'Default model';
};
/** One blank check for the list, the header and the start screen: no project yet (still at C:\Dev, or your home folder on a PC without it). */
export const noProject = (root: string) => /^[a-z]:[\\/](dev|users[\\/][^\\/]+)[\\/]?$/i.test(root);
export const shortAccount = (label: string) => label.replace(/\s*\(Claude Code login\)\s*$/, '');

/** Seconds only under a minute, then '2m', then '1h 4m'. */
export const elapsed = (from?: number) => {
  const s = Math.max(0, Math.floor((Date.now() - (from ?? Date.now())) / 1000));
  return s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m` : s >= 60 ? `${Math.floor(s / 60)}m` : `${s}s`;
};

/** '53s', '6m 04s', '1h 4m': the header's running clock. */
export const clock = (from?: number) => {
  const s = Math.max(0, Math.floor((Date.now() - (from ?? Date.now())) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
};
/** A running session's LaneSummary.now, as the CLI writes a call: 'Update(src/x.ts)'. */
export const stepWords = (now: string) => (/^waiting for you/.test(now) ? now : now.replace(/^(\S+) (.+)$/, '$1($2)'));

export const ago = (ms: number) => {
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h}h ago` : `${Math.round(h / 24)}d ago`;
};
/** Time until a reset: '2h', '2h 15m', '<1m'. */
export const leftOf = (sec: number) => {
  const m = Math.round((sec * 1000 - Date.now()) / 60000);
  if (m < 1) return '<1m';
  const h = Math.floor(m / 60);
  return h ? (m % 60 ? `${h}h ${m % 60}m` : `${h}h`) : `${m}m`;
};
/** One rule for the word: 'resets in 2h' under a day, 'resets Fri' beyond. */
export const resetsPhrase = (sec: number) =>
  sec * 1000 - Date.now() >= 86_400_000 ? `resets ${new Date(sec * 1000).toLocaleDateString([], { weekday: 'short' })}` : `resets in ${leftOf(sec)}`;
export const store = {
  get: (key: string, fallback: string) => {
    try {
      return localStorage.getItem(key) ?? fallback;
    } catch {
      return fallback;
    }
  },
  set: (key: string, v: string) => {
    try {
      localStorage.setItem(key, v);
    } catch {
      /* per-viewer convenience only */
    }
  },
};
export const modalOpen = () => !!document.querySelector('[aria-modal="true"]');
/** QUILL_VIEW for screenshots; 'agent' opens the first running agent's view once. */
export const INITIAL_VIEW = new URLSearchParams(location.search).get('view') ?? '';

/** Fired after a copy-on-select (useTerminalClipboard in App.tsx); the pane shows its copied note. */
export const COPIED_EVENT = 'quill:copied';

/**
 * Limits live in the rail head (and its hover card), Usage and Settings > Accounts. Elsewhere (the prompt strip,
 * a session's hover card) a 5-hour reading shows only from this percent up: near the limit.
 */
export const NEAR_LIMIT = 80;
export const nearLimit = (pct?: number) => pct !== undefined && pct >= NEAR_LIMIT;
/** A meter's class suffix (ADR 0039). A full context costs a compact, a full limit stops the session: context warns earlier. */
export const meterTone = (pct: number | undefined, scale: 'usage' | 'context' = 'usage') => {
  const [warm, hot] = scale === 'context' ? [60, 80] : [70, 90];
  // Rounded as the percent beside it is: 69.6 prints as 70%.
  const p = Math.round(pct ?? 0);
  return p < warm ? '' : p < hot ? ' warm' : ' hot';
};
/** The same tone as a colour, for SVG fills; `base` below the warning. */
export const meterFill = (pct: number | undefined, base: string) => ({ '': base, ' warm': 'var(--warn)', ' hot': 'var(--err)' })[meterTone(pct)];

/** What a followed session says to keys that would act on it (send, interrupt, mode, rewind). */
export const FOLLOW_NOTE = 'Read-only while it runs in the terminal · Continue here to take it over';
/** The one call behind every Compact key: a handoff note, then the compaction (ADR 0049). */
export const compactSession = (laneId: string) => window.quill.wrapup(laneId);
type CompactAt = Pick<LaneSummary, 'following' | 'ctxTokens' | 'engine' | 'wrapup' | 'compacting' | 'compactBare' | 'loading'> & { busy: boolean };
/** When a Compact key may run, its word and its tooltip. Main looks again when the press arrives. */
export function compactRule(x: CompactAt): { off: boolean; running: boolean; label: 'Compact' | 'Queued' | 'Wrapping up'; title: string } {
  const w = x.wrapup;
  const wait = x.compactBare && x.busy;
  const title = x.following ? FOLLOW_NOTE
    : w ? (w.row === undefined ? `${w.line}. Stop cancels it` : `${w.line}. Cancel it in the prompt's queue`)
    : x.loading ? 'Loading the conversation'
    : x.compacting ? 'Compacting now'
    : !x.ctxTokens ? 'Nothing to compact yet'
    : wait ? 'Wait for the turn to finish'
    : x.compactBare ? '/compact: summarise the conversation to free context'
    : `Finish the current step, write a handoff note, then compact around it.${x.engine === 'codex' ? ' Codex decides what it keeps.' : ''}${x.busy ? '\nStarts after this turn' : ''}`;
  return { off: !!(x.following || w || x.loading || x.compacting || !x.ctxTokens || wait), running: !!w, label: !w ? 'Compact' : w.queued ? 'Queued' : 'Wrapping up', title };
}
/** compactRule() of a session as main last described it; none: no session. */
export const compactRuleOf = (l?: LaneSummary) => compactRule(l ? { ...l, busy: l.status === 'working' || l.status === 'waiting' } : { ctxTokens: 0, busy: false });
/** What a session at work is doing. A wrap-up that still waits is not it. */
export const nowWords = (l: Pick<LaneSummary, 'now' | 'wrapup'>) => (l.wrapup && l.wrapup.row === undefined ? l.wrapup.line : stepWords(l.now ?? ''));
/** Your queued prompts, with their places: all of State.queue but the wrap-up's. */
export const yourQueue = (queue: string[], w?: LaneSummary['wrapup']) => queue.flatMap((text, i) => (i === w?.row ? [] : [{ text, i }]));

/** New project (docs/systems/projects.md): App makes one of your projects and opens its menu on the rail. */
export const NEW_PROJECT_EVENT = 'quill:project-new';
export const openNewProject = () => window.dispatchEvent(new Event(NEW_PROJECT_EVENT));
/** The repo a session works in (its worktree's repo, else its folder): the GitHub account follows it. */
export const repoOf = (l: { home?: string; worktree?: { repo: string }; root: string }) => l.home ?? l.worktree?.repo ?? l.root;
