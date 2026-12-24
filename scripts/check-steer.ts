// Real-SDK check that steering does not cut the running turn short (spends a few cents on Haiku).
// A turn runs a slow shell command; a steer arrives mid-command; the turn must finish the command AND
// answer the steer, with no interruption. Usage: npx tsx scripts/check-steer.ts
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Session } from '../src/core/session.js';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const cwd = mkdtempSync(join(tmpdir(), 'quill-steer-'));
  const s = new Session(cwd, { mode: 'bypassPermissions' });
  s.setModel(process.env.STEER_MODEL ?? 'haiku');
  s.setEffort('low');
  const first = s.send('Use the Bash tool to run exactly: sleep 8 && echo FIRST_DONE . Then reply with its output.');
  // Steer once Claude has shown output (a 'next' message before any output is restarted by the CLI on purpose).
  const t0 = Date.now();
  while (Date.now() - t0 < 60_000 && !s.state.entries.some((e) => e.kind !== 'user')) await wait(200);
  await wait(2500);
  console.log('steering while busy:', s.state.busy);
  void s.send('Also end your final reply with the word BANANA.');
  await first;
  while (s.state.busy) await wait(200);
  const text = s.state.entries.map((e) => `${e.kind}: ${'text' in e ? String(e.text).slice(0, 120).replace(/\n/g, ' ') : ''}`);
  text.forEach((l) => console.log('  ' + l));
  const all = text.join('\n');
  // A cut turn shows as two turns (the first ends early, the command re-runs) or an interrupt / abort notice.
  const turns = s.state.entries.filter((e) => e.kind === 'turn').length;
  const cut = turns !== 1 || /interrupt|abort/i.test(all);
  const ok = all.includes('FIRST_DONE') && /BANANA/.test(all) && !cut;
  console.log(ok ? 'PASS: one turn, the command finished and the steer was answered' : `FAIL (turns=${turns}, cut=${cut})`);
  console.log(`cost $${s.state.costUsd.toFixed(3)}`);
  s.dispose?.();
  process.exit(ok ? 0 : 1);
}
void main();
