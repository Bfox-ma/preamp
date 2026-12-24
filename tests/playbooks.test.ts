// Shared skills and commands on Codex and Antigravity (src/core/playbooks.ts) and their plan box (src/core/planreview.ts).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { expandPlaybook, frontmatter, parsePlaybook, sharedCommands, sharedPrompt, shownCall } from '../src/core/playbooks';
import { PLAN_ASK, planAnswer, planOf, reviewPlan, stripPlanAsk } from '../src/core/planreview';
import type { Decision, Entry } from '../src/core/session';

const pb = (body: string, over: object = {}) => ({ name: 'fix', description: 'Fix it', argumentHint: '', body, ...over });

describe('playbook files', () => {
  test('frontmatter: quotes, folded blocks, CRLF, none', () => {
    const { keys, body } = frontmatter('---\r\nname: "a b"\r\ndescription: >\r\n  one\r\n  two\r\nargument-hint: [n]\r\n---\r\n\r\nDo it');
    assert.deepEqual(keys, { name: 'a b', description: 'one two', 'argument-hint': '[n]' });
    assert.equal(body, 'Do it');
    assert.equal(frontmatter('Just text').body, 'Just text');
  });
  test('a name comes from the file unless the frontmatter has a usable one', () => {
    assert.equal(parsePlaybook('file', '---\nname: other\n---\nx')?.name, 'other');
    assert.equal(parsePlaybook('file', '---\nname: "two words"\n---\nx')?.name, 'file');
    assert.equal(parsePlaybook('file', '# Title\nx')?.description, 'Title');
    assert.equal(parsePlaybook('file', '---\nuser-invocable: false\n---\nx'), undefined);
    assert.equal(parsePlaybook('file', '---\nname: x\n---\n'), undefined);
  });
});

describe('expansion', () => {
  test('$ARGUMENTS and positions, taken literally', () => {
    assert.equal(expandPlaybook(pb('Fix $ARGUMENTS now'), "it's $& done"), "Fix it's $& done now");
    assert.equal(expandPlaybook(pb('$1 then $2, $3.'), 'a "b c"'), 'a then b c, .');
    assert.equal(expandPlaybook(pb('costs $10'), ''), 'costs $10');
  });
  test('arguments with no place follow; a skill names its folder', () => {
    assert.equal(expandPlaybook(pb('Do it'), 'x'), 'Do it\n\nARGUMENTS: x');
    assert.equal(expandPlaybook(pb('Do it'), ''), 'Do it');
    assert.match(expandPlaybook(pb('Do it', { dir: 'C:/s' }), ''), /^Base directory for this skill: C:\/s\n/);
  });
  test('a clash keeps the agent\'s command and renames the shared one', () => {
    const native = [{ name: 'fix' }];
    assert.deepEqual(sharedCommands(native, [pb('x')]).map((c) => [c.name, c.description]), [['claude:fix', 'Fix it (shared)']]);
    assert.equal(sharedCommands([], [pb('x')])[0].name, 'fix');
    assert.equal(sharedPrompt('/fix a', native, [pb('x')]), undefined);
    assert.match(sharedPrompt('/claude:fix a', native, [pb('do $ARGUMENTS')]) ?? '', /\ndo a\n/);
    assert.equal(sharedPrompt('/nope', native, [pb('x')]), undefined);
  });
  test('a resumed message shows the command as typed', () => assert.equal(shownCall(sharedPrompt('/fix a b', [], [pb('long $ARGUMENTS')])!), '/fix a b'));
});

describe('plan box on other agents', () => {
  const at = new Date(0);
  const turn = (text: string) => [{ kind: 'user', text: 'plan it', at }, { kind: 'assistant', text, at }, { kind: 'turn', text: '3s', at }] as Entry[];
  const steps = '- change the parser so it reads both forms\n- add the tests for the two forms and the old one\n- update the docs page that lists them\n'.repeat(3);

  test('a Plan heading, or a long list of steps, is a plan', () => {
    assert.equal(planOf(turn(`I read it.\n\n# Plan\n${steps}`)), `# Plan\n${steps}`.trim());
    assert.ok(planOf(turn(steps)));
  });
  test('an answer, a question or an older turn is not', () => {
    assert.equal(planOf(turn('The parser lives in a.ts.')), undefined);
    assert.equal(planOf(turn(`${steps}\nWhich of these do you want?`)), undefined);
    assert.equal(planOf([...turn(`# Plan\n${steps}`), { kind: 'user', text: 'thanks', at }] as Entry[]), undefined);
  });
  test('answers', () => {
    assert.deepEqual(planAnswer({ behavior: 'allow', mode: 'acceptEdits' }, 'p'), { mode: 'acceptEdits', send: 'The plan is approved. Implement it.' });
    assert.match(planAnswer({ behavior: 'allow', mode: 'default', updatedInput: { plan: 'q' } }, 'p').send!, /with my edits[\s\S]*q$/);
    assert.deepEqual(planAnswer({ behavior: 'deny', message: 'smaller', typed: true }, 'p'), { send: 'smaller' });
    assert.deepEqual(planAnswer({ behavior: 'deny', message: 'cancel', interrupt: true }, 'p'), {});
  });
  test('approving switches the mode, then sends; only in plan mode', async () => {
    const log: string[] = [];
    const e = {
      state: { mode: 'plan', entries: turn(`# Plan\n${steps}`), queue: [] as string[] },
      hostAsk: async (tool: string): Promise<Decision> => (log.push(tool), { behavior: 'allow', mode: 'acceptEdits' }),
      setPermissionMode: (m: string) => void log.push(m),
      send: async (t: string) => void log.push(t),
    };
    reviewPlan(e);
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(log, ['ExitPlanMode', 'acceptEdits', 'The plan is approved. Implement it.']);
    reviewPlan({ ...e, state: { ...e.state, mode: 'default' } });
    reviewPlan({ ...e, state: { ...e.state, queue: ['more'] } });
    assert.equal(log.length, 3);
  });
  test('the instruction never shows in a resumed message', () => assert.equal(stripPlanAsk(`do it\n\n${PLAN_ASK}`), 'do it'));
});
