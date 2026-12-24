// Exercises the editor's save path (src/main/files.ts) against a temp folder:
//   npx tsx scripts/check-files.ts
// inside-the-project check (incl. a junction pointing out), CRLF / LF / BOM kept, refusing to
// overwrite a file that changed on disk, "Keep mine" (force), a deleted file, Changes' Revert hunk
// (replaceLines), and the watcher.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hashOf, insideRoot, readView, replaceLines, saveText, watchPath } from '../src/main/files';

let failed = 0;
const ok = (cond: unknown, what: string) => {
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}`);
  if (!cond) failed++;
};
const throws = (fn: () => unknown) => {
  try {
    fn();
    return false;
  } catch (e) {
    return /outside the open folder/.test(String(e));
  }
};

const tmp = mkdtempSync(join(tmpdir(), 'quill-files-'));
const root = join(tmp, 'proj');
const out = join(tmp, 'elsewhere');
mkdirSync(join(root, 'src'), { recursive: true });
mkdirSync(out);
writeFileSync(join(out, 'secret.txt'), 'outside\n');

try {
  // ---- inside()
  ok(insideRoot(root, 'src/a.ts') === join(root, 'src', 'a.ts'), 'a path in the project resolves');
  ok(throws(() => insideRoot(root, '../elsewhere/secret.txt')), 'refuses ../ out of the project');
  ok(throws(() => insideRoot(root, join(out, 'secret.txt'))), 'refuses an absolute path elsewhere');
  ok(throws(() => insideRoot(root, '../proj-evil/x')), 'refuses a sibling folder sharing the prefix');
  let linked = false;
  try {
    symlinkSync(out, join(root, 'link'), 'junction');
    linked = true;
  } catch {
    console.log('skip junction test (could not create one)');
  }
  if (linked) ok(throws(() => insideRoot(root, 'link/secret.txt')), 'refuses a junction that points outside');

  // ---- CRLF kept
  const crlf = join(root, 'src', 'crlf.ts');
  writeFileSync(crlf, 'one\r\ntwo\r\nthree\r\n');
  let v = await readView(crlf, 'src/crlf.ts');
  ok(v.eol === 'crlf' && !v.bom, 'reads CRLF, no BOM');
  // The editor hands back LF text.
  let r = await saveText(crlf, 'src/crlf.ts', 'one\ntwo edited\nthree\nfour\n', v.hash, false, v);
  ok(r.ok, 'saves when the disk matches what was opened');
  ok(readFileSync(crlf, 'utf8') === 'one\r\ntwo edited\r\nthree\r\nfour\r\n', 'CRLF line endings preserved');

  // ---- LF kept, BOM kept
  const bom = join(root, 'src', 'bom.txt');
  writeFileSync(bom, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('a\nb\n')]));
  v = await readView(bom, 'src/bom.txt');
  ok(v.bom && v.eol === 'lf' && v.text === 'a\nb\n', 'reads BOM + LF (BOM not in the text)');
  r = await saveText(bom, 'src/bom.txt', 'a\nb\nc\n', v.hash, false, v);
  const raw = readFileSync(bom);
  ok(r.ok && raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf && raw.subarray(3).toString() === 'a\nb\nc\n', 'BOM and LF preserved');

  // ---- changed on disk since opened
  const f = join(root, 'src', 'race.ts');
  writeFileSync(f, 'v1\n');
  v = await readView(f, 'src/race.ts');
  writeFileSync(f, 'v2 from Claude\n'); // someone else edits it
  r = await saveText(f, 'src/race.ts', 'mine\n', v.hash, false, v);
  ok(!r.ok && r.reason === 'changed' && r.disk?.text === 'v2 from Claude\n', 'refuses to overwrite a newer disk version (returns it)');
  ok(readFileSync(f, 'utf8') === 'v2 from Claude\n', 'disk version untouched');
  r = await saveText(f, 'src/race.ts', 'mine\n', v.hash, true, v);
  ok(r.ok && readFileSync(f, 'utf8') === 'mine\n', 'Keep mine (force) overwrites');
  // Saving again against the hash the save returned works.
  const r2 = await saveText(f, 'src/race.ts', 'mine 2\n', r.ok ? r.hash : '', false, v);
  ok(r2.ok, 'the hash a save returns is the next base');

  // ---- deleted on disk
  rmSync(f);
  r = await saveText(f, 'src/race.ts', 'back\n', v.hash, false, v);
  ok(!r.ok && r.reason === 'gone', 'refuses when the file was deleted');
  r = await saveText(f, 'src/race.ts', 'back\n', v.hash, true, { eol: 'crlf', bom: false });
  ok(r.ok && readFileSync(f, 'utf8') === 'back\r\n', 'Keep mine recreates it in the opened file\'s format');

  // ---- binary refused
  const bin = join(root, 'src', 'x.bin');
  writeFileSync(bin, Buffer.from([1, 0, 2]));
  r = await saveText(bin, 'src/x.bin', 'text', '', true, v);
  ok(!r.ok && r.reason === 'binary', 'refuses to write over a binary file');

  // ---- not UTF-8: read-only, and refused even when forced
  const cp = join(root, 'src', 'win.bat');
  writeFileSync(cp, Buffer.from('echo caf\xe9\r\n', 'latin1'));
  const cv = await readView(cp, 'src/win.bat');
  ok(cv.encoding === 'other' && cv.text === 'echo café\r\n', 'a Windows-1252 file reads as encoding other (Latin-1 text)');
  r = await saveText(cp, 'src/win.bat', 'echo cafe\n', cv.hash, true, v);
  ok(!r.ok && r.reason === 'encoding' && readFileSync(cp).includes(0xe9), 'refuses to write over a file that is not UTF-8');

  // ---- Changes' Revert hunk (replaceLines): CRLF + BOM kept, stale hash and moved lines refused, undo
  const rv = join(root, 'src', 'rev.ts');
  const bomCrlf = (t: string) => Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(t.replace(/\n/g, '\r\n'))]);
  writeFileSync(rv, bomCrlf('a\nB\nc\n'));
  const h0 = hashOf(readFileSync(rv));
  let rr = await replaceLines(rv, 1, ['x'], ['b'], h0);
  ok(!rr.ok && rr.reason === 'mismatch', "revert refuses when the lines are not the diff's");
  rr = await replaceLines(rv, 1, ['B'], ['b'], 'stale');
  ok(!rr.ok && rr.reason === 'changed', 'revert refuses a file that changed since the diff');
  rr = await replaceLines(rv, 1, ['B'], ['b', 'b2'], h0);
  ok(rr.ok && readFileSync(rv).equals(bomCrlf('a\nb\nb2\nc\n')), 'revert writes the old lines, keeping CRLF and the BOM');
  rr = rr.ok ? await replaceLines(rv, 1, ['b', 'b2'], ['B'], rr.hash) : rr;
  ok(rr.ok && readFileSync(rv).equals(bomCrlf('a\nB\nc\n')), 'undo with the hash the revert left restores the file');
  writeFileSync(rv, 'one\ntwo');
  rr = await replaceLines(rv, 2, [], ['three'], hashOf(readFileSync(rv)));
  ok(rr.ok && readFileSync(rv, 'utf8') === 'one\ntwo\nthree', 'an insertion at the end keeps a missing final newline missing');

  // ---- watcher
  const w = join(root, 'src', 'watched.ts');
  writeFileSync(w, 'a\n');
  let fired = 0;
  const stop = watchPath(w, () => fired++);
  await new Promise((res) => setTimeout(res, 50));
  writeFileSync(w, 'a changed\n');
  await new Promise((res) => setTimeout(res, 600));
  ok(fired >= 1, `watcher reports a change (${fired})`);
  stop();
  const before = fired;
  writeFileSync(w, 'after stop, longer\n');
  await new Promise((res) => setTimeout(res, 1800));
  ok(fired === before, 'no reports after cleanup');
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
