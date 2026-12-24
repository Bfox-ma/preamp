// Smoke test for a Codex engine: drives `codex app-server` (JSON-RPC over stdio, one JSON object per
// line) the way a Codex session would: initialize, list models, read plan limits, start a thread,
// run one read-only turn and print every event. Spends a little ChatGPT-plan usage.
// Usage: npx tsx scripts/check-codex.ts [folder] [prompt]
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

const cwd = process.argv[2] ?? process.cwd();
const prompt = process.argv[3] ?? 'List the files in this folder (one shell command), then say in one line what this project is.';

const proc = spawn('codex', ['app-server'], { cwd, shell: process.platform === 'win32', stdio: ['pipe', 'pipe', 'pipe'] });
proc.stderr.on('data', (d) => process.stderr.write(`[stderr] ${d}`));

let nextId = 1;
const waiting = new Map<number, (r: { result?: any; error?: any }) => void>();
const send = (msg: object) => proc.stdin.write(JSON.stringify(msg) + '\n');
const request = (method: string, params?: unknown) =>
  new Promise<any>((resolve, reject) => {
    const id = nextId++;
    waiting.set(id, (r) => (r.error ? reject(new Error(`${method}: ${JSON.stringify(r.error)}`)) : resolve(r.result)));
    send({ id, method, params });
  });

let done: () => void;
const turnDone = new Promise<void>((r) => (done = r));
const short = (v: unknown, n = 160) => { const s = typeof v === 'string' ? v : JSON.stringify(v); return s.length > n ? s.slice(0, n) + '…' : s; };

createInterface({ input: proc.stdout }).on('line', (line) => {
  let msg: any;
  try { msg = JSON.parse(line); } catch { console.log('[non-json]', short(line)); return; }
  if (msg.id !== undefined && !msg.method) { waiting.get(msg.id)?.(msg); waiting.delete(msg.id); return; }
  if (msg.id !== undefined && msg.method) {
    // Server -> client request: an approval box in the app. Here we decline so nothing is changed.
    console.log(`<< REQUEST ${msg.method}`, short(msg.params, 300));
    send({ id: msg.id, result: { decision: 'decline' } });
    return;
  }
  const p = msg.params ?? {};
  switch (msg.method) {
    case 'item/agentMessage/delta': process.stdout.write(p.delta); break;
    case 'item/started': console.log(`\n-- item/started ${p.item?.type}`, short(p.item?.command ?? p.item?.tool ?? '')); break;
    case 'item/completed': console.log(`\n-- item/completed ${p.item?.type}`, p.item?.type === 'commandExecution' ? `exit ${p.item.exitCode} ${p.item.durationMs}ms` : ''); break;
    case 'turn/completed': console.log(`\n== turn/completed ${p.turn?.status} ${p.turn?.durationMs ?? ''}ms`, p.turn?.error ? short(p.turn.error) : ''); done(); break;
    case 'thread/tokenUsage/updated': console.log(`\n-- tokens`, short(p.tokenUsage ?? p)); break;
    case 'account/rateLimits/updated': console.log(`\n-- limits`, short(p, 300)); break;
    default: console.log(`-- ${msg.method}`, short(p));
  }
});

async function main() {
  const init = await request('initialize', { clientInfo: { name: 'check-codex', title: 'check-codex', version: '0.0.1' } });
  console.log('initialize ->', short(init, 300));
  send({ method: 'initialized' });

  const models = await request('model/list', {}).catch((e) => ({ error: String(e) }));
  console.log('model/list ->', short((models.data ?? models.models ?? models), 400));
  const limits = await request('account/rateLimits/read').catch((e) => ({ error: String(e) }));
  console.log('account/rateLimits/read ->', short(limits, 500));

  const started = await request('thread/start', { cwd, sandbox: 'read-only', approvalPolicy: 'on-request', ephemeral: true });
  console.log('thread/start ->', short({ thread: started.thread?.id, model: started.model, sandbox: started.sandbox }, 300));

  await request('turn/start', { threadId: started.thread.id, input: [{ type: 'text', text: prompt, text_elements: [] }] });
  await Promise.race([turnDone, new Promise((_, rej) => setTimeout(() => rej(new Error('turn timed out after 180 s')), 180_000))]);
}

main()
  .catch((e) => { console.error('FAILED', e); process.exitCode = 1; })
  .finally(() => proc.kill());
