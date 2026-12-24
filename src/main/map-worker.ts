// Worker thread for the code map: reads every tracked source file (buildMap in projecttools.ts) off the main thread, where
// a big repo would freeze the window for seconds. write: also save map.md and map.json (readOrBuildMap); else (demo runs)
// only build in memory. Started by mapInWorker() in index.ts via electron-vite's ?nodeWorker import.
import { parentPort, workerData } from 'node:worker_threads';
import { buildMap, readOrBuildMap, readPurposes } from './projecttools';

const { root, head, files, force, write } = workerData as { root: string; head: string; files: string[]; force: boolean; write: boolean };
try {
  if (write) parentPort?.postMessage({ ok: true, md: readOrBuildMap(root, head, () => files, force) });
  else parentPort?.postMessage({ ok: true, ...buildMap(root, files, head, readPurposes(root)) });
} catch (err) {
  parentPort?.postMessage({ ok: false, error: err instanceof Error ? err.message : String(err) });
}
