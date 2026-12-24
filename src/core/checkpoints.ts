// File checkpoints for engines that keep none themselves (Codex, Antigravity): rewind can then restore files as
// Claude Code's does. Before each message the session folder is snapshotted into a shadow git store (its own
// GIT_DIR outside the folder, one index per session, the folder's .gitignore applies; the folder's own repo is never
// touched). Rewinding restores only the files the agent edited since that message (as Claude Code's checkpoints
// do): back to their content then, or deleted if they did not exist. Only for folders inside a git repo (so a
// parent folder such as C:\Dev full of projects is never hashed). A manifest per conversation (messages to trees,
// edited files) is kept beside the store, so a resumed conversation can still rewind. Messages are named by
// `checkpointKey()` (their place among the user's messages and a hash of the text), which survives a reload.
import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';

/** How git runs: execFile here; main passes execOff (off its thread). */
export type CheckpointExec = (cmd: string, args: string[], opts: { cwd: string; env: NodeJS.ProcessEnv; timeout: number; maxBuffer: number }) => Promise<string>;
export type CheckpointOptions = { store: string; exec?: CheckpointExec };

const execHere: CheckpointExec = (cmd, args, opts) => new Promise((res, rej) => execFile(cmd, args, { ...opts, windowsHide: true, encoding: 'utf8' }, (err, out) => (err ? rej(err) : res(out))));

/** A user message's name for checkpoints: its place among the user's messages and a hash of its text. */
export function checkpointKey(nth: number, text: string): string {
  return `${nth}:${createHash('sha1').update(text).digest('hex').slice(0, 10)}`;
}

type Manifest = { trees: Record<string, { tree: string; n: number }>; edits: { n: number; path: string }[]; n: number };

export class FileCheckpoints {
  private ready?: Promise<boolean>;
  private m: Manifest = { trees: {}, edits: [], n: 0 };
  private index: string;
  private sid?: string;
  private saveTimer?: ReturnType<typeof setTimeout>;
  private exec: CheckpointExec;
  readonly store: string;

  constructor(
    readonly cwd: string,
    opts: CheckpointOptions,
  ) {
    this.store = opts.store;
    this.exec = opts.exec ?? execHere;
    this.index = join(this.store, `index-${randomBytes(6).toString('hex')}`);
  }

  private run(args: string[], timeout = 30_000): Promise<string> {
    const env = { ...process.env, GIT_DIR: this.store, GIT_WORK_TREE: this.cwd, GIT_INDEX_FILE: this.index };
    return this.exec('git', ['-c', 'core.autocrlf=false', '-c', 'core.safecrlf=false', '-c', 'core.quotePath=false', ...args], { cwd: this.cwd, env, timeout, maxBuffer: 32 * 1024 * 1024 });
  }

  private inRepo(): boolean {
    for (let d = resolve(this.cwd); ; d = dirname(d)) {
      if (existsSync(join(d, '.git'))) return true;
      if (dirname(d) === d) return false;
    }
  }

  private init(): Promise<boolean> {
    this.ready ??= (async () => {
      if (!this.inRepo()) return false;
      mkdirSync(this.store, { recursive: true });
      if (!existsSync(join(this.store, 'HEAD'))) {
        await this.run(['init', '-q']);
        await this.run(['config', 'gc.auto', '0']);
      }
      return true;
    })().catch(() => false);
    return this.ready;
  }

  private file(sid: string) {
    return join(this.store, 'conversations', `${sid.replace(/[^\w-]/g, '_')}.json`);
  }

  /**
   * The conversation these checkpoints belong to: a resumed one reads what was kept for it; a new id (a rewound or
   * forked Antigravity conversation continues under another) takes what this run has along.
   */
  bind(sid: string | undefined) {
    if (!sid || sid === this.sid) return;
    const first = !this.sid;
    this.sid = sid;
    if (first) {
      try {
        const got = JSON.parse(readFileSync(this.file(sid), 'utf8')) as Manifest;
        if (got && typeof got === 'object' && got.trees && Array.isArray(got.edits)) {
          this.m = { trees: { ...got.trees, ...this.m.trees }, edits: [...got.edits, ...this.m.edits], n: Math.max(got.n ?? 0, this.m.n) };
        }
      } catch {
        /* nothing kept for it */
      }
    }
    this.persist();
  }

  private persist() {
    if (!this.sid) return;
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      try {
        mkdirSync(join(this.store, 'conversations'), { recursive: true });
        writeFileSync(this.file(this.sid!), JSON.stringify(this.m));
      } catch {
        /* the next change tries again */
      }
    }, 300);
  }

  /** Snapshot the folder as it is before the message `key` goes out. Quietly does nothing when it cannot. */
  async snapshot(key: string): Promise<void> {
    try {
      if (!(await this.init())) return;
      await this.run(['add', '-A', '--ignore-errors', '.'], 60_000).catch(() => {});
      const tree = (await this.run(['write-tree'])).trim();
      if (!/^[0-9a-f]{40,64}$/.test(tree)) return;
      this.m.n++;
      this.m.trees[key] = { tree, n: this.m.n };
      this.persist();
    } catch {
      /* no checkpoint for this message */
    }
  }

  /** The agent edited `path` in the turn running now (the last snapshot's). */
  edited(path: string) {
    if (!path || !this.m.n) return;
    this.m.edits.push({ n: this.m.n, path });
    this.persist();
  }

  has(key: string) {
    return !!this.m.trees[key];
  }

  /** Restore (or with dryRun, list) the files the agent edited since message `key`. */
  async restore(key: string, dryRun: boolean): Promise<{ ok: boolean; error?: string; files?: string[]; insertions?: number; deletions?: number }> {
    const cp = this.m.trees[key];
    if (!cp || !(await this.init())) return { ok: false, error: 'That message has no checkpoint (checkpoints start once the app has them, in a git repo).' };
    const rels = [
      ...new Set(
        this.m.edits
          .filter((e) => e.n >= cp.n)
          .map((e) => (isAbsolute(e.path) ? relative(this.cwd, e.path) : e.path))
          .filter((r) => r && !r.startsWith('..') && !isAbsolute(r))
          .map((r) => r.replace(/\\/g, '/')),
      ),
    ];
    if (!rels.length) return { ok: true, files: [], insertions: 0, deletions: 0 };
    try {
      await this.run(['add', '-A', '--ignore-errors', '--', ...rels]).catch(() => {});
      const stat = await this.run(['diff', '--cached', '--numstat', cp.tree, '--', ...rels]);
      let insertions = 0;
      let deletions = 0;
      const files: string[] = [];
      for (const line of stat.split('\n')) {
        const [add, del, file] = line.split('\t');
        if (!file) continue;
        files.push(join(this.cwd, file));
        // Restoring takes back what was added since and puts back what was removed.
        insertions += Number(del) || 0;
        deletions += Number(add) || 0;
      }
      if (dryRun || !files.length) return { ok: true, files, insertions, deletions };
      const changed = files.map((f) => relative(this.cwd, f).replace(/\\/g, '/'));
      const inTree = new Set((await this.run(['ls-tree', '-r', '--name-only', cp.tree, '--', ...changed])).split('\n').filter(Boolean));
      const back = changed.filter((r) => inTree.has(r));
      if (back.length) await this.run(['checkout', cp.tree, '--', ...back]);
      for (const r of changed.filter((x) => !inTree.has(x))) rmSync(join(this.cwd, r), { force: true });
      return { ok: true, files, insertions, deletions };
    } catch (e) {
      return { ok: false, error: `Could not restore the files: ${(e as Error).message.split('\n')[0]}` };
    }
  }

  /** The session ended: its index file goes (the store and the manifests stay). */
  dispose() {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      if (this.sid)
        try {
          writeFileSync(this.file(this.sid), JSON.stringify(this.m));
        } catch {
          /* gone */
        }
    }
    rmSync(this.index, { force: true });
  }
}

/** The checkpoint key of user message `entryId` in `entries` (its place among the user's own, non-steering messages). */
export function keyOfEntry(entries: readonly { id?: number; kind: string; text?: string; steer?: boolean }[], entryId: number): string | undefined {
  let nth = 0;
  for (const e of entries) {
    if (e.kind !== 'user' || e.steer) continue;
    nth++;
    if (e.id === entryId) return checkpointKey(nth, e.text ?? '');
  }
  return undefined;
}
