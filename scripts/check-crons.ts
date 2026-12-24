// Real-SDK check of the jobs a session schedules itself (docs/systems/schedules.md), about a cent on Haiku: a session
// is asked to schedule a one-shot job with CronCreate; at the turn's end the Stop hook must have put it in
// state.crons, with a readable next fire time. The temp folder is left for the OS to clear.
// Usage: npx tsx scripts/check-crons.ts
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Session } from '../src/core/session.js';
import { nextFire, whenText } from '../src/core/cron.js';

async function main() {
  const cwd = mkdtempSync(join(tmpdir(), 'crons-'));
  const s = new Session(cwd, {});
  s.subscribe(() => s.state.pending?.answer('allow'));
  s.setPermissionMode('acceptEdits');
  s.setEffort('low');
  s.setModel(process.env.SMOKE_MODEL ?? 'haiku');
  await s.send('Use the CronCreate tool to schedule a one-shot (not recurring) job at 03:17 tomorrow with the prompt "say hello". Load the tool with ToolSearch first if you need to. Then reply done.');
  while (s.state.busy) await new Promise((r) => setTimeout(r, 200));
  const c = s.state.crons ?? [];
  console.log('crons:', JSON.stringify(c));
  console.log('entries:', JSON.stringify(s.state.entries.map((e) => [e.kind, 'text' in e ? String(e.text).slice(0, 160) : 'calls' in e ? e.calls.map((x) => x.name + ' ' + (x.result?.summary ?? '')).join(' / ') : ''])));
  const n = c[0] ? nextFire(c[0].schedule) : undefined;
  console.log('next:', n ? whenText(n) : 'none', `cost $${s.state.costUsd.toFixed(3)}`);
  const ok = c.length === 1 && !!n;
  console.log(ok ? 'PASS' : 'FAIL');
  s.dispose();
  process.exit(ok ? 0 : 1);
}
void main();
