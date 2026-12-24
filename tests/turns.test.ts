// Turns, quoting and diffs in the chat, and the terminal's running lamp.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { activeTurnAt, activeTurnIndex, findInCalls, formatQuote, thoughtLine, thoughtPreview, turnInfo, userTurnsOf, withQuote } from '../src/core/turns';
import { parseDiffBlock } from '../src/core/renderers';
import { lastLine, TermBusy } from '../src/core/termbusy';
import type { Entry } from '../src/core/state';

const at = new Date(0);
const call = (name: string, arg: string, status: 'ok' | 'error' | 'running' = 'ok') => ({ id: `${name}${arg}`, name, summary: arg, arg, at, status });
const E = (id: number, e: object) => ({ id, ...e }) as Entry;
const CHAT = [
  E(1, { kind: 'user', at, text: 'Fix the\n  tests ' }),
  E(2, { kind: 'tools', at, calls: [call('Read', 'a.ts'), call('Edit', 'a.ts'), call('Edit', 'a.ts'), call('Write', 'b.ts'), call('Edit', 'c.ts', 'error'), call('TodoWrite', '')] }),
  E(3, { kind: 'turn', at, text: '12s' }),
  E(4, { kind: 'user', at, text: 'Again' }),
  E(5, { kind: 'error', at, text: 'boom' }),
  E(6, { kind: 'user', at, text: 'And now' }),
  E(7, { kind: 'tools', at, calls: [call('Bash', 'npm test', 'running'), call('Read', 'd.ts')] }),
];

describe('the pinned prompt', () => {
  const tops = [-900, -400, 108, 700];
  test('following the bottom it is the latest, wherever its row is', () => {
    assert.equal(activeTurnIndex(tops, 100, true), 3);
    assert.equal(activeTurnIndex([500], 0, true), 0);
  });
  test('scrolled up it is the last one at or above the top', () => {
    assert.equal(activeTurnIndex(tops, 100, false), 2); // exactly where a jump leaves it
    assert.equal(activeTurnIndex(tops, 99, false), 1);
    assert.equal(activeTurnIndex(tops, 5000, false), 3);
  });
  test('above the first it is the first; none without prompts', () => {
    assert.equal(activeTurnIndex(tops, -2000, false), 0);
    assert.equal(activeTurnIndex([], 0, true), -1);
    assert.equal(activeTurnIndex([], 0, false), -1);
  });
  test('agrees with a plain scan and reads few rows', () => {
    const many = Array.from({ length: 500 }, (_, i) => i * 37);
    for (const v of [-50, 0, 28, 29, 30, 9000, 18462, 99999]) {
      let reads = 0;
      const got = activeTurnAt(many.length, (i) => (reads++, many[i]), v, false);
      assert.equal(got, Math.max(0, many.filter((t) => t <= v + 8).length - 1));
      assert.ok(reads <= 9, String(reads));
    }
  });
});

describe('thinking in one line', () => {
  test('the last finished sentence, not the one still being written', () => {
    assert.equal(thoughtPreview(''), '');
    assert.equal(thoughtPreview('Checking how'), 'Checking how');
    assert.equal(thoughtPreview('**Reading Pane.tsx**\n\nIt tracks scroll. Now I'), 'It tracks scroll.');
    assert.equal(thoughtPreview('It tracks scroll. Now the bar.'), 'Now the bar.');
  });
  test('cut at a word', () => {
    const l = thoughtLine('word '.repeat(60));
    assert.ok(l.length <= 141 && l.endsWith('word\u2026'));
  });
});

describe('find', () => {
  const run = { ...call('Bash', 'npm test'), result: { summary: '3 lines', body: ['ok', 'Needle here'] } };
  const chat = [undefined, E(1, { kind: 'tools', at, calls: [call('Read', 'needle.ts'), run, call('Read', 'other.ts')] })] as (Entry | undefined)[];
  test('groups open for a hit in a call or its output, rows only for output', () => {
    assert.deepEqual(findInCalls(chat, 'NEEDLE'), { groups: ['Readneedle.ts', 'Bashnpm test'], rows: ['Bashnpm test'] });
    assert.deepEqual(findInCalls(chat, 'absent'), { groups: [], rows: [] });
    assert.deepEqual(findInCalls(chat, 'n'), { groups: [], rows: [] });
  });
});

describe('turns', () => {
  test('each prompt with its files and errors', () => {
    const t = userTurnsOf([undefined, ...CHAT]);
    assert.deepEqual(t.map((x) => [x.n, x.eid, x.text, x.files, x.error]), [[1, '1', 'Fix the tests', 2, false], [2, '4', 'Again', 0, true], [3, '6', 'And now', 0, false]]);
    assert.deepEqual(userTurnsOf([]), []);
    assert.deepEqual(userTurnsOf([CHAT[1]]), []);
  });
  test('what happened under one', () => {
    const a = turnInfo(CHAT, '1');
    assert.deepEqual([a.calls, a.took], [5, '12s']);
    const last = turnInfo(CHAT);
    assert.deepEqual([last.calls, last.took, last.step?.name], [2, undefined, 'Bash']);
    assert.equal(turnInfo([]).calls, 0);
  });
});

test('quotes', () => {
  assert.equal(formatQuote('\n\n one\r\n\ntwo  \n\n'), '>  one\n>\n> two');
  assert.equal(formatQuote(' \n '), '');
  assert.equal(withQuote('', 'a'), '> a\n\n');
  assert.equal(withQuote('hi \n', 'a'), 'hi\n\n> a\n\n');
  assert.equal(withQuote('hi', '  '), 'hi');
});

describe('diff blocks', () => {
  test('a git diff', () => {
    const r = parseDiffBlock(['diff --git a/x.ts b/x.ts', 'index 12ab..34cd 100644', '--- a/x.ts', '+++ b/x.ts', '@@ -3,3 +3,3 @@ fn', ' a', '--- sql note', '+b', ' c', 'diff --git a/y b/y', 'deleted file mode 100644', '--- a/y', '+++ /dev/null', '@@ -1 +0,0 @@', '-z'].join('\n'))!;
    assert.deepEqual(r.map((x) => `${x.kind} ${x.n ?? ''} ${x.text}`), [
      'file  x.ts', 'meta  index 12ab..34cd 100644', 'hunk  @@ -3,3 +3,3 @@ fn', 'ctx 3 a', 'del 4 -- sql note', 'add 4 b', 'ctx 5 c',
      'file  y', 'meta  deleted file mode 100644', 'hunk  @@ -1 +0,0 @@', 'del 1 z',
    ]);
  });
  test('a loose one, and text that is none', () => {
    assert.deepEqual(parseDiffBlock('const a = 1;\n-old\n+new\n')?.map((x) => [x.kind, x.text, x.n]), [['ctx', 'const a = 1;', undefined], ['del', 'old', undefined], ['add', 'new', undefined]]);
    assert.equal(parseDiffBlock('nothing\nhere'), undefined);
    assert.equal(parseDiffBlock(''), undefined);
  });
});

describe('a terminal running a command', () => {
  test('the last line behind the control sequences', () => {
    assert.equal(lastLine('\x1b]0;title\x07\x1b[32mPS C:\\Dev>\x1b[0m '), 'PS C:\\Dev>');
    assert.equal(lastLine('out\x1b[5;1HC:\\x>'), 'C:\\x>');
    assert.equal(lastLine('10%\r20%'), '20%');
  });
  test('from Enter to the next prompt', () => {
    const b = new TermBusy();
    let s = 'PS C:\\Dev> ';
    b.input('n', s);
    s += 'npm test';
    b.input('\r', s);
    b.output(s);
    assert.equal(b.busy, true);
    b.output((s += '\r\n10 tests'));
    assert.equal(b.busy, true);
    b.output((s += '\r\nPS C:\\Dev> '));
    assert.equal(b.busy, false);
  });
  test('a prompt with its own ending', () => {
    const b = new TermBusy();
    b.input('ls\r', 'dev main :');
    b.output('dev main :ls\r\na > b >');
    assert.equal(b.busy, true);
    b.output('dev main :ls\r\na\r\ndev main :');
    assert.equal(b.busy, false);
  });
});

test('a prompt another session sent is listed by who and its own words', () => {
  const at = new Date();
  assert.deepEqual(userTurnsOf([{ kind: 'user', at, id: 1, text: '[From Opus] Look\nhere' }, { kind: 'user', at, id: 2, text: 'mine' }] as never).map((t) => [t.from, t.text]), [['From Opus', 'Look here'], [undefined, 'mine']]);
});
