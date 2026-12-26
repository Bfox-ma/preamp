/** IPC: per-session actions: /stats, transcript export, clipboard, file lists, interrupt / mode, agent logs, tasks, MCP, chat paths, lane actions, rewind / fork. */
import { type AgentItem, type Decision, Session } from '../core/session';
import type { ChangeStat } from './wire';
import { app, clipboard, ClipboardItem, desktopCapturer, dialog, nativeImage, screen, shell } from 'electron';
import { addLane, byId, DEMO, DEV, engineOf, type Lane, laneName, laneOr, lanes, push, save, setRoot, SNAPSHOT, win } from './index';
import { HIDDEN, HIDDEN_TOP } from './ipc-files';
import { computeStats, demoStats, type UsageStats, usageStats } from './stats';
import createStatsWorker from './stats-worker?nodeWorker';
import { execOff } from './exec';
import { existsSync, statSync, writeFileSync } from 'node:fs';
import { handle, on } from './ipc';
import { stopTurn } from './team';
import { insideRoot } from './files';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { normDir, trusted, trustedFile } from './trust';
import { readdir, readFile } from 'node:fs/promises';

/** /stats: totals from Claude Code's transcripts (read-only, bounded); fixed numbers in demo and screenshot runs. */
/** /stats' scan in a worker thread (stats-worker.ts); on the main thread, yielding every ~8 ms, if the worker can't start. */
function statsInWorker(root: string): Promise<UsageStats> {
  return new Promise((res, rej) => {
    const inline = () => computeStats(root, true).then(res, rej);
    let w: ReturnType<typeof createStatsWorker>;
    try {
      w = createStatsWorker({ workerData: { root } });
    } catch {
      return void inline();
    }
    let done = false;
    w.once('message', (m: { ok: boolean; stats?: UsageStats; error?: string }) => {
      done = true;
      if (m.ok && m.stats) res(m.stats);
      else rej(new Error(m.error ?? 'stats failed'));
      void w.terminate();
    });
    w.once('error', () => !done && ((done = true), void inline()));
    w.once('exit', () => !done && ((done = true), void inline()));
  });
}
handle('usageStats', (): Promise<UsageStats> => (DEMO || SNAPSHOT ? Promise.resolve(demoStats()) : usageStats(statsInWorker)));
/** /context: the CLI's grid in the transcript; false when Claude Code can't be asked (the command is then sent as typed). */
handle('showContext', (laneId: string, cmd: string) => byId(laneId)?.session.showContext(typeof cmd === 'string' ? cmd.slice(0, 200) : '/context') ?? false);
/** /export's dialog: the transcript text (for Copy to clipboard) and the default file name. */
handle('transcriptText', (laneId: string): { text: string; name: string } | undefined => {
  const l = byId(laneId);
  return l ? { text: transcriptText(l), name: exportName(l) } : undefined;
});

/** The transcript as plain text, the way the CLI's /export writes it. */
function transcriptText(l: Lane): string {
  const lines: string[] = [];
  const elbow = (t: string) => t.split('\n').map((x, i) => (i === 0 ? `  ⎿  ${x}` : `     ${x}`)).join('\n');
  for (const e of l.session.state.entries) {
    switch (e.kind) {
      case 'user':
        lines.push('', `> ${e.text}`);
        break;
      case 'assistant':
        lines.push('', `● ${e.text}`);
        break;
      case 'tools':
        for (const c of e.calls) {
          lines.push('', `● ${c.label ? `${c.label}(${c.arg ?? ''})` : `${c.name} ${c.summary}`}`);
          if (c.rejected) lines.push(elbow(`User rejected ${c.name}${c.note ? ` - "${c.note}"` : ''}`));
          else if (c.result?.summary) lines.push(elbow(c.result.summary));
        }
        break;
      case 'shell':
        lines.push('', `! ${e.cmd}`, elbow((e.out + e.err).trimEnd() || '(No output)'));
        break;
      case 'cmd':
        if (e.cmd) lines.push('', `> ${e.cmd}`);
        lines.push(elbow(e.text));
        break;
      case 'info':
      case 'error':
        lines.push(elbow(e.text));
        break;
      case 'turn':
        lines.push('', `✻ Worked for ${e.text}`);
        break;
    }
  }
  return lines.join('\n').trim() + '\n';
}
/** /export [file]: write the transcript as text; with no name, a save dialog (the CLI's default name). */
/** The export file's default name: date-time and the first prompt's words ('2026-11-14-093012-fix-the-login.txt'). */
function exportName(l: Lane): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const first = l.session.state.entries.find((e) => e.kind === 'user');
  const slug = (first && 'text' in first ? first.text : 'conversation').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'conversation';
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}-${slug}.txt`;
}
handle('exportTranscript', async (laneId: string, name?: string): Promise<{ ok: boolean; path?: string; error?: string }> => {
  const l = byId(laneId);
  if (!l) return { ok: false, error: 'No such session.' };
  let target: string | undefined;
  if (typeof name === 'string' && name.trim()) {
    const n = name.trim().replace(/^["']|["']$/g, '');
    target = resolve(l.meta.cwd, /\.[a-z0-9]+$/i.test(n) ? n : `${n}.txt`);
  } else {
    if (!win) return { ok: false, error: 'No window.' };
    const r = await dialog.showSaveDialog(win, { defaultPath: join(l.meta.cwd, exportName(l)), filters: [{ name: 'Text', extensions: ['txt'] }] });
    if (r.canceled || !r.filePath) return { ok: false };
    target = r.filePath;
  }
  try {
    writeFileSync(target, transcriptText(l), 'utf8');
    return { ok: true, path: target };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
});
/** Snip (Snip.tsx): each screen as it is behind the app's window (left out of the capture for that moment), the
 *  window's own screen first, then the window itself. Demo and screenshot runs capture nothing. */
handle('snipScreens', async () => {
  const w = win;
  if (DEMO || SNAPSHOT || !w || w.isDestroyed()) return [];
  const own = await w.webContents.capturePage().catch(() => undefined);
  const out: { name: string; png: Uint8Array<ArrayBuffer> }[] = [];
  w.setContentProtection(true);
  try {
    await new Promise((r) => setTimeout(r, 120)); // the compositor drops the window from captures
    const all = screen.getAllDisplays();
    const here = String(screen.getDisplayMatching(w.getBounds()).id);
    const size = { width: Math.max(...all.map((d) => Math.round(d.size.width * d.scaleFactor))), height: Math.max(...all.map((d) => Math.round(d.size.height * d.scaleFactor))) };
    const got = (await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size })).filter((s) => !s.thumbnail.isEmpty());
    got.sort((a, b) => Number(b.display_id === here) - Number(a.display_id === here));
    got.forEach((s, i) => out.push({ name: got.length > 1 ? `Screen ${i + 1}` : 'Screen', png: new Uint8Array(s.thumbnail.toPNG()) }));
  } catch {
    /* the window's own picture is still there */
  } finally {
    if (!w.isDestroyed()) w.setContentProtection(false);
  }
  if (own && !own.isEmpty()) out.push({ name: 'This window', png: new Uint8Array(own.toPNG()) });
  return out;
});
/** The clipboard's image as base64 PNG (Alt V, like the CLI), or undefined when it holds none. */
handle('clipboardImage', async () => {
  try {
    for (const item of await clipboard.read()) {
      const type = item.types.find((t) => t === 'image/png') ?? item.types.find((t) => t.startsWith('image/'));
      if (!type) continue;
      const blob = (await item.getType(type)) as Blob;
      return { data: Buffer.from(await blob.arrayBuffer()).toString('base64'), mediaType: type };
    }
  } catch {
    /* nothing readable */
  }
  return undefined;
});
/** /stats ctrl+s: the stats drawn as a PNG (the CLI's 'copy as image'), put on the clipboard. */
handle('copyImage', async (dataUrl: string) => {
  const head = 'data:image/png;base64,';
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith(head)) return false;
  try {
    const png = Buffer.from(dataUrl.slice(head.length), 'base64');
    await clipboard.write([new ClipboardItem({ 'image/png': new Blob([png], { type: 'image/png' }) })]);
    return true;
  } catch {
    return false;
  }
});
/** ~/.claude/keybindings.json (Claude Code's own file), raw; undefined when there is none or it can't be read. */
handle('keybindings', async () => {
  try {
    return JSON.parse(await readFile(join(process.env.CLAUDE_CONFIG_DIR ?? join(app.getPath('home'), '.claude'), 'keybindings.json'), 'utf8')) as unknown;
  } catch {
    return undefined;
  }
});
/** Every file and folder under a session's root (relative, '/' separated, folders end in '/'), for '@' completion. */
const fileLists = new Map<string, { at: number; list: Promise<string[]> }>();
const FILE_LIST_CAP = 30_000;
function listProjectFiles(root: string): Promise<string[]> {
  const key = root.toLowerCase();
  const hit = fileLists.get(key);
  if (hit && Date.now() - hit.at < 20_000) return hit.list;
  const withDirs = (files: string[]) => {
    const dirs = new Set<string>();
    for (const f of files) {
      let i = f.lastIndexOf('/');
      while (i > 0) {
        const d = f.slice(0, i + 1);
        if (dirs.has(d)) break;
        dirs.add(d);
        i = f.lastIndexOf('/', i - 1);
      }
    }
    return [...dirs, ...files].slice(0, FILE_LIST_CAP);
  };
  const walk = async (): Promise<string[]> => {
    const out: string[] = [];
    const queue = [''];
    while (queue.length && out.length < FILE_LIST_CAP) {
      const rel = queue.shift()!;
      let items;
      try {
        items = await readdir(join(root, rel), { withFileTypes: true });
      } catch {
        continue;
      }
      for (const d of items) {
        if (HIDDEN.has(d.name) || (!rel && HIDDEN_TOP.has(d.name))) continue;
        const p = rel ? `${rel}/${d.name}` : d.name;
        if (d.isDirectory()) queue.push(p);
        else out.push(p);
      }
    }
    return out;
  };
  // git knows what's ignored; anything else gets a capped walk.
  const list = new Promise<string[]>((res) => {
    const fallback = () => void walk().then((f) => res(withDirs(f)), () => res([]));
    execOff('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: root, maxBuffer: 64 * 1024 * 1024 }).then(
      (stdout) => (stdout.trim() ? res(withDirs(stdout.split('\n').map((x) => x.trim()).filter(Boolean))) : fallback()),
      fallback,
    );
  });
  fileLists.set(key, { at: Date.now(), list });
  return list;
}
handle('listFiles', (laneId?: string) => listProjectFiles(resolve(laneOr(laneId).meta.root)));
on('interrupt', (laneId: string) => {
  const l = byId(laneId);
  if (l) stopTurn(l);
});
on('cycleMode', (laneId: string) => byId(laneId)?.session.cycleMode());
on('setMode', (laneId: string, m) => byId(laneId)?.session.setPermissionMode(m as Parameters<Session['setPermissionMode']>[0]));
on('walkTo', (laneId: string, index: number) => byId(laneId)?.session.walkTo(index));
on('walkClose', (laneId: string) => byId(laneId)?.session.closeWalkthrough());
/** Draft cards (ADR 0025): an edited draft's text for Claude's next prompt; Open in email app (mailto: only). */
on('draftEdit', (laneId: string, callId: string, text: string) => {
  if (typeof callId === 'string' && typeof text === 'string') byId(laneId)?.session.editDraft(callId, text);
});
/** Draft cards' Open in email app: mailto: only. False when Windows has no mail handler or it refused the link. */
handle('openMailto', async (url: string): Promise<boolean> => {
  if (typeof url !== 'string' || !/^mailto:/i.test(url)) return false;
  try {
    await shell.openExternal(url);
    return true;
  } catch {
    return false;
  }
});
on('respond', (laneId: string, id: number, d: Decision) => lanes.find((l) => l.id === laneId)?.session.respond(id, d));
on('unqueue', (laneId: string, i: number) => byId(laneId)?.session.unqueue(i));
on('newSession', (laneId: string) => byId(laneId)?.session.reset());
/** Live follow's "Continue here": the followed conversation becomes this session's own fork. */
on('continueHere', (laneId: string) => {
  const l = byId(laneId);
  if (!l?.session.continueHere()) return;
  save();
  push();
});
/** Resend the last prompt of a lane (after an error). */
on('retryLane', (laneId: string) => {
  const l = lanes.find((x) => x.id === laneId);
  const last = l?.session.state.lastPrompt;
  if (!l || l.session.state.busy) return;
  // After a usage limit: what the automatic continue would have sent.
  if (l.session.continueNow()) return;
  if (last) void l.session.send(last);
});
/** +/- line counts per changed file in the focused lane's project (git diff --numstat vs HEAD). */
//  Paths are relative to the session folder (it can sit inside a bigger repo); renames count under the new
//  name; new files (untracked, or every file before the first commit) count all their lines as added.
//  `paths` (session-relative) limits the line counting of new files to the ones the list shows.
/**
 * One sub-agent's steps (text and tool calls with results), for its agent view. A workflow agent's are read
 * from its own transcript on demand, with its full prompt (the wire carries a preview).
 */
handle('agentLog', async (laneId: string, agentId: string): Promise<{ log: AgentItem[]; dropped: number; prompt?: string; result?: string } | undefined> => {
  const l = byId(laneId);
  const a = l?.session.state.agents.find((x) => x.id === agentId);
  if (a) return { log: a.log, dropped: a.dropped, prompt: a.prompt }; // the wire carries a preview of the prompt
  const w = l?.session.state.workflows.flatMap((r) => r.agents).find((x) => x.id === agentId);
  if (!w) return undefined;
  if (DEMO) return { log: w.log, dropped: w.dropped, prompt: w.prompt, result: w.result };
  return (await l!.session.workflowAgentLog(agentId)) ?? { log: [], dropped: 0 };
});
// ---- background tasks (/tasks, the rows under the prompt, Ctrl+B)
handle('taskOutput', (laneId: string, taskId: string) => byId(laneId)?.session.taskOutput(taskId));
handle('stopTask', (laneId: string, taskId: string) => byId(laneId)?.session.stopTask(taskId) ?? false);
handle('backgroundTasks', (laneId: string) => byId(laneId)?.session.backgroundNow() ?? false);
// ---- MCP connectors (/mcp, Details)
handle('mcpRefresh', (laneId: string, start?: boolean) => byId(laneId)?.session.refreshMcp(!!start));
handle('mcpAction', (laneId: string, name: string, action: 'reconnect' | 'enable' | 'disable') =>
  byId(laneId)?.session.mcpAction(name, action) ?? 'That session was closed.',
);
/** claude.ai connectors sign in on claude.ai, as the CLI sends you there. */
/** Ctrl+click on a path in a reply: 'preview' for a text file inside the session's folder (the pane opens it in
 *  Files); anything else that exists opens in its Windows app, except programs and scripts, which are only shown
 *  in Explorer (a path in a reply must never run something). 'missing' when there is no such file. */
const NEVER_RUN = /\.(exe|com|bat|cmd|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|msi|msp|scr|hta|lnk|reg|cpl|jar|appref-ms|url)$/i;
const NOT_TEXT = /\.(png|jpe?g|gif|webp|bmp|ico|svg|pdf|docx?|xlsx?|pptx?|zip|7z|mp4|mov|mp3|wav)$/i;
handle('openPathFromChat', async (laneId: string, raw: string): Promise<'preview' | 'opened' | 'missing'> => {
  const l = byId(laneId);
  let p = String(raw).trim().replace(/^["'`]|["'`]$/g, '').replace(/:(\d+)(:\d+)?$/, '');
  if (p.startsWith('~')) p = join(app.getPath('home'), p.slice(1));
  if (!isAbsolute(p)) p = resolve(l?.meta.cwd ?? DEV, p);
  if (!existsSync(p)) return 'missing';
  let inRoot = false;
  if (l?.meta.root)
    try {
      insideRoot(l.meta.root, relative(l.meta.root, p));
      inRoot = true;
    } catch {
      /* outside the session's folder */
    }
  if (inRoot && !NOT_TEXT.test(p) && statSync(p).isFile()) return 'preview';
  if (NEVER_RUN.test(p)) shell.showItemInFolder(p);
  else await shell.openPath(p);
  return 'opened';
});
/** A reply's image path (a mockup, a screenshot), read for its card in the chat: images only, at most 12 MB, as a
 *  data URL with its pixel size. undefined when it is not there or not an image. */
const CHAT_IMAGE = /\.(png|jpe?g|gif|webp|svg)$/i;
handle('readImageFromChat', async (laneId: string, raw: string): Promise<{ url: string; w?: number; h?: number; path: string } | undefined> => {
  const l = byId(laneId);
  let p = String(raw).trim().replace(/^["'`]|["'`]$/g, '');
  if (!CHAT_IMAGE.test(p)) return undefined;
  if (p.startsWith('~')) p = join(app.getPath('home'), p.slice(1));
  if (!isAbsolute(p)) p = resolve(l?.meta.cwd ?? DEV, p);
  try {
    const st = statSync(p);
    if (!st.isFile() || st.size > 12 * 1024 * 1024) return undefined;
    const buf = await readFile(p);
    const ext = p.toLowerCase().split('.').pop()!;
    const mime = ext === 'svg' ? 'image/svg+xml' : ext === 'jpg' ? 'image/jpeg' : `image/${ext}`;
    const size = ext === 'svg' ? undefined : nativeImage.createFromBuffer(buf).getSize();
    return { url: `data:${mime};base64,${buf.toString('base64')}`, w: size?.width || undefined, h: size?.height || undefined, path: p };
  } catch {
    return undefined;
  }
});
/** A page a reply names (docs/mock.html, C:\\x\\mock.html): its full path when it is there, for the chat's live page. */
handle('pageFromChat', async (laneId: string, raw: string): Promise<string | undefined> => {
  const l = byId(laneId);
  const p = String(raw).trim();
  if (!l || !/\.html?$/i.test(p) || /^[\\/]{2}/.test(p)) return undefined;
  const full = isAbsolute(p) ? p : resolve(l.meta.cwd ?? DEV, p);
  try {
    return statSync(full).isFile() ? full : undefined;
  } catch {
    return undefined;
  }
});
on('openConnectorSettings', () => void shell.openExternal('https://claude.ai/settings/connectors'));
// ---- workspace trust: 'Yes, proceed' remembers the folder for every session
on('trustFolder', (laneId: string) => {
  const l = byId(laneId);
  if (!l?.trustNote) return;
  const d = normDir(l.trustNote.dir);
  trusted().add(d);
  try {
    writeFileSync(trustedFile(), JSON.stringify([...trusted()], null, 2));
  } catch {
    /* remembered for this run */
  }
  for (const x of lanes) if (x.trustNote && normDir(x.trustNote.dir) === d) x.trustNote = undefined;
  push();
});

/**
 * changeStats answers per root and path list, kept 1.5 s (Details, the Changes tab and the preview card ask at
 * once) and shared while in flight; dropped when the session edits a file, a turn ends, or the editor saves or reverts.
 */
export const changeCache = new Map<string, Map<string, { at: number; stats: Promise<Record<string, ChangeStat>> }>>();
/** By folder, not session: two sessions in one folder change each other's counts. */
const changeRevs = new Map<string, number>();
export const changeRevOf = (l: Lane) => changeRevs.get(resolve(l.meta.root).toLowerCase());
export function dropChangeStats(l: Lane) {
  const k = resolve(l.meta.root).toLowerCase();
  changeCache.delete(k);
  changeRevs.set(k, (changeRevs.get(k) ?? 0) + 1);
  push();
}
// ---- rewind / fork (focused lane)
handle('rewindFiles', async (laneId: string, entryId: number, dryRun: boolean) => {
  const l = byId(laneId);
  if (!l) return { ok: false, error: 'That session was closed.' };
  const r = await l.session.rewindFiles(entryId, dryRun);
  if (!dryRun) dropChangeStats(l);
  return r;
});
handle('rewindChat', (laneId: string, entryId: number) => {
  const text = byId(laneId)?.session.rewindChat(entryId);
  save();
  return text;
});
/** A new lane that continues this conversation from just before a message (files untouched).
 *  Returns the fork's id and the message, which goes in the fork's composer. */
handle('forkLane', async (laneId: string, entryId: number): Promise<{ laneId: string; text: string } | undefined> => {
  const src = byId(laneId);
  if (!src) return undefined;
  const s = src.session.state;
  const i = s.entries.findIndex((x) => x.id === entryId);
  const e = s.entries[i];
  if (i < 0 || !e || e.kind !== 'user') return undefined;
  if (!src.session.capabilities.has('fork')) {
    src.session.note('Forking is not available in this session.');
    return undefined;
  }
  const lane = addLane(src.meta.cwd, { accountId: src.meta.accountId, autoName: `${laneName(src)} fork`, focus: true, engine: engineOf(src) });
  if (s.sessionId) await lane.session.forkFrom({ sessionId: s.sessionId, forkPoint: e.forkPoint, cwd: src.meta.cwd, name: laneName(src) }, s.entries.slice(0, i));
  setRoot(lane, src.meta.root);
  save();
  push();
  return { laneId: lane.id, text: e.text };
});
