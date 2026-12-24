// Real run of Continue on... (carryFrom): a conversation started on one agent goes on on another, which knows what
// was said. Antigravity -> Codex -> Claude (Haiku). Spends a little of each plan.
// Usage: npx tsx scripts/check-continue-on.ts
import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AcpEngine } from '../src/core/acpEngine';
import { closeAllCodex } from '../src/core/codex';
import { CodexEngine } from '../src/core/codexEngine';
import type { Engine } from '../src/core/engine';
import { Session, type Entry } from '../src/core/session';

let failed = 0;
const check = (ok: boolean, what: string) => (console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`), ok || failed++);
const say = (s: Engine, text: string) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => (off(), reject(new Error('timed out'))), 240_000);
    let started = false;
    const off = s.subscribe(() => {
      if (s.state.busy) started = true;
      if (started && !s.state.busy) (clearTimeout(t), off(), resolve());
    });
    void s.send(text);
  });
const reply = (es: Entry[]) => {
  const e = [...es].reverse().find((x) => x.kind === 'assistant' && !x.narration);
  return e?.kind === 'assistant' ? e.text : '';
};

async function main() {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'quill-carry-')));
  const a = new AcpEngine(dir);
  await a.loadCommands();
  const low = a.state.models?.find((m) => /gemini.*low/i.test(m.value))?.value;
  if (low) a.setModel(low);
  await say(a, 'Remember this code word for later: PINEAPPLE-42. Just say OK, no tools.');
  check(/ok/i.test(reply(a.state.entries)), `antigravity: ${reply(a.state.entries).slice(0, 60)}`);

  const c = new CodexEngine(dir);
  c.setEffort('low');
  c.carryFrom({ name: 'test', agent: 'Antigravity' }, a.state.entries);
  check(c.state.entries.some((e) => e.kind === 'user' && e.text.includes('PINEAPPLE')), 'codex shows the carried conversation');
  await say(c, 'What was the code word? Answer with the word only, no tools.');
  check(/PINEAPPLE-42/i.test(reply(c.state.entries)), `codex knows it: ${reply(c.state.entries).slice(0, 60)}`);

  const s = new Session(dir);
  s.setModel('haiku');
  s.carryFrom({ name: 'test', agent: 'Codex' }, c.state.entries);
  await say(s, 'What was the code word? Answer with the word only, no tools.');
  check(/PINEAPPLE-42/i.test(reply(s.state.entries)), `claude knows it: ${reply(s.state.entries).slice(0, 60)}`);
  check(!s.state.entries.some((e) => e.kind === 'user' && e.text.includes('earlier-conversation')), 'the carried text is not shown as typed');
  a.dispose();
  c.dispose();
  s.dispose();
}

main()
  .catch((e) => (console.error(e), failed++))
  .finally(() => {
    closeAllCodex();
    console.log(failed ? `${failed} FAILED` : 'all ok');
    process.exit(failed ? 1 : 0);
  });
