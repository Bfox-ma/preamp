import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { matters, watchConversations } from '../src/main/convwatch';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
function watched(t: TestContext, { make = true } = {}) {
  const top = mkdtempSync(join(tmpdir(), 'convwatch-'));
  const root = join(top, 'projects');
  const project = join(root, 'C--Dev-a');
  if (make) mkdirSync(project, { recursive: true });
  let calls = 0;
  const w = watchConversations(root, () => calls++, { settle: 40, gap: 150, retry: 60 });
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
    const n = w.calls();
    act();
    await wait(400);
    assert.equal(w.calls() > n, yes, what);
  };
  await heard('new', () => writeFileSync(f, '1\n'));
  await heard('grows', () => appendFileSync(f, '2\n'), false);
  await heard('replaced', () => (writeFileSync(`${f}.tmp`, '3\n'), renameSync(`${f}.tmp`, f)));
  mkdirSync(join(w.project, 'a'));
  writeFileSync(join(w.project, 'a', 'archived.json'), '{}');
  await wait(300);
  await heard('archive record replaced', () => (writeFileSync(join(w.project, 'a', 'x.tmp'), '{}'), renameSync(join(w.project, 'a', 'x.tmp'), join(w.project, 'a', 'archived.json'))));
  await heard('deleted', () => rmSync(f));
});

test('a steady stream does not hold the call off, and the last event has one after it', async (t) => {
  const w = watched(t);
  await wait(60);
  let i = 0;
  const end = Date.now() + 700;
  while (Date.now() < end) {
    writeFileSync(join(w.project, `s${i++}.jsonl`), '');
    await wait(10);
  }
  const during = w.calls();
  assert.ok(during >= 2 && during <= 8, `${during} calls`);
  await wait(250);
  assert.ok(w.calls() > during);
});

test('a root that comes later, or is replaced, is picked up; closed, nothing is', async (t) => {
  const w = watched(t, { make: false });
  await wait(150);
  assert.equal(w.calls(), 0);
  mkdirSync(w.project, { recursive: true });
  await wait(300);
  assert.ok(w.calls() > 0, 'found');
  renameSync(w.root, join(w.top, 'old'));
  mkdirSync(w.project, { recursive: true });
  await wait(400);
  const n = w.calls();
  writeFileSync(join(w.project, 'b.jsonl'), '');
  await wait(400);
  assert.ok(w.calls() > n, 'hears the new folder');
  w.close();
  const m = w.calls();
  writeFileSync(join(w.project, 'c.jsonl'), '');
  await wait(300);
  assert.equal(w.calls(), m);
});
