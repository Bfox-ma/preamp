import assert from 'node:assert/strict';
import fs, { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { laterWriter } from '../src/main/laterwriter';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
function dir(t: TestContext) {
  const d = mkdtempSync(join(tmpdir(), 'laterwriter-'));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  return d;
}
/** Every rename refused, as while a reader has the file open. */
function refused(t: TestContext) {
  const real = fs.renameSync;
  fs.renameSync = () => { throw new Error('EPERM'); };
  syncBuiltinESMExports();
  const back = () => ((fs.renameSync = real), syncBuiltinESMExports());
  t.after(back);
  return back;
}

test('written after the delay, or at once by flush, and no temp file stays', async (t) => {
  const d = dir(t);
  let v = 'one';
  const w = laterWriter(() => join(d, 'f.json'), () => v, 20);
  w.schedule();
  await wait(150);
  assert.equal(readFileSync(join(d, 'f.json'), 'utf8'), 'one');
  v = 'two';
  w.schedule();
  w.flush();
  assert.equal(readFileSync(join(d, 'f.json'), 'utf8'), 'two');
  assert.deepEqual(readdirSync(d), ['f.json']);
});

test('whole: a refused rename leaves the old file as it was, and the write comes later', async (t) => {
  const d = dir(t);
  const f = join(d, 'f.json');
  writeFileSync(f, 'old');
  const w = laterWriter(() => f, () => 'new', 20, { whole: true });
  const back = refused(t);
  w.schedule();
  await wait(100);
  w.flush();
  assert.equal(readFileSync(f, 'utf8'), 'old');
  w.schedule();
  await wait(60);
  back();
  await wait(200);
  assert.equal(readFileSync(f, 'utf8'), 'new');
  assert.deepEqual(readdirSync(d), ['f.json']);
});

test('otherwise a refused rename falls back to a plain write', async (t) => {
  const d = dir(t);
  mkdirSync(d, { recursive: true });
  const w = laterWriter(() => join(d, 'f.json'), () => 'new', 10);
  refused(t);
  w.schedule();
  await wait(100);
  assert.equal(readFileSync(join(d, 'f.json'), 'utf8'), 'new');
});
