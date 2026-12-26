import { Snip, SNIP_ASK_EVENT, type SnipAsk } from './Snip';
import { RaceBar } from './RaceBar';
import { NEW_TERMINAL_EVENT } from './Terminal';
import { ContextHost } from './Context';
import { GoalHost } from './Goals';
import { BESIDE_EVENT, SendToHost } from './Team';
import { OrchestrationView, useTeamSwitch } from './Orchestration';
import { carryNotes } from './DetailsUnits';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { discardAllUnsaved, saveAllUnsaved, seedReverted, seedUnsaved, unsavedIn } from './Files';

/** Opens Details from inside a pane (/mcp): it shows the Connectors section. */
const DETAILS_EVENT = 'quill:details';
import { RewindDialog, type RewindAsk } from './Rewind';
import { ServersView, useServersSwitch } from './Servers';
import { UsageView, useUsageSwitch } from './Usage';
import { CouncilDetails, CouncilView, useCouncilSwitch } from './Council';
import { setChatLanes } from './Renderers';
import { CLOSE_SESSION_EVENT } from './SessionMenu';
import { FIXED_LOOK, PaneDisplay, useDisplayScope } from './Themes';
import { Modal, ModalClose, TO_SESSIONS, getWrap, setWrap } from './ui';
import { focusSession, setFocusHook, stampMove } from './instant';
import { MenuBar, type MenuApp } from './MenuBar';
import type { EntriesPatch, LaneSummary, LanesWire, WireState } from '../../main/index';
import type { Entry } from '../../core/session';
import { toggleDense, useRailAutoHide, useDetailsAutoHide, getColumnWidth, resetColumnWidth, setColumnWidth } from './viewPrefs';
import type { Column } from '../../core/viewprefs';
import { rowText } from '../../core/rowname';
import { add, beside, canDrop, cellsOf, changeLayout, close, closeWindow, find, focusAfterClose, focusTracks, follow, fromSlots, MAX_PANES, packSlots, pair, paneDrop, putWith, quadArea, settle, slotCells, SWAP_FROM, tabMoves, unfold, visible, type PaneArea, type PaneDrop, type Panes } from '../../core/panes';
import { PaneGrid } from './PaneGrid';
import { TAB_MS, WindowTabsCtx, type TabActions } from './WindowTabs';
import { linkInfo } from '../../core/orchestration';
import { openOrder } from '../../core/recents';
import { TideDefs } from './ActivityMark';
import { Rail, RailStrip, StripPeek, type RailProps } from './Sidebar';
import { compactRuleOf, splitTouched, noProject, store, modalOpen, INITIAL_VIEW, COPIED_EVENT, FOLLOW_NOTE, BROWSE_EVENT } from './common';
import { RENAME_EVENT, draggedId, endSessionDrag, RAIL_FILTER_EVENT, FilesOverlay, RailFiles, RAIL_TOGGLE_EVENT, PROJECT_MENU_EVENT } from './SessionList';
import { NEW_PROJECT_EVENT } from './common';
import { limitAccounts, Settings, type SettingsTab } from './Accounts';
import { Onboarding } from './Welcome';
import { OPEN_PALETTE } from './Palette';
import { ImageViewerHost } from './ChatImages';
import { GhLoginHost } from './GhLogin';
import { Details } from './Details';
import { detailsNext, holdDetailsFocus, noteTokens, revealPlan } from './DetailsNow';
import { CouncilRail, DetailsRail } from './Rails';
import { initialAgentShown, type LaneView, TAB_ORDER, type Toast, type PaneApi, PaneShell, Pane, type Carry } from './Pane';

// ---------------------------------------------------------------- small helpers

// Screenshots: QUILL_VIEW=dense / dense-groups draw the dense transcript without touching the stored preference.
if (INITIAL_VIEW.startsWith('dense')) document.documentElement.classList.add('cli-dense');
// Screenshots of a narrow window: the snapshot window is 1600x1000, so lay out at 1280x800 and scale.
if (INITIAL_VIEW.startsWith('narrow')) document.documentElement.style.zoom = '1.25';

const needsYou = (l: LaneSummary) => l.status === 'waiting' || l.status === 'error';
/**
 * What a session is blocked on you for, for Ctrl+J: a permission, plan or question box (waiting), an error, or a
 * finished worktree session with commits its main branch lacks (ready to merge or discard).
 */
const blockerOf = (l: LaneSummary): string | undefined =>
  l.status === 'waiting'
    ? 'waiting on you'
    : l.status === 'error'
      ? 'stopped on an error'
      : l.worktree && l.worktree.ahead > 0 && !l.worktree.merged && (l.status === 'done' || l.status === 'idle')
        ? `ready to merge ${l.worktree.branch} into ${l.worktree.into} (Details > Worktree)`
        : undefined;

/** Details shown (Ctrl I); on unless turned off. */
const DETAILS_KEY = 'quill.details';
const DETAILS_THIN_KEY = 'quill.detailsThin';

/** Screenshot views of several windows: the session in each quadrant (or one per window), and which has the focus. */
const FOUR = ['phase 2 copy', 'Atlas checkout', 'Release notes', 'renderers demo'];
/** meters-*: windows with tabs on more than one AI, the tab in view first. */
const AIS = [['Atlas checkout', 'Checkout review'], ['Release notes'], ['Import cleanup', 'Order sync'], ['phase 2 copy', 'Layout notes']];
const WINDOW_VIEWS: Record<string, { names: string[]; tabs?: string[][]; on: number } | undefined> = {
  'focus-tl': { names: FOUR, on: 0 }, 'focus-tr': { names: FOUR, on: 1 }, 'focus-bl': { names: FOUR, on: 2 }, 'focus-br': { names: FOUR, on: 3 },
  'focus-2': { names: ['Atlas checkout', 'phase 2 copy'], on: 0 },
  'focus-3': { names: ['Atlas checkout', 'phase 2 copy', 'Release notes'], on: 1 },
  'focus-rest': { names: ['renderers demo', 'Order sync', 'New session', 'Release notes'], on: 0 },
  quiet: { names: FOUR, on: 1 },
  'slash-grid': { names: FOUR, on: 0 }, 'skills-grid': { names: FOUR, on: 0 },
  ...Object.fromEntries(['meters', 'meters-pop', 'meters-narrow', 'meters-focus', 'wrapup', 'wrapup-pop', 'wrapup-focus'].map((v) => [v, { names: AIS.map((t) => t[0]), tabs: AIS, on: 0 }])),
  'meters-split': { names: [AIS[1][0], AIS[2][0]], tabs: [[AIS[1][0], AIS[0][1], AIS[3][1]], AIS[2]], on: 0 },
  'quiet-marks': { names: ['Atlas checkout', 'Harbor', 'renderers demo', 'Release notes'], on: 0 },
};

/** Below this window width the rail is a strip (ADR 0020). */
const STRIP_BELOW = 1440;

/** The inner edge of the open rail or Details: drag to resize it, double-click for its usual width. */
function ColumnGrip({ side }: { side: Column }) {
  const [on, setOn] = useState(false);
  return (
    <div
      className={`col-grip cg-${side}${on ? ' on' : ''}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={side === 'rail' ? 'Resize the session list' : 'Resize Details'}
      title="Drag to resize, double-click for the usual width"
      onDoubleClick={() => resetColumnWidth(side)}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const bar = e.currentTarget;
        bar.setPointerCapture(e.pointerId);
        const x = e.clientX;
        const from = getColumnWidth(side);
        setOn(true);
        const move = (ev: PointerEvent) => setColumnWidth(side, from + (side === 'rail' ? ev.clientX - x : x - ev.clientX), false);
        const up = () => {
          bar.removeEventListener('pointermove', move);
          bar.removeEventListener('pointerup', up);
          bar.removeEventListener('pointercancel', up);
          setColumnWidth(side, getColumnWidth(side));
          setOn(false);
        };
        bar.addEventListener('pointermove', move);
        bar.addEventListener('pointerup', up);
        bar.addEventListener('pointercancel', up);
      }}
    />
  );
}
/** The user's manual rail choice, remembered per machine: 'open', 'strip', or '' (automatic). */
const RAIL_KEY = 'quill.rail';
type RailPick = 'open' | 'strip' | '';
function useWindowWidth(): number {
  const [w, setW] = useState(() => window.innerWidth);
  useEffect(() => {
    const fn = () => setW(window.innerWidth);
    window.addEventListener('resize', fn);
    return () => window.removeEventListener('resize', fn);
  }, []);
  return w;
}

// ---------------------------------------------------------------- app

/** --corner: how far Windows' min / max / close reach into a pane's header; only the top-right area is under them. */
const areaStyle = (a: PaneArea) => ({ gridRow: `${a.r0} / ${a.r1}`, gridColumn: `${a.c0} / ${a.c1}`, '--corner': a.r0 === 1 && a.c1 === 4 ? 'var(--cap-over)' : '0px' }) as React.CSSProperties;
/** The divider ratios between the columns (x) and the rows (y), per machine. */
const PANE_SPLIT_KEY = 'quill.paneSplit';
type PaneSplit = { x: number; y: number };
const clampSplit = (v: unknown) => (typeof v === 'number' && isFinite(v) ? Math.min(0.8, Math.max(0.2, v)) : 0.5);
const loadSplit = (): PaneSplit => {
  try {
    const v = JSON.parse(store.get(PANE_SPLIT_KEY, '{}')) as Partial<PaneSplit>;
    return { x: clampSplit(v.x), y: clampSplit(v.y) };
  } catch {
    return { x: 0.5, y: 0.5 };
  }
};
/** Dragging a divider sticks at 50/50 and 60/40 (either way) when within 1.5%. */
const snapSplit = (v: number) => {
  for (const s of [0.5, 0.4, 0.6]) if (Math.abs(v - s) < 0.015) return s;
  return clampSplit(v);
};
/** Menus drawn over the app: RackMenu, ChipSelect. */
const MENU = '.rk-menu, .chip-menu';

/** Where the user types or edits: these keep the normal selection and context menu. */
const EDITABLE = 'input, textarea, select, [contenteditable="true"], .cm-editor';

/**
 * Windows Terminal habits (copyOnSelect, copyFormatting none): selecting text anywhere outside a text field
 * copies it as plain text; right-click in a chat pane (outside a text field) pastes into that pane's prompt.
 * Text fields and the editor keep their normal selection and context menu.
 */
function useTerminalClipboard() {
  useEffect(() => {
    const inEditable = (n: Node | null) => !!(n && (n instanceof Element ? n : n.parentElement)?.closest(EDITABLE));
    const onUp = (e: MouseEvent) => {
      if (e.button !== 0) return;
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || inEditable(sel.anchorNode) || inEditable(sel.focusNode)) return;
      const text = sel.toString();
      if (!text.trim()) return;
      navigator.clipboard.writeText(text).catch(() => {});
      // The CLI's footer notice: 'copied N chars to clipboard' (the pane holding the selection shows it).
      window.dispatchEvent(new CustomEvent(COPIED_EVENT, { detail: { n: text.length, node: sel.anchorNode } }));
    };
    const onMenu = (e: MouseEvent) => {
      const t = e.target as Element | null;
      if (e.defaultPrevented || !t || t.closest(EDITABLE)) return;
      // With text selected, right-click clears the selection (as in the terminal) instead of pasting.
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed && t.closest('.pane')) {
        e.preventDefault();
        sel.removeAllRanges();
        return;
      }
      // Only inside a chat pane: the rail's right-click is the session colour menu.
      const box = t.closest('.pane')?.querySelector<HTMLTextAreaElement>('.composer-row textarea');
      if (!box || box.disabled || box.readOnly || box.closest('.carded')) return;
      e.preventDefault();
      navigator.clipboard.readText().then((text) => {
        if (!text) return;
        box.focus({ preventScroll: true });
        if (document.activeElement !== box) return; // insertText goes to whatever has the keyboard
        // insertText goes through the textarea's own input event (React onChange, undo stack).
        document.execCommand('insertText', false, text);
      }, () => {});
    };
    document.addEventListener('mouseup', onUp);
    document.addEventListener('contextmenu', onMenu);
    return () => {
      document.removeEventListener('mouseup', onUp);
      document.removeEventListener('contextmenu', onMenu);
    };
  }, []);
}

// ---------------------------------------------------------------- the wire, as the window keeps it

/**
 * What main pushed, as one value: every message that arrives before the next frame is applied in one go
 * (applyWire), so a flush's entries, state and lanes messages are one React update, not three.
 */
type Wire = {
  states: Record<string, WireState>;
  entries: Record<string, Entry[]>;
  L: LanesWire;
  /** Sessions shown most recently first (on screen now, then the ones before): whose entries are kept. */
  recent: string[];
};
type WireMsg = { k: 'state'; x: WireState } | { k: 'entries'; p: EntriesPatch } | { k: 'lanes'; l: LanesWire };
/**
 * Off-screen sessions whose entries (and state) the window keeps besides the ones on screen. Main keeps its
 * patch baseline for the last KEEP_SENT (6) shown and then sends only changes, so the window must keep at least
 * as many; a few more is safe (main sends a reset once it has forgotten one).
 */
const KEEP_RECENT = 8;
/** How many recently shown sessions stay mounted (hidden) beside the panes, so going back to one is instant. */
const KEEP_MOUNTED = 4;
const NO_ENTRIES: Entry[] = [];
const EMPTY_L: LanesWire = { lanes: [], focused: '', visible: [], limitsByAccount: {}, accounts: [], defaultAccountId: 'default' };

const NO_IDS: readonly string[] = [];
/** How long an optimistic focus or close waits for main to agree before the window puts back what main has. */
const INTENT_MS = 1500;
/** The lanes as the window shows them: closing sessions gone, focus on what you picked. The same object when nothing is pending. */
function optimisticLanes(L: LanesWire, focus: string | undefined, closing: readonly string[], work: Panes): LanesWire {
  const gone = closing.filter((id) => L.lanes.some((l) => l.id === id));
  // Never empty the list: main opens a fresh session when the last one closes.
  if (gone.length >= L.lanes.length) return focus && focus !== L.focused && L.lanes.some((l) => l.id === focus) ? { ...L, focused: focus } : L;
  let f = focus && !gone.includes(focus) && L.lanes.some((l) => l.id === focus) ? focus : L.focused;
  if (gone.includes(f)) f = focusAfterClose(work, L.lanes.map((l) => l.id), f, gone) ?? L.focused;
  if (!gone.length) return f === L.focused ? L : { ...L, focused: f };
  return { ...L, lanes: L.lanes.filter((l) => !gone.includes(l.id)), visible: L.visible.filter((x) => !gone.includes(x)), focused: f };
}
const sameJson = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
const sameIds = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * A new state push, sharing every field that did not change with the previous object (an IPC message is always
 * fresh objects), so what the panes memoise on (agents, workflows, touched, commands...) keeps its identity.
 */
function shareState(prev: WireState | undefined, next: WireState): WireState {
  if (!prev) return next;
  const out: Record<string, unknown> = {};
  const p = prev as unknown as Record<string, unknown>;
  const n = next as unknown as Record<string, unknown>;
  let same = Object.keys(p).length === Object.keys(n).length;
  for (const key of Object.keys(n)) {
    const a = p[key];
    const b = n[key];
    const keep = a === b || (!!a && !!b && typeof a === 'object' && typeof b === 'object' && sameJson(a, b));
    out[key] = keep ? a : b;
    if (!keep) same = false;
  }
  return same ? prev : (out as WireState);
}

/** A lanes push: an unchanged session (same LaneSummary.v) keeps its previous object, so memoised rows hold. */
function shareLanes(prev: LanesWire, next: LanesWire): LanesWire {
  const byId = new Map(prev.lanes.map((l) => [l.id, l]));
  let lanesSame = prev.lanes.length === next.lanes.length;
  const lanes = next.lanes.map((l, i) => {
    const old = byId.get(l.id);
    const keep = old && typeof l.v === 'number' && old.v === l.v ? old : l;
    if (keep !== prev.lanes[i]) lanesSame = false;
    return keep;
  });
  const L: LanesWire = {
    lanes: lanesSame ? prev.lanes : lanes,
    focused: next.focused,
    visible: sameIds(prev.visible, next.visible) ? prev.visible : next.visible,
    limitsByAccount: sameJson(prev.limitsByAccount, next.limitsByAccount) ? prev.limitsByAccount : next.limitsByAccount,
    accounts: sameJson(prev.accounts, next.accounts) ? prev.accounts : next.accounts,
    codexAccount: sameJson(prev.codexAccount, next.codexAccount) ? prev.codexAccount : next.codexAccount,
    agyAccount: sameJson(prev.agyAccount, next.agyAccount) ? prev.agyAccount : next.agyAccount,
    defaultAccountId: next.defaultAccountId,
    // Every field of the push, or it is lost from the second push on (projects and the switch order were, until 2026-12-11).
    switchOrder: sameJson(prev.switchOrder, next.switchOrder) ? prev.switchOrder : next.switchOrder,
    switchOff: sameJson(prev.switchOff, next.switchOff) ? prev.switchOff : next.switchOff,
    github: sameJson(prev.github, next.github) ? prev.github : next.github,
    userProjects: sameJson(prev.userProjects, next.userProjects) ? prev.userProjects : next.userProjects,
    railMode: next.railMode,
  };
  const keys = Object.keys(L) as (keyof LanesWire)[];
  return keys.every((k) => L[k] === prev[k]) ? prev : L;
}

/** Apply a batch of wire messages in order; unchanged parts keep their identity, and so does the whole if nothing changed. */
function applyWire(w: Wire, q: WireMsg[]): Wire {
  let { states, entries, L } = w;
  /** Lanes whose entries array was already copied in this batch (later patches write into the copy). */
  const copied = new Set<string>();
  for (const m of q) {
    if (m.k === 'state') {
      const id = m.x.laneId;
      const next = shareState(states[id], m.x);
      if (next === states[id]) continue;
      if (states === w.states) states = { ...states };
      states[id] = next;
    } else if (m.k === 'entries') {
      const p = m.p;
      if (entries === w.entries) entries = { ...entries };
      let next: Entry[];
      if (p.reset) next = new Array<Entry>(p.len);
      else if (copied.has(p.laneId)) (next = entries[p.laneId]).length = p.len;
      else next = (entries[p.laneId] ?? []).slice(0, p.len);
      for (const [i, e] of p.items) next[i] = e;
      entries[p.laneId] = next;
      copied.add(p.laneId);
    } else L = shareLanes(L, m.l);
  }
  let recent = w.recent;
  if (L !== w.L) {
    const live = new Set(L.lanes.map((l) => l.id));
    const next = [...L.visible, ...w.recent.filter((id) => !L.visible.includes(id) && live.has(id))].slice(0, L.visible.length + KEEP_RECENT);
    if (!sameIds(next, w.recent)) recent = next;
    // Forget closed sessions, and the transcripts of ones not shown for a while (main resets those when shown).
    const keep = new Set(recent);
    const goneS = Object.keys(states).filter((id) => w.L.lanes.some((l) => l.id === id) && !live.has(id));
    const goneE = Object.keys(entries).filter((id) => !keep.has(id) && (live.has(id) || w.L.lanes.some((l) => l.id === id)));
    if (goneS.length) {
      states = { ...states };
      for (const id of goneS) delete states[id];
    }
    if (goneE.length || goneS.length) {
      entries = { ...entries };
      for (const id of [...goneE, ...goneS]) delete entries[id];
    }
  }
  return states === w.states && entries === w.entries && L === w.L && recent === w.recent ? w : { states, entries, L, recent };
}

/** The pane grid placement objects, one per area, so a pane's style prop keeps its identity. */
const areaStyles = new Map<string, React.CSSProperties>();
const areaFor = (a: PaneArea) => {
  const key = `${a.r0}/${a.r1}/${a.c0}/${a.c1}`;
  let st = areaStyles.get(key);
  if (!st) areaStyles.set(key, (st = areaStyle(a)));
  return st;
};
const DEFAULT_VIEW: LaneView = { tab: 'chat' };
/**
 * The state fields Details and its strip (DetailsRail) read. They get a state object that
 * is replaced only when one of these changes, so the per-delta fields of a streaming turn (turnTokens,
 * streamDir, thinkingAt, statusLine...) do not re-render them. Add a field here when Details starts reading it.
 */
const DETAILS_KEYS = ['accountId', 'agents', 'branch', 'busy', 'canBypass', 'cli', 'ctxMax', 'ctxTokens', 'cwd', 'dirty', 'effort', 'settingsEffort', 'fast', 'follow', 'home', 'laneId', 'mcp', 'mode', 'model', 'modelChoice', 'models', 'pending', 'root', 'sessionId', 'startedAt', 'taskList', 'tasks', 'thinking', 'todos', 'touched', 'trust', 'version', 'waiting', 'warnings', 'workflows'] as const satisfies readonly (keyof WireState)[];

export function App() {
  useTerminalClipboard();
  const initial = useMemo(() => new URLSearchParams(location.search).get('view') ?? '', []);
  const [wire, setWire] = useState<Wire>(() => ({ states: {}, entries: {}, L: EMPTY_L, recent: [] }));
  const { states, entries } = wire;
  // Optimistic UI (instant.ts): a click shows its effect in the frame it lands in, before main's push agrees.
  // focusIntent: the session you just picked; closing: sessions you just closed. Each clears when the wire agrees
  // (main focused it / dropped it) or after a short wait, which puts back what main still has.
  const [focusIntent, setFocusIntent] = useState<string>();
  const [closing, setClosing] = useState<readonly string[]>(NO_IDS);
  /** The windows and their tabs (ADR 0043). Read `wins`: it is this without the sessions that are gone. */
  const [work, setWork] = useState<Panes>(() => fromSlots([]));
  const L = useMemo(() => optimisticLanes(wire.L, focusIntent, closing, work), [wire.L, focusIntent, closing, work]);
  const known = useMemo(() => new Set(L.lanes.map((l) => l.id)), [L.lanes]);
  const winsRef = useRef(work);
  const wins = useMemo(() => {
    const next = settle(work, known);
    return sameJson(winsRef.current, next) ? winsRef.current : (winsRef.current = next);
  }, [work, known]);
  const slots = wins.slots;
  const panes = useMemo(() => visible(wins), [wins]);
  /** When each intent started: the wait runs from the click, not from the last push. */
  const intentAt = useRef(new Map<string, number>());
  useEffect(() => {
    setFocusHook((id) => {
      intentAt.current.set(`focus:${id}`, Date.now());
      setFocusIntent(id);
    });
    return () => setFocusHook(undefined);
  }, []);
  useEffect(() => {
    if (!focusIntent) return;
    if (wire.L.focused === focusIntent || !wire.L.lanes.some((l) => l.id === focusIntent)) return setFocusIntent(undefined);
    const left = INTENT_MS - (Date.now() - (intentAt.current.get(`focus:${focusIntent}`) ?? 0));
    const t = setTimeout(() => setFocusIntent((f) => (f === focusIntent ? undefined : f)), Math.max(0, left));
    return () => clearTimeout(t);
  }, [focusIntent, wire.L.focused, wire.L.lanes]);
  useEffect(() => {
    if (!closing.length) return;
    const now = Date.now();
    const at = (id: string) => intentAt.current.get(`close:${id}`) ?? 0;
    const left = closing.filter((id) => wire.L.lanes.some((l) => l.id === id) && now - at(id) < INTENT_MS);
    if (left.length !== closing.length) return setClosing(left.length ? left : NO_IDS);
    const t = setTimeout(() => setClosing((c) => {
      const n = c.filter((id) => Date.now() - at(id) < INTENT_MS);
      return n.length === c.length ? c : n.length ? n : NO_IDS;
    }), Math.max(0, INTENT_MS - (now - Math.min(...closing.map(at)))) + 20);
    return () => clearTimeout(t);
  }, [closing, wire.L.lanes]);
  /** Column / row divider ratios, remembered per machine. */
  const [paneSplit, setPaneSplit] = useState<PaneSplit>(loadSplit);
  /** Focus mode (ADR 0047), as the number of windows it began with: 0 is off, and so is any other number than there are now. */
  const [focusedAt, setFocusedAt] = useState(0);
  const [views, setViews] = useState<Record<string, LaneView>>({});
  const [appView, setAppView] = useState<'lanes' | 'servers' | 'usage' | 'council' | 'team'>(initial === 'team' ? 'team' : initial === 'council' || initial === 'council-verdict' ? 'council' : initial === 'servers' || initial === 'usage' ? initial : 'lanes');
  const appViewRef = useRef(appView);
  appViewRef.current = appView;
  useServersSwitch(appView, setAppView);
  useUsageSwitch(appView, setAppView);
  useCouncilSwitch(appView, setAppView);
  useTeamSwitch(appView, setAppView);
  // Secondary screens (Servers, Usage, Council, Orchestration): their Sessions key, and Esc when nothing
  // inside them took it (a field, a dialog, a waiting box), go back to the sessions.
  useEffect(() => {
    const back = () => setAppView('lanes');
    const esc = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape' || ev.defaultPrevented || modalOpen()) return;
      const v = appViewRef.current;
      if (v === 'lanes') return;
      const el = ev.target as HTMLElement | null;
      if (el?.closest('input, textarea, select, [contenteditable="true"], .pcard, [role="menu"], [role="listbox"]')) return;
      ev.preventDefault();
      back();
    };
    window.addEventListener(TO_SESSIONS, back);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener(TO_SESSIONS, back);
      window.removeEventListener('keydown', esc);
    };
  }, []);
  // Home's project names and colours, outside the panes' props so a push does not re-render them.
  // Replies name sessions (ADR 0027, NamedStrip): the chat's renderers read the current list.
  useEffect(() => setChatLanes(L.lanes), [L.lanes]);
  useEffect(() => carryNotes(L.lanes), [L.lanes]);
  // New project (Session > New project, + beside Projects, Welcome): one of your projects, its menu open in the sidebar to name it.
  const stripRef = useRef(false);
  useEffect(() => {
    const fresh = () =>
      void window.quill.projectNew('New project').then((id) => {
        if (stripRef.current) window.dispatchEvent(new Event(RAIL_TOGGLE_EVENT));
        setTimeout(() => window.dispatchEvent(new CustomEvent(PROJECT_MENU_EVENT, { detail: { id } })), stripRef.current ? 250 : 0);
      });
    window.addEventListener(NEW_PROJECT_EVENT, fresh);
    return () => window.removeEventListener(NEW_PROJECT_EVENT, fresh);
  }, []);
  // Details is always shown, full or as the slim strip (its mini form; the user dropped the hide button 2026-11-15).
  // An old stored 'off' now means thin.
  // Compact rails (like Zen's compact mode, per rail from its right-click menu): no width; the pointer at the screen
  // edge slides the rail out over the work area, and it slides back a moment after the pointer leaves it (not while
  // one of its menus is open).
  const railAuto = useRailAutoHide();
  const detailsAuto = useDetailsAutoHide();
  // The peek is a class on the body set directly (no React state): sliding a rail out must not re-render the app.
  const bodyRef = useRef<HTMLDivElement>(null);
  const peekTimers = useRef<{ l?: ReturnType<typeof setTimeout>; r?: ReturnType<typeof setTimeout> }>({});
  const peekSide = useCallback((side: 'l' | 'r', on: boolean) => {
    const cls = `${side}-peek`;
    const el = bodyRef.current;
    if (on) {
      clearTimeout(peekTimers.current[side]);
      peekTimers.current[side] = undefined;
      el?.classList.add(cls);
      return;
    }
    if (!el?.classList.contains(cls) || peekTimers.current[side]) return;
    const hide = () => {
      if (document.querySelector('.rf-menu, .pmenu, [role="menu"], .mbar.active')) return void (peekTimers.current[side] = setTimeout(hide, 400));
      peekTimers.current[side] = undefined;
      bodyRef.current?.classList.remove(cls);
    };
    peekTimers.current[side] = setTimeout(hide, 100);
  }, []);
  const leaveBody = useCallback(() => {
    peekSide('l', false);
    peekSide('r', false);
  }, [peekSide]);
  const autoHover = useCallback(
    (e: React.MouseEvent) => {
      const t = e.target as HTMLElement;
      if (railAuto) peekSide('l', !!t.closest('.body > .rail, .edge-hot.l'));
      if (detailsAuto) peekSide('r', !!t.closest('.df-tab > *, .edge-hot.r'));
    },
    [railAuto, detailsAuto, peekSide],
  );
  const [inspecting, setInspecting] = useState(true);
  /** Details as the slim strip instead of the column (Ctrl I), remembered per machine. */
  const [detailsThin, setDetailsThin] = useState(initial.endsWith('thin') || initial.endsWith('hover') || store.get(DETAILS_THIN_KEY, '0') === '1' || (initial !== 'inspector' && store.get(DETAILS_KEY, '1') === '0'));
  /** Toggled since the window opened: neither form slides in on launch. */
  const detailsMoved = useRef(false);
  const toggleDetailsThin = useCallback(
    (to?: boolean) =>
      setDetailsThin((v) => {
        const next = to ?? !v;
        if (next !== v) detailsMoved.current = true;
        store.set(DETAILS_THIN_KEY, next ? '1' : '0');
        return next;
      }),
    [],
  );
  /** The file tree under the session list (Ctrl Shift E). */
  const [railFiles, setRailFiles] = useState(initial.startsWith('files') || store.get('quill.railFiles', '0') === '1');
  const toggleRailFiles = useCallback(
    () =>
      setRailFiles((v) => {
        store.set('quill.railFiles', v ? '0' : '1');
        return !v;
      }),
    [],
  );
  /** Strip mode's file tree over the panes (Ctrl Shift E or the strip's folder button). */
  const [filesOverlay, setFilesOverlay] = useState(initial === 'narrow-files');
  /** The user's own rail choice over the automatic one (Ctrl Shift L); '' follows the window (ADR 0020). */
  const [railPick, setRailPick] = useState<RailPick>(() => {
    const v = store.get(RAIL_KEY, '');
    return v === 'open' || v === 'strip' ? v : '';
  });
  const railToggleRef = useRef<() => void>(() => {});
  const detailsThinRef = useRef<() => void>(() => {});
  const closeFilesOverlay = useCallback(() => setFilesOverlay(false), []);
  const winWidth = useWindowWidth();
  const [settingsOpen, setSettingsOpen] = useState<SettingsTab | undefined>(initial === 'accounts' ? 'accounts' : initial === 'words' ? 'chat' : initial === 'appearance' ? 'appearance' : initial === 'settings-chat' ? 'chat' : undefined);
  const [rewindAsk, setRewindAsk] = useState<RewindAsk & { laneId: string }>();
  const [toast, setToast] = useState<Toast>();
  const [confirmClose, setConfirmClose] = useState<string>();
  /** Closing a session (its id) or the app ('app') with unsaved edits: Save all / Discard / Cancel. */
  const [askUnsaved, setAskUnsaved] = useState<{ what: string; n: number; failed?: string[] }>();
  const [drop, setDrop] = useState<PaneDrop>();
  const drafts = useRef<Record<string, string>>({});
  const apis = useRef<Record<string, PaneApi>>({});
  const lastEsc = useRef(0);
  const lastCtrlC = useRef(0);
  /** The first Esc / Ctrl C of a pair: shown by the Stop button until the second press stops counting. */
  const [armed, setArmed] = useState<{ lane: string; text: string }>();
  const armTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const arm = useCallback((lane: string, text: string) => {
    clearTimeout(armTimer.current);
    setArmed(text ? { lane, text } : undefined);
    if (text) armTimer.current = setTimeout(() => setArmed(undefined), 600);
  }, []);
  const prevFocused = useRef('');
  /** Draft typed on a blank lane, carried into the lane that replaces it when you pick a project. */
  const carry = useRef<Carry | undefined>(undefined);

  // The wire: messages that arrive before the next frame (a flush's entries, state and lanes, and anything
  // else in between) apply as one update, rendered before that frame paints (flushSync in the rAF). The timer
  // covers a window that produces no frames.
  useEffect(() => {
    let queue: WireMsg[] = [];
    let raf = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const flush = () => {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      raf = 0;
      const q = queue;
      queue = [];
      if (q.length) flushSync(() => setWire((w) => applyWire(w, q)));
    };
    const add = (m: WireMsg) => {
      queue.push(m);
      if (raf) return;
      raf = requestAnimationFrame(flush);
      timer = setTimeout(flush, 50);
    };
    const offLanes = window.quill.onLanes((l) => add({ k: 'lanes', l }));
    const offEntries = window.quill.onEntries((p) => add({ k: 'entries', p }));
    const offState = window.quill.onState((x) => add({ k: 'state', x: x as WireState })); // last: it sends 'ready'
    return () => {
      offLanes();
      offEntries();
      offState();
      cancelAnimationFrame(raf);
      clearTimeout(timer);
    };
  }, []);
  useEffect(() => {
    const stop = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
    };
    window.addEventListener('dragover', stop);
    window.addEventListener('drop', stop);
    return () => {
      window.removeEventListener('dragover', stop);
      window.removeEventListener('drop', stop);
    };
  }, []);

  const say = useCallback((text: string) => setToast({ text, at: Date.now() }), []);
  useEffect(() => window.quill.onNotice((text) => setToast({ text, at: Date.now(), ms: 4000 })), []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(undefined), toast.ms ?? 2200);
    return () => clearTimeout(t);
  }, [toast]);

  // Ctrl+I (and View > Thin Details): full Details <-> the slim strip. Details never hides completely.
  const toggleInspector = () => {
    store.set(DETAILS_KEY, '1');
    setInspecting(true);
    toggleDetailsThin();
  };
  useEffect(() => {
    const fn = () => {
      store.set(DETAILS_KEY, '1');
      setInspecting(true);
    };
    window.addEventListener(DETAILS_EVENT, fn);
    return () => window.removeEventListener(DETAILS_EVENT, fn);
  }, []);

  // The sidebar's order: the strip, Ctrl 1-9, Ctrl Tab and Ctrl J all follow it.
  const displayOrder = useMemo(() => openOrder(L.lanes), [L.lanes]);

  // The large window is the one with the focus: a new session is no tab yet for a moment, so the last one stands.
  const lastLarge = useRef<string | null>(null);
  const focusMode = focusedAt > 1 && focusedAt === panes.length;
  const large = !focusMode ? null : slots[find(wins, L.focused)] ?? (lastLarge.current && panes.includes(lastLarge.current) ? lastLarge.current : panes[0]);
  lastLarge.current = large;
  useEffect(() => {
    if (focusedAt && focusedAt !== panes.length) setFocusedAt(0);
  }, [focusedAt, panes.length]);
  const toggleFocusMode = (id: string) => {
    if (panes.length < 2) return;
    const here = find(wins, id) === find(wins, L.focused);
    setFocusedAt(focusMode && here ? 0 : panes.length);
    if (!here) focusSession(id);
    focusTab(id);
  };

  /** The pane Ctrl J last opened into, while you stay on it. */
  const jumpSlot = useRef<{ slot: number; id: string } | null>(null);
  /** Sessions made by Continue on another agent that have had their first place. */
  const placed = useRef(new Set<string>());
  // Before the focus rule below: a tab you picked in the same window meanwhile stays in view.
  useEffect(() => {
    const fresh = L.lanes.filter((l) => l.continues && !placed.current.has(l.id));
    if (!fresh.length) return;
    for (const l of fresh) placed.current.add(l.id);
    setWork((w) => fresh.reduce((p, l) => putWith(p, l.id, l.continues!, known), w));
  }, [L.lanes, known]);
  // follow() in core/panes.ts: every way to focus a session lands here.
  useEffect(() => {
    const f = L.focused;
    if (!f) return;
    if (jumpSlot.current && jumpSlot.current.id !== f) jumpSlot.current = null; // you moved by hand
    const was = prevFocused.current; // read now: the updater below runs after the ref moves on
    setWork((w) => {
      const next = follow(w, f, was, known);
      return sameJson(w, next) ? w : next;
    });
    prevFocused.current = f;
    // A pane's open menu is a portal, so Pane's own autofocus takes it for typing outside the panes and leaves it.
    if (f !== was && document.activeElement?.closest(MENU)) focusTab(f);
  }, [L.focused, known]);
  useEffect(() => {
    if (panes.length) window.quill.setPanes(panes, appView === 'lanes');
  }, [panes.join('|'), appView]);
  /** Snip (Snip.tsx): what the overlay shows, and for which session's prompt. */
  const [snip, setSnip] = useState<SnipAsk>();
  const snipping = useRef(false);
  const snipRef = useRef<(laneId?: string) => Promise<void>>(async () => {});
  snipRef.current = async (laneId = L.focused) => {
    if (snipping.current || snip) return;
    if (L.lanes.find((l) => l.id === laneId)?.status === 'waiting') return say('Answer the box in the chat first, then snip');
    snipping.current = true;
    document.documentElement.classList.add('snip-wait');
    try {
      const shots = await window.quill.snipScreens();
      if (shots.length) setSnip({ laneId, shots });
      else say('The screen could not be captured');
    } catch {
      say('The screen could not be captured');
    } finally {
      snipping.current = false;
      document.documentElement.classList.remove('snip-wait');
    }
  };
  useEffect(() => {
    const ask = (e: Event) => void snipRef.current((e as CustomEvent<string>).detail);
    window.addEventListener(SNIP_ASK_EVENT, ask);
    return () => {
      window.removeEventListener(SNIP_ASK_EVENT, ask);
    };
  }, []);
  const snipClose = useCallback(() => setSnip(undefined), []);
  /** The cropped picture into that session's prompt; its Chat tab opens first, so try for a moment. */
  const snipDone = (ask: SnipAsk, blob: Blob) => {
    setSnip(undefined);
    setViews((v) => ({ ...v, [ask.laneId]: { ...v[ask.laneId], tab: 'chat' } }));
    setAppView('lanes');
    focusSession(ask.laneId);
    let tries = 0;
    const put = () => {
      if (apis.current[ask.laneId]?.attach(blob)) return;
      if (++tries < 20) setTimeout(put, 60);
      else say("This session's prompt is not open (a box waits, or it is followed), so the snip was dropped");
    };
    setTimeout(put, 60);
  };
  /** The Skills key: that session's window and Chat tab first, then its '/' sheet; the prompt may still be on its way in. */
  const browseTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const browseRef = useRef<(laneId?: string) => void>(() => {});
  browseRef.current = (laneId = L.focused) => {
    clearTimeout(browseTimer.current);
    const l = L.lanes.find((x) => x.id === laneId);
    if (!l) return;
    if (l.following) return say(FOLLOW_NOTE);
    if (l.status === 'waiting') return say('Answer the box in the chat first, then open the skills');
    if ((views[laneId]?.tab ?? 'chat') !== 'chat') setViews((v) => ({ ...v, [laneId]: { ...v[laneId], tab: 'chat' } }));
    setAppView('lanes');
    if (laneId !== L.focused) focusSession(laneId, true);
    let tries = 0;
    const put = () => {
      // The palette gives the keyboard back as it closes: not before that.
      if (!modalOpen() && apis.current[laneId]?.browse()) return;
      if (++tries < 20) browseTimer.current = setTimeout(put, 60);
      else say("This session's prompt is not open, so its skills cannot be shown");
    };
    put();
  };
  useEffect(() => {
    const fn = (e: Event) => browseRef.current((e as CustomEvent<string | undefined>).detail ?? undefined);
    window.addEventListener(BROWSE_EVENT, fn);
    return () => window.removeEventListener(BROWSE_EVENT, fn);
  }, []);
  /** A race just started (/race): both racers side by side, in front of the tabs already there. */
  const racesSeen = useRef(new Set<string>());
  useEffect(() => {
    const r = L.lanes.find((l) => l.race && !racesSeen.current.has(l.race.id))?.race;
    if (!r) return;
    racesSeen.current.add(r.id);
    const [a, b] = r.sides.map((x) => x.laneId);
    setAppView('lanes');
    setWork((w) => pair(w, a, b));
    focusSession(a);
  }, [L.lanes]);
  /** The layout Ctrl+\ folded away, and which session had focus then, so Ctrl+\ brings it back. */
  const lastSplit = useRef<{ wins: Panes; focus: string }>({ wins: fromSlots([]), focus: '' });

  const openLane = useCallback((id: string) => {
    if (id === live.current.L.focused && document.activeElement?.closest('.rl-row, .sb-tile')) (document.activeElement as HTMLElement).blur(), focusTab(id);
    focusSession(id, true);
    setAppView('lanes');
  }, []);
  /** Alt+click, Split, an overlap badge: the session in another window than the one you are in. */
  const openBeside = useCallback((id: string) => {
    setAppView('lanes');
    const was = prevFocused.current;
    setWork((w) => beside(w, id, was));
    focusSession(id);
  }, []);
  useEffect(() => {
    const on = (e: Event) => openBeside((e as CustomEvent<string>).detail);
    window.addEventListener(BESIDE_EVENT, on);
    return () => window.removeEventListener(BESIDE_EVENT, on);
  }, [openBeside]);
  /** Ctrl J and toast clicks: a session that is no tab yet opens, while split, in ANOTHER
   *  window and takes focus; the one you were in stays put, also on the next Ctrl J (it reuses the same window
   *  until you move between windows yourself). */
  const openOther = useCallback((id: string) => {
    setAppView('lanes');
    const { slots, panes, wins, L } = live.current;
    if (panes.length > 1 && find(wins, id) < 0) {
      const j = jumpSlot.current;
      let slot: number;
      if (j && j.id === L.focused && slots[j.slot] === L.focused) slot = j.slot;
      else {
        const keep = panes.includes(L.focused) ? L.focused : panes[0];
        // Prefer a pane that is not waiting on you itself (the last in reading order).
        const calm = (x: string | null) => {
          const l = x && x !== keep ? L.lanes.find((y) => y.id === x) : undefined;
          return !!l && !needsYou(l);
        };
        slot = [3, 2, 1, 0].find((i) => calm(slots[i])) ?? [3, 2, 1, 0].find((i) => slots[i] && slots[i] !== keep) ?? -1;
      }
      if (slot >= 0) {
        setWork(add(wins, slot, id));
        jumpSlot.current = { slot, id };
      }
    }
    focusSession(id, true);
  }, []);
  useEffect(() => window.quill.onJump(openOther), []);
  /**
   * The keyboard to the tab in view, after a press in a strip took its own button away: the prompt or the waiting box,
   * else (Changes, Terminal) the tab. Tries again while the pane waits for its state. Never from anywhere else you are typing.
   */
  const focusTab = (id: string, tries = 20) =>
    requestAnimationFrame(() => {
      const pane = document.querySelector<HTMLElement>(`[data-pane="${id}"]:not([inert], [aria-busy])`);
      const to = pane && (apis.current[id]?.input() ?? pane.querySelector<HTMLElement>('.pcard') ?? pane.querySelector<HTMLElement>('.wt-tab.on > [role="tab"]'));
      if (!to) return void (tries && setTimeout(() => focusTab(id, tries - 1), 30));
      // Only once the pane is in: until then the one it replaces still has the keyboard and is not inert.
      const a = document.activeElement;
      if (!a || a === document.body || (a.closest(`.wt, [inert], ${MENU}`) && !a.matches('.head-rename'))) to.focus({ preventScroll: true });
    });
  const applyDrop = (d: PaneDrop, id: string) => {
    setAppView('lanes');
    setWork(d.next);
    focusSession(id);
    focusTab(id);
  };
  /** The window and its tabs; every session keeps running. */
  const closePane = (id: string) => {
    const q = find(wins, id);
    if (q < 0) return;
    const rest = closeWindow(wins, q);
    const ids = visible(rest);
    setWork(rest);
    if (!ids.length) return;
    const on = wins.stacks[q].includes(L.focused) ? ids[Math.min(panes.indexOf(id), ids.length - 1)] : L.focused;
    focusSession(on);
    focusTab(on);
  };
  /** A tab out of its window; the session keeps running. The only tab of the only window stays. */
  const closeTab = (id: string) => {
    const q = find(wins, id);
    if (q < 0 || (panes.length === 1 && wins.stacks[q].length === 1)) return;
    if (wins.stacks[q].length === 1) return closePane(id);
    const rest = close(wins, id);
    const on = id === L.focused ? rest.slots[q]! : L.focused;
    setWork(rest);
    if (id === L.focused) focusSession(on);
    focusTab(on);
  };
  /** Sessions in no window, the one to bring on screen first. */
  const spares = () => {
    const off = displayOrder.filter((l) => find(wins, l.id) < 0);
    const rank = (l: LaneSummary) => (needsYou(l) ? 0 : l.status === 'working' ? 1 : 2);
    return off.sort((a, b) => rank(a) - rank(b)).map((l) => l.id);
  };
  /** The header's split button. Alone, as Ctrl+\; with every session already in a window, a tab moves out. */
  const growFrom = (from: string) => {
    if (panes.length <= 1) return toggleSplit();
    const cells = slotCells(slots);
    const empty = [0, 1, 2, 3].filter((q) => !slots[q]);
    const q = empty.find((i) => cells[i] === from) ?? empty[0];
    if (q === undefined) return;
    const mine = find(wins, from);
    const behind = (i: number) => wins.stacks[i].filter((x) => x !== slots[i]).at(-1);
    const id = spares()[0] ?? [mine, 0, 1, 2, 3].map(behind).find(Boolean);
    if (!id) return say('Open another session to add it here');
    setWork(add(wins, q, id));
    focusSession(id);
    focusTab(id);
  };
  /** Close right away with a 6s undo; only a working session asks first (in the app, not a system box). */
  /** Sessions whose Discard waits for the close itself (a working one still asks "Stop and close?"). */
  const pendingDiscard = useRef(new Set<string>());
  const doClose = useCallback((id: string) => {
    if (pendingDiscard.current.delete(id)) discardAllUnsaved([id]);
    const { L, wins } = live.current;
    const name = L.lanes.find((l) => l.id === id)?.name ?? 'session';
    // The row goes and focus moves in this frame; main hears the same focus first, so its push agrees.
    if (L.lanes.length > 1) {
      intentAt.current.set(`close:${id}`, Date.now());
      setClosing((c) => (c.includes(id) ? c : [...c, id]));
      const next = id === L.focused ? focusAfterClose(wins, L.lanes.map((l) => l.id), id) : undefined;
      if (next) {
        focusSession(next);
        focusTab(next);
      }
    }
    window.quill.closeLane(id);
    setToast({ text: `Closed ${name}`, at: Date.now(), ms: 6000, undo: () => window.quill.reopenLane() });
  }, []);
  const requestClose = useCallback(
    (id: string, skipUnsaved = false) => {
      const n = unsavedIn([id]).length;
      if (n && !skipUnsaved) setAskUnsaved({ what: id, n });
      else if (live.current.L.lanes.find((l) => l.id === id)?.status === 'working') setConfirmClose(id);
      else doClose(id);
    },
    [doClose],
  );
  // Close tab from a session's right-click menu: as Ctrl W.
  useEffect(() => {
    const on = (e: Event) => requestClose((e as CustomEvent<string>).detail);
    window.addEventListener(CLOSE_SESSION_EVENT, on);
    return () => window.removeEventListener(CLOSE_SESSION_EVENT, on);
  }, [requestClose]);
  // Closing the window: main asks first; with unsaved edits anywhere, the same in-app question.
  useEffect(
    () =>
      window.quill.onCloseRequest(() => {
        const n = unsavedIn().length;
        if (!n) return true;
        setAskUnsaved({ what: 'app', n });
        return false;
      }),
    [],
  );
  /** "Stop and close?" cancelled: the session stays, and so do its edits (a Discard waiting on the close is dropped). */
  const cancelClose = () => {
    if (confirmClose) pendingDiscard.current.delete(confirmClose);
    setConfirmClose(undefined);
  };
  const finishUnsaved = (what: string) => {
    setAskUnsaved(undefined);
    if (what === 'app') window.quill.closeApp();
    else requestClose(what, true);
  };
  const toggleSplit = () => {
    if (panes.length > 1) {
      lastSplit.current = { wins, focus: L.focused };
      setWork(follow(changeLayout(wins, 1, []), L.focused, L.focused));
      return;
    }
    const { wins: was, focus } = lastSplit.current;
    const back = unfold(was, wins, focus) ?? changeLayout(wins, 2, spares());
    if (visible(back).length < 2) return say('Open another session to split the view');
    setWork(follow(back, L.focused, focus));
  };

  /** The sidebar's Layout key. The focused session stays in view. */
  const setWindows = (n: number) => {
    setAppView('lanes');
    if (n === panes.length) return;
    if (n === 1) return toggleSplit();
    const next = changeLayout(wins, n, spares());
    if (visible(next).length < n) say('Open another session to add it here');
    setWork(follow(next, L.focused, L.focused));
  };

  // Screenshots can open a specific screen.
  const dealt = useRef(false);
  useEffect(() => {
    if (!L.lanes.length) return;
    if (initial === 'blank') {
      const b = L.lanes.find((l) => l.blank);
      if (b && b.id !== L.focused) window.quill.focusLane(b.id);
    }
    // The start screen in a narrow pane: the blank session left, the focused (or a working) one right; focus stays put.
    if (initial === 'blank-split' && panes.length < 2) {
      const b = L.lanes.find((l) => l.blank);
      const other = L.lanes.find((l) => l.id === L.focused && !l.blank) ?? L.lanes.find((l) => !l.blank && l.status === 'working');
      if (b && other) setWork(fromSlots([b.id, other.id]));
    }
    if (initial === 'agent') {
      const withAgent = L.lanes.find((l) => l.agents > 0);
      if (withAgent && withAgent.id !== L.focused && !initialAgentShown) window.quill.focusLane(withAgent.id);
    }
    if ((initial === 'split' || initial === 'stacked') && panes.length < 2) {
      const other = L.lanes.find((l) => l.id !== L.focused && l.status === 'working');
      if (other) setWork(fromSlots(initial === 'split' ? [L.focused, other.id] : [L.focused, null, other.id]));
    }
    // The 2x2 grid: four sessions, focus on one that is working so a waiting box shows in a pane without the keyboard.
    if (initial === 'grid' && panes.length < 4) {
      const four = L.lanes.filter((l) => !l.blank).slice(0, 4);
      if (four.length === 4) {
        setWork(fromSlots(packSlots(four.map((l) => l.id))));
        const calm = four.find((l) => l.status === 'working');
        if (calm && calm.id !== L.focused) window.quill.focusLane(calm.id);
      }
    }
    if (initial.startsWith('tabs') && !dealt.current) {
      dealt.current = true;
      const ids = L.lanes.filter((l) => !l.blank).map((l) => l.id);
      const deal = initial.startsWith('tabs-grid') ? [[0, 4, 5], [1, 6], [2], [3, 7]] : [[0, 2, 3], [1, 4]];
      const stacks = deal.map((at) => at.flatMap((i) => ids[i] ?? []));
      setWork(settle({ slots: stacks.map((st) => st[0] ?? null), stacks }));
      if (ids[1]) window.quill.focusLane(ids[1]);
    }
    // focus-tl / tr / bl / br: that window of four large. focus-rest: the cards of a stopped, a new and a finished session.
    const windowsView = WINDOW_VIEWS[initial];
    if (windowsView && !dealt.current) {
      const named = (n: string) => L.lanes.find((l) => l.name.includes(n))?.id ?? null;
      const ids = windowsView.names.map(named);
      if (ids.some((id, q) => !id && windowsView.names[q])) return;
      dealt.current = true;
      if (initial === 'quiet-marks') drafts.current[ids[3]!] = 'Hold the export change back until the migration note is reviewed';
      const slots = ids.length === 4 ? ids : packSlots(ids as string[]);
      const extra = initial.startsWith('focus-') && ids.length === 4 ? L.lanes.filter((l) => !ids.includes(l.id) && !l.blank).slice(0, 3).map((l) => l.id) : [];
      const tabs = (id: string) => windowsView.tabs?.[ids.indexOf(id)]?.slice(1).flatMap((n) => named(n) ?? []) ?? [];
      setWork(settle({ slots, stacks: slots.map((id, q) => (id ? [id, ...tabs(id), ...(q === 1 ? extra.slice(0, 1) : q === 2 ? extra.slice(1) : [])] : [])) }));
      if (/^focus-|-focus$/.test(initial)) setFocusedAt(ids.length);
      const at = ids[windowsView.on]!;
      if (at !== L.focused) window.quill.focusLane(at);
    }
  }, [L.lanes.length, L.focused]);
  useEffect(() => {
    if ((initial === 'changes' || initial === 'changes-revert' || initial === 'changes-unified') && L.focused) setViews((v) => ({ ...v, [L.focused]: { tab: 'changes' } }));
    // Changes, side by side, with one hunk already reverted (demo runs never write files, so it is seeded).
    if (initial === 'changes-revert' && L.focused) {
      seedReverted(L.focused, 'src/reach/hero.copy.ts', {
        at: 10,
        oldStart: 11,
        newStart: 11,
        oldLines: ["  'Texts land from your store number',", "  'One inbox for every location',", "  'Opt-outs handled for you',"],
        newLines: ["  'Texts land from your store number',", "  'One inbox for all your stores',", "  'Opt-outs handled for you',"],
        rows: [
          { kind: 'ctx', text: "  'Texts land from your store number',", n: 11 },
          { kind: 'del', text: "  'One inbox for every location',", n: 12 },
          { kind: 'add', text: "  'One inbox for all your stores',", n: 12 },
          { kind: 'ctx', text: "  'Opt-outs handled for you',", n: 13 },
        ],
        label: 'lines 11-13',
        note: "User reverted lines 11-13 of src/reach/hero.copy.ts back to the last commit's text (hunk 2 of 3 in the diff)",
      });
    }
    if (initial === 'changes-unified') store.set('quill.diffLayout', 'unified');
    // Follow edits: on, with the file the demo edit lands in already open.
    if (initial === 'follow-edits' && L.focused) setViews((v) => ({ ...v, [L.focused]: { tab: 'chat', file: 'src/reach/hero.copy.ts', followEdits: true } }));
    // Files: the rail's tree with a file previewed beside the chat (the first one this session edited).
    const st = states[L.focused];
    if (initial.startsWith('files') && st && !views[L.focused]?.file) {
      const [ed] = splitTouched(st.touched, st.root);
      setViews((v) => ({ ...v, [L.focused]: { tab: 'chat', file: ed[0] ?? 'README.md' } }));
      seedUnsaved(L.focused, 'src/App.tsx', 'export function App() {\n  return <main className="app" />;\n}\n');
    }
  }, [L.focused, !!states[L.focused]]);

  const viewOf = (id: string): LaneView => views[id] ?? DEFAULT_VIEW;

  /** A session's state with its entries, the same object while neither changed (Pane is memoised on it). */
  const mergedCache = useRef(new Map<string, { st: WireState; en: Entry[]; m: WireState }>());
  const stateOf = (id: string): WireState | undefined => {
    const st = states[id];
    if (!st) return undefined;
    const en = entries[id] ?? NO_ENTRIES;
    const c = mergedCache.current.get(id);
    if (c && c.st === st && c.en === en) return c.m;
    const m = { ...st, entries: en };
    mergedCache.current.set(id, { st, en, m });
    return m;
  };
  for (const id of mergedCache.current.keys()) if (!states[id]) mergedCache.current.delete(id);
  /** The session whose state the window has for the focus: the picked one once its state is here, else the one
   *  main still has focused (a pick waiting on its push keeps the rail, Details and keys coherent for that frame). */
  const stateFocus = states[L.focused] ? L.focused : wire.L.focused;
  const s = stateOf(stateFocus);
  /** Each session's pane callbacks, created once (they call the latest handlers through paneAct). */
  const paneAct = useRef({ growFrom: (_id: string) => {}, closePane: (_id: string) => {}, requestClose: (_id: string) => {}, focusMode: (_id: string) => {} });
  const paneFns = useRef(new Map<string, { split: () => void; close: () => void; exit: () => void; focusMode: () => void; setView: (patch: Partial<LaneView>) => void }>());
  const fnsFor = (id: string) => {
    let f = paneFns.current.get(id);
    if (!f) {
      f = {
        split: () => paneAct.current.growFrom(id),
        close: () => paneAct.current.closePane(id),
        exit: () => paneAct.current.requestClose(id),
        focusMode: () => paneAct.current.focusMode(id),
        setView: (patch) => setViews((v) => ({ ...v, [id]: { ...(v[id] ?? DEFAULT_VIEW), ...patch } })),
      };
      paneFns.current.set(id, f);
    }
    return f;
  };
  const onRewind = useCallback((a: RewindAsk & { laneId: string }) => setRewindAsk(a), []);

  // One key listener for the app's life; it reads current state through a ref.
  const live = useRef({ s, L, displayOrder, appView, panes, slots, wins, views, focusMode, strip: false, filesOverlay, detailsThin, detailsAuto });
  live.current = { s, L, displayOrder, appView, panes, slots, wins, views, focusMode, strip: live.current?.strip ?? false, filesOverlay, detailsThin, detailsAuto };
  const splitRef = useRef(toggleSplit);
  splitRef.current = toggleSplit;
  const openSettings = useCallback(() => setSettingsOpen('accounts'), []);
  const liveLane = useCallback((sid: string, not: string) => live.current.L.lanes.find((l) => l.sessionId === sid && l.id !== not)?.id, []);
  const laneById = useMemo(() => new Map(L.lanes.map((l) => [l.id, l])), [L.lanes]);
  /** Each session's project's own Display, for its pane and Details; the rail keeps the app's. */
  const displayOf = useMemo(() => {
    const by = new Map(L.userProjects?.map((p) => [p.id, p.display]));
    return new Map(L.lanes.map((l) => [l.id, l.projectId && !FIXED_LOOK ? by.get(l.projectId) : undefined]));
  }, [L.lanes, L.userProjects]);
  const orderIndex = useMemo(() => new Map(displayOrder.map((l, i) => [l.id, i])), [displayOrder]);
  const openOtherRef = useRef(openOther);
  openOtherRef.current = openOther;
  /** Ctrl J and the Go menu: the next session that needs you (in another pane while split). */
  const nextNeedsYou = () => {
    const { displayOrder, L } = live.current;
    // Every blocker in the rail's order, so repeated presses walk the same loop; the toast says what each is.
    const blocked = displayOrder.filter((l) => blockerOf(l));
    if (!blocked.length) return say('Nothing needs you');
    const i = blocked.findIndex((l) => l.id === L.focused);
    const next = blocked[(i + 1) % blocked.length];
    openOtherRef.current(next.id);
    say(`${next.name}: ${blockerOf(next)}${blocked.length > 1 ? ` (${blocked.indexOf(next) + 1} of ${blocked.length})` : ''}`);
  };
  /** Alt Z and the View menu: soft-wrap long lines everywhere code is shown (like VS Code); remembered. */
  const toggleWrap = () => {
    const on = !getWrap();
    setWrap(on);
    say(on ? 'Wrapping long lines' : 'Not wrapping long lines');
  };
  /** Ctrl Shift E and the View menu: the file tree under the session list (in strip mode, over the panes). */
  const toggleFiles = () => {
    if (live.current.strip) setFilesOverlay((v) => !v);
    else toggleRailFiles();
  };
  const tabRing = useRef<string[]>(undefined);
  useEffect(() => {
    const done = (e: Event) => (!(e instanceof KeyboardEvent) || e.key === 'Control') && (tabRing.current = undefined);
    window.addEventListener('keyup', done, true);
    window.addEventListener('blur', done);
    return () => {
      window.removeEventListener('keyup', done, true);
      window.removeEventListener('blur', done);
    };
  }, []);
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      const { s, L, displayOrder, appView, panes, slots, wins, views } = live.current;
      const onLanes = appView === 'lanes';
      if (!s || modalOpen()) return; // dialogs own the keyboard
      const el = ev.target as HTMLElement | null;
      if (ev.defaultPrevented && el?.closest('.ed-host')) return; // the file editor used the key (Ctrl+I, Ctrl+F, Esc...)
      // The pane you're typing in, not whichever lane is focused in main. One just switched away still has the keyboard for a frame.
      // Nor a card's header: its session is not the one you are in.
      const here = el?.closest<HTMLElement>('[data-pane]:not([inert], .carded)')?.dataset.pane ?? L.focused;
      const hereBusy = L.lanes.find((l) => l.id === here);
      const pane = apis.current[here];
      const inField = !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
      const ctrl = ev.ctrlKey && !ev.altKey && !ev.metaKey;
      // In the file editor, editor-habit keys (Save All / Save As, new tab, open) must not swap the app,
      // start a session or expand the transcript under your typing.
      const lk = ev.key.toLowerCase();
      if (ctrl && el?.closest('.ed-host') && (lk === 't' || lk === 'o' || (ev.shiftKey && lk === 's'))) {
        ev.preventDefault();
        if (lk === 's') say('Ctrl+S saves this file');
        return;
      }
      // Ctrl+K / Ctrl+Shift+P: the command palette (Palette.tsx). The prompt keeps Ctrl+K (kill to the end of the
      // line, as in the CLI) while there is text after the caret; it lets the key through otherwise.
      if (ctrl && !ev.defaultPrevented && ((!ev.shiftKey && lk === 'k') || (ev.shiftKey && lk === 'p')) && !el?.closest('.ed-host')) {
        ev.preventDefault();
        window.dispatchEvent(new Event(OPEN_PALETTE));
        return;
      }
      if (ctrl && /^[1-9]$/.test(ev.key)) {
        const l = displayOrder[Number(ev.key) - 1];
        if (l) {
          focusSession(l.id, true);
          setAppView('lanes');
        }
        ev.preventDefault();
        return;
      }
      if (ctrl && ev.key === 'Tab' && displayOrder.length > 1) {
        // One ring while Ctrl is held: a session that opens or closes meanwhile must not shift the walk.
        tabRing.current ??= displayOrder.map((l) => l.id);
        const ring = tabRing.current.filter((id) => L.lanes.some((l) => l.id === id));
        const i = ring.indexOf(L.focused);
        const n = ring.length;
        focusSession(ring[(i + (ev.shiftKey ? n - 1 : 1)) % n], true);
        setAppView('lanes');
        ev.preventDefault();
        return;
      }
      // Ctrl PageUp / PageDown: the tab before / after in this window.
      if (ctrl && !ev.shiftKey && !ev.defaultPrevented && (ev.key === 'PageUp' || ev.key === 'PageDown') && onLanes) {
        const tabs = wins.stacks[find(wins, here)] ?? [];
        if (tabs.length > 1) tabFns.pick(tabs[(tabs.indexOf(here) + (ev.key === 'PageUp' ? tabs.length - 1 : 1)) % tabs.length]);
        ev.preventDefault();
        return;
      }
      if (ctrl && ev.key === '\\') {
        splitRef.current();
        setAppView('lanes');
        ev.preventDefault();
        return;
      }
      // Ctrl Shift M: this window large, the others as cards; again, back. A terminal sends it as Enter, so the CLI has no key there.
      if (ctrl && ev.shiftKey && lk === 'm' && !ev.defaultPrevented && onLanes) {
        paneAct.current.focusMode(L.focused);
        ev.preventDefault();
        return;
      }
      if (ctrl && !ev.shiftKey && ev.key.toLowerCase() === 'j' && !ev.defaultPrevented) {
        nextNeedsYou();
        ev.preventDefault();
        return;
      }
      // Alt Left / Right / Up / Down: to the pane on that side (Up / Down only when panes are stacked).
      const paneKey = { ArrowLeft: 0, ArrowRight: 1, ArrowUp: 2, ArrowDown: 3 }[ev.key];
      if (ev.altKey && !ev.ctrlKey && !ev.shiftKey && paneKey !== undefined && onLanes && panes.length > 1) {
        const cells = slotCells(slots);
        const mine = cellsOf(cells, here);
        const to = mine
          .map((q) => cells[paneKey < 2 ? (paneKey ? q | 1 : q & 2) : paneKey === 3 ? q | 2 : q & 1])
          .find((x) => x && x !== here);
        if (to) focusSession(to, true);
        if (to || paneKey < 2) ev.preventDefault();
        if (to || paneKey < 2) return;
      }
      // Alt Up / Down with no pane that way: the previous / next prompt of the chat. Not from another field or a waiting
      // box, nor from a prompt of several lines.
      if (ev.altKey && !ev.ctrlKey && !ev.shiftKey && !ev.metaKey && (ev.key === 'ArrowUp' || ev.key === 'ArrowDown') && onLanes && pane && !ev.defaultPrevented) {
        const input = pane.input();
        if ((inField && el !== input) || el?.closest('.pcard') || input?.value.includes('\n')) return;
        ev.preventDefault();
        pane.jumpTurn(ev.key === 'ArrowUp' ? -1 : 1);
        return;
      }
      // Ctrl+Shift+X: a part of the screen into this session's prompt (Snip.tsx).
      if (ctrl && ev.shiftKey && lk === 'x') {
        ev.preventDefault();
        void snipRef.current(here);
        return;
      }
      // Alt 1 / 2 / 3: Chat, Changes, Terminal in the pane you're in (Changes needs a project).
      if (ev.altKey && !ev.ctrlKey && !ev.shiftKey && /^[1-3]$/.test(ev.key) && onLanes) {
        const tab = TAB_ORDER[Number(ev.key) - 1];
        const lane = L.lanes.find((l) => l.id === here);
        if (lane && (tab === 'chat' || tab === 'terminal' || !noProject(lane.root))) setViews((v) => ({ ...v, [here]: { ...(v[here] ?? { tab: 'chat' }), tab } }));
        ev.preventDefault();
        return;
      }
      // Ctrl+` (VS Code's): the Terminal tab, or back to Chat from it; Ctrl+Shift+` a new terminal there.
      if (ev.ctrlKey && !ev.altKey && (ev.key === '`' || ev.code === 'Backquote') && onLanes && here) {
        const cur = views[here]?.tab ?? 'chat';
        if (ev.shiftKey) {
          setViews((v) => ({ ...v, [here]: { ...(v[here] ?? { tab: 'chat' }), tab: 'terminal' } }));
          setTimeout(() => window.dispatchEvent(new CustomEvent(NEW_TERMINAL_EVENT, { detail: here })), cur === 'terminal' ? 0 : 120);
        } else setViews((v) => ({ ...v, [here]: { ...(v[here] ?? { tab: 'chat' }), tab: cur === 'terminal' ? 'chat' : 'terminal' } }));
        ev.preventDefault();
        return;
      }
      // Alt Z: soft-wrap long lines everywhere code is shown (like VS Code); remembered.
      if (ev.altKey && !ev.ctrlKey && !ev.shiftKey && !ev.metaKey && (ev.code === 'KeyZ' || ev.key.toLowerCase() === 'z')) {
        toggleWrap();
        ev.preventDefault();
        return;
      }
      if (ev.key === 'F2' && !inField && !ev.ctrlKey && !ev.altKey) {
        window.dispatchEvent(new CustomEvent(RENAME_EVENT, { detail: L.focused }));
        ev.preventDefault();
        return;
      }
      // Ctrl , : Settings, as most Windows apps.
      if (ctrl && !ev.shiftKey && ev.key === ',') {
        setSettingsOpen((o) => (o ? undefined : 'accounts'));
        ev.preventDefault();
        return;
      }
      // Ctrl Shift N: a new session.
      if (ctrl && ev.shiftKey && ev.key.toLowerCase() === 'n') {
        window.quill.newLane();
        ev.preventDefault();
        return;
      }
      // Ctrl Shift T: the last closed session back (as a browser reopens a closed tab).
      if (ctrl && ev.shiftKey && ev.key.toLowerCase() === 't') {
        window.quill.reopenLane();
        ev.preventDefault();
        return;
      }
      // Ctrl T: the task list. Details owns it (2026-11-24), so the key opens the full column on the plan's steps.
      if (ctrl && !ev.shiftKey && ev.key.toLowerCase() === 't' && onLanes) {
        store.set(DETAILS_KEY, '1');
        setInspecting(true);
        if (live.current.detailsThin) holdDetailsFocus();
        toggleDetailsThin(false);
        revealPlan(here);
        ev.preventDefault();
        return;
      }
      // Ctrl O: transcript mode, as in the CLI.
      if (ctrl && !ev.shiftKey && ev.key.toLowerCase() === 'o' && onLanes) {
        pane?.toggleExpand();
        ev.preventDefault();
        return;
      }
      // A followed session is read-only: the keys that would act on it say so instead.
      if (onLanes && hereBusy?.following && !ev.defaultPrevented && !el?.closest('.pcard')) {
        if (ev.key === 'Escape' && hereBusy.status === 'working') {
          ev.preventDefault();
          if (!pane?.escape()) say(FOLLOW_NOTE); // Esc still closes an agent view first
          return;
        }
        const interruptKey = hereBusy.status === 'working' && ctrl && !ev.shiftKey && ['b', 'c'].includes(ev.key.toLowerCase()) && !window.getSelection()?.toString();
        const modeKey = ev.key === 'Tab' && ev.shiftKey && !ev.ctrlKey && (ev.target === pane?.input() || ev.target === document.body || !inField);
        if (interruptKey || modeKey) {
          ev.preventDefault();
          say(FOLLOW_NOTE);
          return;
        }
      }
      // Ctrl B: the running command (or agent) goes to the background and the turn goes on, as in the CLI.
      if (ctrl && !ev.shiftKey && ev.key.toLowerCase() === 'b' && onLanes && hereBusy?.status === 'working') {
        ev.preventDefault();
        window.quill.backgroundTasks(here).then(
          (ok) => say(ok ? 'Running in the background' : 'Nothing running to move to the background'),
          () => {},
        );
        return;
      }
      if (ctrl && !ev.shiftKey && ev.key.toLowerCase() === 'i') {
        if (!live.current.detailsAuto) holdDetailsFocus();
        toggleInspector();
        ev.preventDefault();
        return;
      }
      // Ctrl Shift I: the same as Ctrl I (and shows Details if hidden).
      if (ctrl && ev.shiftKey && ev.key.toLowerCase() === 'i') {
        if (!live.current.detailsAuto) holdDetailsFocus();
        detailsThinRef.current();
        ev.preventDefault();
        return;
      }
      // Ctrl Shift L: expand / collapse the session list (rail <-> strip).
      if (ctrl && ev.shiftKey && ev.key.toLowerCase() === 'l') {
        railToggleRef.current();
        ev.preventDefault();
        return;
      }
      // Ctrl Shift D: dense transcript (smaller rows, tighter gaps); remembered on this machine (viewPrefs).
      if (ctrl && ev.shiftKey && ev.key.toLowerCase() === 'd') {
        say(toggleDense() ? 'Dense transcript' : 'Normal transcript');
        ev.preventDefault();
        return;
      }
      // Ctrl P: the rail's session filter (the strip expands to show it). Lower layers (the / menu, list
      // dialogs) use Ctrl P as up and stop it first.
      if (ctrl && !ev.shiftKey && ev.key.toLowerCase() === 'p' && !ev.defaultPrevented && !el?.closest('.ed-host')) {
        ev.preventDefault();
        if (live.current.strip) railToggleRef.current();
        setTimeout(() => window.dispatchEvent(new CustomEvent(RAIL_FILTER_EVENT)), live.current.strip ? 60 : 0);
        return;
      }
      // Ctrl Shift E: show / hide the file tree under the session list (in strip mode, over the panes).
      if (ctrl && ev.shiftKey && ev.key.toLowerCase() === 'e') {
        toggleFiles();
        ev.preventDefault();
        return;
      }
      // Ctrl C interrupts only when nothing is selected anywhere (page or field) to copy.
      if (ctrl && ev.key.toLowerCase() === 'c' && hereBusy?.status === 'working' && onLanes) {
        const f = el as HTMLInputElement | null;
        const fieldSel = inField && f && typeof f.selectionStart === 'number' && f.selectionStart !== f.selectionEnd;
        if (!fieldSel && !window.getSelection()?.toString()) {
          ev.preventDefault();
          if (inField && Date.now() - lastCtrlC.current > 600) {
            lastCtrlC.current = Date.now();
            arm(here, 'ctrl+c again to interrupt');
            return;
          }
          lastCtrlC.current = 0;
          arm(here, '');
          window.quill.interrupt(here);
          say(`Interrupted ${hereBusy?.name ?? 'the session'}`);
        }
        return;
      }
      // Esc closes strip mode's file overlay before it does anything else.
      if (ev.key === 'Escape' && live.current.strip && live.current.filesOverlay && !ev.defaultPrevented) {
        setFilesOverlay(false);
        ev.preventDefault();
        return;
      }
      // Esc in an agent view goes back to the chat; it never interrupts from there.
      if (ev.key === 'Escape' && onLanes && !ev.defaultPrevented && !el?.closest('.pcard') && pane?.escape()) {
        ev.preventDefault();
        return;
      }
      // Esc interrupts a busy lane. The prompt does it on one press (as the CLI); other fields take a second press.
      if (ev.key === 'Escape' && !ev.defaultPrevented && hereBusy?.status === 'working' && onLanes) {
        if (inField && Date.now() - lastEsc.current > 600) {
          lastEsc.current = Date.now();
          arm(here, 'esc again to interrupt');
          return;
        }
        lastEsc.current = 0;
        arm(here, '');
        window.quill.interrupt(here);
        say(`Interrupted ${hereBusy?.name ?? 'the session'}`);
        return;
      }
      // Nothing else took this Esc: focus mode ends. Not from a field, bar an empty prompt (Composer's cancel lets it through).
      if (ev.key === 'Escape' && !ev.defaultPrevented && onLanes && live.current.focusMode && (!inField || el === pane?.input()) && !el?.closest('.pcard, [role="menu"], [role="listbox"]')) {
        paneAct.current.focusMode(L.focused);
        ev.preventDefault();
        return;
      }
      // Not while a box waits: it replaces the prompt and owns Shift Tab (allow all edits / auto-accept).
      if (onLanes && ev.key === 'Tab' && ev.shiftKey && !ev.ctrlKey && (ev.target === pane?.input() || ev.target === document.body) && !document.querySelector(`[data-pane="${here}"] .pcard`)) {
        ev.preventDefault();
        window.quill.cycleMode(here);
        return;
      }
      // Ctrl Shift F: follow edits in the pane you're in.
      if (ctrl && ev.shiftKey && ev.key.toLowerCase() === 'f' && onLanes) {
        pane?.toggleFollowEdits();
        ev.preventDefault();
        return;
      }
      // Alt [ / Alt ]: the walkthrough's previous / next step (before [ and ], which jump between prompts).
      if (ev.altKey && !ev.ctrlKey && !ev.metaKey && (ev.code === 'BracketLeft' || ev.code === 'BracketRight') && onLanes && pane?.walk(ev.code === 'BracketRight' ? 1 : -1)) {
        ev.preventDefault();
        return;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // The rail is a strip below STRIP_BELOW or while two panes share the window (ADR 0020).
  // The narrow views fake the width for screenshots (the snapshot window is 1600 wide).
  const autoStrip = winWidth < STRIP_BELOW || panes.filter((id) => states[id]).length > 1 || /^(narrow|strip)/.test(initial);
  // A manual expand / collapse wins until the user toggles back or the window state comes round to it.
  // Only a real change counts: not the first render, nor the panes and states filling in at startup
  // (that would wipe the saved choice on every launch).
  const wired = panes.length > 0 && panes.every((id) => states[id]);
  const prevAuto = useRef<boolean | null>(null);
  useEffect(() => {
    if (!wired) return;
    const prev = prevAuto.current;
    prevAuto.current = autoStrip;
    if (prev === null || prev === autoStrip) return;
    if (railPick && (railPick === 'strip') === autoStrip) {
      setRailPick('');
      store.set(RAIL_KEY, '');
    }
  }, [autoStrip, wired]);
  const strip = railPick ? railPick === 'strip' : autoStrip;
  /** Swapped since the window settled: neither form slides in on launch. */
  const railMoved = useRef(false);
  const wasStrip = useRef(strip);
  if (wasStrip.current !== strip) {
    wasStrip.current = strip;
    railMoved.current = prevAuto.current !== null;
  }
  stripRef.current = strip;
  const toggleRail = () => {
    const next = strip ? 'open' : 'strip';
    const v = (next === 'strip') === autoStrip ? '' : next;
    setRailPick(v);
    store.set(RAIL_KEY, v);
  };
  railToggleRef.current = toggleRail;
  // The rail's own menu (Collapse the rail) asks through an event.
  useEffect(() => {
    const on = () => railToggleRef.current();
    window.addEventListener(RAIL_TOGGLE_EVENT, on);
    return () => window.removeEventListener(RAIL_TOGGLE_EVENT, on);
  }, []);
  detailsThinRef.current = () => {
    if (!inspecting) {
      store.set(DETAILS_KEY, '1');
      setInspecting(true);
      toggleDetailsThin(true);
    } else toggleDetailsThin();
  };
  // The file overlay belongs to the strip: it closes when the strip goes (wider window, unsplit).
  useEffect(() => {
    if (!strip) setFilesOverlay(false);
  }, [strip]);

  const waiting = displayOrder.filter(needsYou);
  const others = waiting.filter((l) => !L.visible.includes(l.id) || appView !== 'lanes');
  const working = L.lanes.filter((l) => l.status === 'working').length;
  const finished = L.lanes.filter((l) => l.status === 'done' && l.unread).length; // finished stays the resting state, so count only the unread ones
  const shownPanes = panes;
  const split = shownPanes.length > 1;
  const cells = slotCells(slots);
  live.current.strip = strip;
  /** The windows' shares: your dividers', or focus mode's while it is on. */
  const share = large ? focusTracks(slots, large) : paneSplit;
  paneAct.current = { growFrom: (id) => growFrom(id), closePane: (id) => closePane(id), requestClose: (id) => requestClose(id), focusMode: (id) => toggleFocusMode(id) };

  const tabAct = useRef<TabActions>(undefined);
  tabAct.current = {
    pick: (id) => {
      if (id !== L.focused) openLane(id);
      focusTab(id);
    },
    close: closeTab,
    add: (beside, id) => {
      const q = find(wins, beside);
      if (q < 0) return;
      setWork(settle(add(wins, q, id)));
      focusSession(id);
      focusTab(id);
    },
    split: (id) => {
      growFrom(id);
      if (panes.length <= 1) focusTab(id);
    },
    closeWindow: closePane,
    focus: toggleFocusMode,
  };
  const tabFns = useMemo<TabActions>(() => ({ pick: (id) => tabAct.current?.pick(id), close: (id) => tabAct.current?.close(id), add: (b, id) => tabAct.current?.add(b, id), split: (id) => tabAct.current?.split(id), closeWindow: (id) => tabAct.current?.closeWindow(id), focus: (id) => tabAct.current?.focus(id) }), []);
  // Tabs coming and going, for as long as their motion takes. A closed session is off the list already: its last summary draws it.
  const winsBefore = useRef(wins);
  const lanesBefore = useRef(laneById);
  const moves = useMemo(() => {
    const { opened, closed } = tabMoves(winsBefore.current, wins);
    winsBefore.current = wins;
    return { from: performance.now(), opened, closed: closed.flatMap((c) => { const l = laneById.get(c.id) ?? lanesBefore.current.get(c.id); return l ? [{ ...c, l }] : []; }) };
  }, [wins]);
  useEffect(() => void (lanesBefore.current = laneById), [laneById]);
  const [movedTo, setMovedTo] = useState(wins);
  useEffect(() => {
    const t = setTimeout(() => setMovedTo(wins), TAB_MS);
    return () => clearTimeout(t);
  }, [wins]);
  const moving = movedTo !== wins && moves.opened.length + moves.closed.length > 0 ? moves : undefined;
  const tabsCtx = useMemo(() => ({ wins, lanes: displayOrder, large, moves: moving, act: tabFns }), [wins, displayOrder, large, moving]);

  // Panes: the ones on screen, plus the last few shown kept mounted but hidden (display none, inert), so going
  // back to one shows it at once with its transcript, scroll and folds as you left them. Rendered in a stable
  // order (grid placement is by style), so no pane's DOM moves when another comes or goes.
  const shownSet = new Set(shownPanes);
  const recentPanes = useRef<string[]>([]);
  recentPanes.current = [...shownPanes, ...recentPanes.current.filter((id) => !shownSet.has(id))].slice(0, shownPanes.length + KEEP_MOUNTED * 2);
  const keptPanes = recentPanes.current.filter((id) => !shownSet.has(id) && states[id] && laneById.has(id)).slice(0, KEEP_MOUNTED);
  const mountOrder = useRef<string[]>([]);
  const mounted = new Set([...shownPanes, ...keptPanes]);
  mountOrder.current = [...mountOrder.current.filter((id) => mounted.has(id)), ...[...mounted].filter((id) => !mountOrder.current.includes(id))];

  // The focused session's pieces for the rail and Details: its state without the transcript (they never read
  // entries), so a streamed delta does not re-render them, and memoised props.
  const stF = states[stateFocus];
  const meF = laneById.get(stateFocus);
  const raceF = laneById.get(L.focused)?.race;
  const detailsState = useRef<WireState | undefined>(undefined);
  const was = detailsState.current;
  if (stF !== was && (!stF || !was || DETAILS_KEYS.some((k) => stF[k] !== was[k]))) detailsState.current = stF;
  const stD = detailsState.current;
  useEffect(() => {
    if (stF) noteTokens(stF);
  }, [stF]);
  // Details gets the focused session plus the ones it is linked with or watches; the same array while none changed.
  const kinRef = useRef<LanesWire['lanes']>([]);
  const kin = meF ? [meF, ...L.lanes.filter((x) => x.id !== meF.id && (x.orchestratorId === meF.id || x.id === meF.orchestratorId || meF.peers?.some((p) => p.id === x.id) || meF.watching?.some((w) => w.id === x.id)))] : [];
  if (kin.length !== kinRef.current.length || kin.some((x, i) => x !== kinRef.current[i])) kinRef.current = kin;
  const detailsLanes = kinRef.current;
  /** The session's project, for Details' Notes: the same array while nothing in it changed (each push is a new copy). */
  const projF = L.userProjects?.find((p) => p.id === meF?.projectId);
  const projKey = JSON.stringify(projF);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const detailsProjects = useMemo(() => (projF ? [projF] : undefined), [projKey]);
  const detailsL = useMemo<LanesWire>(
    () => ({ lanes: detailsLanes, focused: stateFocus, visible: [], limitsByAccount: L.limitsByAccount, accounts: L.accounts, codexAccount: L.codexAccount, agyAccount: L.agyAccount, defaultAccountId: L.defaultAccountId, github: L.github, userProjects: detailsProjects }),
    [detailsLanes, detailsProjects, stateFocus, L.limitsByAccount, L.accounts, L.codexAccount, L.agyAccount, L.defaultAccountId, L.github],
  );
  /** Council is no session's: its Details keep the app's Display. */
  const detailsDisplay = appView === 'council' ? undefined : displayOf.get(stateFocus);
  const detailsScope = useDisplayScope(detailsDisplay);
  const detailsTab = useMemo(() => ({ ...detailsScope, ...(meF?.color && { '--tab': meF.color }) }) as React.CSSProperties, [detailsScope, meF?.color]);
  const editedF = useMemo(() => (stF ? splitTouched(stF.touched, stF.root)[0] : []), [stF?.touched, stF?.root]);
  const selectedF = views[stateFocus]?.file;
  /** The rail tree's file: previewed beside the chat (the tree's file, not the walkthrough step, takes the column). */
  const openFromTree = useCallback((rel: string) => {
    const id = live.current.L.focused;
    setAppView('lanes');
    window.quill.walkClose(id);
    fnsFor(id).setView({ tab: 'chat', file: rel, line: undefined });
  }, []);
  /** Strip mode's overlay closes once a file opens. */
  const openFromOverlay = useCallback((rel: string) => {
    openFromTree(rel);
    setFilesOverlay(false);
  }, []);
  const mentionFromTree = useCallback((rel: string) => apis.current[live.current.L.focused]?.mention(rel), []);
  const railFilesNode = useMemo(
    () => (stF ? <RailFiles laneId={stF.laneId} root={stF.root} touched={stF.touched} busy={!!stF.busy} selected={selectedF} onOpen={openFromTree} onMention={mentionFromTree} /> : null),
    [stF?.laneId, stF?.root, stF?.touched, stF?.busy, selectedF],
  );
  const overlayFilesNode = useMemo(
    () => (stF ? <RailFiles laneId={stF.laneId} root={stF.root} touched={stF.touched} busy={!!stF.busy} selected={selectedF} onOpen={openFromOverlay} onMention={mentionFromTree} /> : null),
    [stF?.laneId, stF?.root, stF?.touched, stF?.busy, selectedF],
  );
  const toggleRailStable = useCallback(() => railToggleRef.current(), []);
  const collapseDetails = useCallback(() => toggleDetailsThin(true), []);
  const expandDetails = useCallback((section?: string) => {
    if (section) detailsNext.group = section;
    toggleDetailsThin(false);
  }, []);

  // The menus (MenuBar.tsx): each item calls the function its shortcut runs. Built with useMemo so the
  // memoised bar re-renders only when a value it shows changes; its functions call the latest handlers (menuAct).
  const focusedEntries = entries[L.focused];
  const lastAsk = useMemo(() => {
    const en = focusedEntries ?? NO_ENTRIES;
    for (let i = en.length - 1; i >= 0; i--) {
      const e = en[i];
      if (e?.kind === 'user' && e.uuid && e.id !== undefined) return e;
    }
    return undefined;
  }, [focusedEntries]);
  const menuAct = useRef({ toggleSplit, requestClose, toggleRail, toggleInspector, toggleFiles, toggleWrap, nextNeedsYou, setWindows, appView, lastAsk });
  menuAct.current = { toggleSplit, requestClose, toggleRail, toggleInspector, toggleFiles, toggleWrap, nextNeedsYou, setWindows, appView, lastAsk };
  const windowsStable = useCallback((n: number) => menuAct.current.setWindows(n), []);
  const busyF = !!stF?.busy;
  const followingF = !!meF?.following;
  const compactF = compactRuleOf(meF);
  const filesOn = strip ? filesOverlay : railFiles;
  const canWorktree = !!meF && !noProject(meF.root);
  const menuApp = useMemo<MenuApp>(
    () => ({
      projects: (L.userProjects ?? []).map((p) => ({ id: p.id, name: p.name })),
      sessions: displayOrder,
      focusedId: L.focused,
      focusedRoot: (() => { const f = L.lanes.find((l) => l.id === L.focused); const r = f ? f.worktree?.repo ?? f.root : undefined; return r && !noProject(r) ? r : undefined; })(),
      busy: busyF,
      following: followingF,
      compactOff: compactF.off,
      compactTitle: compactF.title,
      compactLabel: compactF.label,
      canFork: !busyF && !!lastAsk,
      verifyOn: !!meF?.verify,
      toggleVerify: () => window.quill.setVerify(live.current.L.focused, !live.current.L.lanes.find((x) => x.id === live.current.L.focused)?.verify),
      canWorktree,
      split,
      railOpen: !strip,
      detailsOn: inspecting,
      detailsThin,
      filesOn,
      waiting: displayOrder.filter((l) => blockerOf(l)).length,
      servers: L.lanes.reduce((n, l) => n + l.ports.length, 0),
      crashed: L.lanes.reduce((n, l) => n + (l.crashed?.length ?? 0), 0),
      linked: L.lanes.filter((l) => linkInfo(L.lanes, l.id)).length,
      claudeVersion: stF?.version,
      agents: { claude: L.accounts.length > 0, codex: !!L.codexAccount, antigravity: !!L.agyAccount },
      paneNow: () => apis.current[live.current.L.focused],
      withPane: (fn) => {
        const go = () => {
          const p = apis.current[live.current.L.focused];
          if (p) fn(p);
        };
        if (menuAct.current.appView === 'lanes') return go();
        setAppView('lanes');
        setTimeout(go, 50); // the pane mounts first
      },
      snip: () => void snipRef.current(),
      newSession: () => window.quill.newLane(),
      newWorktree: () => window.quill.newWorktreeSession(live.current.L.focused),
      rename: () => window.dispatchEvent(new CustomEvent(RENAME_EVENT, { detail: live.current.L.focused })),
      toggleSplit: () => {
        menuAct.current.toggleSplit();
        setAppView('lanes');
      },
      fork: () => {
        const a = menuAct.current.lastAsk;
        if (a?.kind === 'user' && a.id !== undefined) setRewindAsk({ laneId: live.current.L.focused, entryId: a.id, text: a.text, action: 'fork' });
      },
      closeSession: () => menuAct.current.requestClose(live.current.L.focused),
      toggleRail: () => menuAct.current.toggleRail(),
      toggleDetails: () => menuAct.current.toggleInspector(),
      toggleThin: () => detailsThinRef.current(),
      toggleFiles: () => menuAct.current.toggleFiles(),
      toggleWrap: () => menuAct.current.toggleWrap(),
      nextNeedsYou: () => menuAct.current.nextNeedsYou(),
      openSession: openLane,
      openSettings: (tab) => setSettingsOpen(tab),
    }),
    [L.userProjects, displayOrder, L.focused, busyF, followingF, compactF.off, compactF.title, compactF.label, lastAsk, !!meF?.verify, canWorktree, split, appView, strip, inspecting, detailsThin, filesOn, waiting.length, stF?.version, L.accounts.length, !!L.codexAccount, !!L.agyAccount],
  );

  if (!s) return null;
  const nameOf = (id?: string) => {
    const l = id ? laneById.get(id) : undefined;
    return l ? rowText(l.name, l.swatch) : 'session';
  };
  /** Where the pointer is over the pane grid: one pane gives here / right / below, more give the quadrant. */
  const dropAt = (e: React.DragEvent<HTMLElement>, id: string) => {
    const el = e.currentTarget;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const left = r.left + parseFloat(cs.paddingLeft);
    const w = r.width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const fx = (e.clientX - left) / Math.max(1, w);
    const fy = (e.clientY - r.top) / Math.max(1, r.height);
    if (!split) return paneDrop(wins, id, fy > 0.72 ? 'below' : fx > 0.5 ? 'right' : 'here', false, nameOf);
    const q = (fy > share.y ? 2 : 0) + (fx > share.x ? 1 : 0);
    const to = el.querySelector(`[data-pane="${cells[q]}"]`)?.getBoundingClientRect();
    return paneDrop(wins, id, q, !!to && (e.clientY - to.top) / to.height > SWAP_FROM, nameOf);
  };
  /** Dragging a divider: the ratio follows the pointer over the grid's content box, snapping at 50/50 and 60/40. */
  const dragDivider = (axis: 'x' | 'y') => (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    const grid = e.currentTarget.parentElement;
    if (!grid) return;
    e.preventDefault();
    const bar = e.currentTarget;
    bar.setPointerCapture(e.pointerId);
    const r = grid.getBoundingClientRect();
    const cs = getComputedStyle(grid);
    const pl = parseFloat(cs.paddingLeft);
    const pr = parseFloat(cs.paddingRight);
    const pb = parseFloat(cs.paddingBottom);
    let last = paneSplit;
    const move = (ev: PointerEvent) => {
      const v = axis === 'x' ? (ev.clientX - r.left - pl) / Math.max(1, r.width - pl - pr) : (ev.clientY - r.top) / Math.max(1, r.height - pb);
      last = { ...last, [axis]: snapSplit(v) };
      stampMove();
      setPaneSplit(last);
    };
    const up = () => {
      bar.removeEventListener('pointermove', move);
      bar.removeEventListener('pointerup', up);
      bar.removeEventListener('pointercancel', up);
      stampMove();
      store.set(PANE_SPLIT_KEY, JSON.stringify(last));
    };
    bar.addEventListener('pointermove', move);
    bar.addEventListener('pointerup', up);
    bar.addEventListener('pointercancel', up);
  };
  const resetDivider = (axis: 'x' | 'y') => {
    const next = { ...paneSplit, [axis]: 0.5 };
    setPaneSplit(next);
    store.set(PANE_SPLIT_KEY, JSON.stringify(next));
  };
  const sidebar: RailProps = { L, open: openLane, beside: openBeside, close: requestClose, say, onToggle: toggleRailStable, onAccounts: openSettings, windows: shownPanes.length, onWindows: windowsStable };
  // Dividers: between the columns over the rows where two panes sit side by side, between the rows over the
  // columns where two panes are stacked. None in focus mode, which sets the shares itself.
  const colRows = large ? [] : [0, 1].filter((r) => cells[r * 2] && cells[r * 2 + 1] && cells[r * 2] !== cells[r * 2 + 1]);
  const rowCols = large ? [] : [0, 1].filter((c) => cells[c] && cells[c + 2] && cells[c] !== cells[c + 2]);

  return (
    <div className="shell" data-pending={focusIntent || closing.length ? '' : undefined}>
      <TideDefs />
      <MenuBar app={menuApp} />

      <div
        className={`body${inspecting ? (detailsThin && !detailsAuto ? ' inspecting thin' : ' inspecting') : ''}${detailsMoved.current ? ' dt-moved' : ''}${railMoved.current ? ' sb-moved' : ''}${strip && !railAuto ? ' strip' : ''}${railAuto ? ' l-auto' : ''}${detailsAuto ? ' r-auto' : ''}`}
        ref={bodyRef}
        onMouseOver={autoHover}
        onMouseLeave={leaveBody}
      >
        <div className="win-drag" aria-hidden="true"><i /></div>
        {railAuto && <div className={`edge-hot l${others.length ? ' needs' : ''}`} onMouseEnter={() => peekSide('l', true)} onContextMenu={(e) => (e.preventDefault(), peekSide('l', true))} />}
        {detailsAuto && <div className="edge-hot r" onMouseEnter={() => peekSide('r', true)} onContextMenu={(e) => (e.preventDefault(), peekSide('r', true))} />}
        {!strip && !railAuto && <ColumnGrip side="rail" />}
        {inspecting && !detailsThin && !detailsAuto && <ColumnGrip side="details" />}
        {strip && !railAuto ? (
          <StripPeek strip={<RailStrip {...sidebar} />} rail={<Rail {...sidebar} peeking />} />
        ) : (
          <Rail {...sidebar} files={railFiles ? railFilesNode : undefined} />
        )}
        {strip && filesOverlay && <FilesOverlay onClose={closeFilesOverlay}>{overlayFilesNode}</FilesOverlay>}

        {appView === 'servers' ? (
          <main className="center">
            <ServersView />
          </main>
        ) : appView === 'usage' ? (
          <main className="center">
            <UsageView accounts={limitAccounts(L)} lanes={L.lanes} />
          </main>
        ) : appView === 'council' ? (
          <main className="center">
            <CouncilView accounts={limitAccounts(L)} folder={L.lanes.find((l) => l.id === L.focused)?.root} onLeave={() => setAppView('lanes')} />
          </main>
        ) : appView === 'team' ? (
          <main className="center">
            <OrchestrationView L={L} open={openLane} beside={openBeside} />
          </main>
        ) : (
          <PaneGrid
            wins={wins}
            large={large}
            className={`center panes pnx-grid n${shownPanes.length}`}
            style={{ gridTemplateColumns: `minmax(0, ${share.x}fr) 8px minmax(0, ${1 - share.x}fr)`, gridTemplateRows: `minmax(0, ${share.y}fr) 2px minmax(0, ${1 - share.y}fr)${raceF ? ' auto' : ''}` }}
            onDragOver={(e) => {
              if (!e.dataTransfer.types.includes('text/x-quill-session')) return;
              // No zone over the window it is already in.
              const d = canDrop(known, draggedId) ? dropAt(e, draggedId) : undefined;
              if (!d) {
                setDrop(undefined);
                return;
              }
              e.preventDefault();
              setDrop((cur) => (cur?.key === d.key && cur.label === d.label ? cur : d));
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrop(undefined);
            }}
            onDrop={(e) => {
              const id = e.dataTransfer.getData('text/x-quill-session');
              const d = canDrop(known, draggedId, id) ? dropAt(e, id) : undefined;
              setDrop(undefined);
              endSessionDrag();
              if (!d) return;
              e.preventDefault();
              applyDrop(d, id);
            }}
          >
            {raceF && <RaceBar race={raceF} waiting={raceF.sides.map((x) => x.laneId).filter((id) => laneById.get(id)?.status === 'waiting').join(' ')} say={say} />}
            {drop && canDrop(known, draggedId) && (
              <div className={`drop-zone pnx-drop${drop.swap?.on ? ' off' : ''}`} style={areaStyle(drop.area)} aria-hidden="true">
                <span>{drop.swap?.on ? 'Move here as a tab' : drop.label}</span>
              </div>
            )}
            {drop?.swap && canDrop(known, draggedId) && (
              <div className={`drop-zone pnx-swap${drop.swap.on ? '' : ' off'}`} style={areaStyle(drop.swap.area)} aria-hidden="true">
                <span>{drop.swap.on ? drop.label : 'Swap places'}</span>
              </div>
            )}
            {colRows.length > 0 && (
              <div
                className="pnx-divider v"
                style={{ gridColumn: '2 / 3', gridRow: `${colRows[0] * 2 + 1} / ${colRows[colRows.length - 1] * 2 + 2}` }}
                role="separator"
                aria-orientation="vertical"
                title="Drag to resize · double-click for 50/50"
                onPointerDown={dragDivider('x')}
                onDoubleClick={() => resetDivider('x')}
              />
            )}
            {rowCols.length > 0 && (
              <div
                className="pnx-divider h"
                style={{ gridRow: '2 / 3', gridColumn: `${rowCols[0] * 2 + 1} / ${rowCols[rowCols.length - 1] * 2 + 2}` }}
                role="separator"
                aria-orientation="horizontal"
                title="Drag to resize · double-click for 50/50"
                onPointerDown={dragDivider('y')}
                onDoubleClick={() => resetDivider('y')}
              />
            )}
            <WindowTabsCtx.Provider value={tabsCtx}>
            {mountOrder.current.map((id) => {
              const st = stateOf(id);
              const shown = shownSet.has(id);
              if (!st) {
                const me = laneById.get(id);
                return shown && me ? <PaneShell key={`shell:${id}`} me={me} active={id === L.focused} display={displayOf.get(id)} split={split} area={areaFor(quadArea(cellsOf(cells, id)))} /> : null;
              }
              const f = fnsFor(id);
              const at = orderIndex.get(id) ?? -1;
              return (
                <Pane
                  key={id}
                  s={st}
                  me={laneById.get(id)}
                  display={displayOf.get(id)}
                  lanes={st.entries.length ? undefined : L.lanes}
                  projects={st.entries.length ? undefined : L.userProjects}
                  accounts={L.accounts}
                  codexAccount={L.codexAccount}
                  agyAccount={L.agyAccount}
                  limitsByAccount={L.limitsByAccount}
                  liveLane={liveLane}
                  hidden={!shown}
                  active={shown && id === L.focused}
                  split={shown && split}
                  area={shown ? areaFor(quadArea(cellsOf(cells, id))) : undefined}
                  ctrlN={shown && at >= 0 && at < 9 ? at + 1 : undefined}
                  onSplit={shown && (!split || shownPanes.length < MAX_PANES) ? f.split : undefined}
                  card={shown && !!large && id !== large}
                  large={shown && id === large}
                  onFocusMode={shown && split ? f.focusMode : undefined}
                  view={viewOf(id)}
                  setView={f.setView}
                  drafts={drafts}
                  carry={carry}
                  apis={apis}
                  onRewind={onRewind}
                  say={say}
                  openSettings={openSettings}
                  closePane={shown && split ? f.close : undefined}
                  armed={shown && armed?.lane === id ? armed.text : undefined}
                  onExit={f.exit}
                />
              );
            })}
            </WindowTabsCtx.Provider>
          </PaneGrid>
        )}

        {/* display: contents: the Details column stays a grid child; it carries the tab colour (--tab), unused by Details now, and the session's project's Display. */}
        <div className={`df-tab${meF?.color ? ' tabbed' : ''}`} data-palette={detailsDisplay} style={detailsTab}>
          <PaneDisplay.Provider value={detailsDisplay}>
          {inspecting && detailsThin && !detailsAuto && (
            appView === 'council' ? <CouncilRail onExpand={expandDetails} /> : <DetailsRail s={stD ?? s} L={detailsL} onExpand={expandDetails} />
          )}
          {inspecting && (!detailsThin || detailsAuto) && appView === 'council' ? (
            <CouncilDetails accounts={limitAccounts(L)} onCollapse={detailsAuto ? undefined : collapseDetails} onLeave={() => setAppView('lanes')} />
          ) : (
            inspecting &&
            (!detailsThin || detailsAuto) && <Details s={stD ?? s} L={detailsL} onBeside={openBeside} onSplit={shownPanes.length < MAX_PANES ? fnsFor(stateFocus).split : undefined} onCollapse={detailsAuto ? undefined : collapseDetails} onAccounts={openSettings} onOpenFile={openFromTree} onMentionFile={mentionFromTree} />
          )}
          </PaneDisplay.Provider>
        </div>
      </div>

      {/* No status bar (it repeated the session list): toasts float over the bottom-right corner. Always present,
          so screen readers announce each new line; only the text changes. */}
      <div className={toast ? 'toast toast-float' : 'toast-slot'} role="status" aria-live="polite">
        {toast?.text}
        {toast?.undo && (
          <button
            className="toast-undo"
            onClick={() => {
              toast.undo!();
              setToast(undefined);
            }}
          >
            Undo
          </button>
        )}
      </div>

      {settingsOpen && <Settings L={L} tab={settingsOpen} onClose={() => setSettingsOpen(undefined)} />}
      <Onboarding L={L} version={stF?.version} openSettings={setSettingsOpen} />
      <ImageViewerHost />
      <ContextHost lanes={L.lanes} />
      <SendToHost L={L} />
      <GoalHost />
      <GhLoginHost />
      {snip && <Snip ask={snip} onDone={(b) => snipDone(snip, b)} onClose={snipClose} />}
      {askUnsaved && (
        <Modal label="Unsaved changes" onClose={() => setAskUnsaved(undefined)}>
          <div className="modal-head">
            <h2>Unsaved changes</h2>
            <ModalClose onClose={() => setAskUnsaved(undefined)} />
          </div>
          <p>
            You have unsaved changes in {askUnsaved.n} {askUnsaved.n === 1 ? 'file' : 'files'}
            {askUnsaved.what === 'app' ? '' : ` in ${L.lanes.find((l) => l.id === askUnsaved.what)?.name ?? 'this session'}`}.
          </p>
          {askUnsaved.failed && askUnsaved.failed.length > 0 && (
            <p className="err">Could not save {askUnsaved.failed.join(', ')}. Open {askUnsaved.failed.length === 1 ? 'it' : 'them'} to resolve, or Discard.</p>
          )}
          <div className="modal-actions">
            <span className="grow" />
            <button className="btn lg ghost" onClick={() => setAskUnsaved(undefined)}>Cancel</button>
            <button
              className="btn lg"
              onClick={() => {
                const what = askUnsaved.what;
                // A working session still asks "Stop and close?": drop the edits only once it really closes.
                if (what !== 'app' && L.lanes.find((l) => l.id === what)?.status === 'working') pendingDiscard.current.add(what);
                else discardAllUnsaved(what === 'app' ? undefined : [what]);
                finishUnsaved(what);
              }}
            >
              Discard
            </button>
            <button
              className="btn lg accent"
              autoFocus
              onClick={() => {
                const what = askUnsaved.what;
                void saveAllUnsaved(what === 'app' ? undefined : [what]).then((failed) =>
                  failed.length ? setAskUnsaved({ what, n: failed.length, failed }) : finishUnsaved(what),
                );
              }}
            >
              Save all
            </button>
          </div>
        </Modal>
      )}
      {confirmClose && (
        <Modal label="Stop and close?" onClose={cancelClose}>
          <div className="modal-head">
            <h2>Stop and close?</h2>
            <ModalClose onClose={cancelClose} />
          </div>
          <p>{L.lanes.find((l) => l.id === confirmClose)?.name ?? 'This session'} is still working. Closing stops the current turn.</p>
          <div className="modal-actions">
            <span className="grow" />
            <button className="btn lg ghost" onClick={cancelClose}>Cancel</button>
            <button
              className="btn lg accent"
              autoFocus
              onClick={() => {
                const id = confirmClose;
                setConfirmClose(undefined);
                doClose(id);
              }}
            >
              Stop and close
            </button>
          </div>
        </Modal>
      )}
      {rewindAsk && (
        <RewindDialog
          ask={rewindAsk}
          onClose={() => setRewindAsk(undefined)}
          onPrompt={(laneId, text) => {
            // Above whatever is already typed there, never in place of it.
            const had = (drafts.current[laneId] ?? '').trim();
            const next = had ? `${text}\n\n${had}` : text;
            drafts.current[laneId] = next;
            const api = apis.current[laneId];
            if (api) {
              api.setInput(next);
              setTimeout(() => api.input()?.focus(), 0);
            }
          }}
        />
      )}
    </div>
  );
}
