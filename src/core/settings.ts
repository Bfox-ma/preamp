/** Claude Code's settings layers as a session reads them: the start model, mode and effort, the CLI to run, expected plugins and hooks. */
import { type PermissionMode } from '@anthropic-ai/claude-agent-sdk';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const readJson = (f: string): Record<string, unknown> | undefined => {
  try {
    return existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')) as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
};
/** What your settings say for one key, the most specific layer first; undefined when none names it. */
export function ownSetting(cwd: string, key: string): unknown {
  const home = process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude');
  const layers = [join(cwd, '.claude', 'settings.local.json'), join(cwd, '.claude', 'settings.json'), join(home, 'settings.json')].map(readJson);
  return layers.find((l) => l?.[key] !== undefined)?.[key];
}
/** The model the settings layers pick for new sessions (the most specific 'model'), undefined for none. */
export function settingsModel(cwd: string): string | undefined {
  const home = process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude');
  const layers = [join(cwd, '.claude', 'settings.local.json'), join(cwd, '.claude', 'settings.json'), join(home, 'settings.json')].map(readJson);
  const m = layers.find((l) => typeof l?.model === 'string')?.model;
  return typeof m === 'string' && m.trim() ? m : undefined;
}
/**
 * The mode a new session starts in: `permissions.defaultMode` from the settings layers, as the terminal reads it;
 * without one, auto (the user's choice for this app, 2026-11-17; the CLI's own fallback is 'default').
 */
export function settingsMode(cwd: string): PermissionMode {
  const home = process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude');
  const layers = [join(cwd, '.claude', 'settings.local.json'), join(cwd, '.claude', 'settings.json'), join(home, 'settings.json')].map(readJson);
  const m = layers.map((l) => (l?.permissions as { defaultMode?: unknown } | undefined)?.defaultMode).find((x) => typeof x === 'string');
  return m === 'default' || m === 'acceptEdits' || m === 'plan' || m === 'auto' || m === 'dontAsk' || m === 'bypassPermissions' ? m : 'auto';
}
/**
 * The effort Claude Code uses for a model when nothing picks one: CLAUDE_CODE_EFFORT_LEVEL, else the most
 * specific settings layer's modelSettings[<model family>].effortLevel, else its effortLevel.
 */
export function settingsEffort(cwd: string, model: string): string | undefined {
  const env = process.env.CLAUDE_CODE_EFFORT_LEVEL?.trim();
  if (env) return env;
  const home = process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude');
  const layers = [join(cwd, '.claude', 'settings.local.json'), join(cwd, '.claude', 'settings.json'), join(home, 'settings.json')].map(readJson);
  const bare = (x: string) => x.toLowerCase().replace(/\[1m\]$/, '');
  let m = bare(model);
  if (!m || m === 'default') m = bare(String(layers.find((l) => typeof l?.model === 'string')?.model ?? ''));
  for (const l of layers) {
    const ms = l?.modelSettings as Record<string, { effortLevel?: string }> | undefined;
    if (ms && m) {
      // The longest key the model id starts with ('claude-opus-5' for 'claude-opus-5-5'), or one naming the alias.
      const keys = Object.keys(ms).filter((k) => ms[k]?.effortLevel && (m.startsWith(k.toLowerCase()) || (!m.includes('-') && k.toLowerCase().includes(m))));
      const key = keys.sort((a, b) => b.length - a.length)[0];
      if (key) return ms[key].effortLevel;
    }
    if (typeof l?.effortLevel === 'string') return l.effortLevel;
  }
  return undefined;
}

/**
 * The user's installed Claude Code (the native build his terminal auto-updates), so sessions run the same
 * version as the CLI; undefined means the SDK's bundled CLI. QUILL_BUNDLED_CLI=1 forces the bundled one.
 */
export function claudeExecutable(): string | undefined {
  if (process.env.QUILL_BUNDLED_CLI) return undefined;
  const p = join(homedir(), '.local', 'bin', process.platform === 'win32' ? 'claude.exe' : 'claude');
  return existsSync(p) ? p : undefined;
}

export const MANAGED_SETTINGS =
  process.platform === 'win32'
    ? 'C:\\Program Files\\ClaudeCode\\managed-settings.json'
    : process.platform === 'darwin'
      ? '/Library/Application Support/ClaudeCode/managed-settings.json'
      : '/etc/claude-code/managed-settings.json';

/** Plugins the settings layers turn on (enabledPlugins, later layers win): 'my-plugin@org-tools'. */
export function expectedPlugins(cwd: string): string[] {
  const home = process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude');
  const layers = [join(home, 'settings.json'), join(cwd, '.claude', 'settings.json'), join(cwd, '.claude', 'settings.local.json'), join(home, 'remote-settings.json'), MANAGED_SETTINGS];
  const on = new Map<string, boolean>();
  for (const f of layers) {
    const ep = readJson(f)?.enabledPlugins;
    if (ep && typeof ep === 'object') for (const [k, v] of Object.entries(ep as Record<string, unknown>)) on.set(k, v === true);
  }
  return [...on].filter(([, v]) => v).map(([k]) => k);
}

/** Hook events the user's own settings configure (they should appear in Claude Code's hook listing). */
export function userHookEvents(): string[] {
  const home = process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude');
  const h = readJson(join(home, 'settings.json'))?.hooks;
  return h && typeof h === 'object' ? Object.keys(h as object) : [];
}
