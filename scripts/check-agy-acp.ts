// Real-run protocol check of the Antigravity CLI's ACP server (`agy acp`, Agent Client Protocol over stdio), phase 1 of
// docs/antigravity-plan.md. Spends a little of the signed-in Google plan. In a temp folder: initialize, session/new, a
// turn that runs a command and edits a file (permission requests answered Allow), a second turn cancelled once output
// streams, then a fresh process that loads the session and asks what was done. Every message is written to a log so
// the event shapes can be read. Usage: npx tsx scripts/check-agy-acp.ts [agy.exe] [log.ndjson]
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, appendFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const AGY = process.argv[2] || join(process.env.LOCALAPPDATA ?? '', 'Microsoft/WinGet/Packages/Google.AntigravityCLI_Microsoft.Winget.Source_8wekyb3d8bbwe/agy.exe');
const LOG = process.argv[3] ?? join(tmpdir(), `agy-acp-${Date.now()}.ndjson`);
const dir = mkdtempSync(join(tmpdir(), 'agy-acp-'));
writeFileSync(join(dir, 'hello.txt'), 'the old value\n');
writeFileSync(LOG, '');

type Msg = { id?: number | string; method?: string; params?: any; result?: any; error?: any };
const seen = new Map<string, number>();
const note = (k: string) => seen.set(k, (seen.get(k) ?? 0) + 1);

function start(label: string) {
  const p = spawn(AGY, ['acp'], { cwd: dir, stdio: ['pipe', 'pipe', 'pipe'] });
  let buf = '';
  let next = 1;
  const waiting = new Map<number, (m: Msg) => void>();
  const listeners: ((m: Msg) => void)[] = [];
  const send = (m: Msg) => {
    appendFileSync(LOG, `${JSON.stringify({ dir: 'out', label, m })}\n`);
    p.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
  };
  p.stderr!.on('data', (d) => appendFileSync(LOG, `${JSON.stringify({ dir: 'stderr', label, text: String(d).slice(0, 2000) })}\n`));
  p.stdout!.on('data', (d) => {
    buf += String(d);
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      let m: Msg;
      try {
        m = JSON.parse(line);
      } catch {
        appendFileSync(LOG, `${JSON.stringify({ dir: 'junk', label, line: line.slice(0, 500) })}\n`);
        continue;
      }
      appendFileSync(LOG, `${JSON.stringify({ dir: 'in', label, m })}\n`);
      if (m.method === 'session/update') note(`update:${m.params?.update?.sessionUpdate}`);
      else if (m.method) note(`${m.id !== undefined ? 'request' : 'notify'}:${m.method}`);
      if (m.id !== undefined && !m.method && waiting.has(Number(m.id))) {
        waiting.get(Number(m.id))!(m);
        waiting.delete(Number(m.id));
      } else if (m.method && m.id !== undefined) onRequest(m, send);
      listeners.forEach((f) => f(m));
    }
  });
  const call = (method: string, params: unknown, ms = 180_000) =>
    new Promise<Msg>((res, rej) => {
      const id = next++;
      const t = setTimeout(() => rej(new Error(`${method} timed out`)), ms);
      waiting.set(id, (m) => (clearTimeout(t), res(m)));
      send({ id, method, params });
    });
  return { p, call, send, on: (f: (m: Msg) => void) => listeners.push(f) };
}

// The agent asks the client: permissions (allow once), file reads and writes inside the temp folder.
function onRequest(m: Msg, send: (m: Msg) => void) {
  const r = (result: unknown) => send({ id: m.id, result });
  if (m.method === 'session/request_permission') {
    const opts: { optionId: string; kind?: string }[] = m.params?.options ?? [];
    const pick = opts.find((o) => o.kind === 'allow_once') ?? opts.find((o) => /allow/.test(o.kind ?? '')) ?? opts[0];
    return r({ outcome: pick ? { outcome: 'selected', optionId: pick.optionId } : { outcome: 'cancelled' } });
  }
  if (m.method === 'fs/read_text_file') {
    const f = String(m.params?.path ?? '');
    return f.startsWith(dir) && existsSync(f) ? r({ content: readFileSync(f, 'utf8') }) : send({ id: m.id, error: { code: -32000, message: 'outside the test folder' } });
  }
  if (m.method === 'fs/write_text_file') {
    const f = String(m.params?.path ?? '');
    if (!f.startsWith(dir)) return send({ id: m.id, error: { code: -32000, message: 'outside the test folder' } });
    writeFileSync(f, String(m.params?.content ?? ''));
    return r(null);
  }
  send({ id: m.id, error: { code: -32601, message: `not supported in the check: ${m.method}` } });
}

const text = (t: string) => [{ type: 'text', text: t }];

void (async () => {
  console.log('folder', dir, '\nlog', LOG);
  const a = start('first');
  const init = await a.call('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: true, writeTextFile: true }, terminal: false } }, 60_000);
  console.log('initialize', JSON.stringify(init.result ?? init.error).slice(0, 1500));
  const ns = await a.call('session/new', { cwd: dir, mcpServers: [] }, 60_000);
  console.log('session/new', JSON.stringify(ns.result ?? ns.error).slice(0, 1500));
  const sid = ns.result?.sessionId;
  if (!sid) return void (a.p.kill(), console.log('no session id; stopping'));

  const t1 = await a.call('session/prompt', { sessionId: sid, prompt: text("Run the shell command `echo hi`, then in hello.txt change the word 'old' to 'new'. Reply in one short sentence.") });
  console.log('turn 1', JSON.stringify(t1.result ?? t1.error), '| hello.txt now:', JSON.stringify(readFileSync(join(dir, 'hello.txt'), 'utf8')));

  // Turn 2: cancel once something streams back.
  let cancelled = false;
  a.on((m) => {
    if (!cancelled && m.method === 'session/update' && /chunk|tool_call/.test(m.params?.update?.sessionUpdate ?? '')) {
      cancelled = true;
      a.send({ method: 'session/cancel', params: { sessionId: sid } });
    }
  });
  const t2 = await a.call('session/prompt', { sessionId: sid, prompt: text('Count slowly from 1 to 200, one number per line.') });
  console.log('turn 2 (cancelled)', JSON.stringify(t2.result ?? t2.error));
  a.p.kill();

  // A fresh process: load the session (if the agent can) and ask what happened.
  if (init.result?.agentCapabilities?.loadSession) {
    await new Promise((r) => setTimeout(r, 1500));
    const b = start('resume');
    await b.call('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: true, writeTextFile: true }, terminal: false } }, 60_000);
    const ld = await b.call('session/load', { sessionId: sid, cwd: dir, mcpServers: [] }, 90_000);
    console.log('session/load', JSON.stringify(ld.result ?? ld.error).slice(0, 600));
    const t3 = await b.call('session/prompt', { sessionId: sid, prompt: text('In one sentence: what did you change in hello.txt earlier?') });
    console.log('turn 3 (resumed)', JSON.stringify(t3.result ?? t3.error));
    b.p.kill();
  } else console.log('no loadSession capability');

  console.log('seen', JSON.stringify(Object.fromEntries(seen), null, 1));
  process.exit(0);
})().catch((e) => (console.error('FAILED', e), process.exit(1)));

export type { ChildProcess };
