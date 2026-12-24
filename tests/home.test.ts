// The start screen's rules (src/core/home.ts): who /race names, which skills are offered, a starter in front of a draft.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { pickRacePair, starterSkills, withStarter } from '../src/core/home';

const claude = { id: 'c1' };
const codex = { id: 'cx', kind: 'codex' as const };
const agy = { id: 'ag', kind: 'antigravity' as const };
const at = (pct: number, resetsAt?: number) => ({ five_hour: { pct, resetsAt } });

describe('pickRacePair', () => {
  test('the two with the lowest 5-hour use, emptiest first', () => assert.deepEqual(pickRacePair([claude, codex, agy], { c1: at(80), cx: at(40), ag: at(5) }), ['antigravity', 'codex']));
  test('an agent counts as its emptiest account', () => assert.deepEqual(pickRacePair([claude, { id: 'c2' }, codex], { c1: at(90), c2: at(3), cx: at(10) }), ['claude', 'codex']));
  test('no reading goes last; none at all is Claude and Codex', () => {
    assert.deepEqual(pickRacePair([claude, codex, agy], { cx: at(99), ag: at(50) }), ['antigravity', 'codex']);
    assert.deepEqual(pickRacePair([agy, codex, claude], {}), ['claude', 'codex']);
  });
  test('a window past its reset is empty', () => assert.deepEqual(pickRacePair([claude, codex, agy], { c1: at(95, 10), cx: at(20, 99), ag: at(30, 99) }, 50_000), ['claude', 'codex']));
  test('fewer than two agents: none', () => {
    assert.equal(pickRacePair([claude, { id: 'c2' }], {}), undefined);
    assert.equal(pickRacePair([], {}), undefined);
  });
});

describe('starterSkills', () => {
  const c = (name: string, source: string, more = {}) => ({ name, source, ...more });
  const list = [c('help', 'built-in', { builtin: true, local: true }), c('race', 'Preamp', { local: true }), c('init', 'skill'), c('p:x', 'plugin'), c('mcp__a__b', 'MCP'), c('u1', 'user'), c('u2', 'user'), c('deploy', 'project'), c('s1', 'shared')];
  const names = (x: { name: string }[]) => x.map((y) => y.name);
  test("only your own and the project's, the project's first", () => assert.deepEqual(names(starterSkills(list)), ['deploy', 'u1', 'u2', 's1']));
  test('pinned first, in the order pinned; a pinned built-in stays out', () => assert.deepEqual(names(starterSkills(list, ['u2', 'help', 'u1'])), ['u2', 'u1', 'deploy', 's1']));
  test('at most five', () => assert.equal(starterSkills(Array.from({ length: 9 }, (_, i) => c(`u${i}`, 'user'))).length, 5));
});

test('withStarter keeps what you typed and replaces the last starter', () => {
  assert.equal(withStarter('', '/deploy '), '/deploy ');
  assert.equal(withStarter('fix it', '/deploy '), '/deploy fix it');
  assert.equal(withStarter('/race codex agy fix it', '/deploy '), '/deploy fix it');
  assert.equal(withStarter('/deploy ', '/race claude codex '), '/race claude codex ');
  assert.equal(withStarter('/usr/bin is missing', '/deploy '), '/deploy /usr/bin is missing');
});
