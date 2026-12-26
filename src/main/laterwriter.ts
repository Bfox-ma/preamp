// Small state files written off the main thread. No Electron, so tests/laterwriter.test.ts runs it.
import { renameSync, rmSync, writeFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';

/** Waits without the event loop: flush() runs while the app quits. */
const pause = (ms: number) => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * A small state file written off the main thread: debounced (delay ms after the last change), atomically (temp file,
 * then rename), one write at a time. flush() writes what is pending synchronously (on quit). A rename is refused while a
 * reader has the file open: then a plain write, which a crash can cut short, or with whole: true another try later.
 */
export function laterWriter(file: () => string, body: () => string, delay: number, { whole = false } = {}) {
  let timer: NodeJS.Timeout | undefined;
  let chain = Promise.resolve();
  /** Bumped by every write, so an older write that finishes late never replaces a newer one. */
  let gen = 0;
  let writing = 0;
  /** Sync, so nothing can run between a generation check and the swap. */
  const swap = (tmp: string, text: string, tries: number): boolean => {
    for (let i = 0; i < tries; i++) {
      if (i) pause(20);
      try {
        renameSync(tmp, file());
        return true;
      } catch {
        /* refused */
      }
    }
    rmSync(tmp, { force: true });
    if (whole) return false;
    writeFileSync(file(), text);
    return true;
  };
  const write = async (text: string, mine: number) => {
    const tmp = `${file()}.${process.pid}.tmp`;
    try {
      await writeFile(tmp, text);
      if (mine !== gen) rmSync(tmp, { force: true });
      else if (!swap(tmp, text, 1)) schedule();
    } catch {
      /* best effort */
    }
  };
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      const text = body();
      const mine = ++gen;
      writing++;
      chain = chain.then(() => write(text, mine)).finally(() => void writing--);
    }, delay);
  };
  return {
    schedule,
    flush() {
      // One under way would not finish before the process ends.
      if (!timer && !writing) return;
      clearTimeout(timer);
      timer = undefined;
      gen++;
      // Its own name: an unfinished write still has the other one open.
      const tmp = `${file()}.${process.pid}.quit.tmp`;
      try {
        const text = body();
        writeFileSync(tmp, text);
        swap(tmp, text, 5);
      } catch {
        /* best effort */
      }
    },
  };
}
