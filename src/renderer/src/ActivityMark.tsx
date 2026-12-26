// What a session is doing, as one mark: the sidebar, the window tabs, the working line and the Changes record all
// draw these (ADR 0046). Colour is the state (ADR 0002).
import { useState } from 'react';
import type { LaneSummary } from '../../main/index';
import { bgLive } from '../../core/railorder';
import { Ico } from './icons';

export type RailKind = 'working' | 'background' | 'compacting' | 'waiting' | 'limit' | 'error' | 'done' | 'seen' | 'idle';

const TIDE_MS = 2400;

/** The wave's gradient, once per window (`App`): every mark points at it by id. Not display: none, which would drop the paint. */
export const TideDefs = () => (
  <svg className="am-defs" width="0" height="0" aria-hidden="true">
    <defs>
      {/* Crest at x 4, trough at 12, reflected: it repeats with the wave, so the 16px step back is unseen. */}
      <linearGradient id="am-tide" gradientUnits="userSpaceOnUse" x1="4" y1="0" x2="12" y2="0" spreadMethod="reflect">
        <stop offset="0" stopColor="#b9d6ea" />
        <stop offset="1" stopColor="#b8ade3" />
      </linearGradient>
    </defs>
  </svg>
);

/** Something is working. dim: its turn is over, what it started still runs. */
export function ActivityMark({ dim, title }: { dim?: boolean; title?: string }) {
  // From the wall clock: marks that start at different times still move together.
  const [delay] = useState(() => `-${Date.now() % TIDE_MS}ms`);
  return (
    <span className={`am${dim ? ' dim' : ''}`} title={title} aria-hidden="true">
      <svg viewBox="0 0 32 12" fill="none" stroke="url(#am-tide)" strokeWidth="1.6" strokeLinecap="round" style={{ animationDelay: delay }}>
        <path d="M0 6c2-5.3 6-5.3 8 0s6 5.3 8 0 6-5.3 8 0 6 5.3 8 0" />
      </svg>
    </span>
  );
}

const Bell = () => (
  <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4 11V7.5a4 4 0 0 1 8 0V11l1 1.5H3L4 11Z" />
    <path d="M6.8 14.2h2.4" />
  </svg>
);

/** Which mark a session gets. bg: the turn is over but agents, a workflow or shells still run. */
export function railKind(l: Pick<LaneSummary, 'status' | 'unread' | 'compacting' | 'limited'>, bg?: boolean): RailKind {
  if (l.status === 'working') return l.compacting ? 'compacting' : 'working';
  if (bg) return 'background';
  if (l.limited) return 'limit';
  if (l.status === 'waiting') return 'waiting';
  if (l.status === 'error') return 'error';
  if (l.status === 'done') return l.unread ? 'done' : 'seen';
  return 'idle';
}
/** The states a window tab marks: a finished session looks like any other there. */
export const markKind = (l: LaneSummary): RailKind | undefined => {
  const k = railKind(l, bgLive(l));
  return k === 'done' || k === 'seen' || k === 'idle' ? undefined : k;
};

export const KIND_WORD: Record<RailKind, string> = {
  working: 'working',
  background: 'waiting on what it started',
  compacting: 'compacting the conversation',
  waiting: 'needs you',
  limit: 'at its usage limit, continues by itself',
  error: 'stopped with an error',
  done: 'finished',
  seen: 'finished',
  idle: 'new',
};

/** Nothing for a session that is idle or whose end you have seen. */
export function StateMark({ kind }: { kind?: RailKind }) {
  const title = kind && KIND_WORD[kind][0].toUpperCase() + KIND_WORD[kind].slice(1);
  if (kind === 'working' || kind === 'compacting' || kind === 'background') return <ActivityMark dim={kind === 'background'} title={title} />;
  if (kind === 'waiting') return <span className="am-need" title={title}><Bell /></span>;
  if (kind === 'limit') return <span className="am-limit" title={title}><Ico n="clock" size={14} /></span>;
  if (kind === 'error') return <span className="am-err" title={title}><Ico n="warn" size={14} /></span>;
  if (kind === 'done')
    return (
      <span className="am-ok" title={title}>
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="m3.5 8.5 3 3 6-7" />
        </svg>
      </span>
    );
  return null;
}
