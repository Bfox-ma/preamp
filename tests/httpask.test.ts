// The chat's Request rack, main side (src/main/httpask.ts), against a small server on this machine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { httpAsk, MAX_BODY } from '../src/main/httpask';

test('asks this machine, and nothing else', async () => {
  const hits: string[] = [];
  const s = createServer((q, r) => {
    hits.push(q.url!);
    if (q.url === '/slow') return;
    if (q.url === '/away') return void r.writeHead(302, { location: 'https://example.com/' }).end();
    if (q.url === '/big') return void r.end('x'.repeat(MAX_BODY + 5000));
    if (q.url === '/bin') return void r.end(Buffer.from([1, 0, 2]));
    if (q.url === '/no') return void r.writeHead(500).end('oops');
    let body = '';
    q.on('data', (d) => (body += d)).on('end', () => r.setHeader('content-type', 'application/json; charset=utf-8').end(JSON.stringify({ m: q.method, h: q.headers['x-a'], host: q.headers.host, body })));
  });
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  const at = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
  const ask = (path: string, more = {}) => httpAsk({ method: 'GET', url: `${at}${path}`, headers: {}, ...more }, 700);
  try {
    const [ok, away, big, bin, no, slow] = await Promise.all([ask('/', { method: 'POST', headers: { 'X-A': '1', Host: 'evil.com' }, body: '{}' }), ask('/away'), ask('/big'), ask('/bin'), ask('/no'), ask('/slow')]);
    assert.ok('status' in ok && ok.status === 200 && ok.type === 'application/json');
    assert.deepEqual(JSON.parse(ok.text), { m: 'POST', h: '1', host: at.slice(7), body: '{}' });
    assert.ok('status' in away && away.status === 302 && away.location === 'https://example.com/');
    assert.ok('status' in big && big.cut && big.size === MAX_BODY && big.text.length === MAX_BODY);
    assert.ok('status' in bin && bin.text === '' && bin.size === 3);
    assert.ok('status' in no && no.status === 500 && no.text === 'oops');
    assert.deepEqual(slow, { error: 'No answer in 1 seconds.' });
    const before = hits.length;
    for (const url of ['https://example.com/', 'http://192.168.1.4/', 'http://localhost.evil.com/', `http://a:b@${at.slice(7)}/`, 'file:///c:/x']) assert.match((await httpAsk({ method: 'GET', url, headers: {} }) as { error: string }).error, /Only http/, url);
    assert.match((await ask('/', { method: 'TRACE' }) as { error: string }).error, /not a method/);
    assert.equal(hits.length, before);
  } finally {
    s.closeAllConnections();
    await new Promise((r) => s.close(r));
  }
  // A port nothing has listened on: asking `at` again would reuse fetch's pooled connection to the closed server, which
  // Windows reports as a reset rather than a refusal.
  const gone = createServer();
  await new Promise<void>((r) => gone.listen(0, '127.0.0.1', r));
  const free = (gone.address() as AddressInfo).port;
  await new Promise((r) => gone.close(r));
  assert.deepEqual(await httpAsk({ method: 'GET', url: `http://127.0.0.1:${free}/`, headers: {} }, 700), { error: 'Nothing is listening on that port.' });
});
