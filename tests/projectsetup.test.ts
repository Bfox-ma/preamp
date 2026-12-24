// The check command written from the project menu (src/main/projectsetup.ts patchSetup): the rest of the file stays.
import { afterEach, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanStandards, MAX_STANDARDS, patchSetup, readSetup, setupBrief } from '../src/main/projectsetup';

describe('patchSetup', () => {
  let dir = '';
  const file = () => join(dir, '.claude', 'project.json');
  beforeEach(() => (dir = mkdtempSync(join(tmpdir(), 'setup-'))));
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  test('makes the file, and clearing a check that was never set makes none', () => {
    assert.ok(patchSetup(dir, { check: undefined }).ok);
    assert.equal(existsSync(file()), false);
    assert.ok(patchSetup(dir, { check: 'npm test' }).ok);
    assert.equal(readSetup(dir).check, 'npm test');
  });
  test('keeps every other key, also unknown ones', () => {
    mkdirSync(join(dir, '.claude'));
    writeFileSync(file(), JSON.stringify({ check: 'a', never: ['git push'], mine: 1 }));
    patchSetup(dir, { check: undefined });
    assert.deepEqual(JSON.parse(readFileSync(file(), 'utf8')), { never: ['git push'], mine: 1 });
  });
  test('leaves a broken file alone', () => {
    mkdirSync(join(dir, '.claude'));
    writeFileSync(file(), '{ not json');
    assert.equal(patchSetup(dir, { check: 'x' }).ok, false);
    assert.equal(readFileSync(file(), 'utf8'), '{ not json');
  });
});

describe('standards', () => {
  test('cleanStandards: trimmed, once whatever the case, 140 characters, 15 at most', () => {
    assert.deepEqual(cleanStandards(['  Test   it ', 'test it', '', 3, 'Small files']), ['Test it', 'Small files']);
    assert.equal(cleanStandards(['x'.repeat(200)])[0].length, 140);
    assert.equal(cleanStandards(Array.from({ length: 30 }, (_, i) => `rule ${i}`)).length, MAX_STANDARDS);
    assert.deepEqual(cleanStandards('no list'), []);
  });
  test('setupBrief lists them under their heading, and says nothing without any', () => {
    const dir = mkdtempSync(join(tmpdir(), 'setup-'));
    try {
      assert.ok(patchSetup(dir, { standards: ['Test it', 'Small files'] }).ok);
      assert.deepEqual(readSetup(dir).standards, ['Test it', 'Small files']);
      assert.match(setupBrief(readSetup(dir)) ?? '', /Standards \(follow these and enforce them in reviews\):\n- Test it\n- Small files/);
      assert.doesNotMatch(setupBrief({ check: 'npm test' }) ?? '', /Standards/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
