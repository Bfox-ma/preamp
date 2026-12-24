// Real-SDK check of the project tools (docs/systems/projects.md), under a cent on Haiku: a session given onProject must
// use claim_files and run_check without asking permission, then carry on.
// Usage: npx tsx scripts/check-project-tools.ts
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Session } from '../src/core/session.js';
import type { ProjectAsk } from '../src/core/walkthrough.js';

async function main() {
  const cwd = mkdtempSync(join(tmpdir(), 'ptools-'));
  const asks: ProjectAsk[] = [];
  const prompted: string[] = [];
  const s = new Session(cwd, {
    // The same line the app's project briefing has.
    systemAppend: () =>
      'Project tools: claim_files warns other sessions off the files you are editing, run_check runs the project check (do it before you call work done).',
    onProject: async (a) => {
      asks.push(a);
      if (a.kind === 'check') return { ok: true, text: '`npm run check` passed in 12s.' };
      return { ok: true, text: 'ok' };
    },
  });
  s.subscribe(() => {
    const p = s.state.pending;
    if (!p) return;
    prompted.push(p.tool);
    p.answer('deny');
  });
  s.setPermissionMode('default');
  s.setEffort('low');
  s.setModel(process.env.SMOKE_MODEL ?? 'haiku');
  await s.send('Using your tools only: claim the file src/button.ts (claim_files); then run the project check (run_check). Reply in one line with what the check said.');
  while (s.state.busy) await new Promise((r) => setTimeout(r, 200));
  const reply = s.state.entries.filter((e) => e.kind === 'assistant').map((e) => (e as { text: string }).text).join(' ');
  console.log('asks:', JSON.stringify(asks));
  console.log('prompted:', prompted.join(', ') || '(none)', `cost $${s.state.costUsd.toFixed(3)}`);
  console.log('reply:', reply.slice(0, 160));
  const claim = asks.find((a) => a.kind === 'claim') as Extract<ProjectAsk, { kind: 'claim' }> | undefined;
  const ok = !!claim && claim.paths.length > 0 && asks.some((a) => a.kind === 'check') && prompted.length === 0 && /pass/i.test(reply);
  s.dispose();

  console.log(ok ? 'PASS' : 'FAIL');
  for (let i = 0; i < 10; i++) {
    try {
      rmSync(cwd, { recursive: true, force: true });
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  process.exit(ok ? 0 : 1);
}
void main();
