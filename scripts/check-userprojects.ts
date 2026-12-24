// A project's own Display (src/main/userprojects.ts) against a stand-in Electron: kept in projects.json, cleaned when
// read, cleared by Follow app. No window, no tokens.
//   npx tsx --experimental-test-module-mocks --test scripts/check-userprojects.ts
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mock, test } from 'node:test';

const data = mkdtempSync(join(tmpdir(), 'quill-projects-'));
const file = join(data, 'projects.json');
const repo = join(data, 'repo');
const calls: Record<string, (...a: unknown[]) => unknown> = {};
const lanes: { id: string; pinned?: boolean }[] = [{ id: 'x' }, { id: 'y' }, { id: 'z' }];
const src = (p: string) => new URL(`../src/${p}`, import.meta.url).href;
mock.module('electron', { namedExports: { app: { getPath: () => data } } });
mock.module(src('main/index.ts'), { namedExports: { addLane() {}, byId: (id: string) => lanes.find((l) => l.id === id), DEMO: false, DEV: 'C:/Dev', folderKey: (p: string) => p.toLowerCase(), isDir: () => true, lanes, push() {}, pushNow() {}, repoRootOf: () => repo, save() {}, SNAPSHOT: undefined } });
mock.module(src('main/ipc.ts'), { namedExports: { handle: (k: string, f: never) => (calls[k] = f), on: (k: string, f: never) => (calls[k] = f) } });
mock.module(src('main/ipc-start.ts'), { namedExports: { retarget() {} } });
mock.module(src('main/ipc-servers.ts'), { namedExports: { notice() {} } });

test("a project's Display is kept, cleaned and cleared", async () => {
  const p = (id: string, display?: unknown) => ({ id, name: id, folders: [], display });
  writeFileSync(file, JSON.stringify({ mode: 'flat', projects: [p('a', 'braun'), p('b', 'sunset'), p('c', 'nope'), p('d')] }));
  const { userProjects } = await import('../src/main/userprojects');
  const saved = (id: string) => (JSON.parse(readFileSync(file, 'utf8')) as { projects: { id: string; display?: string }[] }).projects.find((x) => x.id === id);
  assert.deepEqual(userProjects().map((x) => x.display), ['braun', 'sonyes', undefined, undefined]);
  calls.projectEdit!('d', { display: 'custom' });
  assert.equal(saved('d')?.display, 'custom');
  calls.projectEdit!('d', { name: 'Renamed' });
  assert.equal(saved('d')?.display, 'custom');
  calls.projectEdit!('a', { display: '' });
  assert.ok(!('display' in saved('a')!));
  calls.projectEdit!('b', { display: 'javascript:x' });
  assert.ok(!('display' in saved('b')!));
  // The rail's pin and manual order.
  calls.lanePin!('y', true);
  assert.equal(lanes[1]!.pinned, true);
  calls.lanePin!('y', false);
  assert.equal(lanes[1]!.pinned, undefined);
  calls.laneOrder!(['z', 'gone', 'x']);
  assert.deepEqual(lanes.map((l) => l.id), ['z', 'x', 'y']);
  calls.laneOrder!('nope');
  assert.equal(lanes.length, 3);
  // Standards are written only where a session or a project of yours is.
  mkdirSync(repo);
  const other = mkdtempSync(join(tmpdir(), 'quill-other-'));
  assert.equal((calls.setProjectStandards!(other, ['x']) as { ok: boolean }).ok, false);
  assert.equal(existsSync(join(other, '.claude')), false);
  assert.deepEqual(calls.setProjectStandards!(repo, [' Test it ', 'test it']), { ok: true, standards: ['Test it'] });
  assert.deepEqual(calls.projectStandards!('x'), { root: repo, standards: ['Test it'], check: undefined });
  rmSync(other, { recursive: true, force: true });
  rmSync(data, { recursive: true, force: true });
});
