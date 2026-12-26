import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rowText, stripLabel } from '../src/core/rowname';
import { askName, customTitleFor, pickName, splitSwatch } from '../src/core/title';
import { customTitleOf } from '../src/core/transcript';

test('name precedence from rename through first prompt', () => {
  const parts = { rename: 'Rename', customTitle: 'Custom title', autoName: 'Auto name', storedTitle: 'Stored title', firstPrompt: 'First prompt' };
  for (const key of ['rename', 'customTitle', 'autoName', 'storedTitle', 'firstPrompt'] as const) {
    assert.equal(pickName(parts), parts[key]);
    parts[key] = '';
  }
  assert.equal(pickName(parts), 'New session');
});

test('blank fields are skipped and surviving titles keep their spacing', () => {
  assert.equal(pickName({ rename: '  Rename  ' }), '  Rename  ');
  assert.equal(pickName({ rename: '\t ', customTitle: '  Custom   title  ' }), '  Custom   title  ');
  assert.equal(pickName({ customTitle: '\n ', autoName: '  Auto   name <harness-tag/> ' }), 'Auto   name');
  assert.equal(pickName({ autoName: '<harness-tag/>', storedTitle: '  Stored   title  ' }), '  Stored   title  ');
  assert.equal(pickName({ rename: null, customTitle: undefined, autoName: '', storedTitle: ' ', firstPrompt: '\n\t' }), 'New session');
});

test('first prompt is cleaned and collapsed before the 40-unit cut', () => {
  const prefix = '1234567890'.repeat(3);
  assert.equal(pickName({ firstPrompt: ` <harness-tag/> ${prefix}\n\t1234567890 more ` }), `${prefix} 123456789`);
});

test('a leading swatch consumes only the following spaces', () => {
  const swatch = '\u{1F7E6}';
  assert.deepEqual(splitSwatch(`${swatch}  Topic | Report  `), { swatch, text: 'Topic | Report  ' });
  assert.deepEqual(splitSwatch(`${swatch}Topic`), { swatch, text: 'Topic' });
  assert.deepEqual(splitSwatch(`${swatch} \tTopic\nNext`), { swatch, text: '\tTopic\nNext' });
  assert.deepEqual(splitSwatch(swatch), { swatch, text: '' });
});

test('plain titles and titles with an emoji later are unchanged', () => {
  for (const title of ['', '  Topic | Report  ', 'Topic \u{1F7E6} | Report', ' \u{1F7E6} Topic', 'PR 12 | Client']) {
    assert.deepEqual(splitSwatch(title), { swatch: '', text: title });
  }
});

test('an emoji of several code points is one swatch', () => {
  for (const swatch of ['\u2600\uFE0F', '1\uFE0F\u20E3', '\u{1F1E6}\u{1F1F6}', '\u{1F469}\u200D\u{1F4BB}', '\u{1F44B}\u{1F3FD}']) {
    assert.deepEqual(splitSwatch(`${swatch} Report`), { swatch, text: 'Report' });
  }
});

test('two emojis, a lone flag letter and text symbols are no swatch', () => {
  for (const title of ['\u{1F7E6}\u{1F7E9} Topic', '\u{1F1E6} Topic', '\u2600\uFE0E Topic', '\u00A9 Topic', '1 Topic', '# Topic']) {
    assert.deepEqual(splitSwatch(title), { swatch: '', text: title });
  }
});

test('custom-title lines are read without a uuid; generated and quoted titles are not', () => {
  const title = '\u{1F7E6} Demo | Report';
  assert.equal(customTitleOf(JSON.stringify({ type: 'custom-title', customTitle: title, sessionId: 's' })), title);
  assert.equal(customTitleOf(JSON.stringify({ type: 'ai-title', aiTitle: 'Guess', sessionId: 's' })), undefined);
  assert.equal(customTitleOf(JSON.stringify({ type: 'user', uuid: 'u', message: { content: 'x' }, note: 'custom-title', customTitle: 'No' })), undefined);
  assert.equal(customTitleOf('{"type":"custom-title","customTitle":"cut'), undefined);
  assert.equal(customTitleOf(JSON.stringify({ type: 'custom-title', customTitle: 4 })), undefined);
});

test('only Claude has a custom title of its own; an inherited one ranks below it on any engine', () => {
  assert.equal(customTitleFor(undefined, ' Demo |\n Report ', 'Inherited'), 'Demo | Report');
  assert.equal(customTitleFor(undefined, ' ', 'Inherited'), 'Inherited');
  assert.equal(customTitleFor('antigravity', 'Generated', 'Inherited'), 'Inherited');
  assert.equal(customTitleFor('antigravity', 'Generated'), undefined);
  assert.equal(customTitleFor('codex'), undefined);
});

test('the strip code is letters beside the swatch, never a keycap digit', () => {
  const swatch = '\u{1F7E6}';
  assert.equal(stripLabel('Demo | Report'), 'Demo');
  assert.equal(stripLabel('A plan'), 'Apla');
  assert.equal(stripLabel(`${swatch} Demo | Report`, swatch), 'De');
  assert.equal(stripLabel('1\uFE0F\u20E3 Demo', '1\uFE0F\u20E3'), 'De');
  assert.equal(stripLabel(swatch, swatch), '');
  assert.equal(stripLabel(`${swatch} \u65E5\u672C`, swatch), '\u65E5');
  assert.equal(stripLabel(`${swatch} \uFF21\uFF22`, swatch), '\uFF21');
  assert.equal(stripLabel(`${swatch} \u{20000}\u{20001}`, swatch), '\u{20000}');
  assert.equal(stripLabel(`${swatch} \u00DFa`, swatch), '\u00DFa');
});

test('a row writes the name without its swatch, empty when that is all there is', () => {
  const swatch = '\u{1F7E6}';
  assert.equal(rowText(`${swatch} Demo | Report`, swatch), 'Demo | Report');
  assert.equal(rowText('Demo | Report'), 'Demo | Report');
  assert.equal(rowText(swatch, swatch), '');
});

test('a generated name is not asked for, or not used, once a title is read', async () => {
  const run = async (titleAtRead: number) => {
    let reads = 0;
    let asked = 0;
    let title = false;
    const name = await askName(
      async () => void (title = ++reads >= titleAtRead),
      () => !title,
      async () => (asked++, 'Generated'),
    );
    return { name, asked };
  };
  assert.deepEqual(await run(1), { name: undefined, asked: 0 });
  assert.deepEqual(await run(2), { name: undefined, asked: 1 });
  assert.deepEqual(await run(3), { name: 'Generated', asked: 1 });
});
