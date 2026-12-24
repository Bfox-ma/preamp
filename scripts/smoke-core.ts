// Headless check of the session engine: resume the latest saved session, stream a reply,
// queue a follow-up mid-turn. Usage: npx tsx scripts/smoke-core.ts [folder]
import { listSessions } from '@anthropic-ai/claude-agent-sdk';
import { Session } from '../src/core/session.js';

const cwd = process.argv[2] ?? process.cwd();

async function main() {
  const saved = await listSessions({ dir: cwd, limit: 3 });
  console.log(`saved sessions: ${saved.length}`, saved[0] ? `latest "${(saved[0].summary || saved[0].firstPrompt || '').slice(0, 60)}"` : '');

  const s = new Session(cwd);
  if (saved[0]) {
    await s.load(saved[0].sessionId, saved[0].lastModified);
    const kinds = s.state.entries.reduce<Record<string, number>>((a, e) => ((a[e.kind] = (a[e.kind] ?? 0) + 1), a), {});
    console.log('loaded entries:', JSON.stringify(kinds));
    s.reset();
  }

  let streamedUpdates = 0;
  s.subscribe(() => {
    const last = s.state.entries[s.state.entries.length - 1];
    if (last?.kind === 'assistant' && last.streaming) streamedUpdates++;
    s.state.pending?.answer('deny');
  });
  s.setEffort('low');
  if (process.env.SMOKE_MODEL) s.setModel(process.env.SMOKE_MODEL); // e.g. SMOKE_MODEL=haiku to spend less
  const first = s.send('Reply with exactly the word: pong');
  await new Promise((r) => setTimeout(r, 300));
  void s.send('Reply with exactly the word: second'); // typed while busy -> queued
  console.log('queued while busy:', JSON.stringify(s.state.queue));
  await first;
  while (s.state.busy) await new Promise((r) => setTimeout(r, 200));

  console.log('streaming updates seen:', streamedUpdates);
  for (const e of s.state.entries) {
    if (e.kind === 'user' || e.kind === 'assistant' || e.kind === 'error' || e.kind === 'turn') console.log(`  ${e.kind}: ${'text' in e ? e.text.slice(0, 100) : ''}`);
  }
  console.log(`cost $${s.state.costUsd.toFixed(3)}`);
}
main().then(() => process.exit(0), (e) => (console.error(e), process.exit(1)));
