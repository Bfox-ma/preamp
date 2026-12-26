/** IPC: the Changes tab (files outside the folder, change stats) and the external editor. */
import type { ChangeStat } from './wire';
import { byId, DEMO, laneOr, SNAPSHOT } from './index';
import { Session, transcriptFile } from '../core/session';
import { app } from 'electron';
import { changeCache } from './ipc-session';
import { countLines, gitAt, hasHead } from './ipc-files';
import { handle, on } from './ipc';
import { join, resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';

// ---- the Changes tab's files outside the session's folder: what Claude did to each, read from its transcript
/** One Edit / Write Claude made to a file outside the folder (strings capped). */
export type OutsideEdit = { tool: 'Write' | 'Edit'; old?: string; text: string };
/** A file outside the folder as the Changes tab lists it: new or edited, lines in / out, why (Claude's words before the edit) and its edits. */
export type OutsideChange = { path: string; kind: 'new' | 'edited'; add: number; del: number; why?: string; edits: OutsideEdit[] };
const OUT_EDIT_CAP = 6000;
const OUT_EDITS = 8;
const lineCount = (s: string) => (s ? s.split('\n').length : 0);
/** Claude's words before an edit, as one line: the first sentence, at most 160 characters. */
const whyLine = (t: string) => {
  const s = t.replace(/[`*_#>]/g, '').replace(/\s+/g, ' ').trim();
  const m = s.match(/^(.+?[.!?])(\s|$)/);
  return (m ? m[1] : s).slice(0, 160) || undefined;
};
handle('outsideChanges', async (laneId: string, paths: string[] = []): Promise<OutsideChange[]> => {
  const l = byId(laneId);
  const sid = l?.session.state.sessionId;
  const file = l && sid ? transcriptFile(sid, l.meta.cwd) : undefined;
  const want = new Map((Array.isArray(paths) ? paths : []).filter((p): p is string => typeof p === 'string').map((p) => [p.replace(/\\/g, '/').toLowerCase(), p]));
  if (!file || !want.size) return [];
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch {
    return [];
  }
  const out = new Map<string, OutsideChange>();
  let lastWords = '';
  for (const line of text.split('\n')) {
    if (!line.includes('"assistant"')) continue;
    let o: { type?: string; message?: { content?: unknown } };
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (o.type !== 'assistant' || !Array.isArray(o.message?.content)) continue;
    for (const b of o.message.content as { type?: string; text?: string; name?: string; input?: Record<string, unknown> }[]) {
      if (b.type === 'text' && typeof b.text === 'string' && b.text.trim()) lastWords = b.text;
      if (b.type !== 'tool_use' || !b.input) continue;
      const fp = typeof b.input.file_path === 'string' ? b.input.file_path : '';
      const key = fp.replace(/\\/g, '/').toLowerCase();
      const orig = want.get(key);
      if (!orig) continue;
      const str = (v: unknown) => (typeof v === 'string' ? v : '');
      const ops: OutsideEdit[] =
        b.name === 'Write'
          ? [{ tool: 'Write', text: str(b.input.content) }]
          : b.name === 'Edit'
            ? [{ tool: 'Edit', old: str(b.input.old_string), text: str(b.input.new_string) }]
            : b.name === 'MultiEdit' && Array.isArray(b.input.edits)
              ? (b.input.edits as Record<string, unknown>[]).map((x) => ({ tool: 'Edit' as const, old: str(x.old_string), text: str(x.new_string) }))
              : [];
      if (!ops.length) continue;
      let c = out.get(key);
      if (!c) out.set(key, (c = { path: orig, kind: ops[0].tool === 'Write' ? 'new' : 'edited', add: 0, del: 0, edits: [] }));
      for (const op of ops) {
        c.add += lineCount(op.text);
        c.del += op.old !== undefined ? lineCount(op.old) : 0;
        c.edits.push({ tool: op.tool, old: op.old?.slice(0, OUT_EDIT_CAP), text: op.text.slice(0, OUT_EDIT_CAP) });
      }
      if (c.edits.length > OUT_EDITS) c.edits = c.edits.slice(-OUT_EDITS);
      const w = lastWords ? whyLine(lastWords) : undefined;
      if (w) c.why = w;
    }
  }
  return [...want.values()].map((p) => out.get(p.replace(/\\/g, '/').toLowerCase()) ?? { path: p, kind: 'edited', add: 0, del: 0, edits: [] });
});

handle('changeStats', (laneId?: string, paths: string[] = []): Promise<Record<string, ChangeStat>> => {
  const cwd = resolve(laneOr(laneId).meta.root);
  const list = Array.isArray(paths) ? paths.filter((p): p is string => typeof p === 'string') : [];
  const rootKey = cwd.toLowerCase();
  const pathsKey = list.join('\n');
  let byPaths = changeCache.get(rootKey);
  const hit = byPaths?.get(pathsKey);
  if (hit && Date.now() - hit.at < 1500) return hit.stats;
  if (!byPaths) changeCache.set(rootKey, (byPaths = new Map()));
  if (byPaths.size > 8) byPaths.clear();
  const stats = changeStatsOf(cwd, list);
  byPaths.set(pathsKey, { at: Date.now(), stats });
  return stats;
});
async function changeStatsOf(cwd: string, paths: string[]): Promise<Record<string, ChangeStat>> {
  const git = gitAt(cwd);
  const map: Record<string, ChangeStat> = {};
  const key = (p: string) => p.replace(/\\/g, '/').toLowerCase();
  // 'src/{a.ts => b.ts}' or 'a.ts => b.ts' -> the new name.
  const renamed = (p: string) => (p.includes('{') ? p.replace(/\{[^{}]* => ([^{}]*)\}/, '$1').replace(/\/\//g, '/') : p.split(' => ').pop()!);
  try {
    const head = await hasHead(git, cwd);
    if (head) {
      // One git run for both: --raw lines (':<modes> <shas> <status>\t<path>[\t<new path>]') give the status,
      // --numstat lines the counts.
      const out = await git(['diff', '--raw', '--numstat', '-M', '--relative', 'HEAD']);
      const statusOf = new Map<string, string>();
      for (const line of out.split(/\r?\n/)) {
        if (!line) continue;
        if (line.startsWith(':')) {
          const [meta, a, b] = line.split('\t');
          statusOf.set(key(b ?? a ?? ''), meta.split(' ').pop() ?? '');
          continue;
        }
        const [a, d, ...rest] = line.split('\t');
        if (!rest.length) continue;
        map[key(renamed(rest.join('\t')))] = { add: Number(a) || 0, del: Number(d) || 0, binary: a === '-' };
      }
      for (const [k, st] of statusOf) {
        const m = map[k];
        if (!m) continue;
        m.status = st[0] === 'A' ? 'new' : st[0] === 'D' ? 'deleted' : st[0] === 'R' ? 'renamed' : undefined;
      }
    }
    const want = paths.filter((p) => !map[key(p)]).slice(0, 200);
    if (want.length) {
      const fresh = (await git(['ls-files', '--others', '--exclude-standard', '--', ...want])) + (head ? '' : await git(['ls-files', '--cached', '--', ...want]));
      for (const f of new Set(fresh.split(/\r?\n/).filter(Boolean))) {
        const c = await countLines(join(cwd, f));
        map[key(f)] = { add: c.lines, del: 0, status: 'new', binary: c.binary || undefined };
      }
      const left = head ? want.filter((p) => !map[key(p)]) : [];
      if (left.length) {
        const tracked = new Set((await git(['ls-files', '--cached', '--', ...left])).split(/\r?\n/).filter(Boolean).map(key));
        // Not tracked and still there: git ignores it, so nothing measured it.
        for (const p of left) if (tracked.has(key(p)) || !existsSync(join(cwd, p))) map[key(p)] = { add: 0, del: 0, status: 'same' };
      }
    }
  } catch {
    // Not a repo, or git missing: no counts (the preview says why).
  }
  return map;
}
on('setEffort', (laneId: string, v) => byId(laneId)?.session.setEffort(v as Parameters<Session['setEffort']>[0]));
on('setThinking', (laneId: string, on: boolean) => byId(laneId)?.session.setThinking(on === true));
// /model's Enter: the pick becomes the default for new sessions, in ~/.claude/settings.json 'model' (as the CLI saves it).
/**
 * The external editor as Claude Code picks it: $VISUAL, else $EDITOR, else 'start /wait notepad'; VS Code and
 * Sublime get their wait flags so the edit returns when the file closes.
 */
export function editorCommand(): string {
  const e = (process.env.VISUAL || process.env.EDITOR || '').trim() || 'start /wait notepad';
  const first = e.split(/\s+/)[0]?.toLowerCase() ?? '';
  if (first === 'code' && !/\s-w\b|--wait/.test(e)) return `${e} -w`;
  if (first === 'subl' && !/--wait/.test(e)) return `${e} --wait`;
  return e;
}
/** The editor's short name for 'ctrl+g to edit in <name>' (the CLI shows it when 8 characters or fewer). */
export function editorName(): string | undefined {
  const words = editorCommand().split(/\s+/).filter((w) => !w.startsWith('/') && !w.startsWith('-') && !/^(start|cmd|cmd\.exe)$/i.test(w));
  const n = (words[0] ?? '').split(/[\\/]/).pop()?.replace(/\.exe$/i, '') ?? '';
  return n && n.length <= 8 ? n : undefined;
}
/** Write text to a temp file and open it in the editor; resolves with the saved text once the editor exits (wait), or at once. */
function openInEditor(text: string, ext: string, wait: boolean): Promise<string | null> {
  if (DEMO || SNAPSHOT) return Promise.resolve(null);
  const file = join(app.getPath('temp'), `quill-edit-${process.pid}-${Date.now()}.${ext.replace(/[^a-z0-9]/gi, '') || 'md'}`);
  try {
    writeFileSync(file, text);
  } catch {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const child = spawn(`${editorCommand()} "${file}"`, { shell: true, windowsHide: false, stdio: 'ignore', detached: !wait });
    const done = (ok: boolean) => {
      let out: string | null = null;
      if (ok && wait) {
        try {
          out = readFileSync(file, 'utf8');
        } catch {
          out = null;
        }
        try {
          rmSync(file, { force: true });
        } catch {
          /* left in temp */
        }
      }
      resolve(out);
    };
    child.on('error', () => done(false));
    if (wait) child.on('exit', () => done(true));
    else {
      child.unref();
      done(true);
    }
  });
}
// Ctrl+G in the prompt (and in dialogs' answer fields): edit the draft in the external editor, as the CLI does.
handle('editInEditor', (laneId: string, text: string) => (byId(laneId) ? openInEditor(String(text ?? ''), 'md', true) : null));
// 'v' in transcript mode: the transcript as text in the editor (read only, nothing comes back).
handle('viewInEditor', (laneId: string, text: string) => (byId(laneId) ? openInEditor(String(text ?? ''), 'txt', false).then(() => true) : false));
handle('editorName', () => editorName());
