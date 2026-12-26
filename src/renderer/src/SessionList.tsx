import { createPortal } from 'react-dom';
import { ProjectMenu, type ProjectMenuAt } from './ProjectMenu';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { FileTree, friendlyError, useUnsaved } from './Files';
import { Icon, Ro, Sigil, toolName } from './ui';
import { AccountMark, Ico } from './icons';
import { limitAccounts, UsageTable } from './Accounts';
import { OPEN_MENUS } from './MenuBar';
import { OPEN_PALETTE } from './Palette';
import { MenuGroup, MenuItem, RackMenu } from './RackMenu';
import { setRailSort, toggleRailAutoHide, useRailAutoHide, useRailSort } from './viewPrefs';
import { canDropBeside, movedBeside, RAIL_SORTS, shownStatus, workerRows, type RailSort } from '../../core/railorder';
import { rowText, stripLabel } from '../../core/rowname';
import { whenText } from '../../core/cron';
import { engineLabel } from '../../core/tools';
import { WAVE, WAVE_LOOP_MS, WAVE_STILL, waveColumns, railFrames, type RailKind } from '../../core/wave';
import { useTick } from './Agents';
import { SessionMenu, type SessionMenuStage } from './SessionMenu';
import { ServersKey } from './Servers';
import { TeamKey } from './Orchestration';
import { GoalMark, goalsByLead, goalTitle } from './Goals';
import { LinkBar, LinkMark, useTeamHover } from './Team';
import type { Goal } from '../../core/goal';
import { linkInfo, type LinkInfo } from '../../core/orchestration';
import type { LaneStatus, LaneSummary, LanesWire, RecentProject } from '../../main/index';
import { PreviewCard, bgLive, railGroups, railOrder, stateCounts, usePeek, peekAcct, type PeekAcct, type RailGroup } from './SessionRail';
import { base, splitTouched, noProject, elapsed, ago, store, INITIAL_VIEW, openNewProject } from './common';

/*
 * The session rail (docs/systems/sessions-and-panes.md, ADR 0020): the expanded rail (`Rail`, `RailSessions`,
 * `LaneCard`), the strip (`RailStrip`, `StripItem`), the rail's file tree (`RailFiles`, `FilesOverlay`), the
 * state counts, status glyphs and the Fine wave's dots (`WaveDots`, ADR 0024). Shared rail parts (grouping,
 * order, the preview card) are in SessionRail.tsx.
 */

const isFileTool = (t?: string) => !!t && /^(Edit|Write|MultiEdit|Read|NotebookEdit|NotebookRead)$/.test(t);
/** Cut the middle of a long name so both ends stay readable. */
const midTrim = (t: string, n = 32) => (t.length > n ? `${t.slice(0, Math.ceil((n - 3) / 2))}...${t.slice(-Math.floor((n - 3) / 2))}` : t);
/** '4m', '2h', '3d' (the rail row; 'ago' is in its tooltip). */
const agoShort = (ms: number) => {
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 1) return 'now';
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h}h` : `${Math.round(h / 24)}d`;
};

/** A live "2m 14s" / "4m ago" that ticks on its own (no app-wide re-render needed). */
function Since({ from, mode }: { from?: number; mode: 'elapsed' | 'ago' | 'agoShort' }) {
  useTick(!!from, mode === 'elapsed' ? 1000 : 15_000);
  if (!from) return null;
  if (mode === 'agoShort') return <span title={`Finished ${ago(from)}`}><Ro text={agoShort(from)} /></span>;
  return <Ro text={mode === 'ago' ? ago(from) : elapsed(from)} />;
}

/** What a screen reader hears for each state (matches what the card shows). */
export const STATE_WORD: Record<LaneSummary['status'], string> = { waiting: 'needs you', working: 'working', done: 'finished', error: 'stopped with an error', idle: 'new' };

// ---------------------------------------------------------------- session list

/** F2 from anywhere renames the focused session: the key handler asks the card by id. */
export const RENAME_EVENT = 'quill:rename';
/** The session being dragged from the list, since dragover cannot read the drag's data. */
export let draggedId = '';

type CardProps = {
  l: LaneSummary;
  on: boolean;
  shown: boolean;
  other?: LaneSummary;
  index: number;
  open: (id: string) => void;
  beside: (id: string) => void;
  close: (id: string) => void;
  openFile: (laneId: string, file: string) => void;
  home?: string;
  /** Its account for the hover card (two or more accounts only). */
  acct?: PeekAcct;
  /** Its links with other sessions (linkInfo), in plain values so a card only redraws when they change. */
  links?: string;
  linkIds?: string;
  linkTone?: LinkInfo['tone'];
  linkRole?: LinkInfo['role'];
  /** The goal it leads. */
  goal?: string;
  goalAt?: Goal['status'];
  /** Drawn right under its orchestrator: indented. */
  worker?: boolean;
  /** Its agent, only while the open sessions run on more than one. */
  engine?: keyof typeof ENGINE_MARK;
  /** Where a dragged session would land, on this row. */
  line?: RowLine;
};
type RowLine = 'above' | 'below';
const lineCls = (line?: RowLine) => (line ? ` rl-line ${line}` : '');
/** The agent's letter on a rail row while the open sessions run on more than one. */
const ENGINE_MARK = { claude: ['C', 'Claude Code'], codex: ['X', 'Codex'], antigravity: ['A', 'Antigravity'] } as const;
const PinMark = () => (
  <span className="rl-pin" title="Pinned to the top">
    <Ico n="pin" size={9} />
  </span>
);

/**
 * QUILL_VIEW session-menu / session-colors / session-custom: the focused row opens its menu once.
 * session-menu-colors opens the menu, then clicks 'Change tab color' (the menu-to-flyout path).
 */
let initialMenuShown = false;
const MENU_VIEWS: Record<string, SessionMenuStage> = { 'session-menu': 'menu', 'session-colors': 'colors', 'session-custom': 'custom', 'session-menu-colors': 'menu' };

/** One open session menu (rail row or strip item): where it opened, and the element focus goes back to. */
function useSessionMenu() {
  const [m, setM] = useState<{ id: string; at: { x: number; y: number }; stage: SessionMenuStage } | null>(null);
  const origin = useRef<HTMLElement | null>(null);
  const open = useCallback((id: string, at: { x: number; y: number }, from: HTMLElement | null, stage: SessionMenuStage = 'menu') => {
    origin.current = from;
    setM({ id, at, stage });
  }, []);
  const close = useCallback((refocus: boolean) => {
    setM(null);
    if (refocus) origin.current?.focus({ preventScroll: true });
  }, []);
  const render = (l: LaneSummary | undefined, rename: (l: LaneSummary) => void) =>
    m && l && l.id === m.id
      ? createPortal(
          <SessionMenu
            key={m.id}
            l={l}
            at={m.at}
            stage={m.stage}
            onClose={close}
            onRename={() => {
              close(false);
              setTimeout(() => rename(l), 0);
            }}
          />,
          document.body,
        )
      : null;
  return { openId: m?.id, open, render };
}

/**
 * The status mark before a session's name: the Fine wave (ADR 0024), drawn as pixel dots decoded from the
 * braille frames (2px dots on a 3px pitch, 2px between cells), so it is crisp and never depends on a font.
 * While working, all 24 frames sit in a one-line clip and slide by a stepped transform (compositor only, no
 * re-render per frame); every row's delay comes from the wall clock, so all waves, the title and the working
 * line roll in step. Other states show their still shape. Colour is the state (ADR 0002).
 */
const WD = 2, WP = 3, WGAP = 2, WH = 4 * WP - 1;
const waveDots = (frame: string, y0: number) =>
  waveColumns(frame).flatMap((h, c) => {
    const x = Math.floor(c / 2) * (2 * WP - 1 + WGAP) + (c % 2) * WP;
    return Array.from({ length: h }, (_, r) => <rect key={`${y0}-${c}-${r}`} x={x} y={y0 + (3 - r) * WP} width={WD} height={WD} />);
  });
const WAVE_SVG_W = 2 * (2 * WP - 1) + WGAP;
/** One frame as pixel dots, any number of cells: the working line's wave and the retry flatline. */
export function WaveDots({ frame }: { frame: string }) {
  const cells = [...frame].length;
  return (
    <svg className="wave-dots" width={cells * (2 * WP - 1) + (cells - 1) * WGAP} height={WH} fill="currentColor">
      {waveDots(frame, 0)}
    </svg>
  );
}
/** The rail steps every 120 ms like the title and the working line: the even frames, in the same phase. */
const WAVE_RAIL = WAVE.filter((_, i) => i % 2 === 0);
const WAVE_STRIP = (
  <svg className="st-wave" width={WAVE_SVG_W} height={WH * WAVE_RAIL.length} fill="currentColor">
    {WAVE_RAIL.flatMap((f, i) => waveDots(f, i * WH))}
  </svg>
);
const WAVE_STILL_SVG = Object.fromEntries(
  Object.entries(WAVE_STILL).map(([k, f]) => [k, <svg width={WAVE_SVG_W} height={WH} fill="currentColor">{waveDots(f, 0)}</svg>]),
) as Record<keyof typeof WAVE_STILL, React.ReactNode>;
/** bg: the turn is over but agents or a workflow still run, so the wave keeps rolling, dimmed. */
export function StatusGlyph({ status, bg }: { status: LaneStatus; bg?: boolean }) {
  const delay = useMemo(() => (status === 'working' ? `-${Date.now() % WAVE_LOOP_MS}ms` : undefined), [status]);
  return (
    <span className={`st-glyph ${status}${bg ? ' bg' : ''}`} aria-hidden="true">
      {status === 'working' ? <span className="st-wave-run" style={{ animationDelay: delay }}>{WAVE_STRIP}</span> : WAVE_STILL_SVG[status]}
    </span>
  );
}

/** The collapsed rail's wave (design W5, 2026-12-08): the Fine wave five cells long, rolling on the same clock as the
 *  rest (the even frames, stepped every 120 ms); still shapes for the other states. Colour is the state (st-glyph). */
/** The rails' wave by state (railFrames in core/wave.ts): each kind's frames drawn once per length, stacked in one
 *  SVG that steps every 120 ms (the rail's clock, in phase across rows); a single frame is a still drawing. */
const RAIL_SETS = new Map<string, { w: number; n: number; node: React.ReactNode }>();
function railSet(kind: RailKind, cells: number) {
  const key = `${kind}:${cells}`;
  let set = RAIL_SETS.get(key);
  if (!set) {
    const frames = railFrames(kind, cells);
    const w = cells * (2 * WP - 1) + (cells - 1) * WGAP;
    const node =
      frames.length === 1 ? (
        <svg width={w} height={WH} fill="currentColor">{waveDots(frames[0], 0)}</svg>
      ) : (
        <svg className="st-wave" width={w} height={WH * frames.length} fill="currentColor">{frames.flatMap((f, i) => waveDots(f, i * WH))}</svg>
      );
    set = { w, n: frames.length, node };
    RAIL_SETS.set(key, set);
  }
  return set;
}
/** Which drawing a session's row shows: compacting and a usage-limit wait have their own; done is lit until you
 *  look (unread), then dimmed. bg: the turn is over but agents, a workflow or shells still run. */
export function railKind(l: Pick<LaneSummary, 'status' | 'unread' | 'compacting' | 'limited'>, bg?: boolean): RailKind {
  if (l.status === 'working') return l.compacting ? 'compacting' : 'working';
  if (bg) return 'background';
  if (l.limited) return 'limit';
  if (l.status === 'waiting') return 'waiting';
  if (l.status === 'error') return 'error';
  if (l.status === 'done') return l.unread ? 'done' : 'seen';
  return 'idle';
}
/** The states drawn at a row's end and on a tab; finished, seen and idle leave the place to the time. */
export const markKind = (l: LaneSummary): RailKind | undefined => {
  const k = railKind(l, bgLive(l));
  return k === 'done' || k === 'seen' || k === 'idle' ? undefined : k;
};
/** What leads a session's row and its tab: its title's emoji, else its tab colour, else a plain mark. */
export const Swatch = ({ l }: { l: LaneSummary }) => (
  <span className="rl-swatch" aria-hidden="true">
    {l.swatch ?? (l.color ? <i /> : <Ico n="chat" />)}
  </span>
);
const STRIP_CELLS = 5;
export function StripWave({ kind, cells = STRIP_CELLS }: { kind: RailKind; cells?: 3 | 5 | 7 }) {
  const set = railSet(kind, cells);
  const delay = useMemo(() => (set.n > 1 ? `-${Date.now() % (set.n * 120)}ms` : undefined), [set]);
  return (
    <span className={`st-glyph sw-wave rw-${kind}`} style={{ width: set.w }} aria-hidden="true">
      {set.n > 1 ? (
        <span className="rw-run" style={{ animationDelay: delay, ['--rw-n' as string]: set.n, ['--rw-h' as string]: `${-WH * set.n}px` } as React.CSSProperties}>
          {set.node}
        </span>
      ) : (
        set.node
      )}
    </span>
  );
}
/** A session that scheduled jobs with Claude Code (CronCreate, ScheduleWakeup, /loop): a clock and when the next one
 *  wakes it, so nothing runs unseen (2026-12-09). The full list is in Details. */
const cronTitle = (crons: NonNullable<LaneSummary['crons']>) =>
  `Scheduled to wake this session:\n${crons.map((c) => `${c.next ? whenText(c.next) : c.schedule}${c.recurring ? ' (repeats)' : ''}: ${c.prompt.slice(0, 120)}`).join('\n')}`;
function CronMark({ crons }: { crons: NonNullable<LaneSummary['crons']> }) {
  const next = crons.find((c) => c.next)?.next;
  return (
    <span className="rl-cron" title={cronTitle(crons)}>
      <Ico n="clock" />
      {next ? new Date(next).toTimeString().slice(0, 5) : ''}
      {crons.length > 1 ? ` +${crons.length - 1}` : ''}
    </span>
  );
}

/** The expanded rail's mode (right-click the rail): details shows every session's second line; compact (the default)
 *  shows a second line only when a session needs you or stopped. Per machine. */
const RAIL_DETAILS_KEY = 'quill.railDetails';
const RAIL_MODE_EVENT = 'quill:rail-mode';
/** Collapse or expand the rail from inside it (App listens). */
export const RAIL_TOGGLE_EVENT = 'quill:rail-toggle';
/** Open the rail's own menu at a point (a right-click anywhere on the rail without a menu of its own). */
const RAIL_MENU_EVENT = 'quill:rail-menu';
const readFlag = (k: string) => {
  try {
    return localStorage.getItem(k) === '1';
  } catch {
    return false;
  }
};
let railDetails = readFlag(RAIL_DETAILS_KEY);
function setRailFlag(k: string, v: boolean) {
  try {
    localStorage.setItem(k, v ? '1' : '0');
  } catch {
    /* storage off: this run only */
  }
  if (k === RAIL_DETAILS_KEY) railDetails = v;
  window.dispatchEvent(new Event(RAIL_MODE_EVENT));
}
function useRailMode() {
  const [, bump] = useState(0);
  useEffect(() => {
    const on = () => bump((n) => n + 1);
    window.addEventListener(RAIL_MODE_EVENT, on);
    return () => window.removeEventListener(RAIL_MODE_EVENT, on);
  }, []);
  return { details: railDetails };
}

const LaneCard = React.memo(function LaneCard({ l, on, shown, other, index, open, beside, close, openFile, home, acct, links, linkIds, linkTone, linkRole, goal, goalAt, worker, engine, line }: CardProps) {
  useRailMode();
  const [editing, setEditing] = useState(false);
  const menu = useSessionMenu();
  const peek = usePeek(`row-${index}`);
  const row = useRef<HTMLDivElement>(null);
  const cancelRename = useRef(false);
  // Screenshots: the focused row opens its right-click menu at a given stage.
  useEffect(() => {
    const stage = MENU_VIEWS[INITIAL_VIEW];
    if (!stage || !on || initialMenuShown || !row.current) return;
    initialMenuShown = true;
    const r = row.current.getBoundingClientRect();
    menu.open(l.id, { x: r.left + 48, y: r.top + 22 }, row.current, stage);
    if (INITIAL_VIEW === 'session-menu-colors') setTimeout(() => document.querySelector<HTMLElement>('.smenu-item')?.click(), 600);
  }, [on]);
  useEffect(() => {
    const fn = (e: Event) => {
      if ((e as CustomEvent<string>).detail !== l.id) return;
      peek.close();
      setEditing(true);
    };
    window.addEventListener(RENAME_EVENT, fn);
    return () => window.removeEventListener(RENAME_EVENT, fn);
  }, [l.id]);
  const mates = useTeamHover(l.id, linkIds ?? '');
  const tool = l.waitingTool ?? '';
  const askTool = tool.startsWith('mcp__') ? toolName(tool) : tool.toLowerCase();
  const askWhat = l.waitingSummary ? (isFileTool(tool) ? midTrim(base(l.waitingSummary), 28) : l.waitingSummary) : '';
  const trust = on ? l.trust : [];
  const unsavedN = useUnsaved(l.id).length;
  const asking = l.status === 'waiting';
  const failed = l.status === 'error' && !!l.error;
  const bg = bgLive(l);
  const mark = markKind(l);
  const wf = l.workflow;
  // The second line says what the session is doing (S1/R1): an exception first (the ask, an error, an
  // overlap, hidden text), else working / waiting on its agents or workflow / done. A session is only done
  // when its turn and everything it started have finished.
  const doing = bg ? (
    <div className="rl-ex bg">
      <span className="ellipsis">{l.agents > 0 ? `Waiting on ${l.agents} ${l.agents === 1 ? 'agent' : 'agents'}${l.agentTypes.length ? ` · ${[...new Set(l.agentTypes)].join(', ')}` : ''}` : wf ? `Workflow · ${wf.phase ?? ''}` : `Waiting on ${l.shells} background ${l.shells === 1 ? 'shell' : 'shells'}`}</span>
    </div>
  ) : l.status === 'working' ? (
    <div className="rl-ex run"><span className="ellipsis">{l.now ?? (wf ? `Workflow · ${wf.phase}` : 'Working')}</span></div>
  ) : l.status === 'done' ? (
    <div className="rl-ex dn"><span className="ellipsis">{l.peek.editedN > 0 ? `Done · ${l.peek.editedN} ${l.peek.editedN === 1 ? 'file' : 'files'} changed` : l.gist ?? 'Done'}</span></div>
  ) : l.status === 'idle' ? (
    <div className="rl-ex"><span className="ellipsis">Idle</span></div>
  ) : null;
  const wfBar = wf && (l.status === 'working' || bg) ? (
    <div className="rl-wf" title={`${wf.phase}: ${wf.done}/${wf.total} agents${wf.failed ? ` · ${wf.failed} failed` : ''}`}>
      <span className="rl-wf-seg">
        {Array.from({ length: wf.phases }, (_, i) => <i key={i} className={i < wf.index - 1 ? 'd' : i === wf.index - 1 ? 'r' : ''} />)}
      </span>
      <span className="rl-wf-n">{wf.index}/{wf.phases}</span>
    </div>
  ) : null;
  const exception = asking ? (
    <div className="rl-ex need">
      <span className="ellipsis">
        {tool && l.waitingPlain ? <>Approve {askTool}{askWhat ? <> {'·'} {askWhat}</> : null}</> : tool === 'ExitPlanMode' ? 'A plan is ready for you' : tool === 'AskUserQuestion' ? `${engineLabel(l.engine ?? 'claude')} has a question` : l.now ?? 'Waiting for you'}
      </span>
      {l.waitingMore > 0 && <span className="rl-more">+{l.waitingMore}</span>}
    </div>
  ) : failed ? (
    <div className="rl-ex err">
      <span className="ellipsis">{l.error}</span>
      <button className="lane-act" onClick={(e) => { e.stopPropagation(); window.quill.retryLane(l.id); }}>Retry</button>
    </div>
  ) : l.conflicts.length > 0 ? (
    <div className="rl-ex warm">
      <button
        className="rl-warn ellipsis"
        title={other ? `Open ${other.name} beside` : undefined}
        onClick={(e) => {
          e.stopPropagation();
          if (other) beside(other.id);
        }}
      >
        Overlaps {other?.name ?? l.conflicts[0].lane}{l.conflicts.length > 1 ? ` +${l.conflicts.length - 1}` : ''}
      </button>
    </div>
  ) : trust.length > 0 ? (
    <div className="rl-ex warm">
      <button
        className="rl-warn ellipsis"
        onClick={(e) => {
          e.stopPropagation();
          openFile(l.id, trust[0].file);
        }}
      >
        Invisible text in {trust.length === 1 ? base(trust[0].file) : `${trust.length} files`}
      </button>
    </div>
  ) : doing;
  return (
    <div
      ref={row}
      className={`lane rl-row ${l.status}${bg ? ' bg' : ''}${on ? ' on' : ''}${shown && !on ? ' shown' : ''}${l.unread ? ' unread' : ''}${menu.openId ? ' menu' : ''}${l.color ? ' tabbed' : ''}${peek.isOpen ? ' peeking' : ''}${worker ? ' rl-worker' : ''}${mates.on ? ' rl-team-hi' : ''}${lineCls(line)}`}
      style={l.color ? ({ '--tab': l.color } as React.CSSProperties) : undefined}
      {...peek.bind}
      {...mates.bind}
      onMouseDown={(e) => {
        peek.close();
        if (e.button === 1) e.preventDefault();
      }}
      onAuxClick={(e) => {
        if (e.button !== 1) return;
        e.preventDefault();
        close(l.id);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        peek.close();
        menu.open(l.id, { x: e.clientX, y: e.clientY }, e.currentTarget);
      }}
      role="button"
      tabIndex={on ? 0 : -1}
      data-lane={l.id}
      aria-current={on ? 'true' : undefined}
      aria-label={`${l.name}, ${bg ? 'waiting on its agents' : STATE_WORD[l.status]}${l.unread ? ', unread' : ''}${l.pinned ? ', pinned' : ''}${index < 9 ? `, Ctrl ${index + 1}` : ''}`}
      aria-haspopup="dialog"
      // Alt click: beside the session you are in.
      onClick={(e) => (e.altKey ? beside(l.id) : open(l.id))}
      draggable={!editing}
      {...sessionDrag(l.id)}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (peek.key(e)) {
          e.preventDefault();
          e.stopPropagation();
        } else if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          open(l.id);
        } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          const cards = [...(e.currentTarget.closest('.lane-scroll')?.querySelectorAll<HTMLElement>('.lane') ?? [])];
          const next = cards[cards.indexOf(e.currentTarget) + (e.key === 'ArrowDown' ? 1 : -1)];
          next?.focus();
        } else if (e.key === 'Delete') {
          e.preventDefault();
          close(l.id);
        } else if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
          e.preventDefault();
          peek.close();
          const r = e.currentTarget.getBoundingClientRect();
          menu.open(l.id, { x: r.left + 48, y: r.top + 22 }, e.currentTarget);
        }
      }}
    >
      {menu.render(l, () => setEditing(true))}
      {!editing && !menu.openId && peek.render((done) => <PreviewCard l={l} index={index} home={home} onOpen={() => open(l.id)} onBeside={on || shown ? undefined : () => beside(l.id)} close={done} acct={acct} links={links} />)}
      <div className="lane-row">
        <StatusGlyph status={bg ? 'working' : l.status} bg={bg} />
        {/* After the glyph: styles.css hides .st-glyph:first-child in the rail. */}
        {!editing && <Swatch l={l} />}
        {editing ? (
          <input
            className="lane-rename"
            autoFocus
            defaultValue={l.name}
            aria-label="Session name"
            onClick={(e) => e.stopPropagation()}
            onBlur={(e) => {
              const v = e.currentTarget.value.trim();
              if (!cancelRename.current && v && v !== l.name) window.quill.renameLane(l.id, v);
              cancelRename.current = false;
              setEditing(false);
            }}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') e.currentTarget.blur();
              if (e.key === 'Escape') {
                cancelRename.current = true;
                e.currentTarget.blur();
              }
            }}
          />
        ) : (
          <span className="lane-name" onDoubleClick={() => setEditing(true)}>{rowText(l.name, l.swatch)}</span>
        )}
        {l.pinned && <PinMark />}
        {goalAt && <GoalMark status={goalAt} title={goal!} />}
        {links && <LinkMark role={linkRole} n={linkIds!.split(' ').length} tone={linkTone ?? 'still'} title={links} />}
        {engine && <span className="rl-eng" title={ENGINE_MARK[engine][1]}>{ENGINE_MARK[engine][0]}</span>}
        {l.crons?.length ? <CronMark crons={l.crons} /> : null}
        {unsavedN > 0 && <span className="lane-unsaved" title={`${unsavedN} ${unsavedN === 1 ? 'file' : 'files'} with unsaved edits in the preview`} aria-label={`${unsavedN} unsaved`} />}
        {l.following && <span className="rl-follow hf-label" title={l.following === 'idle' ? 'Idle in the terminal · following' : 'Live in the terminal · following'}>follow</span>}
        {l.ports.length > 0 && <span className="rl-port hf-lamp done" title={`Dev ${l.ports.length === 1 ? 'server' : 'servers'} ${l.ports.map((p) => `:${p.port}`).join(' ')}`} aria-label={`${l.ports.length} dev ${l.ports.length === 1 ? 'server' : 'servers'}`} />}
        <span className="rl-end">
          {mark === 'waiting' ? <Ico n="ask" className="rl-ask" /> : mark ? <StripWave kind={mark} /> : <span className="lane-time"><Since from={l.finishedAt} mode="agoShort" /></span>}
        </span>
        <span className="lane-slot">
          {!on && !shown && (
            <button
              className="lane-split"
              tabIndex={-1}
              aria-label={`Open ${l.name} beside`}
              title="Open beside the session you are in (Alt click)"
              onClick={(e) => {
                e.stopPropagation();
                beside(l.id);
              }}
            >
              <Ico n="split" size={11} />
            </button>
          )}
          <button
            className="lane-close"
            tabIndex={-1}
            aria-label={`Close ${l.name}`}
            title="Close session (Delete)"
            onClick={(e) => {
              e.stopPropagation();
              close(l.id);
            }}
          >
            {Icon.close(10)}
          </button>
        </span>
      </div>
      {exception}
      {wfBar}
    </div>
  );
});

const SORT_NOTE: Record<RailSort, string> = {
  manual: 'Your own order: drag a session to move it. Nothing moves by itself',
  recent: 'Working or waiting now first, then the last to start or finish',
  status: 'Needs you, working, stopped, finished (unread first), idle',
  name: 'By name',
};
/** Right-click on the rail: what it shows (details), the sort, fold every project, collapse it. */
function RailMenu({ at, details, view, allFolded, onFoldAll, onClose, strip }: { at: { x: number; y: number }; details: boolean; view: 'flat' | 'projects'; allFolded?: boolean; onFoldAll?: () => void; onClose: () => void; strip?: boolean }) {
  const auto = useRailAutoHide();
  const sort = useRailSort();
  const run = (f: () => void) => () => (f(), onClose());
  return (
    <RackMenu at={at} name="Sessions" lamp="var(--hf-silver)" label="Sessions rail" onClose={onClose}>
      {!strip && <MenuGroup label="Shows" />}
      {!strip && <MenuItem label="What each session is doing" checked={details} onClick={run(() => setRailFlag(RAIL_DETAILS_KEY, !details))} />}
      <MenuGroup label="View" />
      <MenuItem label="Flat: one list" checked={view === 'flat'} onClick={run(() => window.quill.railMode('flat'))} />
      <MenuItem label="Projects: grouped by your projects" checked={view === 'projects'} onClick={run(() => window.quill.railMode('projects'))} />
      <MenuGroup label="Sort" />
      {RAIL_SORTS.map((s) => (
        <MenuItem key={s.id} label={s.label} checked={sort === s.id} title={SORT_NOTE[s.id]} onClick={run(() => setRailSort(s.id))} />
      ))}
      <MenuGroup label="Rail" />
      <MenuItem label="Compact: hide until hovered" checked={auto} onClick={run(() => toggleRailAutoHide())} />
      {onFoldAll && view === 'projects' && <MenuItem icon="list" label={allFolded ? 'Show all projects' : 'Fold all projects'} onClick={run(onFoldAll)} />}
      <MenuItem icon={strip ? 'panel-left-expand' : 'panel-left-collapse'} label={strip ? 'Open the rail' : 'Collapse the rail'} keys="Ctrl Shift L" onClick={run(() => window.dispatchEvent(new Event(RAIL_TOGGLE_EVENT)))} />
    </RackMenu>
  );
}

/** A session dragged from the rail, the strip or a window's tabs. */
export const sessionDrag = (id: string) => ({
  onDragStart: (e: React.DragEvent) => {
    e.dataTransfer.setData('text/x-quill-session', id);
    e.dataTransfer.effectAllowed = 'move';
    draggedId = id;
    document.body.classList.add('dragging-session');
  },
  onDragEnd: endSessionDrag,
});
/** The drop calls it too: a tab that moved is gone from the page, and its dragend with it. */
export function endSessionDrag() {
  draggedId = '';
  document.body.classList.remove('dragging-session');
}

/** The project being dragged by its gutter, and its own type: never taken for a session by the panes or the rows. */
let draggedProject = '';
const PROJECT_DRAG = 'text/x-quill-project';
/** Above or below the middle of what the pointer is over. */
const lineAt = (e: React.DragEvent, el: Element): RowLine => {
  const r = el.getBoundingClientRect();
  return e.clientY > r.top + r.height / 2 ? 'below' : 'above';
};

/**
 * Dragging a session above or below another, in the rail or the strip: the row says where it lands, and the drop sets
 * the manual order (and its project, when that differs). A sorted list becomes your manual order as you see it, with
 * the one move. Only a line where it would stay (canDropBeside); without one the drop is the project's under it.
 */
function useRowDrop(L: LanesWire, view: 'flat' | 'projects', sort: RailSort, done?: () => void) {
  const [line, setLine] = useState<{ id: string; at: RowLine }>();
  // Manual takes over once the new order is here, so the list never shows the old one in between.
  const toManual = useRef(false);
  useEffect(() => {
    if (!toManual.current) return;
    toManual.current = false;
    setRailSort('manual');
  }, [L.lanes]);
  useEffect(() => {
    const end = () => setLine(undefined);
    document.addEventListener('dragend', end);
    return () => document.removeEventListener('dragend', end);
  }, []);
  const bind = {
    onDragOver: (e: React.DragEvent) => {
      if (!e.dataTransfer.types.includes('text/x-quill-session')) return;
      const row = (e.target as HTMLElement).closest<HTMLElement>('[data-lane]');
      const id = row?.dataset.lane;
      if (!row || !id || !canDropBeside(L.lanes, draggedId, id, view === 'projects')) return line && setLine(undefined);
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      const at = lineAt(e, row);
      if (line?.id !== id || line.at !== at) setLine({ id, at });
    },
    onDragLeave: (e: React.DragEvent) => !e.currentTarget.contains(e.relatedTarget as Node) && setLine(undefined),
    // Before the project under it takes the drop.
    onDropCapture: (e: React.DragEvent) => {
      const id = e.dataTransfer.getData('text/x-quill-session');
      const l = L.lanes.find((x) => x.id === id);
      const to = line && L.lanes.find((x) => x.id === line.id);
      if (!line || !l || !to) return;
      e.preventDefault();
      e.stopPropagation();
      setLine(undefined);
      done?.();
      const now = L.lanes.map((x) => x.id);
      const next = movedBeside(sort === 'manual' ? now : railOrder(L.lanes, L.userProjects, view, sort).map((x) => x.id), id, to.id, line.at === 'below');
      if (view === 'projects' && l.projectId !== to.projectId) window.quill.laneProject(id, to.projectId ?? '');
      if (sort !== 'manual') {
        if (next.join() === now.join()) setRailSort('manual');
        else toManual.current = true;
      }
      window.quill.laneOrder(next);
    },
  };
  return { bind, on: !!line, lineOf: (id: string) => (line?.id === id ? line.at : undefined) };
}

type StateFilter = 'all' | 'waiting' | 'working' | 'error';
const STATE_PILLS: [StateFilter, string][] = [['all', 'All'], ['waiting', 'Needs you'], ['working', 'Working'], ['error', 'Errors']];

/** Open a project's menu in the rail ({ id, x, y }): after New project, and from the start screen. */
export const PROJECT_MENU_EVENT = 'quill:projectMenu';
/** Ctrl P (or the strip, which expands first): focus the rail's filter box. */
export const RAIL_FILTER_EVENT = 'quill:railFilter';
/** Project groups folded in the rail, by folder (remembered per machine). */
const RAIL_FOLDS_KEY = 'quill.railFolds';

/** At its top, a list ends on a whole row: one cut by the foot looks covered. Observes the parent, as the margin resizes the list. */
function useWholeRows(list: React.RefObject<HTMLDivElement | null>, key: string) {
  useLayoutEffect(() => {
    const el = list.current;
    const box = el?.parentElement;
    if (!el || !box) return;
    const fit = () => {
      el.style.marginBottom = '';
      const room = el.clientHeight;
      if (el.scrollHeight <= room) return;
      const at = el.getBoundingClientRect();
      const zoom = at.height / el.offsetHeight || 1;
      const ends = [...el.querySelectorAll('[data-lane]')].map((r) => (r.getBoundingClientRect().bottom - at.top) / zoom + el.scrollTop).filter((y) => y <= room);
      if (ends.length) el.style.marginBottom = `${Math.floor(room - Math.max(...ends))}px`;
    };
    let resized = false;
    const watch = new ResizeObserver(() => {
      fit();
      // Not on the first call: a new key must not undo your scrolling.
      if (resized) el.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' });
      resized = true;
    });
    watch.observe(box);
    return () => watch.disconnect();
  }, [key]);
}

const RailSessions = React.memo(function RailSessions({
  L,
  home,
  open,
  beside,
  close,
  openFile,
}: {
  L: LanesWire;
  home?: string;
  open: (id: string) => void;
  beside: (id: string) => void;
  close: (id: string) => void;
  openFile: (laneId: string, file: string) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const filterBox = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [pmenu, setPmenu] = useState<ProjectMenuAt>();
  // A folded project's sessions on hover (2026-12-11): a flyout beside the rail, a click opens one.
  const [fly, setFly] = useState<{ key: string; top: number; left: number } | null>(null);
  const flyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const flyOpen = (key: string, el: HTMLElement) => {
    clearTimeout(flyTimer.current);
    flyTimer.current = setTimeout(() => {
      const r = el.getBoundingClientRect();
      setFly({ key, top: r.top, left: r.right + 6 });
    }, 220);
  };
  const flyClose = () => {
    clearTimeout(flyTimer.current);
    flyTimer.current = setTimeout(() => setFly(null), 160);
  };
  const flyKeep = () => clearTimeout(flyTimer.current);
  const [folds, setFolds] = useState<string[]>(() => {
    try {
      const v = JSON.parse(store.get(RAIL_FOLDS_KEY, '[]'));
      return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
    } catch {
      return [];
    }
  });
  const setFold = (key: string, folded: boolean) =>
    setFolds((f) => {
      const next = folded ? [...new Set([...f, key])] : f.filter((x) => x !== key);
      store.set(RAIL_FOLDS_KEY, JSON.stringify(next));
      return next;
    });
  const view = L.railMode ?? 'projects';
  const sort = useRailSort();
  const groups = useMemo(() => railGroups(L.lanes, L.userProjects, view, sort), [L.lanes, L.userProjects, view, sort]);
  const projectIds = useMemo(() => (L.userProjects ?? []).map((p) => p.id), [L.userProjects]);
  // A session dragged onto a project (or Unsorted) moves there; the pane drop targets take the same drag.
  const [dropKey, setDropKey] = useState<string>();
  const rows = useRowDrop(L, view, sort, () => setDropKey(undefined));
  // A project dragged by its gutter above or below another.
  const [projLine, setProjLine] = useState<{ key: string; at: RowLine }>();
  useEffect(() => {
    const end = () => (setProjLine(undefined), setDropKey(undefined));
    document.addEventListener('dragend', end);
    return () => document.removeEventListener('dragend', end);
  }, []);
  const dropOn = (g: RailGroup) => ({
    onDragOver: (e: React.DragEvent) => {
      if (e.dataTransfer.types.includes(PROJECT_DRAG)) {
        if (!g.project || g.key === draggedProject) return projLine && setProjLine(undefined);
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        const at = lineAt(e, e.currentTarget);
        if (projLine?.key !== g.key || projLine.at !== at) setProjLine({ key: g.key, at });
        return;
      }
      if (!e.dataTransfer.types.includes('text/x-quill-session')) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      if (dropKey !== g.key) setDropKey(g.key);
    },
    onDragLeave: (e: React.DragEvent) => !e.currentTarget.contains(e.relatedTarget as Node) && (setDropKey(undefined), setProjLine(undefined)),
    onDrop: (e: React.DragEvent) => {
      const proj = e.dataTransfer.getData(PROJECT_DRAG);
      if (proj) {
        e.preventDefault();
        setProjLine(undefined);
        if (g.project && proj !== g.key) window.quill.projectOrder(movedBeside(projectIds, proj, g.key, lineAt(e, e.currentTarget) === 'below'));
        return;
      }
      const id = e.dataTransfer.getData('text/x-quill-session');
      setDropKey(undefined);
      if (!id) return;
      e.preventDefault();
      window.quill.laneProject(id, g.project?.id ?? '');
    },
  });
  useEffect(() => {
    const on = (e: Event) => {
      const id = (e as CustomEvent<{ id: string; x?: number; y?: number }>).detail.id;
      // Beside the project's unit (a new one is scrolled into view), or at the rail's top while it is not drawn yet.
      const el = scroller.current?.querySelector<HTMLElement>(`[data-project="${id}"]`);
      el?.scrollIntoView({ block: 'nearest' });
      const r = el?.getBoundingClientRect();
      const d = { id, x: (e as CustomEvent<{ x?: number }>).detail.x ?? (r ? r.left + 40 : 60), y: (e as CustomEvent<{ y?: number }>).detail.y ?? (r ? r.top + 10 : 120) };
      const list = L.userProjects ?? [];
      const index = list.findIndex((p) => p.id === d.id);
      if (index >= 0) setPmenu({ project: list[index], index, count: list.length, x: d.x, y: d.y });
      else pendingMenu.current = d;
    };
    window.addEventListener(PROJECT_MENU_EVENT, on);
    return () => window.removeEventListener(PROJECT_MENU_EVENT, on);
  }, [L.userProjects]);
  // A project made a moment ago reaches the wire after its menu was asked for: open it when it lands.
  const pendingMenu = useRef<{ id: string; x: number; y: number }>(undefined);
  useEffect(() => {
    const d = pendingMenu.current;
    const list = L.userProjects ?? [];
    const index = d ? list.findIndex((p) => p.id === d.id) : -1;
    if (d && index >= 0) {
      pendingMenu.current = undefined;
      setPmenu({ project: list[index], index, count: list.length, x: d.x, y: d.y });
    }
  }, [L.userProjects]);
  // The open project menu follows the wire (a colour or folder change shows at once).
  const shownMenu = pmenu && (() => {
    const list = L.userProjects ?? [];
    const index = list.findIndex((p) => p.id === pmenu.project.id);
    return index < 0 ? undefined : { ...pmenu, project: list[index], index, count: list.length };
  })();
  const order = useMemo(() => groups.flatMap((g) => g.lanes.map((l) => l.id)), [groups]);
  // Whatever brought a session into focus (Ctrl 1-9, Ctrl J, a new session) unfolds its group and puts its row on screen.
  useEffect(() => {
    const g = groups.find((x) => x.lanes.some((l) => l.id === L.focused));
    if (g && folds.includes(g.key)) setFold(g.key, false);
    requestAnimationFrame(() => scroller.current?.querySelector<HTMLElement>(`[data-lane="${L.focused}"]`)?.scrollIntoView({ block: 'nearest' }));
  }, [L.focused, L.lanes.length]);
  // The filter bar is hidden until Ctrl P (2026-12-10: the rail without a search bar); it stays while it has text.
  const [filterOn, setFilterOn] = useState(false);
  useEffect(() => {
    const fn = () => {
      setFilterOn(true);
      requestAnimationFrame(() => {
        filterBox.current?.focus();
        filterBox.current?.select();
      });
    };
    window.addEventListener(RAIL_FILTER_EVENT, fn);
    return () => window.removeEventListener(RAIL_FILTER_EVENT, fn);
  }, []);
  const q = query.trim().toLowerCase();
  const [only, setOnly] = useState<StateFilter>('all');
  const filtering = !!q || only !== 'all';
  const hit = (l: LaneSummary) => (only === 'all' || shownStatus(l) === only) && (!q || l.name.toLowerCase().includes(q) || base(l.root).toLowerCase().includes(q) || (l.branch ?? '').toLowerCase().includes(q));
  const matches = filtering ? groups.flatMap((g) => g.lanes.filter(hit)) : [];
  // Each account's card line (name, colour, 5-hour %), rebuilt only when those change, so the memoised cards keep still.
  const allAccts = limitAccounts(L);
  const acctKey = JSON.stringify([allAccts, Object.fromEntries(allAccts.map((a) => [a.id, L.limitsByAccount[a.id]?.five_hour]))]);
  const accts = useMemo(() => Object.fromEntries(allAccts.map((a) => [a.id, peekAcct(L, a.id)])) as Record<string, PeekAcct | undefined>, [acctKey]);
  const mode = useRailMode();
  const [railMenu, setRailMenu] = useState<{ x: number; y: number }>();
  const goals = useMemo(() => goalsByLead(L), [L.goals]);
  const links = useMemo(() => new Map(L.lanes.flatMap((l) => { const i = linkInfo(L.lanes, l.id); return i ? [[l.id, i] as const] : []; })), [L.lanes]);
  const engines = new Set(L.lanes.map((l) => l.engine ?? 'claude')).size > 1;
  const allFolded = groups.length > 0 && groups.every((g) => folds.includes(g.key));
  const counts = stateCounts(L.lanes);
  useWholeRows(scroller, `${view}${mode.details}${filterOn}${folds.join()}|${groups.map((g) => g.key + g.lanes.map((l) => `${l.id}${hit(l)}${l.status}`).join()).join()}`);
  // Right-click on the rail (not on a session or a project, which have their own menus): its mode.
  const railMenuAt = (e: React.MouseEvent) => {
    if (e.defaultPrevented) return;
    e.preventDefault();
    setRailMenu({ x: e.clientX, y: e.clientY });
  };
  useEffect(() => {
    const on = (e: Event) => setRailMenu((e as CustomEvent<{ x: number; y: number }>).detail);
    window.addEventListener(RAIL_MENU_EVENT, on);
    return () => window.removeEventListener(RAIL_MENU_EVENT, on);
  }, []);
  return (
    <>
      {railMenu && (
        <RailMenu
          at={railMenu}
          details={mode.details}
          view={view}
          allFolded={allFolded}
          onFoldAll={() => {
            setFolds(() => {
              const next = allFolded ? [] : groups.map((g) => g.key);
              store.set(RAIL_FOLDS_KEY, JSON.stringify(next));
              return next;
            });
          }}
          onClose={() => setRailMenu(undefined)}
        />
      )}
      <div className="rail-head rl-head" onContextMenu={railMenuAt}>
        <span className="rl-title">Sessions</span>
        <span className="rl-ugrow" />
        {/* Not your own order: say which, so it is plain why the list moves. */}
        {sort !== 'manual' && (
          <button
            className="rl-sort"
            title={`Sorted: ${SORT_NOTE[sort].toLowerCase()}. Click to change it`}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setRailMenu({ x: r.left, y: r.bottom + 4 });
            }}
          >
            {RAIL_SORTS.find((s) => s.id === sort)?.short}
          </button>
        )}
        <button className="rl-find" aria-label="Filter sessions" title="Filter sessions by name or state (Ctrl P)" onClick={() => window.dispatchEvent(new Event(RAIL_FILTER_EVENT))}>
          <Ico n="search" size={12} />
        </button>
        <span className="seg rl-view" role="radiogroup" aria-label="Session list view">
          {(['flat', 'projects'] as const).map((v) => (
            <button key={v} role="radio" aria-checked={view === v} aria-label={v === 'flat' ? 'Flat' : 'Projects'} className={view === v ? 'on' : undefined} title={v === 'flat' ? 'One list of every open session' : 'Grouped by your projects, then Unsorted'} onClick={() => view !== v && window.quill.railMode(v)}>
              <Ico n={v === 'flat' ? 'list' : 'folder'} />
            </button>
          ))}
        </span>
      </div>
      {(filterOn || filtering || query) && (
      <div
        className="rl-find-box"
        // Leaving the box closes it, unless it is filtering; a pill keeps the keyboard in the field.
        onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && !filtering && setFilterOn(false)}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return;
          e.preventDefault();
          e.stopPropagation();
          if (query) setQuery('');
          else if (only !== 'all') setOnly('all');
          else setFilterOn(false);
        }}
      >
      <label className="rl-filter">
        <Ico n="search" />
        <input
          ref={filterBox}
          aria-label="Filter sessions"
          placeholder="Filter sessions"
          value={query}
          onChange={(e) => setQuery(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') return; // the box's: text, then state, then close
            e.stopPropagation();
            if (e.key === 'Enter' && matches[0]) {
              e.preventDefault();
              open(matches[0].id);
              setQuery('');
            } else if (e.key === 'ArrowDown') {
              e.preventDefault();
              scroller.current?.querySelector<HTMLElement>('.lane')?.focus();
            }
          }}
        />
        <span className="rl-kbd">Ctrl P</span>
      </label>
      <div className="rl-pills" role="group" aria-label="Show only">
        {STATE_PILLS.map(([id, word]) => {
          const n = id === 'all' ? L.lanes.length : counts[id];
          return (
            <button key={id} className={`rl-pill ${id}${only === id ? ' on' : ''}`} aria-pressed={only === id} disabled={!n && only !== id} onMouseDown={(e) => e.preventDefault()} onClick={() => setOnly(only === id ? 'all' : id)}>
              {word}
              <b>{n}</b>
            </button>
          );
        })}
      </div>
      </div>
      )}
      {shownMenu && <ProjectMenu at={shownMenu} gh={L.github} order={projectIds} onClose={() => setPmenu(undefined)} />}
      {fly &&
        (() => {
          const g = groups.find((x) => x.key === fly.key);
          if (!g || !folds.includes(g.key)) return null;
          const top = Math.min(fly.top, window.innerHeight - 40 - g.lanes.length * 34);
          return createPortal(
            <div className="rl-fly" style={{ top: Math.max(8, top), left: fly.left }} onMouseEnter={flyKeep} onMouseLeave={flyClose} role="menu" aria-label={`${g.name} sessions`}>
              <div className="rl-fly-head" aria-hidden="true">{g.name}</div>
              {g.lanes.map((l) => (
                <button
                  key={l.id}
                  role="menuitem"
                  className={`rl-fly-row${l.id === L.focused ? ' on' : ''}`}
                  onClick={() => {
                    setFly(null);
                    open(l.id);
                  }}
                >
                  <StripWave kind={railKind(l)} cells={5} />
                  <span className="rl-fly-name">{l.name}</span>
                  {l.status === 'waiting' && <span className="rl-fly-need">needs you</span>}
                </button>
              ))}
            </div>,
            document.body,
          );
        })()}
      <div className={`lane-scroll rl-scroll${mode.details ? ' rl-details' : ' rl-compact'}`} ref={scroller} onContextMenu={railMenuAt} {...rows.bind}>
        {groups.map((g) => {
          const lanes = filtering ? g.lanes.filter(hit) : g.lanes;
          const workers = workerRows(lanes);
          const cards = lanes.map((l) => (
            <LaneCard
              key={l.id}
              l={l}
              on={l.id === L.focused}
              shown={L.visible.includes(l.id)}
              other={l.conflicts[0] ? L.lanes.find((x) => x.id === l.conflicts[0].id) : undefined}
              index={order.indexOf(l.id)}
              open={open}
              beside={beside}
              close={close}
              openFile={openFile}
              home={home}
              acct={accts[l.accountId]}
              links={links.get(l.id)?.title}
              linkIds={links.get(l.id)?.ids.join(' ')}
              linkTone={links.get(l.id)?.tone}
              linkRole={links.get(l.id)?.role}
              goal={goals.has(l.id) ? goalTitle(goals.get(l.id)!) : undefined}
              goalAt={goals.get(l.id)?.status}
              worker={workers.has(l.id)}
              engine={engines ? l.engine ?? 'claude' : undefined}
              line={rows.lineOf(l.id)}
            />
          ));
          // Flat: the open sessions in one list, no project chrome.
          if (g.flat) return <div key="flat" className="rl-well rl-flat">{cards}</div>;
          if (filtering && !lanes.length) return null;
          const folded = !filtering && folds.includes(g.key);
          const c = stateCounts(g.lanes);
          const gname = g.name;
          const color = g.project?.color;
          const menuAt = (e: React.MouseEvent) => {
            if (!g.project) return;
            e.preventDefault();
            const list = L.userProjects ?? [];
            setPmenu({ project: g.project, index: list.findIndex((p) => p.id === g.project!.id), count: list.length, x: e.clientX, y: e.clientY });
          };
          const where = g.project?.folders[0];
          const foldNote = !g.lanes.length ? 'no sessions' : c.waiting ? `${c.waiting} need${c.waiting === 1 ? 's' : ''} you` : c.error ? `${c.error} stopped` : c.working ? `${c.working} working` : `${g.lanes.length} ${g.lanes.every((l) => l.status === 'idle') ? 'idle' : g.lanes.length === 1 ? 'session' : 'sessions'}`;
          return (
            // A project, stacked like Details' sections (2026-12-09): its name up a side gutter in its colour with its most
            // urgent lamp on top, its sessions beside it; folded, one line (lamp, name, what matters). Sessions dropped on
            // it move into it.
            <section
              key={g.key || 'none'}
              data-project={g.key}
              className={`rl-group rl-unit${folded ? ' folded' : ''}${g.blank ? ' quick' : ''}${color ? ' tinted' : ''}${dropKey === g.key && !rows.on ? ' rl-drop' : ''}${projLine?.key === g.key ? lineCls(projLine.at) : ''}`}
              style={color ? ({ '--proj': color } as React.CSSProperties) : undefined}
              aria-label={gname}
              onContextMenu={menuAt}
              onMouseEnter={folded && g.lanes.length ? (e) => flyOpen(g.key, e.currentTarget) : undefined}
              onMouseLeave={folded ? flyClose : undefined}
              {...dropOn(g)}
            >
              <button
                className="rl-ugut"
                aria-expanded={!folded}
                aria-label={folded ? `Show ${gname}` : `Fold ${gname}`}
                title={`${folded ? `${foldNote} · click to show its sessions` : 'Click to fold to one line'}${g.project ? ', drag to move the project' : ''}`}
                draggable={!!g.project}
                onDragStart={(e) => {
                  e.dataTransfer.setData(PROJECT_DRAG, g.key);
                  e.dataTransfer.effectAllowed = 'move';
                  draggedProject = g.key;
                  setFly(null);
                }}
                onDragEnd={() => (draggedProject = '')}
                onClick={() => setFold(g.key, !folded)}
              >
                <span className={`hf-lamp ${c.waiting ? 'waiting' : c.error ? 'error' : c.working ? 'working' : c.done ? 'done' : 'idle'}`} aria-hidden="true" />
                <span className="rl-uvt">{gname}</span>
              </button>
              <div className="rl-ubody">
                <div className="rl-uhead">
                  <button className="rl-ufold" aria-expanded={!folded} aria-label={folded ? `Show ${gname}` : `Fold ${gname}`} title={folded ? 'Show its sessions' : 'Fold it to one line'} onClick={() => setFold(g.key, !folded)}>
                    <Ico n={folded ? 'chevron-right' : 'chevron-down'} />
                  </button>
                  <button
                    className="rl-uname"
                    title={g.blank ? 'Sessions in no project: drag one onto a project to move it' : `${g.project?.notes ? `${g.project.notes}\n` : ''}${where ?? 'No folder'}\nClick for name, note, folders and colour`}
                    onClick={(e) => (g.project ? menuAt(e) : setFold(g.key, !folded))}
                  >
                    {gname}
                  </button>
                  {g.project?.notes && <span className="rl-unotes" title={g.project.notes} aria-label="Has a note">·</span>}
                  <span className="rl-ugrow" />
                  {folded ? <span className={`rl-unote${c.waiting ? ' need' : ''}`}>{foldNote}</span> : <span className="rl-ucount">{g.lanes.length || ''}</span>}
                  <button
                    className="rl-ukey"
                    title={g.project ? `New session in ${gname}${where ? ` (${where})` : ''}` : 'New session'}
                    aria-label={g.project ? `New session in ${gname}` : 'New session'}
                    onClick={() => (g.project ? window.quill.newLaneInProject(g.project.id) : window.quill.newLane())}
                  >
                    +
                  </button>
                </div>
                {!folded && (lanes.length ? <div className="rl-well">{cards}</div> : <div className="rl-uempty">Drop a session here, or + to start one</div>)}
              </div>
            </section>
          );
        })}
        {filtering && !matches.length && <div className="rl-none">No session matches</div>}
        {!filtering && view === 'projects' && (
          <button className="rl-newproj rl-rkey" onClick={openNewProject} title="A project of yours: a name, and any folders you like">
            + New project
          </button>
        )}
      </div>
    </>
  );
});

type RailKeys = {
  onAccounts: () => void;
  /** Panes on screen. */
  windows: number;
  onWindows: (n: number) => void;
};
const LAYOUT_LINES = ['', 'M8 3.692V12.308', 'M8 3.692V12.308M8 8H13.538', 'M8 3.692V12.308M2.462 8H13.538'];
const LayoutMark = ({ n }: { n: number }) => (
  <svg width={13} height={13} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.2308} aria-hidden="true">
    <rect x="1.846" y="3.077" width="12.308" height="9.846" />
    <path d={LAYOUT_LINES[n - 1]} />
  </svg>
);

/** A layout or a resize can swap the open rail and the strip: the key that had focus, by its place, for the new RailNav. */
let navFocus = -1;

/** The rail foot's list (ADR 0042). Menu keeps focus where it was, so the Edit menu acts on that field. */
function RailNav({ onAccounts, windows, onWindows, sessions }: RailKeys & { sessions: number }) {
  const [at, setAt] = useState<{ x: number; y: number }>();
  // RackMenu closes on this same press, before the key hears it: without the time, the click would open it again.
  const closedAt = useRef(0);
  const wasOpen = useRef(false);
  const key = useRef<HTMLButtonElement>(null);
  const nav = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const keys = [...(nav.current?.children ?? [])] as HTMLElement[];
    keys[navFocus]?.focus({ preventScroll: true });
    navFocus = -1;
    return () => void (navFocus = keys.indexOf(document.activeElement as HTMLElement));
  }, []);
  const close = () => {
    closedAt.current = performance.now();
    setAt(undefined);
    key.current?.focus({ preventScroll: true });
  };
  return (
    <div className="rl-nav" ref={nav}>
      <button
        ref={key}
        aria-label="Layout"
        aria-haspopup="menu"
        aria-expanded={!!at}
        title="Layout: how many windows to show"
        onPointerDown={() => (wasOpen.current = performance.now() - closedAt.current < 50)}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          if (!wasOpen.current) setAt({ x: r.right + 10, y: r.top - 40 });
          wasOpen.current = false;
        }}
      >
        <LayoutMark n={Math.max(1, windows)} />
        <span className="rl-word">Layout</span>
      </button>
      <button aria-label="Commands" title="Commands: find and run any menu command, or go to a session (Ctrl K)" onMouseDown={(e) => e.preventDefault()} onClick={() => window.dispatchEvent(new Event(OPEN_PALETTE))}>
        <Ico n="command" />
        <span className="rl-word">Commands</span>
      </button>
      <button aria-label="Settings" title="Settings: accounts, appearance, chat (Ctrl ,)" onClick={onAccounts}>
        <Ico n="settings" />
        <span className="rl-word">Settings</span>
      </button>
      <button className="rl-menu" aria-label="Menu" aria-haspopup="menu" title="Menu: every action, with its shortcut (tap Alt)" onMouseDown={(e) => e.preventDefault()} onClick={() => window.dispatchEvent(new Event(OPEN_MENUS))}>
        <Ico n="menu" />
        <span className="rl-word">Menu</span>
      </button>
      {at && (
        <RackMenu at={at} name="Windows" label="Layout" row onClose={close}>
          <div className="rl-layout">
            {[1, 2, 3, 4].map((n) => (
              <button
                key={n}
                role="menuitemradio"
                aria-checked={windows === n}
                aria-label={`${n} ${n === 1 ? 'window' : 'windows'}`}
                disabled={n > sessions}
                title={n > sessions ? 'Open another session first' : `Show ${n} ${n === 1 ? 'window' : 'windows'}`}
                onClick={() => (close(), onWindows(n))}
              >
                <LayoutMark n={n} />
                {n}
              </button>
            ))}
          </div>
        </RackMenu>
      )}
    </div>
  );
}

/** Share of the rail the file tree takes at its foot (remembered); 2/5 unless you drag it. */
const RAIL_FILES_KEY = 'quill.railFilesShare';

type RailProps = React.ComponentProps<typeof RailSessions> & RailKeys & {
  files?: React.ReactNode;
  filesRow: { name: string; changed: number; edited: string[]; laneId: string; open: boolean; toggle: () => void };
  onToggle: () => void;
  /** The next session that needs you and is not on screen, and how many more wait. */
  needsId?: string;
  needsName?: string;
  needsMore: number;
  onNeeds: (id: string) => void;
};
/** The open rail. Deliberate: see docs/decisions/0020-rail-strip-and-details-column.md and 0042. */
// Memoised: App passes stable callbacks, a memoised files node and filesRow, so only L (a lanes push) re-renders it.
export const Rail = React.memo(function Rail({ files, filesRow, onToggle, needsId, needsName, needsMore, onNeeds, onAccounts, windows, onWindows, ...p }: RailProps) {
  const nav = useRef<HTMLElement>(null);
  const [share, setShare] = useState(() => {
    const v = Number(store.get(RAIL_FILES_KEY, '0.4'));
    return Number.isFinite(v) ? Math.min(0.8, Math.max(0.15, v)) : 0.4;
  });
  const drag = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = nav.current;
    if (!el || e.button !== 0) return;
    e.preventDefault();
    const bar = e.currentTarget;
    bar.setPointerCapture(e.pointerId);
    const r = el.getBoundingClientRect();
    let last = share;
    const move = (ev: PointerEvent) => {
      last = Math.min(0.8, Math.max(0.15, (r.bottom - ev.clientY) / r.height));
      setShare(last);
    };
    const up = () => {
      bar.removeEventListener('pointermove', move);
      bar.removeEventListener('pointerup', up);
      bar.removeEventListener('pointercancel', up);
      store.set(RAIL_FILES_KEY, String(Math.round(last * 1000) / 1000));
    };
    bar.addEventListener('pointermove', move);
    bar.addEventListener('pointerup', up);
    bar.addEventListener('pointercancel', up);
  };
  return (
    <nav
      className="rail"
      aria-label="Sessions"
      ref={nav}
      style={files ? ({ '--rail-files': share } as React.CSSProperties) : undefined}
      onContextMenu={(e) => {
        // Anywhere on the rail without its own menu (the foot, the gaps): the rail's menu.
        if (e.defaultPrevented || (e.target as HTMLElement).closest('input, textarea')) return;
        e.preventDefault();
        window.dispatchEvent(new CustomEvent(RAIL_MENU_EVENT, { detail: { x: e.clientX, y: e.clientY } }));
      }}
    >
      <UsageTable L={p.L} onOpen={onAccounts} onToggle={onToggle} />
      <button className="rl-new" onClick={() => window.quill.newLane()} title="New session (Ctrl Shift N)">
        <Ico n="plus" />
        New session
      </button>
      {needsId && (
        <button className="needs-btn" onClick={() => onNeeds(needsId)} title={`Go to the next session that needs you (Ctrl J)${needsMore ? `: ${needsMore + 1} are waiting` : ''}`}>
          <Ico n="ask" />
          <span className="ellipsis">{needsName}</span>
          {needsMore > 0 && <span className="mbar-more">+{needsMore}</span>}
        </button>
      )}
      {/* The files keep to their share at the foot (2/5 by default); the sessions have the rest, even when short. */}
      <div className={`rail-sessions${files ? ' with-files' : ''}`}>
        <RailSessions {...p} />
      </div>
      {files && (
        <>
          <div className="rail-files-divider" role="separator" aria-orientation="horizontal" aria-label="Resize the file tree" title="Drag to resize (Ctrl Shift E hides the files)" onPointerDown={drag} />
          {files}
        </>
      )}
      <div className="rail-foot rl-foot">
        <div className="rl-tools">
          <button className={`pk-k rl-key${filesRow.open ? ' on' : ''}`} tabIndex={-1} aria-expanded={filesRow.open} onClick={filesRow.toggle} title={`${filesRow.open ? 'Hide' : 'Show'} all files of ${filesRow.name || 'the project'} (Ctrl Shift E)`}>
            <span className="rl-key-top">{Icon.folder(12)}</span>
            <span className="pk-g">Files</span>
          </button>
          <ServersKey lanes={p.L.lanes} />
          <TeamKey lanes={p.L.lanes} />
        </div>
        <RailNav onAccounts={onAccounts} windows={windows} onWindows={onWindows} sessions={p.L.lanes.length} />
      </div>
    </nav>
  );
});

/**
 * The rail as an 84px strip (window under STRIP_BELOW, or two panes). Same order, drags (panes, reorder) and Alt click as the full rail (ADR 0004, 0020).
 */
export const RailStrip = React.memo(function RailStrip({ L, open, beside, onNext, close, filesOpen, onFiles, onToggle, home, onAccounts, windows, onWindows }: RailKeys & {
  L: LanesWire;
  home?: string;
  open: (id: string) => void;
  beside: (id: string) => void;
  /** The next session that needs you (Ctrl J). */
  onNext: () => void;
  close: (id: string) => void;
  filesOpen: boolean;
  onFiles: () => void;
  onToggle: () => void;
}) {
  const menu = useSessionMenu();
  // No card to rename in: the session comes into its pane, whose title takes the rename.
  const rename = (l: LaneSummary) => {
    open(l.id);
    setTimeout(() => window.dispatchEvent(new CustomEvent(RENAME_EVENT, { detail: l.id })), 60);
  };
  const view = L.railMode ?? 'projects';
  const sort = useRailSort();
  const lanes = useMemo(() => railOrder(L.lanes, L.userProjects, view, sort), [L.lanes, L.userProjects, view, sort]);
  const list = useRef<HTMLDivElement>(null);
  useWholeRows(list, `${lanes.length}`);
  const rows = useRowDrop(L, view, sort);
  const waiting = stateCounts(L.lanes).waiting;
  const [stripMenu, setStripMenu] = useState<{ x: number; y: number }>();
  return (
    <nav
      className="rail rail-strip sw-strip"
      aria-label="Sessions"
      onContextMenu={(e) => {
        if (e.defaultPrevented) return;
        e.preventDefault();
        setStripMenu({ x: e.clientX, y: e.clientY });
      }}
    >
      {stripMenu && <RailMenu at={stripMenu} details={false} view={view} strip onClose={() => setStripMenu(undefined)} />}
      <UsageTable L={L} onOpen={onAccounts} onToggle={onToggle} strip />
      <button className="rl-new" aria-label="New session" title="New session (Ctrl Shift N)" onClick={() => window.quill.newLane()}>
        <Ico n="plus" />
      </button>
      {waiting > 0 && (
        <button className="sw-wait" aria-label={`${waiting} need you`} title={`${waiting} ${waiting === 1 ? 'session needs' : 'sessions need'} you: go to the next (Ctrl J)`} onClick={onNext}>
          <Ico n="ask" />
          <span className="sw-badge">{waiting}</span>
        </button>
      )}
      <div className="sw-sessions">
        <div className="strip-list" ref={list} {...rows.bind}>
          {lanes.map((l, i) => (
            <StripItem key={l.id} l={l} index={i} L={L} home={home} open={open} beside={beside} line={rows.lineOf(l.id)} close={close} menuOpen={menu.openId === l.id} onMenu={menu.open} />
          ))}
        </div>
      </div>
      <div className="sw-foot">
        <button className={`strip-btn strip-files${filesOpen ? ' on' : ''}`} aria-pressed={filesOpen} aria-label="Files" title="Files (Ctrl Shift E)" onClick={onFiles}>
          {Icon.folder(14)}
        </button>
        <ServersKey lanes={L.lanes} strip />
        <TeamKey lanes={L.lanes} strip />
        <RailNav onAccounts={onAccounts} windows={windows} onWindows={onWindows} sessions={L.lanes.length} />
      </div>
      {menu.render(L.lanes.find((x) => x.id === menu.openId), rename)}
    </nav>
  );
});

function StripItem({ l, index, L, home, open, beside, line, close, menuOpen, onMenu }: {
  l: LaneSummary;
  index: number;
  L: LanesWire;
  home?: string;
  open: (id: string) => void;
  beside: (id: string) => void;
  line?: RowLine;
  close: (id: string) => void;
  menuOpen: boolean;
  onMenu: (id: string, at: { x: number; y: number }, from: HTMLElement | null) => void;
}) {
  const peek = usePeek(`strip-${index}`);
  const on = l.id === L.focused;
  const shown = L.visible.includes(l.id);
  const warn = l.conflicts.length > 0 || l.trust.length > 0;
  const link = linkInfo(L.lanes, l.id);
  const mark = markKind(l);
  const letters = stripLabel(l.name);
  const goal = L.goals?.find((g) => g.leadId === l.id);
  const mates = useTeamHover(l.id, link?.ids.join(' ') ?? '');
  return (
    <>
      <button
        className={`strip-item rl-sg sw-row ${l.status}${on ? ' on' : ''}${shown && !on ? ' shown' : ''}${l.unread ? ' unread' : ''}${menuOpen ? ' menu' : ''}${l.color ? ' tabbed' : ''}${peek.isOpen ? ' peeking' : ''}${mates.on ? ' rl-team-hi' : ''}${mark ? ` rl-is-${mark}` : ''}${lineCls(line)}`}
        style={l.color ? ({ '--tab': l.color } as React.CSSProperties) : undefined}
        data-lane={l.id}
        aria-current={on ? 'true' : undefined}
        aria-haspopup="dialog"
        aria-label={`${l.name}, ${STATE_WORD[l.status]}${l.unread ? ', unread' : ''}${warn ? ', overlap or warning' : ''}${link ? `, ${link.title}` : ''}${index < 9 ? `, Ctrl ${index + 1}` : ''}`}
        {...peek.bind}
        {...mates.bind}
        onClick={(e) => (e.altKey ? beside(l.id) : open(l.id))}
        onMouseDown={(e) => {
          peek.close();
          if (e.button === 1) e.preventDefault();
        }}
        onAuxClick={(e) => {
          if (e.button !== 1) return;
          e.preventDefault();
          close(l.id);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          peek.close();
          onMenu(l.id, { x: e.clientX, y: e.clientY }, e.currentTarget);
        }}
        onKeyDown={(e) => {
          if (peek.key(e)) {
            e.preventDefault();
            e.stopPropagation();
          } else if (e.key === 'Delete') {
            e.preventDefault();
            close(l.id);
          } else if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
            e.preventDefault();
            peek.close();
            const r = e.currentTarget.getBoundingClientRect();
            onMenu(l.id, { x: r.right - 4, y: r.top + 8 }, e.currentTarget);
          }
        }}
        draggable
        {...sessionDrag(l.id)}
      >
        {l.swatch || l.color || !letters ? <Swatch l={l} /> : <span className="sw-code" aria-hidden="true">{letters}</span>}
        {l.pinned && <PinMark />}
        {l.crons?.length ? <span className="sw-cron" title={cronTitle(l.crons)} aria-label="Has scheduled jobs" /> : null}
        {goal && <GoalMark status={goal.status} title={goalTitle(goal)} cls="sw-goal" />}
        {link && <LinkBar tone={link.tone} title={link.title} />}
        {warn && <span className="rl-swarn hf-lamp warn" aria-hidden="true" />}
      </button>
      {!menuOpen && peek.render((done) => <PreviewCard l={l} index={index} home={home} onOpen={() => open(l.id)} onBeside={on || shown ? undefined : () => beside(l.id)} close={done} acct={peekAcct(L, l.accountId)} links={link?.title} />)}
    </>
  );
}

/** Strip mode's file tree: over the panes beside the strip; Esc, a click outside or opening a file closes it. */
export function FilesOverlay({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    box.current?.focus({ preventScroll: true });
    const away = (e: PointerEvent) => {
      const t = e.target as HTMLElement | null;
      if (box.current && t && !box.current.contains(t) && !t.closest('.strip-files')) closeRef.current();
    };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, []);
  return (
    <div
      className="rail-overlay"
      ref={box}
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
      }}
    >
      {children}
    </div>
  );
}

/**
 * The active pane's project files in the rail: edited ones dotted, click to preview beside the chat. Takes only
 * the state fields it reads (not the whole state, which changes on every push while a session streams).
 */
export const RailFiles = React.memo(function RailFiles({ laneId, root, touched, busy, selected, onOpen, onMention }: { laneId: string; root: string; touched: string[]; busy: boolean; selected?: string; onOpen: (rel: string) => void; onMention: (rel: string) => void }) {
  const s = { laneId, root, touched, busy };
  const [changedOnly, setChangedOnly] = useState(false);
  const [rootError, setRootError] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  // Re-read after each turn (the agent may have added or removed files).
  useEffect(() => {
    if (!s.busy) setRefresh((n) => n + 1);
  }, [s.busy]);
  const [edited] = useMemo(() => splitTouched(s.touched, s.root), [s.touched, s.root]);
  const editedSet = useMemo(() => new Set(edited.map((p) => p.toLowerCase())), [edited]);
  const unsavedList = useUnsaved(s.laneId);
  const unsavedSet = useMemo(() => new Set(unsavedList.map((p) => p.toLowerCase())), [unsavedList]);
  // changed only: Claude's edits and yours not yet saved (the filter is how you find unfinished work).
  const changedCount = useMemo(() => new Set([...editedSet, ...unsavedSet]).size, [editedSet, unsavedSet]);
  const blank = noProject(s.root);
  return (
    <section className="rail-files" aria-label="Files">
      <div className="rail-files-head">
        <span className="lbl">Files</span>
        <span className="rail-files-name ellipsis" title={s.root}>{blank ? 'No project' : base(s.root)}</span>
        {!blank && (
          <button
            className={`rail-files-toggle${changedOnly ? ' on' : ''}`}
            aria-pressed={changedOnly}
            onClick={() => setChangedOnly((v) => !v)}
            title="Show only the files edited in this session or with unsaved changes"
          >
            changed{changedCount > 0 && <span className="rail-files-count"> {changedCount}</span>}
          </button>
        )}
      </div>
      <div className="rail-files-body">
        {blank ? (
          <div className="rail-files-note">Pick a project to see its files.</div>
        ) : rootError ? (
          <div className="rail-files-note">
            {/ENOENT/.test(rootError) ? `${base(s.root)} no longer exists.` : `Can't read ${base(s.root)}: ${friendlyError(rootError)}.`}{' '}
            <button className="link" onClick={() => setRefresh((n) => n + 1)}>Retry</button>
          </div>
        ) : null}
        {!blank && (
          <FileTree
            key={`${s.laneId}:${s.root}`}
            laneId={s.laneId}
            refresh={refresh}
            edited={editedSet}
            unsaved={unsavedSet}
            selected={selected}
            changedOnly={changedOnly}
            onOpen={onOpen}
            onMention={onMention}
            onRootError={setRootError}
          />
        )}
      </div>
    </section>
  );
});
