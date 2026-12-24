// The MCP servers a Codex or Antigravity session has, read from the agent's own config files (names and on / off only;
// commands, urls, env and headers can hold secrets and are never kept). Read-only: the app lists them in /mcp and
// Details, and changes are made in the files. Nothing here says a server runs: 'configured' is all a file can tell.
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { WALK_SERVER } from './tools.js';
import type { McpServer } from './state.js';

export type McpFile = { path: string; scope: 'user' | 'project' };

const codexHome = () => process.env.CODEX_HOME || join(homedir(), '.codex');
export const codexMcpFiles = (cwd: string): McpFile[] => [
  { path: join(codexHome(), 'config.toml'), scope: 'user' },
  { path: join(cwd, '.codex', 'config.toml'), scope: 'project' },
];
/** agy's own is ~/.gemini/config/mcp_config.json; the others are where earlier versions and Gemini CLI keep them. */
export const agyMcpFiles = (cwd: string): McpFile[] => [
  { path: join(homedir(), '.gemini', 'settings.json'), scope: 'user' },
  { path: join(homedir(), '.gemini', 'antigravity', 'mcp_config.json'), scope: 'user' },
  { path: join(homedir(), '.gemini', 'config', 'mcp_config.json'), scope: 'user' },
  { path: join(cwd, '.gemini', 'settings.json'), scope: 'project' },
];

/** A dotted TOML key in its parts: mcp_servers."my.server".env */
function keyParts(key: string): string[] {
  const out: string[] = [];
  const re = /\s*(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|([\w-]+))\s*(\.|$)/y;
  while (re.lastIndex < key.length) {
    const m = re.exec(key);
    if (!m) return [];
    out.push(m[1] !== undefined ? m[1].replace(/\\(["\\])/g, '$1') : (m[2] ?? m[3]));
    if (!m[4]) break;
  }
  return out;
}
/** A line without its comment and with its strings emptied, so brackets and words inside them do not count. */
const bare = (line: string) => line.replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, '""').replace(/#.*$/, '');

/** The [mcp_servers.<name>] tables of a Codex config.toml. A small reader for this one table, not a TOML parser: what it
 *  cannot read it passes over. The app's own bridge is left out. */
export function parseCodexMcp(toml: string): McpServer[] {
  const on = new Map<string, boolean>();
  let table: string[] = [];
  let multi: string | undefined;
  for (const raw of toml.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    // Inside a multi-line string: nothing counts until it closes.
    if (multi) {
      if (raw.includes(multi)) multi = undefined;
      continue;
    }
    for (const q of ['"""', "'''"]) if (raw.split(q).length % 2 === 0) multi = q;
    const line = raw.trim();
    const head = /^\[(?!\[)(.+?)\]\s*(?:#.*)?$/.exec(line);
    if (head) {
      table = keyParts(head[1].trim());
      if (table[0] === 'mcp_servers' && table[1] !== undefined && !on.has(table[1])) on.set(table[1], true);
      continue;
    }
    if (line.startsWith('[')) {
      table = [];
      continue;
    }
    const eq = /^((?:"(?:[^"\\]|\\.)*"|'[^']*'|[^"'=#])+)=(.*)$/.exec(line);
    if (!eq) continue;
    const key = [...table, ...keyParts(eq[1].trim())];
    if (key[0] !== 'mcp_servers' || key[1] === undefined) continue;
    const value = bare(eq[2]).trim();
    if (!on.has(key[1])) on.set(key[1], true);
    // enabled = false in its table, or in an inline one: name = { command = "x", enabled = false }
    if ((key.length === 3 && key[2] === 'enabled' && value === 'false') || (key.length === 2 && /[{,]\s*enabled\s*=\s*false\b/.test(value))) on.set(key[1], false);
  }
  return [...on].filter(([name]) => name !== WALK_SERVER).map(([name, yes]) => ({ name, status: yes ? 'configured' : 'disabled' }));
}

/** JSON as these agents accept it: comments, trailing commas and a byte order mark dropped (never inside strings). */
const plainJson = (text: string) =>
  text
    .replace(/^\uFEFF/, '')
    .replace(/("(?:[^"\\]|\\.)*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_, s?: string) => s ?? '')
    .replace(/("(?:[^"\\]|\\.)*")|,(?=\s*[}\]])/g, (_, s?: string) => s ?? '');

/** The mcpServers of an Antigravity (or Gemini CLI) config; nothing for a file that does not read as JSON. */
export function parseAgyMcp(json: string): McpServer[] {
  let servers: unknown;
  try {
    servers = (JSON.parse(plainJson(json)) as { mcpServers?: unknown } | null)?.mcpServers;
  } catch {
    return [];
  }
  if (!servers || typeof servers !== 'object' || Array.isArray(servers)) return [];
  return Object.entries(servers as Record<string, { disabled?: unknown } | null>)
    .filter(([name]) => name !== WALK_SERVER)
    .map(([name, v]) => ({ name, status: v?.disabled === true ? 'disabled' : 'configured' }));
}

/** The servers of these files, a later file's entry replacing an earlier one's of the same name. Missing files are skipped. */
export async function readMcp(files: McpFile[], parse: (text: string) => McpServer[]): Promise<McpServer[]> {
  const texts = await Promise.all(files.map((f) => readFile(f.path, 'utf8').catch(() => '')));
  const out = new Map<string, McpServer>();
  texts.forEach((t, i) => {
    for (const m of t ? parse(t) : []) out.set(m.name, { ...m, scope: files[i].scope, file: files[i].path });
  });
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}
