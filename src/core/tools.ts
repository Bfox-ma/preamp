// Pure helpers shared by the agent session and both UIs (no SDK imports, safe in the renderer).
import { APP_NAME } from './app.js';
import { draftOf, draftTitle } from './draft.js';

const basename = (p: string) => p.split(/[\\/]/).pop() ?? p;

type Call = { name: string };

export const READ = new Set(['Read', 'NotebookRead']);
export const SEARCH = new Set(['Grep', 'Glob', 'ToolSearch']);
export const SHELL = new Set(['Bash', 'PowerShell', 'BashOutput']);
export const EDIT = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
export const WEB = new Set(['WebFetch', 'WebSearch']);

/** The in-process MCP server every app-run session gets (named for the app), and its display-only tool. */
export const WALK_SERVER = APP_NAME.toLowerCase().replace(/[^a-z0-9]+/g, '_');
export const SHOW_CODE = 'show_code';
/** The tool name Claude Code sees: mcp__<server>__show_code. */
export const SHOW_CODE_TOOL = `mcp__${WALK_SERVER}__${SHOW_CODE}`;
/** The same server's draft tool (ADR 0025): an editable email / message card in the transcript. */
export const DRAFT = 'draft';
export const DRAFT_TOOL = `mcp__${WALK_SERVER}__${DRAFT}`;
/** Its dev_server tool: the app starts, lists, reads and stops dev servers for the session (src/main/devservers.ts). */
export const DEV_SERVER = 'dev_server';
export const DEV_SERVER_TOOL = `mcp__${WALK_SERVER}__${DEV_SERVER}`;
export const RECALL = 'recall';
export const RECALL_TOOL = `mcp__${WALK_SERVER}__${RECALL}`;
export const CODE_MAP = 'code_map';
export const CODE_MAP_TOOL = `mcp__${WALK_SERVER}__${CODE_MAP}`;
export const CLAIM_FILES = 'claim_files';
export const CLAIM_FILES_TOOL = `mcp__${WALK_SERVER}__${CLAIM_FILES}`;
export const RUN_CHECK = 'run_check';
export const RUN_CHECK_TOOL = `mcp__${WALK_SERVER}__${RUN_CHECK}`;
export const PIN_CARD = 'pin_card';
export const PIN_CARD_TOOL = `mcp__${WALK_SERVER}__${PIN_CARD}`;
/** Convene the Council (docs/systems/council.md) on a question and get its verdict back (/council). */
export const COUNCIL = 'council';
export const COUNCIL_TOOL = `mcp__${WALK_SERVER}__${COUNCIL}`;
/** Cross-engine orchestration (ADR 0032): a read-only second brain, work with another open session, start worker
 *  sessions on any engine and wait for them. The app gates the writes itself (spawn, message), on every engine. */
export const CONSULT_AGENT = 'consult_agent';
export const CONSULT_AGENT_TOOL = `mcp__${WALK_SERVER}__${CONSULT_AGENT}`;
export const WORK_WITH = 'work_with_session';
export const WORK_WITH_TOOL = `mcp__${WALK_SERVER}__${WORK_WITH}`;
export const SPAWN_AGENT = 'spawn_agent';
export const SPAWN_AGENT_TOOL = `mcp__${WALK_SERVER}__${SPAWN_AGENT}`;
export const WAIT_SESSIONS = 'wait_for_sessions';
export const WAIT_SESSIONS_TOOL = `mcp__${WALK_SERVER}__${WAIT_SESSIONS}`;
/** Teams: be woken when another session finishes or needs you, link sessions, and the note a team shares. */
export const WATCH_SESSION = 'watch_session';
export const WATCH_SESSION_TOOL = `mcp__${WALK_SERVER}__${WATCH_SESSION}`;
export const LINK_SESSIONS = 'link_sessions';
export const LINK_SESSIONS_TOOL = `mcp__${WALK_SERVER}__${LINK_SESSIONS}`;
export const TEAM_NOTE = 'team_note';
export const TEAM_NOTE_TOOL = `mcp__${WALK_SERVER}__${TEAM_NOTE}`;
/** Goals (src/core/goal.ts): the Lead keeps its goal up to date, has its plan approved, asks you, and signs off. */
export const UPDATE_GOAL = 'update_goal';
export const UPDATE_GOAL_TOOL = `mcp__${WALK_SERVER}__${UPDATE_GOAL}`;
export const PROPOSE_GOAL_PLAN = 'propose_goal_plan';
export const PROPOSE_GOAL_PLAN_TOOL = `mcp__${WALK_SERVER}__${PROPOSE_GOAL_PLAN}`;
export const COMPLETE_GOAL = 'complete_goal';
export const COMPLETE_GOAL_TOOL = `mcp__${WALK_SERVER}__${COMPLETE_GOAL}`;
export const ESCALATE_GOAL = 'escalate_goal';
export const ESCALATE_GOAL_TOOL = `mcp__${WALK_SERVER}__${ESCALATE_GOAL}`;
const GOAL_TOOLS = [UPDATE_GOAL_TOOL, PROPOSE_GOAL_PLAN_TOOL, COMPLETE_GOAL_TOOL, ESCALATE_GOAL_TOOL];
export const ORCH_TOOLS = [CONSULT_AGENT_TOOL, WORK_WITH_TOOL, SPAWN_AGENT_TOOL, WAIT_SESSIONS_TOOL, WATCH_SESSION_TOOL, LINK_SESSIONS_TOOL, TEAM_NOTE_TOOL, ...GOAL_TOOLS];
/** Saved secrets by name (ADR 0036): the app asks the user itself, every time, on every engine. */
export const REQUEST_ENV = 'request_env';
export const REQUEST_ENV_TOOL = `mcp__${WALK_SERVER}__${REQUEST_ENV}`;
/** The project tools the engines let through: they read the project's own record, or the app asks itself. */
export const PROJECT_TOOLS = [RECALL_TOOL, CODE_MAP_TOOL, CLAIM_FILES_TOOL, RUN_CHECK_TOOL, PIN_CARD_TOOL, COUNCIL_TOOL, REQUEST_ENV_TOOL, ...ORCH_TOOLS];
export const SESSIONS = 'sessions';
export const SESSIONS_TOOL = `mcp__${WALK_SERVER}__${SESSIONS}`;
export const ASK_SESSION = 'ask_session';
export const ASK_SESSION_TOOL = `mcp__${WALK_SERVER}__${ASK_SESSION}`;

export const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
/** An engine id as people say it: 'codex' -> 'Codex', 'antigravity' / 'agy' -> 'Antigravity'. */
export const engineLabel = (e: string) => (/^(agy|antigravity|gemini)$/i.test(e) ? 'Antigravity' : /^(codex|gpt)$/i.test(e) ? 'Codex' : /^claude$/i.test(e) ? 'Claude' : e || 'agent');

/** A token count as exact as the window's k() prints it. */
export const tokensShown = (n: number) => (n >= 1_000_000 ? Math.round(+(n / 1_000_000).toFixed(1) * 1_000_000) : n >= 1000 ? Math.min(999_999, Math.round(n / 1000) * 1000) : n);

/** A byte count as Claude Code prints it (nn in 2.1.x): '512 bytes', '12.3KB', '4MB', '1.2GB'. */
export function fmtBytes(n: number): string {
  const kb = n / 1024;
  if (kb < 1) return `${n} bytes`;
  if (kb < 1024) return `${kb.toFixed(1).replace(/\.0$/, '')}KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1).replace(/\.0$/, '')}MB`;
  return `${(mb / 1024).toFixed(1).replace(/\.0$/, '')}GB`;
}

/** A duration as the CLI prints it: '9s', '2m 18s', '1h 4m'. */
export function fmtDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}

export function describeTool(name: string, input: Record<string, unknown>): string {
  const s = (k: string) => (typeof input[k] === 'string' ? (input[k] as string) : '');
  const path = s('file_path') || s('notebook_path') || s('path');
  if (READ.has(name) || EDIT.has(name)) return path ? basename(path) : '';
  if (SHELL.has(name)) return s('command').split('\n')[0].slice(0, 80);
  if (SEARCH.has(name)) return s('pattern') || s('query');
  if (name === 'WebFetch') return s('url');
  if (name === 'WebSearch') return s('query');
  if (name === 'Task' || name === 'Agent') return s('description');
  return '';
}

/** A sub-agent's type as Claude Code names it ('general-purpose' when the call names none). */
export const agentName = (input: Record<string, unknown>) =>
  typeof input.subagent_type === 'string' && input.subagent_type.trim() ? input.subagent_type.trim() : 'general-purpose';
/** The transcript row's name for an agent call: its type, or 'Agent' for a general-purpose one (as the CLI prints it). */
export const agentLabel = (name: string) => (name === 'general-purpose' ? 'Agent' : name);

/** A tool call as a present-tense activity, for a sub-agent's live line: 'Reading x.ts', 'Searching for "ring_out"'. */
export function activityOf(name: string, input: Record<string, unknown>): string {
  const s = (k: string) => (typeof input[k] === 'string' ? (input[k] as string) : '');
  const file = basename(s('file_path') || s('notebook_path'));
  const cut = (t: string, n = 48) => {
    const one = t.replace(/\s+/g, ' ').trim();
    return one.length > n ? `${one.slice(0, n - 3)}...` : one;
  };
  if (READ.has(name)) return `Reading ${file}`;
  if (name === 'Write') return `Writing ${file}`;
  if (EDIT.has(name)) return `Editing ${file}`;
  if (name === 'Bash' || name === 'PowerShell') return `Running ${cut(s('command'), 40)}`;
  if (name === 'BashOutput') return 'Checking command output';
  if (name === 'Grep' || name === 'Glob') return `Searching for "${cut(s('pattern'), 36)}"`;
  if (name === 'WebFetch') return `Fetching ${s('url').replace(/^https?:\/\/([^/]+).*$/, '$1')}`;
  if (name === 'WebSearch') return `Searching the web for "${cut(s('query'), 36)}"`;
  if (name === 'Task' || name === 'Agent') return `Running ${agentName(input)} agent`;
  if (name === 'TodoWrite') return 'Updating todos';
  const m = /^mcp__(.+?)__(.+)$/.exec(name);
  return `Using ${m ? m[2] : name}`;
}

/** '1 read · 2 edits · 1 shell command' for a run of tool calls; other tools by name ('1 TodoWrite'). */
export function toolCounts(calls: Call[], nameOf: (n: string) => string = (n) => n): string[] {
  const n = (set: Set<string>) => calls.filter((c) => set.has(c.name)).length;
  const known = new Set([...READ, ...SEARCH, ...SHELL, ...EDIT, ...WEB]);
  const other = new Map<string, number>();
  for (const c of calls) if (!known.has(c.name)) other.set(c.name, (other.get(c.name) ?? 0) + 1);
  return [
    n(READ) && plural(n(READ), 'read'),
    n(SEARCH) && plural(n(SEARCH), 'search', 'searches'),
    n(EDIT) && plural(n(EDIT), 'edit'),
    n(SHELL) && plural(n(SHELL), 'shell command'),
    n(WEB) && plural(n(WEB), 'web lookup'),
    ...[...other].map(([name, c]) => `${c} ${nameOf(name)}`),
  ].filter((x): x is string => !!x);
}

/** "Read 4 files, ran 1 bash command" style label for a run of tool calls. */
export function groupLabel(calls: Call[]): string {
  const n = (set: Set<string>) => calls.filter((c) => set.has(c.name)).length;
  const parts: string[] = [];
  const searches = n(SEARCH), reads = n(READ), shell = n(SHELL), edits = n(EDIT), web = n(WEB);
  if (searches) parts.push(`searched for ${plural(searches, 'pattern')}`);
  if (reads) parts.push(`read ${plural(reads, 'file')}`);
  if (edits) parts.push(`edited ${plural(edits, 'file')}`);
  if (shell) parts.push(`ran ${plural(shell, 'shell command')}`);
  if (web) parts.push(plural(web, 'web lookup'));
  const known = new Set([...READ, ...SEARCH, ...SHELL, ...EDIT, ...WEB]);
  const other = [...new Set(calls.filter((c) => !known.has(c.name)).map((c) => c.name))];
  if (other.length) parts.push(`used ${other.join(', ')}`);
  const text = parts.join(', ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// ---------------------------------------------------------------- CLI-style tool rows

/** One hunk of an edit, as Claude Code's structuredPatch gives it (lines start with ' ', '-' or '+'). */
export type Hunk = { oldStart: number; newStart: number; lines: string[] };

/** What a finished tool call printed, reduced to what the transcript shows under its '⎿'. */
export type ToolResult = {
  /** The summary line: 'Read 142 lines', 'Found 3 files', 'Added 2 lines, removed 1 line'. */
  summary?: string;
  /** Output lines under it (shell output, matches, file names, the start of a new file), capped. */
  body?: string[];
  /** How many body lines there were before the cap. */
  total?: number;
  /** How many body lines show while collapsed (Ctrl O shows them all). */
  show?: number;
  /** Body lines are numbered file lines from this line. */
  start?: number;
  /** The edit's diff. */
  hunks?: Hunk[];
  /** A quiet line, not a failure ('Interrupted · What should Claude do instead?'). */
  dim?: boolean;
  /** Parts of the summary drawn bold, first match of each in order (the CLI's bold counts: 'Read <b>12</b> lines'). */
  bold?: string[];
  /** A new file (Write): the body is its start, drawn highlighted for this path without line numbers, and the summary's count and path are bold. */
  wrote?: { n: number; path: string };
  /** A shell command's file changes (bashEditDiff), drawn under its output. */
  bashDiff?: BashDiff;
};

/** The files a shell command changed, as the CLI prints them under a popped-out Bash row. */
export type BashDiff = {
  files: { path: string; verb: 'Created' | 'Deleted' | 'Updated'; add: number; del: number; hunks: Hunk[] }[];
  /** '… 2 more files changed' / '1 file changed (binary, mode only or too large to show)'. */
  more?: string;
  /** The one dim line shown instead of files (skipped / unavailable / shared with another command). */
  note?: string;
  /** Another command ran in the repository at the same time. */
  shared?: boolean;
  /** A git step in the command can move the working tree: hunks hide behind ctrl+o, with a dim warning. */
  treeMoved?: boolean;
};

/** The dim line under a treeMoved diff (the CLI's wording). */
export const BASH_DIFF_TREE_MOVED = '(a git step in this command can move the working tree, so these may be its changes, not edits)';

const SHARED_NOTE = '(another command ran in this repository at the same time; a change made by either may show under either result)';

/**
 * Any bashEditDiff the result carries, as the CLI renders it (hasBashDiff only decides the pop-out):
 * skipped and unavailable ones print their one dim line.
 */
function bashDiffOf(raw: unknown, cmd: string, cwd?: string, home?: string): BashDiff | undefined {
  const d = (raw as { bashEditDiff?: unknown } | null | undefined)?.bashEditDiff as Record<string, unknown> | null | undefined;
  if (!d || typeof d !== 'object') return undefined;
  if (d.skipped) return { files: [], note: '(file diff skipped for this git command)' };
  type F = { filePath?: string; created?: boolean; deleted?: boolean; hunks?: { oldStart: number; newStart: number; lines: string[] }[] };
  const files = (Array.isArray(d.files) ? d.files : []) as F[];
  const more = typeof d.moreFiles === 'number' ? d.moreFiles : 0;
  const nf = (n: number) => `${n} ${n === 1 ? 'file' : 'files'}`;
  if (d.skipped || ((d.unavailable || d.shared) && files.length === 0)) {
    const note = d.unavailable
      ? more > 0
        ? d.shared
          ? `(file diff unavailable for this command; ${nf(more)} changed in this repository while it ran, by it or by other commands)`
          : `(file diff unavailable for this command; ${nf(more)} changed)`
        : '(file diff unavailable for this command)'
      : SHARED_NOTE;
    return { files: [], note };
  }
  return {
    files: files.map((f) => {
      const lines = (f.hunks ?? []).flatMap((h) => h.lines ?? []);
      return {
        path: displayPath(String(f.filePath ?? ''), cwd, home),
        verb: f.created ? 'Created' : f.deleted ? 'Deleted' : 'Updated',
        add: lines.filter((l) => l.startsWith('+')).length,
        del: lines.filter((l) => l.startsWith('-')).length,
        hunks: capHunks((f.hunks ?? []).map((h) => ({ oldStart: h.oldStart, newStart: h.newStart, lines: h.lines ?? [] }))),
      };
    }),
    treeMoved: TREE_MOVE.test(cmd),
    more: more > 0 ? (files.length > 0 ? `… ${more} more ${more === 1 ? 'file' : 'files'} changed` : `${nf(more)} changed (binary, mode only or too large to show)`) + (d.unavailable ? ' (part of the diff is unavailable)' : '') : undefined,
    shared: !!d.shared,
  };
}

/** The shared-run note under a popped-out Bash row's files. */
export const BASH_DIFF_SHARED = SHARED_NOTE;

const BODY_CAP = 200;
const HUNK_CAP = 400;

/** A path as the CLI prints it: relative to the working folder when inside it. */
export function relPath(p: string, cwd?: string): string {
  if (!cwd) return p;
  const a = p.replace(/\\/g, '/');
  const r = cwd.replace(/\\/g, '/').replace(/\/?$/, '/');
  return a.toLowerCase().startsWith(r.toLowerCase()) ? a.slice(r.length) : p;
}

/**
 * A path as the CLI's file tools print it: relative to the session root when inside it, '~' plus the
 * rest when under home, else as given. The path keeps its own separators (Windows paths stay '\').
 */
export function displayPath(p: string, cwd?: string, home?: string): string {
  if (!p) return p;
  const norm = (x: string) => x.replace(/\\/g, '/').toLowerCase();
  const a = norm(p);
  if (cwd) {
    const r = norm(cwd).replace(/\/?$/, '/');
    if (a.startsWith(r) && a.length > r.length) return p.slice(r.length);
  }
  if (home) {
    const h = norm(home).replace(/\/$/, '');
    if (a.startsWith(h + '/')) return '~' + p.slice(h.length);
  }
  return p;
}

/**
 * A Bash / PowerShell command as the CLI's fullscreen header shows it: a command that is only a
 * '# comment' (Bash) shows the comment; more than 2 lines or 160 characters shows the first 2 lines
 * cut to 160 and '…'. The description is never shown.
 */
export function shellHeader(cmd: string, bash: boolean): string {
  const text = cmd.replace(/\r/g, '');
  const ls = text.split('\n');
  if (bash) {
    const first = ls[0].trim();
    if (first.startsWith('#') && !first.startsWith('#!') && ls.slice(1).every((l) => !l.trim() || l.trim().startsWith('#'))) {
      const c = first.replace(/^#+\s*/, '');
      return c.length > 160 ? `${c.slice(0, 160)}…` : c;
    }
  }
  if (ls.length > 2 || text.length > 160) return `${ls.slice(0, 2).join('\n').slice(0, 160).trim()}…`;
  return text.trim();
}

// ---------------------------------------------------------------- collapsed groups (fullscreen CLI)

/** One git / PR step a shell command made, parsed from the command and its output (the CLI's wording). */
export type GitOp =
  | { kind: 'committed' | 'amended' | 'cherry-picked'; sha: string }
  | { kind: 'push'; branch: string }
  | { kind: 'merged' | 'rebased'; ref: string }
  | { kind: 'pr'; action: PrAction; number: number; mr?: boolean };
export type PrAction = 'created' | 'edited' | 'merged' | 'commented' | 'closed' | 'reopened' | 'ready' | 'draft' | 'auto-merge-enabled' | 'auto-merge-disabled';

/**
 * How a tool call joins a collapsed group ('Read 2 files, ran 3 shell commands'), or none when it
 * draws its own row. Set when the call starts; git, popOut are added when it ends.
 */
export type Fold = {
  kind: 'read' | 'search' | 'list' | 'shell' | 'mcp' | 'absorb' | 'memread' | 'memwrite' | 'scratch';
  /** read / memread: the file (counted once per path). */
  path?: string;
  /** The dim '⎿' line while its group is active: the file, "pattern" or '$ cmd'. */
  hint?: string;
  /** mcp: the server label. */
  server?: string;
  /** shell: git and PR steps it made (then it counts as those, not as a shell command). */
  git?: GitOp[];
  /** shell: its result carried a file diff (bashEditDiff), so it leaves the group as its own row. */
  popOut?: boolean;
  /** absorb: an error draws it as its own row (the Todo / Task tools). */
  popOnError?: boolean;
  /** scratch: lines added / removed, counted from the call's input as the CLI does. */
  add?: number;
  del?: number;
};

const SH_SEARCH = new Set(['find', 'grep', 'rg', 'ag', 'ack', 'locate', 'which', 'whereis']);
const SH_READ = new Set(['cat', 'head', 'tail', 'less', 'more', 'wc', 'stat', 'file', 'strings', 'jq', 'awk', 'cut', 'sort', 'uniq', 'tr']);
const SH_LIST = new Set(['ls', 'tree', 'du']);
const SH_NEUTRAL = new Set(['echo', 'printf', 'true', 'false', ':']);
/** Absorbed into a group without a count (fullscreen). */
const ABSORB = new Set(['TodoWrite', 'TaskCreate', 'TaskGet', 'TaskUpdate', 'TaskList', 'ToolSearch', 'REPL']);

/** A shell command's pipeline / chain segments (quotes respected; '2>&1' is not a split). */
function shellSegments(cmd: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quote = '';
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];
    if (quote) {
      if (ch === quote) quote = '';
      else if (ch === '\\' && quote === '"') cur += cmd[i++] ?? '';
      cur += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
      continue;
    }
    const amp = ch === '&' && cmd[i - 1] !== '>' && cmd[i - 1] !== '<' && cmd[i + 1] !== '>';
    if (ch === '|' || ch === ';' || ch === '\n' || amp) {
      out.push(cur);
      cur = '';
      if ((ch === '|' || ch === '&') && (cmd[i + 1] === '|' || cmd[i + 1] === '&')) i++;
      continue;
    }
    cur += ch;
  }
  out.push(cur);
  return out.filter((s) => s.trim());
}

/** A Bash command the CLI counts as a search, read or list: every segment starts with one of those commands. */
export function shellKind(cmd: string): 'search' | 'read' | 'list' | undefined {
  const body = cmd.replace(/\r/g, '').split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
  let any = false;
  let search = false;
  let read = false;
  let list = false;
  for (const seg of shellSegments(body)) {
    const t = seg.trim();
    const w = t.split(/\s+/)[0];
    if (!w || SH_NEUTRAL.has(w)) continue;
    if (!(SH_SEARCH.has(w) || SH_READ.has(w) || SH_LIST.has(w))) return undefined;
    if (/^cat(?:\s+-\S*)*\s*(?:$|[<>])/.test(t) && cmd.includes('<<')) return undefined;
    any = true;
    if (SH_SEARCH.has(w)) search = true;
    if (SH_READ.has(w)) read = true;
    if (SH_LIST.has(w)) list = true;
  }
  if (!any) return undefined;
  return list ? 'list' : search ? 'search' : read ? 'read' : undefined;
}

/** The active group's '$ cmd' line: non-empty trimmed lines, capped at 300 characters. */
function shellHint(cmd: string): string {
  const t = cmd.replace(/\r/g, '').split('\n').map((l) => l.trim()).filter(Boolean).join('\n');
  return `$ ${t.length > 300 ? `${t.slice(0, 300)}…` : t}`;
}

const isMemoryPath = (p: string) => /\/\.claude\/projects\/[^/]+\/memory\//i.test(p.replace(/\\/g, '/'));
const isScratchPath = (p: string) => /\/claude\/[^/]+\/[^/]+\/scratchpad\//i.test(p.replace(/\\/g, '/'));

/** Whether (and how) a tool call collapses into a group, as the fullscreen CLI decides it. */
export function foldOf(name: string, input: Record<string, unknown>, cwd?: string, home?: string): Fold | undefined {
  const s = (k: string) => (typeof input[k] === 'string' ? (input[k] as string) : '');
  if (ABSORB.has(name)) return { kind: 'absorb', popOnError: name !== 'ToolSearch' && name !== 'REPL' };
  const file = s('file_path') || s('notebook_path');
  if (EDIT.has(name)) {
    if (file && isMemoryPath(file)) return { kind: 'memwrite' };
    if (file && isScratchPath(file)) return { kind: 'scratch', hint: displayPath(file, cwd, home), ...scratchCounts(name, input) };
    return undefined;
  }
  if (READ.has(name)) {
    if (file && isMemoryPath(file)) return { kind: 'memread', path: file };
    return { kind: 'read', path: file || undefined, hint: file ? displayPath(file, cwd, home) : undefined };
  }
  if (name === 'Grep' || name === 'Glob') return { kind: 'search', hint: s('pattern') ? `"${s('pattern')}"` : undefined };
  if (name === 'LS') return { kind: 'list', hint: s('path') ? displayPath(s('path'), cwd, home) : undefined };
  if (name === 'Bash' || name === 'PowerShell') {
    const cmd = s('command');
    return { kind: (name === 'Bash' && shellKind(cmd)) || 'shell', hint: cmd ? shellHint(cmd) : undefined };
  }
  const m = /^mcp__(.+?)__(.+)$/.exec(name);
  if (m && name !== SHOW_CODE_TOOL && name !== DRAFT_TOOL && name !== DEV_SERVER_TOOL && name !== ASK_SESSION_TOOL && name !== SESSIONS_TOOL && !PROJECT_TOOLS.includes(name)) return { kind: 'mcp', server: mcpServerLabel(m[1]) };
  return undefined;
}

/** The CLI's line count of a string: newlines + 1. */
const lineCount = (t: unknown) => (typeof t === 'string' ? t.split('\n').length : 0);

/** A scratchpad edit's +added -removed, from its input: new / old strings (summed over MultiEdit), or Write's content. */
function scratchCounts(name: string, input: Record<string, unknown>): { add: number; del: number } {
  if (name === 'Write') return { add: lineCount(input.content), del: 0 };
  if (name === 'MultiEdit' && Array.isArray(input.edits)) {
    const edits = input.edits as { old_string?: unknown; new_string?: unknown }[];
    return { add: edits.reduce((a, e) => a + lineCount(e?.new_string), 0), del: edits.reduce((a, e) => a + lineCount(e?.old_string), 0) };
  }
  return { add: lineCount(input.new_string), del: lineCount(input.old_string) };
}

/**
 * A group's label for an MCP server, from the tool-name prefix ('claude_ai_Claude_Docs'): the server's own
 * name from the SDK's init list when known, else underscores read as spaces; 'claude.ai ' dropped either way.
 */
export function mcpServerLabel(prefix: string, servers?: readonly string[]): string {
  const known = servers?.find((n) => n.replace(/[^a-zA-Z0-9_-]/g, '_') === prefix);
  const name = known ?? prefix.replace(/^claude_ai_/i, 'claude.ai ').replace(/_/g, ' ');
  return name.replace(/^claude\.ai /i, '');
}

const gitRe = (sub: string, tail = '') => new RegExp(`\\bgit(?:\\s+-[cC]\\s+\\S+|\\s+--[^\\s=]+=\\S+)*\\s+${sub}\\b${tail}`);
const G_COMMIT = gitRe('commit');
const G_PUSH = gitRe('push');
const G_CHERRY = gitRe('cherry-pick');
const G_MERGE = gitRe('merge', '(?!-)');
const G_REBASE = gitRe('rebase');
/** Git steps that can move the working tree (a shell diff then may not be edits). */
const TREE_MOVE = gitRe('(?:checkout|switch|stash|pull|merge|rebase|reset|restore|clean|cherry-pick|revert)', '(?!-)');
const DRY_RUN = /(?:^|\s)(?:-n|--dry-run)(?=\s|$)/;
const COMMIT_LINE = /^\[(?:([\w./-]+)|detached HEAD)(?: \(root-commit\))? ([0-9a-f]{4,})\]/m;
const PUSH_LINE = /^\s*[+\-*!= ]?\s*(?:\[new branch\]|[0-9a-f]+\.\.+[0-9a-f]+)\s+\S+\s*->\s*(\S+)/m;
const PR_URL = /https?:\/\/[^/\s"]+\/([^\s"]+?)\/(?:pull|pull-requests|-\/merge_requests)\/(\d+)/g;
const QUOTED = /"(?:[^"\\]|\\.)*"|'[^']*'/g;
const ghPr = (sub: string) => new RegExp(`\\bgh\\s+pr\\s+${sub}\\b`);
const PR_CMDS: [RegExp, PrAction][] = [
  [ghPr('create'), 'created'],
  [ghPr('edit'), 'edited'],
  [ghPr('merge'), 'merged'],
  [ghPr('comment'), 'commented'],
  [ghPr('close'), 'closed'],
  [ghPr('reopen'), 'reopened'],
  [ghPr('ready'), 'ready'],
];
const MR_CMDS: [RegExp, PrAction][] = [
  [/\bglab\s+mr\s+create\b/, 'created'],
  [/\bglab\s+mr\s+update\b/, 'edited'],
  [/\bglab\s+mr\s+merge\b/, 'merged'],
  [/\bglab\s+mr\s+note\b/, 'commented'],
  [/\bglab\s+mr\s+close\b/, 'closed'],
  [/\bglab\s+mr\s+reopen\b/, 'reopened'],
];

function prAction(cmd: string): PrAction | undefined {
  const bare = cmd.replace(QUOTED, ' ');
  const gh = PR_CMDS.find(([re]) => re.test(cmd))?.[1];
  if (gh === 'merged') {
    if (/--disable-auto\b/.test(bare)) return 'auto-merge-disabled';
    if (/--auto\b/.test(bare)) return 'auto-merge-enabled';
  } else if (gh === 'ready' && /--undo\b/.test(bare)) return 'draft';
  if (gh) return gh;
  const gl = MR_CMDS.find(([re]) => re.test(cmd))?.[1];
  if (gl === 'edited') {
    if (/--ready\b/.test(bare)) return 'ready';
    if (/--draft\b/.test(bare)) return 'draft';
  }
  return gl;
}

/** The first plain argument after 'git <sub>' (the branch a merge / rebase named). */
function gitArg(cmd: string, sub: string): string | undefined {
  const rest = cmd.split(gitRe(sub))[1];
  if (!rest) return undefined;
  for (const t of rest.trim().split(/\s+/)) {
    if (/^(?:[\d*]*[<>]|[&|;])/.test(t)) break;
    if (t.startsWith('-')) continue;
    return t;
  }
  return undefined;
}

/** What git / gh steps a shell command made, from the command and what it printed (the CLI's parser). */
export function gitOps(cmd: string, output: string): GitOp[] {
  const out = output.replace(/\x1b\[[0-9;]*K/g, '').replace(/\x1b\[[0-9]*G/g, '\n').replace(/\r/g, '\n');
  const ops: GitOp[] = [];
  const cherry = G_CHERRY.test(cmd);
  if (G_COMMIT.test(cmd) || cherry) {
    const m = COMMIT_LINE.exec(out);
    if (m?.[2]) ops.push({ kind: cherry ? 'cherry-picked' : /--amend\b/.test(cmd) ? 'amended' : 'committed', sha: m[2] });
  }
  if (G_PUSH.test(cmd)) {
    const args = (cmd.split(G_PUSH)[1] ?? '').split(/[&|;\n]/)[0] ?? '';
    const m = PUSH_LINE.exec(out);
    if (!DRY_RUN.test(args) && m?.[1]) ops.push({ kind: 'push', branch: m[1] });
  }
  if (G_MERGE.test(cmd) && /(Fast-forward|Merge made by)/.test(out)) {
    const ref = gitArg(cmd, 'merge');
    if (ref) ops.push({ kind: 'merged', ref });
  }
  if (G_REBASE.test(cmd) && /Successfully rebased/.test(out)) {
    const ref = gitArg(cmd, 'rebase');
    if (ref) ops.push({ kind: 'rebased', ref });
  }
  const action = prAction(cmd);
  if (action) {
    const urls = [...out.matchAll(PR_URL)];
    const last = urls[urls.length - 1];
    if (last) ops.push({ kind: 'pr', action, number: parseInt(last[2], 10), mr: last[0].includes('/-/merge_requests/') });
    else if (PR_CMDS.some(([re]) => re.test(cmd))) {
      const m = /[Pp]ull request (?:(\S+)#)?#?(\d{1,9})\b/.exec(out);
      if (m?.[2]) ops.push({ kind: 'pr', action, number: parseInt(m[2], 10) });
    }
  }
  return ops;
}

/** A tool result's bashEditDiff counts as a pop-out unless it was skipped or empty-and-unavailable (the CLI's test). */
export function hasBashDiff(out: unknown): boolean {
  const d = (out as { bashEditDiff?: unknown } | null | undefined)?.bashEditDiff as Record<string, unknown> | null | undefined;
  if (!d || typeof d !== 'object') return false;
  if (d.skipped) return false;
  return !(d.unavailable && Array.isArray(d.files) && d.files.length === 0 && d.moreFiles === 0);
}

/** Text of a tool_result's content (a string or text blocks). */
export function contentText(content: unknown): string {
  const text =
    typeof content === 'string'
      ? content
      : Array.isArray(content)
        ? content.map((b: { text?: unknown }) => (b && typeof b.text === 'string' ? b.text : '')).join('\n')
        : '';
  return text.replace(/<\/?tool_use_error>/g, '');
}

const lines = (t: string) => t.replace(/\r/g, '').replace(/\n+$/, '').split('\n');
const q = (v: string) => `"${v}"`;
const n1 = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
/** A summary with its count bold: 'Read <b>12</b> lines', 'Found <b>3</b> files'. */
const counted = (pre: string, n: number, post: string): ToolResult => ({ summary: `${pre}${n}${post}`, bold: [String(n)] });
const countedLines = (pre: string, n: number): ToolResult => counted(pre, n, n === 1 ? ' line' : ' lines');
const found = (n: number, one: string): ToolResult => counted('Found ', n, ` ${n === 1 ? one : one + 's'}`);

/** 'Read' / 'Update' / 'Search' and the main argument, as Claude Code's transcript names a tool call. */
export function cliTool(name: string, input: Record<string, unknown>, cwd?: string, home?: string): { label: string; arg: string } {
  const s = (k: string) => (typeof input[k] === 'string' ? (input[k] as string) : '');
  const raw = s('file_path') || s('notebook_path');
  // Plan files draw with no argument (the plan shows in its own box).
  const path = /[\\/]\.claude[\\/]plans[\\/]/i.test(raw) ? '' : displayPath(raw, cwd, home);
  switch (name) {
    case 'Read':
    case 'NotebookRead': {
      const pages = s('pages') || (typeof input.pages === 'number' ? String(input.pages) : '');
      return { label: 'Read', arg: pages ? `${path} · pages ${pages}` : path };
    }
    case 'Edit':
    case 'MultiEdit':
      return { label: 'Update', arg: path };
    case 'Write':
      return { label: 'Write', arg: path };
    case 'NotebookEdit':
      return { label: 'Edit Notebook', arg: path };
    case 'Bash':
    case 'PowerShell':
      return { label: name, arg: shellHeader(s('command'), name === 'Bash') };
    case 'BashOutput':
      return { label: 'BashOutput', arg: s('bash_id') };
    case 'Grep':
    case 'Glob': {
      const bits = [`pattern: ${q(s('pattern'))}`];
      if (s('path')) bits.push(`path: ${q(displayPath(s('path'), cwd, home))}`);
      if (s('glob')) bits.push(`glob: ${q(s('glob'))}`);
      return { label: 'Search', arg: bits.join(', ') };
    }
    case 'WebFetch':
      return { label: 'Fetch', arg: s('url') };
    case 'WebSearch':
      return { label: 'Web Search', arg: q(s('query')) };
    case 'Task':
    case 'Agent':
      return { label: agentLabel(agentName(input)), arg: s('description').replace(/\s+/g, ' ').trim() };
    case 'TodoWrite':
      // Claude Code draws no row for it (userFacingName ''); the name shows only if its call fails.
      return { label: 'TodoWrite', arg: '' };
    case 'ExitPlanMode':
      return { label: "User approved Claude's plan:", arg: '' };
    case 'AskUserQuestion':
      return { label: "User answered Claude's questions:", arg: '' };
    case SHOW_CODE_TOOL: {
      const n = (k: string) => (typeof input[k] === 'number' ? (input[k] as number) : undefined);
      const a = n('start_line');
      const b = n('end_line');
      const range = a === undefined ? '' : b !== undefined && b !== a ? `:${a}-${b}` : `:${a}`;
      return { label: 'Walkthrough', arg: `${relPath(s('file'), cwd)}${range}` };
    }
    case DRAFT_TOOL:
      return { label: 'Draft', arg: draftTitle(draftOf(input)) };
    case ASK_SESSION_TOOL:
      return { label: 'Ask', arg: `@${s('session')}` };
    case SESSIONS_TOOL:
      return { label: 'Sessions', arg: 'who is working here' };
    case CONSULT_AGENT_TOOL:
      return { label: 'Consult', arg: `${engineLabel(s('agent'))}: ${s('question').replace(/\s+/g, ' ')}`.slice(0, 90) };
    case WORK_WITH_TOOL:
      return { label: 'Work with', arg: `@${s('session')} · ${s('action') || 'inspect'}${s('message') ? `: ${s('message').replace(/\s+/g, ' ')}` : ''}`.slice(0, 90) };
    case SPAWN_AGENT_TOOL:
      return { label: 'Spawn', arg: `${engineLabel(s('engine'))}${input.worktree === false ? '' : ' · worktree'} · ${s('name') || s('task').split('\n')[0]}`.slice(0, 90) };
    case WAIT_SESSIONS_TOOL: {
      const list = Array.isArray(input.sessions) ? (input.sessions as unknown[]).map(String) : [];
      return { label: 'Wait', arg: `${plural(list.length, 'session')}${s('mode') === 'any' ? ' (any)' : ''}` };
    }
    case WATCH_SESSION_TOOL:
      return { label: 'Watch', arg: `@${s('session')} \u00b7 ${input.active === false ? 'off' : 'on'}`.slice(0, 90) };
    case LINK_SESSIONS_TOOL: {
      const list = Array.isArray(input.sessions) ? (input.sessions as unknown[]).map(String) : [];
      return { label: s('mode') === 'unlink' ? 'Unlink' : 'Link', arg: `${list.join(' <-> ')}${s('mode') === 'worker' ? ' \u00b7 worker' : ''}`.slice(0, 90) };
    }
    case TEAM_NOTE_TOOL:
      return { label: 'Team note', arg: s('action') || 'read' };
    case UPDATE_GOAL_TOOL: {
      const r = (input.review ?? undefined) as { worker?: string; verdict?: string } | undefined;
      const n = Array.isArray(input.criteria) ? input.criteria.length : 0;
      return { label: 'Goal', arg: [n ? plural(n, 'criterion', 'criteria') : '', r ? `${r.verdict === 'ok' ? 'review passed' : 'sent back'}${r.worker ? ` @${r.worker}` : ''}` : ''].filter(Boolean).join(' \u00b7 ').slice(0, 90) };
    }
    case PROPOSE_GOAL_PLAN_TOOL:
      return { label: 'Goal', arg: 'propose the plan' };
    case COMPLETE_GOAL_TOOL:
      return { label: 'Goal', arg: 'sign off' };
    case ESCALATE_GOAL_TOOL:
      return { label: 'Goal', arg: `ask you: ${s('question').replace(/\s+/g, ' ')}`.slice(0, 90) };
    case REQUEST_ENV_TOOL:
      return { label: 'Secrets', arg: (Array.isArray(input.names) ? (input.names as unknown[]).map(String) : []).join(', ').slice(0, 80) };
    case RECALL_TOOL:
      return { label: 'Recall', arg: s('query').slice(0, 70) };
    case CODE_MAP_TOOL:
      return { label: 'Map', arg: s('path') || 'the project' };
    case CLAIM_FILES_TOOL: {
      const paths = Array.isArray(input.paths) ? (input.paths as unknown[]).map(String) : [];
      return { label: input.release ? 'Release' : 'Claim', arg: paths.join(', ').slice(0, 80) || 'all' };
    }
    case RUN_CHECK_TOOL:
      return { label: 'Check', arg: 'the project check' };
    case COUNCIL_TOOL:
      return { label: 'Council', arg: s('question').replace(/\s+/g, ' ').slice(0, 80) };
    case DEV_SERVER_TOOL: {
      const act = s('action') || 'start';
      return { label: 'Server', arg: act === 'start' ? `${s('name') || 'dev'}: ${s('command')}`.slice(0, 80) : `${act}${s('name') ? ` ${s('name')}` : ''}` };
    }
  }
  // MCP and anything else: the name, then its string / number arguments as key: "value".
  const m = /^mcp__(.+?)__(.+)$/.exec(name);
  const label = m ? `${m[1].replace(/^claude_ai_/i, '')} - ${m[2]} (MCP)` : name;
  const arg = Object.entries(input)
    .filter(([, v]) => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')
    .slice(0, 3)
    .map(([key, v]) => {
      const one = typeof v === 'string' ? v.replace(/\s*\n\s*/g, ' ') : v;
      return `${key}: ${typeof one === 'string' ? q(one.length > 60 ? one.slice(0, 57) + '...' : one) : one}`;
    })
    .join(', ');
  return { label, arg };
}

const capBody = (body: string[], show: number, extra: Partial<ToolResult> = {}): ToolResult => ({
  body: body.slice(0, BODY_CAP),
  total: body.length,
  show,
  ...extra,
});

function capHunks(hunks: Hunk[]): Hunk[] {
  let left = HUNK_CAP;
  const out: Hunk[] = [];
  for (const h of hunks) {
    if (left <= 0) break;
    out.push({ oldStart: h.oldStart, newStart: h.newStart, lines: h.lines.slice(0, left) });
    left -= h.lines.length;
  }
  return out;
}

/**
 * The hunks an edit not made yet would produce, against the file as it is now: the changed lines with
 * up to 3 file lines of context each side, numbered like Claude Code's structuredPatch. Undefined when
 * a replaced text isn't in the file (the box then shows the edit without file context).
 */
export function pendingEditHunks(file: string, edits: { old: string; new: string; all?: boolean }[]): Hunk[] | undefined {
  const nl = (t: string) => t.replace(/\r\n/g, '\n');
  let text = nl(file);
  const hunks: Hunk[] = [];
  let delta = 0; // lines added minus removed by earlier edits (new numbering vs old)
  for (const ed of edits) {
    const old = nl(ed.old);
    const nw = nl(ed.new);
    if (!old) return undefined;
    // Where it matches (every match for replace_all), widened to whole lines; matches sharing a line join.
    const blocks: { from: number; to: number; at: number[] }[] = [];
    for (let pos = 0; ; ) {
      const at = text.indexOf(old, pos);
      if (at < 0) break;
      const from = text.lastIndexOf('\n', at - 1) + 1;
      const endNl = text.indexOf('\n', at + old.length);
      const to = endNl < 0 ? text.length : endNl;
      const last = blocks[blocks.length - 1];
      if (last && from <= last.to) {
        last.to = Math.max(last.to, to);
        last.at.push(at);
      } else blocks.push({ from, to, at: [at] });
      pos = at + old.length;
      if (!ed.all) break;
    }
    if (!blocks.length) return undefined;
    const all = text.split('\n');
    // Each block as a line change: which old lines go, which new lines come.
    const changes = blocks.map((bk) => {
      let after = '';
      let cur = bk.from;
      for (const at of bk.at) {
        after += text.slice(cur, at) + nw;
        cur = at + old.length;
      }
      after += text.slice(cur, bk.to);
      const first = text.slice(0, bk.from).split('\n').length - 1;
      const a = text.slice(bk.from, bk.to).split('\n');
      const b = after.split('\n');
      let pre = 0;
      while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
      let suf = 0;
      while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
      return { from: first + pre, to: first + a.length - suf, add: b.slice(pre, b.length - suf) };
    });
    // Changes whose 3-line contexts touch share one hunk, as a unified diff does.
    let shift = 0; // line delta of this edit's earlier changes
    for (let i = 0; i < changes.length; ) {
      let j = i;
      while (j + 1 < changes.length && changes[j + 1].from - changes[j].to <= 6) j++;
      const ctxFrom = Math.max(0, changes[i].from - 3);
      const lines: string[] = all.slice(ctxFrom, changes[i].from).map((l) => ' ' + l);
      let groupShift = 0;
      for (let k = i; k <= j; k++) {
        const c = changes[k];
        lines.push(...all.slice(c.from, c.to).map((l) => '-' + l), ...c.add.map((l) => '+' + l));
        groupShift += c.add.length - (c.to - c.from);
        const next = k < j ? changes[k + 1].from : Math.min(all.length, c.to + 3);
        lines.push(...all.slice(c.to, next).map((l) => ' ' + l));
      }
      hunks.push({ oldStart: ctxFrom + 1 - delta, newStart: ctxFrom + 1 + shift, lines });
      shift += groupShift;
      i = j + 1;
    }
    text = ed.all ? text.split(old).join(nw) : text.replace(old, () => nw);
    // Later edits are found in this text: their old numbers step back by what this one added.
    delta += shift;
  }
  return capHunks(hunks);
}

/** Claude Code's Edit summary (eRn in 2.1.x): 'Added 2 lines, removed 1 line', 'Removed 3 lines'. path is unused (kept for callers). */
export function editSummary(hunks: Hunk[], _path?: string): string {
  const add = hunks.reduce((a, h) => a + h.lines.filter((l) => l.startsWith('+')).length, 0);
  const del = hunks.reduce((a, h) => a + h.lines.filter((l) => l.startsWith('-')).length, 0);
  const parts: string[] = [];
  if (add > 0) parts.push(`Added ${add} ${add > 1 ? 'lines' : 'line'}`);
  if (del > 0) parts.push(`${add > 0 ? 'r' : 'R'}emoved ${del} ${del > 1 ? 'lines' : 'line'}`);
  return parts.join(', ');
}

type Out = {
  type?: string;
  file?: { numLines?: number; originalSize?: number; cells?: unknown[]; count?: number };
  filePath?: string;
  content?: string;
  structuredPatch?: Hunk[];
  stdout?: string;
  stderr?: string;
  interrupted?: boolean;
  returnCodeInterpretation?: string;
  backgroundTaskId?: string;
  mode?: string;
  numLines?: number;
  numFiles?: number;
  numMatches?: number;
  filenames?: string[];
  bytes?: number;
  code?: number;
  codeText?: string;
  durationSeconds?: number;
  searchCount?: number;
  results?: unknown[];
  allowedTools?: unknown[];
  model?: string;
  status?: string;
  background?: boolean;
  totalToolUseCount?: number;
  totalTokens?: number;
  totalDurationMs?: number;
  newTodos?: { content: string; status: string }[];
  plan?: string;
  answers?: Record<string, string>;
};

/** Shell output for the preview: no blank lines at either end, and runs of blank lines collapsed to one. */
function tidyOutput(l: string[]): string[] {
  let a = 0;
  let b = l.length;
  while (a < b && !l[a].trim()) a++;
  while (b > a && !l[b - 1].trim()) b--;
  return l.slice(a, b).filter((x, i, all) => x.trim() || (i > 0 && all[i - 1].trim()));
}

/**
 * The '⎿' lines for a finished call, from Claude Code's structured result when the live stream has it
 * (tool_use_result), else from the text the model got (a resumed transcript only has that).
 */
export function toolResult(name: string, input: Record<string, unknown>, out: unknown, content: unknown, isError: boolean, cwd?: string, home?: string): ToolResult {
  const text = contentText(content);
  if (isError) {
    const l = lines(text.trim() || 'Error');
    return capBody(l.slice(1), 3, { summary: /^error/i.test(l[0]) ? l[0] : `Error: ${l[0]}` });
  }
  const o = (out && typeof out === 'object' ? out : {}) as Out;
  const path = relPath(String(o.filePath ?? input.file_path ?? input.notebook_path ?? ''), cwd);
  const first = () => text.split('\n')[0]?.trim() || '(No content)';
  switch (name) {
    case 'Read':
    case 'NotebookRead':
      // The CLI's Read result lines (bold counts; sizes in its own units).
      if (o.type === 'image') return { summary: typeof o.file?.originalSize === 'number' ? `Read image (${fmtBytes(o.file.originalSize)})` : 'Read image' };
      if (o.type === 'pdf') return { summary: typeof o.file?.originalSize === 'number' ? `Read PDF (${fmtBytes(o.file.originalSize)})` : 'Read PDF' };
      if (o.type === 'notebook' && Array.isArray(o.file?.cells)) return o.file.cells.length ? counted('Read ', o.file.cells.length, ' cells') : { summary: 'No cells found in notebook' };
      if (o.type === 'parts' && typeof o.file?.count === 'number') {
        const c = o.file.count;
        return { summary: `Read ${c} ${c === 1 ? 'page' : 'pages'} (${fmtBytes(o.file.originalSize ?? 0)})`, bold: [String(c)] };
      }
      if (o.file?.numLines !== undefined) return countedLines('Read ', o.file.numLines);
      return countedLines('Read ', text.trim() ? lines(text).length : 0);
    case 'Edit':
    case 'MultiEdit':
    case 'Write': {
      if (name === 'Write' && (o.type === 'create' || (!o.type && !o.structuredPatch))) {
        const body = lines(String(o.content ?? input.content ?? ''));
        return { ...capBody(body, 10, { summary: `Wrote ${n1(body.length, 'line')} to ${path}` }), wrote: { n: body.length, path } };
      }
      const hunks = Array.isArray(o.structuredPatch) ? o.structuredPatch : [];
      if (hunks.length) return { summary: editSummary(hunks, path), hunks: capHunks(hunks) };
      return { summary: first() };
    }
    case 'Bash':
    case 'PowerShell':
    case 'BashOutput': {
      const structured = o.stdout !== undefined || o.stderr !== undefined;
      const src = structured ? [o.stdout ?? '', o.stderr ?? ''].filter((x) => x.trim()).join('\n') : text;
      const bashDiff = bashDiffOf(out, typeof input.command === 'string' ? input.command : '', cwd, home);
      const extra = bashDiff ? { bashDiff } : {};
      // The CLI's empty-output line: backgrounded, interrupted, the return-code text, else (No output).
      if (!src.trim()) return bashDiff ? extra : { summary: o.backgroundTaskId ? 'Running in the background (↓ to manage)' : o.interrupted ? 'Interrupted' : o.returnCodeInterpretation || '(No output)', dim: true };
      return capBody(tidyOutput(lines(src)), 3, extra);
    }
    case 'Grep':
      if (o.mode === 'content' && typeof o.content === 'string') {
        const body = o.content ? lines(o.content) : [];
        return capBody(body, 0, found(o.numLines ?? body.length, 'line'));
      }
      if (o.mode === 'count') {
        const m = o.numMatches ?? 0;
        const f = o.numFiles ?? 0;
        return { summary: `Found ${n1(m, 'match', 'matches')} across ${n1(f, 'file')}`, bold: [String(m), String(f)] };
      }
      if (Array.isArray(o.filenames)) return capBody(o.filenames.map((f) => relPath(f, cwd)), 0, found(o.numFiles ?? o.filenames.length, 'file'));
      return { summary: first() };
    case 'Glob':
      if (Array.isArray(o.filenames)) return capBody(o.filenames.map((f) => relPath(f, cwd)), 0, found(o.numFiles ?? o.filenames.length, 'file'));
      return { summary: first() };
    case 'WebFetch':
      // 'Received <b>12.3KB</b> (200 OK)'.
      if (typeof o.bytes === 'number') {
        const size = fmtBytes(o.bytes);
        return { summary: `Received ${size} (${o.code ?? ''} ${o.codeText ?? ''})`, bold: [size] };
      }
      break;
    case 'WebSearch':
      // 'Did 2 searches in 850ms' / 'in 12s' (the count from searchCount, else the non-text results).
      if (typeof o.durationSeconds === 'number') {
        const n = o.searchCount ?? (Array.isArray(o.results) ? o.results.filter((r) => r != null && typeof r !== 'string').length : 1);
        const took = o.durationSeconds >= 1 ? `${Math.round(o.durationSeconds)}s` : `${Math.round(o.durationSeconds * 1000)}ms`;
        return { summary: `Did ${n} ${n === 1 ? 'search' : 'searches'} in ${took}` };
      }
      break;
    case 'Skill': {
      // 'Successfully loaded skill · 3 tools allowed · <model>'; a forked skill reads 'Done' / 'Running in the background'.
      if (o.status === 'forked') return { summary: o.background ? 'Running in the background' : 'Done' };
      const parts = ['Successfully loaded skill'];
      const n = Array.isArray(o.allowedTools) ? o.allowedTools.length : 0;
      if (n > 0) parts.push(n1(n, 'tool') + ' allowed');
      if (typeof o.model === 'string' && o.model) parts.push(o.model);
      return { summary: parts.join(' · ') };
    }
    case 'Task':
    case 'Agent': {
      if (typeof o.totalToolUseCount !== 'number') return { summary: 'Done' };
      const t = o.totalTokens ?? 0;
      return { summary: `Done (${n1(o.totalToolUseCount, 'tool use')} · ${t >= 1000 ? `${(t / 1000).toFixed(1)}k` : t} tokens · ${fmtDuration(o.totalDurationMs ?? 0)})` };
    }
    case 'ExitPlanMode': {
      const plan = String(o.plan ?? input.plan ?? '').trim();
      if (!plan) return {};
      const body = lines(plan);
      return capBody(body, body.length);
    }
    case 'AskUserQuestion': {
      // The structured result has the answers; a resumed transcript only has the model's text.
      let pairs: [string, string][] = o.answers && typeof o.answers === 'object' ? Object.entries(o.answers).map(([k, v]) => [k, String(v)]) : [];
      if (!pairs.length && input.answers && typeof input.answers === 'object') pairs = Object.entries(input.answers as Record<string, unknown>).map(([k, v]) => [k, String(v)]);
      if (!pairs.length) pairs = [...text.matchAll(/"([^"]*)"="([^"]*)"/g)].map((m) => [m[1], m[2]]);
      if (!pairs.length) return {};
      const body = pairs.map(([k, v]) => `· ${k} → ${v}`);
      return capBody(body, body.length);
    }
    case DRAFT_TOOL:
      // The draft card is the output (Draft.tsx); its result line ('Draft shown...') is for Claude only.
      return {};
    case SHOW_CODE_TOOL: {
      // The note Claude attached, under the elbow (as the code panel shows it).
      const note = typeof input.note === 'string' ? input.note.trim() : '';
      if (!note) return {};
      const body = lines(note);
      return capBody(body, body.length);
    }
    case 'TodoWrite':
      if (Array.isArray(o.newTodos)) {
        const body = o.newTodos.map((t) => `${t.status === 'completed' ? '☒' : '☐'} ${t.content}`);
        return capBody(body, body.length);
      }
      break;
  }
  if (!text.trim()) return { summary: '(No content)' };
  return capBody(lines(text.trim()), 3);
}

/** Claude Code's own duration format (Sn in 2.1.x): '42s', '2m 14s', '1h 3m 6s', '2d 4h 10m'. */
export function cliDuration(ms: number): string {
  if (ms < 60_000) return ms <= 0 ? '0s' : `${Math.floor(ms / 1000)}s`;
  let d = Math.floor(ms / 86_400_000);
  let h = Math.floor((ms % 86_400_000) / 3_600_000);
  let m = Math.floor((ms % 3_600_000) / 60_000);
  let s = Math.round((ms % 60_000) / 1000);
  if (s === 60) (s = 0), m++;
  if (m === 60) (m = 0), h++;
  if (h === 24) (h = 0), d++;
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  return `${m}m ${s}s`;
}

/** The turn line's verb, picked the way Claude Code picks it: a string hash of the line's uuid over eight verbs. */
export const TURN_VERBS = ['Baked', 'Brewed', 'Churned', 'Cogitated', 'Cooked', 'Crunched', 'Sautéed', 'Worked'];
/** The CLI's string hash of a line's uuid (no uuid hashes '' to 0). */
export function seedHash(seed = ''): number {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = ((h << 5) - h + seed.charCodeAt(i)) | 0;
  return h >>> 0;
}
export function turnVerb(seed = ''): string {
  // No uuid hashes '' to 0: 'Baked', as the CLI's AT('').
  return TURN_VERBS[seedHash(seed) % TURN_VERBS.length] ?? 'Worked';
}

/** '5:56 PM' today, 'Thursday 5:56 PM' this week, 'Thursday, Nov 3, 5:56 PM' before that (the CLI's wXe). */
export function doneAt(ms: number, now = Date.now()): string {
  const t = new Date(ms);
  if (Number.isNaN(t.getTime())) return '';
  const time = t.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((day(new Date(now)) - day(t)) / 86_400_000);
  if (days === 0) return time;
  if (days > 0 && days < 7) return `${t.toLocaleDateString(undefined, { weekday: 'long' })} ${time}`;
  return `${t.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}, ${time}`;
}

/**
 * A thinking block Claude Code draws as narration ('● <text> · summary'): its signature is protobuf whose
 * field 2 > field 1 > field 8 reads "narration" (cWn / n8 in 2.1.x). Narration needs thinking text (E_t).
 */
export function isNarration(b: { type?: string; thinking?: unknown; signature?: unknown }): boolean {
  if (b.type !== 'thinking' || typeof b.thinking !== 'string' || !b.thinking.trim() || typeof b.signature !== 'string' || !b.signature) return false;
  try {
    const raw = atob(b.signature);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    const outer = pbField(bytes, 2);
    const mid = outer && pbField(outer, 1);
    const kind = mid && pbField(mid, 8);
    return !!kind && new TextDecoder().decode(kind) === 'narration';
  } catch {
    return false;
  }
}

function pbVarint(b: Uint8Array, at: number): { value: number; next: number } | undefined {
  let value = 0;
  let mul = 1;
  for (let i = at; i < b.length && i < at + 10; i++) {
    value += (b[i] & 0x7f) * mul;
    if (!(b[i] & 0x80)) return { value, next: i + 1 };
    mul *= 128;
  }
  return undefined;
}

/** The bytes of the last length-delimited field `want` in a protobuf message (undefined when malformed). */
function pbField(b: Uint8Array, want: number): Uint8Array | undefined {
  let at = 0;
  let found: Uint8Array | undefined;
  while (at < b.length) {
    const key = pbVarint(b, at);
    if (!key) return undefined;
    at = key.next;
    const wire = key.value & 7;
    const field = Math.floor(key.value / 8);
    if (wire === 0) {
      const v = pbVarint(b, at);
      if (!v) return undefined;
      at = v.next;
    } else if (wire === 1) at += 8;
    else if (wire === 5) at += 4;
    else if (wire === 2) {
      const len = pbVarint(b, at);
      if (!len || len.value > b.length - len.next) return undefined;
      at = len.next + len.value;
      if (field === want) found = b.subarray(len.next, at);
    } else return undefined;
    if (at > b.length) return undefined;
  }
  return found;
}
