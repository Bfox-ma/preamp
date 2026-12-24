/** Hidden characters in a project's instructions, and workspace trust (the folder trust note). */
import { DEV, gitRun, type Lane, lanes, push, type TrustNote } from './index';
import type { TrustWarning } from './wire';
import { app } from 'electron';
import { join, resolve } from 'node:path';
import { readdir, readFile, stat } from 'node:fs/promises';
import { readFileSync } from 'node:fs';

// ---------------------------------------------------------------- hidden characters in instructions

// Zero-width, bidi overrides/isolates, word joiners, BOM-in-text and Unicode tag characters can hide
// instructions from a human reader while the model still reads them.
const HIDDEN_CHARS = /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]|\uDB40[\uDC00-\uDC7F]/g;
const KIND: [RegExp, string][] = [
  [/[\u200B-\u200D\u2060-\u2064\uFEFF]/, 'zero-width'],
  [/[\u200E\u200F\u202A-\u202E\u2066-\u2069]/, 'direction override'],
  [/\uDB40[\uDC00-\uDC7F]/, 'tag characters'],
];
const trustCache = new Map<string, { mtime: number; w?: TrustWarning }>();
async function filesToCheck(root: string): Promise<string[]> {
  const home = app.getPath('home');
  const out = [
    join(root, 'CLAUDE.md'),
    join(root, 'CLAUDE.local.md'),
    join(root, '.claude', 'CLAUDE.md'),
    join(root, '.claude', 'settings.json'),
    join(root, '.claude', 'settings.local.json'),
    join(DEV, 'CLAUDE.md'),
    join(home, '.claude', 'CLAUDE.md'),
  ];
  const walk = async (dir: string, depth: number) => {
    if (depth > 3 || out.length > 300) return;
    let items;
    try {
      items = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const d of items) {
      const p = join(dir, d.name);
      if (d.isDirectory()) await walk(p, depth + 1);
      else if (d.name.endsWith('.md')) out.push(p);
    }
  };
  for (const base of [join(root, '.claude'), join(home, '.claude')]) {
    for (const sub of ['skills', 'agents', 'commands']) await walk(join(base, sub), 0);
  }
  return [...new Set(out)];
}
export async function scanTrust(l: Lane) {
  const found: TrustWarning[] = [];
  for (const f of await filesToCheck(l.meta.root)) {
    let mtime = 0;
    try {
      mtime = (await stat(f)).mtimeMs;
    } catch {
      continue;
    }
    let hit = trustCache.get(f);
    if (!hit || hit.mtime !== mtime) {
      const text = await readFile(f, 'utf8').catch(() => '');
      const all = text.match(HIDDEN_CHARS) ?? [];
      // A single BOM at the very start of a file is normal; don't flag it.
      const count = all.length - (text.startsWith('\uFEFF') ? 1 : 0);
      hit = { mtime, w: count > 0 ? { file: f, count, kinds: KIND.filter(([re]) => re.test(text.slice(text.startsWith('\uFEFF') ? 1 : 0))).map(([, k]) => k) } : undefined };
      trustCache.set(f, hit);
    }
    if (hit.w) found.push(hit.w);
  }
  if (JSON.stringify(found) !== JSON.stringify(l.trust)) {
    l.trust = found;
    push();
  }
}

// ---- workspace trust (the CLI asks once per folder; SDK sessions skip that, so project rules apply at once)
export const trustedFile = () => join(app.getPath('userData'), 'trusted-folders.json');
let trustedDirs: Set<string> | undefined;
export const trusted = (): Set<string> => {
  if (!trustedDirs) {
    try {
      trustedDirs = new Set((JSON.parse(readFileSync(trustedFile(), 'utf8')) as string[]).map((d) => d.toLowerCase()));
    } catch {
      trustedDirs = new Set();
    }
  }
  return trustedDirs;
};
export const normDir = (d: string) => resolve(d).replace(/[\\/]+$/, '').toLowerCase();

/**
 * A trust note when the folder is a git repo with commits, none of them yours (by your git user.email or
 * user.name), that you have not approved, and its project settings allow tools, run hooks or add MCP servers.
 */
async function trustNoteFor(dir: string): Promise<TrustNote | undefined> {
  const d = normDir(dir);
  if (trusted().has(d)) return undefined;
  const git = (args: string[]) => gitRun(dir, args).then((x) => x.trim(), () => '');
  if (!(await git(['rev-parse', '--show-toplevel']))) return undefined;
  if (!(await git(['rev-parse', '--verify', '-q', 'HEAD']))) return undefined; // a new repo: yours
  const [email, name] = await Promise.all([git(['config', 'user.email']), git(['config', 'user.name'])]);
  for (const who of [email, name].filter(Boolean)) {
    if (await git(['log', '--all', '-1', '--format=%H', '--fixed-strings', `--author=${who}`])) return undefined;
  }
  const note: TrustNote = { dir, allow: [], hooks: [], mcp: [], files: [] };
  for (const f of [join(dir, '.claude', 'settings.json'), join(dir, '.claude', 'settings.local.json')]) {
    let j: { permissions?: { allow?: unknown }; hooks?: Record<string, { hooks?: { command?: string }[] }[]> };
    try {
      j = JSON.parse(await readFile(f, 'utf8'));
    } catch {
      continue;
    }
    let used = false;
    if (Array.isArray(j.permissions?.allow)) for (const r of j.permissions.allow) if (typeof r === 'string') (note.allow.push(r), (used = true));
    for (const [ev, groups] of Object.entries(j.hooks ?? {})) {
      for (const g of Array.isArray(groups) ? groups : []) for (const h of g?.hooks ?? []) if (h?.command) (note.hooks.push(`${ev}: ${h.command}`), (used = true));
    }
    if (used) note.files.push(f);
  }
  try {
    const servers = Object.keys((JSON.parse(await readFile(join(dir, '.mcp.json'), 'utf8')) as { mcpServers?: object }).mcpServers ?? {});
    if (servers.length) {
      note.mcp.push(...servers);
      note.files.push(join(dir, '.mcp.json'));
    }
  } catch {
    /* none */
  }
  return note.allow.length || note.hooks.length || note.mcp.length ? note : undefined;
}
export async function checkTrust(l: Lane) {
  const note = await trustNoteFor(l.meta.cwd).catch(() => undefined);
  // Only before the first turn, as the CLI's dialog: a session that already ran keeps going.
  if (!note || l.session.state.entries.length || l.session.state.sessionId || !lanes.includes(l)) return;
  l.trustNote = note;
  push();
}
