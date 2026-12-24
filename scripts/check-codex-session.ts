// Real run of the Codex engine (src/core/codexEngine.ts) in an empty temp folder: one turn that writes a file and
// runs a command (every approval box answered Yes), an interrupted turn, then a fresh engine resumes the thread.
// Then the middle path (ADR 0028): a '!' command reaching Codex, skills in the / menu, the app's tools over the MCP
// bridge (show_code), /compact, rewind of the chat, a fork, and /resume's thread list.
// Prints the transcript as rows. Spends a little ChatGPT-plan usage (low effort).
// Usage: npx tsx scripts/check-codex-session.ts [new]   ('new': the middle-path part only)
import { mkdtempSync, existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CodexEngine } from '../src/core/codexEngine';
import { walkServer } from '../src/core/walkthrough';
import { closeAllCodex } from '../src/core/codex';
import type { Entry } from '../src/core/session';

const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'quill-codex-')));
let failed = 0;
const check = (ok: boolean, what: string) => (console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`), ok || failed++);

function rows(es: Entry[]) {
  for (const e of es) {
    if (e.kind === 'tools') for (const c of e.calls) console.log(`  [tool] ${c.label}(${c.arg}) ${c.status} :: ${c.result?.summary ?? c.result?.body?.[0] ?? ''}`);
    else if (e.kind === 'assistant') console.log(`  [${e.narration ? 'note' : 'reply'}] ${e.text.slice(0, 100).replace(/\n/g, ' ')}`);
    else if (e.kind === 'user') console.log(`  [you] ${e.text.slice(0, 80)}`);
    else console.log(`  [${e.kind}] ${'text' in e ? String(e.text).slice(0, 100) : ''}`);
  }
}

const idle = (s: CodexEngine, ms = 240_000) =>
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
  const a = new CodexEngine(dir);
  a.setEffort('low');
  let asked = 0;
  a.subscribe(() => a.state.pending && asked++);
  const t1 = idle(a);
  await a.send('Create a file hello.txt containing exactly the word hi using your file editing tool (apply_patch, not a shell command), then run the shell command `Get-Content hello.txt` and tell me what it printed. Be brief.');
  await t1;
  rows(a.state.entries);
  const calls = a.state.entries.flatMap((e) => (e.kind === 'tools' ? e.calls : []));
  check(existsSync(join(dir, 'hello.txt')) && readFileSync(join(dir, 'hello.txt'), 'utf8').includes('hi'), 'hello.txt written');
  check(calls.some((c) => c.name === 'Write' || c.name === 'Edit'), 'a file row');
  check(calls.some((c) => c.name === 'Bash'), 'a command row');
  check(a.state.entries.some((e) => e.kind === 'assistant' && !e.narration), 'a reply');
  check(a.state.entries[a.state.entries.length - 1]?.kind === 'turn', 'turn line last');
  check(!!a.state.sessionId, `thread id ${a.state.sessionId}`);
  console.log(`  approvals asked: ${asked}, ctx ${a.state.ctxTokens}/${a.state.ctxMax}, model ${a.state.model}`);

  // Interrupt once it starts answering.
  const t2 = idle(a);
  void a.send('Count slowly from 1 to 200, one number per line.');
  await new Promise<void>((r) => {
    const off = a.subscribe(() => {
      const last = a.state.entries[a.state.entries.length - 1];
      if (last?.kind === 'assistant' && last.text.length > 5) (off(), r());
    });
  });
  a.interrupt();
  await t2;
  check(a.state.entries.some((e) => e.kind === 'info' && e.text.startsWith('Interrupted')), 'interrupted line');

  // Read-only sandbox (plan mode): writing needs an approval, which the box answers Yes.
  a.setPermissionMode('plan');
  const before = asked;
  const t3 = idle(a);
  await a.send('Create bye.txt containing the word bye using apply_patch. If the sandbox blocks it, request approval. Be brief.');
  await t3;
  rows(a.state.entries.slice(-6));
  check(asked > before, `an approval box was shown (${asked - before})`);
  check(existsSync(join(dir, 'bye.txt')), 'bye.txt written after Yes');

  const sid = a.state.sessionId!;
  a.dispose();
  const b = new CodexEngine(dir);
  await b.load(sid);
  rows(b.state.entries);
  check(b.state.entries.some((e) => e.kind === 'user' && e.text.includes('hello.txt')), 'resume shows the first prompt');
  check(b.state.entries.some((e) => e.kind === 'tools'), 'resume shows tool rows');
  b.dispose();
}

/** The middle path: shell context, skills, the MCP bridge, compact, rewind, fork, the thread list. */
async function middle() {
  const tools = (onShow: Parameters<typeof walkServer>[1]) => walkServer(dir, onShow);
  const a = new CodexEngine(dir, { tools });
  a.setEffort('low');
  await a.loadCommands();
  check(a.state.commands.some((c) => c.name === 'compact'), `/ menu lists compact (+${a.state.commands.length - 1} skills)`);
  check(a.state.engine === 'codex' && !!a.state.lacks?.includes('btw') && !a.state.lacks.includes('fork'), 'state marks the engine and what it lacks');

  // A '!' command: its output goes to Codex with the next message.
  a.shell('Write-Output "token-$((6*7))-zebra"');
  await new Promise<void>((r) => {
    const off = a.subscribe(() => {
      const s = a.state.entries.find((e) => e.kind === 'shell');
      if (s?.kind === 'shell' && !s.running) (off(), r());
    });
  });
  const sh = a.state.entries.find((e) => e.kind === 'shell');
  check(sh?.kind === 'shell' && sh.out.includes('token-42-zebra'), 'shell row has its output');
  let t = idle(a);
  await a.send('What exact token did my command just print? Reply with the token only, no tools.');
  await t;
  const reply1 = [...a.state.entries].reverse().find((e) => e.kind === 'assistant' && !e.narration);
  check(reply1?.kind === 'assistant' && reply1.text.includes('token-42-zebra'), `Codex saw the command output (${reply1?.kind === 'assistant' ? reply1.text.slice(0, 40) : '-'})`);

  // The app's tools: show_code through the bridge draws a walkthrough step.
  writeFileSync(join(dir, 'demo.txt'), 'one\ntwo\nthree\n');
  t = idle(a);
  await a.send('Use the show_code tool to show me lines 1-2 of demo.txt with the note "first two". Then stop. Do not run shell commands.');
  await t;
  rows(a.state.entries.slice(-4));
  const mcpCalls = a.state.entries.flatMap((e) => (e.kind === 'tools' ? e.calls : [])).filter((c) => c.name.startsWith('mcp__'));
  check(mcpCalls.length > 0, `an MCP tool row (${mcpCalls.map((c) => `${c.name}:${c.status}`).join(', ')})`);
  check(!!a.state.walkthrough?.steps.length, 'show_code drew a walkthrough step');

  // Rewind the chat to the second message: Codex forgets it.
  const users = a.state.entries.filter((e): e is Extract<Entry, { kind: 'user' }> => e.kind === 'user');
  check(users.every((u) => !!u.uuid), 'user rows carry turn ids');
  const back = a.rewindChat(users[1].id!);
  check(back?.startsWith('Use the show_code') === true, 'rewind returns the message');
  await new Promise((r) => setTimeout(r, 1500));
  t = idle(a);
  await a.send('Did I ask you to use show_code earlier in this conversation? Answer yes or no only, no tools.');
  await t;
  const reply2 = [...a.state.entries].reverse().find((e) => e.kind === 'assistant' && !e.narration);
  check(reply2?.kind === 'assistant' && /\bno\b/i.test(reply2.text), `after rewind Codex forgot it (${reply2?.kind === 'assistant' ? reply2.text.slice(0, 30) : '-'})`);

  // /compact.
  t = idle(a, 180_000);
  await a.send('/compact');
  await new Promise((r) => setTimeout(r, 500));
  if (a.state.busy) await t;
  else await new Promise<void>((r) => {
    const end = Date.now() + 120_000;
    const tick = () => (a.state.entries.some((e) => e.kind === 'info' && /compacted/i.test(e.text)) || Date.now() > end ? r() : setTimeout(tick, 500));
    tick();
  });
  check(a.state.entries.some((e) => e.kind === 'info' && /compacted/i.test(e.text)), 'compacted line');

  // Fork from the last message: the fork knows the first exchange.
  const sid = a.state.sessionId!;
  const lastUser = [...a.state.entries].reverse().find((e): e is Extract<Entry, { kind: 'user' }> => e.kind === 'user' && !!e.forkPoint)!;
  const f = new CodexEngine(dir, { tools });
  f.setEffort('low');
  await f.forkFrom({ sessionId: sid, forkPoint: lastUser.forkPoint, cwd: dir, name: 'source' }, a.state.entries.slice(0, a.state.entries.indexOf(lastUser)));
  t = idle(f);
  await f.send('What token did my command print earlier? Token only, no tools.');
  await t;
  const reply3 = [...f.state.entries].reverse().find((e) => e.kind === 'assistant' && !e.narration);
  check(reply3?.kind === 'assistant' && reply3.text.includes('token-42-zebra'), 'the fork carries the history');
  check(!!f.state.sessionId && f.state.sessionId !== sid, 'the fork is its own thread');

  const list = await a.listThreads();
  check(list.some((x) => x.id === sid) && list.some((x) => x.id === f.state.sessionId), `/resume lists both threads (${list.length})`);

  // /resume's rename, preview and archive on Codex threads; /hooks read-only.
  check(await a.renameThread(sid, 'renamed by check'), 'rename answered');
  check((await a.listThreads()).some((x) => x.id === sid && x.title === 'renamed by check'), 'the list shows the new name');
  const pv = await a.previewThread(sid);
  check(!!pv && pv.rows.some((r) => r.role === 'user') && pv.rows.some((r) => r.role === 'assistant'), `preview rows (${pv?.count})`);
  const fid = f.state.sessionId!;
  f.dispose();
  await new Promise((r) => setTimeout(r, 1500));
  check(await a.archiveThread(fid, true), 'archive answered');
  check((await a.listThreads()).some((x) => x.id === fid && x.archived), 'the list marks it archived');
  check(await a.archiveThread(fid, false), 'unarchive answered');
  await a.send('/hooks');
  const hk = [...a.state.entries].reverse().find((e) => e.kind === 'cmd');
  check(hk?.kind === 'cmd' && /hooks/i.test(hk.text), `/hooks answers (${hk?.kind === 'cmd' ? hk.text.split('\n')[0] : '-'})`);
  const warned = a.state.entries.some((e) => e.kind === 'info' && /Windows sandbox/.test(e.text));
  console.log(`  sandbox warning shown: ${warned}`);
  a.dispose();
}

(process.argv[2] === 'new' ? middle() : main().then(middle))
  .catch((e) => (console.error(e), failed++))
  .finally(() => {
    closeAllCodex();
    console.log(failed ? `${failed} failed` : 'all passed');
    process.exit(failed ? 1 : 0);
  });
