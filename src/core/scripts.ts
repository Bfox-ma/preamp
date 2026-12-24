// The Scripts unit in Details (docs/systems/sessions-and-panes.md, Details): what a project can run, from its
// package.json, Makefile and pyproject.toml. Pure; main reads the files (src/main/ipc-git.ts).

export type ProjectScript = {
  id: string;
  name: string;
  /** What is typed in the Terminal tab ('npm run dev'). */
  cmd: string;
  /** What the script itself runs, where the file says. */
  body?: string;
};
/** The files read, by name; lock files only need to be there. */
export type ScriptFiles = { packageJson?: string; makefile?: string; pyproject?: string; names: readonly string[] };

const FIRST = ['dev', 'start', 'build', 'test', 'typecheck', 'check', 'lint', 'format'];
/** A name is typed into a shell: one with a space, a quote or anything a shell reads is left out. */
const SAFE = /^[A-Za-z0-9_][\w:./-]*$/;

/** The package manager the lock file names. */
export function runnerOf(names: readonly string[]): string {
  const has = (n: string) => names.includes(n);
  return has('pnpm-lock.yaml') ? 'pnpm' : has('yarn.lock') ? 'yarn' : has('bun.lockb') || has('bun.lock') ? 'bun run' : 'npm run';
}

function packageScripts(text: string, names: readonly string[]): ProjectScript[] {
  let scripts: unknown;
  try {
    scripts = (JSON.parse(text.replace(/^\uFEFF/, '')) as { scripts?: unknown } | null)?.scripts;
  } catch {
    return [];
  }
  if (!scripts || typeof scripts !== 'object' || Array.isArray(scripts)) return [];
  const run = runnerOf(names);
  return Object.entries(scripts)
    .filter((e): e is [string, string] => typeof e[1] === 'string' && SAFE.test(e[0]))
    .map(([name, body]) => ({ id: `package:${name}`, name, cmd: `${run} ${name}`, body }));
}

function makeTargets(text: string): ProjectScript[] {
  const names = new Set([...text.matchAll(/^([a-zA-Z0-9_-]+):(?!=)/gm)].map((m) => m[1]).filter((n) => SAFE.test(n)));
  return [...names].map((name) => ({ id: `make:${name}`, name, cmd: `make ${name}` }));
}

/** `name = "..."` lines under [tool.poe.tasks], and [tool.poe.tasks.name] tables. */
function poeTasks(text: string): ProjectScript[] {
  const found = new Map<string, string | undefined>();
  let inTasks = false;
  for (const line of text.split(/\r?\n/)) {
    const head = /^\s*\[+\s*([^\]]+?)\s*\]+/.exec(line);
    if (head) {
      inTasks = head[1] === 'tool.poe.tasks';
      const own = /^tool\.poe\.tasks\.(?:"([^"]+)"|([\w-]+))/.exec(head[1]);
      if (own) found.set(own[1] ?? own[2], found.get(own[1] ?? own[2]));
      continue;
    }
    const kv = inTasks && /^\s*(?:"([^"]+)"|([\w-]+))\s*=\s*(.*)$/.exec(line);
    if (kv) found.set(kv[1] ?? kv[2], /^(["'])(.*)\1\s*(?:#.*)?$/.exec(kv[3])?.[2]);
  }
  return [...found].filter(([n]) => SAFE.test(n)).map(([name, body]) => ({ id: `poe:${name}`, name, cmd: `poe ${name}`, ...(body && { body }) }));
}

/** Everything the project can run: the usual names first, in FIRST's order, then by name. */
export function projectScripts(f: ScriptFiles): ProjectScript[] {
  const all = [...(f.packageJson ? packageScripts(f.packageJson, f.names) : []), ...(f.makefile ? makeTargets(f.makefile) : []), ...(f.pyproject ? poeTasks(f.pyproject) : [])];
  const rank = (n: string) => (FIRST.includes(n) ? FIRST.indexOf(n) : FIRST.length);
  return all.sort((a, b) => rank(a.name) - rank(b.name) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/** The command for a terminal that starts in `cwd`: a session in the folder above its project goes there first. */
export const inFolder = (cmd: string, cwd: string, root: string): string => {
  const flat = (p: string) => p.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
  return flat(cwd) === flat(root) ? cmd : `cd '${root.replace(/'/g, "''")}'; ${cmd}`;
};
