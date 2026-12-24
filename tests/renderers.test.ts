// What the chat renderers recognise in a reply (src/core/renderers.ts).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { colorsIn, hasPlaceholder, htmlPagesIn, isLocalUrl, jsonBlock, jsonPath, measures, namedText, parseHttp, parseTree, svgOf, svgSize, timesIn, underRoot } from '../src/core/renderers';

describe('named things', () => {
  test('colours, not words or pull requests', () => {
    assert.deepEqual(colorsIn('Use #ff8166 and #3a9, then #FF8166 again.'), ['#ff8166', '#3a9']);
    for (const no of ['#add', '#bad', '#bed', '#cab', '#dad', '#ace', '#fee', '#123', '#3967', 'a#ff8166', '&#123;', 'x/#abc1']) assert.deepEqual(colorsIn(`see ${no} here`), [], no);
    assert.deepEqual(colorsIn('`#fee` and color: #bad; background: 1px solid #ace'), ['#fee', '#bad', '#ace']);
  });
  test('times of day, not durations', () => {
    const at = (t: string) => timesIn(t).map((x) => `${x.h}:${x.min}`);
    assert.deepEqual(at('resets 2:30 pm, then 12:05am'), ['14:30', '0:5']);
    assert.deepEqual(at('it resets at 13:06'), ['13:6']);
    for (const no of ['took 1:30', '0:45 long', 'ratio 16:09', 'src/a.ts:12:30', 'at 1:30', 'at 13:06:22', '2025-12-01T13:06']) assert.deepEqual(at(no), [], no);
  });
});

test('a command with a blank to fill in', () => {
  for (const yes of ['git switch <branch>', 'curl <your url>', 'npm i <pkg-name> --save', 'cp <a|b> x']) assert.equal(hasPlaceholder(yes), true, yes);
  for (const no of ['sort <in.txt >out.txt', 'cat <<EOF > a', 'cat <<EOF>a', 'echo 1 > 2', 'npm test', 'diff <(ls a) <(ls b)']) assert.equal(hasPlaceholder(no), false, no);
});

test('html pages, full or inside the project, not web addresses', () => {
  assert.deepEqual(htmlPagesIn('See `C:\\x\\mock.html` and docs/mock.html.'), ['C:\\x\\mock.html', 'docs/mock.html']);
  assert.deepEqual(htmlPagesIn('`mock.html` or ./out/a.htm'), ['mock.html', './out/a.htm']);
  for (const no of ['http://localhost:5173/foo/index.html', 'https://a.com/x/y.html', 'open index.html now', 'a/b.htmlx']) assert.deepEqual(htmlPagesIn(no), [], no);
});

test('columns of measures, in one unit', () => {
  assert.deepEqual(measures('Time', ['300ms', '1.2s', '2 min']), [300, 1200, 120000]);
  assert.deepEqual(measures('Cost', ['$15.20', '$9', '$1,204']), [15.2, 9, 1204]);
  assert.deepEqual(measures('Lines', ['142', '80', '-']), undefined);
  assert.deepEqual(measures('Lines', ['142', '80', '7']), [142, 80, 7]);
  for (const [h, c] of [['PR', ['3967', '3542', '12']], ['Time', ['300ms', '4KB', '2']], ['Date', ['2026-12-08', '2026-12-09', '2026-12-10']], ['Time', ['1s', '2s']], ['', ['a', 'b', 'c']]] as [string, string[]][]) assert.equal(measures(h, c), undefined, h);
});

test('blocks drawn as something are not things a reply names', () => {
  assert.equal(namedText('a #ff8166\n```svg\n<svg fill="#c2c2c2"/>\n```\nb\n```ts\nx\n```'), 'a #ff8166\n\nb\n```ts\nx\n```');
});

describe('folder trees', () => {
  test('paths from a tree', () => {
    const t = parseTree(['src/', '├── core/', '│   ├── app.ts        # the name', '│   └── deep', '│       └── x.ts', '├── main', '│   └── index.ts <- edited', '└── README.md'].join('\n'))!;
    assert.deepEqual(t.map((r) => r.path), ['src', 'src/core', 'src/core/app.ts', 'src/core/deep', 'src/core/deep/x.ts', 'src/main', 'src/main/index.ts', 'src/README.md']);
    assert.deepEqual(t.filter((r) => r.dir).map((r) => r.name), ['src', 'core', 'deep', 'main']);
    assert.deepEqual([t[2].note, t[6].note, t[4].depth], ['the name', 'edited', 3]);
    assert.equal(underRoot('quill/src/a.ts'), 'src/a.ts');
  });
  test('no root line, a . root, narrow branches, the tree command', () => {
    assert.deepEqual(parseTree('├── a.ts\n├── b\n│   └── c.ts')!.map((r) => r.path), ['a.ts', 'b', 'b/c.ts']);
    assert.deepEqual(parseTree('.\n├─ a\n│  └─ b.ts\n└─ c.ts\n\n1 directory, 2 files')!.map((r) => r.path), ['.', 'a', 'a/b.ts', 'c.ts']);
    assert.deepEqual(parseTree('.\n├──\u00a0a\n│\u00a0\u00a0 └──\u00a0b.ts')!.map((r) => r.path), ['.', 'a', 'a/b.ts']);
  });
  test('boxes, tables and prose are not trees', () => {
    for (const no of ['┌───┐\n│ a │\n└───┘', '├── a\n└── b', 'one\ntwo\nthree', 'This is how it looks:\n├── a\n└── b', '│ a │ b │\n├───┼───┤\n│ 1 │ 2 │', 'a\n├── b\n│ text\n└── c']) assert.equal(parseTree(no), undefined, no);
  });
});

test('http blocks: this machine only', () => {
  assert.deepEqual(parseHttp('GET http://localhost:8000/api/health'), { method: 'GET', url: 'http://localhost:8000/api/health', headers: {} });
  assert.deepEqual(parseHttp('POST http://127.0.0.1:8000/x HTTP/1.1\r\nContent-Type: application/json\r\n\r\n{"a":1}\r\n'), { method: 'POST', url: 'http://127.0.0.1:8000/x', headers: { 'Content-Type': 'application/json' }, body: '{"a":1}' });
  for (const no of ['GET https://api.stripe.com/v1', 'GET http://localhost.evil.com/', 'GET http://localhost@evil.com/', 'GET http://192.168.1.4/', 'GET file:///c:/x', 'GET /api', 'FETCH http://localhost:1/', 'HTTP/1.1 200 OK', 'GET http://localhost:1/\nnot a header', `GET http://localhost:1/\n\n${'x\n'.repeat(60)}`]) assert.equal(parseHttp(no), undefined, no);
});

test('svg and json', () => {
  assert.match(svgOf('<?xml version="1.0"?>\n<svg viewBox="0 0 20 10"><path d="M0 0"/></svg>')!, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox/);
  assert.equal(svgOf('<svg><g>'), undefined);
  assert.equal(svgOf('<div><svg></svg></div>'), undefined);
  assert.deepEqual(svgSize('<svg width="40" viewBox="0 0 20 10">'), { w: 40, h: 20 });
  assert.deepEqual(svgSize('<svg width="100%" height="100%" viewBox="0 0 20 10" stroke-width="2">'), { w: 20, h: 10 });
  assert.equal(svgSize('<svg>'), undefined);
  assert.ok(jsonBlock(JSON.stringify({ a: Array(12).fill(1) }, null, 2)));
  for (const no of ['{"a":1}', `{${'\n'.repeat(12)}oops}`, `"${'x'.repeat(5)}"${'\n'.repeat(12)}`]) assert.equal(jsonBlock(no), undefined);
  assert.equal(['data', 'items', 0, 'x-id', 'n'].reduce<string>((p, k) => jsonPath(p, k), ''), 'data.items[0]["x-id"].n');
});

test('a local address is plain http on this machine, nothing that only looks like it', () => {
  for (const ok of ['http://localhost:5173/', 'http://127.0.0.1:8000/a?b=1#c', 'http://LOCALHOST:5173']) assert.equal(isLocalUrl(ok), true, ok);
  for (const no of ['https://localhost:5173/', 'http://localhost.evil.com/', 'http://localhost@evil.com/', 'http://user:pw@localhost:5173/', 'http://127.0.0.1.nip.io/', 'http://192.168.1.4:5173/', 'http://[::1]:5173/', 'http://0.0.0.0:80/', 'file:///C:/x.html', 'javascript:alert(1)', 'data:text/html,x', 'about:blank', '', 'localhost:5173'])
    assert.equal(isLocalUrl(no), false, no);
});
