// The conversations you closed, for the sidebar (Sidebar.tsx, ADR 0046): one list (core/pastlist.ts) for the open
// sidebar, the strip and its peek, bound here to main and to React.
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { PastList } from '../../core/pastlist';
import { asOpened, reopenMoves, sidebarModel, type SidebarModel } from '../../core/recents';
import type { LanesWire, SessionSummary } from '../../main/index';

const past = new PastList<SessionSummary>((others) => window.quill.pastConversations(others));
let started = false;
/** From the first sidebar drawn, for the window's life; past the first frames, as main has the transcripts to list. */
function start() {
  if (started) return;
  started = true;
  window.quill.onPastChanged((rev, closedLane) => past.changed(rev, closedLane));
  setTimeout(() => void past.read(), 400);
}

/** Placeholder id of a conversation being opened. */
const OPENING = 'opening:';
export const openingId = (conversationId: string) => OPENING + conversationId;
export const openingOf = (id: string) => (id.startsWith(OPENING) ? id.slice(OPENING.length) : undefined);

/** A closed conversation back as a tab of the window you are in, asked for from the session `from`. Undefined while it is already on its way. */
export const reopen = (id: string, from: string) => past.reopen(id, () => window.quill.reopenConversation(from, id));

export const pastById = (id?: string) => (id ? past.state.list.find((x) => x.id === id) : undefined);

/** closedShown: how many closed conversations are listed under Recents before the rest goes to its projects. */
export function useSidebarModel({ lanes, userProjects }: Pick<LanesWire, 'lanes' | 'userProjects'>, closedShown: number): SidebarModel {
  const { list, defaultFolder, opening } = useSyncExternalStore(past.subscribe, () => past.state);
  useEffect(start, []);
  // A streaming session pushes new lanes many times a second; the model changes only with these.
  const key = JSON.stringify(lanes.map((l) => [l.id, l.sessionId, l.projectId, l.pinned, l.orchestratorId]));
  useEffect(() => past.open(lanes), [key]);
  return useMemo(() => {
    const open = asOpened(lanes.map((l) => ({ id: l.id, conversationId: l.sessionId, projectId: l.projectId, folder: l.root, pinned: l.pinned, orchestratorId: l.orchestratorId })));
    const model = sidebarModel({ open, past: list as SessionSummary[], projects: userProjects ?? [], options: { closedShown }, defaultFolder });
    const live = new Set(lanes.map((l) => l.sessionId));
    return opening.filter((o) => !live.has(o.id)).reduce((m, o) => reopenMoves(m, o.id, openingId(o.id)), model);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, list, defaultFolder, opening, userProjects, closedShown]);
}
