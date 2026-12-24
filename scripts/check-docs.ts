// Keeps the agent docs honest. Run: npx tsx scripts/check-docs.ts  (or npm run check-docs)
//
// Checks every CLAUDE.md, README.md and docs/**/*.md (docs/archive is history and is skipped):
//   1. map      every src/ .ts/.tsx file (not .d.ts) has a row in the file map table
//               of docs/architecture.md
//   2. paths    every backticked repo path exists, unless git ignores it (a file the app makes at run time, like
//               .claude/board.md, is named in the docs but never ships)
//   3. symbols  every backticked `name()` / `Name` / `Type.member()` in a "Key symbols" list is
//               defined in src/; a bullet that starts with a backticked src path is
//               checked against that file only. `name()` in fenced blocks must be defined too.
//   4. links    every relative markdown link target exists
//   5. lines    no numeric line references (file.ts:123, "line 123")
//   6. adrs     "Deliberate: see docs/decisions/..." comments in src/ point at ADRs that exist
//   7. index    every ADR in docs/decisions/ is linked from the index in docs/decisions/README.md,
//               unless it is Superseded (then it must not be)
// Exits 1 with one line per problem, 0 when clean.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const rel = (p: string) => relative(root, p).replace(/\\/g, '/');
const SKIP_DIRS = new Set(['node_modules', 'out', '.git', 'build', 'worktrees']);

function walk(dir: string, keep: (p: string) => boolean, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(e.name)) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, keep, out);
    else if (keep(p)) out.push(p);
  }
  return out;
}

// ---- the docs to check
const docs = [
  ...walk(root, (p) => /[\\/]CLAUDE\.md$/.test(p)),
  join(root, 'README.md'),
  ...walk(join(root, 'docs'), (p) => p.endsWith('.md')),
].filter((p, i, a) => existsSync(p) && a.indexOf(p) === i);

// ---- the source
const srcFiles = walk(join(root, 'src'), (p) => /\.(ts|tsx)$/.test(p));
const live = srcFiles;
const mapped = live.filter((p) => !p.endsWith('.d.ts'));
const defined = new Set<string>();
const definedIn = new Map<string, Set<string>>(); // repo path -> names defined in that file
const DEF = [
  /^\s*(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:async\s+)?(?:function\*?|const|let|var|class|type|interface|enum)\s+([A-Za-z_$][\w$]*)/gm,
  // methods: the signature must open a body or carry a return type on the same line, or leave its
  // parameters open; a bare call (`  push();`) does not count
  /^\s+(?:(?:private|public|protected|static|async|readonly|get|set)\s+)*([A-Za-z_$][\w$]*)\s*(?:<[^>\n]*>)?\s*\((?:[^\n]*\)\s*(?::[^\n]*)?\{\s*$|[^\n]*\)\s*:\s*[^\n;=]+;?\s*$|\s*$)/gm,
  /^\s+(?:(?:private|public|protected|static|readonly)\s+)*([A-Za-z_$][\w$]*)\s*[:=]\s*(?:async\s*)?(?:\(|function|new |\[|\{|\d|'|"|`)/gm, // object / class members
];
for (const f of live) {
  const text = readFileSync(f, 'utf8');
  const names = new Set<string>();
  for (const re of DEF) for (const m of text.matchAll(re)) names.add(m[1]);
  definedIn.set(rel(f), names);
  for (const n of names) defined.add(n);
}

const problems: string[] = [];
const say = (doc: string, n: number, msg: string) => problems.push(`${rel(doc)}:${n}  ${msg}`);

const TOP = new Set([...readdirSync(root), '.claude']); // .claude is gitignored, so a fresh clone has none
/** Whether git ignores a repo path: then it is made at run time and need not exist. False outside a git checkout. */
const gitIgnored = (p: string) => spawnSync('git', ['check-ignore', '-q', '--no-index', p], { cwd: root }).status === 0;
const PATHISH = /^[\w.@-]+(?:\/[\w.@-]+)*\/?$/;
const EXT = /\.(ts|tsx|mjs|js|json|md|css|html|sh|cmd|py|ps1)$/;
const IDENT = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)?(?:\(\))?$/;
const LINE_REF = [/\.(?:ts|tsx|mjs|js|css|md|json|html|sh|py):\d+/, /\blines? \d+\b/i];

const docText = new Map<string, string>();
for (const doc of docs) docText.set(doc, readFileSync(doc, 'utf8'));

for (const [doc, text] of docText) {
  const lines = text.split(/\r?\n/);
  let inFence = false;
  let inSymbols = false;
  lines.forEach((line, i) => {
    const n = i + 1;
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      return;
    }
    if (inFence) {
      for (const m of line.matchAll(/(?<![\w$.'"])([A-Za-z_$][\w$]*)\(\)/g)) {
        if (!defined.has(m[1])) say(doc, n, `undefined symbol in code block: ${m[1]}() (no definition in src/)`);
      }
      return;
    }
    if (/^#{1,6}\s/.test(line)) inSymbols = /key symbols/i.test(line);
    else if (/^key symbols\b/i.test(line.trim())) inSymbols = true;
    else if (inSymbols && line.trim() && !/^\s*[-*]/.test(line)) inSymbols = false;

    // 5. numeric line references
    if (LINE_REF.some((re) => re.test(line))) say(doc, n, `line reference: "${line.trim().slice(0, 80)}" (name the symbol instead)`);

    // 4. markdown links
    for (const m of line.matchAll(/\[[^\]]*\]\(([^)\s]+)\)/g)) {
      const target = m[1];
      if (/^(https?:|mailto:|#)/.test(target)) continue;
      const file = resolve(dirname(doc), decodeURI(target.split('#')[0]));
      if (!existsSync(file)) say(doc, n, `broken link: ${target}`);
    }

    // a Key symbols bullet that starts with a backticked src path is checked against that file
    const lead = inSymbols ? /^\s*[-*]\s+`(src\/[^`]+)`/.exec(line)?.[1] : undefined;
    const scope = lead ? definedIn.get(lead) : undefined;
    for (const m of line.matchAll(/`([^`]+)`/g)) {
      const tok = m[1].trim();
      // 2. paths
      if (tok.includes('/') && PATHISH.test(tok) && (TOP.has(tok.split('/')[0]) || EXT.test(tok))) {
        const here = [resolve(root, tok), resolve(dirname(doc), tok)];
        if (!here.some((p) => existsSync(p)) && !gitIgnored(tok)) say(doc, n, `missing path: ${tok}`);
        continue;
      }
      // 3. symbols in Key symbols lists
      if (inSymbols && IDENT.test(tok)) {
        const parts = tok.replace(/\(\)$/, '').split('.');
        const missing = parts.filter((p) => !(scope ?? defined).has(p));
        if (missing.length) say(doc, n, `undefined symbol: ${tok} (no definition of ${missing.join(', ')} in ${lead ?? 'src/'})`);
      }
    }
  });
}

// 1. every source file has a row in the architecture file map
const archDoc = join(root, 'docs', 'architecture.md');
const mapRows = new Set<string>();
for (const line of (docText.get(archDoc) ?? '').split(/\r?\n/)) {
  const m = /^\|\s*`(src\/[^`]+)`\s*\|/.exec(line);
  if (m) mapRows.add(m[1]);
}
for (const f of mapped) {
  const p = rel(f);
  if (!mapRows.has(p)) problems.push(`${p}  not in the file map (add a row to the file map in docs/architecture.md)`);
}

// 7. the ADR index in docs/decisions/README.md matches the folder
const adrIndex = docText.get(join(root, 'docs', 'decisions', 'README.md')) ?? '';
for (const f of readdirSync(join(root, 'docs', 'decisions')).filter((x) => /^\d{4}-.+\.md$/.test(x))) {
  const superseded = /^Status:\s*Superseded/im.test(readFileSync(join(root, 'docs', 'decisions', f), 'utf8'));
  const listed = adrIndex.includes(`(${f})`);
  if (!superseded && !listed) problems.push(`docs/decisions/${f}  missing from the index in docs/decisions/README.md`);
  if (superseded && listed) problems.push(`docs/decisions/${f}  is Superseded but still listed in docs/decisions/README.md`);
}

// 6. "Deliberate: see docs/decisions/..." comments in the code point at ADRs that exist
for (const f of walk(join(root, 'src'), (p) => /\.(ts|tsx|css)$/.test(p))) {
  readFileSync(f, 'utf8').split(/\r?\n/).forEach((line, i) => {
    for (const m of line.matchAll(/docs\/decisions\/[\w.-]+\.md/g)) {
      if (!existsSync(join(root, m[0]))) problems.push(`${rel(f)}:${i + 1}  comment points at a missing ADR: ${m[0]}`);
    }
  });
}

const checked = `${docs.length} docs, ${mapped.length} source files, ${defined.size} defined names`;
if (problems.length) {
  console.error(`check-docs: ${problems.length} problem(s) (${checked})\n`);
  for (const p of problems) console.error(`  ${p}`);
  process.exit(1);
}
console.log(`check-docs: ok (${checked})`);
