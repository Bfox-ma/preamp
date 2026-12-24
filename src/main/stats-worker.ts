// Worker thread for /stats: scans every transcript (computeStats in stats.ts) off the main thread and posts
// the result back once. Started by statsInWorker() in index.ts via electron-vite's ?nodeWorker import.
import { parentPort, workerData } from 'node:worker_threads';
import { computeStats } from './stats';

const { root } = workerData as { root: string };
computeStats(root).then(
  (stats) => parentPort?.postMessage({ ok: true, stats }),
  (err: unknown) => parentPort?.postMessage({ ok: false, error: err instanceof Error ? err.message : String(err) }),
);
