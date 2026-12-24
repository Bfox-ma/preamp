// Real run of what the app adds to Codex and Antigravity sessions: file checkpoints (rewind restores files the agent
// edited), /btw (a side question to a copy of the conversation), and for Antigravity the chat rewind that carries the
// earlier part into a new conversation. In a scratch git repo in temp. Spends a little of each plan.
// Usage: npx tsx scripts/check-agent-extras.ts [codex|agy]   (both when left out)
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AcpEngine } from '../src/core/acpEngine';
import { closeAllCodex } from '../src/core/codex';
import { CodexEngine } from '../src/core/codexEngine';
import type { Entry } from '../src/core/session';

let failed = 0;
const check = (ok: boolean, what: string) => (console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`), ok || failed++);
type Eng = AcpEngine | CodexEngine;

const idle = (s: Eng, ms = 300_000) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => (off(), reject(new Error('timed out'))), ms);
    const off = s.subscribe(() => {
      const p = s.state.pending;
      if (p) setTimeout(() => s.respond(p.id, { behavior: 'allow', user: true }), 50);
      if (!s.state.busy) (clearTimeout(t), off(), resolve());
    });
  });
const say = async (s: Eng, text: string) => {
  const t = idle(s);
  await s.send(text);
  await t;
};
const lastReply = (es: Entry[]) => {
  const e = [...es].reverse().find((x) => x.kind === 'assistant' && !x.narration);
  return e?.kind === 'assistant' ? e.text : '';
};

async function run(kind: 'codex' | 'agy') {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), `quill-${kind}-x-`)));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  const store = mkdtempSync(join(tmpdir(), 'quill-cp-'));
  console.log(`\n${kind}: ${dir}`);
  let s: Eng = kind === 'agy' ? new AcpEngine(dir, { checkpoints: { store } }) : new CodexEngine(dir, { checkpoints: { store } });
  if (kind === 'agy') {
    await s.loadCommands();
    const low = s.state.models?.find((m) => /gemini.*low/i.test(m.value))?.value;
    if (low) s.setModel(low);
  } else s.setEffort('low');
  const edit = kind === 'codex' ? ' using your file editing tool (apply_patch, not a shell command)' : '';
  await say(s, `Create a file a.txt containing exactly the word one${edit}. Be brief.`);
  check(readFileSync(join(dir, 'a.txt'), 'utf8').includes('one'), 'turn 1 wrote a.txt');
  await say(s, `Change a.txt to contain exactly the word two, and create b.txt containing exactly the word bee${edit}. Be brief.`);
  check(readFileSync(join(dir, 'a.txt'), 'utf8').includes('two') && existsSync(join(dir, 'b.txt')), 'turn 2 changed a.txt and wrote b.txt');
  const first = [...s.state.entries].filter((e) => e.kind === 'user')[1];
  const dry = await s.rewindFiles(first.id!, true);
  check(dry.ok && (dry.files?.length ?? 0) === 2, `rewind preview: ${dry.error ?? `${dry.files?.length} files +${dry.insertions} -${dry.deletions}`}`);
  // The checkpoints outlive the engine (an app restart): a fresh one that resumes the conversation can still rewind.
  const sid = s.state.sessionId!;
  s.dispose();
  await new Promise((r) => setTimeout(r, 2000));
  const make = (): Eng => (kind === 'agy' ? new AcpEngine(dir, { checkpoints: { store } }) : new CodexEngine(dir, { checkpoints: { store } }));
  const s2 = make();
  await s2.load(sid);
  s = s2;
  const second = [...s.state.entries].filter((e) => e.kind === 'user')[1];
  const dry2 = second ? await s.rewindFiles(second.id!, true) : { ok: false, error: 'no second message after resume' };
  check(dry2.ok && (dry2.files?.length ?? 0) === 2, `after a restart, rewind preview: ${dry2.error ?? `${dry2.files?.length} files`}`);
  const done = await s.rewindFiles(second.id!, false);
  check(done.ok && readFileSync(join(dir, 'a.txt'), 'utf8').includes('one') && !existsSync(join(dir, 'b.txt')), `files restored: a.txt is "${readFileSync(join(dir, 'a.txt'), 'utf8').trim()}", b.txt ${existsSync(join(dir, 'b.txt')) ? 'still there' : 'gone'}`);

  const n = s.state.entries.length;
  const b = await s.btw('What word did I first ask you to put in a.txt? One word.');
  check(!!b.text && /one/i.test(b.text), `/btw: ${b.error ?? b.text?.slice(0, 80)}`);
  check(s.state.entries.length === n, '/btw left the chat alone');

  if (kind === 'agy') {
    const text = s.rewindChat(second.id!);
    check(text?.includes('b.txt') === true, 'chat rewound to before turn 2');
    await say(s, 'Without using any tools: what did I ask you to create earlier in this conversation? One short sentence.');
    check(/a\.txt/i.test(lastReply(s.state.entries)), `remembers across the rewind: ${lastReply(s.state.entries).slice(0, 80)}`);
  }
  s.dispose();
}

async function main() {
  const which = process.argv[2];
  if (!which || which === 'agy') await run('agy');
  if (!which || which === 'codex') await run('codex');
}

main()
  .catch((e) => (console.error(e), failed++))
  .finally(() => {
    closeAllCodex();
    console.log(failed ? `${failed} FAILED` : 'all ok');
    process.exit(failed ? 1 : 0);
  });
