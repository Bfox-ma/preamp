// Real run of the wrap-up (src/core/wrapup.ts, ADR 0049) in a fresh temp folder: the agent invents a code word, the press,
// then: the note's turn ran, the compaction ran after it, and the agent still knows the word. Yours never says it: your
// messages survive a compaction word for word, so a fact of yours proves nothing. Then a wrap-up stopped while it compacts.
// Usage: npx tsx scripts/check-wrapup.ts claude|codex [model]
import { mkdtempSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { closeAllCodex } from '../src/core/codex';
import { CodexEngine } from '../src/core/codexEngine';
import type { Engine } from '../src/core/engine';
import { Session } from '../src/core/session';
import { compactCommand, HANDOFF, Wrapup } from '../src/core/wrapup';

const kind = process.argv[2] === 'codex' ? 'codex' : 'claude';
const model = process.argv[3] ?? (kind === 'codex' ? 'gpt-6-luna' : 'haiku');
const dir = realpathSync.native(mkdtempSync(join(tmpdir(), `quill-wrapup-${kind}-`)));
let failed = 0;
const check = (ok: boolean, what: string) => (console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`), ok || failed++);
const until = async (what: string, fn: () => unknown, ms = 240_000) => {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await new Promise((r) => setTimeout(r, 50))) if (fn()) return;
  throw new Error(`never: ${what}`);
};
const e: Engine = kind === 'codex' ? new CodexEngine(dir) : new Session(dir);
const steps: string[] = [];
const w: Wrapup = new Wrapup(e, () => {
  const x = w.wire;
  if (x && x.row === undefined && x.line !== steps.at(-1)) steps.push(x.line);
});
/** A usage limit is not retried: the first refused request ends the run. */
const refused = () => {
  const x = e.state.entries.find((y) => y.kind === 'error');
  if (x?.kind === 'error') throw new Error(`refused: ${x.text}`);
};
/** The reply to this very send; '' when it wrote none. */
const say = async (text: string) => {
  const from = e.state.entries.length;
  void e.send(text);
  await until('the turn starts', () => e.state.busy);
  await until('the turn ends', () => !e.state.busy);
  refused();
  const x = e.state.entries.slice(from).reverse().find((y) => y.kind === 'assistant' && !y.narration);
  return x?.kind === 'assistant' ? x.text.trim() : '';
};
function record(id: string): { path: string; lines: any[] } {
  const root = kind === 'codex' ? join(homedir(), '.codex', 'sessions') : join(homedir(), '.claude', 'projects');
  const name = readdirSync(root, { recursive: true, encoding: 'utf8' }).find((f) => f.endsWith(`${id}.jsonl`));
  if (!name) throw new Error(`no record of ${id}`);
  const path = join(root, name);
  return { path, lines: readFileSync(path, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) };
}
/** Claude Code keeps the newest messages as they are beside its summary; its compact_boundary names them. */
function verbatim(note: string): boolean {
  const { lines } = record(e.state.sessionId!);
  const ids: string[] = lines.filter((l) => l.subtype === 'compact_boundary').at(-1)?.compactMetadata?.preservedMessages?.uuids ?? [];
  return lines.some((l) => ids.includes(l.uuid) && Array.isArray(l.message?.content) && l.message.content.map((b: any) => b.text ?? '').join('').trim() === note);
}
const compactions = () => e.state.entries.filter((x) => x.kind === 'info' && x.tone === 'compact').length;

async function main() {
  console.log(`${kind} (${model}) in ${dir}`);
  e.setModel(model);
  e.setEffort('low');
  e.subscribe(() => e.state.pending?.answer('allow'));
  await say('We are planning a small notes tool. It keeps its notes in SQLite, because that is one file and works offline. No tools; reply OK.');
  const reply = await say('Invent a code word for its first release yourself: two unusual words and a three-digit number, in capitals, joined by hyphens. No tools; reply with the code word only.');
  const word = /[a-z]+-[a-z]+-\d{3}/i.exec(reply)?.[0];
  if (!word) throw new Error(`no code word in: ${reply.slice(0, 80)}`);

  const from = e.state.entries.length;
  w.press();
  check(!!w.wire, 'the press started it');
  await until('the wrap-up ends', () => !w.wire);
  refused();
  await until('the last turn ends', () => !e.state.busy);
  const es = e.state.entries.slice(from);
  const order = [
    es.findIndex((x) => x.kind === 'user' && x.text === HANDOFF),
    es.findIndex((x) => x.kind === 'assistant' && !x.narration),
    es.findIndex((x) => (x.kind === 'user' ? x.text : x.kind === 'cmd' ? x.cmd : '') === compactCommand(e.kind)),
    es.findIndex((x) => x.kind === 'info' && x.tone === 'compact'),
  ];
  check(order[0]! >= 0 && order.every((n, i) => !i || n > order[i - 1]!), `asked, note, command, compacted, in that order (${order})`);
  check(steps.join(' > ') === 'Writing a handoff note > Compacting conversation', `steps: ${steps.join(' > ')}`);
  const x = es[order[1]!];
  const note = x?.kind === 'assistant' ? x.text.trim() : '';
  check(note.length > 100, `a note of ${note.length} characters, ${note.includes(word) ? 'with' : 'without'} the code word`);
  if (kind === 'claude') check(verbatim(note), 'the note is in the new context word for word');
  const after = await say('No tools: which code word did you invent for the first release? Reply with it only, or UNKNOWN if this conversation does not say.');
  check(after.toLowerCase().includes(word.toLowerCase()), `the code word survives: ${word}, now ${after.slice(0, 60)}`);

  const before = compactions();
  w.press();
  await until('the second compaction runs', () => w.wire?.line === 'Compacting conversation');
  await new Promise((r) => setTimeout(r, 300));
  w.stop();
  e.interrupt();
  await until('it stops', () => !w.wire && !e.state.busy, 90_000);
  const said = e.state.entries.filter((y) => y.kind === 'info' && y.text.startsWith('Compacting was stopped')).length;
  check(said === 1 && compactions() === before, `Stop while it compacts: not compacted, said once (${said})`);

  console.log(`left behind: ${dir}\n             ${record(e.state.sessionId!).path}`);
  console.log(kind === 'claude' ? `cost $${e.state.costUsd.toFixed(3)}` : `tokens on the thread: ${e.state.totalTokens}`);
}
main()
  .catch((err) => (console.error('FAIL', err), failed++))
  .finally(() => {
    e.dispose();
    closeAllCodex();
    console.log(failed ? `${failed} failed` : 'all ok');
    setTimeout(() => process.exit(failed ? 1 : 0), 1500);
  });
