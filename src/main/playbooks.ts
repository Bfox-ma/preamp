// Reads Claude Code's skills and custom commands for the agents that do not know them (src/core/playbooks.ts): yours
// (~/.claude) and the session folder's (.claude). The project's win a name both have, as in Claude Code. Read-only, and
// read again at most every 30 s per folder.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parsePlaybook, type Playbook } from '../core/playbooks';

const MAX_BYTES = 200_000;
const held = new Map<string, { at: number; list: Playbook[] }>();

function read(file: string, name: string, dir?: string): Playbook | undefined {
  try {
    if (statSync(file).size > MAX_BYTES) return undefined;
    return parsePlaybook(name, readFileSync(file, 'utf8'), dir);
  } catch {
    return undefined; // no such file
  }
}
function names(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

export function playbooksFor(cwd: string): Playbook[] {
  const h = held.get(cwd);
  if (h && Date.now() - h.at < 30_000) return h.list;
  const out = new Map<string, Playbook>();
  for (const base of [join(homedir(), '.claude'), join(cwd, '.claude')]) {
    for (const f of names(join(base, 'commands'))) {
      const p = f.toLowerCase().endsWith('.md') ? read(join(base, 'commands', f), f.slice(0, -3)) : undefined;
      if (p) out.set(p.name.toLowerCase(), p);
    }
    for (const f of names(join(base, 'skills'))) {
      const dir = join(base, 'skills', f);
      const p = read(join(dir, 'SKILL.md'), f, dir);
      if (p) out.set(p.name.toLowerCase(), p);
    }
  }
  const list = [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
  held.set(cwd, { at: Date.now(), list });
  return list;
}
