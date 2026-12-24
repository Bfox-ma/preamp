/** IPC: /permissions Auto mode (autoMode lists in user and managed settings) and the /memory toggles. */
import { byId, DEMO, SNAPSHOT } from './index';
import { cachedFlag, editJson, envOff, envOn, type Layers, policyFile, readObj, settingsLayers, userSettingsFile } from './ipc-settings';
import { app } from 'electron';
import { claudeExecutable } from '../core/session';
import { editorCommand, editorName } from './ipc-changes';
import { execFile, spawn } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { handle } from './ipc';
import { join } from 'node:path';

// ---- /permissions Auto mode: autoMode.{allow,soft_deny,hard_deny,environment} in user (editable) and managed settings
export type AutoSection = 'allow' | 'soft_deny' | 'hard_deny' | 'environment';
export type AutoSource = 'userSettings' | 'policySettings';
export type AutoEntry = { text: string; section: AutoSection; source: AutoSource; index: number; structure?: boolean };
export type AutoBuiltin = { enabled: boolean; control: 'user' | 'empty' | 'otherSource'; source?: AutoSource };
export type AutoModeInfo = { entries: AutoEntry[]; builtins: Record<AutoSection, AutoBuiltin>; defaults: Record<AutoSection, string[]>; userEnv: string[]; editor?: string };
export type AutoOp =
  | { op: 'add'; section: AutoSection; text: string }
  | { op: 'update'; section: AutoSection; index: number; old: string; text: string }
  | { op: 'delete'; section: AutoSection; index: number; old: string }
  | { op: 'toggle'; section: AutoSection; enable: boolean };
const AUTO_SECTIONS: AutoSection[] = ['allow', 'soft_deny', 'hard_deny', 'environment'];
const AUTO_DEFAULTS_TOKEN = '$defaults';
const AUTO_MAX_ENTRIES = 200;
const AUTO_MAX_CHARS = 10000;
const autoLists = (s: Record<string, unknown>): Partial<Record<AutoSection, string[]>> => {
  const am = s.autoMode;
  if (!am || typeof am !== 'object' || Array.isArray(am)) return {};
  const out: Partial<Record<AutoSection, string[]>> = {};
  for (const sec of AUTO_SECTIONS) {
    const v = (am as Record<string, unknown>)[sec];
    if (Array.isArray(v)) out[sec] = v.filter((x): x is string => typeof x === 'string');
  }
  return out;
};
let autoDefaults: Promise<Record<AutoSection, string[]>> | undefined;
/** The built-in rules, from `claude auto-mode defaults` (the CLI's own printout of them), read once. */
function autoModeDefaults(): Promise<Record<AutoSection, string[]>> {
  const empty = { allow: [], soft_deny: [], hard_deny: [], environment: [] };
  const exe = claudeExecutable();
  if (!exe || SNAPSHOT) return Promise.resolve(empty);
  return (autoDefaults ??= new Promise((res) => {
    execFile(exe, ['auto-mode', 'defaults'], { timeout: 30_000, windowsHide: true, maxBuffer: 8 << 20 }, (err, out) => {
      try {
        const j = JSON.parse(String(out)) as Record<string, unknown>;
        const arr = (k: string) => (Array.isArray(j[k]) ? (j[k] as unknown[]).filter((x): x is string => typeof x === 'string') : []);
        res({ allow: arr('allow'), soft_deny: arr('soft_deny'), hard_deny: arr('hard_deny'), environment: arr('environment') });
      } catch {
        autoDefaults = undefined;
        res(empty);
      }
    });
  }));
}
/** Who controls each section's built-in rules (the CLI's Se()). */
function autoBuiltins(L: Layers): Record<AutoSection, AutoBuiltin> {
  const by: [AutoSource, Partial<Record<AutoSection, string[]>>][] = [
    ['userSettings', autoLists(L.user)],
    ['policySettings', autoLists(L.policy)],
  ];
  const out = {} as Record<AutoSection, AutoBuiltin>;
  for (const sec of AUTO_SECTIONS) {
    const g = by.map(([source, lists]) => ({ source, values: lists[sec] ?? [] })).filter((x) => x.values.length > 0);
    if (!g.length) {
      out[sec] = { enabled: true, control: 'empty' };
      continue;
    }
    if (sec === 'environment') {
      const m = g.find((x) => x.values.includes(AUTO_DEFAULTS_TOKEN));
      out[sec] = m ? { enabled: true, control: 'otherSource', source: m.source } : { enabled: false, control: 'otherSource', source: g[0].source };
      continue;
    }
    const mine = by[0][1][sec] ?? [];
    const other = g.find((x) => x.source !== 'userSettings' && x.values.includes(AUTO_DEFAULTS_TOKEN));
    if (other) out[sec] = { enabled: true, control: 'otherSource', source: other.source };
    else if (mine.length) out[sec] = { enabled: mine.includes(AUTO_DEFAULTS_TOKEN), control: 'user' };
    else out[sec] = { enabled: false, control: 'otherSource', source: g[0].source };
  }
  return out;
}
handle('autoModeInfo', async (laneId: string): Promise<AutoModeInfo | undefined> => {
  const l = byId(laneId);
  if (!l) return undefined;
  const L = settingsLayers(l.meta.cwd);
  const entries: AutoEntry[] = [];
  for (const [source, s] of [
    ['userSettings', L.user],
    ['policySettings', L.policy],
  ] as const) {
    const lists = autoLists(s);
    for (const section of AUTO_SECTIONS)
      (lists[section] ?? []).forEach((text, index) => {
        if (text === AUTO_DEFAULTS_TOKEN) return;
        entries.push({ text, section, source, index, ...(section === 'environment' && text.startsWith('### ') && { structure: true }) });
      });
  }
  return { entries, builtins: autoBuiltins(L), defaults: await autoModeDefaults(), userEnv: autoLists(L.user).environment ?? [], editor: editorName() };
});
/** The CLI's per-entry checks (XNt) for a rule's lines. */
function autoCheck(section: AutoSection, text: string): string | undefined {
  if (text === AUTO_DEFAULTS_TOKEN) return `"${AUTO_DEFAULTS_TOKEN}" is reserved — it splices the built-in rules in and cannot be added as a rule.`;
  if (text.length > AUTO_MAX_CHARS) return `the rule is ${text.length} characters; the maximum is ${AUTO_MAX_CHARS}.`;
  const lines = text.split('\n');
  if (section === 'environment' && lines.some((x) => x.startsWith('### '))) return "'### ' lines are environment section headers (structure, not entries) and cannot be written here.";
  return autoCheckList(section, lines);
}
function autoCheckList(section: AutoSection, list: string[]): string | undefined {
  if (list.length > AUTO_MAX_ENTRIES) return `${section} has ${list.length} entries; the maximum is ${AUTO_MAX_ENTRIES}.`;
  for (const x of list) {
    if (x.trim() === '') return `${section} contains an empty entry.`;
    if (x.length > AUTO_MAX_CHARS) return `${section} contains an entry of ${x.length} characters; the maximum is ${AUTO_MAX_CHARS}.`;
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u0008\u000b-\u001f\u007f]/.test(x)) return `${section} contains an entry with a control character; entries must be single-line text.`;
    if (/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/.test(x)) return `${section} contains an entry with an invisible or bidirectional character; entries must be plainly renderable text.`;
  }
  return undefined;
}
/** Rewrite one autoMode section of the user settings file (the CLI's Qo()); the error text, or undefined. */
function autoWrite(section: AutoSection, change: (cur: string[]) => string[] | null | { refuse: string }): string | undefined {
  const file = userSettingsFile();
  let cur: Record<string, unknown>;
  try {
    const v = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as unknown) : {};
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('not an object');
    cur = v as Record<string, unknown>;
  } catch {
    return 'the settings file has a validation error or cannot be read, so its auto mode rules are not in effect; fix it (Claude Code names the problem at startup), then try again.';
  }
  const am = cur.autoMode;
  if (Array.isArray(am)) return 'the existing autoMode value in the settings file is an array — fix or remove it, then try again.';
  if (am !== undefined && (typeof am !== 'object' || am === null)) return 'the existing autoMode value in the settings file does not match the expected shape — fix or remove it, then try again.';
  const list = autoLists(cur)[section] ?? [];
  const next = change(list);
  if (next === null) return 'That rule changed on disk while the dialog was open — close and reopen /permissions, then try again.';
  if (!Array.isArray(next)) return next.refuse;
  const count = (xs: string[]) => xs.length - (xs.includes(AUTO_DEFAULTS_TOKEN) ? 1 : 0);
  if (count(next) > AUTO_MAX_ENTRIES && count(next) > count(list)) return `autoMode.${section} already has ${count(list)} entries; the maximum is ${AUTO_MAX_ENTRIES}.`;
  return editJson(file, { autoMode: { [section]: next } });
}
/** Drop environment headers that head nothing (the CLI's Ll()). */
const dropBareHeaders = (xs: string[]) => xs.filter((x, i) => !x.startsWith('### ') || (xs[i + 1] !== undefined && !xs[i + 1].startsWith('### ')));
handle('autoModeEdit', (laneId: string, op: AutoOp): string | undefined => {
  const l = byId(laneId);
  if (!l || !op || !AUTO_SECTIONS.includes(op.section)) return 'Invalid auto mode rule';
  const sec = op.section;
  if (op.op === 'toggle') {
    if (sec === 'environment') return 'The environment is a single replaceable document — write your own version to replace the built-in default, or delete your entries to restore it.';
    return autoWrite(sec, (cur) => {
      const rest = cur.filter((x) => x !== AUTO_DEFAULTS_TOKEN);
      if (op.enable) return [AUTO_DEFAULTS_TOKEN, ...rest];
      return rest.length ? rest : { refuse: 'An empty section cannot hold the off state — add a rule to this section first.' };
    });
  }
  if (op.op === 'delete')
    return autoWrite(sec, (cur) => {
      if (op.old === AUTO_DEFAULTS_TOKEN) return { refuse: `"${AUTO_DEFAULTS_TOKEN}" is splice plumbing, not a deletable rule.` };
      if (cur[op.index] !== op.old) return null;
      const next = [...cur.slice(0, op.index), ...cur.slice(op.index + 1)];
      return sec === 'environment' ? dropBareHeaders(next) : next;
    });
  const text = String(op.text ?? '').replace(/\r\n?/g, '\n').trim();
  const bad = autoCheck(sec, text);
  if (bad) return bad;
  if (op.op === 'update')
    return autoWrite(sec, (cur) => {
      if (op.old === AUTO_DEFAULTS_TOKEN) return { refuse: `"${AUTO_DEFAULTS_TOKEN}" is splice plumbing, not an editable rule.` };
      if (cur[op.index] !== op.old) return null;
      const next = [...cur];
      next[op.index] = text;
      return next;
    });
  if (sec === 'environment') return 'The environment is edited as a document — use Edit environment on the Auto mode tab.';
  const policyAllow = autoLists(readObj(policyFile())).allow ?? [];
  const allowReplaces = policyAllow.length > 0 && !policyAllow.includes(AUTO_DEFAULTS_TOKEN);
  return autoWrite(sec, (cur) => (cur.length === 0 && !(sec === 'allow' && allowReplaces) ? [AUTO_DEFAULTS_TOKEN, text] : [...cur, text]));
});
/** A fresh temp file the editor opens (the CLI writes its working copy the same way). */
function autoTempFile(text: string): string {
  const f = join(app.getPath('temp'), `claude-auto-mode-${Math.random().toString(16).slice(2, 10)}.md`);
  writeFileSync(f, text);
  return f;
}
/**
 * Edit environment: the document in the external editor, waiting for it to close, then saved as autoMode.environment
 * in the user settings. The CLI's problems (no change, invalid entries) come back for its 'Edit environment' box.
 */
handle('autoModeEnvEdit', async (laneId: string, draft: string[], expected: string[]): Promise<{ saved?: 'saved' | 'replaced'; problem?: string; draft?: string[]; canReopen?: boolean }> => {
  const l = byId(laneId);
  if (!l || !Array.isArray(draft) || !Array.isArray(expected)) return { problem: 'Invalid request', canReopen: false };
  if (DEMO || SNAPSHOT) return { problem: 'No changes detected — nothing was saved. If your editor opened in a separate window without waiting, configure it to wait (for example "code --wait"), then reopen.', draft, canReopen: true };
  let f: string;
  try {
    f = autoTempFile(draft.join('\n'));
  } catch (err) {
    return { problem: `could not write the file: ${err instanceof Error ? err.message : String(err)}`, draft, canReopen: true };
  }
  await new Promise<void>((res) => {
    const child = spawn(`${editorCommand()} "${f}"`, { shell: true, windowsHide: false, stdio: 'ignore' });
    child.on('error', () => res());
    child.on('exit', () => res());
  });
  let content: string;
  try {
    content = readFileSync(f, 'utf8').replace(/\r\n?/g, '\n');
  } catch {
    return { problem: 'the editor returned no content — reopen to try again.', draft, canReopen: true };
  } finally {
    try {
      rmSync(f, { force: true });
    } catch {
      /* temp file */
    }
  }
  const trimEnd = (t: string) => t.replace(/\n+$/, '');
  if (trimEnd(content) === trimEnd(draft.join('\n')))
    return { problem: 'No changes detected — nothing was saved. If your editor opened in a separate window without waiting, configure it to wait (for example "code --wait"), then reopen.', draft, canReopen: true };
  const entries = dropBareHeaders(content.split('\n').map((x) => x.trim()).filter((x) => x.length > 0));
  const bad = entries.length ? autoCheckList('environment', entries) : undefined;
  if (bad) return { problem: bad, draft: content.split('\n'), canReopen: true };
  const err = autoWrite('environment', (cur) => (cur.length !== expected.length || cur.some((x, i) => x !== expected[i]) ? { refuse: 'The environment changed since this screen loaded — reopen the tab to see the current entries.' } : entries));
  if (err) return { problem: err, draft: content.split('\n'), canReopen: false };
  return { saved: expected.length === 0 ? 'replaced' : 'saved' };
});
/** 'View in editor': the text in a temp file, opened without waiting. The line the dialog shows. */
handle('autoModeView', (laneId: string, text: string): string => {
  if (!byId(laneId) || typeof text !== 'string') return '';
  if (DEMO || SNAPSHOT) return 'opening the editor';
  let f: string;
  try {
    f = autoTempFile(text);
  } catch (err) {
    return `could not write the file: ${err instanceof Error ? err.message : String(err)}`;
  }
  const child = spawn(`${editorCommand()} "${f}"`, { shell: true, windowsHide: false, stdio: 'ignore', detached: true });
  child.on('error', () => {});
  child.unref();
  return `opening ${f}`;
});

// ---- /memory toggles: Auto-memory (autoMemoryEnabled) and, where Claude Code offers it, Auto-dream (autoDreamEnabled)
export type MemoryToggles = { autoMemory: boolean; autoMemoryLocked?: string; dream?: boolean };
handle('memoryToggles', (laneId: string): MemoryToggles | undefined => {
  const l = byId(laneId);
  if (!l) return undefined;
  const L = settingsLayers(l.meta.cwd);
  const ev = process.env.CLAUDE_CODE_DISABLE_AUTO_MEMORY;
  const off = envOn(ev) || envOn(process.env.CLAUDE_CODE_SIMPLE);
  const forced = !off && envOff(ev);
  const autoMemory = off ? false : forced ? true : L.merged.autoMemoryEnabled !== false;
  const plover = cachedFlag(L.global, 'tengu_onyx_plover', null) as { enabled?: boolean; available?: boolean } | null;
  const dreamOffered = plover?.enabled === true || plover?.available === true;
  return {
    autoMemory,
    ...((off || forced) && { autoMemoryLocked: autoMemory ? 'on' : 'off' }),
    ...(dreamOffered && { dream: typeof L.merged.autoDreamEnabled === 'boolean' ? L.merged.autoDreamEnabled : plover?.enabled === true }),
  };
});
handle('setMemoryToggle', (laneId: string, key: 'autoMemory' | 'autoDream', on: boolean): string | undefined => {
  if (!byId(laneId) || typeof on !== 'boolean') return 'Unknown session';
  if (key === 'autoMemory') return editJson(userSettingsFile(), { autoMemoryEnabled: on });
  if (key === 'autoDream') return editJson(userSettingsFile(), { autoDreamEnabled: on });
  return 'Unknown toggle';
});
