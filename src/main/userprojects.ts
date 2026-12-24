// Projects you own (docs/systems/projects.md, 2026-12-21): named groups of sessions, independent of git repos. A
// project holds 0, 1 or several folders (the first is where its new sessions start), a colour and a short note. A
// session belongs to the project you put it in (Lane.projectId, saved with the session) and stays there whatever
// folder it moves to; repo plumbing (files, diffs, worktrees, CLAUDE.md, the GitHub account) still follows the
// session's folder by itself. The rail shows sessions flat or grouped by project (railMode). Kept in
// userData/projects.json; demo and snapshot runs keep it in memory only.
import { app } from 'electron';
import type { EngineKind } from '../core/engine';
import { knownDisplay, type DisplayId } from '../core/themes';
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { addLane, byId, DEMO, DEV, folderKey, isDir, lanes, push, pushNow, repoRootOf, save, SNAPSHOT } from './index';
import { handle, on } from './ipc';
import { retarget } from './ipc-start';
import { notice } from './ipc-servers';
import { inOrder } from '../core/railorder';
import { cleanStandards, patchSetup, readSetup } from './projectsetup';

export type UserProject = { id: string; name: string; color?: string; folders: string[]; notes?: string;
  /** The agent its new sessions run on; left out: Claude Code. */
  engine?: EngineKind;
  /** Its sessions' Display (src/core/themes.ts); left out: the app's. */
  display?: DisplayId };
export type RailMode = 'flat' | 'projects';
type Store = { mode: RailMode; projects: UserProject[] };

const file = () => join(app.getPath('userData'), 'projects.json');
let store: Store | undefined;
/** Whether the store was read from disk (false: first run, seeded from the open sessions). */
let fromDisk = false;

function load(): Store {
  if (store) return store;
  store = { mode: 'projects', projects: [] };
  if (DEMO || SNAPSHOT) return store;
  try {
    const raw = JSON.parse(readFileSync(file(), 'utf8')) as Partial<Store>;
    store = {
      mode: raw.mode === 'flat' ? 'flat' : 'projects',
      projects: (Array.isArray(raw.projects) ? raw.projects : [])
        .filter((p) => p && typeof p.id === 'string' && typeof p.name === 'string')
        .map((p) => ({ id: p.id, name: p.name.slice(0, 80), color: typeof p.color === 'string' ? p.color : undefined, folders: Array.isArray(p.folders) ? p.folders.filter((f) => typeof f === 'string') : [], notes: typeof p.notes === 'string' ? p.notes.slice(0, 2000) : undefined, engine: engineOf(p.engine), display: knownDisplay(p.display) })),
    };
    fromDisk = true;
  } catch {
    /* none yet */
  }
  return store;
}
function write() {
  if (DEMO || SNAPSHOT || !store) return;
  try {
    writeFileSync(file(), `${JSON.stringify(store, null, 2)}\n`);
  } catch {
    /* read-only profile: this run only */
  }
}
const changed = () => (write(), push());

const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
const under = (p: string, dir: string) => norm(p) === norm(dir) || norm(p).startsWith(`${norm(dir)}/`);
const engineOf = (e: unknown): EngineKind | undefined => (e === 'codex' || e === 'antigravity' || e === 'claude' ? e : undefined);
const newId = () => `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export const userProjects = () => load().projects;
export const railMode = () => load().mode;
export const projectById = (id?: string) => (id ? load().projects.find((p) => p.id === id) : undefined);
/** The project a brand-new session in this folder starts in: the one with the closest folder holding it, if any. */
export function projectForFolder(dir: string): string | undefined {
  if (under(dir, DEV) && norm(dir) === norm(DEV)) return undefined;
  let best: { id: string; len: number } | undefined;
  for (const p of load().projects) for (const f of p.folders) if (under(dir, f) && (!best || f.length > best.len)) best = { id: p.id, len: f.length };
  return best?.id;
}

/**
 * First run: one project per repo the open sessions work in (their worktree's repo, else their folder), so the rail
 * keeps its groups; sessions with no folder stay unsorted.
 */
export function seedProjects(demo = false) {
  const s = load();
  if (demo) s.projects = [];
  else if (fromDisk || s.projects.length || DEMO || SNAPSHOT) return;
  for (const l of lanes) {
    const home = l.meta.worktree?.repo ?? l.meta.root;
    if (!home || norm(home) === norm(DEV)) continue;
    let p = s.projects.find((x) => x.folders.some((f) => norm(f) === norm(home)));
    if (!p) s.projects.push((p = { id: newId(), name: basename(home), folders: [home] }));
    l.projectId ??= p.id;
  }
  // The demo also shows a project with no sessions and no folder (a drop target in the rail).
  if (demo) s.projects.push({ id: newId(), name: 'Ideas', folders: [], notes: 'Things to try when there is time' });
  fromDisk = true;
  write();
  save();
}

/** A new session inside a project: in its first folder that still exists, else C:\Dev; on its own agent unless one is named. */
export function newLaneIn(projectId: string, engine?: 'codex' | 'antigravity') {
  const p = projectById(projectId);
  const dir = p?.folders.find((f) => isDir(f)) ?? DEV;
  const on = engine ?? p?.engine;
  const l = addLane(dir, { engine: on === 'claude' ? undefined : on, projectId: p?.id });
  return l;
}

handle('projectNew', (name: string, folder?: string) => {
  const s = load();
  const p: UserProject = { id: newId(), name: (name || 'New project').trim().slice(0, 80), folders: folder && isDir(folder) ? [folder] : [] };
  s.projects.push(p);
  changed();
  return p.id;
});
on('projectEdit', (id: string, patch: Partial<Omit<UserProject, 'id'>>) => {
  const p = projectById(id);
  if (!p) return;
  if (typeof patch.name === 'string' && patch.name.trim()) p.name = patch.name.trim().slice(0, 80);
  if ('color' in patch) p.color = patch.color || undefined;
  if ('notes' in patch) p.notes = patch.notes?.trim() ? patch.notes.slice(0, 2000) : undefined;
  if ('engine' in patch) p.engine = engineOf(patch.engine);
  if ('display' in patch) p.display = knownDisplay(patch.display);
  if (Array.isArray(patch.folders)) p.folders = [...new Set(patch.folders.filter((f) => typeof f === 'string' && f.trim()))];
  changed();
});
/** A project's check command (.claude/project.json in its first folder): null when it has no folder to keep one in. */
const setupDir = (id: string) => projectById(id)?.folders.slice(0, 1).find((f) => isDir(f));
handle('projectCheck', (id: string) => {
  const dir = setupDir(id);
  return dir ? { check: readSetup(dir).check ?? '' } : null;
});
on('setProjectCheck', (id: string, check: string) => {
  const dir = setupDir(id);
  if (!dir || typeof check !== 'string' || DEMO || SNAPSHOT) return;
  const r = patchSetup(dir, { check: check.trim().slice(0, 500) || undefined });
  if (!r.ok) notice(`Could not save the check command: ${r.error}`);
});
/** A repo's standards, by a session in it or by a project: kept in the repo, so every agent there gets them. */
handle('projectStandards', (id: string) => {
  const l = byId(id);
  const root = l ? repoRootOf(l) : setupDir(id);
  if (!root || !isDir(root)) return null;
  const s = readSetup(root);
  return { root, standards: s.standards ?? [], check: s.check };
});
handle('setProjectStandards', (root: string, list: string[]) => {
  // Only the root of an open session or of a project of yours is ever written to.
  const mine = typeof root === 'string' && [...lanes.map(repoRootOf), ...load().projects.map((p) => setupDir(p.id))].find((r) => r && folderKey(r) === folderKey(root));
  if (!mine) return { ok: false, error: 'That folder is not an open project.' };
  const standards = cleanStandards(list);
  if (DEMO || SNAPSHOT) return { ok: true, standards };
  const r = patchSetup(mine, { standards: standards.length ? standards : undefined });
  if (!r.ok) notice(`Could not save the standards: ${r.error}`);
  push();
  return r.ok ? { ok: true, standards } : r;
});
/** Delete a project: its sessions stay open and go to Unsorted. */
on('projectDrop', (id: string) => {
  const s = load();
  s.projects = s.projects.filter((p) => p.id !== id);
  for (const l of lanes) if (l.projectId === id) l.projectId = undefined;
  save();
  changed();
});
on('projectOrder', (ids: string[]) => {
  const s = load();
  const at = (p: UserProject) => (ids.indexOf(p.id) < 0 ? Infinity : ids.indexOf(p.id));
  s.projects = [...s.projects].sort((a, b) => at(a) - at(b));
  changed();
});
/** Put a session in a project ('' = Unsorted). Only this ever moves a session between projects. */
on('laneProject', (laneId: string, projectId: string) => {
  const l = byId(laneId);
  if (!l) return;
  l.projectId = projectById(projectId)?.id;
  save();
  push();
});
/** Pin a session to the top of its group in the rail, or let it go. */
on('lanePin', (laneId: string, pinned: boolean) => {
  const l = byId(laneId);
  if (!l) return;
  l.pinned = pinned === true || undefined;
  save();
  pushNow();
});
/** The sessions' manual order (a drag in the rail); any the window did not name keep theirs at the end. */
on('laneOrder', (ids: string[]) => {
  if (!Array.isArray(ids)) return;
  lanes.splice(0, lanes.length, ...inOrder(lanes, ids));
  save();
  pushNow();
});
on('railMode', (mode: RailMode) => {
  load().mode = mode === 'flat' ? 'flat' : 'projects';
  changed();
});
// A blank session's start screen puts it in a project: in the project's first folder when it has one.
on('startInProject', (laneId: string, projectId: string) => {
  const l = byId(laneId);
  const p = projectById(projectId);
  if (!l || !p) return;
  const dir = p.folders.find((f) => isDir(f));
  if (dir && norm(dir) !== norm(l.meta.root) && !l.session.state.entries.length) return retarget(l, dir, p.id);
  l.projectId = p.id;
  save();
  push();
});
on('newLaneInProject', (projectId: string, engine?: 'codex' | 'antigravity') => void newLaneIn(projectId, engine));
