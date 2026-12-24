// The secrets broker (src/main/secrets.ts, ADR 0036) against a stand-in Electron: saving, asking, granting, a real
// dev server and a real '!' command on every engine. No window, no tokens, about 20 seconds.
//   npx tsx --experimental-test-module-mocks --test scripts/check-secrets.ts
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';

const data = mkdtempSync(join(tmpdir(), 'quill-secrets-'));
const VALUE = 'postgres://app:test-secret-xyz@db/x';
const handlers: Record<string, (...a: unknown[]) => unknown> = {};
const flip = (b: Buffer) => Buffer.from(b.map((x) => x ^ 0x5a));
const src = (p: string) => new URL(`../src/${p}`, import.meta.url).href;
let answer: object = { behavior: 'allow' };
const asked: unknown[][] = [];
const lane = { id: 'l1', session: { hostAsk: async (...a: unknown[]) => (asked.push(a), answer) } };
mock.module('electron', { namedExports: { app: { getPath: () => data, on() {} }, safeStorage: { isEncryptionAvailable: () => true, encryptString: (s: string) => flip(Buffer.from(s)), decryptString: (b: Buffer) => flip(b).toString() } } });
mock.module(src('main/index.ts'), { namedExports: { DEMO: false, SNAPSHOT: undefined, lanes: [lane], laneName: () => 'Reach' } });
mock.module(src('main/ipc.ts'), { namedExports: { handle: (k: string, f: never) => (handlers[k] = f), on() {}, push() {} } });

test('secrets, end to end', async () => {
  const { requestEnv, secretsFor, dropGrants } = await import('../src/main/secrets');
  const req = (names: string[], reason = 'the API needs the database') => requestEnv(lane as never, { kind: 'env', names, reason });
  const save = (n: string, v: string) => handlers.secretSave(n, v) as { ok: boolean; error?: string };

  // Saving: encrypted, by name, never handed back.
  assert.equal(save('DATABASE_URL', VALUE).ok, true);
  assert.equal(save('PATH', VALUE).ok, false);
  assert.equal(save('API_KEY', 'abc').ok, false);
  assert.equal(save('API_KEY', 'key-000-111').ok, true);
  assert.deepEqual(handlers.secretNames(), ['API_KEY', 'DATABASE_URL']);
  assert.ok(!readFileSync(join(data, 'secrets.json'), 'utf8').includes('test-secret'));

  // Asking: nothing before a yes; no; the names and the reason in the box; every time.
  assert.equal(secretsFor('l1'), undefined);
  assert.match((await req(['NOPE'])).text, /Not saved: NOPE/);
  assert.equal(asked.length, 0);
  answer = { behavior: 'deny', message: 'use the fake one', typed: true };
  assert.match((await req(['DATABASE_URL'])).text, /said no: use the fake one/);
  assert.equal(secretsFor('l1'), undefined);
  answer = { behavior: 'allow', always: true };
  const yes = await req(['database_url']);
  assert.ok(yes.ok && yes.text.startsWith('Granted: DATABASE_URL (injected into environment; value not shown)') && !yes.text.includes('test-secret'));
  await req(['DATABASE_URL']);
  assert.equal(asked.length, 3);
  assert.deepEqual(asked[1].slice(0, 3), ['Secrets', 'DATABASE_URL', { variables: 'DATABASE_URL', reason: 'the API needs the database' }]);
  assert.deepEqual(Object.keys(secretsFor('l1')!.env), ['DATABASE_URL']);
  assert.equal(secretsFor('l2'), undefined);

  // '!' on every engine: the command has it; the row and what the agent gets do not show it.
  const { Session } = await import('../src/core/session');
  const { CodexEngine } = await import('../src/core/codexEngine');
  const { AcpEngine } = await import('../src/core/acpEngine');
  const opts = { noClaude: 'check', secrets: () => secretsFor('l1') };
  const shells = [Session, CodexEngine, AcpEngine].map(async (E) => {
    const e = new (E as unknown as new (cwd: string, o: object) => { shell(c: string): void; dispose(): void; state: { entries: { kind: string; running?: boolean; out?: string; err?: string }[] }; shellContext: string[] })(data, opts);
    e.shell('"got $($env:DATABASE_URL.Length) $env:DATABASE_URL"; Write-Error "bad $env:DATABASE_URL"');
    const row = () => e.state.entries.find((x) => x.kind === 'shell')!;
    for (let i = 0; i < 200 && row().running !== false; i++) await new Promise((r) => setTimeout(r, 100));
    const all = JSON.stringify([row(), e.shellContext]);
    assert.ok(row().out!.includes(`got ${VALUE.length} [DATABASE_URL hidden]`), `${E.name}: ${all}`);
    assert.ok(!/test-secret/.test(all), `${E.name}: ${all}`);
    e.dispose();
  });

  // A dev server: it has the value; its log, its file and the tool's answer do not.
  const { initServers, serverTool, stopAllServers, laneServers, serverLog, serverLogFile } = await import('../src/main/devservers');
  initServers({ secrets: secretsFor, listening: async () => new Set(), laneName: () => 'Reach', changed() {}, demo: false });
  writeFileSync(join(data, 's.cjs'), `const v=process.env.DATABASE_URL;process.stdout.write('len '+v.length+' '+v.slice(0,12));setTimeout(()=>{console.log(v.slice(12)+' end');require('http').createServer((q,r)=>r.end('ok')).listen(process.env.PORT)},400);`);
  const server = (async () => {
    const r = await serverTool('l1', { action: 'start', command: 'node s.cjs', name: 'api', folder: data, kind: 'backend' });
    const id = laneServers('l1')[0]?.id;
    const seen = [r.text, (await serverTool('l1', { action: 'logs', name: 'api', folder: data })).text, serverLog(id).join('\n'), readFileSync(serverLogFile(id)!, 'utf8')];
    stopAllServers();
    assert.ok(r.ok, r.text);
    assert.ok(seen.slice(1).every((t) => t.includes(`len ${VALUE.length}`) && t.includes('[DATABASE_URL hidden] end')), seen.join('\n---\n'));
    assert.ok(seen.every((t) => !/test-secret/.test(t)), seen.join('\n---\n'));
  })();
  await Promise.all([...shells, server]);

  // Removed, or the session closed: gone. A damaged file is never written over.
  await req(['API_KEY']);
  handlers.secretRemove('database_url');
  assert.deepEqual(Object.keys(secretsFor('l1')!.env), ['API_KEY']);
  dropGrants('l1');
  assert.equal(secretsFor('l1'), undefined);
  assert.deepEqual(handlers.secretNames(), ['API_KEY']);
  assert.equal(existsSync(join(data, 'secrets.json.tmp')), false);
  await new Promise((r) => setTimeout(r, 1500)); // the stopped server lets go of the folder
  rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
});
