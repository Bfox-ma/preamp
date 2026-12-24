/** IPC: slash commands Preamp runs itself, part 1: notes, folders, settings editing, /permissions rules, /memory files, /status, /config. */
import type { EngineKind } from '../core/engine';
import { type MemoryFile, memoryFilesFor } from '../core/memoryfiles';
import { byId, claudeHome, DEMO, isDir, type Lane, lanes, SNAPSHOT } from './index';
import { app, shell } from 'electron';
import { dirname, join, resolve } from 'node:path';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { globalConfigFile } from './ipc-plans';
import { handle, on } from './ipc';
import { readFile, stat } from 'node:fs/promises';

// ---------------------------------------------------------------- slash commands Preamp runs itself

/** The '/' menu wants Claude Code's list for this session (starts its process when none runs). */
on('loadCommands', (laneId: string) => void byId(laneId)?.session.loadCommands());
/** A command Preamp ran (and what it printed), or a note about one, in the transcript. */
on('note', (laneId: string, text: string, cmd?: string) => {
  if (typeof text === 'string') byId(laneId)?.session.note(text.slice(0, 50_000), typeof cmd === 'string' ? cmd.slice(0, 2000) : undefined);
});
/**
 * /add-dir <path>: relative to the session folder; must be a folder. check only resolves and validates it
 * (the dialog asks first); remember also saves it in .claude/settings.local.json (permissions.additionalDirectories).
 */
handle('addDir', (laneId: string, dir: string, how?: 'check' | 'remember'): { ok: boolean; dir?: string; error?: string } => {
  const l = byId(laneId);
  if (!l || typeof dir !== 'string' || !dir.trim()) return { ok: false, error: 'Usage: /add-dir <path>' };
  const raw = dir.trim().replace(/^["']|["']$/g, '').replace(/^~(?=[\\/]|$)/, app.getPath('home'));
  const abs = resolve(l.meta.cwd, raw);
  if (!isDir(abs)) return { ok: false, error: `Path ${abs} was not found.` };
  if (l.session.state.addDirs.some((d) => d.toLowerCase() === abs.toLowerCase()) || abs.toLowerCase() === resolve(l.meta.cwd).toLowerCase()) return { ok: false, error: `${abs} is already accessible.` };
  if (how === 'check') return { ok: true, dir: abs };
  // Remembering is a Claude Code setting; Codex has the folder for this session.
  if (how === 'remember' && l.session.kind === 'claude') {
    const err = editSettings(join(l.meta.cwd, '.claude', 'settings.local.json'), (perm) => {
      const cur = Array.isArray(perm.additionalDirectories) ? (perm.additionalDirectories as unknown[]) : [];
      if (!cur.includes(abs)) perm.additionalDirectories = [...cur, abs];
    });
    if (err) return { ok: false, error: err };
  }
  l.session.addDir(abs);
  return { ok: true, dir: abs };
});
/** /permissions Workspace: remove a directory this session added. */
handle('removeDir', (laneId: string, dir: string) => (typeof dir === 'string' ? !!byId(laneId)?.session.removeDir(dir) : false));

/**
 * Change the permissions block of one settings file (user, project or local), keeping everything else.
 * The error text when the file can't be read as JSON (it is then left alone). Demo runs never write.
 */
function editSettings(file: string, change: (perm: Record<string, unknown>) => void): string | undefined {
  if (DEMO || SNAPSHOT) return undefined;
  try {
    const cur = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>) : {};
    if (typeof cur !== 'object' || cur === null || Array.isArray(cur)) return `${file} is not a settings object`;
    const perm = cur.permissions && typeof cur.permissions === 'object' && !Array.isArray(cur.permissions) ? (cur.permissions as Record<string, unknown>) : {};
    change(perm);
    cur.permissions = perm;
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify(cur, null, 2)}\n`);
    return undefined;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}
export type PermSource = 'userSettings' | 'projectSettings' | 'localSettings';
export type PermBehavior = 'allow' | 'ask' | 'deny';
export type PermRules = { rules: { behavior: PermBehavior; rule: string; source: PermSource }[]; dirs: { dir: string; source: PermSource | 'session' }[]; cwd: string };
const permFile = (l: Lane, src: PermSource) =>
  src === 'userSettings' ? join(process.env.CLAUDE_CONFIG_DIR ?? join(app.getPath('home'), '.claude'), 'settings.json') : join(l.meta.cwd, '.claude', src === 'projectSettings' ? 'settings.json' : 'settings.local.json');
/** /permissions: every rule and extra directory, with the settings file it comes from. */
handle('permRules', (laneId: string): PermRules | undefined => {
  const l = byId(laneId);
  if (!l) return undefined;
  const out: PermRules = { rules: [], dirs: [], cwd: l.meta.cwd };
  for (const src of ['userSettings', 'projectSettings', 'localSettings'] as const) {
    const f = permFile(l, src);
    if (!existsSync(f)) continue;
    try {
      const p = (JSON.parse(readFileSync(f, 'utf8')) as { permissions?: Record<string, unknown> }).permissions ?? {};
      for (const b of ['allow', 'ask', 'deny'] as const) if (Array.isArray(p[b])) for (const r of p[b] as unknown[]) if (typeof r === 'string') out.rules.push({ behavior: b, rule: r, source: src });
      if (Array.isArray(p.additionalDirectories)) for (const d of p.additionalDirectories as unknown[]) if (typeof d === 'string') out.dirs.push({ dir: d, source: src });
    } catch {
      /* unreadable: the CLI names it at start-up */
    }
  }
  for (const d of l.session.state.addDirs) if (!out.dirs.some((x) => x.dir.toLowerCase() === d.toLowerCase())) out.dirs.push({ dir: d, source: 'session' });
  return out;
});
/** /permissions: add a rule to, or delete one from, a settings file (applies from the next Claude process). */
handle('permEdit', (laneId: string, op: 'add' | 'delete', behavior: PermBehavior, rule: string, src: PermSource): string | undefined => {
  const l = byId(laneId);
  if (!l || typeof rule !== 'string' || !rule.trim() || !['allow', 'ask', 'deny'].includes(behavior) || !['userSettings', 'projectSettings', 'localSettings'].includes(src)) return 'Invalid rule';
  const err = editSettings(permFile(l, src), (perm) => {
    const cur = Array.isArray(perm[behavior]) ? (perm[behavior] as unknown[]) : [];
    perm[behavior] = op === 'add' ? (cur.includes(rule) ? cur : [...cur, rule.trim()]) : cur.filter((x) => x !== rule);
  });
  if (!err) l.session.restartSoon();
  return err;
});

/** Every instruction file this session's agent could load, before checking which exist (src/core/memoryfiles.ts). */
export function memoryCandidates(cwd: string, engine: EngineKind = 'claude'): MemoryFile[] {
  const home = app.getPath('home');
  return memoryFilesFor(engine, cwd, {
    claude: process.env.CLAUDE_CONFIG_DIR ?? join(home, '.claude'),
    codex: process.env.CODEX_HOME || join(home, '.codex'),
    gemini: join(home, '.gemini'),
  });
}
export const exists = (p: string) => stat(p).then(
  () => true,
  () => false,
);
/** The memory files that exist for a folder and agent, checked off the main thread and kept 10 s. */
const memoryCache = new Map<string, { at: number; files: Promise<{ path: string; label: string }[]> }>();
function memoryFiles(l: Lane): Promise<{ path: string; label: string }[]> {
  const key = `${l.session.kind} ${resolve(l.meta.cwd).toLowerCase()}`;
  const hit = memoryCache.get(key);
  if (hit && Date.now() - hit.at < 10_000) return hit.files;
  const all = memoryCandidates(l.meta.cwd, l.session.kind);
  const files = Promise.all(all.map((m) => exists(m.path))).then((yes) => all.filter((_, i) => yes[i]));
  if (memoryCache.size > 32) memoryCache.clear();
  memoryCache.set(key, { at: Date.now(), files });
  return files;
}
/** A settings file's permissions block, or undefined when the file is missing; throws when it can't be parsed. */
async function readPerms(f: string): Promise<Record<string, unknown> | undefined> {
  let text: string;
  try {
    text = await readFile(f, 'utf8');
  } catch {
    return undefined;
  }
  return (JSON.parse(text) as { permissions?: Record<string, unknown> }).permissions ?? {};
}
export type SessionInfo = {
  memory: { path: string; label: string }[];
  permissions: { allow: string[]; ask: string[]; deny: string[]; dirs: string[]; defaultMode?: string; files: string[] };
  cwd: string;
  account: string;
};
/** What /memory, /permissions and /status show. */
handle('sessionInfo', async (laneId: string): Promise<SessionInfo | undefined> => {
  const l = byId(laneId);
  if (!l) return undefined;
  const home = app.getPath('home');
  const cfg = process.env.CLAUDE_CONFIG_DIR ?? join(home, '.claude');
  const layers: [string, string][] = [
    ['User settings', join(cfg, 'settings.json')],
    ['Project settings', join(l.meta.cwd, '.claude', 'settings.json')],
    ['Local settings', join(l.meta.cwd, '.claude', 'settings.local.json')],
  ];
  const rules = { allow: [] as string[], ask: [] as string[], deny: [] as string[], dirs: [] as string[] };
  let defaultMode: string | undefined;
  const files: string[] = [];
  const read = await Promise.all(layers.map(([, f]) => readPerms(f).then((p) => ({ p }), () => ({ p: undefined, bad: true }))));
  read.forEach((r, i) => {
    const [label, f] = layers[i];
    if ('bad' in r) return void files.push(`${label}: ${f} (could not be read)`);
    const p = r.p;
    if (!p) return;
    files.push(`${label}: ${f}`);
    for (const k of ['allow', 'ask', 'deny'] as const) if (Array.isArray(p[k])) rules[k].push(...(p[k] as unknown[]).filter((x): x is string => typeof x === 'string'));
    if (Array.isArray(p.additionalDirectories)) rules.dirs.push(...(p.additionalDirectories as unknown[]).filter((x): x is string => typeof x === 'string'));
    if (typeof p.defaultMode === 'string') defaultMode = p.defaultMode;
  });
  return { memory: await memoryFiles(l), permissions: { ...rules, defaultMode, files }, cwd: l.meta.cwd, account: l.meta.accountLabel };
});
/** Open one of the files /memory listed (or the auto-memory folder), in its default app (nothing else can be opened this way). */
on('openMemoryFile', (laneId: string, file: string) => {
  const l = byId(laneId);
  if (!l) return;
  void memoryFiles(l).then((list) => {
    if (list.some((m) => m.path === file || (m.label === 'Auto memory' && dirname(m.path) === file))) void shell.openPath(file);
  });
});

export type StatusInfo = { account?: import('../core/session').AccountSummary; sources: string[]; config: ConfigRow[] };
/** The account each lane's Claude last reported (statusInfo answers with it at once; statusAccount asks again). */
export const accountSeen = new Map<string, import('../core/session').AccountSummary>();
/** /status and /config, the local part: which settings files exist and the CLI's /config list with its values. Never waits on Claude. */
function statusLocal(l: Lane): StatusInfo {
  const home = app.getPath('home');
  const cfg = process.env.CLAUDE_CONFIG_DIR ?? join(home, '.claude');
  const has = (f: string) => Object.keys(readObj(f)).length > 0;
  const sources = [
    has(join(cfg, 'settings.json')) && 'User settings',
    has(join(l.meta.cwd, '.claude', 'settings.json')) && 'Shared project settings',
    has(join(l.meta.cwd, '.claude', 'settings.local.json')) && 'Project local settings',
  ].filter((x): x is string => !!x);
  const account = accountSeen.get(l.id);
  return { account, sources, config: configRows(l, account?.subscriptionType) };
}
handle('statusInfo', (laneId: string): StatusInfo | undefined => {
  const l = byId(laneId);
  return l ? statusLocal(l) : undefined;
});
/** /status and /config with the account Claude reports (a round trip to its process, which can be busy or still starting). */
handle('statusAccount', async (laneId: string): Promise<StatusInfo | undefined> => {
  const l = byId(laneId);
  if (!l) return undefined;
  const account = await l.session.accountInfo();
  if (!lanes.includes(l)) return undefined;
  if (account) accountSeen.set(l.id, account);
  return { ...statusLocal(l), account };
});
// ---- Settings the CLI's dialogs read and write (claude.exe 2.1.325): /config, /permissions Auto mode, /memory toggles
export const readObj = (f: string): Record<string, unknown> => {
  try {
    const v = JSON.parse(readFileSync(f, 'utf8')) as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};
const MANAGED_SETTINGS_FILE =
  process.platform === 'win32' ? 'C:\\Program Files\\ClaudeCode\\managed-settings.json' : process.platform === 'darwin' ? '/Library/Application Support/ClaudeCode/managed-settings.json' : '/etc/claude-code/managed-settings.json';
/** Managed (policy) settings: the server-delivered remote-settings.json when it has keys, else the managed-settings.json file. */
export function policyFile(): string {
  const remote = join(claudeHome(), 'remote-settings.json');
  return Object.keys(readObj(remote)).length ? remote : MANAGED_SETTINGS_FILE;
}
export const userSettingsFile = () => join(claudeHome(), 'settings.json');
export type Layers = { user: Record<string, unknown>; project: Record<string, unknown>; local: Record<string, unknown>; policy: Record<string, unknown>; merged: Record<string, unknown>; global: Record<string, unknown> };
export function settingsLayers(cwd: string): Layers {
  const user = readObj(userSettingsFile());
  const project = readObj(join(cwd, '.claude', 'settings.json'));
  const local = readObj(join(cwd, '.claude', 'settings.local.json'));
  const policy = readObj(policyFile());
  return { user, project, local, policy, merged: { ...user, ...project, ...local, ...policy }, global: readObj(globalConfigFile()) };
}
export const envOn = (v?: string) => !!v && /^(1|true|yes|on)$/i.test(v.trim());
export const envOff = (v?: string) => v !== undefined && /^(0|false|no|off)$/i.test(v.trim());
/** A GrowthBook flag as Claude Code last cached it in ~/.claude.json (cachedGrowthBookFeatures). */
export const cachedFlag = (global: Record<string, unknown>, name: string, dflt: unknown = false): unknown => {
  const f = (global.cachedGrowthBookFeatures as Record<string, unknown> | undefined)?.[name];
  return f === undefined ? dflt : f;
};
/**
 * Change one JSON settings file (or ~/.claude.json), keeping everything else: a key set to undefined is removed, a
 * nested object merges one level deep. Read just before writing (Claude Code owns these files). Demo runs never write.
 */
export function editJson(file: string, patch: Record<string, unknown>): string | undefined {
  if (DEMO || SNAPSHOT) return undefined;
  try {
    const cur = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as unknown) : {};
    if (typeof cur !== 'object' || cur === null || Array.isArray(cur)) return `${file} is not a settings object`;
    const o = cur as Record<string, unknown>;
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) delete o[k];
      else if (v && typeof v === 'object' && !Array.isArray(v)) {
        const inner = o[k] && typeof o[k] === 'object' && !Array.isArray(o[k]) ? { ...(o[k] as Record<string, unknown>) } : {};
        for (const [ik, iv] of Object.entries(v as Record<string, unknown>)) {
          if (iv === undefined) delete inner[ik];
          else inner[ik] = iv;
        }
        o[k] = inner;
      } else o[k] = v;
    }
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify(o, null, 2)}\n`);
    return undefined;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

/** One /config row as the CLI's eht() builds it: a boolean (true/false), an enum (cycles) or a managed enum (opens a picker). */
export type ConfigRow = { id: string; label: string; type: 'boolean' | 'enum' | 'managedEnum'; value: boolean | string; options?: string[]; pickToCommit?: boolean; isDefault?: boolean };
export type OutputStyleRow = { value: string; label: string; description: string };
/** ~/.claude.json defaults (the CLI's tt()) for the keys /config reads there or falls back to. */
const GLOBAL_DEFAULTS: Record<string, unknown> = {
  theme: 'dark',
  preferredNotifChannel: 'auto',
  verbose: false,
  editorMode: 'normal',
  autoCompactEnabled: true,
  autoScrollEnabled: true,
  showTurnDuration: true,
  externalEditorContext: false,
  showMessageTimestamps: false,
  diffTool: 'auto',
  autoConnectIde: false,
  autoInstallIdeExtension: true,
  fileCheckpointingEnabled: true,
  terminalProgressBarEnabled: true,
  respectGitignore: true,
  copyFullResponse: false,
};
const NOTIF_CHANNELS = ['auto', 'iterm2', 'terminal_bell', 'iterm2_with_bell', 'kitty', 'ghostty', 'notifications_disabled'];
const THEMES = ['auto', 'dark', 'light', 'light-daltonized', 'dark-daltonized', 'light-ansi', 'dark-ansi'];
const TIME_FORMATS = ['auto', '12-hour', '24-hour', '24-hour-utc'];
/** The CLI's built-in output styles (fle), then the user's and the project's own (output-styles/*.md). */
function outputStyles(cwd: string): OutputStyleRow[] {
  const rows: OutputStyleRow[] = [
    { value: 'default', label: 'Default', description: 'Claude completes coding tasks efficiently and provides concise responses' },
    { value: 'Proactive', label: 'Proactive', description: 'Claude executes immediately, minimizes interruptions, and prefers action over planning' },
    { value: 'Concise', label: 'Concise', description: 'Claude responds tersely, leading with results and skipping preamble and narration' },
    { value: 'Explanatory', label: 'Explanatory', description: 'Claude explains its implementation choices and codebase patterns' },
    { value: 'Learning', label: 'Learning', description: 'Claude pauses and asks you to write small pieces of code for hands-on practice' },
  ];
  for (const dir of [join(claudeHome(), 'output-styles'), join(cwd, '.claude', 'output-styles')]) {
    let names: string[] = [];
    try {
      names = readdirSync(dir).filter((n) => /\.md$/i.test(n));
    } catch {
      continue;
    }
    for (const n of names) {
      let text = '';
      try {
        text = readFileSync(join(dir, n), 'utf8').slice(0, 4000);
      } catch {
        /* unreadable: listed by file name */
      }
      const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? '';
      const field = (k: string) => new RegExp(`^${k}:\\s*(.+)$`, 'm').exec(fm)?.[1]?.trim().replace(/^["']|["']$/g, '');
      const name = field('name') || n.replace(/\.md$/i, '');
      if (!rows.some((r) => r.value === name)) rows.push({ value: name, label: name, description: field('description') ?? '' });
    }
  }
  return rows;
}
/** The /config list as the CLI 2.1.325 builds it (eht()), with only the rows whose gates can be read here. */
function configRows(l: Lane, sub?: string): ConfigRow[] {
  const L = settingsLayers(l.meta.cwd);
  const { merged: r, global: g } = L;
  const env = process.env;
  const outside = (k: string) => [L.project, L.local, L.policy].some((x) => x[k] !== undefined);
  const flag = (n: string, d: unknown = false) => !!cachedFlag(g, n, d);
  const dbe = (k: string) => r[k] ?? g[k] ?? GLOBAL_DEFAULTS[k];
  const gv = (k: string) => g[k] ?? GLOBAL_DEFAULTS[k];
  const str = (v: unknown, d: string) => (typeof v === 'string' && v ? v : d);
  const b = (id: string, label: string, value: boolean): ConfigRow => ({ id, label, type: 'boolean', value });
  const e = (id: string, label: string, value: string, options: string[], extra: Partial<ConfigRow> = {}): ConfigRow => ({ id, label, type: 'enum', value, options, ...extra });
  const m = (id: string, label: string, value: string, options?: string[]): ConfigRow => ({ id, label, type: 'managedEnum', value, options });
  const rows: ConfigRow[] = [b('autoCompact', 'Auto-compact', dbe('autoCompactEnabled') !== false)];
  if (!outside('idleCompaction')) rows.push(b('idleCompaction', 'Idle compaction', r.idleCompaction !== false));
  if (!outside('autoContinueAtUsageLimit')) rows.push(b('autoContinueAtUsageLimit', 'Continue automatically at usage limit', r.autoContinueAtUsageLimit !== false));
  rows.push(b('tips', 'Show tips', r.spinnerTipsEnabled !== false));
  if (flag('tengu_juniper_relay') && !envOff(env.CLAUDE_CODE_SEND_FEEDBACK)) rows.push(e('feedbackDrafts', 'Claude-drafted feedback', str(r.feedbackDrafts, 'notify'), ['notify', 'quiet', 'off']));
  rows.push(b('reduceMotion', 'Reduce motion', r.prefersReducedMotion === true));
  rows.push(b('thinking', 'Thinking mode', l.session.state.thinking ?? r.alwaysThinkingEnabled !== false));
  if (flag('tengu_chomp_inflection')) rows.push(b('promptSuggestionEnabled', 'Prompt suggestions', r.promptSuggestionEnabled !== false));
  rows.push(b('recap', 'Session recap', r.awaySummaryEnabled !== false));
  if (!env.CLAUDE_CODE_DISABLE_FILE_CHECKPOINTING) rows.push(b('checkpoints', 'Rewind code (checkpoints)', dbe('fileCheckpointingEnabled') !== false));
  const wfAvail = flag('tengu_workflows_enabled', true) && !envOn(env.CLAUDE_CODE_DISABLE_WORKFLOWS) && !envOff(env.CLAUDE_CODE_WORKFLOWS);
  const wfDefault = sub !== 'pro';
  const workflows = wfAvail && !(r.disableWorkflows === true && outside('disableWorkflows')) && !outside('enableWorkflows');
  if (workflows) {
    rows.push(b('workflows', 'Dynamic workflows', r.disableWorkflows === true ? false : typeof r.enableWorkflows === 'boolean' ? r.enableWorkflows : wfDefault));
    rows.push(b('workflowKeywordTriggerEnabled', 'Ultracode keyword trigger', r.workflowKeywordTriggerEnabled !== false));
  }
  if (r.workflowSizeGuideline === undefined && wfAvail) {
    const set = ['unrestricted', 'small', 'medium', 'large'].includes(g.workflowSizeGuideline as string) ? (g.workflowSizeGuideline as string) : undefined;
    rows.push(e('workflowSizeGuideline', 'Dynamic workflow size', set ?? (sub === 'pro' ? 'small' : 'medium'), ['unrestricted', 'small', 'medium', 'large'], { isDefault: set === undefined }));
  }
  rows.push(b('verbose', 'Verbose output', dbe('verbose') === true));
  rows.push(b('progressBar', 'Terminal progress bar', dbe('terminalProgressBarEnabled') !== false));
  if (flag('tengu_terminal_sidebar')) rows.push(b('showStatusInTerminalTab', 'Show status in terminal tab', g.showStatusInTerminalTab === true));
  rows.push(b('turnDuration', 'Show turn duration', dbe('showTurnDuration') !== false));
  if (flag('tengu_sepia_moth')) rows.push(b('precomputeCompactionEnabled', 'Precompute compaction', r.precomputeCompactionEnabled !== false));
  if (flag('tengu_silk_hinge')) rows.push(b('timestamps', 'Show message timestamps', dbe('showMessageTimestamps') === true));
  rows.push(e('timeFormat', 'Time format', TIME_FORMATS.includes(r.timeFormat as string) ? (r.timeFormat as string) : 'auto', TIME_FORMATS, { pickToCommit: true }));
  const dm = (r.permissions as Record<string, unknown> | undefined)?.defaultMode;
  rows.push(e('permissionMode', 'Default permission mode', str(dm, 'auto'), ['default', 'plan', 'acceptEdits', 'auto', 'dontAsk'], { isDefault: !dm }));
  rows.push(e('worktreeBaseRef', 'Worktree base ref', str((r.worktree as Record<string, unknown> | undefined)?.baseRef, 'fresh'), ['fresh', 'head']));
  rows.push(b('useAutoModeDuringPlan', 'Use auto mode during plan', r.useAutoModeDuringPlan !== false));
  rows.push(b('gitignore', 'Respect .gitignore in file picker', gv('respectGitignore') !== false));
  rows.push(b('copyFullResponse', 'Skip the /copy picker', gv('copyFullResponse') === true));
  if (r.tui === 'fullscreen') {
    rows.push(b('copyOnSelect', 'Copy on select', g.copyOnSelect !== false));
    rows.push(b('autoScroll', 'Auto-scroll', dbe('autoScrollEnabled') !== false));
  }
  if (!env.CLAUDE_CODE_DISABLE_AGENT_VIEW && r.disableAgentView !== true) {
    rows.push(b('defaultToAgentsView', 'Open agents view by default', g.defaultToAgentsView === true));
    rows.push(b('leftArrowOpensAgents', '← opens agents', g.leftArrowOpensAgents !== false));
  }
  rows.push(m('autoUpdatesChannel', 'Auto-update channel', r.autoUpdatesChannel === 'rc' ? 'slow' : str(r.autoUpdatesChannel, 'latest')));
  rows.push(m('theme', 'Theme', str(dbe('theme'), 'dark'), THEMES));
  rows.push(e('notifChannel', 'Local notifications', str(dbe('preferredNotifChannel'), 'auto'), NOTIF_CHANNELS));
  rows.push(m('outputStyle', 'Output style', str(r.outputStyle, 'default'), outputStyles(l.meta.cwd).slice(0, 5).map((s) => s.value)));
  rows.push(m('language', 'Language', str(r.language, 'Default (English)')));
  rows.push(e('editor', 'Editor mode', dbe('editorMode') === 'vim' ? 'vim' : 'normal', ['normal', 'vim']));
  if (!outside('askUserQuestionTimeout')) rows.push(e('askUserQuestionTimeout', 'Question auto-continue timeout', str(r.askUserQuestionTimeout, 'never'), ['never', '60s', '5m', '10m']));
  if (flag('tengu_propose_goal')) rows.push(e('modelProposedGoals', 'Claude-proposed goals', str(r.modelProposedGoals, 'auto'), ['auto', 'alwaysAsk', 'disabled']));
  rows.push(b('externalEditorContext', 'Show last response in external editor', g.externalEditorContext === true));
  rows.push(b('prStatus', 'Show PR status footer', g.prStatusFooterEnabled !== false));
  rows.push(m('model', 'Model', str(r.model, 'default')));
  rows.push(b('autoConnectIde', 'Auto-connect to IDE (external terminal)', gv('autoConnectIde') === true));
  rows.push(b('chrome', 'Claude in Chrome enabled by default', g.claudeInChromeDefaultEnabled === true));
  if (!outside('dialogExpiry')) rows.push(e('dialogExpiry', 'Dialog expiry', str(r.dialogExpiry, 'default'), ['default', '60s', '5m', '10m', 'never']));
  return rows;
}
/** Where each /config row writes (the CLI's j()/F() = ~/.claude/settings.json, he() = settings.local.json, B() = ~/.claude.json). */
function configWrite(id: string, v: unknown): ['user' | 'local' | 'global', Record<string, unknown>] | undefined {
  const on = v === true;
  const s = typeof v === 'string' ? v : '';
  switch (id) {
    case 'autoCompact':
      return ['user', { autoCompactEnabled: on }];
    case 'idleCompaction':
      return ['user', { idleCompaction: on }];
    case 'autoContinueAtUsageLimit':
      return ['user', { autoContinueAtUsageLimit: on }];
    case 'tips':
      return ['local', { spinnerTipsEnabled: on }];
    case 'feedbackDrafts':
      return ['user', { feedbackDrafts: s }];
    case 'reduceMotion':
      return ['local', { prefersReducedMotion: on }];
    case 'thinking':
      return ['user', { alwaysThinkingEnabled: on ? undefined : false }];
    case 'promptSuggestionEnabled':
      return ['user', { promptSuggestionEnabled: on ? undefined : false }];
    case 'recap':
      return ['user', { awaySummaryEnabled: on ? undefined : false }];
    case 'checkpoints':
      return ['user', { fileCheckpointingEnabled: on }];
    case 'workflows':
      return ['user', { enableWorkflows: on, disableWorkflows: undefined }];
    case 'workflowKeywordTriggerEnabled':
      return ['user', { workflowKeywordTriggerEnabled: on ? undefined : false }];
    case 'workflowSizeGuideline':
      return ['global', { workflowSizeGuideline: s }];
    case 'verbose':
      return ['user', { verbose: on }];
    case 'progressBar':
      return ['user', { terminalProgressBarEnabled: on }];
    case 'showStatusInTerminalTab':
      return ['global', { showStatusInTerminalTab: on }];
    case 'turnDuration':
      return ['user', { showTurnDuration: on }];
    case 'precomputeCompactionEnabled':
      return ['user', { precomputeCompactionEnabled: on }];
    case 'timestamps':
      return ['user', { showMessageTimestamps: on }];
    case 'timeFormat':
      return ['user', { timeFormat: s }];
    case 'permissionMode':
      return ['user', { permissions: { defaultMode: s } }];
    case 'worktreeBaseRef':
      return ['user', { worktree: { baseRef: s } }];
    case 'useAutoModeDuringPlan':
      return ['user', { useAutoModeDuringPlan: on }];
    case 'gitignore':
      return ['global', { respectGitignore: on }];
    case 'copyFullResponse':
      return ['global', { copyFullResponse: on }];
    case 'copyOnSelect':
      return ['global', { copyOnSelect: on }];
    case 'autoScroll':
      return ['user', { autoScrollEnabled: on }];
    case 'defaultToAgentsView':
      return ['global', { defaultToAgentsView: on }];
    case 'leftArrowOpensAgents':
      return ['global', { leftArrowOpensAgents: on }];
    case 'autoUpdatesChannel':
      // 'latest' clears the channel and the pin; 'stable' switches; 'stable:<version>' also stays on this version.
      if (s === 'latest') return ['user', { autoUpdatesChannel: undefined, minimumVersion: undefined }];
      if (s === 'stable') return ['user', { autoUpdatesChannel: 'stable' }];
      if (s.startsWith('stable:')) return ['user', { autoUpdatesChannel: 'stable', minimumVersion: s.slice(7) }];
      return undefined;
    case 'theme':
      return ['user', { theme: s }];
    case 'notifChannel':
      return ['user', { preferredNotifChannel: s }];
    case 'outputStyle':
      return ['local', { outputStyle: s || undefined }];
    case 'language':
      return ['user', { language: s && s.toLowerCase() !== 'default' ? s : undefined }];
    case 'editor':
      return ['user', { editorMode: s }];
    case 'askUserQuestionTimeout':
      return ['user', { askUserQuestionTimeout: s }];
    case 'modelProposedGoals':
      return ['user', { modelProposedGoals: s }];
    case 'externalEditorContext':
      return ['global', { externalEditorContext: on }];
    case 'prStatus':
      return ['global', { prStatusFooterEnabled: on }];
    case 'model':
      return ['user', { model: s && s !== 'default' ? s : undefined }];
    case 'autoConnectIde':
      return ['global', { autoConnectIde: on }];
    case 'chrome':
      return ['global', { claudeInChromeDefaultEnabled: on }];
    case 'dialogExpiry':
      return ['user', { dialogExpiry: s && s !== 'default' ? s : undefined }];
  }
  return undefined;
}
/** /config: write one setting where the CLI writes it. The error text, or undefined when saved. */
handle('configSet', (laneId: string, id: string, value: unknown): string | undefined => {
  const l = byId(laneId);
  if (!l || typeof id !== 'string') return 'Unknown session';
  const w = configWrite(id, value);
  if (!w) return `${id} isn't a /config setting. Run /config to see what's available.`;
  const [where, patch] = w;
  return editJson(where === 'global' ? globalConfigFile() : where === 'user' ? userSettingsFile() : join(l.meta.cwd, '.claude', 'settings.local.json'), patch);
});
/** /config's output-style picker: built-in styles, then custom ones. */
handle('outputStyles', (laneId: string): OutputStyleRow[] => {
  const l = byId(laneId);
  return l ? outputStyles(l.meta.cwd) : [];
});
