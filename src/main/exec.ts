// Short child processes started off the main thread (execOff): on Windows a spawn blocks the calling thread for tens
// to over a hundred ms (CreateProcess plus antivirus), which on main delayed the next click by that much. Every
// read-only run main makes (git, gh, netstat, the status line command) goes through here; the runs happen in
// exec-worker.ts. Falls back to execFile on main if the worker can't start or dies.
import { execFile } from 'node:child_process';
import createExecWorker from './exec-worker?nodeWorker';

export type ExecOpts = {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  timeout?: number;
  maxBuffer?: number;
  /** Written to the process's stdin, then closed. */
  input?: string;
  /** Run through the shell (a user's command line, e.g. the status line). */
  shell?: boolean;
};

/** execFile on the calling thread: only the fallback when the worker is gone. */
function execHere(cmd: string, args: string[], opts: ExecOpts): Promise<string> {
  const { input, ...o } = opts;
  return new Promise((res, rej) => {
    const p = execFile(cmd, args, { ...o, windowsHide: true, encoding: 'utf8' }, (err, so) => (err ? rej(Object.assign(err, { stdout: so })) : res(so)));
    if (input !== undefined) {
      p.stdin?.on('error', () => {});
      p.stdin?.end(input);
    }
  });
}

let worker: ReturnType<typeof createExecWorker> | null | undefined;
let seq = 0;
const waits = new Map<number, { res: (s: string) => void; rej: (e: unknown) => void; cmd: string }>();

/**
 * execFile, but the process is started from a worker thread. Rejects with the same .code execFile gives (exit status,
 * or 'ENOENT' when the program is missing) and the output so far as .stdout.
 */
export function execOff(cmd: string, args: string[], opts: ExecOpts = {}): Promise<string> {
  if (worker === undefined) {
    try {
      const w = createExecWorker({});
      w.unref();
      w.on('message', (m: { id: number; ok: boolean; stdout: string; code?: number | string; message?: string }) => {
        const wait = waits.get(m.id);
        if (!wait) return;
        waits.delete(m.id);
        if (m.ok) wait.res(m.stdout);
        else wait.rej(Object.assign(new Error(m.message ?? `${wait.cmd} failed`), { code: m.code, stdout: m.stdout }));
      });
      const dead = () => {
        worker = null;
        for (const w2 of waits.values()) w2.rej(Object.assign(new Error('exec worker stopped'), { code: 'EWORKER' }));
        waits.clear();
      };
      w.on('error', dead);
      w.on('exit', dead);
      worker = w;
    } catch {
      worker = null;
    }
  }
  const w = worker;
  if (!w) return execHere(cmd, args, opts);
  const id = ++seq;
  return new Promise<string>((res, rej) => {
    waits.set(id, { res, rej, cmd });
    w.postMessage({ id, cmd, args, opts });
  });
}
