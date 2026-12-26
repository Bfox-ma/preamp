// Context meters of a window, one per AI among its tabs (ADR 0048): in its header with the popover behind them, and at the
// foot of its summary card. Read from WindowTabsCtx, as the tabs are, so a push never re-renders the pane.
import React, { useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { LanesWire, LaneSummary } from '../../main/index';
import { find, meters, type Panes } from '../../core/panes';
import { rowText } from '../../core/rowname';
import { engineLabel } from '../../core/tools';
import { liveWindow, resetShort } from './Accounts';
import { compactRule, compactSession, INITIAL_VIEW, k, meterTone } from './common';
import { openContext } from './Context';
import { AccountMark, type AccountMarkKind } from './icons';
import { useTick } from './instant';
import { LimitMeter, SidePopover } from './SidebarUsage';
import { WindowTabsCtx } from './WindowTabs';

export type AiMeter = { l: LaneSummary; kind: AccountMarkKind; pct: number };
/** The window that shows `id`: its AI, then each other one's fullest tab. None for an AI that has sent nothing yet. */
export function metersOf(wins: Panes, lanes: readonly LaneSummary[], id: string): AiMeter[] {
  const by = new Map(lanes.map((l) => [l.id, l]));
  const of = (x: string) => {
    const l = by.get(x);
    return l && { engine: l.engine ?? 'claude', ctxPct: l.ctxPct };
  };
  return meters(wins.stacks[find(wins, id)] ?? [], id, of).flatMap((m) => (m.pct ? [{ l: by.get(m.id)!, kind: m.engine as AccountMarkKind, pct: m.pct }] : []));
}
function useMeters(id: string): AiMeter[] {
  const ctx = useContext(WindowTabsCtx);
  return useMemo(() => (ctx ? metersOf(ctx.wins, ctx.lanes, id) : []), [ctx?.wins, ctx?.lanes, id]);
}

const tone = (pct: number) => meterTone(pct, 'context');
const tabName = (l: LaneSummary) => rowText(l.name, l.swatch);
const words = (m: AiMeter, id: string) => `Context ${m.pct}% used${m.l.id === id ? '' : `\n${tabName(m.l)}`}`;
/** The keyboard stays in the prompt on a mouse press. */
const keep = (e: React.MouseEvent) => e.preventDefault();

const Figure = ({ m }: { m: AiMeter }) => (
  <>
    <AccountMark kind={m.kind} size={13} glow={false} />
    <i className="mt-bar" aria-hidden="true"><i style={{ width: `${Math.min(100, m.pct)}%` }} /></i>
    <span>{m.pct}%</span>
  </>
);

/** aria-disabled, not disabled: it keeps its tooltip, and a press on it still focuses the window. */
function CompactKey({ l, className, onDone }: { l: LaneSummary; className: string; onDone?: () => void }) {
  const { off, title } = compactRule({ following: !!l.following, busy: l.status === 'working' || l.status === 'waiting', used: l.ctxTokens });
  const press = (e: React.MouseEvent) => {
    if (off || e.detail > 1) return;
    compactSession(l.id);
    onDone?.();
  };
  return <button className={className} aria-disabled={off} aria-label={`Compact ${tabName(l)}`} title={`${title}\n${tabName(l)}`} onMouseDown={keep} onClick={press}>Compact</button>;
}

/** At a card's foot. Not keys: a click on a card goes to its window, where they are. */
export function CardMeters({ id }: { id: string }) {
  return useMeters(id).map((m, i) => (
    <React.Fragment key={m.kind}>
      <span className={`mt${i ? ' mt-o' : ''}${tone(m.pct)}`} role="img" aria-label={`${engineLabel(m.kind)}: ${words(m, id).replace('\n', ', ')}`} title={words(m, id)}><Figure m={m} /></span>
      {tone(m.pct) === ' hot' && <CompactKey l={m.l} className={`mt-pill${i ? ' mt-o' : ''}`} />}
    </React.Fragment>
  ));
}

let initialShown = false;

/** What does not fit goes by the container queries at .mts in custom.css; the first figure never does. */
export const WindowMeters = React.memo(function WindowMeters({ id, active, limits }: { id: string; active: boolean; limits: LanesWire['limitsByAccount'] }) {
  const list = useMeters(id);
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  // Not through the popover's own close: that gives the keyboard, and with it the focus, back to this window.
  useEffect(() => {
    if (!active) setOpen(false);
  }, [active]);
  useEffect(() => {
    if (INITIAL_VIEW !== 'meters-pop' || !active) return;
    const t = setTimeout(() => {
      if (!initialShown) setOpen(true);
      initialShown = true;
    }, 1200);
    return () => clearTimeout(t);
  }, [active]);
  if (!list.length) return null;
  return (
    <div className="mts" ref={box} role="group" aria-label="Context">
      {list.map((m, i) => (
        <React.Fragment key={m.kind}>
          <button className={`mt${i ? ' mt-o' : ''}${tone(m.pct)}`} aria-haspopup="dialog" aria-expanded={open} aria-label={`${engineLabel(m.kind)}: ${words(m, id).replace('\n', ', ')}`} title={words(m, id)} onMouseDown={keep} onClick={() => setOpen((v) => !v)}>
            <Figure m={m} />
          </button>
          {tone(m.pct) === ' hot' && <CompactKey l={m.l} className={`mt-pill${i ? ' mt-o' : ''}`} onDone={() => setOpen(false)} />}
        </React.Fragment>
      ))}
      {open && box.current && (
        <SidePopover anchor={box.current} place="under" label="Context and limits" within={box.current.parentElement!} onClose={() => setOpen(false)} className="mtp">
          {(back) => <Blocks list={list} id={id} limits={limits} back={back} close={() => setOpen(false)} />}
        </SidePopover>
      )}
    </div>
  );
});

function Blocks({ list, id, limits, back, close }: { list: AiMeter[]; id: string; limits: LanesWire['limitsByAccount']; back: () => void; close: () => void }) {
  const act = useContext(WindowTabsCtx)!.act;
  useTick(true, 60_000); // a window that resets loses its reading
  return list.map(({ l, kind, pct }) => {
    const five = liveWindow(limits[l.accountId]?.five_hour);
    const week = liveWindow(limits[l.accountId]?.seven_day);
    const at = (w: typeof five, days?: boolean) => (w?.resetsAt ? `resets ${resetShort(w.resetsAt, days)}` : '');
    return (
      <section key={kind} className="mtp-ai" aria-label={engineLabel(kind)}>
        <h3 title={l.accountLabel}>
          <AccountMark kind={kind} size={14} glow={false} />
          {engineLabel(kind)}
          {l.id !== id && <span className="mtp-tab">{tabName(l)}</span>}
        </h3>
        <div className="mtp-t">
          <span>Context</span>
          <LimitMeter w={{ pct }} scale="context" note={l.ctxTokens > 0 && l.ctxMax > 0 ? `${k(l.ctxTokens)} of ${k(l.ctxMax)}` : ''} />
          <span>5 hours</span>
          <LimitMeter w={five} note={at(five)} />
          <span>Week</span>
          <LimitMeter w={week} note={at(week, true)} />
        </div>
        {tone(pct) && <p>{tone(pct) === ' hot' ? 'Nearly full.' : 'Getting full. A good time to compact is after this task.'}</p>}
        <div className="mtp-acts">
          <CompactKey l={l} className="mtp-key pri" onDone={back} />
          <button className="mtp-key" title="What fills the context" onClick={(e) => { openContext(l.id, e.currentTarget); back(); }}>What fills it</button>
          {l.id !== id && <button className="mtp-key" onClick={() => { close(); act.pick(l.id); }}>Show tab</button>}
        </div>
      </section>
    );
  });
}
