// Notices when Claude Code's saved conversations appear, go or are archived, whoever did it: the CLI deletes and renames
// too. No Electron, so tests/convwatch.test.ts runs it on real folders.
import { type FSWatcher, realpathSync, statSync, watch } from 'node:fs';

const TRANSCRIPT = /\.jsonl$/i;
const ARCHIVE = /(^|[\\/])archived\.json$/i;

/** Not a transcript that grows ('change'), which a running turn does many times a second. No name: too many events at once to say. */
export const matters = (type: string, name: string | null): boolean =>
  !name || ARCHIVE.test(name) || (type === 'rename' && (TRANSCRIPT.test(name) || !/[\\/]/.test(name)));

/**
 * Calls changed 300 ms after an event and at most every 2 s, so a steady stream neither holds it off nor runs it all
 * the time; the last event always has a call after it. A root that is not there yet, or is another folder by the same
 * name since, is looked for every `retry` ms.
 */
export function watchConversations(root: string, changed: () => void, { settle = 300, gap = 2_000, retry = 15_000 } = {}) {
  let watcher: FSWatcher | undefined;
  /** The folder that is watched, by identity: a replaced one leaves a watcher that hears nothing. */
  let folder: string | undefined;
  let timer: NodeJS.Timeout | undefined;
  let last = 0;
  const soon = () => {
    timer ??= setTimeout(() => {
      timer = undefined;
      last = Date.now();
      changed();
    }, Math.max(settle, last + gap - Date.now())).unref();
  };
  const drop = () => {
    watcher?.close();
    watcher = undefined;
    folder = undefined;
  };
  const attach = (first?: boolean) => {
    let now: string | undefined;
    try {
      const s = statSync(root, { bigint: true });
      if (s.isDirectory()) now = `${s.dev}:${s.ino}`;
    } catch {
      /* not there */
    }
    if (now === folder && (watcher || !now)) return;
    drop();
    if (now) {
      try {
        // Its long name: under a short one (8.3, as %TEMP% can be) libuv aborts the whole process on the first event (fs-event.c, uv_relative_path).
        const w = watch(realpathSync.native(root), { recursive: true }, (type, name) => matters(type, name) && soon());
        w.on('error', () => w === watcher && drop());
        w.unref();
        watcher = w;
        folder = now;
      } catch {
        /* the next round tries again */
      }
    }
    // Whatever happened while nobody watched.
    if (!first) soon();
  };
  attach(true);
  const rounds = setInterval(() => attach(), retry).unref();
  return {
    close() {
      clearInterval(rounds);
      clearTimeout(timer);
      drop();
    },
  };
}
