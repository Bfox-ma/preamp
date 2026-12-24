// The editor's save path (src/main/files.ts, plain Node) against a temp folder: path confinement, EOL / BOM kept,
// stale-hash refusal, Keep mine, binary and non-UTF-8 refusal, Changes' Revert hunk (replaceLines), the watcher.
// Same cases as scripts/check-files.ts, as node:test tests.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { eolOf, hashOf, insideRoot, readView, replaceLines, saveText, watchPath } from '../src/main/files';

const tmp = mkdtempSync(join(tmpdir(), 'quill-files-'));
const root = join(tmp, 'proj');
const out = join(tmp, 'elsewhere');
mkdirSync(join(root, 'src'), { recursive: true });
mkdirSync(out);
writeFileSync(join(out, 'secret.txt'), 'outside\n');
after(() => rmSync(tmp, { recursive: true, force: true }));

const OUTSIDE = /outside the open folder/;
const bomCrlf = (t: string) => Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(t.replace(/\n/g, '\r\n'))]);

describe('insideRoot', () => {
  test('a path in the project resolves', () => {
    assert.equal(insideRoot(root, 'src/a.ts'), join(root, 'src', 'a.ts'));
    assert.equal(insideRoot(root, ''), root);
  });
  test('refuses ../, an absolute path elsewhere and a sibling sharing the prefix', () => {
    assert.throws(() => insideRoot(root, '../elsewhere/secret.txt'), OUTSIDE);
    assert.throws(() => insideRoot(root, join(out, 'secret.txt')), OUTSIDE);
    assert.throws(() => insideRoot(root, '../proj-evil/x'), OUTSIDE);
  });
  test('case-insensitive on the root (Windows paths)', { skip: process.platform !== 'win32' }, () => {
    assert.equal(insideRoot(root.toUpperCase(), 'src/a.ts').toLowerCase(), join(root, 'src', 'a.ts').toLowerCase());
  });
  test('refuses a junction that points outside', (t) => {
    try {
      symlinkSync(out, join(root, 'link'), 'junction');
    } catch {
      return t.skip('could not create a junction');
    }
    assert.throws(() => insideRoot(root, 'link/secret.txt'), OUTSIDE);
  });
});

describe('eolOf', () => {
  test('CRLF when most breaks are CRLF; none counts as LF', () => {
    assert.equal(eolOf('a\r\nb\r\n'), 'crlf');
    assert.equal(eolOf('a\nb\n'), 'lf');
    assert.equal(eolOf('no breaks'), 'lf');
    assert.equal(eolOf('a\r\nb\nc\r\n'), 'crlf');
    assert.equal(eolOf('a\r\nb\nc\nd\n'), 'lf');
  });
});

describe('readView / saveText', () => {
  test('CRLF is kept when the editor hands back LF text', async () => {
    const f = join(root, 'src', 'crlf.ts');
    writeFileSync(f, 'one\r\ntwo\r\nthree\r\n');
    const v = await readView(f, 'src/crlf.ts');
    assert.equal(v.eol, 'crlf');
    assert.equal(v.bom, false);
    assert.equal(v.hash, hashOf(readFileSync(f)));
    const r = await saveText(f, 'src/crlf.ts', 'one\ntwo edited\nthree\nfour\n', v.hash, false, v);
    assert.ok(r.ok);
    assert.equal(readFileSync(f, 'utf8'), 'one\r\ntwo edited\r\nthree\r\nfour\r\n');
  });

  test('a BOM and LF are kept (the BOM is not in the text)', async () => {
    const f = join(root, 'src', 'bom.txt');
    writeFileSync(f, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('a\nb\n')]));
    const v = await readView(f, 'src/bom.txt');
    assert.ok(v.bom);
    assert.equal(v.eol, 'lf');
    assert.equal(v.text, 'a\nb\n');
    const r = await saveText(f, 'src/bom.txt', 'a\nb\nc\n', v.hash, false, v);
    assert.ok(r.ok);
    const raw = readFileSync(f);
    assert.deepEqual([...raw.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
    assert.equal(raw.subarray(3).toString(), 'a\nb\nc\n');
  });

  test('refuses to overwrite a newer disk version; Keep mine forces; the returned hash is the next base', async () => {
    const f = join(root, 'src', 'race.ts');
    writeFileSync(f, 'v1\n');
    const v = await readView(f, 'src/race.ts');
    writeFileSync(f, 'v2 from Claude\n');
    let r = await saveText(f, 'src/race.ts', 'mine\n', v.hash, false, v);
    assert.ok(!r.ok && r.reason === 'changed' && r.disk?.text === 'v2 from Claude\n');
    assert.equal(readFileSync(f, 'utf8'), 'v2 from Claude\n');
    r = await saveText(f, 'src/race.ts', 'mine\n', v.hash, true, v);
    assert.ok(r.ok);
    assert.equal(readFileSync(f, 'utf8'), 'mine\n');
    const r2 = await saveText(f, 'src/race.ts', 'mine 2\n', r.hash, false, v);
    assert.ok(r2.ok);

    rmSync(f);
    r = await saveText(f, 'src/race.ts', 'back\n', v.hash, false, v);
    assert.ok(!r.ok && r.reason === 'gone');
    r = await saveText(f, 'src/race.ts', 'back\n', v.hash, true, { eol: 'crlf', bom: false });
    assert.ok(r.ok);
    assert.equal(readFileSync(f, 'utf8'), 'back\r\n', "recreated in the opened file's format");
  });

  test('a binary file reads as binary and is never written', async () => {
    const f = join(root, 'src', 'x.bin');
    writeFileSync(f, Buffer.from([1, 0, 2]));
    const v = await readView(f, 'src/x.bin');
    assert.ok(v.binary);
    assert.equal(v.text, '');
    const r = await saveText(f, 'src/x.bin', 'text', '', true, { eol: 'lf', bom: false });
    assert.ok(!r.ok && r.reason === 'binary');
  });

  test('a non-UTF-8 file reads as Latin-1 and is refused even when forced', async () => {
    const f = join(root, 'src', 'win.bat');
    writeFileSync(f, Buffer.from('echo caf\xe9\r\n', 'latin1'));
    const v = await readView(f, 'src/win.bat');
    assert.equal(v.encoding, 'other');
    assert.equal(v.text, 'echo café\r\n');
    const r = await saveText(f, 'src/win.bat', 'echo cafe\n', v.hash, true, v);
    assert.ok(!r.ok && r.reason === 'encoding');
    assert.ok(readFileSync(f).includes(0xe9));
  });
});

describe('replaceLines (Changes: Revert hunk)', () => {
  test('refuses wrong lines and a stale hash; writes keeping CRLF + BOM; undo restores', async () => {
    const f = join(root, 'src', 'rev.ts');
    writeFileSync(f, bomCrlf('a\nB\nc\n'));
    const h0 = hashOf(readFileSync(f));
    let r = await replaceLines(f, 1, ['x'], ['b'], h0);
    assert.ok(!r.ok && r.reason === 'mismatch');
    r = await replaceLines(f, 1, ['B'], ['b'], 'stale');
    assert.ok(!r.ok && r.reason === 'changed');
    r = await replaceLines(f, 5, ['B'], ['b'], h0);
    assert.ok(!r.ok && r.reason === 'mismatch', 'lines past the end');
    r = await replaceLines(f, 1, ['B'], ['b', 'b2'], h0);
    assert.ok(r.ok);
    assert.ok(readFileSync(f).equals(bomCrlf('a\nb\nb2\nc\n')));
    r = await replaceLines(f, 1, ['b', 'b2'], ['B'], r.hash);
    assert.ok(r.ok);
    assert.ok(readFileSync(f).equals(bomCrlf('a\nB\nc\n')));
  });

  test('an insertion at the end keeps a missing final newline missing', async () => {
    const f = join(root, 'src', 'nonl.ts');
    writeFileSync(f, 'one\ntwo');
    const r = await replaceLines(f, 2, [], ['three'], hashOf(readFileSync(f)));
    assert.ok(r.ok);
    assert.equal(readFileSync(f, 'utf8'), 'one\ntwo\nthree');
  });

  test('a deleted file is gone', async () => {
    const r = await replaceLines(join(root, 'src', 'nope.ts'), 0, [], ['x'], 'h');
    assert.ok(!r.ok && r.reason === 'gone');
  });
});

describe('watchPath', () => {
  test('reports a change, and nothing after cleanup', async () => {
    const f = join(root, 'src', 'watched.ts');
    writeFileSync(f, 'a\n');
    let fired = 0;
    const stop = watchPath(f, () => fired++);
    await new Promise((res) => setTimeout(res, 50));
    writeFileSync(f, 'a changed\n');
    await new Promise((res) => setTimeout(res, 600));
    assert.ok(fired >= 1, `fired ${fired}`);
    stop();
    const before = fired;
    writeFileSync(f, 'after stop, longer\n');
    await new Promise((res) => setTimeout(res, 1800));
    assert.equal(fired, before);
  });
});
