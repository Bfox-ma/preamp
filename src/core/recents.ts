import { sortLanes } from './railorder';

type OpenSession = {
  id: string;
  conversationId?: string;
  projectId?: string;
  folder: string;
  pinned?: boolean;
  orchestratorId?: string;
  openedAt: number;
};

type Conversation = {
  id: string;
  title: string;
  modified: number;
  /** When its session closed in the app: that is when you last had it, however old its last turn. */
  closedAt?: number;
  cwd?: string;
  engine?: 'codex' | 'antigravity';
  archived?: boolean;
  /** The emoji that opens title, when you or your hook set that title (ADR 0041). */
  swatch?: string;
};

type Project = { id: string; name: string; folders: readonly string[] };

export type SidebarInput = {
  open: readonly OpenSession[];
  past: readonly Conversation[];
  projects: readonly Project[];
  options?: { closedShown: number };
  // main/index.ts DEV falls back to the home folder when C:\Dev is absent.
  defaultFolder?: string;
};

type ProjectCount = Pick<Project, 'id' | 'name'> & { openCount: number };
type Candidate = { conversation: Conversation; projectId?: string };
type ReopenState = { pinnedCount: number; closedShown: number; candidates: readonly Candidate[] };
const reopenState = Symbol('reopenState');

export type SidebarModel = {
  open: string[];
  closed: Conversation[];
  earlier: number;
  projects: (ProjectCount & { history: Conversation[] })[];
  loose: Conversation[];
  readonly [reopenState]: ReopenState;
};

export const lastHad = (c: Pick<Conversation, 'modified' | 'closedAt'>) => Math.max(c.modified, c.closedAt ?? 0);

const norm = (folder: string) => folder.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

// Mirrors userprojects.ts projectForFolder without loading the Electron project store.
function projectForFolder(cwd: string | undefined, projects: readonly Project[], defaultFolder: string): string | undefined {
  if (!cwd) return undefined;
  const dir = norm(cwd);
  if (dir === defaultFolder) return undefined;
  let best: { id: string; length: number } | undefined;
  for (const project of projects) {
    for (const folder of project.folders) {
      const key = norm(folder);
      if ((dir === key || dir.startsWith(`${key}/`)) && (!best || folder.length > best.length)) {
        best = { id: project.id, length: folder.length };
      }
    }
  }
  return best?.id;
}

function present(open: string[], counts: readonly ProjectCount[], state: ReopenState): SidebarModel {
  const closed = state.candidates.slice(0, state.closedShown).map(({ conversation }) => conversation);
  const remaining = state.candidates.slice(closed.length);
  const projects = counts.map(({ id, name, openCount }) => ({ id, name, openCount, history: [] as Conversation[] }));
  const histories = new Map(projects.map(({ id, history }) => [id, history]));
  const loose: Conversation[] = [];
  for (const { conversation, projectId } of remaining) {
    const history = projectId === undefined ? undefined : histories.get(projectId);
    (history ?? loose).push(conversation);
  }
  const model = { open, closed, earlier: remaining.length, projects, loose, [reopenState]: state };
  return Object.defineProperty(model, reopenState, { enumerable: false });
}

export function sidebarModel(input: SidebarInput): SidebarModel {
  const pinned = input.open.filter((session) => session.pinned);
  const unpinned = input.open.filter((session) => !session.pinned).sort((a, b) => b.openedAt - a.openedAt);
  const ordered = sortLanes([...pinned, ...unpinned].map(({ id, pinned, orchestratorId }) => ({
    id, pinned, orchestratorId, name: id, status: 'idle', unread: false, agents: 0, shells: 0,
  })));

  const seen = new Set(input.open.map(({ conversationId }) => conversationId));
  const candidates: Candidate[] = [];
  const defaultFolder = norm(input.defaultFolder ?? 'C:/dev');
  for (const conversation of [...input.past].sort((a, b) => lastHad(b) - lastHad(a))) {
    if (conversation.archived || seen.has(conversation.id)) continue;
    seen.add(conversation.id);
    candidates.push({ conversation, projectId: projectForFolder(conversation.cwd, input.projects, defaultFolder) });
  }

  const counts = new Map<string, number>();
  for (const { projectId } of input.open) {
    if (projectId) counts.set(projectId, (counts.get(projectId) ?? 0) + 1);
  }
  const projects = input.projects.map(({ id, name }) => ({ id, name, openCount: counts.get(id) ?? 0 }));
  return present(ordered.map(({ id }) => id), projects, {
    pinnedCount: ordered.filter((session) => session.pinned).length,
    closedShown: Math.max(0, Math.trunc(input.options?.closedShown ?? 4)),
    candidates,
  });
}

/**
 * The sidebar's order of the open sessions, for everything that numbers or walks them (Ctrl 1-9, Ctrl Tab, Ctrl J).
 * lanes is main's array: a new session goes to its end, a drag rewrites all of it. So its place in there is openedAt.
 */
export function openOrder<T extends { id: string; pinned?: boolean; orchestratorId?: string }>(lanes: readonly T[]): T[] {
  const byId = new Map(lanes.map((l) => [l.id, l]));
  const open = asOpened(lanes.map(({ id, pinned, orchestratorId }) => ({ id, pinned, orchestratorId, folder: '' })));
  return sidebarModel({ open, past: [], projects: [] }).open.map((id) => byId.get(id)!);
}

/** Newest first with openedAt filled in. sidebarModel() keeps the input order of pinned sessions, so theirs is turned here too. */
export const asOpened = (lanes: readonly Omit<OpenSession, 'openedAt'>[]): OpenSession[] => lanes.map((l, openedAt) => ({ ...l, openedAt })).reverse();

/** The sidebar's heights in px, as custom.css has them. */
const ROW = 32;
const ASKING_ROW = 46;
const HEADING = 30;
const MORE_ROW = 26;
const GAP = 6;
/**
 * How many closed conversations fit under the open ones: 4, 2 or none, so a short window still shows every open session
 * and the Projects heading. The rest is behind "N earlier".
 */
export function closedRoom(height: number, open: number, asking: number): number {
  const left = height - HEADING - open * ROW - asking * (ASKING_ROW - ROW) - GAP - MORE_ROW - HEADING;
  return left >= 4 * ROW ? 4 : left >= 2 * ROW ? 2 : 0;
}

/** A drag: the order on screen after the move, turned back into main's array. */
export const laneOrderOf = (shown: readonly string[]): string[] => [...shown].reverse();

const DAY = 86_400_000;
const dated = (ms: number, now: number) =>
  new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(new Date(ms).getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }) });

/** When a closed conversation was last used: '5m', '3h', 'Tue' within a week, then its date. */
export function closedWhen(ms: number, now = Date.now()): string {
  const m = Math.floor((now - ms) / 60_000);
  if (m < 1) return 'now';
  if (m < 60) return `${m}m`;
  if (m < 1440) return `${Math.floor(m / 60)}h`;
  return now - ms < 6 * DAY ? new Date(ms).toLocaleDateString('en-US', { weekday: 'short' }) : dated(ms, now);
}

/** The same in a project's history, where a row is looked up by date. */
export const historyWhen = (ms: number, now = Date.now()): string => (new Date(ms).toDateString() === new Date(now).toDateString() ? 'Today' : dated(ms, now));

export function reopenMoves(model: SidebarModel, conversationId: string, newSessionId: string): SidebarModel {
  const state = model[reopenState];
  const index = state.candidates.findIndex(({ conversation }) => conversation.id === conversationId);
  if (index < 0 || model.open.includes(newSessionId)) return model;

  const open = [...model.open];
  open.splice(state.pinnedCount, 0, newSessionId);
  const projectId = state.candidates[index].projectId;
  const projects = model.projects.map((project) => project.id === projectId
    ? { ...project, openCount: project.openCount + 1 }
    : project);
  const candidates = state.candidates.filter((_, at) => at !== index);
  return present(open, projects, { ...state, candidates });
}

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

export function monogram(name: string): string {
  for (const { segment } of graphemes.segment(name)) {
    if (/^[\p{L}\p{Nd}]/u.test(segment)) {
      return graphemes.segment(segment.toUpperCase())[Symbol.iterator]().next().value!.segment;
    }
  }
  return '?';
}
