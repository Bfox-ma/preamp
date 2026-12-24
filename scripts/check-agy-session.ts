// Real run of the Antigravity engine (src/core/acpEngine.ts) in an empty temp folder: one turn that writes a file
// and runs a command (every permission box answered Yes), the app's tools over the MCP bridge (show_code), an
// interrupted turn, then a fresh engine resumes the conversation (session/load) and /resume lists it. Also reads the
// plan limits (`agy usage`). Prints the transcript as rows. Spends a little Antigravity usage (a low Gemini model).
// Usage: npx tsx scripts/check-agy-session.ts
import { existsSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AcpEngine } from '../src/core/acpEngine';
import { agyUsage } from '../src/core/agy';
import { closeAllCodex } from '../src/core/codex';
import { walkServer } from '../src/core/walkthrough';
import type { Entry } from '../src/core/session';

const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'quill-agy-')));
let failed = 0;
const check = (ok: boolean, what: string) => (console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`), ok || failed++);

function rows(es: Entry[]) {
  for (const e of es) {
    if (e.kind === 'tools') for (const c of e.calls) console.log(`  [tool] ${c.name} ${c.label}(${c.arg}) ${c.status} :: ${c.result?.summary ?? c.result?.body?.[0] ?? ''}`);
    else if (e.kind === 'assistant') console.log(`  [${e.narration ? 'note' : 'reply'}] ${e.text.slice(0, 100).replace(/\n/g, ' ')}`);
    else if (e.kind === 'user') console.log(`  [you] ${e.text.slice(0, 80)}`);
    else console.log(`  [${e.kind}] ${'text' in e ? String(e.text).slice(0, 100) : ''}`);
  }
}

const idle = (s: AcpEngine, ms = 240_000) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => (off(), reject(new Error('timed out'))), ms);
    const off = s.subscribe(() => {
      const p = s.state.pending;
      if (p) setTimeout(() => s.respond(p.id, { behavior: 'allow', user: true }), 50);
      if (!s.state.busy) (clearTimeout(t), off(), resolve());
    });
  });

async function main() {
  console.log('folder', dir);
  const usage = await agyUsage();
  check(!!usage?.five_hour, `agy usage: ${JSON.stringify(usage)}`);

  let shown = 0;
  const tools = (onShow: Parameters<typeof walkServer>[1]) => walkServer(dir, (step, place) => (shown++, onShow(step, place)));
  const a = new AcpEngine(dir, { tools, systemAppend: () => 'This is a scratch folder for a test run.' });
  let asked = 0;
  a.subscribe(() => a.state.pending && asked++);
  await a.loadCommands();
  check(a.state.commands.length > 0, `slash commands: ${a.state.commands.map((c) => c.name).slice(0, 8).join(', ')}`);
  check((a.state.models?.length ?? 0) > 3, `models: ${a.state.models?.length} (${a.state.models?.slice(0, 3).map((m) => m.value).join(', ')}...)`);
  const low = a.state.models?.find((m) => /gemini.*low/i.test(m.value))?.value;
  if (low) a.setModel(low);
  console.log(`  model ${a.state.model}`);

  const t1 = idle(a);
  await a.send('Create a file hello.txt containing exactly the word hi, then run the shell command `type hello.txt` and tell me what it printed. Be brief.');
  await t1;
  rows(a.state.entries);
  const calls = a.state.entries.flatMap((e) => (e.kind === 'tools' ? e.calls : []));
  check(existsSync(join(dir, 'hello.txt')) && readFileSync(join(dir, 'hello.txt'), 'utf8').includes('hi'), 'hello.txt written');
  check(calls.some((c) => c.name === 'Write' || c.name === 'Edit'), 'a file row');
  check(calls.some((c) => c.name === 'Bash'), 'a command row');
  check(a.state.entries.some((e) => e.kind === 'assistant' && !e.narration), 'a reply');
  check(a.state.entries[a.state.entries.length - 1]?.kind === 'turn', 'turn line last');
  check(!!a.state.sessionId, `session id ${a.state.sessionId}`);
  console.log(`  permission boxes: ${asked}, ctx ${a.state.ctxTokens}/${a.state.ctxMax}, title ${a.state.title}`);

  // The app's tools over the MCP bridge.
  const n0 = a.state.entries.length;
  const t2 = idle(a);
  await a.send('Use the quill show_code tool (MCP) to show hello.txt lines 1 to 1 with the note "the word". Nothing else.');
  await t2;
  rows(a.state.entries.slice(n0));
  check(shown > 0 && !!a.state.walkthrough, `show_code reached the app (${shown})`);

  // Interrupt once it starts answering.
  const t3 = idle(a);
  void a.send('Count slowly from 1 to 300, one number per line.');
  await new Promise<void>((r) => {
    const off = a.subscribe(() => {
      if (a.state.entries.some((e, i) => i > n0 && e.kind === 'assistant' && !e.narration && e.text.length > 5)) (off(), r());
    });
    setTimeout(() => (off(), r()), 60_000);
  });
  a.interrupt();
  await t3;
  check(a.state.entries.some((e) => e.kind === 'info' && e.text.startsWith('Interrupted')), 'interrupted');
  const sid = a.state.sessionId!;
  a.dispose();

  // A fresh engine (as after an app restart) resumes it.
  const b = new AcpEngine(dir);
  await b.load(sid);
  rows(b.state.entries);
  check(b.state.entries.some((e) => e.kind === 'user' && e.text.includes('hello.txt')), 'resumed: first message');
  check(b.state.entries.some((e) => e.kind === 'tools'), 'resumed: tool rows');
  check(!b.state.entries.some((e) => e.kind === 'user' && e.text.includes('project-briefing')), 'resumed: briefing hidden');
  const t4 = idle(b);
  await b.send('In one short sentence: what file did you create earlier?');
  await t4;
  const last = [...b.state.entries].reverse().find((e) => e.kind === 'assistant' && !e.narration);
  check(!!last && /hello/i.test(last.kind === 'assistant' ? last.text : ''), `remembers: ${last?.kind === 'assistant' ? last.text.slice(0, 80) : ''}`);
  const list = await b.listThreads();
  check(list.some((x) => x.id === sid), `/resume lists it (${list.length} in this folder)`);
  b.dispose();
}

main()
  .catch((e) => (console.error(e), failed++))
  .finally(() => {
    closeAllCodex();
    console.log(failed ? `${failed} FAILED` : 'all ok');
    process.exit(failed ? 1 : 0);
  });
