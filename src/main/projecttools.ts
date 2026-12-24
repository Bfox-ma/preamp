// Project tools for agents (docs/systems/projects.md): recall (search what the project has done: commits and
// past conversations) and the code map (every tracked file's one-line purpose and exports, kept in
// .claude/map.md and rebuilt when HEAD moves). Plain Node, no Electron.
import { appendFileSync, createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { dirname, join, posix, resolve } from 'node:path';

const BIG = 64 * 1024;

export type RecallSource = {
  commits: string[];
  conversations: { title: string; at: number; file?: string }[];
};

/** Words of the query (3+ letters), lowercase. */
const wordsOf = (q: string) =>
  q
    .toLowerCase()
    .split(/[^a-z0-9_.-]+/)
    .filter((w) => w.length >= 3);
const hits = (text: string, words: string[]) => {
  const t = text.toLowerCase();
  return words.filter((w) => t.includes(w)).length;
};
const snip = (text: string, words: string[], n = 220) => {
  const t = text.replace(/\s+/g, ' ');
  const i = Math.max(
    0,
    ...words
      .map((w) => t.toLowerCase().indexOf(w))
      .filter((x) => x >= 0)
      .slice(0, 1),
  );
  const from = Math.max(0, i - 60);
  return `${from ? '…' : ''}${t.slice(from, from + n)}${from + n < t.length ? '…' : ''}`;
};

/** The user's prompts and Claude's replies in one transcript that mention the words (lines over 64 KB skipped). */
async function grepTranscript(file: string, words: string[], max: number, need: number): Promise<{ who: string; text: string; at?: string }[]> {
  const out: { who: string; text: string; at?: string; score: number }[] = [];
  const rl = createInterface({ input: createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of rl) {
    if (line.length > BIG || (!line.includes('"type":"user"') && !line.includes('"type":"assistant"'))) continue;
    if (!words.some((w) => line.toLowerCase().includes(w))) continue;
    try {
      const j = JSON.parse(line) as { type?: string; timestamp?: string; message?: { content?: unknown } };
      const c = j.message?.content;
      const text =
        typeof c === 'string'
          ? c
          : Array.isArray(c)
            ? c
                .map((b) => (b && typeof b === 'object' && (b as { type?: string }).type === 'text' ? String((b as { text?: string }).text ?? '') : ''))
                .join(' ')
            : '';
      if (!text.trim() || text.startsWith('<')) continue;
      const score = hits(text, words);
      if (score >= need) out.push({ who: j.type === 'user' ? 'user' : 'claude', text, at: j.timestamp, score });
    } catch {
      /* partial line */
    }
  }
  return out
    .sort((a, b) => b.score - a.score)
    .slice(0, max)
    .map(({ who, text, at }) => ({ who, text, at }));
}

/** recall: the best matches across what the project has done, newest first within a tie, as text for the agent. */
export async function recall(q: string, src: RecallSource): Promise<string> {
  const words = wordsOf(q);
  if (!words.length) return 'Ask with a few words (3+ letters), like "tuner dial hover" or "why no header".';
  const lines: string[] = [];
  const commits = src.commits.filter((c) => hits(c, words)).slice(0, 10);
  if (commits.length) lines.push('Commits:', ...commits.map((c) => `- ${c}`), '');
  // Conversations: titles first, then the words inside the newest 60 transcripts.
  // A conversation counts when its title or one message has most of the words (all of them for one or two).
  const need = words.length <= 2 ? words.length : Math.ceil(words.length * 0.6);
  const convs = src.conversations.slice(0, 60);
  const found: string[] = [];
  for (const c of convs) {
    if (found.length >= 6) break;
    const inTitle = hits(c.title, words) >= need;
    const inside = c.file && existsSync(c.file) ? await grepTranscript(c.file, words, 2, need).catch(() => []) : [];
    if (!inTitle && !inside.length) continue;
    found.push(
      `- "${c.title || 'Untitled'}" (${new Date(c.at).toISOString().slice(0, 10)})${inside.map((m) => `\n    ${m.who}: ${snip(m.text, words)}`).join('')}`,
    );
  }
  if (found.length) lines.push('Past conversations:', ...found, '');
  return lines.length ? lines.join('\n').trim() : `Nothing in this project's history mentions ${words.join(', ')}.`;
}

// ---- the code map

const SKIP = /(^|\/)(node_modules|out|dist|build|\.git|\.claude|coverage|vendor)\//;
const CODE = /\.(ts|tsx|js|jsx|mjs|cjs|py|rs|go|cs|java|kt|swift|rb|php|vue|svelte|css|scss|sql)$/i;
/** A tracked file the code map covers (source, outside build output and vendored folders). */
export const isMapped = (f: string) => CODE.test(f) && !SKIP.test(`/${f}`);

/** Comment lines that say nothing about what a file is for: licenses, lint and type-checker directives, markers. */
const JUNK =
  /^(copyright|\(c\)|©|license|licensed|spdx|eslint|prettier|@ts-|ts-(no)?check|noqa|type:\s*ignore|pylint|mypy|flake8|-\*-|coding[:=]|vim:|todo\b|fixme\b|xxx\b|hack\b|@flow|@format|@jsx|istanbul|c8 |global |jshint|biome-ignore|#?\s*(end)?region\b)/i;
const junkLine = (t: string) => JUNK.test(t) || (t.match(/[A-Za-z]/g) ?? []).length < 3;

/** The file's own description: the first real line of the first comment or docstring, if it comes before any code
 *  (directives and imports may come first). Above the imports it always counts; below them only when a blank line
 *  parts it from the code after it, since a comment sitting on a declaration describes that declaration. */
function headerComment(text: string, name: string): string {
  const lines = text.split(/\r?\n/, 400);
  let inImport = false;
  let imported = false;
  for (let i = 0; i < lines.length; i++) {
    const x = lines[i].trim();
    if (inImport) {
      // A multi-line import ends at its "from '...'" (ts / js) or its closing parenthesis (Python).
      if (/\bfrom\s+['"]|^\)/.test(x) || /\)\s*$/.test(x)) inImport = false;
      continue;
    }
    if (!x || /^(\/\/\/|#!|'use |"use |@charset)/.test(x)) continue;
    if (/^(import\b|from\s+\S+\s+import\b|export\s+(\*|\{[^}]*\})\s+from\b|(const|let|var)\s+\w+\s*=\s*require\()/.test(x)) {
      imported = true;
      const jsOpen = /^import\b/.test(x) && !/\bfrom\s+['"]|^import\s+['"]/.test(x) && !/^import\s+[\w., ]+$/.test(x);
      if (jsOpen || /^from\s.+import\s*\($/.test(x)) inImport = true;
      continue;
    }
    const m = /^(\/\/+|#+|\/\*\*?|"""|''')/.exec(x);
    if (!m) return ''; // code before any description
    // The whole comment block: a /* */ or docstring to its close, or a run of line comments.
    let j = i;
    const quote = m[1] === '"""' || m[1] === "'''" ? m[1] : '';
    if (m[1].startsWith('/*')) while (j < lines.length - 1 && !lines[j].includes('*/')) j++;
    else if (quote) {
      if (!x.slice(3).includes(quote)) {
        j++;
        while (j < lines.length - 1 && !lines[j].includes(quote)) j++;
      }
    } else while (j + 1 < lines.length && /^\s*(\/\/|#)/.test(lines[j + 1])) j++;
    if (imported && j + 1 < lines.length && lines[j + 1].trim()) return '';
    for (const l of lines.slice(i, j + 1)) {
      const t = l
        .trim()
        .replace(/^(\/\/+|\/\*+|\*\/?|#+|"""|''')\s?/, '')
        .replace(/(\*\/|"""|''')\s*$/, '')
        .replace(/^[-*=#\s]+/, '')
        .trim();
      if (t && !junkLine(t) && t.toLowerCase() !== name) return t;
    }
    i = j; // a block of only junk (a license): look at what follows
  }
  return '';
}

/** One line of what a file is: its first real comment (or docstring) line, and up to six names it exports. */
function describe(root: string, rel: string, written?: string, given?: string): string {
  let text = given ?? '';
  if (given === undefined)
    try {
      text = readFileSync(join(root, rel), 'utf8').slice(0, 20_000);
    } catch {
      return '';
    }
  const first = headerComment(text, posix.basename(rel).toLowerCase());
  const purpose = (first || written || '').slice(0, 140);
  const names = (
    /\.py$/i.test(rel)
      ? [...text.matchAll(/^(?:async\s+)?(?:def|class)\s+([A-Za-z]\w*)/gm)]
      : [...text.matchAll(/^export\s+(?:default\s+)?(?:async\s+)?(?:function|const|class|type|interface|let)\s+([A-Za-z_$][\w$]*)/gm)]
  )
    .map((m) => m[1])
    .slice(0, 6);
  return [purpose, names.length ? `exports ${names.join(', ')}` : ''].filter(Boolean).join(' · ');
}

/** A file in the map: what it is for, what it exports, its size, and its links (relative imports) both ways. */
export type MapFile = {
  path: string;
  purpose: string;
  exports: string[];
  size: number;
  /** Line count: files past a few thousand lines are read in pieces. */
  lines?: number;
  uses: string[];
  usedBy: string[];
  /** Imports that look like the project's own but did not resolve to a tracked file (aliases, dynamic paths). */
  missed?: number;
  group: string;
};
/** The map as data (.claude/map.json) for the hub's Map tab; groups are folders, big ones split by their imports. */
export type MapData = { head: string; files: MapFile[]; groups: { id: string; name: string; files: string[] }[] };

const JSLIKE = /\.(ts|tsx|js|jsx|mjs|cjs|vue|svelte)$/i;
/** The files a source file imports, resolved against the tracked files: relative paths in the ts/js family, and Python's
 *  imports (absolute ones tried from each folder above the file, as a sys.path root would; relative ones by their dots). */
function importsOf(f: string, text: string, all: Set<string>, local: Set<string>): { uses: string[]; missed: number } {
  if (/\.py$/i.test(f)) return pyImports(f, text, all, local);
  if (!JSLIKE.test(f)) return { uses: [], missed: 0 };
  const out = new Set<string>();
  let missed = 0;
  const dir = posix.dirname(f);
  // '@/x' and '~/x' usually mean the package's src folder.
  const src = f.includes('src/') ? f.slice(0, f.indexOf('src/') + 3) : 'src';
  for (const m of text.matchAll(/(?:from\s+|import\s*\(\s*|require\s*\(\s*|import\s+)['"]((?:\.{1,2}|@|~)\/[^'"]+)['"]/g)) {
    const spec = m[1];
    // Assets and styles outside the map are not misses.
    const ext = /\.(\w+)$/.exec(spec)?.[1];
    if (ext && !CODE.test(`.${ext}`) && !/^(js|mjs|cjs)$/.test(ext)) continue;
    const base = (spec.startsWith('.') ? posix.normalize(posix.join(dir, spec)) : posix.join(src, spec.slice(2))).replace(/\.(js|mjs|cjs)$/, '');
    let hit = '';
    for (const e of ['', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.vue', '.svelte', '/index.ts', '/index.tsx', '/index.js', '/index.jsx'])
      if (all.has(base + e) && base + e !== f) {
        hit = base + e;
        break;
      }
    if (hit) out.add(hit);
    else missed++;
  }
  return { uses: [...out], missed };
}

function pyImports(f: string, text: string, all: Set<string>, local: Set<string>): { uses: string[]; missed: number } {
  const dir = posix.dirname(f) === '.' ? '' : posix.dirname(f);
  const ancestors: string[] = [];
  for (let d = dir; ; d = d.includes('/') ? d.slice(0, d.lastIndexOf('/')) : '') {
    ancestors.push(d);
    if (!d) break;
  }
  const mod = (from: string, name: string) => {
    const p = (from ? `${from}/` : '') + name.replace(/\./g, '/');
    for (const c of [`${p}.py`, `${p}/__init__.py`]) if (c !== f && all.has(c)) return c;
    return undefined;
  };
  const out = new Set<string>();
  let missed = 0;
  for (const m of text.matchAll(/^[ \t]*from[ \t]+(\.*)([\w.]*)[ \t]+import[ \t]+\(?([^\n#]*)/gm)) {
    const names = m[3]
      .split(',')
      .map((x) =>
        x
          .trim()
          .split(/\s+/)[0]
          .replace(/[()\\]/g, ''),
      )
      .filter((x) => /^\w+$/.test(x));
    let bases = ancestors;
    if (m[1]) {
      let b = dir;
      for (let i = 1; i < m[1].length; i++) b = b.includes('/') ? b.slice(0, b.lastIndexOf('/')) : '';
      bases = [b];
    }
    let found = false;
    for (const b of bases) {
      const hit = m[2] ? mod(b, m[2]) : undefined;
      // from pkg import sub: sub may be a module of its own.
      const subs = names.map((n) => mod(b, m[2] ? `${m[2]}.${n}` : n)).filter((x): x is string => !!x);
      if (hit || subs.length) {
        if (hit) out.add(hit);
        for (const x of subs) out.add(x);
        found = true;
        break;
      }
    }
    // Relative imports are always the project's; absolute ones are when their first name is one of its modules.
    if (!found && (m[1] || local.has(m[2].split('.')[0]))) missed++;
  }
  for (const m of text.matchAll(/^[ \t]*import[ \t]+([\w., \t]+)/gm))
    for (const part of m[1].split(',')) {
      const name = part.trim().split(/\s+/)[0];
      if (!name) continue;
      let found = false;
      for (const b of ancestors) {
        const hit = mod(b, name);
        if (hit) {
          out.add(hit);
          found = true;
          break;
        }
      }
      if (!found && local.has(name.split('.')[0])) missed++;
    }
  return { uses: [...out], missed };
}

/** Groups: each folder; a folder of more than 24 files is split by what its files import from each other (hubs that
 *  everything imports do not pull), small leftovers kept together, each named by its most-linked file. */
function groupsOf(code: string[], links: Map<string, Set<string>>): MapData['groups'] {
  const byDir = new Map<string, string[]>();
  for (const f of code) {
    const dir = f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : '.';
    (byDir.get(dir) ?? byDir.set(dir, []).get(dir)!).push(f);
  }
  const deg = (f: string) => links.get(f)?.size ?? 0;
  const out: MapData['groups'] = [];
  for (const [dir, fs] of byDir) {
    if (fs.length <= 24) {
      out.push({ id: dir, name: dir === '.' ? 'top level' : dir, files: fs });
      continue;
    }
    const inDir = new Set(fs);
    const lab = new Map(fs.map((f) => [f, f]));
    for (let round = 0; round < 10; round++) {
      for (const f of fs) {
        const counts = new Map<string, number>();
        for (const n of links.get(f) ?? []) if (inDir.has(n) && deg(n) <= 12) counts.set(lab.get(n)!, (counts.get(lab.get(n)!) ?? 0) + 1);
        let best = lab.get(f)!;
        let most = 0;
        for (const [k, c] of [...counts].sort()) if (c > most) ((best = k), (most = c));
        lab.set(f, best);
      }
    }
    const parts = new Map<string, string[]>();
    for (const f of fs) (parts.get(lab.get(f)!) ?? parts.set(lab.get(f)!, []).get(lab.get(f)!)!).push(f);
    let rest: string[] = [];
    for (const [, members] of parts) {
      if (members.length < 3) {
        rest.push(...members);
        continue;
      }
      const hub = members.reduce((a, b) => (deg(b) > deg(a) ? b : a));
      out.push({ id: `${dir}#${hub}`, name: `${dir} · ${posix.basename(hub).replace(/\.\w+$/, '')}`, files: members });
    }
    if (rest.length > 30) {
      const byWord = new Map<string, string[]>();
      for (const f of rest) {
        const w = (
          posix
            .basename(f)
            .replace(/\.\w+$/, '')
            .split(/[_\-.]|(?=[A-Z])/)[0] || posix.basename(f)
        ).toLowerCase();
        (byWord.get(w) ?? byWord.set(w, []).get(w)!).push(f);
      }
      rest = [];
      for (const [w, members] of byWord) {
        if (members.length < 3) rest.push(...members);
        else out.push({ id: `${dir}#${w}*`, name: `${dir} · ${w}…`, files: members });
      }
    }
    if (rest.length) out.push({ id: `${dir}#rest`, name: `${dir} · the rest`, files: rest });
  }
  return out;
}

/** The map: Markdown for agents (with each file's links) and the data for the hub's picture. */
export function buildMap(root: string, files: string[], head: string, written: Record<string, string> = {}): { md: string; data: MapData } {
  const code = files.filter((f) => CODE.test(f) && !SKIP.test(`/${f}`)).slice(0, 20_000);
  const all = new Set(code);
  // Python module names the project has (file and package names), to tell its own unresolved imports from libraries'.
  const local = new Set<string>();
  for (const f of code) if (f.endsWith('.py')) for (const part of f.replace(/\.py$/, '').split('/')) if (part !== '__init__') local.add(part);
  const texts = new Map<string, string>();
  const read = (f: string) => {
    if (!texts.has(f))
      try {
        texts.set(f, readFileSync(join(root, f), 'utf8'));
      } catch {
        texts.set(f, '');
      }
    return texts.get(f)!;
  };
  const traced = new Map(code.map((f) => [f, importsOf(f, read(f).slice(0, 200_000), all, local)]));
  const uses = new Map(code.map((f) => [f, traced.get(f)!.uses]));
  const usedBy = new Map<string, string[]>(code.map((f) => [f, []]));
  for (const [f, us] of uses) for (const u of us) usedBy.get(u)?.push(f);
  const links = new Map(code.map((f) => [f, new Set([...(uses.get(f) ?? []), ...(usedBy.get(f) ?? [])])]));
  const groups = groupsOf(code, links);
  const groupOf = new Map(groups.flatMap((g) => g.files.map((f) => [f, g.id] as const)));
  // Folder and name (main/index.ts, not index.ts), so files with one name stay apart.
  const short = (xs: string[]) =>
    xs
      .map((x) => x.split('/').slice(-2).join('/'))
      .slice(0, 5)
      .join(', ') + (xs.length > 5 ? ` +${xs.length - 5}` : '');
  const byDir = new Map<string, string[]>();
  for (const f of code) {
    const dir = f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : '.';
    (byDir.get(dir) ?? byDir.set(dir, []).get(dir)!).push(f);
  }
  const out = [
    '# Code map',
    '',
    `<!-- Made by the app from the tracked files at ${head.slice(0, 10)}: each file's first comment line, its exports, and what it imports and is imported by. Rebuilt when HEAD moves; do not edit. -->`,
    '',
  ];
  const data: MapData = { head, files: [], groups };
  for (const dir of [...byDir.keys()].sort()) {
    out.push(`## ${dir}`);
    for (const f of byDir.get(dir)!.sort()) {
      const d = describe(root, f, written[f], read(f).slice(0, 20_000));
      const u = uses.get(f) ?? [];
      const b = usedBy.get(f) ?? [];
      const link = [u.length ? `uses ${short(u)}` : '', b.length ? `used by ${short(b)}` : ''].filter(Boolean).join('; ');
      out.push(`- ${f.slice(f.lastIndexOf('/') + 1)}${d ? `: ${d}` : ''}${link ? ` · ${link}` : ''}`);
      const [purpose, ex] = d.startsWith('exports ') ? ['', d.slice(8)] : [d.split(' · exports ')[0], d.split(' · exports ')[1] ?? ''];
      let size = 0;
      try {
        size = statSync(join(root, f)).size;
      } catch {
        /* gone */
      }
      const text = read(f);
      let lines = text ? 1 : 0;
      for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) lines++;
      texts.delete(f);
      const missed = traced.get(f)!.missed;
      data.files.push({
        path: f,
        purpose,
        exports: ex ? ex.split(', ') : [],
        size,
        lines,
        uses: u,
        usedBy: b,
        missed: missed || undefined,
        group: groupOf.get(f) ?? dir,
      });
    }
    out.push('');
  }
  return { md: out.join('\n'), data };
}

export const MAP_FILE = '.claude/map.md';
const MAP_DATA = '.claude/map.json';
/** The map file, rebuilt when its recorded HEAD differs from the repo's (map.json beside it). */
export function readOrBuildMap(root: string, head: string, files: () => string[], force = false): string {
  const f = join(root, MAP_FILE);
  try {
    const old = readFileSync(f, 'utf8');
    if (!force && old.includes(`at ${head.slice(0, 10)}:`) && existsSync(join(root, MAP_DATA))) return old;
  } catch {
    /* none yet */
  }
  const { md, data } = buildMap(root, files(), head, readPurposes(root));
  try {
    mkdirSync(dirname(f), { recursive: true });
    keepOutOfGit(root);
    writeFileSync(f, md);
    writeFileSync(join(root, MAP_DATA), JSON.stringify(data));
  } catch {
    /* read-only: still answer */
  }
  return md;
}
/** The map file when it was built at this HEAD (and its data beside it), else undefined. */
export function freshMap(root: string, head: string): string | undefined {
  try {
    const old = readFileSync(join(root, MAP_FILE), 'utf8');
    return old.includes(`at ${head.slice(0, 10)}:`) && existsSync(join(root, MAP_DATA)) ? old : undefined;
  } catch {
    return undefined;
  }
}
/** The map's data, when one was built: parsed once per write of map.json (a big repo's is megabytes). key: the write. */
const dataSeen = new Map<string, { key: string; data: MapData }>();
export function readMapData(root: string): { key: string; data: MapData } | undefined {
  try {
    const f = join(root, MAP_DATA);
    const key = String(statSync(f).mtimeMs);
    const seen = dataSeen.get(root);
    if (seen?.key === key) return seen;
    const got = { key, data: JSON.parse(readFileSync(f, 'utf8')) as MapData };
    dataSeen.set(root, got);
    keepOutOfGit(root);
    return got;
  } catch {
    return undefined;
  }
}
/** The part of the map under a folder (or the whole map, cut to fit). */
export function mapSlice(md: string, path?: string): string {
  if (!path?.trim()) {
    if (md.length <= 24_000) return md;
    // Too big to read whole: each folder with its file count, so the agent asks for the one it needs.
    const dirs = md
      .split(/\n(?=## )/)
      .flatMap((p) => (p.startsWith('## ') ? [`- ${p.slice(3, p.indexOf('\n'))} (${(p.match(/^- /gm) ?? []).length} files)`] : []));
    return `The map is too big to show whole (${dirs.length} folders). Ask code_map with a folder (path) for its files:\n${dirs.join('\n')}`.slice(0, 24_000);
  }
  const want = path.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '').toLowerCase();
  const parts = md.split(/\n(?=## )/).filter((p) => p.toLowerCase().startsWith(`## ${want}`));
  return parts.length
    ? parts.join('\n').slice(0, 24_000)
    : `No folder "${path}" in the map. Folders: ${md
        .match(/^## .+$/gm)
        ?.map((x) => x.slice(3))
        .slice(0, 60)
        .join(', ')}`;
}

/** The app's map files, never meant to be committed (in someone's shared repo least of all). */
const OURS = ['.claude/map.md', '.claude/map.json', '.claude/map-purposes.json'];
/** Lists the map files in the repo's own ignore list (.git/info/exclude: local, never committed, shared by its
 *  worktrees), so they never show as untracked or get committed by accident. Once per repo per run. */
const excluded = new Set<string>();
export function keepOutOfGit(root: string) {
  const k = root.toLowerCase();
  if (excluded.has(k)) return;
  excluded.add(k);
  try {
    // .git is a folder, or in a worktree a file naming the worktree's git folder, whose commondir names the shared one.
    let git = join(root, '.git');
    if (!statSync(git).isDirectory()) {
      git = resolve(root, /gitdir:\s*(.+)/.exec(readFileSync(git, 'utf8'))?.[1].trim() ?? '');
      if (existsSync(join(git, 'commondir'))) git = resolve(git, readFileSync(join(git, 'commondir'), 'utf8').trim());
    }
    const file = join(git, 'info', 'exclude');
    const have = existsSync(file) ? readFileSync(file, 'utf8') : '';
    const lines = new Set(have.split(/\r?\n/).map((x) => x.trim().replace(/^\//, '')));
    const add = OURS.filter((x) => !lines.has(x));
    if (!add.length) return;
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(
      file,
      `${have && !have.endsWith('\n') ? '\n' : ''}# ${'the code map (written by the sessions app)'}\n${add.map((x) => `/${x}`).join('\n')}\n`,
    );
  } catch {
    /* not a git repo, or read-only */
  }
}

// ---- purposes Claude wrote for files with no comment of their own (.claude/map-purposes.json)
const PURPOSES = '.claude/map-purposes.json';
export function readPurposes(root: string): Record<string, string> {
  try {
    return JSON.parse(readFileSync(join(root, PURPOSES), 'utf8')) as Record<string, string>;
  } catch {
    return {};
  }
}
// ---- the map beside each prompt (docs/systems/projects.md)

/** Marks map lines the app added to a prompt; agentUse counts sessions that got them. */
export const MAP_LINES_HEAD = 'Code map lines for files that match this request';
const STOP = new Set(
  "the and for with that this from into have has was were are can could should would will just like what when where which while about there their them they then than also make made need want some more most very only your you our out not but all any how why its it's fix add use get set new old one two".split(
    ' ',
  ),
);
const promptWords = (t: string) => [...new Set((t.toLowerCase().match(/[a-z][a-z0-9_]{2,}/g) ?? []).filter((w) => !STOP.has(w)))];
const shortName = (p: string) => p.split('/').slice(-2).join('/');

/** The map entries a prompt is most likely about: words of the prompt found in a file's path (worth most), its exports
 *  or its purpose. Files in skip were already given in this session. Up to max, each with its links. */
export function mapLinesFor(data: MapData, prompt: string, skip: Set<string>, max = 12): { text: string; paths: string[] } | undefined {
  const words = promptWords(prompt);
  if (!words.length) return undefined;
  const scored: { f: MapFile; score: number }[] = [];
  for (const f of data.files) {
    if (skip.has(f.path)) continue;
    const path = f.path.toLowerCase();
    const ex = f.exports.join(' ').toLowerCase();
    const purpose = f.purpose.toLowerCase();
    let score = 0;
    let hits = 0;
    for (const w of words) {
      const s = path.includes(w) ? 3 : ex.includes(w) ? 2 : purpose.includes(w) ? 1 : 0;
      if (s) hits++;
      score += s;
    }
    // One weak hit (a common word in a purpose) is noise.
    if (score >= 3 || hits >= 2) scored.push({ f, score: score + Math.min(3, f.usedBy.length / 10) });
  }
  if (!scored.length) return undefined;
  const top = scored.sort((a, b) => b.score - a.score).slice(0, max);
  const lines = top.map(({ f }) => {
    const link = [
      f.uses.length ? `uses ${f.uses.slice(0, 4).map(shortName).join(', ')}` : '',
      f.usedBy.length ? `used by ${f.usedBy.slice(0, 4).map(shortName).join(', ')}${f.usedBy.length > 4 ? ` +${f.usedBy.length - 4}` : ''}` : '',
    ]
      .filter(Boolean)
      .join('; ');
    return `- ${f.path}${f.purpose ? `: ${f.purpose}` : ''}${f.exports.length ? ` · exports ${f.exports.slice(0, 4).join(', ')}` : ''}${link ? ` · ${link}` : ''}`;
  });
  return {
    text: `${MAP_LINES_HEAD} (from the project's code map, added by the app; start here before searching, and use code_map for a folder):\n${lines.join('\n')}`,
    paths: top.map(({ f }) => f.path),
  };
}
