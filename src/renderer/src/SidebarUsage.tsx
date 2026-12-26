// Plan limits at the sidebar's foot (ADR 0046): a line per AI, and the card with every account behind it
// (docs/systems/accounts-and-limits.md). Also the popover the card, the strip's Projects and a window's meters open in.
import React, { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { LanesWire } from '../../main/index';
import type { LimitPace } from '../../main/usage';
import { limitAccounts, liveWindow, resetShort, type Limits } from './Accounts';
import { leftOf, meterTone, shortAccount } from './common';
import { AccountMark, Ico, type AccountMarkKind } from './icons';
import { subscribeMoves, TickPause, useTick } from './instant';

/**
 * A card beside the sidebar or under a window's meters. Esc, a press outside it and its anchor, the keyboard leaving it,
 * a hidden pane and a change of `until` close it; the anchor's own press is left to its click, which toggles.
 * `within`: what the anchor stands in; the windows moving, or its width changing, closes the card too.
 */
export function SidePopover({ anchor, place, label, until, within, onClose, className = '', children }: {
  anchor: HTMLElement;
  place: 'over' | 'right' | 'under';
  label: string;
  until?: string;
  within?: HTMLElement;
  onClose: () => void;
  className?: string;
  /** back: closes it and gives the keyboard back. */
  children: React.ReactNode | ((back: () => void) => React.ReactNode);
}) {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  // Its keys keep the focus where it was on a mouse press: the prompt then, the key itself from the keyboard.
  const [from] = useState(() => document.activeElement as HTMLElement | null);
  /** To where it was, else to the prompt of the window with the focus. Never into another window: the focus would go with it. */
  const restore = () => {
    const pane = from?.closest('.pane');
    const there = !!from && from !== document.body && from.checkVisibility() && (!pane || pane.matches('.active'));
    const to = there ? from : ['.composer textarea', '.pcard', '.wt-tab.on > [role="tab"]'].map((q) => document.querySelector<HTMLElement>(`.pane.active ${q}`)).find((e) => e?.checkVisibility());
    to?.focus({ preventScroll: true });
  };
  const back = () => {
    close.current();
    restore();
  };
  const paused = useContext(TickPause);
  useEffect(() => {
    if (paused) close.current();
  }, [paused]);
  useEffect(() => {
    if (!within) return;
    const w = within.clientWidth;
    const ro = new ResizeObserver(() => within.clientWidth !== w && back());
    ro.observe(within);
    const off = subscribeMoves(back);
    return () => (ro.disconnect(), off());
  }, [within]);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const put = () => {
      const r = anchor.getBoundingClientRect();
      const top = place === 'over' ? r.top - el.offsetHeight - 8 : place === 'under' ? r.bottom + 8 : r.bottom - (r.top > window.innerHeight / 2 ? el.offsetHeight : r.height);
      el.style.left = `${Math.max(8, Math.min(place === 'over' ? r.left + 4 : place === 'under' ? r.right - el.offsetWidth : r.right + 10, window.innerWidth - el.offsetWidth - 8))}px`;
      el.style.top = `${Math.max(8, Math.min(top, window.innerHeight - el.offsetHeight - 8))}px`;
    };
    put();
    // Its height changes as folders open in it.
    const ro = new ResizeObserver(put);
    ro.observe(el);
    el.focus({ preventScroll: true });
    return () => {
      ro.disconnect();
      // Taken away with the keyboard in it (its anchor went): it would be left on body.
      if (el.contains(document.activeElement)) requestAnimationFrame(() => document.activeElement === document.body && !document.querySelector('[aria-modal="true"]') && restore());
      if (place !== 'under' || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      // React takes the card away at once: a still copy fades.
      const copy = el.cloneNode(true) as HTMLElement;
      copy.inert = true;
      copy.style.animation = 'none';
      document.body.append(copy);
      copy.animate({ opacity: [1, 0], scale: [1, 0.98] }, { duration: 120, easing: getComputedStyle(el).getPropertyValue('--ease-out') || 'ease-out' }).onfinish = () => copy.remove();
    };
  }, [anchor, place]);
  // A part of it that had the keyboard may be gone with this render.
  useLayoutEffect(() => {
    if (document.activeElement === document.body) box.current?.focus({ preventScroll: true });
  });
  const first = useRef(until);
  useEffect(() => {
    if (until !== first.current) close.current();
  }, [until]);
  useEffect(() => {
    const away = (e: PointerEvent) => {
      const t = e.target as Element;
      // A menu opened from the card is a portal of its own.
      if (!box.current?.contains(t) && !anchor.contains(t) && !t.closest('.rk-menu, .smenu-wrap')) close.current();
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('.rk-menu, .smenu-wrap')) return;
      e.preventDefault();
      e.stopPropagation();
      back();
    };
    const gone = () => close.current();
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('keydown', esc, true);
    window.addEventListener('resize', gone);
    return () => {
      document.removeEventListener('pointerdown', away, true);
      document.removeEventListener('keydown', esc, true);
      window.removeEventListener('resize', gone);
    };
  }, []);
  return createPortal(
    <div
      ref={box}
      className={`sb-pop ${className}`}
      role="dialog"
      aria-label={label}
      tabIndex={-1}
      onBlur={(e) => {
        const to = e.relatedTarget as Element | null;
        if (to && !e.currentTarget.contains(to) && !anchor.contains(to) && !to.closest('.rk-menu, .smenu-wrap')) close.current();
      }}
    >
      {typeof children === 'function' ? children(back) : children}
    </div>,
    document.body,
  );
}

const AI_NAME: Record<AccountMarkKind, string> = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' };
type Account = ReturnType<typeof limitAccounts>[number];
const kindOf = (a: Account): AccountMarkKind => a.kind ?? 'claude';
const read = (L: LanesWire, a: Account) => ({ five: liveWindow(L.limitsByAccount[a.id]?.five_hour), week: liveWindow(L.limitsByAccount[a.id]?.seven_day) });
const DAY = 86_400_000;
const pctText = (pct?: number) => (pct === undefined ? '-' : `${Math.round(pct)}%`);

/** A line per AI that has an account, with the highest reading of its accounts. */
function useAis(L: LanesWire) {
  useTick(true, 60_000); // a window that resets loses its reading
  const accounts = limitAccounts(L);
  const top = (xs: (number | undefined)[]) => xs.reduce<number | undefined>((m, x) => (x === undefined ? m : Math.max(m ?? 0, x)), undefined);
  return (Object.keys(AI_NAME) as AccountMarkKind[]).flatMap((kind) => {
    const mine = accounts.filter((a) => kindOf(a) === kind).map((a) => read(L, a));
    return mine.length ? [{ kind, name: AI_NAME[kind], five: top(mine.map((x) => x.five?.pct)), week: top(mine.map((x) => x.week?.pct)) }] : [];
  });
}

/** QUILL_VIEW=usage-card / strip-usage: the card open from the start. */
const SHOT = /^(usage-card|strip-usage)$/.test(new URLSearchParams(location.search).get('view') ?? '');

export function SidebarUsage({ L, onAccounts, strip }: { L: LanesWire; onAccounts: () => void; strip?: boolean }) {
  const ais = useAis(L);
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!SHOT) return;
    const t = setTimeout(() => setOpen(true), 600);
    return () => clearTimeout(t);
  }, []);
  if (!ais.length) return null;
  return (
    <div className="sb-use" ref={box} role="group" aria-label="Plan limits">
      {ais.map((x) => {
        const words = `${x.name}: 5 hours ${x.five === undefined ? 'no reading yet' : pctText(x.five)}, week ${x.week === undefined ? 'no reading yet' : pctText(x.week)}`;
        return (
          <button key={x.kind} className="sb-u" aria-haspopup="dialog" aria-expanded={open} aria-label={words} title={`${words}\nClick for every account`} onMouseDown={(e) => e.preventDefault()} onClick={() => setOpen((v) => !v)}>
            <AccountMark kind={x.kind} size={strip ? 14 : 15} glow={false} />
            {strip ? (
              <span className="sb-bars" aria-hidden="true">
                {[x.five, x.week].map((pct, i) => (
                  <i key={i} className={meterTone(pct).trim()}><u style={{ width: `${Math.min(100, pct ?? 0)}%` }} /></i>
                ))}
              </span>
            ) : (
              <>
                <span className="sb-who">{x.name}</span>
                <span className={`sb-fig${meterTone(x.five)}`}>5h <b>{pctText(x.five)}</b></span>
                <span className={`sb-fig${meterTone(x.week)}`}>7d <b>{pctText(x.week)}</b></span>
              </>
            )}
          </button>
        );
      })}
      {open && box.current && (
        <SidePopover anchor={box.current} place={strip ? 'right' : 'over'} label="Usage" until={L.focused} onClose={() => setOpen(false)} className="uc">
          <UsageCard L={L} onAccounts={() => (setOpen(false), onAccounts())} />
        </SidePopover>
      )}
    </div>
  );
}

/** A window's bar, percent and reset (or `note`). ghost: where this pace lands by the reset. */
export function LimitMeter({ w, week, ghost, scale, note }: { w?: Limits[string]; week?: boolean; ghost?: number; scale?: 'context'; note?: string }) {
  return (
    <span className={`uc-m${meterTone(w?.pct, scale)}`}>
      <span className={`uc-bar${w ? '' : ' none'}`} aria-hidden="true">
        {w && ghost !== undefined && ghost > w.pct && <u style={{ width: `${Math.min(100, ghost)}%` }} />}
        {w && <i style={{ width: `${Math.min(100, w.pct)}%` }} />}
      </span>
      <b>{pctText(w?.pct)}</b>
      <small title={note === undefined ? 'When it resets' : undefined}>{note ?? (w?.resetsAt ? resetShort(w.resetsAt, week) : '')}</small>
    </span>
  );
}
const inTime = (w?: Limits[string]) => {
  if (!w) return 'no reading yet';
  if (!w.resetsAt) return '';
  const left = w.resetsAt * 1000 - Date.now();
  return `in ${left >= DAY ? `${Math.round(left / DAY)}d` : leftOf(w.resetsAt)}`;
};

function UsageCard({ L, onAccounts }: { L: LanesWire; onAccounts: () => void }) {
  useTick(true, 30_000);
  const [pace, setPace] = useState<Record<string, LimitPace>>({});
  const [syncing, setSyncing] = useState(false);
  const [more, setMore] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    window.quill.limitPace().then((p) => alive.current && setPace(p), () => {});
    return () => void (alive.current = false);
  }, []);
  const sync = () => {
    if (syncing) return;
    setSyncing(true);
    void window.quill.syncUsage().finally(() => alive.current && setSyncing(false));
  };
  const cur = L.lanes.find((l) => l.id === L.focused)?.accountId ?? L.defaultAccountId;
  const rows = limitAccounts(L).map((a) => ({ a, ...read(L, a), p: pace[a.id], sessions: L.lanes.filter((l) => l.accountId === a.id).length }));
  const near = rows.filter((r) => r.five && (r.five.pct >= 85 || (r.p && r.p.pace > 100)));
  // Has room = somewhere a session could move, so a Claude account (auto-switching stays among Claude accounts).
  const roomy = rows.filter((r) => kindOf(r.a) === 'claude' && r.five && r.five.pct < 40 && !(r.p && r.p.pace > 90)).sort((x, y) => x.five!.pct - y.five!.pct)[0];
  const nameOf = (a: Account) => (kindOf(a) === 'claude' ? `Claude · ${shortAccount(a.label)}` : shortAccount(a.label));
  return (
    <>
      <div className="uc-head">
        <h3>Usage</h3>
        <button className="uc-key" onClick={sync} disabled={syncing} title="Read every account again (sends each saved account a one-word message)">
          <Ico n="sync" size={12} />
          {syncing ? 'Syncing' : 'Sync'}
        </button>
        <button className="uc-key" onClick={onAccounts} title="Settings: accounts, and where sessions go when one runs out">Accounts</button>
      </div>
      <div className="uc-t">
        <span />
        <span className="uc-hd">5 hours</span>
        <span className="uc-hd">Week</span>
        {rows.map(({ a, five, week, p, sessions }) => (
          <React.Fragment key={a.id}>
            <span className={`uc-ac${a.id === cur ? ' cur' : ''}`} title={`${a.label}${a.id === cur ? '\nThis session runs on it' : ''}`}>{nameOf(a)}</span>
            <LimitMeter w={five} ghost={more ? p?.pace : undefined} />
            <LimitMeter w={week} week />
            {more && (
              <>
                <span className="uc-sub">{a.id === cur ? `This session${sessions > 1 ? ` + ${sessions - 1}` : ''}` : `${sessions || 'No'} ${sessions === 1 ? 'session' : 'sessions'}`}</span>
                <span className="uc-sub">
                  {inTime(five)}
                  {p && five && (p.pace > 100 ? <span className="warn">, runs out {p.outAt ? resetShort(p.outAt / 1000) : 'first'}</span> : <span title={`At this pace it reads ${p.pace}% when it resets`}>, pace {p.pace}%</span>)}
                </span>
                <span className="uc-sub">{inTime(week)}</span>
              </>
            )}
          </React.Fragment>
        ))}
      </div>
      <div className="uc-foot">
        <p>
          {near.length > 0 && `${near.map((r) => nameOf(r.a)).join(', ')} ${near.length === 1 ? 'is' : 'are'} near the limit.${roomy ? ` ${nameOf(roomy.a)} has room.` : ''}`}
        </p>
        <button className="uc-key" aria-expanded={more} title="Time left, pace and sessions of each account" onClick={() => setMore((v) => !v)}>{more ? 'Less' : 'Details'}</button>
      </div>
    </>
  );
}
