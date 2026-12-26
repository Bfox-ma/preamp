// The '/' sheet's groups and a pick's text (src/renderer/src/commandGroups.ts), and the sources behind them (src/core/commandsource.ts).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { APP_NAME } from '../src/core/app';
import { folderOnly, sourceOf } from '../src/core/commandsource';
import { byGroup, groupHeads, withCommand } from '../src/renderer/src/commandGroups';

const c = (name: string, source?: string) => ({ name, source });
const names = (l: { name: string }[]) => l.map((x) => x.name);

describe('command groups', () => {
  const list = [c('add-dir', 'built-in'), c('ask', APP_NAME), c('brief', 'user'), c('clear', 'built-in'), c('deploy', 'project'), c('mcp__x__y', 'MCP'), c('p:q', 'plugin'), c('simplify', 'skill'), c('wrap', 'user')];
  test('skills first, the built-ins last, the given order inside a group', () =>
    assert.deepEqual(names(byGroup(list)), ['brief', 'wrap', 'deploy', 'p:q', 'mcp__x__y', 'simplify', 'ask', 'add-dir', 'clear']));
  test('a heading where a group opens, none for an empty group', () =>
    assert.deepEqual(groupHeads(byGroup(list)), ['Your skills', undefined, 'Project skills', 'Plugins', 'MCP', 'Other skills', APP_NAME, 'Built-in', undefined]));
  test("an agent's skills alone are 'Skills'", () => assert.deepEqual(groupHeads(byGroup([c('compact', 'built-in'), c('notes', 'skill')])), ['Skills', 'Built-in']));
  test('beside the ones shared from Claude Code they are the other ones', () => assert.deepEqual(groupHeads(byGroup([c('notes', 'skill'), c('tidy', 'shared')])), ['Claude Code', 'Other skills']));
  test('a source nobody listed is last, under one heading', () => assert.deepEqual(groupHeads(byGroup([c('a', 'new'), c('b'), c('d', 'built-in')])), ['Built-in', 'Other', undefined]));
  test('the list handed in is left alone', () => {
    const before = names(list);
    byGroup(list);
    assert.deepEqual(names(list), before);
    assert.deepEqual(groupHeads([]), []);
  });
});

describe('a pick in front of a draft', () => {
  const put = (draft: string) => withCommand(draft, 'brief', (w) => ['compact', 'cost', 'p:q'].includes(w));
  test('a known command or alias gives way, with one separator', () => {
    assert.equal(put('/compact keep the names'), '/brief keep the names');
    assert.equal(put('/compact'), '/brief ');
    assert.equal(put('/p:q  two spaces\n\n  and lines '), '/brief  two spaces\n\n  and lines ');
    assert.equal(put('/'), '/brief ');
  });
  test('anything else stays word for word', () => {
    for (const d of ['/tmp is full', '/usr/bin/env', '/comp', '/compact/x y', '  /compact', 'fix the header', '']) assert.equal(put(d), `/brief ${d}`);
  });
});

describe('sources', () => {
  test('an MCP prompt by its name, or by the mark in its name or description', () => {
    for (const x of [{ name: 'mcp__a__b' }, { name: '/a:b (MCP)' }, { name: 'a', description: 'Do it (MCP)' }]) assert.equal(sourceOf(x).source, 'MCP');
  });
  test("another folder's list leaves out what only that folder is sure to have", () => {
    const list = [{ name: 'a', description: 'x (user)' }, { name: 'b', description: 'x (project)' }, { name: 'c', description: 'x (project, gitignored)' }, { name: 'd:e (MCP)' }, { name: 'f', description: 'x', builtin: true }];
    assert.deepEqual(names(list.filter((x) => !folderOnly(x))), ['a', 'f']);
  });
  test('what Antigravity lists unmarked is its own', () => assert.deepEqual([sourceOf({ name: 'plan', description: 'x' }, 'antigravity').source, sourceOf({ name: 'plan', description: 'x' }).source], ['Antigravity', 'skill']));
});
