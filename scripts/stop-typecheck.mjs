// Claude Code Stop hook (.claude/settings.json): type-check and docs-check before an agent may finish.
// Skips when git shows no changes under src/, docs/ or CLAUDE.md (a Q&A turn must not be blocked by
// someone else's half-done edit). Exit 2 with the first errors on stderr blocks the stop and shows
// them to the agent. When the hook already blocked once in this stop (stop_hook_active), or a tool
// could not start at all, it reports but lets the agent stop, so nothing loops forever.
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

let input = {};
try {
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  input = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
} catch {
  /* no or bad input: still check */
}

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const run = (cmd, args) => spawnSync(cmd, args, { cwd: root, encoding: 'utf8', shell: process.platform === 'win32' });

const git = run('git', ['status', '--porcelain', '--', 'src', 'docs', 'CLAUDE.md']);
if (!git.error && git.status === 0 && !git.stdout.trim()) process.exit(0);

const checks = [
  ['npx tsc', run('npx', ['tsc', '--pretty', 'false'])],
  ['check-docs', run('npx', ['tsx', 'scripts/check-docs.ts'])],
];
const failed = checks.filter(([, r]) => r.error || r.status !== 0);
if (!failed.length) process.exit(0);

let report = '';
for (const [name, r] of failed) {
  if (r.error) {
    report += `${name} could not run (${r.error.message}); not blocking.\n`;
    continue;
  }
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim().split(/\r?\n/);
  const more = out.length > 15 ? `\n... ${out.length - 15} more lines` : '';
  report += `${name} failed: fix these before finishing.\n${out.slice(0, 15).join('\n')}${more}\n`;
}
process.stderr.write(report);
const blocking = failed.some(([, r]) => !r.error);
process.exit(blocking && !input.stop_hook_active ? 2 : 0);
