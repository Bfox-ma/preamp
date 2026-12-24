// Real run of what Codex and Antigravity sessions do as Claude Code's (docs/systems/accounts-and-limits.md): thinking on
// the reply, /add-dir on Codex, a fork of a saved conversation that leaves the original alone,
// /compact, and the MCP list. In scratch folders in temp. Spends a little of each plan.
// Usage: npx tsx scripts/check-parity.ts [codex|agy]   (both, side by side, when left out)
import { existsSync, mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AcpEngine } from '../src/core/acpEngine';
import { closeAllCodex } from '../src/core/codex';
import { CodexEngine } from '../src/core/codexEngine';
import type { Entry } from '../src/core/session';

let failed = 0;
type Eng = AcpEngine | CodexEngine;
const scratch = (n: string) => realpathSync.native(mkdtempSync(join(tmpdir(), `quill-parity-${n}-`)));
const say = (s: Eng, text: string, ms = 120_000) =>
  new Promise<void>((done, reject) => {
    let started = false;
    const t = setTimeout(() => (off(), reject(new Error(`timed out: ${text.slice(0, 40)}`))), ms);
    const off = s.subscribe(() => {
      const p = s.state.pending;
      if (p) setTimeout(() => s.respond(p.id, { behavior: 'allow', user: true }), 50);
      if (s.state.busy) started = true;
      else if (started) (clearTimeout(t), off(), done());
    });
    void s.send(text);
  });
const last = (es: Entry[]) => {
  const e = [...es].reverse().find((x) => x.kind === 'assistant' && !x.narration);
  return e?.kind === 'assistant' ? e : undefined;
};
const users = (es: Entry[]) => es.filter((e) => e.kind === 'user').length;

const checker = (kind: string) => (ok: boolean, what: string) => (console.log(`${ok ? 'ok  ' : 'FAIL'} ${kind}: ${what}`), ok || failed++);

/** Thinking: a question worth some. Codex's models may hand over empty summaries (gpt-6.3 does): then only the spinner shows it. */
async function thinking(kind: 'codex' | 'agy') {
  const check = checker(kind);
  const s: Eng = kind === 'codex' ? new CodexEngine(scratch('think')) : new AcpEngine(scratch('think'));
  let live = false;
  s.subscribe(() => void (live ||= !!s.state.thinkingPreview));
  await say(s, 'Compare three ways to deduplicate a 10 GB log file on a laptop with 8 GB of memory. Weigh the tradeoffs carefully, then give a two sentence recommendation. No tools.');
  const e = last(s.state.entries);
  if (kind === 'agy' || e?.thought) check(!!e?.thought && live && !!e.thoughtMs, `thinking on the reply (${e?.thought?.length} characters, ${e?.thoughtMs} ms), live line ${live ? 'seen' : 'not seen'}`);
  else console.log(`     ${kind}: its model handed over no thinking text`);
  check(!s.state.entries.some((x) => x.kind === 'assistant' && x.narration && x.text.length > 200), 'no thinking left as rows of its own');
  s.dispose();
}

async function run(kind: 'codex' | 'agy') {
  const check = checker(kind);
  const dir = scratch(kind);
  const make = (): Eng => (kind === 'codex' ? new CodexEngine(dir) : new AcpEngine(dir));
  const s = make();
  if (s instanceof AcpEngine) await s.loadCommands();
  s.setEffort('low');
  await say(s, 'Remember the code word PINEAPPLE-42. Just say OK, no tools.');
  await s.refreshMcp();
  console.log(`     ${kind}: MCP servers ${s.state.mcp.map((m) => `${m.name} (${m.status})`).join(', ') || 'none'}`);

  const other = scratch('extra');
  if (s instanceof CodexEngine) {
    s.addDir(other);
    s.setPermissionMode('acceptEdits');
    await say(s, `Create the file ${join(other, 'x.txt')} containing the word hi, with your file editing tool (apply_patch). Be brief.`);
    check(existsSync(join(other, 'x.txt')), 'wrote in the added folder');
  }

  const id = s.state.sessionId!;
  const n = users(s.state.entries);
  s.dispose();
  await new Promise((r) => setTimeout(r, 2000));
  const f = make();
  await f.load(id, undefined, { sessionId: id, fork: true });
  check(users(f.state.entries) === n && f.state.sessionId !== id, `fork shows the conversation (${users(f.state.entries)} prompts)`);
  await say(f, 'What was the code word? The word only, no tools.');
  check(/PINEAPPLE-42/i.test(last(f.state.entries)?.text ?? ''), `the fork knows it: ${last(f.state.entries)?.text.slice(0, 40)}`);
  const compacted = () => f.state.entries.some((x) => x.kind === 'info' && x.tone === 'compact');
  void f.send('/compact');
  for (let i = 0; i < 240 && !compacted(); i++) await new Promise((r) => setTimeout(r, 250));
  check(compacted(), 'compacted');
  await say(f, 'And the code word again? The word only, no tools.');
  check(/PINEAPPLE-42/i.test(last(f.state.entries)?.text ?? ''), `after it: ${last(f.state.entries)?.text.slice(0, 40)}`);
  f.dispose();
  await new Promise((r) => setTimeout(r, 2000));
  const o = make();
  await o.load(id);
  check(users(o.state.entries) === n, `the original is as it was (${users(o.state.entries)} prompts)`);
  o.dispose();
}

const only = process.argv[2];
void Promise.allSettled((['codex', 'agy'] as const).filter((k) => !only || only === k).flatMap((k) => [run(k), thinking(k)])).then((r) => {
  for (const x of r) if (x.status === 'rejected') console.error('FAIL', x.reason), failed++;
  closeAllCodex();
  console.log(failed ? `${failed} failed` : 'all ok');
  setTimeout(() => process.exit(failed ? 1 : 0), 1500);
});
