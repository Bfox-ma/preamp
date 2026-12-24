// Real check of the Council (src/core/council.ts) on real engines; spends a little on each seat. A temp git repo with a
// planted question; two rounds; every seat must answer in turn, the verdict must come back, and no file may change.
// npx tsx scripts/check-council.ts [claude] [codex] [antigravity]   (default: codex antigravity; Claude runs on the
// default Claude Code login here, since the app's own accounts need Electron to decrypt)
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AcpEngine } from '../src/core/acpEngine';
import { CodexEngine } from '../src/core/codexEngine';
import { CouncilRoom, seatNames, type Agent, type SeatSpec } from '../src/core/council';
import { Session } from '../src/core/session';

const dir = mkdtempSync(join(tmpdir(), 'quill-council-'));
const code = `// Prices are stored in cents everywhere in this app.\nexport function total(items: { cents: number; qty: number }[]): number {\n  return items.reduce((s, i) => s + i.cents * i.qty, 0);\n}\n`;
writeFileSync(join(dir, 'cart.ts'), code);
execFileSync('git', ['init', '-q'], { cwd: dir });
execFileSync('git', ['add', '.'], { cwd: dir });
execFileSync('git', ['-c', 'user.email=a@b', '-c', 'user.name=t', 'commit', '-qm', 'init'], { cwd: dir });

const agents = (process.argv.slice(2) as Agent[]).length ? (process.argv.slice(2) as Agent[]) : (['codex', 'antigravity'] as Agent[]);
const names = seatNames(agents.map((a, i) => ({ agent: a, label: `#${i + 1}` })));
const seats: SeatSpec[] = agents.map((a, i) => ({ id: `s${i + 1}`, agent: a, name: names[i] }));
let last = '';
const room = new CouncilRoom({
  id: 'check',
  cwd: dir,
  question: 'We want a 10% discount in cart.ts. Should total() return dollars rounded to 2 decimals, or stay in cents? Keep it short.',
  seats,
  rounds: 2,
  make: (s) => ({ engine: s.agent === 'codex' ? new CodexEngine(dir, {} as never) : s.agent === 'antigravity' ? new AcpEngine(dir, {} as never) : new Session(dir, { mode: 'plan', model: 'haiku' } as never) }),
  onChange: () => {
    const w = room.wire();
    const line = w.seats.map((s) => `${s.name}:${s.state}${s.activity ? `(${s.activity.slice(0, 40)})` : ''}`).join(' ') + ` turns=${w.turns.length} ${w.status}`;
    if (line !== last) console.log(`  ${line}`);
    last = line;
  },
});
const t0 = Date.now();
const stop = setTimeout(() => room.stop(), 12 * 60_000);
await room.run();
clearTimeout(stop);
const w = room.wire();
for (const t of w.turns) console.log(`R${t.round} ${t.name} ${t.stance}${t.agreed ? ' agreed' : ''} [${t.trace.length} steps, ${Math.round(t.ms / 1000)}s]${t.error ? ` ERROR ${t.error}` : ''}: ${t.headline}`);
console.log(`verdict by ${w.verdict?.by}: ${w.verdict?.route}${w.verdict?.error ? ` ERROR ${w.verdict.error}` : ''}\n  dissent: ${w.verdict?.dissent.join(' | ') || 'none'}`);
const same = readFileSync(join(dir, 'cart.ts'), 'utf8') === code;
const everyone = seats.every((s) => w.turns.some((t) => t.seat === s.id && !t.error));
const ok = w.status === 'done' && !!w.verdict && !w.verdict.error && same && everyone;
console.log(`${ok ? 'ok' : 'BAD'}: status=${w.status} unchanged=${same} every-seat-spoke=${everyone} ${Math.round((Date.now() - t0) / 1000)}s`);
room.dispose();
rmSync(dir, { recursive: true, force: true });
process.exit(ok ? 0 : 1);
