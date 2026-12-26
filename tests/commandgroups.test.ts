// The '/' sheet's groups (src/renderer/src/commandGroups.ts): fixed order, one heading per group that has rows.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { APP_NAME } from '../src/core/app';
import { byGroup, groupHeads } from '../src/renderer/src/commandGroups';

const c = (name: string, source?: string) => ({ name, source });
const names = (l: { name: string }[]) => l.map((x) => x.name);

describe('command groups', () => {
  const list = [c('add-dir', 'built-in'), c('ask', APP_NAME), c('brief', 'user'), c('clear', 'built-in'), c('deploy', 'project'), c('mcp__x__y', 'MCP'), c('p:q', 'plugin'), c('simplify', 'skill'), c('wrap', 'user')];
  test('skills first, the built-ins last, the given order inside a group', () =>
    assert.deepEqual(names(byGroup(list)), ['brief', 'wrap', 'deploy', 'p:q', 'simplify', 'mcp__x__y', 'ask', 'add-dir', 'clear']));
  test('a heading where a group opens, none for an empty group', () =>
    assert.deepEqual(groupHeads(byGroup(list)), ['Your skills', undefined, 'Project skills', 'Plugins', 'Other skills', 'MCP', APP_NAME, 'Built-in', undefined]));
  test("an agent's skills alone are 'Skills'", () => assert.deepEqual(groupHeads(byGroup([c('compact', 'built-in'), c('notes', 'skill'), c('tidy', 'shared')])), ['Skills', 'Shared from Claude Code', 'Built-in']));
  test('a source nobody listed is last, under one heading', () => assert.deepEqual(groupHeads(byGroup([c('a', 'new'), c('b'), c('d', 'built-in')])), ['Built-in', 'Other', undefined]));
  test('the list handed in is left alone', () => {
    const before = names(list);
    byGroup(list);
    assert.deepEqual(names(list), before);
    assert.deepEqual(groupHeads([]), []);
  });
});
