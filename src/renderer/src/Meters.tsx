// Context meters of a window, one per AI among its tabs (ADR 0048): in its header with the popover behind them, and at the
// foot of its summary card. Read from WindowTabsCtx, as the tabs are, so a push never re-renders the pane.
import React, { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { LanesWire, LaneSummary } from '../../main/index';
import { find, meters, type Panes } from '../../core/panes';
import { rowText } from '../../core/rowname';
import { engineLabel } from '../../core/tools';
import { liveWindow, resetShort } from './Accounts';
import { INITIAL_VIEW, k, meterTone } from './common';
import { CompactKey } from './CompactKey';
import { openContext } from './Context';
import { AccountMark, type AccountMarkKind } from './icons';
import { arrive, useTick } from './instant';
import { LimitMeter, SidePopover } from './SidebarUsage';
import { WindowTabsCtx } from './WindowTabs';

export type AiMeter = { l: LaneSummary; kind: AccountMarkKind; pct: number };
/** The window that shows `id`: its AI, then each other one's fullest tab. None for an AI that has sent nothing yet; one that rounds to 0% has. */
export function metersOf(wins: Panes, lanes: readonly LaneSummary[], id: string): AiMeter[] {
  const by = new Map(lanes.map((l) => [l.id, l]));
  const of = (x: string) => {
    const l = by.get(x);
    return l && { engine: l.engine ?? 'claude', ctxPct: l.ctxTokens > 0 ? l.ctxPct : null };
  };
  return meters(wins.stacks[find(wins, id)] ?? [], id, of).flatMap((m) => (m.pct === null ? [] : [{ l: by.get(m.id)!, kind: m.engine as AccountMarkKind, pct: m.pct }]));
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
    <AccountMark kind={m.kind} size={14} glow={false} />
    <i className="mt-bar" aria-hidden="true"><i style={{ width: `${Math.min(100, m.pct)}%` }} /></i>
    <span>{m.pct}%</span>
  </>
);

/** At a card's foot. The meters open nothing: a click on a card goes to its window. */
export function CardMeters({ id }: { id: string }) {
  return useMeters(id).map((m, i) => (
    <React.Fragment key={m.l.id}>
      <span className={`mt${i ? ' mt-o' : ''}${tone(m.pct)}`} role="img" aria-label={`${engineLabel(m.kind)}: ${words(m, id).replace('\n', ', ')}`} title={words(m, id)}><Figure m={m} /></span>
      {m.l.id === id && tone(m.pct) === ' hot' && !m.l.wrapup && <CompactKey l={m.l} className="mt-pill" />}
    </React.Fragment>
  ));
}

let initialShown = false;

/** What does not fit goes by the container queries at .mts in custom.css; the first figure never does. */
export const WindowMeters = React.memo(function WindowMeters({ id, active, limits }: { id: string; active: boolean; limits: LanesWire['limitsByAccount'] }) {
  const list = useMeters(id);
  const wins = useContext(WindowTabsCtx)?.wins;
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!box) setOpen(false);
  }, [box]);
  // Not through the popover's own close: that gives the keyboard, and with it the focus, back to this window.
  useEffect(() => {
    if (!active) setOpen(false);
  }, [active]);
  useEffect(() => {
    if (!/^(meters|wrapup)-pop$/.test(INITIAL_VIEW) || !active) return;
    const t = setTimeout(() => {
      if (!initialShown) setOpen(true);
      initialShown = true;
    }, 1200);
    return () => clearTimeout(t);
  }, [active]);
  // Compact came while you looked: not the one a launch, or another tab, is drawn with.
  const full = list.length > 0 && list[0].l.id === id ? tone(list[0].pct) === ' hot' : undefined;
  const before = useRef(full);
  useLayoutEffect(() => {
    const pill = before.current === false && full && box?.querySelector('.mt-pill');
    if (pill) arrive(pill, 'pop');
    before.current = full;
  }, [full]);
  if (!list.length) return null;
  return (
    <div className="mts" style={{ '--n': wins?.stacks[find(wins, id)]?.length ?? 1, '--a': list.length } as React.CSSProperties} ref={setBox} role="group" aria-label="Context">
      {list.map((m, i) => (
        <React.Fragment key={m.l.id}>
          <button className={`mt${i ? ' mt-o' : ''}${tone(m.pct)}`} aria-haspopup="dialog" aria-expanded={open} aria-label={`${engineLabel(m.kind)}: ${words(m, id).replace('\n', ', ')}`} title={words(m, id)} onMouseDown={keep} onClick={() => setOpen((v) => !v)}>
            <Figure m={m} />
          </button>
          {m.l.id === id && tone(m.pct) === ' hot' && <CompactKey l={m.l} className="mt-pill" onDone={() => setOpen(false)} />}
        </React.Fragment>
      ))}
      {open && box && (
        <SidePopover anchor={box} place="under" label="Context and limits" within={box.parentElement!} onClose={() => setOpen(false)} className="mtp">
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
      <section key={l.id} className="mtp-ai" aria-label={engineLabel(kind)}>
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
          <CompactKey l={l} className="mtp-key" onDone={back} />
          <button className="mtp-txt" title="What fills the context" onClick={(e) => { openContext(l.id, e.currentTarget); back(); }}>What fills it</button>
          {l.id !== id && <button className="mtp-txt" onClick={() => { close(); act.pick(l.id); }}>Show tab</button>}
        </div>
      </section>
    );
  });
}
