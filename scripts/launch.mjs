// Starts the Preamp desktop app, rebuilding first only when something under src/ is newer
// than the last build. Usage: node scripts/launch.mjs [folder]
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const built = join(root, 'out', 'main', 'index.js');

function newest(dir) {
  let t = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    t = Math.max(t, e.isDirectory() ? newest(p) : statSync(p).mtimeMs);
  }
  return t;
}

const config = ['electron.vite.config.ts', 'package.json'].map((f) => statSync(join(root, f)).mtimeMs);
const stale = !existsSync(built) || Math.max(newest(join(root, 'src')), ...config) > statSync(built).mtimeMs;
if (stale) {
  console.log('Building Preamp...');
  const cli = join(root, 'node_modules', 'electron-vite', 'bin', 'electron-vite.js');
  const r = spawnSync(process.execPath, [cli, 'build'], { cwd: root, stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

const electron = join(root, 'node_modules', 'electron', 'dist', 'electron.exe');
spawn(electron, [root, ...process.argv.slice(2)], { cwd: process.cwd(), detached: true, stdio: 'ignore' }).unref();
