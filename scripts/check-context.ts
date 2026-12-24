// Real-SDK check of the context steps (core/ctxsteps.ts, docs/systems/chat-transcript.md, Context), about five cents on
// Haiku: a session reads a large file in full, then reads it again in full in a later turn. Every read must carry a
// cost (ToolCall.ctx), a later full read must be a re-read (ToolCall.reread; Haiku may also read part of it with an
// offset, which is not one), and the session must have measured steps.
// Usage: npx tsx scripts/check-context.ts
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Session, type ToolCall } from '../src/core/session.js';

async function main() {
  const cwd = mkdtempSync(join(tmpdir(), 'ctx-'));
  writeFileSync(join(cwd, 'big.txt'), Array.from({ length: 1500 }, (_, i) => `line ${i}: the quick brown fox jumps over the lazy dog ${i * 7}`).join('\n'));
  const s = new Session(cwd, {});
  s.subscribe(() => s.state.pending?.answer('allow'));
  s.setEffort('low');
  s.setModel(process.env.SMOKE_MODEL ?? 'haiku');
  const turn = async (t: string) => {
    await s.send(t);
    while (s.state.busy) await new Promise((r) => setTimeout(r, 200));
  };
  await turn('Use the Read tool to read big.txt in full (no offset or limit), then reply with its last line only.');
  await turn('Use the Read tool to read big.txt in full again (no offset or limit), then reply with its first line only.');
  const reads: ToolCall[] = s.state.entries.flatMap((e) => (e.kind === 'tools' ? e.calls : [])).filter((c) => c.name === 'Read');
  console.log('reads:', JSON.stringify(reads.map((c) => ({ ctx: c.ctx, reread: c.reread }))));
  console.log('steps:', s.ctxSteps.steps.length, 'costs:', JSON.stringify(s.ctxSteps.costs.slice(0, 3)), `cost $${s.state.costUsd.toFixed(3)}`);
  const ok = reads.length >= 2 && reads.every((c) => (c.ctx ?? 0) > 1000) && !reads[0].reread && reads.slice(1).some((c) => !!c.reread) && s.ctxSteps.steps.length >= 3;
  console.log(ok ? 'PASS' : 'FAIL');
  s.dispose();
  process.exit(ok ? 0 : 1);
}
void main();
