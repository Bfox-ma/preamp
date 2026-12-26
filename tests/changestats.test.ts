import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { changeStatsOf } from '../src/main/changestats';

const dir = mkdtempSync(join(tmpdir(), 'changestats-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const run = (args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'core.autocrlf=false', '-c', 'core.quotepath=off', ...args], { cwd: dir, encoding: 'utf8' });
const put = (name: string, text: string) => writeFileSync(join(dir, name), text);
const lines = (n: number, tag = 'line') => Array.from({ length: n }, (_, i) => `${tag} ${i}\n`).join('');
const stats = (paths: string[], head = true) =>
  changeStatsOf(dir, paths, async (a) => run(a), async () => head, async (f) => ({ lines: readFileSync(f, 'utf8').split('\n').length - 1, binary: false }));

test('against HEAD: edited, new, deleted, moved, unchanged, and what git cannot measure', async () => {
  run(['init', '-q']);
  put('.gitignore', 'secret.txt\n');
  for (const f of ['Edited.ts', 'gone.ts', 'same.ts', 'Old.ts']) put(f, lines(20, f));
  run(['add', '-A']);
  run(['commit', '-q', '-m', 'one']);
  put('Edited.ts', lines(20, 'Edited.ts') + 'more\n');
  put('new.ts', lines(3));
  put('secret.txt', 'x\n');
  unlinkSync(join(dir, 'gone.ts'));
  renameSync(join(dir, 'Old.ts'), join(dir, 'Moved.ts'));
  put('Moved.ts', lines(20, 'Old.ts') + 'extra\n');
  run(['add', '-A', '--', 'Old.ts', 'Moved.ts']);

  const all = await stats(['Edited.ts', 'new.ts', 'gone.ts', 'same.ts', 'Old.ts', 'Moved.ts', 'secret.txt', 'never.ts']);
  assert.deepEqual(Object.fromEntries(Object.entries(all).map(([k, v]) => [k, [v.add, v.del, v.status]])), {
    'edited.ts': [1, 0, undefined],
    'new.ts': [3, 0, 'new'],
    'gone.ts': [0, 20, 'deleted'],
    'same.ts': [0, 0, 'same'],
    'old.ts': [0, 0, 'renamed'],
    'moved.ts': [1, 0, 'renamed'],
    'never.ts': [0, 0, 'same'],
  });
  const old = (await stats(['Old.ts']))['old.ts']!;
  assert.deepEqual([old.add, old.del, old.status], [1, 0, 'renamed']);
});

test('no repo: nothing is measured', async () => {
  assert.deepEqual(await changeStatsOf(dir, ['same.ts'], async () => Promise.reject(new Error('no git')), async () => true, async () => ({ lines: 0, binary: false })), {});
});
