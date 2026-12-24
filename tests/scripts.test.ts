// Details' Scripts unit (src/core/scripts.ts): what a project can run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inFolder, projectScripts, runnerOf } from '../src/core/scripts';

const pkg = (scripts: Record<string, unknown>) => JSON.stringify({ scripts });

test('the package manager comes from the lock file', () => {
  assert.equal(runnerOf([]), 'npm run');
  assert.equal(runnerOf(['pnpm-lock.yaml']), 'pnpm');
  assert.equal(runnerOf(['yarn.lock']), 'yarn');
  assert.equal(runnerOf(['bun.lockb']), 'bun run');
  assert.equal(runnerOf(['bun.lock']), 'bun run');
});

test('the usual scripts first, then by name', () => {
  const r = projectScripts({ packageJson: pkg({ zed: 'z', format: 'f', alpha: 'a', test: 't', dev: 'vite', check: 'c' }), names: [] });
  assert.deepEqual(r.map((x) => x.name), ['dev', 'test', 'check', 'format', 'alpha', 'zed']);
  assert.deepEqual(r[0], { id: 'package:dev', name: 'dev', cmd: 'npm run dev', body: 'vite' });
});

test('a name a shell would read as more than a name is left out', () => {
  const r = projectScripts({ packageJson: pkg({ 'test:unit': 'x', 'a; del b': 'x', '$(x)': 'x', '--help': 'x', 'two words': 'x', n: 3 }), names: [] });
  assert.deepEqual(r.map((x) => x.name), ['test:unit']);
});

test('broken or odd files give nothing', () => {
  for (const packageJson of ['{', 'null', '[]', '{"scripts":[]}', '{}']) assert.deepEqual(projectScripts({ packageJson, names: [] }), []);
});

test('Makefile targets, not assignments or special targets', () => {
  const r = projectScripts({ makefile: 'CC := gcc\nX:=1\n.PHONY: build\nbuild: a.o\n\tcc\nbuild:\nrun-it:\n%.o: %.c\n', names: [] });
  assert.deepEqual(r.map((x) => x.cmd), ['make build', 'make run-it']);
});

test('poe tasks, as lines and as tables', () => {
  const r = projectScripts({ pyproject: '[tool.poe.tasks]\ntest = "pytest -q" # quick\nserve = { cmd = "uvicorn" }\n\n[tool.poe.tasks.lint]\ncmd = "ruff"\n\n[tool.other]\nnope = "x"\n', names: [] });
  assert.deepEqual(r, [
    { id: 'poe:test', name: 'test', cmd: 'poe test', body: 'pytest -q' },
    { id: 'poe:lint', name: 'lint', cmd: 'poe lint' },
    { id: 'poe:serve', name: 'serve', cmd: 'poe serve' },
  ]);
});

test('a terminal above the project goes there first', () => {
  assert.equal(inFolder('npm run dev', 'C:\\Dev\\app', 'c:/dev/app/'), 'npm run dev');
  assert.equal(inFolder('npm run dev', 'C:\\Dev', "C:\\Dev\\it's"), "cd 'C:\\Dev\\it''s'; npm run dev");
});
