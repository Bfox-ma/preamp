import assert from 'node:assert/strict';
import fs, { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { laterWriter } from '../src/main/laterwriter';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Up to 10 s for what is due, however busy the machine. */
async function until(what: string, ok: () => boolean) {
  for (const end = Date.now() + 10_000; !ok(); await wait(5)) assert.ok(Date.now() < end, `never: ${what}`);
}
const holds = (f: string, text: string) => () => existsSync(f) && readFileSync(f, 'utf8') === text;
function dir(t: TestContext) {
  const d = mkdtempSync(join(tmpdir(), 'laterwriter-'));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  return d;
}
/** Every rename refused, as while a reader has the file open. tried(): how many so far. */
function refused(t: TestContext) {
  const real = fs.renameSync;
  let n = 0;
  fs.renameSync = () => { n++; throw new Error('EPERM'); };
  syncBuiltinESMExports();
  const back = () => ((fs.renameSync = real), syncBuiltinESMExports());
  t.after(back);
  return { back, tried: () => n };
}

test('written after the delay, or at once by flush, and no temp file stays', async (t) => {
  const d = dir(t);
  let v = 'one';
  const w = laterWriter(() => join(d, 'f.json'), () => v, 20);
  w.schedule();
  assert.deepEqual(readdirSync(d), [], 'not before the delay');
  await until('written', holds(join(d, 'f.json'), 'one'));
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
  const { back, tried } = refused(t);
  w.schedule();
  await until('a second try after a refused one', () => tried() >= 2);
  w.flush();
  assert.equal(readFileSync(f, 'utf8'), 'old');
  const before = tried();
  w.schedule();
  await until('refused again', () => tried() > before);
  assert.equal(readFileSync(f, 'utf8'), 'old');
  back();
  await until('written once renames work', holds(f, 'new'));
  assert.deepEqual(readdirSync(d), ['f.json']);
});

test('otherwise a refused rename falls back to a plain write', async (t) => {
  const d = dir(t);
  mkdirSync(d, { recursive: true });
  const w = laterWriter(() => join(d, 'f.json'), () => 'new', 10);
  const { tried } = refused(t);
  w.schedule();
  await until('written', holds(join(d, 'f.json'), 'new'));
  assert.equal(tried(), 1);
});
