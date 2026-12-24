// Tool rows and results the CLI way (src/core/tools.ts): cliTool() names a call, toolResult() its '⎿' lines.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  cliDuration,
  cliTool,
  displayPath,
  editSummary,
  fmtBytes,
  fmtDuration,
  foldOf,
  gitOps,
  pendingEditHunks,
  shellHeader,
  shellKind,
  toolResult,
  WALK_SERVER,
  turnVerb,
  DRAFT_TOOL,
  SHOW_CODE_TOOL,
} from '../src/core/tools';

const CWD = 'C:\\Dev\\proj';
const HOME = 'C:\\Users\\me';

describe('cliTool', () => {
  test('file tools: label and a path relative to the session folder, ~ under home, as given elsewhere', () => {
    assert.deepEqual(cliTool('Read', { file_path: 'C:\\Dev\\proj\\src\\a.ts' }, CWD, HOME), { label: 'Read', arg: 'src\\a.ts' });
    assert.deepEqual(cliTool('Read', { file_path: 'C:/Dev/proj/src/a.ts' }, CWD, HOME), { label: 'Read', arg: 'src/a.ts' });
    assert.deepEqual(cliTool('Read', { file_path: 'C:\\Users\\me\\notes.md' }, CWD, HOME), { label: 'Read', arg: '~\\notes.md' });
    assert.deepEqual(cliTool('Read', { file_path: 'D:\\x.txt' }, CWD, HOME), { label: 'Read', arg: 'D:\\x.txt' });
    assert.deepEqual(cliTool('Read', { file_path: 'C:\\Dev\\proj\\doc.pdf', pages: '1-5' }, CWD), { label: 'Read', arg: 'doc.pdf · pages 1-5' });
    assert.deepEqual(cliTool('Edit', { file_path: 'C:\\Dev\\proj\\a.ts' }, CWD), { label: 'Update', arg: 'a.ts' });
    assert.deepEqual(cliTool('MultiEdit', { file_path: 'C:\\Dev\\proj\\a.ts' }, CWD), { label: 'Update', arg: 'a.ts' });
    assert.deepEqual(cliTool('Write', { file_path: 'C:\\Dev\\proj\\b.ts' }, CWD), { label: 'Write', arg: 'b.ts' });
    assert.deepEqual(cliTool('NotebookEdit', { notebook_path: 'C:\\Dev\\proj\\n.ipynb' }, CWD), { label: 'Edit Notebook', arg: 'n.ipynb' });
  });

  test('a plan file draws with no argument', () => {
    assert.deepEqual(cliTool('Write', { file_path: 'C:\\Users\\me\\.claude\\plans\\p.md' }, CWD, HOME), { label: 'Write', arg: '' });
  });

  test('shell: Bash and PowerShell show the command header', () => {
    assert.deepEqual(cliTool('Bash', { command: 'npm test', description: 'Run tests' }), { label: 'Bash', arg: 'npm test' });
    assert.deepEqual(cliTool('PowerShell', { command: 'Get-ChildItem' }), { label: 'PowerShell', arg: 'Get-ChildItem' });
    assert.deepEqual(cliTool('BashOutput', { bash_id: 'b7' }), { label: 'BashOutput', arg: 'b7' });
  });

  test('search: pattern, path and glob as key: "value"', () => {
    assert.deepEqual(cliTool('Grep', { pattern: 'TODO', path: 'C:\\Dev\\proj\\src', glob: '*.ts' }, CWD), { label: 'Search', arg: 'pattern: "TODO", path: "src", glob: "*.ts"' });
    assert.deepEqual(cliTool('Glob', { pattern: '**/*.md' }), { label: 'Search', arg: 'pattern: "**/*.md"' });
  });

  test('web, agents and the CLI-only rows', () => {
    assert.deepEqual(cliTool('WebFetch', { url: 'https://example.com/a', prompt: 'x' }), { label: 'Fetch', arg: 'https://example.com/a' });
    assert.deepEqual(cliTool('WebSearch', { query: 'node test runner' }), { label: 'Web Search', arg: '"node test runner"' });
    assert.deepEqual(cliTool('Task', { description: 'Find  the\ncallers', subagent_type: 'Explore' }), { label: 'Explore', arg: 'Find the callers' });
    assert.deepEqual(cliTool('Agent', { description: 'Do it' }), { label: 'Agent', arg: 'Do it' }, 'general-purpose reads Agent');
    assert.deepEqual(cliTool('Agent', { description: 'Do it', subagent_type: 'general-purpose' }), { label: 'Agent', arg: 'Do it' });
    assert.deepEqual(cliTool('TodoWrite', { todos: [] }), { label: 'TodoWrite', arg: '' });
    assert.equal(cliTool('ExitPlanMode', {}).label, "User approved Claude's plan:");
  });

  test("MCP tools: server - tool (MCP) and the first three plain arguments; claude_ai_ dropped", () => {
    assert.deepEqual(cliTool('mcp__github__get_issue', { owner: 'me', repo: 'r', number: 4, extra: 'cut' }), {
      label: 'github - get_issue (MCP)',
      arg: 'owner: "me", repo: "r", number: 4',
    });
    assert.equal(cliTool('mcp__claude_ai_Linear__list_issues', {}).label, 'Linear - list_issues (MCP)');
    const long = 'x'.repeat(80);
    assert.equal(cliTool('mcp__s__t', { q: long, obj: { a: 1 } }).arg, `q: "${'x'.repeat(57)}..."`);
    assert.equal(cliTool('mcp__s__t', { q: 'two\n  lines' }).arg, 'q: "two lines"');
  });

  test("the app's own tools", () => {
    assert.deepEqual(cliTool(SHOW_CODE_TOOL, { file: 'C:\\Dev\\proj\\src\\a.ts', start_line: 3, end_line: 9 }, CWD), { label: 'Walkthrough', arg: 'src/a.ts:3-9' });
    assert.deepEqual(cliTool(SHOW_CODE_TOOL, { file: 'a.ts', start_line: 3, end_line: 3 }, CWD), { label: 'Walkthrough', arg: 'a.ts:3' });
    assert.deepEqual(cliTool(DRAFT_TOOL, { kind: 'email', to: 'Dana <d@x.com>', body: 'hi' }), { label: 'Draft', arg: 'email to Dana' });
  });

  test('an unknown tool: its name', () => {
    assert.deepEqual(cliTool('LS', { path: 'src' }), { label: 'LS', arg: 'path: "src"' });
  });
});

describe('shellHeader', () => {
  test('comment-only Bash shows the comment; long commands cut to 2 lines / 160 chars', () => {
    assert.equal(shellHeader('# just a note', true), 'just a note');
    assert.equal(shellHeader('# just a note', false), '# just a note');
    assert.equal(shellHeader('a\nb\nc', true), 'a\nb…');
    assert.equal(shellHeader('x'.repeat(200), true), `${'x'.repeat(160)}…`);
    assert.equal(shellHeader('  ls -la \r', true), 'ls -la');
  });
});

describe('toolResult', () => {
  test('errors: the first line as Error: ..., the rest as body', () => {
    const r = toolResult('Bash', { command: 'x' }, undefined, '<tool_use_error>File not found\nmore</tool_use_error>', true);
    assert.equal(r.summary, 'Error: File not found');
    assert.deepEqual(r.body, ['more']);
    assert.equal(toolResult('Read', {}, undefined, 'Error: boom', true).summary, 'Error: boom');
    assert.equal(toolResult('Read', {}, undefined, '', true).summary, 'Error');
  });

  test('Read: lines (bold count), images, PDFs, notebooks; from text when only the text is known', () => {
    assert.deepEqual(toolResult('Read', {}, { type: 'text', file: { numLines: 12 } }, '', false), { summary: 'Read 12 lines', bold: ['12'] });
    assert.deepEqual(toolResult('Read', {}, { type: 'text', file: { numLines: 1 } }, '', false), { summary: 'Read 1 line', bold: ['1'] });
    assert.equal(toolResult('Read', {}, { type: 'image', file: { originalSize: 2048 } }, '', false).summary, 'Read image (2KB)');
    assert.equal(toolResult('Read', {}, { type: 'pdf', file: { originalSize: 3 * 1024 * 1024 } }, '', false).summary, 'Read PDF (3MB)');
    assert.equal(toolResult('Read', {}, { type: 'notebook', file: { cells: [1, 2] } }, '', false).summary, 'Read 2 cells');
    assert.equal(toolResult('Read', {}, undefined, '     1\ta\n     2\tb\n     3\tc\n', false).summary, 'Read 3 lines');
  });

  test('Edit: the structured patch as hunks and the CLI summary', () => {
    const hunks = [{ oldStart: 1, newStart: 1, lines: [' a', '-b', '+B', '+C'] }];
    const r = toolResult('Edit', { file_path: 'C:\\Dev\\proj\\a.ts' }, { filePath: 'C:\\Dev\\proj\\a.ts', structuredPatch: hunks }, 'ok', false, CWD);
    assert.equal(r.summary, 'Added 2 lines, removed 1 line');
    assert.deepEqual(r.hunks, hunks);
    // Resumed (no structured result): the first line of the text.
    assert.equal(toolResult('Edit', {}, undefined, 'The file a.ts has been updated.\nmore', false).summary, 'The file a.ts has been updated.');
  });

  test('Write: a new file shows its start, 10 lines while collapsed', () => {
    const content = Array.from({ length: 14 }, (_, i) => `line ${i + 1}`).join('\n') + '\n';
    const r = toolResult('Write', { file_path: 'C:\\Dev\\proj\\new.ts', content }, { type: 'create', filePath: 'C:\\Dev\\proj\\new.ts', content }, '', false, CWD);
    assert.equal(r.summary, 'Wrote 14 lines to new.ts');
    assert.deepEqual(r.wrote, { n: 14, path: 'new.ts' });
    assert.equal(r.total, 14);
    assert.equal(r.show, 10);
    assert.equal(r.body?.[0], 'line 1');
  });

  test('Bash: stdout + stderr tidied, 3 lines shown; the empty-output lines', () => {
    const r = toolResult('Bash', { command: 'x' }, { stdout: '\n\na\n\n\nb\nc\nd', stderr: 'warn\n' }, '', false);
    assert.deepEqual(r.body, ['a', '', 'b', 'c', 'd', 'warn']);
    assert.equal(r.total, 6);
    assert.equal(r.show, 3);
    assert.deepEqual(toolResult('Bash', {}, { stdout: '', stderr: '' }, '', false), { summary: '(No output)', dim: true });
    assert.equal(toolResult('Bash', {}, { stdout: '', stderr: '', interrupted: true }, '', false).summary, 'Interrupted');
    assert.equal(toolResult('Bash', {}, { stdout: '', stderr: '', backgroundTaskId: 'b1' }, '', false).summary, 'Running in the background (↓ to manage)');
    assert.equal(toolResult('Bash', {}, { stdout: '', stderr: '', returnCodeInterpretation: 'No matches found' }, '', false).summary, 'No matches found');
    // Resumed: the text the model got.
    assert.deepEqual(toolResult('Bash', {}, undefined, 'one\ntwo', false).body, ['one', 'two']);
  });

  test('Bash: a bashEditDiff under the output', () => {
    const out = {
      stdout: 'done',
      stderr: '',
      bashEditDiff: { files: [{ filePath: 'C:\\Dev\\proj\\a.ts', created: true, hunks: [{ oldStart: 0, newStart: 1, lines: ['+x', '+y'] }] }], moreFiles: 2 },
    };
    const r = toolResult('Bash', { command: 'node gen.js' }, out, '', false, CWD);
    assert.deepEqual(r.bashDiff?.files.map((f) => [f.path, f.verb, f.add, f.del]), [['a.ts', 'Created', 2, 0]]);
    assert.equal(r.bashDiff?.more, '… 2 more files changed');
    assert.equal(r.bashDiff?.treeMoved, false);
    assert.equal(toolResult('Bash', { command: 'git checkout main' }, out, '', false).bashDiff?.treeMoved, true);
    assert.equal(toolResult('Bash', { command: 'git pull' }, { stdout: '', bashEditDiff: { skipped: true } }, '', false).bashDiff?.note, '(file diff skipped for this git command)');
  });

  test('Grep and Glob: Found N (bold), files relative, content and count modes', () => {
    const files = toolResult('Grep', {}, { mode: 'files_with_matches', filenames: ['C:\\Dev\\proj\\a.ts', 'C:\\Dev\\proj\\b.ts'], numFiles: 2 }, '', false, CWD);
    assert.equal(files.summary, 'Found 2 files');
    assert.deepEqual(files.bold, ['2']);
    assert.deepEqual(files.body, ['a.ts', 'b.ts']);
    assert.equal(files.show, 0);
    assert.equal(toolResult('Grep', {}, { mode: 'content', content: 'a:1:x\nb:2:y', numLines: 2 }, '', false).summary, 'Found 2 lines');
    assert.equal(toolResult('Grep', {}, { mode: 'count', numMatches: 1, numFiles: 3 }, '', false).summary, 'Found 1 match across 3 files');
    assert.equal(toolResult('Glob', {}, { filenames: ['x'], numFiles: 1 }, '', false).summary, 'Found 1 file');
    assert.equal(toolResult('Glob', {}, undefined, 'No files found', false).summary, 'No files found');
  });

  test('WebFetch and WebSearch', () => {
    assert.deepEqual(toolResult('WebFetch', {}, { bytes: 12_600, code: 200, codeText: 'OK' }, '', false), { summary: 'Received 12.3KB (200 OK)', bold: ['12.3KB'] });
    assert.equal(toolResult('WebSearch', {}, { durationSeconds: 0.85, searchCount: 2 }, '', false).summary, 'Did 2 searches in 850ms');
    assert.equal(toolResult('WebSearch', {}, { durationSeconds: 12.4, results: ['text', { a: 1 }] }, '', false).summary, 'Did 1 search in 12s');
  });

  test('Task / Agent: Done with uses, tokens and time', () => {
    assert.equal(toolResult('Agent', {}, { totalToolUseCount: 3, totalTokens: 15_400, totalDurationMs: 138_000 }, '', false).summary, 'Done (3 tool uses · 15.4k tokens · 2m 18s)');
    assert.equal(toolResult('Task', {}, { totalToolUseCount: 1, totalTokens: 900, totalDurationMs: 9_000 }, '', false).summary, 'Done (1 tool use · 900 tokens · 9s)');
    assert.equal(toolResult('Agent', {}, undefined, 'whatever', false).summary, 'Done');
  });

  test('MCP and unknown tools: the text, 3 lines shown; empty reads (No content)', () => {
    const r = toolResult('mcp__github__get_issue', {}, undefined, [{ type: 'text', text: 'a\nb' }, { type: 'text', text: 'c\nd' }], false);
    assert.deepEqual(r.body, ['a', 'b', 'c', 'd']);
    assert.equal(r.show, 3);
    assert.deepEqual(toolResult('mcp__x__y', {}, undefined, '', false), { summary: '(No content)' });
  });

  test('TodoWrite and AskUserQuestion', () => {
    const t = toolResult('TodoWrite', {}, { newTodos: [{ content: 'a', status: 'completed' }, { content: 'b', status: 'pending' }] }, '', false);
    assert.deepEqual(t.body, ['☒ a', '☐ b']);
    const q = toolResult('AskUserQuestion', {}, undefined, 'User answered: "Which?"="Left"', false);
    assert.deepEqual(q.body, ['· Which? → Left']);
  });

  test('a body is capped at 200 lines, total keeps the real count', () => {
    const text = Array.from({ length: 250 }, (_, i) => String(i)).join('\n');
    const r = toolResult('Bash', {}, { stdout: text }, '', false);
    assert.equal(r.body?.length, 200);
    assert.equal(r.total, 250);
  });
});

describe('edit hunks', () => {
  test('editSummary', () => {
    assert.equal(editSummary([{ oldStart: 1, newStart: 1, lines: ['-a', '-b', '-c'] }]), 'Removed 3 lines');
    assert.equal(editSummary([{ oldStart: 1, newStart: 1, lines: ['+a'] }]), 'Added 1 line');
    assert.equal(editSummary([]), '');
  });

  test('pendingEditHunks numbers the change with 3 lines of context; a missing old text is undefined', () => {
    const file = ['1', '2', '3', '4', '5', '6', '7', '8'].join('\n');
    const h = pendingEditHunks(file, [{ old: '5', new: 'five' }]);
    assert.deepEqual(h, [{ oldStart: 2, newStart: 2, lines: [' 2', ' 3', ' 4', '-5', '+five', ' 6', ' 7', ' 8'] }]);
    assert.equal(pendingEditHunks(file, [{ old: 'nope', new: 'x' }]), undefined);
    assert.equal(pendingEditHunks(file, [{ old: '', new: 'x' }]), undefined);
    const all = pendingEditHunks('a x\nb\nc\nd\ne\nf\ng\nh\ni\nj\nk x', [{ old: 'x', new: 'y', all: true }]);
    assert.equal(all?.length, 2, 'far-apart matches make two hunks');
  });
});

describe('folds and git steps', () => {
  test('foldOf: reads, searches, shell kinds, MCP; edits draw their own row', () => {
    assert.equal(foldOf('Read', { file_path: 'C:\\Dev\\proj\\a.ts' }, CWD)?.kind, 'read');
    assert.equal(foldOf('Grep', { pattern: 'x' })?.hint, '"x"');
    assert.equal(foldOf('Bash', { command: 'grep -r foo . | head' })?.kind, 'search');
    assert.equal(foldOf('Bash', { command: 'ls -la' })?.kind, 'list');
    assert.equal(foldOf('Bash', { command: 'npm test' })?.kind, 'shell');
    assert.equal(foldOf('mcp__github__get_issue', {})?.kind, 'mcp');
    assert.equal(foldOf('Edit', { file_path: 'C:\\Dev\\proj\\a.ts' }), undefined);
    assert.equal(foldOf('Write', { file_path: 'C:\\Users\\me\\.claude\\projects\\x\\memory\\m.md' })?.kind, 'memwrite');
    assert.equal(foldOf(SHOW_CODE_TOOL, {}), undefined);
  });

  test('shellKind', () => {
    assert.equal(shellKind('cat a.txt'), 'read');
    assert.equal(shellKind('rg foo && cat x'), 'search');
    assert.equal(shellKind('npm run build'), undefined);
    assert.equal(shellKind('cat > f <<EOF\nx\nEOF'), undefined, 'a heredoc write is not a read');
  });

  test('gitOps: commit, push, PR', () => {
    assert.deepEqual(gitOps('git commit -m "x"', '[main 1a2b3c4] x\n 1 file changed'), [{ kind: 'committed', sha: '1a2b3c4' }]);
    assert.deepEqual(gitOps('git commit --amend --no-edit', '[main 9f8e7d6] x'), [{ kind: 'amended', sha: '9f8e7d6' }]);
    assert.deepEqual(gitOps('git push origin feat', 'To github.com:a/b.git\n * [new branch]      feat -> feat'), [{ kind: 'push', branch: 'feat' }]);
    assert.deepEqual(gitOps('git push --dry-run origin feat', ' * [new branch]      feat -> feat'), []);
    assert.deepEqual(gitOps('gh pr create --title t', 'https://github.com/a/b/pull/42\n'), [{ kind: 'pr', action: 'created', number: 42, mr: false }]);
    assert.deepEqual(gitOps('gh pr merge 42 --auto', 'https://github.com/a/b/pull/42'), [{ kind: 'pr', action: 'auto-merge-enabled', number: 42, mr: false }]);
  });
});

describe('formats', () => {
  test('fmtBytes, fmtDuration, cliDuration', () => {
    assert.equal(fmtBytes(512), '512 bytes');
    assert.equal(fmtBytes(1024), '1KB');
    assert.equal(fmtBytes(1536), '1.5KB');
    assert.equal(fmtBytes(5 * 1024 ** 3), '5GB');
    assert.equal(fmtDuration(9_400), '9s');
    assert.equal(fmtDuration(138_000), '2m 18s');
    assert.equal(fmtDuration(3_840_000), '1h 4m');
    assert.equal(cliDuration(0), '0s');
    assert.equal(cliDuration(42_900), '42s');
    assert.equal(cliDuration(134_000), '2m 14s');
    assert.equal(cliDuration(119_600), '2m 0s', 'seconds rounding up carries into minutes');
    assert.equal(cliDuration(3_786_000), '1h 3m 6s');
    assert.equal(cliDuration(2 * 86_400_000 + 4 * 3_600_000 + 10 * 60_000), '2d 4h 10m');
  });

  test('turnVerb is stable per seed; no seed is Baked', () => {
    assert.equal(turnVerb(''), 'Baked');
    assert.equal(turnVerb('abc'), turnVerb('abc'));
  });

  test('displayPath keeps the path\'s own separators', () => {
    assert.equal(displayPath('C:/Dev/proj/a/b.ts', CWD), 'a/b.ts');
    assert.equal(displayPath('C:\\Dev\\proj', CWD), 'C:\\Dev\\proj', 'the folder itself stays whole');
    assert.equal(displayPath('C:\\Dev\\project2\\x', CWD), 'C:\\Dev\\project2\\x', 'a sibling sharing the prefix is not inside');
  });
});

test('team tools read as Watch, Link, Team note; stop and check as Work with', () => {
  const t = (n: string, input: Record<string, unknown>) => {
    const r = cliTool(`mcp__${WALK_SERVER}__${n}`, input);
    return `${r.label}(${r.arg})`;
  };
  assert.equal(t('watch_session', { session: 'Builder' }), 'Watch(@Builder \u00b7 on)');
  assert.equal(t('watch_session', { session: 'Builder', active: false }), 'Watch(@Builder \u00b7 off)');
  assert.equal(t('link_sessions', { sessions: ['A', 'B'] }), 'Link(A <-> B)');
  assert.equal(t('link_sessions', { sessions: ['Builder'], mode: 'worker' }), 'Link(Builder \u00b7 worker)');
  assert.equal(t('link_sessions', { sessions: ['A', 'B'], mode: 'unlink' }), 'Unlink(A <-> B)');
  assert.equal(t('team_note', {}), 'Team note(read)');
  assert.equal(t('team_note', { action: 'append', content: 'x' }), 'Team note(append)');
  assert.equal(t('work_with_session', { session: 'w1', action: 'stop' }), 'Work with(@w1 \u00b7 stop)');
  assert.equal(t('work_with_session', { session: 'w1', action: 'check' }), 'Work with(@w1 \u00b7 check)');
});
