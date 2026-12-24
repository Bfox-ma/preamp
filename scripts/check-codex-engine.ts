// Real-run protocol check for a Codex session engine (docs/codex-plan.md, phase 1). Drives `codex app-server`
// through src/core/codex.ts the way a session would, in a throwaway temp folder:
//   1. thread/start (workspace-write sandbox, untrusted approvals so a command asks first)
//   2. a turn that runs a command and writes a file; every approval request is answered "accept"
//   3. a second turn, interrupted (turn/interrupt) as soon as it starts answering
//   4. a fresh app-server process resumes the thread (thread/resume), then archives it
// Prints pass/fail per step and writes every method seen, with its first full sample, to a JSON file
// (the shapes recorded in docs/codex-plan.md come from it). Spends a little ChatGPT-plan usage.
// Usage: npx tsx scripts/check-codex-engine.ts [shapes.json]
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AppServer, closeAllCodex } from '../src/core/codex';

const out = process.argv[2] ?? join(tmpdir(), 'codex-engine-shapes.json');
// The long path: Windows' Codex sandbox denies a short (8.3) path such as C:\Users\ALEX~1\..., which
// tmpdir() can return, so every command fails with "Access to the path ... is denied".
const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'quill-codex-')));
const samples: Record<string, unknown> = {};
const counts: Record<string, number> = {};
const results: [string, boolean, string][] = [];
const check = (name: string, ok: boolean, detail = '') => {
  results.push([name, ok, detail]);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`);
};
/** Keep the first sample per key; item notifications are keyed by item type too. */
const record = (key: string, value: unknown) => {
  counts[key] = (counts[key] ?? 0) + 1;
  if (!(key in samples)) samples[key] = value;
};
const keyOf = (method: string, p: any) => (p?.item?.type ? `${method} [${p.item.type}]` : method);

function open(): AppServer {
  const s = new AppServer();
  s.onExit = (why) => console.log(`(app-server ended: ${why})`);
  return s;
}

async function handshake(s: AppServer) {
  const init = await s.request('initialize', { clientInfo: { name: 'quill-check', title: 'quill-check', version: '1' } });
  record('response initialize', init);
  s.notify('initialized');
}

/** Resolves with turn/completed's params for `turnId` (or the next turn when unknown). */
function waitTurn(s: AppServer, onEvent: (method: string, p: any) => void, ms = 180_000): Promise<any> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('turn timed out')), ms);
    s.onNotify = (method, p) => {
      record(keyOf(method, p), p);
      onEvent(method, p);
      if (method === 'turn/completed') {
        clearTimeout(timer);
        resolve(p);
      }
    };
  });
}

async function main() {
  console.log(`folder ${dir}`);
  const s = open();
  const requests: { method: string; params: any }[] = [];
  s.onRequest = (method, params) => {
    record(`request ${method}`, params);
    requests.push({ method, params });
    console.log(`  << ${method} ${params.command ?? params.reason ?? ''}`);
    // Only the two approvals this run expects take { decision }; anything else is a failure to look at.
    if (method === 'item/commandExecution/requestApproval' || method === 'item/fileChange/requestApproval') return { decision: 'accept' };
    check(`unexpected request ${method}`, false);
    throw new Error(`not handled: ${method}`);
  };
  await handshake(s);

  const started = await s.request('thread/start', { cwd: dir, sandbox: 'workspace-write', approvalPolicy: 'untrusted' });
  record('response thread/start', started);
  const threadId: string = started.thread?.id;
  check('thread/start', !!threadId, `model ${started.model}`);

  // Turn 1: a command (asks under untrusted) and a file write.
  const t1done = waitTurn(s, (method, p) => {
    if (method === 'item/started') console.log(`  -- ${p.item.type}${p.item.command ? ` ${p.item.command}` : ''}`);
  });
  const t1 = await s.request('turn/start', {
    threadId,
    effort: 'low',
    input: [
      {
        type: 'text',
        text: 'Run the shell command `Get-ChildItem` (it may list nothing). Then create a file named note.txt in this folder containing the word hello, using your file-editing tool, not the shell. Reply with one short line.',
        text_elements: [],
      },
    ],
  });
  record('response turn/start', t1);
  const c1 = await t1done;
  check('turn 1 completed', c1.turn?.status === 'completed', c1.turn?.status);
  check('approval asked and answered', requests.length > 0, requests.map((r) => r.method).join(', '));
  const note = join(dir, 'note.txt');
  check('file written', existsSync(note), existsSync(note) ? readFileSync(note, 'utf8').trim() : 'no note.txt');

  // Turn 2: interrupted once it is producing output (not on the echoed userMessage), so the shape of a turn cut
  // mid-answer is recorded; after 8 s it is interrupted regardless.
  let turnId: string | undefined;
  let interrupted = false;
  const interrupt = () => {
    if (interrupted || !turnId) return;
    interrupted = true;
    s.request('turn/interrupt', { threadId, turnId }).then((r) => record('response turn/interrupt', r), (e) => check('turn/interrupt', false, e.message));
  };
  const t2done = waitTurn(s, (method) => {
    if (method === 'item/agentMessage/delta' || method === 'item/reasoning/summaryTextDelta' || method === 'item/commandExecution/outputDelta') interrupt();
  });
  const t2 = await s.request('turn/start', { threadId, effort: 'low', input: [{ type: 'text', text: 'Write the numbers 1 to 300, one per line.', text_elements: [] }] });
  turnId = t2.turn?.id;
  setTimeout(interrupt, 8000);
  const c2 = await t2done;
  check('turn 2 interrupted', c2.turn?.status === 'interrupted', c2.turn?.status);
  s.close();

  // Resume in a new process, as after an app restart.
  const r = open();
  r.onNotify = (method, p) => record(keyOf(method, p), p);
  await handshake(r);
  // excludeTurns + thread/turns/list: full-history hydration on resume is deprecated for paginated threads.
  const resumed = await r.request('thread/resume', { threadId, excludeTurns: true });
  record('response thread/resume', resumed);
  const page = await r.request('thread/turns/list', { threadId, sortDirection: 'asc', itemsView: 'full' });
  record('response thread/turns/list', page);
  const turns: any[] = page.data ?? [];
  check(
    'thread/resume',
    resumed.thread?.id === threadId && turns.length === 2,
    `${turns.length} turns: ${turns.map((t) => `${t.status} [${(t.items ?? []).map((i: any) => i.type).join(' ')}]`).join(' | ')}`,
  );
  const archived = await r.request('thread/archive', { threadId }).catch((e) => ({ error: String(e?.message ?? e) }));
  record('response thread/archive', archived);
  r.close();
}

main()
  .catch((e) => check('run', false, String(e?.message ?? e)))
  .finally(() => {
    closeAllCodex();
    writeFileSync(out, JSON.stringify({ version: 'codex-cli 0.170.0', counts, samples }, null, 2));
    console.log(`shapes -> ${out}`);
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {}
    const failed = results.filter((r) => !r[1]).length;
    console.log(failed ? `${failed} failed` : 'all passed');
    setTimeout(() => process.exit(failed ? 1 : 0), 200);
  });
