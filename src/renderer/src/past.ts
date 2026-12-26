// The conversations you closed, for the sidebar (Sidebar.tsx, ADR 0046): one list for the open sidebar, the strip and
// its peek, read again when a session opens or closes and when the window comes back.
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { asOpened, reopenMoves, sidebarModel, type SidebarModel } from '../../core/recents';
import type { LanesWire, SessionSummary } from '../../main/index';

/** opening: conversations clicked, until their session is on the wire. */
type Past = { list: SessionSummary[]; defaultFolder?: string; opening: string[] };
let past: Past = { list: [], opening: [] };
const subs = new Set<() => void>();
const set = (next: Partial<Past>) => {
  past = { ...past, ...next };
  subs.forEach((f) => f());
};
const listen = (f: () => void) => (subs.add(f), () => void subs.delete(f));

const STALE_MS = 60_000;
/** Longer than main takes to answer openSessionIn and push the session: a row that never arrives goes back. */
const OPENING_MS = 4000;
let readFor: string | undefined;
let readAt = 0;
let seq = 0;

function read(key: string) {
  readFor = key;
  readAt = Date.now();
  const mine = ++seq;
  const take = (r: Awaited<ReturnType<typeof window.quill.pastConversations>>, whole: boolean) => {
    if (mine !== seq) return;
    // Codex's and Antigravity's take seconds: theirs from the last read stay until then.
    const list = whole ? r.list : [...r.list, ...past.list.filter((x) => x.engine)];
    if (JSON.stringify(list) !== JSON.stringify(past.list) || r.defaultFolder !== past.defaultFolder) set({ list, defaultFolder: r.defaultFolder });
  };
  window.quill
    .pastConversations(false)
    .then((r) => (take(r, false), window.quill.pastConversations(true)))
    .then((r) => take(r, true))
    .catch(() => {}); // the last list stays
}

/** Placeholder id of a conversation being opened. */
const OPENING = 'opening:';
export const openingOf = (id: string) => (id.startsWith(OPENING) ? id.slice(OPENING.length) : undefined);

/** A closed conversation back as a tab of the window you are in. It moves up now; false when its folder is gone. */
export async function reopen(x: Pick<SessionSummary, 'id' | 'cwd' | 'engine'>, from: string): Promise<boolean> {
  if (past.opening.includes(x.id)) return true;
  const done = () => set({ opening: past.opening.filter((id) => id !== x.id) });
  set({ opening: [...past.opening, x.id] });
  const ok = await window.quill.openSessionIn(x.cwd ?? past.defaultFolder ?? '', x.id, from, x.engine).catch(() => false);
  if (ok) setTimeout(done, OPENING_MS);
  else done();
  return ok;
}

export const pastById = (id?: string) => (id ? past.list.find((x) => x.id === id) : undefined);

/** closedShown: how many closed conversations are listed under Recents before the rest goes to its projects. */
export function useSidebarModel({ lanes, userProjects }: Pick<LanesWire, 'lanes' | 'userProjects'>, closedShown: number): SidebarModel {
  const { list, defaultFolder, opening } = useSyncExternalStore(listen, () => past);
  const talks = lanes.map((l) => l.sessionId ?? '').join();
  useEffect(() => {
    if (readFor === talks) return;
    // Not in the first frames, and once for a burst of closes.
    const t = setTimeout(() => readFor !== talks && read(talks), readFor === undefined ? 400 : 120);
    return () => clearTimeout(t);
  }, [talks]);
  useEffect(() => {
    const back = () => Date.now() - readAt > STALE_MS && read(talks);
    window.addEventListener('focus', back);
    return () => window.removeEventListener('focus', back);
  }, [talks]);
  // Here, so its placeholder is spent: closed again within OPENING_MS it must not come back as one.
  useEffect(() => {
    const left = opening.filter((id) => !lanes.some((l) => l.sessionId === id));
    if (left.length < opening.length) set({ opening: left });
  }, [talks, opening]);
  // A streaming session pushes new lanes many times a second; the model changes only with these.
  const key = JSON.stringify(lanes.map((l) => [l.id, l.sessionId, l.projectId, l.pinned, l.orchestratorId]));
  return useMemo(() => {
    const open = asOpened(lanes.map((l) => ({ id: l.id, conversationId: l.sessionId, projectId: l.projectId, folder: l.root, pinned: l.pinned, orchestratorId: l.orchestratorId })));
    const model = sidebarModel({ open, past: list, projects: userProjects ?? [], options: { closedShown }, defaultFolder });
    const live = new Set(lanes.map((l) => l.sessionId));
    return opening.filter((id) => !live.has(id)).reduce((m, id) => reopenMoves(m, id, OPENING + id), model);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, list, defaultFolder, opening, userProjects, closedShown]);
}
