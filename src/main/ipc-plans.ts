/** IPC: /plan, /copy, /hooks, default model / effort and model successors, new sessions. */
import { addLane, focusedLane, byId, claudeHome, cur, DEMO, DEV, engineOf, focusLane, folderKey, isDir, type Lane, lanes, SNAPSHOT } from './index';
import { accountUsable } from './accounts';
import { app } from 'electron';
import { editorCommand } from './ipc-changes';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { handle, on } from './ipc';
import { join, resolve } from 'node:path';
import { policyFile, readObj, userSettingsFile } from './ipc-settings';
import { readSetup } from './projectsetup';
import { spawn } from 'node:child_process';
import { transcriptFile } from '../core/session';

// ---- /plan: the session's plan file, read only (Claude Code's plans folder, ~/.claude/plans/<slug>.md)
export type PlanInfo = { path: string; content: string };
/** Where Claude Code keeps plans: settings' plansDirectory (local, project, then user; relative to the project), else ~/.claude/plans. */
function plansDir(cwd: string): string {
  for (const f of [join(cwd, '.claude', 'settings.local.json'), join(cwd, '.claude', 'settings.json'), join(claudeHome(), 'settings.json')]) {
    try {
      const d = (JSON.parse(readFileSync(f, 'utf8')) as { plansDirectory?: unknown }).plansDirectory;
      if (typeof d === 'string' && d.trim()) return resolve(cwd, d.trim());
    } catch {
      /* no such layer */
    }
  }
  return join(claudeHome(), 'plans');
}
/** The session's plan file: its transcript's plan slug ('slug' on its entries) names <plans>/<slug>.md. */
function planFile(l: Lane): string | undefined {
  const sid = l.session.state.sessionId;
  const t = sid ? transcriptFile(sid, l.meta.cwd) : undefined;
  if (!t) return undefined;
  let text: string;
  try {
    text = readFileSync(t, 'utf8');
  } catch {
    return undefined;
  }
  const slugs = [...text.matchAll(/"slug":"([A-Za-z0-9][\w-]{0,99})"/g)];
  const slug = slugs[slugs.length - 1]?.[1];
  return slug ? join(plansDir(l.meta.cwd), `${slug}.md`) : undefined;
}
handle('planInfo', (laneId: string): PlanInfo | null => {
  const l = byId(laneId);
  const f = l && planFile(l);
  if (!f) return null;
  try {
    const content = readFileSync(f, 'utf8');
    return content.trim() ? { path: f, content: content.slice(0, 1_000_000) } : null;
  } catch {
    return null;
  }
});
// '/plan open': the plan file itself in the external editor, as the CLI opens it (no waiting). Demo runs open nothing.
handle('openPlan', (laneId: string): string | null => {
  const l = byId(laneId);
  const f = l && planFile(l);
  if (!f || !existsSync(f) || DEMO || SNAPSHOT) return null;
  const child = spawn(`${editorCommand()} "${f}"`, { shell: true, windowsHide: false, stdio: 'ignore', detached: true });
  child.on('error', () => {});
  child.unref();
  return f;
});

// ---- /copy: 'Always copy full response' (Claude Code's own copyFullResponse in ~/.claude.json) and 'w' to write a file
export const globalConfigFile = () => join(process.env.CLAUDE_CONFIG_DIR ?? app.getPath('home'), '.claude.json');
handle('copyFullResponse', (laneId: string, set?: boolean): boolean => {
  if (!byId(laneId)) return false;
  const f = globalConfigFile();
  let cfg: Record<string, unknown>;
  try {
    cfg = JSON.parse(readFileSync(f, 'utf8'));
  } catch {
    return false;
  }
  if (set !== true) return cfg.copyFullResponse === true;
  if (DEMO || SNAPSHOT) return true;
  // Read just before writing and change one key: Claude Code owns this file.
  try {
    writeFileSync(f, JSON.stringify({ ...cfg, copyFullResponse: true }, null, 2));
    return true;
  } catch {
    return false;
  }
});
/** 'w' in /copy: the text in a file under the temp folder (the CLI writes to its own temp folder); the path back. */
handle('writeCopy', (laneId: string, text: string, name: string): string | null => {
  if (!byId(laneId) || typeof text !== 'string' || typeof name !== 'string' || !/^[\w.-]{1,40}$/.test(name)) return null;
  const dir = join(app.getPath('temp'), 'claude');
  const f = join(dir, name);
  if (DEMO || SNAPSHOT) return f;
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(f, text);
    return f;
  } catch {
    return null;
  }
});

// ---- /hooks: the hooks Claude Code loads, read only (the CLI's menu is read-only too): the settings files, managed
// settings and enabled plugins' hooks/hooks.json, grouped as the CLI groups them ([User] [Project] [Local] ... [Plugin])
export type HookSource = 'userSettings' | 'projectSettings' | 'localSettings' | 'policySettings' | 'pluginHook';
export type HookRow = { event: string; matcher?: string; source: HookSource; pluginName?: string; type: string; text: string; statusMessage?: string; file: string };
/** The hook's command text as the CLI's iO() shows it. */
function hookText(h: Record<string, unknown>): string {
  const s = (v: unknown) => (typeof v === 'string' ? v : '');
  switch (h.type) {
    case 'command':
      return Array.isArray(h.args) ? [s(h.command), ...h.args.map((a) => String(a))].join(' ') : s(h.command);
    case 'prompt':
    case 'agent':
      return s(h.prompt);
    case 'http':
      return s(h.url);
    case 'mcp_tool':
      return `${s(h.server)}/${s(h.tool)}`;
    case 'script': {
      if (typeof h.file === 'string') return h.file;
      const first = s(h.script).split('\n').map((x) => x.trim()).find((x) => x.length > 0) ?? '';
      const cut = first.slice(0, 60);
      return `script: ${cut}${cut.length < first.length || s(h.script).trim().includes('\n') ? '…' : ''}`;
    }
  }
  return [h.command, h.prompt, h.url, h.file].find((x): x is string => typeof x === 'string') ?? '';
}
function pushHooks(rows: HookRow[], hooks: unknown, source: HookSource, file: string, pluginName?: string) {
  if (!hooks || typeof hooks !== 'object') return;
  for (const [event, groups] of Object.entries(hooks as Record<string, unknown>)) {
    if (!Array.isArray(groups)) continue;
    for (const g of groups as { matcher?: unknown; hooks?: unknown }[]) {
      if (!g || !Array.isArray(g.hooks)) continue;
      for (const h of g.hooks as Record<string, unknown>[]) {
        if (!h || typeof h.type !== 'string') continue;
        rows.push({
          event,
          matcher: typeof g.matcher === 'string' && g.matcher ? g.matcher : undefined,
          source,
          ...(pluginName && { pluginName }),
          type: h.type,
          text: hookText(h),
          statusMessage: typeof h.statusMessage === 'string' ? h.statusMessage : undefined,
          file,
        });
      }
    }
  }
}
handle('hooksInfo', (laneId: string): { rows: HookRow[]; disabled: boolean } | null => {
  const l = byId(laneId);
  if (!l) return null;
  const pf = policyFile();
  const policy = readObj(pf);
  const managedOnly = policy.allowManagedHooksOnly === true;
  const layers: [HookSource, string][] = [
    ['userSettings', userSettingsFile()],
    ['projectSettings', join(l.meta.cwd, '.claude', 'settings.json')],
    ['localSettings', join(l.meta.cwd, '.claude', 'settings.local.json')],
  ];
  const rows: HookRow[] = [];
  let disabled = false;
  const enabled = new Map<string, boolean>();
  for (const [source, file] of layers) {
    const cfg = readObj(file);
    if (cfg.disableAllHooks === true) disabled = true;
    if (cfg.enabledPlugins && typeof cfg.enabledPlugins === 'object') for (const [id, on] of Object.entries(cfg.enabledPlugins as Record<string, unknown>)) enabled.set(id, on === true);
    if (!managedOnly) pushHooks(rows, cfg.hooks, source, file);
  }
  if (policy.enabledPlugins && typeof policy.enabledPlugins === 'object') for (const [id, on] of Object.entries(policy.enabledPlugins as Record<string, unknown>)) enabled.set(id, on === true);
  pushHooks(rows, policy.hooks, 'policySettings', pf);
  if (!managedOnly) {
    const installed = (readObj(join(claudeHome(), 'plugins', 'installed_plugins.json')).plugins ?? {}) as Record<string, { installPath?: unknown }[] | undefined>;
    for (const [id, on] of enabled) {
      const dir = on ? installed[id]?.[0]?.installPath : undefined;
      if (typeof dir !== 'string') continue;
      const file = join(dir, 'hooks', 'hooks.json');
      pushHooks(rows, readObj(file).hooks, 'pluginHook', file, id.split('@')[0]);
    }
  }
  return { rows, disabled };
});
handle('setDefaultModel', (laneId: string, model: string) => {
  const l = byId(laneId);
  if (!l) return false;
  const v = model === 'default' ? undefined : model;
  if (!DEMO && !SNAPSHOT) {
    try {
      const f = join(process.env.CLAUDE_CONFIG_DIR ?? join(app.getPath('home'), '.claude'), 'settings.json');
      const cur = existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')) as Record<string, unknown>) : {};
      if (v) cur.model = v;
      else delete cur.model;
      writeFileSync(f, `${JSON.stringify(cur, null, 2)}\n`);
    } catch {
      return false;
    }
  }
  l.session.defaultSaved(v);
  return true;
});
/**
 * Ctrl+Y, 'default to newer model' (claude.exe 2.1.325 aft / Rd): at the start of a session whose default model
 * (model in ~/.claude/settings.json) is a pinned Opus or Sonnet with a newer model in its family, Claude Code
 * says '<from> is your default model. Press `ctrl+y` to make `<to>` your default.' Only while its rollout flag
 * (tengu_fern_plover, read from Claude Code's cached features in ~/.claude.json; off when absent, as in the CLI)
 * is on, at most maxViews times (2), minDaysApart (7) days apart, and never again once answered: the same
 * savedModelSuccessorShown / savedModelSuccessorAnswered records in ~/.claude.json the CLI keeps.
 */
export type ModelSuccessor = { from: string; to: string; alias: string; fromLabel: string; toLabel: string; lead?: string; text?: string };
const SUCCESSOR_FAMILIES: Record<string, boolean> = { sonnet: true, opus: true, haiku: false, fable: false };
const displayModel = (id: string) => {
  const x = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/i.exec(id);
  return x ? `${x[1][0].toUpperCase()}${x[1].slice(1)} ${x[2]}${x[3] ? `.${x[3]}` : ''}` : id;
};
const modelVersion = (id: string) => {
  const x = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/i.exec(id);
  return x ? { family: x[1].toLowerCase(), v: Number(x[2]) * 100 + Number(x[3] ?? 0) } : undefined;
};
handle('modelSuccessor', (laneId: string): ModelSuccessor | undefined => {
  const l = byId(laneId);
  if (!l || DEMO || SNAPSHOT) return undefined;
  let cfg: Record<string, unknown>;
  let user: { model?: unknown };
  try {
    cfg = JSON.parse(readFileSync(globalConfigFile(), 'utf8')) as Record<string, unknown>;
    user = JSON.parse(readFileSync(join(claudeHome(), 'settings.json'), 'utf8')) as { model?: unknown };
  } catch {
    return undefined;
  }
  const flag = (cfg.cachedGrowthBookFeatures as Record<string, unknown> | undefined)?.tengu_fern_plover as
    | { off?: boolean; families?: Record<string, boolean>; maxViews?: number; minDaysApart?: number; lead?: string; text?: string }
    | undefined;
  if (!flag || typeof flag !== 'object' || flag.off === true) return undefined;
  const saved = typeof user.model === 'string' ? user.model : '';
  // The saved model must be a pinned id ('claude-opus-4-5', '[1m]' kept as a suffix) that this session runs on.
  const m = /^(claude-[a-z]+-\d+(?:-\d{1,2})?(?:-\d{8})?)(\[[^\]]+\])?$/i.exec(saved);
  const st = l.session.state;
  if (!m || st.modelChoice !== 'default' || st.busy) return undefined;
  const from = m[1].toLowerCase();
  const cur = modelVersion(from);
  if (!cur || !(flag.families?.[cur.family] ?? SUCCESSOR_FAMILIES[cur.family])) return undefined;
  const to = st.models?.find((r) => r.value === cur.family)?.resolved?.toLowerCase();
  const next = to ? modelVersion(to) : undefined;
  if (!to || !next || next.family !== cur.family || next.v <= cur.v) return undefined;
  const shown = (cfg.savedModelSuccessorShown as Record<string, { views?: number; lastShownAt?: number }> | undefined)?.[to];
  const answered = (cfg.savedModelSuccessorAnswered as Record<string, boolean> | undefined)?.[to];
  if (answered || (shown?.views ?? 0) >= (flag.maxViews ?? 2) || Date.now() - (shown?.lastShownAt ?? 0) < (flag.minDaysApart ?? 7) * 86_400_000) return undefined;
  return { from, to, alias: `${cur.family}${m[2] ?? ''}`, fromLabel: displayModel(from), toLabel: displayModel(to), lead: flag.lead, text: flag.text };
});
/** The notice was drawn ('shown': one view, at most once a week) or answered with Ctrl+Y: Claude Code's own records. */
handle('modelSuccessorMark', (laneId: string, to: string, what: 'shown' | 'answered') => {
  if (!byId(laneId) || typeof to !== 'string' || !/^claude-[a-z0-9-]+$/.test(to) || (what !== 'shown' && what !== 'answered')) return false;
  if (DEMO || SNAPSHOT) return true;
  const f = globalConfigFile();
  try {
    // Read just before writing and change one key: Claude Code owns this file.
    const cfg = JSON.parse(readFileSync(f, 'utf8')) as Record<string, unknown>;
    if (what === 'answered') cfg.savedModelSuccessorAnswered = { ...(cfg.savedModelSuccessorAnswered as object), [to]: true };
    else {
      const all = (cfg.savedModelSuccessorShown ?? {}) as Record<string, { views: number; lastShownAt: number }>;
      const was = all[to] ?? { views: 0, lastShownAt: 0 };
      if (Date.now() - was.lastShownAt < 7 * 86_400_000) return true;
      cfg.savedModelSuccessorShown = { ...all, [to]: { views: was.views + 1, lastShownAt: Date.now() } };
    }
    writeFileSync(f, JSON.stringify(cfg, null, 2));
    return true;
  } catch {
    return false;
  }
});
/** /effort's Enter: the level becomes the default for new sessions (effortLevel in ~/.claude/settings.json; never in demo runs). */
handle('setDefaultEffort', (laneId: string, effort: string) => {
  const l = byId(laneId);
  if (!l || !['low', 'medium', 'high', 'xhigh', 'max', 'auto'].includes(effort)) return false;
  const v = effort === 'auto' ? undefined : effort;
  if (!DEMO && !SNAPSHOT) {
    try {
      const f = join(process.env.CLAUDE_CONFIG_DIR ?? join(app.getPath('home'), '.claude'), 'settings.json');
      const cur = existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')) as Record<string, unknown>) : {};
      if (v) cur.effortLevel = v;
      else delete cur.effortLevel;
      writeFileSync(f, `${JSON.stringify(cur, null, 2)}\n`);
    } catch {
      return false;
    }
  }
  l.session.effortSaved(v);
  return true;
});
on('setModel', (laneId: string, v: string) => byId(laneId)?.session.setModel(v));
/** Session > New session on: a session on Claude, Codex (src/core/codexEngine.ts) or Antigravity in the focused session's folder. */
on('newAgentLane', (engine: 'claude' | 'codex' | 'antigravity', dir?: string) => {
  if (engine === 'claude') return newLaneIn(dir);
  addLane(typeof dir === 'string' && isDir(dir) ? dir : DEV, { engine: engine === 'codex' ? 'codex' : 'antigravity' });
});

on('newLane', (dir?: string, prompt?: string) => newLaneIn(dir, prompt));
function newLaneIn(dir?: string, prompt?: string) {
  // A blank session is already open in that folder (C:\Dev with none): use it instead of making a twin.
  const to = dir && isDir(dir) ? dir : DEV;
  const blank = lanes.find((l) => folderKey(l.meta.cwd) === folderKey(to) && !l.session.state.entries.length && !l.session.state.sessionId && !l.session.state.loading && !engineOf(l));
  // A project's setup picks the account and model its new sessions start on.
  const setup = to !== DEV ? readSetup(to) : {};
  // A new session joins the focused session's project when it starts in that session's folder (Ctrl+Shift+N, a
  // project page's Start); otherwise the project holding its folder, if any (addLane).
  const f = focusedLane();
  const inherit = f?.projectId && dir && folderKey(f.meta.root) === folderKey(to) ? { projectId: f.projectId } : {};
  const l = blank ?? addLane(to, { ...(setup.account && accountUsable(setup.account) ? { accountId: setup.account } : {}), ...inherit });
  if (!blank && setup.model && !engineOf(l)) l.session.setModel(setup.model);
  if (blank) focusLane(blank.id);
  // The project page's "Start on it": the new session gets the step as its first message.
  if (typeof prompt === 'string' && prompt.trim()) void l.session.send(prompt.trim());
}
