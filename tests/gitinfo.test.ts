// Details' Git unit (src/core/gitinfo.ts): what git prints, as numbers and rows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GIT_ARGS, parseGitLog, parseGitStatus, treeWords } from '../src/core/gitinfo';

test('branch, upstream, ahead and behind, and each kind of file', () => {
  const s = parseGitStatus(
    [
      '# branch.oid 1234567890',
      '# branch.head feature/x',
      '# branch.upstream origin/feature/x',
      '# branch.ab +2 -1',
      '1 .M N... 100644 100644 100644 aaa aaa src/a.ts',
      '1 M. N... 100644 100644 100644 aaa bbb src/b.ts',
      '1 MM N... 100644 100644 100644 aaa bbb src/c.ts',
      '2 R. N... 100644 100644 100644 aaa aaa R100 src/new.ts\tsrc/old.ts',
      'u UU N... 100644 100644 100644 100644 a b c src/d.ts',
      '? notes.txt',
      '',
    ].join('\r\n'),
  );
  assert.deepEqual(s, { branch: 'feature/x', upstream: 'origin/feature/x', ahead: 2, behind: 1, changed: 5, staged: 3, modified: 3, untracked: 1 });
  assert.equal(treeWords(s), '5 modified \u00b7 1 untracked');
});

test('a local branch, a detached head, a clean tree', () => {
  const local = parseGitStatus('# branch.oid (initial)\n# branch.head main\n');
  assert.deepEqual([local.branch, local.upstream, local.ahead, local.behind], ['main', undefined, 0, 0]);
  assert.equal(treeWords(local), 'Clean');
  assert.equal(parseGitStatus('# branch.head (detached)').branch, undefined);
});

test('the log: subjects with anything in them, nothing for no commits', () => {
  assert.deepEqual(parseGitLog('4f1c2ab\x1fFix: a | b "c"\x1f1700000000\n9be03d1\x1f\x1f1690000000\n'), [
    { hash: '4f1c2ab', subject: 'Fix: a | b "c"', at: 1700000000 },
    { hash: '9be03d1', subject: '', at: 1690000000 },
  ]);
  assert.deepEqual(parseGitLog(''), []);
});

test('no action pushes, and Pull only fast-forwards', () => {
  assert.ok(!Object.values(GIT_ARGS).some((a) => a[0] === 'push'));
  assert.deepEqual(GIT_ARGS.pull, ['pull', '--ff-only']);
});
