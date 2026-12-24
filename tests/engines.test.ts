// Pure helpers behind the engine seam: what a rewind / fork / Continue on carries (engine.ts), and the Codex and
// Antigravity mappings (codexEngine.ts, acpEngine.ts, codex.ts). Importing the engines starts nothing.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { asTool, LIMIT_RE as ACP_LIMIT_RE, shownText, textHunks, winPath } from '../src/core/acpEngine';
import { codexLimits, parseReview, reviewGitArgs, reviewInstructions, shortCommand } from '../src/core/codex';
import { LIMIT_RE as CODEX_LIMIT_RE, parseHunks } from '../src/core/codexEngine';
import { carriedText, transcriptText } from '../src/core/engine';
import { ANTIGRAVITY_GRADIENT, colorCss, colorSolid, colorStops, isAccountColor } from '../src/core/app';
import { readOnlyCommand } from '../src/core/opinion';
import type { Entry } from '../src/core/session';

const at = new Date(0);

describe('transcriptText / carriedText', () => {
  const entries = [
    { kind: 'user', text: 'Fix the bug', at },
    { kind: 'assistant', text: 'thinking out loud', narration: true, at },
    { kind: 'assistant', text: '   ', at },
    { kind: 'assistant', text: 'Looking.', at },
    {
      kind: 'tools',
      at,
      calls: [
        { id: '1', name: 'Read', summary: '', at, status: 'ok', label: 'Read', arg: 'a.ts', result: { summary: 'Read 3 lines' } },
        { id: '2', name: 'Bash', summary: '', at, status: 'running', label: 'Bash', arg: 'npm test' },
      ],
    },
    { kind: 'info', text: 'Resumed conversation', at },
    { kind: 'assistant', text: 'Fixed.', at },
  ] as Entry[];

  test('messages and tool rows, narration, blanks and info left out', () => {
    assert.equal(transcriptText(entries), 'User: Fix the bug\n\nAssistant: Looking.\n\n[Read(a.ts): Read 3 lines]\n\n[Bash(npm test)]\n\nAssistant: Fixed.');
  });

  test('a long transcript keeps the newest part', () => {
    const t = transcriptText(entries, 20);
    assert.ok(t.startsWith('(earlier part cut)\n'));
    assert.ok(t.endsWith('Assistant: Fixed.'));
    assert.equal(t.length, '(earlier part cut)\n'.length + 20);
  });

  test('carriedText wraps it in the tag shownText() strips', () => {
    const c = carriedText('User: hi', 'Codex');
    assert.match(c, /^<earlier-conversation>\nThis conversation continues one held with Codex that/);
    assert.ok(c.endsWith('User: hi\n</earlier-conversation>'));
    assert.ok(!carriedText('x').includes('held with'));
    assert.equal(shownText(`${c}\nnext question`), 'next question');
  });
});

describe('Antigravity (acpEngine)', () => {
  test('winPath turns /C:/x/y into C:\\x\\y on Windows only', () => {
    if (process.platform === 'win32') {
      assert.equal(winPath('/C:/Dev/a/b.ts'), 'C:\\Dev\\a\\b.ts');
      assert.equal(winPath('C:/Dev/a'), 'C:\\Dev\\a');
    } else assert.equal(winPath('/C:/Dev/a'), '/C:/Dev/a');
  });

  test('textHunks: one hunk, common ends trimmed, 3 lines of context', () => {
    assert.deepEqual(textHunks('a\nb\nc\nd\ne\nf\n', 'a\nb\nc\nd\nE\nf\n'), [{ oldStart: 2, newStart: 2, lines: [' b', ' c', ' d', '-e', '+E', ' f'] }]);
    assert.deepEqual(textHunks('', 'new\nfile\n'), [{ oldStart: 0, newStart: 1, lines: ['+new', '+file'] }]);
    assert.deepEqual(textHunks('same\r\n', 'same\n'), [], 'CR differences only: no change');
  });

  test('asTool maps ACP kinds onto the Claude tool names', () => {
    assert.deepEqual(asTool({ toolCallId: '1', kind: 'execute', args: { CommandLine: 'npm test' } }), { name: 'Bash', input: { command: 'npm test' } });
    assert.deepEqual(asTool({ toolCallId: '1', kind: 'read', locations: [{ path: 'C:\\x\\a.ts' }] }), { name: 'Read', input: { file_path: 'C:\\x\\a.ts' } });
    assert.deepEqual(asTool({ toolCallId: '1', kind: 'edit', name: 'write_to_file', args: { TargetFile: 'C:\\x\\b.ts', CodeContent: 'hi' } }), {
      name: 'Write',
      input: { file_path: 'C:\\x\\b.ts', content: 'hi' },
    });
    assert.deepEqual(asTool({ toolCallId: '1', kind: 'edit', name: 'replace_file_content', args: { TargetFile: 'C:\\x\\b.ts', Target: 'a', Replacement: 'b' } }), {
      name: 'Edit',
      input: { file_path: 'C:\\x\\b.ts', old_string: 'a', new_string: 'b' },
    });
    assert.deepEqual(asTool({ toolCallId: '1', kind: 'search', args: { Query: 'TODO' } }), { name: 'Grep', input: { pattern: 'TODO', path: '' } });
    assert.equal(asTool({ toolCallId: '1', kind: 'fetch', name: 'search_web', args: { query: 'q' } }).name, 'WebSearch');
    assert.deepEqual(asTool({ toolCallId: '1', kind: 'fetch', name: 'read_url', args: { Url: 'https://x' } }), { name: 'WebFetch', input: { url: 'https://x' } });
    assert.deepEqual(asTool({ toolCallId: '1', name: 'call_mcp_tool', args: { ServerName: 'gh', ToolName: 'get', Arguments: { n: 1 } } }), { name: 'mcp__gh__get', input: { n: 1 } });
    assert.equal(asTool({ toolCallId: '1', name: 'mcp_quill_show_code', args: {} }).name, 'mcp__quill__show_code');
    assert.equal(asTool({ toolCallId: '1', title: 'Something' }).name, 'Something');
  });

  test('shownText drops the briefing, the walkthrough tag and the app context', () => {
    const sent = '<project-briefing>\nrules\n</project-briefing>\n<walkthrough-step file="a.ts" lines="1-2"/>\nwhy this?\n<app-context>\nmap\n</app-context>';
    assert.equal(shownText(sent), 'why this?');
    assert.equal(shownText('plain'), 'plain');
  });

  test('LIMIT_RE: the plan-limit wordings (same in both engines)', () => {
    for (const re of [ACP_LIMIT_RE, CODEX_LIMIT_RE]) {
      for (const s of ["You've hit your usage limit", 'Quota exceeded', 'rate limit reached', 'Rate-limit', 'RESOURCE_EXHAUSTED', 'limit exceeded']) assert.ok(re.test(s), s);
      for (const s of ['File not found', 'context window full', 'timeout']) assert.ok(!re.test(s), s);
    }
  });
});

describe('Codex (codexEngine, codex.ts)', () => {
  test('parseHunks reads a unified diff', () => {
    const diff = '--- a/x\n+++ b/x\n@@ -1,3 +1,3 @@\n a\n-b\n+B\n c\n@@ -10 +10,2 @@\n z\n+y\n';
    assert.deepEqual(parseHunks(diff), [
      { oldStart: 1, newStart: 1, lines: [' a', '-b', '+B', ' c'] },
      { oldStart: 10, newStart: 10, lines: [' z', '+y'] },
    ]);
  });

  test('shortCommand unwraps the shell Codex runs each command in', () => {
    assert.equal(shortCommand('"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -NoProfile -Command "git diff"'), 'git diff');
    assert.equal(shortCommand("bash -lc 'ls -la'"), 'ls -la');
    assert.equal(shortCommand('"C:\\Windows\\system32\\cmd.exe" /c "powershell.exe -NoProfile -Command Get-Date"'), 'Get-Date', 'two shells deep');
    assert.equal(shortCommand('npm   run\n build'), 'npm run build');
    assert.equal(shortCommand('x'.repeat(100)).length, 80);
  });

  test('parseReview and reviewGitArgs', () => {
    assert.deepEqual(parseReview(''), { kind: 'uncommitted' });
    assert.deepEqual(parseReview('base main'), { kind: 'base', branch: 'main' });
    assert.deepEqual(parseReview('commit abc1234'), { kind: 'commit', sha: 'abc1234' });
    assert.deepEqual(parseReview('look at auth'), { kind: 'uncommitted', focus: 'look at auth' });
    assert.deepEqual(reviewGitArgs({ kind: 'base', branch: 'main' }), ['diff', '--no-color', '--no-ext-diff', '--no-textconv', 'main...HEAD']);
    assert.deepEqual(reviewGitArgs({ kind: 'uncommitted' }, false), ['diff', '--no-color', '--no-ext-diff', '--no-textconv', '--cached']);
  });

  test('reviewInstructions lists untracked files and flags a cut diff', () => {
    const small = reviewInstructions({ kind: 'uncommitted', focus: 'auth' }, 'diff --git a/x b/x\n', ['new.ts']);
    assert.match(small, /Focus: auth/);
    assert.match(small, /- new\.ts/);
    assert.ok(!/partial review/.test(small));
    const big = `diff --git a/a b/a\n${'+x\n'.repeat(80_000)}diff --git a/late.ts b/late.ts\n+y\n`;
    const cut = reviewInstructions({ kind: 'uncommitted' }, big);
    assert.match(cut, /partial review/);
    assert.match(cut, /- late\.ts/);
  });

  test('codexLimits maps windows by length, else primary / secondary', () => {
    assert.deepEqual(codexLimits({ primary: { usedPercent: 12, windowDurationMins: 300, resetsAt: 99 }, secondary: { usedPercent: 40, windowDurationMins: 10080 } }), {
      five_hour: { pct: 12, resetsAt: 99 },
      seven_day: { pct: 40, resetsAt: undefined },
    });
    assert.deepEqual(codexLimits({ primary: { usedPercent: 5, windowDurationMins: 10080 } }), { seven_day: { pct: 5, resetsAt: undefined } });
    assert.deepEqual(codexLimits(undefined), {});
  });
});

describe('Second opinion (opinion.ts)', () => {
  test('readOnlyCommand allows read commands and blocks writes, mutating git and scriptblocks', () => {
    for (const ok of [
      'git status',
      'git diff --stat',
      'git log -n 5 --oneline',
      'git branch',
      'git branch -a',
      'git branch --show-current',
      'git branch --list wt/*',
      'git remote -v',
      'git remote show origin',
      'git config --get user.name',
      'rg TODO src | head -n 20',
      'Get-Content src/main/index.ts | Select-Object -First 40',
    ]) {
      assert.equal(readOnlyCommand(ok), true, ok);
    }
    for (const bad of [
      'git branch -D feature',
      'git branch new-branch',
      'git remote add evil https://example.com',
      'git remote set-url origin https://example.com',
      'git config user.name foo',
      'git diff --output=patch.txt',
      'Get-ChildItem | ForEach-Object { Remove-Item $_ }',
      'Get-ChildItem | Where-Object { del $_.FullName }',
      'cat a.txt > b.txt',
      'rm -rf src',
    ]) {
      assert.equal(readOnlyCommand(bad), false, bad);
    }
  });
});

describe('Account colours and gradients (app.ts)', () => {
  test('isAccountColor validates solid hex and 2-4 stop gradients', () => {
    assert.equal(isAccountColor('#6fa8ff'), true);
    assert.equal(isAccountColor(ANTIGRAVITY_GRADIENT), true);
    assert.equal(isAccountColor('grad:#ff9b45,#ff5f6d'), true);
    assert.equal(isAccountColor('grad:#111111'), false);
    assert.equal(isAccountColor('grad:#111111,#222222,#333333,#444444,#555555'), false);
    assert.equal(isAccountColor('linear-gradient(red, blue)'), false);
  });

  test('colorStops, colorSolid and colorCss handle solids and gradients', () => {
    assert.deepEqual(colorStops('#6FA8FF'), ['#6fa8ff']);
    assert.deepEqual(colorStops(ANTIGRAVITY_GRADIENT), ['#3186ff', '#00b95c', '#ffe432', '#fc413d']);
    assert.equal(colorSolid(ANTIGRAVITY_GRADIENT), '#3186ff');
    assert.equal(colorCss('#6fa8ff'), '#6fa8ff');
    assert.equal(colorCss(ANTIGRAVITY_GRADIENT), 'linear-gradient(135deg, #3186ff, #00b95c, #ffe432, #fc413d)');
  });
});
