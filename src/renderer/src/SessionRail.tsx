import { createPortal } from 'react-dom';
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTick } from './Agents';
import { engineLabel, fmtDuration } from '../../core/tools';
import { modeWord } from './Composer';
import type { ChangeStat, LaneSummary, LanesWire, RailMode, UserProject } from '../../main/index';
import { Ladder } from './ui';
import { AccountMark, type AccountMarkKind } from './icons';
import { colorCss, colorSolid, colorStops } from '../../core/app';
import { limitAccounts } from './Accounts';
import { meterTone, nearLimit, shortAccount } from './common';
import { bgLive, shownStatus, sortLanes, type RailSort } from '../../core/railorder';

export { bgLive };

/*
 * The session rail's shared parts (docs/systems/sessions-and-panes.md): the project grouping both the
 * expanded rail and the strip draw in the same order, and the preview card that opens on hover or
 * keyboard focus over a row or strip item, where a session that needs you can be answered in place.
 */

// ---------------------------------------------------------------- order

const baseName = (p: string) => p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? p;

/** A rail group: one of your projects (`project`), Unsorted (`blank`), or the whole flat list (`flat`). */
export type RailGroup = { key: string; name: string; branch?: string; blank: boolean; flat?: boolean; project?: UserProject; lanes: LaneSummary[] };

/**
 * The rail's groups (docs/systems/projects.md). Flat: one list of the open sessions in the order they were opened.
 * Projects: your projects in your order (empty ones too, so you can drop a session on them or start one), each with
 * its sessions, then Unsorted for sessions in no project. A session stays in the project you put it in: its folder
 * never moves it. Inside a group: pinned first, then the sort (core/railorder.ts). Manual, the default, is your own
 * order and nothing moves when a state changes (ADR 0004 amendment). The rail, the strip, Ctrl 1-9 and Ctrl Tab all
 * follow railOrder() with the same sort (useRailSort).
 */
export function railGroups(lanes: LaneSummary[], projects: UserProject[] = [], mode: RailMode = 'projects', sort: RailSort = 'manual'): RailGroup[] {
  if (mode === 'flat') return lanes.length ? [{ key: 'flat', name: '', blank: false, flat: true, lanes: sortLanes(lanes, sort) }] : [];
  const groups = new Map<string, RailGroup>(projects.map((p) => [p.id, { key: p.id, name: p.name, blank: false, project: p, lanes: [] }]));
  const none: RailGroup = { key: '', name: 'Unsorted', blank: true, lanes: [] };
  for (const l of lanes) {
    const g = (l.projectId && groups.get(l.projectId)) || none;
    g.lanes.push(l);
    // The group shows the branch its first repo session has checked out (a worktree shows the branch it merges into).
    if (g !== none) g.branch ??= l.worktree ? l.worktree.into : l.home ? undefined : l.branch;
  }
  const all = none.lanes.length ? [...groups.values(), none] : [...groups.values()];
  for (const g of all) g.lanes = sortLanes(g.lanes, sort);
  return all;
}
export const railOrder = (lanes: LaneSummary[], projects?: UserProject[], mode?: RailMode, sort?: RailSort) => railGroups(lanes, projects, mode, sort).flatMap((g) => g.lanes);

/** Per-state counts for the rail head and the strip foot (state colours only). */
export function stateCounts(lanes: LaneSummary[]) {
  const n = (s: LaneSummary['status']) => lanes.filter((l) => shownStatus(l) === s).length;
  return { waiting: n('waiting'), working: n('working'), error: n('error'), done: n('done') };
}

// ---------------------------------------------------------------- hover

const VIEW = new URLSearchParams(location.search).get('view') ?? '';
/** Screenshot views that open one card: the strip's first item (needs you) or the rail's second row (working). */
const SHOT = VIEW === 'narrow-hover' ? 'strip-0' : VIEW === 'rail-peek' ? 'row-1' : VIEW === 'rail-peek-needs' ? 'row-0' : '';

/** Wait before a card opens on hover, and how long the pointer may take to cross from the anchor to the card. */
const OPEN_MS = 250;
const CROSS_MS = 160;

/**
 * An interactive hover card for a rail row or strip item. Opens after OPEN_MS over the anchor or at once on
 * keyboard focus; stays open while the pointer is over the anchor or the card; closes on leave, Esc, a click
 * on the anchor, or focus moving elsewhere. Right arrow on the focused anchor moves focus into the card.
 */
export function usePeek(shot: string) {
  const [rect, setRect] = useState<DOMRect>();
  const anchor = useRef<HTMLElement | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const openT = useRef<ReturnType<typeof setTimeout>>(undefined);
  const closeT = useRef<ReturnType<typeof setTimeout>>(undefined);
  const clear = () => {
    clearTimeout(openT.current);
    clearTimeout(closeT.current);
  };
  const open = (el: HTMLElement, wait: number) => {
    clear();
    anchor.current = el;
    openT.current = setTimeout(() => setRect(el.getBoundingClientRect()), wait);
  };
  const close = useCallback((refocus = false) => {
    clear();
    setRect(undefined);
    if (refocus) anchor.current?.focus({ preventScroll: true });
  }, []);
  const soon = () => {
    clearTimeout(openT.current);
    clearTimeout(closeT.current);
    closeT.current = setTimeout(() => setRect(undefined), CROSS_MS);
  };
  useEffect(() => () => clear(), []);
  useEffect(() => {
    if (!shot || shot !== SHOT) return;
    const t = setTimeout(() => {
      const el = document.querySelector<HTMLElement>(`[data-peek="${shot}"]`);
      if (el) {
        anchor.current = el;
        setRect(el.getBoundingClientRect());
      }
    }, 900);
    return () => clearTimeout(t);
  }, [shot]);
  // A drag or a menu elsewhere: nothing should stay floating.
  useEffect(() => {
    if (!rect) return;
    const away = (e: PointerEvent) => {
      const t = e.target as Node | null;
      if (t && !card.current?.contains(t) && !anchor.current?.contains(t)) close();
    };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, [!!rect]);
  const bind = {
    'data-peek': shot,
    onMouseEnter: (e: React.MouseEvent<HTMLElement>) => (rect ? clearTimeout(closeT.current) : open(e.currentTarget, OPEN_MS)),
    onMouseLeave: () => (rect ? soon() : clear()),
    onFocus: (e: React.FocusEvent<HTMLElement>) => {
      if (e.target === e.currentTarget && e.currentTarget.matches(':focus-visible')) open(e.currentTarget, 0);
    },
    onBlur: (e: React.FocusEvent<HTMLElement>) => {
      if (!card.current?.contains(e.relatedTarget as Node)) close();
    },
  };
  /** The anchor's own keys: Right moves into the card, Esc closes it. True when the key was used. */
  const key = (e: React.KeyboardEvent<HTMLElement>): boolean => {
    if (!rect) return false;
    if (e.key === 'ArrowRight') {
      (card.current?.querySelector<HTMLElement>('.peek-body') ?? card.current)?.focus();
      return true;
    }
    if (e.key === 'Escape') {
      close();
      return true;
    }
    return false;
  };
  const render = (body: (close: (refocus?: boolean) => void) => React.ReactNode) =>
    rect
      ? createPortal(
          <PeekBox
            rect={rect}
            box={card}
            onEnter={() => clearTimeout(closeT.current)}
            onLeave={() => (card.current?.contains(document.activeElement) ? undefined : soon())}
            onEsc={() => close(true)}
            onFocusOut={(to) => {
              if (!card.current?.contains(to) && to !== anchor.current) close();
            }}
          >
            {body(close)}
          </PeekBox>,
          document.body,
        )
      : null;
  return { bind, key, render, close, isOpen: !!rect };
}

const stop = (e: React.SyntheticEvent) => e.stopPropagation();

function PeekBox({ rect, box, children, onEnter, onLeave, onEsc, onFocusOut }: {
  rect: DOMRect;
  box: React.RefObject<HTMLDivElement | null>;
  children: React.ReactNode;
  onEnter: () => void;
  onLeave: () => void;
  onEsc: () => void;
  onFocusOut: (to: Node | null) => void;
}) {
  const [top, setTop] = useState(rect.top - 8);
  // Beside the anchor, slid up to stay on screen: placed when it opens (or the anchor moves) and again only when
  // the card's own height changes, not on every render (the card ticks each second and on every lanes push).
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const place = (h: number) => setTop(Math.max(8, Math.min(rect.top - 8, window.innerHeight - h - 8)));
    place(el.offsetHeight);
    const ro = new ResizeObserver((es) => place(es[0]?.borderBoxSize?.[0]?.blockSize ?? el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, [rect, box]);
  return (
    <div
      ref={box}
      className="peek"
      style={{ top, left: rect.right + 8 }}
      role="dialog"
      aria-label="Session preview"
      tabIndex={-1}
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
      // Portal events still bubble through the React tree: a click here must not reach the row it belongs to
      // (which would open the session, close it on a middle-click, open its menu or start a drag).
      onClick={stop}
      onMouseDown={stop}
      onAuxClick={stop}
      onContextMenu={stop}
      onDoubleClick={stop}
      onDragStart={stop}
      onBlur={(e) => onFocusOut(e.relatedTarget as Node | null)}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          onEsc();
        }
      }}
    >
      {children}
    </div>
  );
}

// ---------------------------------------------------------------- the card

const modelName = (m?: string) => {
  const x = m?.match(/claude-([a-z]+)-(\d+)-(\d+)/i);
  return x ? `${x[1][0].toUpperCase()}${x[1].slice(1)} ${x[2]}.${x[3]}` : m && m !== 'default' ? m.replace(/^claude-/, '') : '';
};
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const ago = (t: number) => {
  const m = Math.round((Date.now() - t) / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${m}m ago` : m < 1440 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`;
};

/** One diff line as the permission box draws it: number, sign, text. */
function DiffLines({ ask }: { ask: NonNullable<LaneSummary['ask']> }) {
  const rows: React.ReactNode[] = [];
  for (const h of ask.hunks ?? []) {
    let o = h.oldStart;
    let n = h.newStart;
    for (const line of h.lines) {
      const sign = line[0];
      const text = line.slice(1);
      const no = sign === '-' ? o++ : sign === '+' ? n++ : (o++, n++);
      rows.push(
        <div key={rows.length} className={`peek-dl${sign === '-' ? ' del' : sign === '+' ? ' add' : ''}`}>
          <span className="peek-dn">{no}</span>
          <span className="peek-ds">{sign === '-' ? '-' : sign === '+' ? '+' : ' '}</span>
          <span className="peek-dt">{text}</span>
        </div>,
      );
    }
  }
  return rows.length ? (
    <div className="peek-diff">
      {rows}
      {ask.cut > 0 && <div className="peek-dim">… {plural(ask.cut, 'more line')}</div>}
    </div>
  ) : null;
}

/** A one-line field in the card: Enter sends, Esc leaves it (and closes the card). */
function PeekInput({ placeholder, label, onSend, disabled }: { placeholder: string; label: string; onSend: (text: string) => void; disabled?: boolean }) {
  const [v, setV] = useState('');
  return (
    <label className="peek-input">
      <span className="peek-caret" aria-hidden="true">{'›'}</span>
      <input
        aria-label={label}
        placeholder={placeholder}
        value={v}
        disabled={disabled}
        onChange={(e) => setV(e.currentTarget.value)}
        onKeyDown={(e) => {
          // An empty field lets Esc through to the card, which closes; every other key stays here.
          if (e.key === 'Escape' && !v) return;
          e.stopPropagation();
          if (e.key === 'Enter' && v.trim()) {
            e.preventDefault();
            onSend(v.trim());
            setV('');
          } else if (e.key === 'Escape') {
            e.preventDefault();
            setV('');
          }
        }}
      />
    </label>
  );
}

/**
 * The preview card, design P2 (quick glance): name and lamp; a well saying what it is doing or waiting on
 * (sub-agents and a workflow keep a finished turn live, with the workflow's phase bar); what Claude last said;
 * one line of numbers (changes, context, dev servers); model, mode and branch with Open at the foot. A session
 * that needs you still shows the ask (the CLI's row, the diff or command, its question), answered here with
 * Yes / allow all edits / No (keys 1-3 while the card has focus) or your words instead. Updates live.
 */
/** The session's account for its card (design R9): name, colour and 5-hour %, only when there are two or more accounts. */
export type PeekAcct = { name: string; color?: string; kind?: AccountMarkKind; pct?: number };
export function peekAcct(L: Pick<LanesWire, 'accounts' | 'codexAccount' | 'agyAccount' | 'limitsByAccount'>, accountId: string): PeekAcct | undefined {
  const all = limitAccounts(L);
  if (all.length < 2) return undefined;
  const a = all.find((x) => x.id === accountId);
  if (!a) return undefined;
  const f = L.limitsByAccount[accountId]?.five_hour;
  const live = f && !(f.resetsAt && f.resetsAt * 1000 <= Date.now());
  // The 5-hour reading only near the limit (NEAR_LIMIT): the title bar carries it otherwise.
  return { name: shortAccount(a.label), color: a.color, kind: a.kind ?? 'claude', pct: live && nearLimit(f.pct) ? f.pct : undefined };
}

/** onBeside: left out when there is nothing to split (the session is on screen already). */
export function PreviewCard({ l, index, onOpen, onBeside, close, acct, links }: { l: LaneSummary; index: number; home?: string; onOpen: () => void; onBeside?: () => void; close: (refocus?: boolean) => void; acct?: PeekAcct; links?: string }) {
  useTick(l.status === 'working' || l.status === 'waiting' || bgLive(l));
  const [stats, setStats] = useState<Record<string, ChangeStat>>({});
  const edited = l.peek.edited;
  const editedKey = edited.join('|');
  useEffect(() => {
    if (!edited.length) return;
    let live = true;
    window.quill.changeStats(l.id, edited).then((m) => live && setStats(m), () => {});
    return () => {
      live = false;
    };
  }, [l.id, editedKey]);
  const ask = l.status === 'waiting' && l.waitingId !== undefined ? l.ask : undefined;
  const answer = (d: Parameters<typeof window.quill.respond>[2]) => l.waitingId !== undefined && window.quill.respond(l.id, l.waitingId, d);
  const options = ask
    ? [
        { label: 'Yes', run: () => answer({ behavior: 'allow', user: true }) },
        ...(ask.editsMode ? [{ label: 'Yes, allow all edits', run: () => answer({ behavior: 'allow', always: true, mode: 'acceptEdits', user: true }) }] : []),
        { label: 'No', run: () => answer({ behavior: 'deny', interrupt: true, user: true }) },
      ]
    : [];
  const readOnly = !!l.following;
  const bg = bgLive(l);
  const wf = l.workflow;
  const add = edited.reduce((n, f) => n + (stats[f.toLowerCase()]?.add ?? 0), 0);
  const del = edited.reduce((n, f) => n + (stats[f.toLowerCase()]?.del ?? 0), 0);
  const types = [...new Set(l.agentTypes)].join(', ');
  // The well: what it is doing (or waiting on) and, under it, the when.
  const agent = engineLabel(l.engine ?? 'claude');
  const headline = bg
    ? l.agents > 0
      ? `Waiting on ${plural(l.agents, 'agent')}${types ? ` · ${types}` : ''}`
      : `Workflow · ${wf?.phase ?? ''}`
    : l.status === 'working'
      ? l.now ?? 'Working'
      : l.status === 'waiting'
        ? l.waitingTool === 'ExitPlanMode' ? 'A plan is ready for you' : l.waitingTool === 'AskUserQuestion' ? `${agent} has a question` : l.now ?? 'Waiting for you'
        : l.status === 'error'
          ? l.error ?? 'Stopped with an error'
          : l.status === 'done'
            ? 'Finished'
            : 'New session';
  const since =
    bg && l.finishedAt
      ? `turn ended ${ago(l.finishedAt)}`
      : l.status === 'working' && l.startedAt
        ? `working ${fmtDuration(Date.now() - l.startedAt)}`
        : l.status === 'waiting' && l.waitingSince
          ? `waiting ${fmtDuration(Date.now() - l.waitingSince)}`
          : (l.status === 'done' || l.status === 'error') && l.finishedAt
            ? `finished ${ago(l.finishedAt)}`
            : '';
  const when = [
    wf ? `workflow ${wf.phase} ${wf.index}/${wf.phases}${wf.failed ? ` · ${wf.failed} failed` : ''}` : '',
    since,
    l.status === 'waiting' && !ask ? 'open the session to answer' : '',
    readOnly ? 'following the terminal' : '',
    links ?? '',
  ]
    .filter(Boolean)
    .join(' · ');
  const said = l.gist ?? [...l.peek.tail].reverse().find((x) => x.tone === 'text')?.head;
  const meta = [modelName(l.model), modeWord(l.peek.mode, l.engine), l.branch ?? baseName(l.root)].filter(Boolean).join(' · ');
  const tone = bg || l.status === 'working' ? 'run' : l.status === 'waiting' ? 'need' : l.status === 'error' ? 'err' : l.status === 'done' ? 'done' : '';
  const openIt = () => {
    close();
    onOpen();
  };
  return (
    <div
      className={`peek-body p2 st-${l.status}`}
      tabIndex={-1}
      onKeyDown={(e) => {
        const t = e.target as HTMLElement;
        if (t.tagName === 'INPUT' || e.ctrlKey || e.altKey || e.metaKey) return;
        const i = Number(e.key) - 1;
        if (!readOnly && options[i]) {
          e.preventDefault();
          e.stopPropagation();
          options[i].run();
        } else if (e.key === 'Enter' && !ask && t === e.currentTarget) {
          e.preventDefault();
          openIt();
        }
      }}
    >
      {/* Studio draws this as the card's rack gutter (its name and state lamp); other themes hide it. */}
      <span className="peek-gutter" data-state={bg ? 'working' : l.status} aria-hidden="true">{index < 9 ? `Session ${index + 1}` : 'Session'}</span>
      <div className="peek-head">
        <span className={`peek-lamp hf-lamp ${bg ? 'working bg' : l.status}`} aria-hidden="true" />
        <span className="peek-name">{l.name}</span>
        {index < 9 && <span className="peek-key">Ctrl {index + 1}</span>}
      </div>
      {acct && (
        // Which account it runs on, as the prompt strip's account cell draws it (designs F11 / R9).
        <div
          className={`peek-acct${colorStops(acct.color).length > 1 ? ' acct-grad' : ''}`}
          style={
            acct.color
              ? ({
                  '--acct': colorSolid(acct.color),
                  ...(colorStops(acct.color).length > 1 ? { '--acct-grad': colorCss(acct.color, 90) } : {}),
                } as React.CSSProperties)
              : undefined
          }
        >
          <AccountMark kind={acct.kind} color={acct.color} size={11} />
          <span className="peek-acct-name">{acct.name}</span>
          {acct.pct !== undefined && (
            <>
              <Ladder pct={acct.pct} n={10} />
              <span className={`pc-acct-pct${meterTone(acct.pct)}`}>{Math.round(acct.pct)}%</span>
            </>
          )}
        </div>
      )}

      {ask ? (
        <>
          <div className="peek-term">
            <div className="peek-tl">
              {'⏺'} {ask.label}
              {ask.arg ? `(${ask.arg})` : ''}
            </div>
            <div className="peek-tl peek-dim">{'  ⎿  Waiting for permission…'}</div>
            <DiffLines ask={ask} />
            {ask.body && <div className="peek-cmd">{ask.body}</div>}
            <div className="peek-q">{ask.question}</div>
            {l.waitingMore > 0 && <div className="peek-dim">{plural(l.waitingMore, 'more ask')} after this one</div>}
          </div>
          {readOnly ? (
            <div className="peek-dim">Read-only while it runs in the terminal</div>
          ) : (
            <>
              <div className="peek-acts">
                {options.map((o, i) => (
                  <button key={o.label} className={`peek-btn${i === 0 ? ' primary' : ''}`} onClick={o.run}>
                    {o.label} <span className="peek-n">{i + 1}</span>
                  </button>
                ))}
              </div>
              <PeekInput
                label={`Tell ${agent} what to do differently`}
                placeholder={`No, and tell ${agent} what to do differently`}
                onSend={(text) => answer({ behavior: 'deny', message: text, typed: true, user: true })}
              />
            </>
          )}
        </>
      ) : (
        <div className="p2-well">
          <div className={`p2-head ${tone}`}>{headline}</div>
          {when && <div className="p2-when">{when}</div>}
          {wf && (
            <div className="rl-wf p2-wf">
              <span className="rl-wf-seg">
                {Array.from({ length: wf.phases }, (_, i) => (
                  <i key={i} className={i < wf.index - 1 ? 'd' : i === wf.index - 1 ? 'r' : ''} />
                ))}
              </span>
              <span className="rl-wf-n">
                {wf.index}/{wf.phases}
              </span>
            </div>
          )}
        </div>
      )}

      {!ask && said && <div className="p2-said">{said}</div>}

      {(l.peek.editedN > 0 || l.ctxPct > 0 || l.ports.length > 0) && (
        <div className="p2-nums">
          {l.peek.editedN > 0 && (
            <span>
              {(add > 0 || del > 0) && (
                <>
                  <span className="peek-add">+{add}</span> <span className="peek-del">-{del}</span> in{' '}
                </>
              )}
              {plural(l.peek.editedN, 'file')}
            </span>
          )}
          {l.ctxPct > 0 && <span className={meterTone(l.ctxPct, 'context').trim()}>ctx {l.ctxPct}%</span>}
          {[...l.ports]
            .sort((a, b) => a.port - b.port)
            .map((p) => (
              <button key={p.port} className="peek-port" title={`${p.name ? `${p.name} on ` : ''}:${p.port} - open in browser`} onClick={() => window.open(`http://localhost:${p.port}`)}>
                :{p.port}
              </button>
            ))}
        </div>
      )}
      {(l.conflicts.length > 0 || l.trust.length > 0) && (
        <div className="p2-warn">{l.conflicts.length > 0 ? `${plural(l.conflicts.length, 'file')} also edited in ${l.conflicts[0].lane}` : 'Hidden characters in project files'}</div>
      )}

      <div className="p2-foot">
        <span className="p2-meta">{meta}</span>
        {l.status === 'error' && !readOnly && (
          <button className="peek-btn" onClick={() => window.quill.retryLane(l.id)}>
            Retry
          </button>
        )}
        {onBeside && (
          <button className="p2-open" title="Open beside the session you are in (Alt click its row)" onClick={() => (close(), onBeside())}>
            Split
          </button>
        )}
        <button className="p2-open" onClick={openIt}>
          <span className="peek-n">Enter</span> open
        </button>
      </div>
    </div>
  );
}
