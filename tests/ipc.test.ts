// Static check that every main module registering top-level IPC handlers is actually imported at runtime from
// src/main/index.ts (an `export type` or `import type` is erased by TypeScript and would silently drop handlers).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const mainDir = resolve(dirname(fileURLToPath(import.meta.url)), '../src/main');

/** Collect every relative `./foo` module reachable via non-type runtime imports starting at `entry`. */
function runtimeGraph(entry: string): Set<string> {
  const seen = new Set<string>([entry]);
  const queue = [entry];
  while (queue.length) {
    const file = queue.pop()!;
    const src = readFileSync(join(mainDir, file), 'utf8');
    // Match `import './x'`, `import { a } from './x'`, `export { a } from './x'` — skip `import type` / `export type`.
    for (const m of src.matchAll(/^(?:import|export)\s+(?!type\b)(?:[^;'"]*\s+from\s+)?['"]\.\/([^'"]+)['"]/gm)) {
      const target = `${m[1].replace(/\.js$/, '')}.ts`;
      if (!seen.has(target)) {
        try {
          readFileSync(join(mainDir, target), 'utf8');
          seen.add(target);
          queue.push(target);
        } catch {
          /* worker query import or non-ts file */
        }
      }
    }
  }
  return seen;
}

describe('Main IPC module reachability', () => {
  test('every src/main module that registers top-level handle() / on() is runtime-imported from index.ts', () => {
    const reachable = runtimeGraph('index.ts');
    const files = readdirSync(mainDir).filter((f) => f.endsWith('.ts'));
    const dropped: string[] = [];
    for (const f of files) {
      const src = readFileSync(join(mainDir, f), 'utf8');
      if (/^(?:handle|on|ipcMain\.(?:handle|on))\(/m.test(src) && !reachable.has(f)) dropped.push(f);
    }
    assert.deepEqual(dropped, [], `IPC modules not runtime-imported from src/main/index.ts: ${dropped.join(', ')}`);
  });
});
