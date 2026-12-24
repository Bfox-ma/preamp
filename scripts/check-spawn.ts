// Engine check as lanes run it: hooks on + QUILL_LANE, one process across turns, interrupt,
// turn summary in plan terms, real context window from the CLI.
import { Session } from '../src/core/session.js';
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function main() {
  const pids: number[] = [];
  const s = new Session(process.cwd(), { hooks: true, env: { QUILL_LANE: 'check' }, onProcess: (pid) => pids.push(pid) });
  s.setEffort('low');
  s.subscribe(() => s.state.pending?.answer('allow'));
  await s.send('Reply with exactly: one');
  await s.send('Run this bash command and reply with only its output: echo "lane=$QUILL_LANE"');
  const long = s.send('Count slowly from 1 to 200, one number per line, no other text.');
  await wait(4000);
  s.interrupt();
  await long;
  await s.send('Reply with exactly: after');
  await wait(1500); // context refresh lands just after the turn
  console.log(`processes: ${pids.length} · ctx ${s.state.ctxTokens}/${s.state.ctxMax}`);
  for (const e of s.state.entries) if (e.kind !== 'tools' && e.kind !== 'perm') console.log(`  ${e.kind}: ${'text' in e ? e.text.replace(/\s+/g, ' ').slice(0, 70) : ''}`);
  s.dispose();
}
main().then(() => process.exit(0), (e) => (console.error(e), process.exit(1)));
