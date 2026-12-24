// Small pure modules: cron (next run), words, drafts, the walkthrough model and collapsed tool groups.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { nextFire, whenText } from '../src/core/cron';
import { DRAFT_NOTE_RE, draftEdited, draftMailto, draftNote, draftOf, draftText, draftTitle } from '../src/core/draft';
import { groupEntries, segText, type Group } from '../src/core/groups';
import type { Entry, ToolCall } from '../src/core/session';
import { cliTool, foldOf } from '../src/core/tools';
import { addStep, walkContext, walkCount, walkthroughPrompt, type WalkStep } from '../src/core/walkthrough';
import { cleanList, cleanWords, pickWord, wordPool } from '../src/core/words';

/** Local time, as cron reads it. */
const L = (y: number, mo: number, d: number, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime();

describe('cron nextFire', () => {
  test('steps, lists and ranges, always strictly after from', () => {
    assert.equal(nextFire('*/15 * * * *', L(2026, 1, 1, 10, 7)), L(2026, 1, 1, 10, 15));
    assert.equal(nextFire('*/15 * * * *', L(2026, 1, 1, 10, 15)), L(2026, 1, 1, 10, 30), 'the same minute is not next');
    assert.equal(nextFire('0,30 9-10 * * *', L(2026, 1, 1, 10, 31)), L(2026, 1, 2, 9, 0));
    assert.equal(nextFire('5-20/5 * * * *', L(2026, 1, 1, 10, 16)), L(2026, 1, 1, 10, 20));
    assert.equal(nextFire('30 2 1 * *', L(2026, 1, 15)), L(2026, 2, 1, 2, 30));
  });

  test('weekdays: 1-5 skips the weekend, 7 is Sunday', () => {
    // 2026-01-03 is a Saturday.
    assert.equal(nextFire('0 9 * * 1-5', L(2026, 1, 3, 12)), L(2026, 1, 5, 9));
    assert.equal(nextFire('0 9 * * 7', L(2026, 1, 3, 12)), L(2026, 1, 4, 9));
    assert.equal(nextFire('0 9 * * 0', L(2026, 1, 3, 12)), L(2026, 1, 4, 9));
  });

  test('day-of-month and day-of-week both set: either matches (cron OR rule)', () => {
    // From Mon 2026-01-05: Friday the 9th comes before the 13th.
    assert.equal(nextFire('0 0 13 * 5', L(2026, 1, 5)), L(2026, 1, 9));
  });

  test("unreadable or never within a year: undefined", () => {
    assert.equal(nextFire('* * * *'), undefined);
    assert.equal(nextFire('nonsense'), undefined);
    assert.equal(nextFire('0 0 30 2 *', L(2026, 1, 1)), undefined);
  });

  test('whenText: today / tomorrow / a date', () => {
    const now = L(2026, 3, 10, 9);
    assert.equal(whenText(L(2026, 3, 10, 13, 6), now), 'today 13:06');
    assert.equal(whenText(L(2026, 3, 11, 2), now), 'tomorrow 02:00');
    assert.match(whenText(L(2026, 3, 20, 2), now), /20.* 02:00$/);
  });
});

describe('words', () => {
  test('cleanList trims, drops blanks, non-strings and case-insensitive repeats, caps length', () => {
    assert.deepEqual(cleanList([' Baking ', 'baking', '', 3, 'Stewing', 'x'.repeat(100)]), ['Baking', 'Stewing', 'x'.repeat(80)]);
    assert.deepEqual(cleanList('nope'), []);
    assert.equal(cleanList(Array.from({ length: 600 }, (_, i) => `w${i}`)).length, 500);
  });
  test('cleanWords fills defaults; wordPool falls back to Claude when yours is empty', () => {
    assert.deepEqual(cleanWords(null), { thinking: [], thinkingFrom: 'claude', done: [], doneFrom: 'claude' });
    assert.equal(cleanWords({ thinkingFrom: 'bogus', doneFrom: 'mine' }).doneFrom, 'mine');
    assert.deepEqual(wordPool([], ['c'], 'mine'), ['c']);
    assert.deepEqual(wordPool(['m'], ['c'], 'mine'), ['m']);
    assert.deepEqual(wordPool(['m'], ['c'], 'both'), ['m', 'c']);
    assert.deepEqual(wordPool(['m'], ['c'], 'claude'), ['c']);
  });
  test('pickWord is stable and safe for negative or fractional seeds', () => {
    assert.equal(pickWord(['a', 'b', 'c'], 4), 'b');
    assert.equal(pickWord(['a', 'b', 'c'], -4.7), 'b');
    assert.equal(pickWord([], 1), '');
  });
});

describe('drafts', () => {
  test('draftOf keeps the fields Claude gave; unknown kinds are text', () => {
    assert.deepEqual(draftOf({ kind: 'email', to: ' dana@x.com ', subject: '', body: 'Hi' }), { kind: 'email', to: 'dana@x.com', body: 'Hi' });
    assert.deepEqual(draftOf({ kind: 'tweet', body: 5 }), { kind: 'text', body: '' });
  });
  test('draftTitle, draftText, draftEdited', () => {
    assert.equal(draftTitle({ kind: 'email', to: 'Dana Smith <d@x.com>, Bo', body: '' }), 'email to Dana Smith');
    assert.equal(draftTitle({ kind: 'message', body: '' }), 'message');
    assert.equal(draftTitle({ kind: 'email', title: 'Reply to Bo', body: '' }), 'Reply to Bo');
    assert.equal(draftText({ kind: 'email', to: 'a@x', subject: 'S', body: 'B' }), 'To: a@x\nSubject: S\n\nB');
    assert.equal(draftText({ kind: 'text', body: 'B' }), 'B');
    assert.ok(!draftEdited({ kind: 'email', body: 'B' }, { kind: 'email', to: '', body: 'B' }));
    assert.ok(draftEdited({ kind: 'email', body: 'B' }, { kind: 'email', body: 'B2' }));
  });
  test('draftMailto encodes and uses CRLF line ends', () => {
    assert.equal(draftMailto({ kind: 'email', to: 'a@x.com; b@y.com', subject: 'Hi there', body: 'l1\nl2' }), 'mailto:a%40x.com,b%40y.com?subject=Hi%20there&body=l1%0D%0Al2');
  });
  test('draftNote is removed by DRAFT_NOTE_RE', () => {
    const sent = `${draftNote('email "to" Dana', 'new text')}\nPlease send it`;
    assert.match(sent, /title="email 'to' Dana"/);
    assert.equal(sent.replace(DRAFT_NOTE_RE, ''), 'Please send it');
  });
});

describe('walkthrough', () => {
  const step = (n: string): WalkStep => ({ file: `C:/p/${n}`, rel: n, start: 1, end: 2, note: n });
  test('step 1 starts a walkthrough; numbers slot in; a repeat replaces; a single view sits on top', () => {
    let w = addStep(undefined, step('a'), { step: 1, total: 3, title: ' Tour ' });
    assert.equal(w.title, 'Tour');
    w = addStep(w, step('c'), { step: 3 });
    w = addStep(w, step('b'), { step: 2 });
    assert.deepEqual(w.steps.map((s) => s.rel), ['a', 'b', 'c']);
    assert.equal(w.at, 1, 'the newest step is on screen');
    w = addStep(w, step('B'), { step: 2 });
    assert.deepEqual(w.steps.map((s) => s.rel), ['a', 'B', 'c']);
    assert.equal(walkCount(w), 3);
    w = addStep(w, step('one-off'), {});
    assert.equal(w.single?.rel, 'one-off');
    assert.equal(w.steps.length, 3, 'the steps are kept under a single view');
    w = addStep(w, step('fresh'), { step: 1 });
    assert.deepEqual(w.steps.map((s) => s.rel), ['fresh']);
    assert.equal(w.title, undefined);
  });
  test('walkContext names the step on screen; nothing when closed', () => {
    let w = addStep(undefined, step('a"q'), { step: 1, total: 2 });
    assert.equal(walkContext(w), `<walkthrough-step step="1" of="2" file="a'q" lines="1-2"/>`);
    w = { ...w, open: false };
    assert.equal(walkContext(w), undefined);
    assert.equal(walkContext(addStep(undefined, step('x'), {})), '<walkthrough-step file="x" lines="1-2"/>');
  });
  test('walkthroughPrompt: /walkthrough and /walkthrough review only', () => {
    assert.match(walkthroughPrompt('/walkthrough') ?? '', /^Walk me through the changes/);
    assert.match(walkthroughPrompt('  /Walkthrough REVIEW ') ?? '', /^Review the current uncommitted changes/);
    assert.equal(walkthroughPrompt('/walkthrough now'), undefined);
    assert.equal(walkthroughPrompt('walkthrough'), undefined);
  });
});

describe('groups', () => {
  const at = new Date(0);
  const call = (id: string, name: string, input: Record<string, unknown>, status: ToolCall['status'] = 'ok'): ToolCall => ({ id, name, summary: '', at, status, ...cliTool(name, input), fold: foldOf(name, input) });
  const entries = [
    { kind: 'user', text: 'go', at },
    { kind: 'tools', at, calls: [call('1', 'Read', { file_path: 'a.ts' }), call('2', 'Read', { file_path: 'b.ts' }), call('3', 'Grep', { pattern: 'x' }), call('4', 'Bash', { command: 'npm test' })] },
    { kind: 'info', text: 'held', at },
    { kind: 'assistant', text: 'ok', at },
    { kind: 'tools', at, calls: [call('5', 'Edit', { file_path: 'a.ts' }), call('6', 'Read', { file_path: 'c.ts' }, 'running')] },
  ] as Entry[];
  const shape = (busy: boolean) => groupEntries(entries, busy).map((it) => (it.kind === 'group' ? `group:${segText(it.parts)}` : it.kind === 'call' ? `call:${it.call.id}` : `entry:${it.e.kind}`));

  test('collapsible calls gather; held rows go after the group; text and edits break it', () => {
    assert.deepEqual(shape(false), ['entry:user', 'group:Searched for 1 pattern, read 2 files, ran 1 shell command', 'entry:info', 'entry:assistant', 'call:5', 'group:Read 1 file']);
  });

  test('busy: the last group is active (present tense, hint); earlier ones are not', () => {
    assert.deepEqual(shape(true).at(-1), 'group:Reading 1 file');
    const groups = groupEntries(entries, true).filter((x): x is Group => x.kind === 'group');
    assert.equal(groups[0].active, false);
    assert.equal(groups[1].active, true);
    assert.equal(groups[1].hint, 'c.ts');
    assert.deepEqual(groups[0].cells.map((c) => `${c.k} ${c.n}`), ['Search 1', 'Read 2', 'Bash 1']);
  });

  test('the same entries always give the same items', () => {
    assert.deepEqual(JSON.stringify(groupEntries(entries, false)), JSON.stringify(groupEntries(entries, false)));
  });
});
