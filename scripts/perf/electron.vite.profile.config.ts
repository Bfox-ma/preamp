// Profiling build for scripts/perf.ts traces: same as electron.vite.config.ts but unminified, so
// function and React component names stay readable in CPU profiles. Output goes to scripts/perf/.build
// (gitignored); the real out/ and config are untouched.
import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  main: { build: { minify: false } },
  preload: { build: { minify: false } },
  renderer: {
    plugins: [react()],
    worker: { format: 'es' },
    build: { minify: false },
  },
});
