// Compact for one session, as a header, a card, the context popover and the Context display have it (ADR 0048).
import React from 'react';
import type { LaneSummary } from '../../main/index';
import { rowText } from '../../core/rowname';
import { compactRule, compactSession } from './common';
import { useAnswerGuard } from './instant';

/**
 * Give it the session's id as `key`: another target is then another button, and no press goes over to it.
 * aria-disabled, not disabled: it keeps its tooltip, and a press on it still focuses the window.
 */
export function CompactKey({ l, className, onDone }: { l: LaneSummary; className: string; onDone?: () => void }) {
  const { off, title, label, running } = compactRule({ following: !!l.following, busy: l.status === 'working' || l.status === 'waiting', used: l.ctxTokens, engine: l.engine, wrapup: l.wrapup, compacting: l.compacting });
  const guard = useAnswerGuard(l.id, !off);
  const name = rowText(l.name, l.swatch);
  const press = (e: React.MouseEvent) => {
    if (!guard.may(e)) return;
    compactSession(l.id);
    onDone?.();
  };
  return <button className={className} aria-disabled={off} aria-busy={running || undefined} aria-label={`${label} ${name}`} title={`${title}\n${name}`} onMouseDown={(e) => e.preventDefault()} onClick={press}>{label}</button>;
}
