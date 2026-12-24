// Bundle-composition build for scripts/perf/bundle.ts: the real config plus source maps (minified as shipped).
import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  main: {},
  preload: {},
  renderer: {
    plugins: [react()],
    worker: { format: 'es' },
    build: { sourcemap: true },
  },
});
