// Real-SDK check of the dev_server tool (under a cent on Haiku): a session in an empty temp folder is asked to
// start a server; the start must ask permission (allowed here), reach onServer with the command and folder, and
// draw as Server(...); a follow-up list call must not ask.
// Usage: npx tsx scripts/check-server-tool.ts
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Session } from '../src/core/session.js';
import { DEV_SERVER_TOOL } from '../src/core/tools.js';
import type { ServerAsk } from '../src/core/walkthrough.js';

async function main() {
  const cwd = mkdtempSync(join(tmpdir(), 'server-tool-'));
  const asks: ServerAsk[] = [];
  const prompted: string[] = [];
  const s = new Session(cwd, {
    onServer: async (a) => {
      asks.push(a);
      return a.action === 'start'
        ? { ok: true, text: `${a.name ?? 'dev'} is running at http://localhost:5173/ (port 5173).` }
        : { ok: true, text: `${a.name ?? 'dev'}: http://localhost:5173/ (running)` };
    },
  });
  s.subscribe(() => {
    const p = s.state.pending;
    if (!p) return;
    prompted.push(`${p.tool}:${String(p.input.action ?? 'start')}`);
    p.answer(p.tool === DEV_SERVER_TOOL ? 'allow' : 'deny');
  });
  // Default mode, so the start's permission ask shows (sessions start in auto, where the classifier decides as for Bash).
  s.setPermissionMode('default');
  s.setEffort('low');
  s.setModel(process.env.SMOKE_MODEL ?? 'haiku');
  await s.send(
    'Use your dev_server tool to start a server named "web" with the command "npx vite --port {port} --strictPort". Then use dev_server once more with action "list". Do nothing else, then reply with one short line.',
  );
  while (s.state.busy) await new Promise((r) => setTimeout(r, 200));

  const rows = s.state.entries.flatMap((e) => (e.kind === 'tools' ? e.calls.map((c) => `${c.label}(${c.arg})`) : []));
  console.log('tool rows:', rows.join(' | ') || '(none)');
  console.log('asks:', JSON.stringify(asks));
  console.log('prompted:', prompted.join(', ') || '(none)');
  console.log(`cost $${s.state.costUsd.toFixed(3)}`);
  const start = asks.find((a) => a.action === 'start');
  const ok =
    !!start &&
    start.name === 'web' &&
    start.command?.includes('{port}') === true &&
    start.folder === cwd &&
    asks.some((a) => a.action === 'list') &&
    prompted.some((p) => p === `${DEV_SERVER_TOOL}:start`) &&
    prompted.filter((p) => p.startsWith(DEV_SERVER_TOOL)).every((p) => p.endsWith(':start')) &&
    rows.some((r) => r.startsWith('Server(web:'));
  console.log(ok ? 'PASS' : 'FAIL');
  s.dispose();
  // The Claude process lets go of the folder a moment after dispose (Windows holds a folder in use).
  for (let i = 0; i < 10; i++) {
    try {
      rmSync(cwd, { recursive: true, force: true });
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  process.exit(ok ? 0 : 1);
}
main().catch((e) => (console.error(e), process.exit(1)));
