import assert from 'node:assert/strict';
import fs, { appendFileSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { matters, watchConversations } from '../src/main/convwatch';

const GAP = 150;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Up to 10 s for what is due, however busy the machine. */
async function until(what: string, ok: () => boolean) {
  for (const end = Date.now() + 10_000; !ok(); await wait(5)) assert.ok(Date.now() < end, `never: ${what}`);
}
/** No call for longer than GAP: what comes next is of a new event. */
async function quiet(calls: () => number) {
  const end = Date.now() + 10_000;
  for (let n = -1; n !== calls(); await wait(GAP * 2)) {
    assert.ok(Date.now() < end, 'never quiet');
    n = calls();
  }
}
function watched(t: TestContext, { make = true } = {}) {
  const top = mkdtempSync(join(tmpdir(), 'convwatch-'));
  const root = join(top, 'projects');
  const project = join(root, 'C--Dev-a');
  if (make) mkdirSync(project, { recursive: true });
  let calls = 0;
  const w = watchConversations(root, () => calls++, { settle: 40, gap: GAP, retry: 60 });
  t.after(() => (w.close(), rmSync(top, { recursive: true, force: true })));
  return { top, root, project, close: w.close, calls: () => calls };
}

test('what counts as a change', () => {
  assert.ok(matters('rename', 'p\\a.jsonl') && matters('rename', 'p\\a\\archived.json') && matters('change', 'p\\a\\archived.json') && matters('rename', 'p') && matters('change', null));
  assert.ok(!matters('change', 'p\\a.jsonl') && !matters('rename', 'p\\a\\tool.txt') && !matters('change', 'p'));
});

test('a new, a replaced and a deleted transcript are heard; one that grows is not', async (t) => {
  const w = watched(t);
  await wait(60);
  const f = join(w.project, 'a.jsonl');
  const heard = async (what: string, act: () => void, yes = true) => {
    await quiet(w.calls);
    const n = w.calls();
    act();
    if (yes) return until(what, () => w.calls() > n);
    await wait(400);
    assert.equal(w.calls(), n, what);
  };
  await heard('new', () => writeFileSync(f, '1\n'));
  await heard('grows', () => appendFileSync(f, '2\n'), false);
  await heard('replaced', () => (writeFileSync(`${f}.tmp`, '3\n'), renameSync(`${f}.tmp`, f)));
  mkdirSync(join(w.project, 'a'));
  writeFileSync(join(w.project, 'a', 'archived.json'), '{}');
  await heard('archive record replaced', () => (writeFileSync(join(w.project, 'a', 'x.tmp'), '{}'), renameSync(join(w.project, 'a', 'x.tmp'), join(w.project, 'a', 'archived.json'))));
  await heard('deleted', () => rmSync(f));
});

test('the cadence under a steady stream, on a clock and events of the test', (t) => {
  let event = (_type: string, _name: string) => {};
  const real = fs.watch;
  fs.watch = ((_dir: string, _opts: object, on: typeof event) => ((event = on), { on() {}, unref() {}, close() {} })) as unknown as typeof fs.watch;
  syncBuiltinESMExports();
  t.after(() => ((fs.watch = real), syncBuiltinESMExports()));
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1e6 });
  const at: number[] = [];
  const w = watchConversations(tmpdir(), () => at.push(Date.now() - 1e6), { settle: 40, gap: GAP, retry: 1e6 });
  for (let ms = 0; ms < 700; ms += 10, t.mock.timers.tick(10)) event('rename', 'p\\a.jsonl');
  assert.deepEqual(at, [40, 190, 340, 490, 640], 'settle after the first event, then every gap');
  for (let ms = 0; ms < 2000; ms += 10) t.mock.timers.tick(10);
  assert.deepEqual(at.slice(5), [790], 'one after the last event, and no more');
  w.close();
});

test('a real stream: the last event has a call after it', async (t) => {
  const w = watched(t);
  await wait(60);
  for (let i = 0; i < 40; i++, await wait(10)) writeFileSync(join(w.project, `s${i}.jsonl`), '');
  writeFileSync(join(w.project, 'last.jsonl'), '');
  const during = w.calls();
  await until('one after the last event', () => w.calls() > during);
});

test('a root that comes later, or is replaced, is picked up; closed, nothing is', async (t) => {
  const w = watched(t, { make: false });
  await wait(150);
  assert.equal(w.calls(), 0);
  mkdirSync(w.project, { recursive: true });
  await until('found', () => w.calls() > 0);
  await quiet(w.calls);
  const old = w.calls();
  renameSync(w.root, join(w.top, 'old'));
  mkdirSync(w.project, { recursive: true });
  await until('the new folder found', () => w.calls() > old);
  await quiet(w.calls);
  const n = w.calls();
  writeFileSync(join(w.project, 'b.jsonl'), '');
  await until('hears the new folder', () => w.calls() > n);
  w.close();
  const m = w.calls();
  writeFileSync(join(w.project, 'c.jsonl'), '');
  await wait(300);
  assert.equal(w.calls(), m);
});
