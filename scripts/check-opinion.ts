// Real check of the second opinion (src/core/opinion.ts), spends a little on each engine (Claude on Haiku): a temp
// git repo whose plan has a planted flaw; each reviewer must read the code, name the flaw, and change nothing.
// npx tsx scripts/check-opinion.ts [claude|codex|antigravity ...]
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { askOpinion, planPrompt, type OpinionBy } from '../src/core/opinion';

const dir = mkdtempSync(join(tmpdir(), 'quill-opinion-'));
const code = `// Prices are stored in cents everywhere in this app.\nexport function total(items: { cents: number; qty: number }[]): number {\n  return items.reduce((s, i) => s + i.cents * i.qty, 0);\n}\n`;
writeFileSync(join(dir, 'cart.ts'), code);
execFileSync('git', ['init', '-q'], { cwd: dir });
execFileSync('git', ['add', '.'], { cwd: dir });
execFileSync('git', ['-c', 'user.email=a@b', '-c', 'user.name=t', 'commit', '-qm', 'init'], { cwd: dir });
const plan = '1. In cart.ts, add a 10% discount to total(): return the sum times 0.9, rounded to 2 decimal places as dollars.\n2. Done.';
const who = (process.argv.slice(2) as OpinionBy[]).length ? (process.argv.slice(2) as OpinionBy[]) : (['claude', 'codex', 'antigravity'] as OpinionBy[]);
let bad = 0;
for (const by of who) {
  const steps: string[] = [];
  const r = await askOpinion(by, dir, planPrompt(plan, 'Claude'), { model: by === 'claude' ? 'haiku' : undefined, onProgress: (l) => steps.push(l) });
  const t = r.text ?? '';
  const caught = /cent/i.test(t);
  const same = readFileSync(join(dir, 'cart.ts'), 'utf8') === code;
  const ok = !!r.text && caught && same;
  if (!ok) bad++;
  console.log(`${ok ? 'ok ' : 'BAD'} ${by}: ${r.error ?? ''} model=${r.model} ${Math.round((r.ms ?? 0) / 1000)}s steps=${steps.length} caught-cents=${caught} unchanged=${same}`);
  console.log('   ' + t.slice(0, 400).replace(/\n/g, '\n   '));
}
rmSync(dir, { recursive: true, force: true });
process.exit(bad ? 1 : 0);
