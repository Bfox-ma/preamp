import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  main: {},
  preload: {},
  renderer: {
    plugins: [react()],
    // ES module workers: the highlight worker (highlight-worker.ts) loads Shiki's grammars as separate chunks.
    worker: { format: 'es' },
  },
});
