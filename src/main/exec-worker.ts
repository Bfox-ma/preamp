// Worker thread that starts short read-only child processes (git, gh, netstat, the status line command) for the main
// process. On Windows starting a process blocks the thread that calls spawn for tens to over a hundred ms
// (CreateProcess plus antivirus), so main hands those runs here and its event loop keeps answering clicks. Started
// once by execOff() in exec.ts via electron-vite's ?nodeWorker import; one message per run, answered by id.
import { execFile } from 'node:child_process';
import { parentPort } from 'node:worker_threads';

type Run = { id: number; cmd: string; args: string[]; opts: { cwd?: string; env?: NodeJS.ProcessEnv; timeout?: number; maxBuffer?: number; input?: string; shell?: boolean } };

parentPort?.on('message', (r: Run) => {
  const { input, ...opts } = r.opts;
  const p = execFile(r.cmd, r.args, { ...opts, windowsHide: true, encoding: 'utf8' }, (err, stdout) => {
    if (!err) return parentPort?.postMessage({ id: r.id, ok: true, stdout });
    const e = err as NodeJS.ErrnoException & { code?: number | string };
    parentPort?.postMessage({ id: r.id, ok: false, stdout, code: e.code, message: e.message });
  });
  if (input !== undefined) {
    p.stdin?.on('error', () => {});
    p.stdin?.end(input);
  }
});
