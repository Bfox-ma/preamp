/** The instruction files each agent reads, for /memory and Details' Edit memory (docs/systems/accounts-and-limits.md). */
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { CLAUDE_MEMORY, type EngineKind } from './engine.js';

export type MemoryFile = { path: string; label: string };
export type MemoryDirs = { /** ~/.claude or CLAUDE_CONFIG_DIR */ claude: string; /** ~/.codex or CODEX_HOME */ codex: string; /** ~/.gemini */ gemini: string };

/** The instruction files at a project's root that say the agent has memory there. */
export const MEMORY_NAMES: Record<EngineKind, readonly string[]> = {
  claude: ['CLAUDE.md'],
  codex: ['AGENTS.md', 'AGENTS.override.md'],
  antigravity: ['GEMINI.md', 'AGENTS.md'],
};
const USER_MEMORY = 'User memory';

const MAX_UP = 12;
/** The folder and those above it, nearest first. */
function upFrom(cwd: string): string[] {
  const out = [resolve(cwd)];
  while (out.length < MAX_UP) {
    const up = dirname(out[out.length - 1]);
    if (up === out[out.length - 1]) break;
    out.push(up);
  }
  return out;
}
/** Codex and Antigravity look from the folder up to the repository's root, and in the folder only when there is none. */
function upToRepo(cwd: string, isRepo: (dir: string) => boolean): string[] {
  const all = upFrom(cwd);
  const root = all.findIndex(isRepo);
  return all.slice(0, root < 0 ? 1 : root + 1);
}

/** Every instruction file a session on this engine could load, before checking which exist. */
export function memoryFilesFor(engine: EngineKind, cwd: string, dirs: MemoryDirs, isRepo: (dir: string) => boolean = (d) => existsSync(join(d, '.git'))): MemoryFile[] {
  const out: MemoryFile[] = [];
  const add = (path: string, label: string) => {
    if (!out.some((x) => x.path.toLowerCase() === path.toLowerCase())) out.push({ path, label });
  };
  const project = (i: number, d: string) => (i === 0 ? 'Project memory' : `Project memory (${d})`);
  if (engine === 'claude') {
    // As the CLI's /memory lists them.
    add(join(dirs.claude, 'CLAUDE.md'), USER_MEMORY);
    upFrom(cwd).forEach((d, i) => {
      add(join(d, 'CLAUDE.md'), project(i, d));
      add(join(d, '.claude', 'CLAUDE.md'), project(i, d));
      if (i === 0) add(join(d, 'CLAUDE.local.md'), 'Project memory (local)');
    });
    // Auto memory: ~/.claude/projects/<folder with every non-alphanumeric as '-'>/memory/MEMORY.md
    add(join(dirs.claude, 'projects', resolve(cwd).replace(/[^A-Za-z0-9]/g, '-'), 'memory', 'MEMORY.md'), 'Auto memory');
    return out;
  }
  const folders = upToRepo(cwd, isRepo);
  if (engine === 'codex') {
    add(join(dirs.codex, 'AGENTS.md'), USER_MEMORY);
    add(join(dirs.codex, 'AGENTS.override.md'), 'User memory (override)');
    folders.forEach((d, i) => {
      add(join(d, 'AGENTS.override.md'), i === 0 ? 'Project memory (override)' : `Project memory (override, ${d})`);
      add(join(d, 'AGENTS.md'), project(i, d));
    });
  } else {
    add(join(dirs.gemini, 'GEMINI.md'), USER_MEMORY);
    add(join(dirs.gemini, 'config', 'AGENTS.md'), 'User memory (AGENTS.md)');
    folders.forEach((d, i) => {
      add(join(d, 'GEMINI.md'), project(i, d));
      add(join(d, '.gemini', 'GEMINI.md'), project(i, d));
      add(join(d, 'AGENTS.md'), project(i, d));
    });
  }
  // The project's CLAUDE.md is worth having at hand, but the agent does not load it by itself.
  for (const d of folders) add(join(d, 'CLAUDE.md'), CLAUDE_MEMORY);
  return out;
}
