// End-to-end: file checkpoints + rewind files, rewind chat (fork at a point), steering busy-tracking.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Session } from '../src/core/session.js';
const dir = process.argv[2];
const file = join(dir, 'note.txt');
const read = () => { try { return readFileSync(file, 'utf8').trim(); } catch { return '(missing)'; } };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function main() {
  const s = new Session(dir);
  s.setEffort('low');
  s.setPermissionMode('acceptEdits');
  s.subscribe(() => s.state.pending?.answer('allow'));
  await s.send(`Create the file note.txt in the current folder containing exactly: alpha`);
  console.log('after turn 1:', read());
  await s.send(`Remember the secret word "pineapple". Then overwrite note.txt so it contains exactly: beta`);
  console.log('after turn 2:', read());
  const t2 = s.state.entries.filter((e) => e.kind === 'user').at(-1)!;
  const dry = await s.rewindFiles(t2.id!, true);
  console.log('dry run:', JSON.stringify(dry));
  const real = await s.rewindFiles(t2.id!, false);
  console.log('rewind files:', JSON.stringify(real), '-> file now:', read());
  const text = s.rewindChat(t2.id!);
  console.log('rewind chat returned prompt:', JSON.stringify(text?.slice(0, 30)), 'entries left:', s.state.entries.length);
  await s.send('What secret word did I ask you to remember, if any? Answer in five words or fewer.');
  const a = s.state.entries.filter((e) => e.kind === 'assistant').at(-1);
  console.log('memory after chat rewind:', a && 'text' in a ? a.text : '(none)');

  // steering: busy must hold until the steer is answered
  const busyLog: string[] = [];
  s.subscribe(() => busyLog.push(s.state.busy ? 'B' : '.'));
  const p = s.send('Run these as three separate PowerShell tool calls, one at a time: Start-Sleep 3, Start-Sleep 3, Start-Sleep 3. Say "done N" after each.');
  await wait(8000);
  void s.send('Change of plan: stop sleeping and reply with exactly STEERED.');
  console.log('steer sent; busy =', s.state.busy);
  await p;
  while (s.state.busy) await wait(300);
  const last = s.state.entries.filter((e) => e.kind === 'assistant').at(-1);
  const flips = busyLog.join('').replace(/(.)\1+/g, '$1');
  console.log('final reply:', last && 'text' in last ? last.text.slice(0, 40) : '(none)', '| busy transitions:', flips);
  s.dispose();
}
main().then(() => process.exit(0), (e) => (console.error(e), process.exit(1)));
