// Comments on diff hunks (src/renderer/src/diffComments.ts): the message they become and the per-session lists.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { addComment, clearComments, commentsOf, dropComment, formatComments, hunkSnippet, subscribeComments, whereOf } from '../src/renderer/src/diffComments';

const c = (over: object) => ({ id: 1, rel: 'src/a.ts', start: 4, end: 9, sig: 's', text: 'rename this', snippet: '-old\n+new', ...over });

describe('diff comments', () => {
  test('where: a range, or one line', () => {
    assert.equal(whereOf(c({})), 'src/a.ts:4-9');
    assert.equal(whereOf(c({ end: 4 })), 'src/a.ts:4');
  });
  test('the message has every comment, by file then line, with its snippet', () => {
    const text = formatComments([c({ id: 1, start: 40, end: 41, text: 'second' }), c({ id: 2, rel: 'b.ts', text: 'third' }), c({ id: 3, text: 'first' })]);
    assert.ok(text.indexOf('first') < text.indexOf('second') && text.indexOf('second') < text.indexOf('third'));
    assert.match(text, /1\. src\/a\.ts:4-9\nfirst\n```diff\n-old\n\+new\n```/);
    assert.equal(formatComments([]), '');
  });
  test('a snippet holding a fence gets a longer one', () => assert.match(formatComments([c({ snippet: '+```ts' })]), /````diff\n\+```ts\n````/));
  test('snippets keep only changed lines and are capped', () => {
    const rows = [{ kind: 'ctx' as const, text: 'same' }, { kind: 'del' as const, text: 'a' }, { kind: 'add' as const, text: 'b' }, { kind: 'add' as const, text: 'c' }];
    assert.equal(hunkSnippet(rows), '-a\n+b\n+c');
    assert.equal(hunkSnippet(rows, 1), '-a\n… 2 more changed lines');
  });
  test('lists are per session and stable between changes', () => {
    let calls = 0;
    const off = subscribeComments(() => calls++);
    const { id: _id, ...draft } = c({});
    addComment('l1', draft);
    addComment('l1', { ...draft, text: '  ' });
    assert.equal(commentsOf('l1').length, 1);
    assert.equal(commentsOf('l1'), commentsOf('l1'));
    assert.equal(commentsOf('l2').length, 0);
    dropComment('l1', commentsOf('l1')[0].id);
    assert.equal(commentsOf('l1').length, 0);
    addComment('l2', draft);
    clearComments('l2');
    assert.equal(commentsOf('l2').length, 0);
    assert.equal(calls, 4);
    off();
  });
});
