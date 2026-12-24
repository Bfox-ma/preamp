// Resume: Session.load replays a hand-made Claude Code transcript (tests/fixtures/transcript) from a throwaway
// CLAUDE_CONFIG_DIR. Reads files only: no Claude process, no network.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Entry, State, ToolCall } from '../src/core/session';

const FIX = join(import.meta.dirname, 'fixtures', 'transcript');
const SID = '0b5c1e8a-1d3e-4f2a-9c7b-2a1f3e4d5c6b';
// The long path: Claude Code names project folders after the real path, and tmpdir() can be an 8.3 short name.
const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), 'quill-tx-')));
const cwd = join(tmp, 'proj');
const fwd = cwd.replace(/\\/g, '/');
// Before session.ts loads: it and the SDK read CLAUDE_CONFIG_DIR, so the real ~/.claude is never touched.
process.env.CLAUDE_CONFIG_DIR = join(tmp, 'cfg');

let state: State;
before(async () => {
  mkdirSync(join(cwd, 'src'), { recursive: true });
  const pdir = join(tmp, 'cfg', 'projects', cwd.replace(/[^A-Za-z0-9]/g, '-'));
  mkdirSync(join(pdir, SID, 'subagents'), { recursive: true });
  const fill = (t: string) => t.replaceAll('__CWD__', fwd);
  writeFileSync(join(pdir, `${SID}.jsonl`), fill(readFileSync(join(FIX, 'session.jsonl'), 'utf8')));
  for (const n of readdirSync(join(FIX, 'subagents'))) writeFileSync(join(pdir, SID, 'subagents', n), fill(readFileSync(join(FIX, 'subagents', n), 'utf8')));
  const { Session } = await import('../src/core/session');
  const s = new Session(cwd);
  await s.load(SID, 0);
  state = s.state;
  s.dispose();
});
after(() => rmSync(tmp, { recursive: true, force: true }));

const of = <K extends Entry['kind']>(k: K) => state.entries.filter((e): e is Extract<Entry, { kind: K }> => e.kind === k);

test('the conversation id and the entries in order', () => {
  assert.equal(state.sessionId, SID);
  assert.deepEqual(
    state.entries.map((e) => e.kind),
    ['user', 'assistant', 'tools', 'assistant', 'info'],
  );
  const info = of('info')[0];
  assert.equal(info.text, 'Resumed conversation');
});

test('the user message keeps its text, time and uuid', () => {
  const [u] = of('user');
  assert.equal(u.text, 'List the files and explain src/a.ts');
  assert.equal(u.uuid, 'u1');
  assert.equal(u.at?.toISOString(), '2026-12-01T10:00:00.000Z');
});

test('assistant text', () => {
  assert.deepEqual(
    of('assistant').map((e) => e.text),
    ['I will look at the project.', 'src/a.ts exports two constants.'],
  );
});

test('a tool_use + tool_result becomes a finished row the CLI way', () => {
  const calls = of('tools')[0].calls;
  const read = calls.find((c) => c.id === 'toolu_read1') as ToolCall;
  assert.equal(read.name, 'Read');
  assert.equal(read.status, 'ok');
  assert.equal(read.label, 'Read');
  assert.equal(read.arg, 'src/a.ts', 'path relative to the session folder');
  assert.equal(read.result?.summary, 'Read 2 lines');
  assert.deepEqual(read.result?.bold, ['2']);
  assert.equal(read.fold?.kind, 'read');
  assert.equal(read.ms, 1000);
});

test('the Agent call: its row and the sub-agent replayed from its own transcript', () => {
  const calls = of('tools')[0].calls;
  const ag = calls.find((c) => c.id === 'toolu_agent1') as ToolCall;
  assert.equal(ag.label, 'Explore');
  assert.equal(ag.arg, 'Find tests');
  assert.equal(ag.status, 'ok');
  assert.equal(ag.result?.summary, 'Done (1 tool use · 1.2k tokens · 4s)');

  assert.equal(state.agents.length, 1);
  const a = state.agents[0];
  assert.equal(a.id, 'toolu_agent1');
  assert.equal(a.name, 'Explore');
  assert.equal(a.description, 'Find tests');
  assert.equal(a.prompt, 'Find the test files');
  assert.equal(a.status, 'done');
  const log = a.log.map((x) => (x.kind === 'call' ? `call ${x.call.label}(${x.call.arg}) ${x.call.result?.summary}` : `${x.kind} ${x.text}`));
  assert.deepEqual(log, ['call Search(pattern: "**/*.test.ts") Found 0 files', 'text There are no tests yet.']);
});
