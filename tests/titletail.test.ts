// Session titles from hand-made transcripts in a throwaway CLAUDE_CONFIG_DIR: no Claude process, no network.
import { appendFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';

const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), 'quill-title-')));
const cwd = join(tmp, 'proj');
// Before session.ts loads: it and the SDK read CLAUDE_CONFIG_DIR, so the real ~/.claude is never touched.
process.env.CLAUDE_CONFIG_DIR = join(tmp, 'cfg');
const pdir = join(tmp, 'cfg', 'projects', cwd.replace(/[^A-Za-z0-9]/g, '-'));
mkdirSync(cwd, { recursive: true });
mkdirSync(pdir, { recursive: true });
after(() => rmSync(tmp, { recursive: true, force: true }));

const { Session } = await import('../src/core/session');
const { sameConversation } = await import('../src/core/title');
const { TitleTail } = await import('../src/core/titletail');
const uuid = (n: number) => `0b5c1e8a-1d3e-4f2a-9c7b-${String(n).padStart(12, '0')}`;
const file = (id: string) => join(pdir, `${id}.jsonl`);
const titled = (id: string, customTitle: string) => `${JSON.stringify({ type: 'custom-title', customTitle, sessionId: id })}\n`;
const prompt = (id: string, n: number, parentUuid: string | null) =>
  `${JSON.stringify({ type: 'user', uuid: uuid(n), parentUuid, sessionId: id, timestamp: '2026-12-01T10:00:00.000Z', cwd, isSidechain: false, message: { role: 'user', content: `Prompt ${n}` } })}\n`;
type Inner = { handle(m: unknown): void };
const init = (s: unknown, session_id: string) => (s as Inner).handle({ type: 'system', subtype: 'init', session_id, model: 'm', claude_code_version: '1' });

async function loaded(id: string, tail = '') {
  writeFileSync(file(id), prompt(id, 101, null) + prompt(id, 102, uuid(101)) + titled(id, 'Demo | First') + tail);
  const s = new Session(cwd);
  await s.load(id, 0);
  assert.equal(s.state.title, 'Demo | First');
  return s;
}

test('a title written after a resume is read, without a prompt sent', async () => {
  const id = uuid(1);
  const s = await loaded(id);
  appendFileSync(file(id), titled(id, 'Demo | Second'));
  await s.readTitle();
  assert.equal(s.state.title, 'Demo | Second');
  s.dispose();
});

test('a line half written at the resume is read once it is whole', async () => {
  const id = uuid(2);
  const line = titled(id, 'Demo | Second');
  const s = await loaded(id, line.slice(0, 30));
  await s.readTitle();
  assert.equal(s.state.title, 'Demo | First');
  appendFileSync(file(id), line.slice(30));
  await s.readTitle();
  assert.equal(s.state.title, 'Demo | Second');
  s.dispose();
});

test('an idle session picks up a later title by itself', async () => {
  const id = uuid(3);
  const s = await loaded(id);
  const seen = new Promise<void>((ok) => s.subscribe(() => s.state.title === 'Demo | Later' && ok()));
  appendFileSync(file(id), titled(id, 'Demo | Later'));
  const hold = setInterval(() => {}, 1000); // the tail's own timer is unref'd
  await seen;
  clearInterval(hold);
  s.dispose();
});

test('a fork drops the source title and reads its own file', async () => {
  const s = await loaded(uuid(4));
  init(s, uuid(4));
  assert.equal(s.state.title, 'Demo | First', 'same id: kept');
  init(s, uuid(5));
  assert.equal(s.state.title, undefined);
  assert.equal(s.state.inheritedTitle, 'Demo | First');
  await s.readTitle();
  assert.equal(s.state.title, undefined, 'no file yet');
  writeFileSync(file(uuid(5)), titled(uuid(5), 'Demo | Fork'));
  await s.readTitle();
  assert.equal(s.state.title, 'Demo | Fork');
  s.dispose();
});

test('a read overtaken by /clear leaves the new conversation untitled', async () => {
  const id = uuid(6);
  const s = await loaded(id);
  appendFileSync(file(id), titled(id, 'Demo | Second'));
  const read = s.readTitle();
  await Promise.resolve(); // the pass has started on the old id
  s.reset();
  await read;
  assert.equal(s.state.title, undefined);
  s.dispose();
});

test('unbind and close drop a pass under way; a closed tail stays closed', async () => {
  const id = uuid(7);
  writeFileSync(file(id), titled(id, 'Demo | Stale'));
  const got: string[] = [];
  const t = new TitleTail(cwd, (x) => got.push(x), () => false);
  t.bind(id);
  let read = t.read();
  await Promise.resolve();
  t.unbind();
  t.unbind();
  await read;
  t.bind(id);
  read = t.read();
  await Promise.resolve();
  t.close();
  t.close();
  await read;
  t.bind(id);
  await t.read();
  assert.deepEqual(got, []);
});

test('following stops the tail; the follower reads the titles, and the tail resumes after it', async () => {
  const id = uuid(8);
  writeFileSync(file(id), prompt(id, 101, null) + titled(id, 'Demo | First'));
  const s = new Session(cwd);
  await s.load(id, 0, undefined, 'terminal');
  s.state.title = 'Demo | Followed';
  appendFileSync(file(id), titled(id, 'Demo | Tail'));
  await s.readTitle();
  assert.equal(s.state.title, 'Demo | Followed');
  assert.equal(s.continueHere(), true);
  assert.equal(s.state.inheritedTitle, 'Demo | Followed');
  s.dispose();
});

test('a typed /clear drops the inherited title; a rewind keeps it', async () => {
  const s = await loaded(uuid(9));
  const first = s.state.entries.find((e) => e.kind === 'user')!;
  s.rewindChat(first.id!);
  assert.equal(s.state.sessionId, undefined);
  assert.equal(s.state.inheritedTitle, 'Demo | First');
  await s.send('/clear');
  assert.equal(s.state.inheritedTitle, undefined);
  s.dispose();
});

test('a resume replaces the inherited title once bound, and a restart hands it back', async () => {
  const id = uuid(10);
  const s = await loaded(id);
  s.state.inheritedTitle = 'Demo | Old';
  const load = s.load(id, 0);
  assert.equal(s.state.inheritedTitle, 'Demo | Old', 'still reading');
  await load;
  assert.equal(s.state.inheritedTitle, undefined);
  await s.load(id, 0, undefined, undefined, 'Demo | Saved');
  assert.equal(s.state.inheritedTitle, 'Demo | Saved');
  await s.load(id, 0, undefined, Promise.reject(new Error('unreadable'))).catch(() => {});
  assert.equal(s.state.inheritedTitle, 'Demo | Saved', 'failed: kept');
  s.dispose();
});

test('a /clear between two conversations without an id is another conversation', () => {
  const s = new Session(cwd);
  const same = sameConversation(s);
  assert.equal(same(), true);
  s.reset();
  assert.equal(s.state.sessionId, undefined);
  assert.equal(same(), false);
  s.dispose();
});

test('an inherited title is stored tidied; a blank one does not replace it', async () => {
  const s = await loaded(uuid(11));
  s.state.title = ' Demo |\n  First ';
  init(s, uuid(12));
  assert.equal(s.state.inheritedTitle, 'Demo | First');
  s.state.title = ' \n';
  init(s, uuid(13));
  assert.equal(s.state.inheritedTitle, 'Demo | First');
  s.dispose();
});
