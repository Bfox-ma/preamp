// Real-SDK check of the code map lines added to prompts (promptContext, docs/systems/projects.md), under a cent on
// Haiku: a session in an empty folder is given map lines for a file that does not exist on disk and must answer from
// them without tools; the added lines must not show in the transcript the app draws.
// Usage: npx tsx scripts/check-map-context.ts
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Session } from '../src/core/session.js';
import { MAP_LINES_HEAD } from '../src/main/projecttools.js';

async function main() {
  const cwd = mkdtempSync(join(tmpdir(), 'mapctx-'));
  const seen: string[] = [];
  const s = new Session(cwd, {
    promptContext: (prompt) => {
      seen.push(prompt);
      return `${MAP_LINES_HEAD} (from the project's code map, added by the app):\n- src/flux/capacitor.ts: Holds the delay before a flux jump · exports fluxDelay · used by src/flux/jump.ts`;
    },
  });
  s.subscribe(() => s.state.pending?.answer('deny'));
  s.setPermissionMode('default');
  s.setEffort('low');
  s.setModel(process.env.SMOKE_MODEL ?? 'haiku');
  await s.send('Which file in this project holds fluxDelay? Answer with the path only, without using any tools.');
  while (s.state.busy) await new Promise((r) => setTimeout(r, 200));
  const reply = s.state.entries
    .filter((e) => e.kind === 'assistant')
    .map((e) => (e as { text: string }).text)
    .join(' ');
  const shown = JSON.stringify(s.state.entries).includes(MAP_LINES_HEAD);
  console.log('hook saw:', JSON.stringify(seen));
  console.log('reply:', reply.slice(0, 160), `cost $${s.state.costUsd.toFixed(3)}`);
  console.log('added lines drawn in the transcript:', shown);
  const ok = seen.length === 1 && reply.includes('src/flux/capacitor.ts') && !shown;
  console.log(ok ? 'PASS' : 'FAIL');
  s.dispose();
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
