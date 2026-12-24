// Reading, saving and watching project files for the preview column's editor. Plain Node (no
// Electron) so scripts/check-files.ts can exercise it against a temp folder.
import { isUtf8 } from 'node:buffer';
import { createHash } from 'node:crypto';
import { realpathSync, watch, type FSWatcher } from 'node:fs';
import { open, readFile, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve, sep } from 'node:path';

/** Files bigger than this preview read-only (first 1 MB) and can't be saved from the app. */
export const MAX_PREVIEW = 1_000_000;

/** The real path; for a path that doesn't exist yet, its nearest existing folder's real path plus the rest
 *  (so a link higher up still counts, and 8.3 short names compare equal to long ones). */
const real = (p: string): string => {
  try {
    return realpathSync.native(p);
  } catch {
    const up = dirname(p);
    return up === p ? p : join(real(up), basename(p));
  }
};
/** Resolve rel inside root; links and junctions must also land inside it. Throws 'outside the open folder'. */
export function insideRoot(root: string, rel: string): string {
  const base = resolve(root);
  const full = resolve(base, rel || '.');
  const within = (p: string, r: string) => {
    const withSep = r.endsWith(sep) ? r : r + sep; // a drive root already ends in a separator
    return p.toLowerCase() === r.toLowerCase() || p.toLowerCase().startsWith(withSep.toLowerCase());
  };
  if (!within(full, base) || !within(real(full), real(base))) throw new Error('outside the open folder');
  return full;
}

export const hashOf = (buf: Uint8Array) => createHash('sha1').update(buf).digest('hex');

export type Eol = 'crlf' | 'lf';
/** CRLF when most line breaks are CRLF (a file with none counts as LF). */
export function eolOf(text: string): Eol {
  const lf = (text.match(/\n/g) ?? []).length;
  const crlf = (text.match(/\r\n/g) ?? []).length;
  return lf && crlf * 2 >= lf ? 'crlf' : 'lf';
}
const BOM = Buffer.from([0xef, 0xbb, 0xbf]);
const hasBom = (b: Uint8Array) => b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf;

export type FileView = {
  path: string;
  /** The text without the BOM, line endings as on disk (decoded as Latin-1 when not UTF-8). */
  text: string;
  truncated: boolean;
  /** 'other': not valid UTF-8 (Windows-1252, Latin-1, ...). Read-only: saving would rewrite every non-ASCII byte. */
  encoding: 'utf8' | 'other';
  binary: boolean;
  size: number;
  /** sha1 of the whole file on disk ('' when truncated: those can't be saved). */
  hash: string;
  eol: Eol;
  bom: boolean;
};

export async function readView(full: string, rel: string): Promise<FileView> {
  const size = (await stat(full)).size;
  const fh = await open(full, 'r');
  try {
    const buf = Buffer.alloc(Math.min(size, MAX_PREVIEW));
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
    const data = buf.subarray(0, bytesRead);
    const binary = data.subarray(0, 8000).includes(0);
    const truncated = size > MAX_PREVIEW;
    const bom = !binary && hasBom(data);
    // A truncated read can end mid-character, so only a whole file is judged (truncated is read-only anyway).
    const encoding = !binary && !truncated && !isUtf8(data) ? 'other' : 'utf8';
    const text = binary ? '' : data.subarray(bom ? 3 : 0).toString(encoding === 'other' ? 'latin1' : 'utf8');
    return { path: rel, text, truncated, binary, encoding, size, hash: truncated ? '' : hashOf(data), eol: eolOf(text), bom };
  } finally {
    await fh.close();
  }
}

export type SaveResult =
  | { ok: true; hash: string; size: number }
  | { ok: false; reason: 'changed' | 'gone' | 'binary' | 'large' | 'encoding' | 'moved'; disk?: FileView };

/**
 * Save editor text (any line endings) over full. Refuses when the file on disk is no longer the one
 * the editor opened (hash differs, or it was deleted) unless force ("Keep mine"). The file's own line
 * endings and BOM are kept (as found on disk now; fmt when it is gone). A file that is not UTF-8 on disk
 * is never written, forced or not.
 */
export async function saveText(full: string, rel: string, text: string, expectedHash: string, force: boolean, fmt: { eol: Eol; bom: boolean }): Promise<SaveResult> {
  let cur: Buffer | null = null;
  try {
    const st = await stat(full);
    if (!st.isFile()) throw new Error('Not a file');
    if (st.size > MAX_PREVIEW) return { ok: false, reason: 'large' };
    cur = await readFile(full);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
  }
  if (cur && cur.subarray(0, 8000).includes(0)) return { ok: false, reason: 'binary' };
  // Not UTF-8 on disk: writing UTF-8 would turn every non-ASCII byte into U+FFFD. Refused even when forced.
  if (cur && !isUtf8(cur)) return { ok: false, reason: 'encoding' };
  if (!force) {
    if (!cur) return { ok: false, reason: 'gone' };
    if (hashOf(cur) !== expectedHash) return { ok: false, reason: 'changed', disk: await readView(full, rel) };
  }
  const eol = cur ? eolOf(cur.toString('utf8')) : fmt.eol;
  const bom = cur ? hasBom(cur) : fmt.bom;
  const lf = text.replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const body = Buffer.from(eol === 'crlf' ? lf.replace(/\n/g, '\r\n') : lf, 'utf8');
  const out = bom ? Buffer.concat([BOM, body]) : body;
  // In place (not write-and-rename) so links, attributes and the file's identity stay as they were.
  await writeFile(full, out);
  return { ok: true, hash: hashOf(out), size: out.length };
}

export type ReplaceResult = { ok: true; hash: string } | { ok: false; reason: 'changed' | 'gone' | 'binary' | 'large' | 'encoding' | 'mismatch' };

/**
 * Replace the lines from..from+expect.length (0-based) with put, in place (Changes' per-hunk Revert and its
 * undo). Refuses unless the file on disk still has expectedHash (the version the diff was computed on)
 * and those lines still read expect (a trailing CR is ignored, so CRLF files compare like the LF diff).
 * Line endings, BOM and whether the file ends with a newline are kept. Never writes a binary, over 1 MB or
 * non-UTF-8 file.
 */
export async function replaceLines(full: string, from: number, expect: string[], put: string[], expectedHash: string): Promise<ReplaceResult> {
  let cur: Buffer;
  try {
    const st = await stat(full);
    if (!st.isFile()) throw new Error('Not a file');
    if (st.size > MAX_PREVIEW) return { ok: false, reason: 'large' };
    cur = await readFile(full);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { ok: false, reason: 'gone' };
    throw e;
  }
  if (cur.subarray(0, 8000).includes(0)) return { ok: false, reason: 'binary' };
  if (!isUtf8(cur)) return { ok: false, reason: 'encoding' };
  if (!expectedHash || hashOf(cur) !== expectedHash) return { ok: false, reason: 'changed' };
  const bom = hasBom(cur);
  const text = cur.subarray(bom ? 3 : 0).toString('utf8');
  const eol = eolOf(text);
  const endsNl = /\n$/.test(text);
  const lines = text.split(/\r?\n/);
  if (endsNl) lines.pop();
  const bare = (s: string) => s.replace(/\r$/, '');
  if (from < 0 || from + expect.length > lines.length || expect.some((l, i) => bare(l) !== lines[from + i])) return { ok: false, reason: 'mismatch' };
  lines.splice(from, expect.length, ...put.map(bare));
  const body = lines.join(eol === 'crlf' ? '\r\n' : '\n') + (endsNl && lines.length ? (eol === 'crlf' ? '\r\n' : '\n') : '');
  const out = bom ? Buffer.concat([BOM, Buffer.from(body, 'utf8')]) : Buffer.from(body, 'utf8');
  await writeFile(full, out); // in place, like saveText
  return { ok: true, hash: hashOf(out) };
}

/** Call onChange (debounced) when full changes: fs.watch for speed, a 1.5 s stat poll for the cases it
 *  misses (files replaced by rename, network drives). Returns the cleanup. */
export function watchPath(full: string, onChange: () => void): () => void {
  // The stat is async (the poll runs for every open file); one at a time, re-run once if asked meanwhile.
  const sig = () => stat(full).then(
    (s) => `${s.mtimeMs}:${s.size}`,
    () => 'gone',
  );
  let last: string | undefined;
  let closed = false;
  let checking = false;
  let again = false;
  let t: ReturnType<typeof setTimeout> | undefined;
  const check = () => {
    if (closed) return;
    if (checking) return void (again = true);
    checking = true;
    void sig().then((now) => {
      checking = false;
      if (closed) return;
      if (last === undefined) last = now;
      else if (now !== last) {
        last = now;
        clearTimeout(t);
        t = setTimeout(onChange, 80);
      }
      if (again) {
        again = false;
        check();
      }
    });
  };
  check(); // the starting point
  let w: FSWatcher | undefined;
  try {
    w = watch(full, { persistent: false }, check);
    w.on('error', () => (w?.close(), (w = undefined)));
  } catch {
    w = undefined;
  }
  const poll = setInterval(check, 1500);
  return () => {
    closed = true;
    clearInterval(poll);
    clearTimeout(t);
    w?.close();
  };
}
