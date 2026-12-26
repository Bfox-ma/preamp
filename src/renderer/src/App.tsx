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
import { focusSession, setFocusHook } from './instant';
import { MenuBar, type MenuApp } from './MenuBar';
import type { EntriesPatch, LaneSummary, LanesWire, WireState } from '../../main/index';
import type { Entry } from '../../core/session';
import { toggleDense, useRailAutoHide, useDetailsAutoHide, showDetailsUnit, getColumnWidth, resetColumnWidth, setColumnWidth, useRailSort } from './viewPrefs';
import type { Column } from '../../core/viewprefs';
import { rowText } from '../../core/rowname';
import { railOrder } from './SessionRail';
import { base, splitTouched, noProject, store, modalOpen, INITIAL_VIEW, COPIED_EVENT } from './common';
import { RENAME_EVENT, draggedId, RAIL_FILTER_EVENT, Rail, RailStrip, FilesOverlay, RailFiles, RAIL_TOGGLE_EVENT, PROJECT_MENU_EVENT } from './SessionList';
import { NEW_PROJECT_EVENT } from './common';
import { limitAccounts, Settings, type SettingsTab } from './Accounts';
import { Onboarding } from './Welcome';
import { OPEN_PALETTE } from './Palette';
import { ImageViewerHost } from './ChatImages';
import { GhLoginHost } from './GhLogin';
import { FOLLOW_NOTE, detailsNext, DetailsThin, Details } from './Details';
import { initialAgentShown, type LaneView, TAB_ORDER, type Toast, type PaneApi, PaneShell, Pane, type Carry } from './Pane';

// ---------------------------------------------------------------- small helpers

/** Asks safe enough to answer straight from the lane card; anything that writes or runs needs the card. */
const norm = (p: string) => p.replace(/\\/g, '/').toLowerCase().replace(/\/?$/, '/');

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

// Deliberate: see docs/decisions/0005-two-panes-by-drag.md (amended 2026-11-15: up to four in a 2x2 grid)
const MAX_PANES = 4;

/**
 * Pane layout: four quadrant slots (0 top-left, 1 top-right, 2 bottom-left, 3 bottom-right), each a session
 * id or null. An empty quadrant belongs to the pane above or below it, else to the one beside it, so any
 * filling gives rectangles: [A,B,_,_] is side by side, [A,_,B,_] stacked, [A,B,_,C] one tall + two, and four
 * is the 2x2 grid. A lone session always sits in slot 0 and fills the area.
 */
type Slots = (string | null)[];
/** Default places for a list of sessions: 1 full, 2 side by side, 3 tall left + two, 4 the grid. */
const packSlots = (ids: string[]): Slots => {
  const [a = null, b = null, c = null, d = null] = ids.slice(0, MAX_PANES);
  return ids.length >= 4 ? [a, b, c, d] : ids.length === 3 ? [a, b, null, c] : [a, b, null, null];
};
/** The sessions on screen in reading order (top-left, top-right, bottom-left, bottom-right). */
const slotIds = (sl: Slots) => sl.filter((x): x is string => !!x);
/** Drop gone or repeated sessions; a lone session moves to slot 0. */
const tidySlots = (sl: Slots, keep: (id: string) => boolean): Slots => {
  const seen = new Set<string>();
  const out = sl.map((id) => (id && keep(id) && !seen.has(id) ? (seen.add(id), id) : null));
  const ids = slotIds(out);
  return ids.length <= 1 ? [ids[0] ?? null, null, null, null] : out;
};
/** Which session draws in each quadrant (an empty one is taken by the pane above / below it, else beside it). */
const slotCells = (sl: Slots): (string | null)[] => {
  const ids = slotIds(sl);
  if (ids.length <= 1) return [0, 1, 2, 3].map(() => ids[0] ?? null);
  return sl.map((id, q) => id ?? sl[q ^ 2] ?? sl[q ^ 1] ?? null);
};
type PaneArea = { r0: number; r1: number; c0: number; c1: number };
/** Quadrants as an area in the 3 x 3 track grid (quadrant, divider, quadrant): 1-based start / end lines. */
const quadArea = (qs: number[]): PaneArea => {
  const rows = qs.map((q) => q >> 1);
  const cols = qs.map((q) => q & 1);
  return { r0: Math.min(...rows) * 2 + 1, r1: Math.max(...rows) * 2 + 2, c0: Math.min(...cols) * 2 + 1, c1: Math.max(...cols) * 2 + 2 };
};
const cellsOf = (cells: (string | null)[], id: string) => cells.flatMap((c, q) => (c === id ? [q] : []));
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
/** What dropping a session at a spot does: the slots after, the area to light up and its words. */
type PaneDrop = { slots: Slots; area: PaneArea; label: string; key: string };
/**
 * Dropping session `id` at quadrant `q` (with one pane: 'here' / 'right' / 'below' instead). A session on screen
 * swaps with the pane there or moves into an empty quadrant; another session replaces the pane there or, in an
 * empty quadrant, splits the pane that had it.
 */
function paneDrop(sl: Slots, id: string, at: number | 'here' | 'right' | 'below', nameOf: (id?: string) => string): PaneDrop | undefined {
  const ids = slotIds(sl);
  const cells = slotCells(sl);
  if (typeof at !== 'number') {
    const cur = ids[0];
    if (!cur || ids.length > 1 || cur === id) return undefined;
    if (at === 'here') return { slots: [id, null, null, null], area: quadArea([0, 2]), label: 'Open here', key: at };
    if (at === 'right') return { slots: [cur, id, null, null], area: quadArea([1, 3]), label: 'Split right', key: at };
    return { slots: [cur, null, id, null], area: quadArea([2, 3]), label: 'Split below', key: at };
  }
  const there = cells[at];
  if (!there || there === id) return undefined;
  const next = [...sl];
  const key = `${at}`;
  if (sl[at]) {
    // A pane's own quadrant: swap with it, or replace it.
    if (ids.includes(id)) {
      next[sl.indexOf(id)] = sl[at];
      next[at] = id;
      return { slots: next, area: quadArea(cellsOf(cells, there)), label: `Swap with ${nameOf(there)}`, key };
    }
    next[at] = id;
    return { slots: next, area: quadArea(cellsOf(cells, there)), label: `Replace ${nameOf(there)}`, key };
  }
  // An empty quadrant the pane `there` spans: split it.
  if (ids.includes(id)) next[sl.indexOf(id)] = null;
  next[at] = id;
  const tidy = tidySlots(next, () => true);
  if (slotIds(tidy).length < 2) return undefined;
  const below = sl[at ^ 2] === there;
  const word = below ? (at >> 1 ? 'below' : 'above') : at & 1 ? 'right of' : 'left of';
  return { slots: tidy, area: quadArea([at]), label: ids.includes(id) ? `Move ${word} ${nameOf(there)}` : `Add ${word} ${nameOf(there)}`, key };
}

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
      if (!box || box.disabled || box.readOnly) return;
      e.preventDefault();
      navigator.clipboard.readText().then((text) => {
        if (!text) return;
        box.focus();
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
/**
 * Where focus goes when the focused session closes: main's rule in closeLane (another session on screen, else the
 * one after it in the list), so the window's guess and main's answer agree.
 */
function focusAfterClose(L: LanesWire, id: string, gone: readonly string[]): string | undefined {
  const live = (x: string) => x !== id && !gone.includes(x) && L.lanes.some((l) => l.id === x);
  const onScreen = L.visible.find(live);
  if (onScreen) return onScreen;
  const i = L.lanes.findIndex((l) => l.id === id);
  const rest = L.lanes.filter((l) => live(l.id));
  return rest[Math.min(Math.max(i, 0), rest.length - 1)]?.id;
}
/** The lanes as the window shows them: closing sessions gone, focus on what you picked. The same object when nothing is pending. */
function optimisticLanes(L: LanesWire, focus: string | undefined, closing: readonly string[]): LanesWire {
  const gone = closing.filter((id) => L.lanes.some((l) => l.id === id));
  // Never empty the list: main opens a fresh session when the last one closes.
  if (gone.length >= L.lanes.length) return focus && focus !== L.focused && L.lanes.some((l) => l.id === focus) ? { ...L, focused: focus } : L;
  let f = focus && !gone.includes(focus) && L.lanes.some((l) => l.id === focus) ? focus : L.focused;
  if (gone.includes(f)) f = focusAfterClose(L, f, gone) ?? L.focused;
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
 * The state fields Details and its thin rail (DetailsRail, DetailsWorkflow) read. They get a state object that
 * is replaced only when one of these changes, so the per-delta fields of a streaming turn (turnTokens,
 * streamDir, thinkingAt, statusLine...) do not re-render them. Add a field here when Details starts reading it.
 */
const DETAILS_KEYS = ['accountId', 'agents', 'branch', 'busy', 'canBypass', 'cli', 'ctxMax', 'ctxTokens', 'cwd', 'dirty', 'effort', 'settingsEffort', 'fast', 'follow', 'home', 'laneId', 'mcp', 'mode', 'model', 'modelChoice', 'models', 'pending', 'root', 'retry', 'sessionId', 'startedAt', 'streamDir', 'thinkingAt', 'taskList', 'tasks', 'thinking', 'todos', 'touched', 'trust', 'version', 'waiting', 'warnings', 'workflows'] as const satisfies readonly (keyof WireState)[];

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
  const L = useMemo(() => optimisticLanes(wire.L, focusIntent, closing), [wire.L, focusIntent, closing]);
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
  /** The panes by quadrant (see `Slots`); `panes` is the same sessions in reading order. */
  const [slots, setSlots] = useState<Slots>([null, null, null, null]);
  const panes = useMemo(() => slotIds(slots), [slots]);
  /** Column / row divider ratios, remembered per machine. */
  const [paneSplit, setPaneSplit] = useState<PaneSplit>(loadSplit);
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
  // New project (Session > New project, the rail's foot, Welcome): one of your projects, its menu open on the rail to name it.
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
  // Details is always shown, full or as the thin rail (its mini form; the user dropped the hide button 2026-11-15).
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
  /** Details as the thin glyph rail instead of the 240px column (Ctrl Shift I), remembered per machine. */
  const [detailsThin, setDetailsThin] = useState(initial.endsWith('thin') || initial.endsWith('hover') || store.get(DETAILS_THIN_KEY, '0') === '1' || (initial !== 'inspector' && store.get(DETAILS_KEY, '1') === '0'));
  const toggleDetailsThin = useCallback(
    (to?: boolean) =>
      setDetailsThin((v) => {
        const next = to ?? !v;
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

  // Ctrl+I (and View > Details): full Details <-> the thin rail. Details never hides completely.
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

  // The rail's order (SessionRail.tsx railGroups): the rail, the strip, Ctrl 1-9 and Ctrl Tab all follow it.
  const railSort = useRailSort();
  const displayOrder = useMemo(() => railOrder(L.lanes, L.userProjects, L.railMode, railSort), [L.lanes, L.userProjects, L.railMode, railSort]);

  /** The pane Ctrl J last opened into, while you stay on it. */
  const jumpSlot = useRef<{ slot: number; id: string } | null>(null);
  // Panes follow focus: a lane opened from the rail replaces the active pane, unless it's already up.
  useEffect(() => {
    const f = L.focused;
    if (!f) return;
    if (jumpSlot.current && jumpSlot.current.id !== f) jumpSlot.current = null; // you moved by hand
    const was = prevFocused.current; // read now: the updater below runs after the ref moves on
    setSlots((sl) => {
      let next = [...sl];
      if (!next.includes(f)) {
        // the new session takes the slot of the one you were on (even if that one just closed or was retargeted)
        const slot = sl.indexOf(was);
        if (slot >= 0) next[slot] = f;
        else if (!slotIds(sl).length) next = [f, null, null, null];
        else next[sl.findIndex(Boolean)] = f;
      }
      next = tidySlots(next, (id) => L.lanes.some((l) => l.id === id));
      if (!slotIds(next).length) next = [f, null, null, null];
      return next.every((x, i) => x === sl[i]) ? sl : next;
    });
    prevFocused.current = f;
  }, [L.focused, L.lanes]);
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
  /** A race just started (/race): both racers side by side. */
  const racesSeen = useRef(new Set<string>());
  useEffect(() => {
    const r = L.lanes.find((l) => l.race && !racesSeen.current.has(l.race.id))?.race;
    if (!r) return;
    racesSeen.current.add(r.id);
    const [a, b] = r.sides.map((x) => x.laneId);
    setAppView('lanes');
    setSlots([a, b, null, null]);
    focusSession(a);
  }, [L.lanes]);
  /** The layout Ctrl+\ folded away, and which session had focus then, so Ctrl+\ brings it back. */
  const lastSplit = useRef<{ slots: Slots; focus: string }>({ slots: [null, null, null, null], focus: '' });

  const openLane = useCallback((id: string) => {
    focusSession(id);
    setAppView('lanes');
  }, []);
  /** Clicking an overlap badge: show the session beside the active one (alone: split right; split: in another pane). */
  const openBeside = useCallback((id: string) => {
    setAppView('lanes');
    const was = prevFocused.current;
    setSlots((sl) => {
      if (sl.includes(id)) return sl;
      const ids = slotIds(sl);
      if (ids.length <= 1) {
        const left = ids[0] ?? was;
        return left && left !== id ? [left, id, null, null] : [id, null, null, null];
      }
      const q = [3, 2, 1, 0].find((i) => sl[i] && sl[i] !== was) ?? 1;
      return sl.map((x, i) => (i === q ? id : x));
    });
    focusSession(id);
  }, []);
  useEffect(() => {
    const on = (e: Event) => openBeside((e as CustomEvent<string>).detail);
    window.addEventListener(BESIDE_EVENT, on);
    return () => window.removeEventListener(BESIDE_EVENT, on);
  }, [openBeside]);
  /** Ctrl J, the rail's needs-you button and toast clicks: while split, the session opens in ANOTHER pane
   *  and takes focus; the pane you were in stays put, also on the next Ctrl J (it reuses the same slot
   *  until you move between panes yourself). */
  const openOther = useCallback((id: string) => {
    setAppView('lanes');
    const { slots, panes, L } = live.current;
    if (panes.length > 1 && !panes.includes(id)) {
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
        setSlots(slots.map((p, i) => (i === slot ? id : p)));
        jumpSlot.current = { slot, id };
      }
    }
    focusSession(id);
  }, []);
  useEffect(() => window.quill.onJump(openOther), []);
  /** A session dropped on the panes: apply the layout the drop zone showed, and focus the dropped session. */
  const applyDrop = (d: PaneDrop, id: string) => {
    setAppView('lanes');
    setSlots(d.slots);
    focusSession(id);
  };
  const closePane = (id: string) => {
    const rest = tidySlots(slots.map((x) => (x === id ? null : x)), () => true);
    setSlots(rest);
    const ids = slotIds(rest);
    if (id === L.focused && ids.length) focusSession(ids[Math.min(panes.indexOf(id), ids.length - 1)]);
  };
  /** The next session to bring on screen: one that needs you, else one working, else the next in the rail. */
  const nextToShow = (on: string[]) => {
    const off = displayOrder.filter((l) => !on.includes(l.id));
    return off.find(needsYou) ?? off.find((l) => l.status === 'working') ?? off[0];
  };
  /** The pane header's split button: alone, split (as Ctrl+\); split, add a session in an empty quadrant,
   *  preferring one this pane spans, until the grid is full. */
  const growFrom = (from: string) => {
    if (panes.length <= 1) return toggleSplit();
    const pick = nextToShow(panes);
    if (!pick) return say('Open another session to add it here');
    const cells = slotCells(slots);
    const empty = [0, 1, 2, 3].filter((q) => !slots[q]);
    const q = empty.find((i) => cells[i] === from) ?? empty[0];
    if (q === undefined) return;
    setSlots(slots.map((x, i) => (i === q ? pick.id : x)));
    focusSession(pick.id);
  };
  /** Close right away with a 6s undo; only a working session asks first (in the app, not a system box). */
  /** Sessions whose Discard waits for the close itself (a working one still asks "Stop and close?"). */
  const pendingDiscard = useRef(new Set<string>());
  const doClose = useCallback((id: string) => {
    if (pendingDiscard.current.delete(id)) discardAllUnsaved([id]);
    const { L } = live.current;
    const name = L.lanes.find((l) => l.id === id)?.name ?? 'session';
    // The row goes and focus moves in this frame; main hears the same focus first, so its push agrees.
    if (L.lanes.length > 1) {
      intentAt.current.set(`close:${id}`, Date.now());
      setClosing((c) => (c.includes(id) ? c : [...c, id]));
      const next = id === L.focused ? focusAfterClose(L, id, NO_IDS) : undefined;
      if (next) focusSession(next);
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
  /** A flagged instruction file: inside the project it opens in the preview beside the chat, anywhere else in its own app. */
  const openFile = useCallback((laneId: string, file: string) => {
    const root = (live.current.L.lanes.find((l) => l.id === laneId)?.root ?? '').replace(/[\\/]+$/, '');
    if (root && norm(file).startsWith(norm(root))) {
      const rel = file.slice(root.length + 1).replace(/\\/g, '/');
      setAppView('lanes');
      focusSession(laneId);
      window.quill.walkClose(laneId);
      setViews((v) => ({ ...v, [laneId]: { ...(v[laneId] ?? { tab: 'chat' }), tab: 'chat', file: rel, line: undefined } }));
    } else window.quill.openTrustFile(laneId, file);
  }, []);
  const toggleSplit = () => {
    if (panes.length > 1) {
      lastSplit.current = { slots, focus: L.focused };
      setSlots([L.focused, null, null, null]);
      return;
    }
    const keep = (id: string) => L.lanes.some((l) => l.id === id);
    const { slots: was, focus } = lastSplit.current;
    let back = tidySlots(was, keep);
    if (slotIds(back).length > 1) {
      // The session now in the pane takes the place of the one that had focus when the split folded.
      if (!back.includes(L.focused)) back = back.map((x) => (x === focus ? L.focused : x));
      if (!back.includes(L.focused)) back[back.findIndex(Boolean)] = L.focused;
      setSlots(tidySlots(back, keep));
      return;
    }
    const pick = nextToShow([L.focused]);
    if (pick) setSlots([L.focused, pick.id, null, null]);
    else say('Open another session to split the view');
  };

  /** The rail's Layout key. Shrinking never drops the focused session. */
  const setWindows = (n: number) => {
    setAppView('lanes');
    const on = slotIds(slots);
    if (n === on.length) return;
    if (n === 1) return toggleSplit();
    if (n < on.length) {
      const drop = on.filter((id) => id !== L.focused).slice(n - on.length);
      return setSlots(tidySlots(slots.map((x) => (x && drop.includes(x) ? null : x)), () => true));
    }
    const add: string[] = [];
    while (on.length + add.length < n) {
      const pick = nextToShow([...on, ...add]);
      if (!pick) break;
      add.push(pick.id);
    }
    if (on.length + add.length < n) say('Open another session to add it here');
    const next = [...slots];
    // The order packSlots fills in.
    for (const q of n === 3 ? [1, 3, 2] : [1, 2, 3]) if (!next[q]) next[q] = add.shift() ?? null;
    setSlots(next);
  };

  // Screenshots can open a specific screen.
  useEffect(() => {
    if (!L.lanes.length) return;
    if (initial === 'blank') {
      const b = L.lanes.find((l) => l.blank);
      if (b && b.id !== L.focused) window.quill.focusLane(b.id);
    }
    // The start screen in a narrow pane: the blank session left, the focused (or a working) one right; focus stays put.
    if (initial === 'blank-split' && panes.length < 2) {
      const b = L.lanes.find((l) => l.blank);
      const other = L.lanes.find((l) => l.id === L.focused && !l.blank) ?? displayOrder.find((l) => !l.blank && l.status === 'working');
      if (b && other) setSlots([b.id, other.id, null, null]);
    }
    if (initial === 'agent') {
      const withAgent = L.lanes.find((l) => l.agents > 0);
      if (withAgent && withAgent.id !== L.focused && !initialAgentShown) window.quill.focusLane(withAgent.id);
    }
    if ((initial === 'split' || initial === 'stacked') && panes.length < 2) {
      const other = displayOrder.find((l) => l.id !== L.focused && l.status === 'working');
      if (other) setSlots(initial === 'split' ? [L.focused, other.id, null, null] : [L.focused, null, other.id, null]);
    }
    // The 2x2 grid: four sessions, focus on one that is working so a waiting box shows in a pane without the keyboard.
    if (initial === 'grid' && panes.length < 4) {
      const four = displayOrder.filter((l) => !l.blank).slice(0, 4);
      if (four.length === 4) {
        setSlots(packSlots(four.map((l) => l.id)));
        const calm = four.find((l) => l.status === 'working');
        if (calm && calm.id !== L.focused) window.quill.focusLane(calm.id);
      }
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
  const paneAct = useRef({ growFrom: (_id: string) => {}, closePane: (_id: string) => {}, requestClose: (_id: string) => {} });
  const paneFns = useRef(new Map<string, { split: () => void; close: () => void; exit: () => void; setView: (patch: Partial<LaneView>) => void }>());
  const fnsFor = (id: string) => {
    let f = paneFns.current.get(id);
    if (!f) {
      f = {
        split: () => paneAct.current.growFrom(id),
        close: () => paneAct.current.closePane(id),
        exit: () => paneAct.current.requestClose(id),
        setView: (patch) => setViews((v) => ({ ...v, [id]: { ...(v[id] ?? DEFAULT_VIEW), ...patch } })),
      };
      paneFns.current.set(id, f);
    }
    return f;
  };
  const onRewind = useCallback((a: RewindAsk & { laneId: string }) => setRewindAsk(a), []);

  // One key listener for the app's life; it reads current state through a ref.
  const live = useRef({ s, L, displayOrder, appView, panes, slots, strip: false, filesOverlay });
  live.current = { s, L, displayOrder, appView, panes, slots, strip: live.current?.strip ?? false, filesOverlay };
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
      const { s, L, displayOrder, appView, panes, slots } = live.current;
      const onLanes = appView === 'lanes';
      if (!s || modalOpen()) return; // dialogs own the keyboard
      const el = ev.target as HTMLElement | null;
      if (ev.defaultPrevented && el?.closest('.ed-host')) return; // the file editor used the key (Ctrl+I, Ctrl+F, Esc...)
      // The pane you're typing in, not whichever lane happens to be focused in main.
      const here = el?.closest<HTMLElement>('[data-pane]')?.dataset.pane ?? s.laneId;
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
          focusSession(l.id);
          setAppView('lanes');
        }
        ev.preventDefault();
        return;
      }
      if (ctrl && ev.key === 'Tab' && displayOrder.length > 1) {
        // One ring while Ctrl is held: with the rail sorted by state, looking at a session can move it.
        tabRing.current ??= displayOrder.map((l) => l.id);
        const ring = tabRing.current.filter((id) => L.lanes.some((l) => l.id === id));
        const i = ring.indexOf(L.focused);
        const n = ring.length;
        focusSession(ring[(i + (ev.shiftKey ? n - 1 : 1)) % n]);
        setAppView('lanes');
        ev.preventDefault();
        return;
      }
      if (ctrl && ev.key === '\\') {
        splitRef.current();
        setAppView('lanes');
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
        if (to) focusSession(to);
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
          setTimeout(() => window.dispatchEvent(new Event(NEW_TERMINAL_EVENT)), cur === 'terminal' ? 0 : 120);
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
      // Ctrl T: the task list. Details owns it (2026-11-24), so the key opens the full Details column on it.
      if (ctrl && !ev.shiftKey && ev.key.toLowerCase() === 't' && onLanes) {
        store.set(DETAILS_KEY, '1');
        setInspecting(true);
        toggleDetailsThin(false);
        showDetailsUnit('tasks');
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
        toggleInspector();
        ev.preventDefault();
        return;
      }
      // Ctrl Shift I: Details as the full column or the thin rail (and shows it if hidden).
      if (ctrl && ev.shiftKey && ev.key.toLowerCase() === 'i') {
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
  const autoStrip = winWidth < STRIP_BELOW || panes.filter((id) => states[id]).length > 1 || initial.startsWith('narrow');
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
  const shownSlots = tidySlots(slots, (id) => !!states[id] || (id === L.focused && laneById.has(id)));
  const shownPanes = slotIds(shownSlots);
  const split = shownPanes.length > 1;
  const cells = slotCells(shownSlots);
  live.current.strip = strip;
  paneAct.current = { growFrom: (id) => growFrom(id), closePane: (id) => closePane(id), requestClose: (id) => requestClose(id) };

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
  const filesRow = useMemo(
    () => ({ name: !stF ? '' : noProject(stF.root) ? 'No project' : base(stF.root), changed: editedF.length, edited: editedF, laneId: stF?.laneId ?? '', open: railFiles, toggle: toggleRailFiles }),
    [stF?.root, stF?.laneId, editedF, railFiles],
  );
  const toggleRailStable = useCallback(() => railToggleRef.current(), []);
  const toggleOverlay = useCallback(() => setFilesOverlay((v) => !v), []);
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
  const nextStable = useCallback(() => menuAct.current.nextNeedsYou(), []);
  const busyF = !!stF?.busy;
  const followingF = !!meF?.following;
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
      canFork: !busyF && !!lastAsk,
      verifyOn: !!meF?.verify,
      toggleVerify: () => window.quill.setVerify(live.current.L.focused, !live.current.L.lanes.find((x) => x.id === live.current.L.focused)?.verify),
      canWorktree,
      split,
      railOpen: !strip,
      railView: L.railMode ?? 'projects',
      detailsOn: inspecting,
      detailsThin,
      filesOn,
      waiting: displayOrder.filter((l) => blockerOf(l)).length,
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
    [L.userProjects, displayOrder, L.focused, busyF, followingF, lastAsk, !!meF?.verify, canWorktree, split, appView, strip, L.railMode, inspecting, detailsThin, filesOn, waiting.length, stF?.version, L.accounts.length, !!L.codexAccount, !!L.agyAccount],
  );

  if (!s) return null;
  const nameOf = (id?: string) => L.lanes.find((l) => l.id === id)?.name ?? 'session';
  /** Where the pointer is over the pane grid: one pane gives here / right / below, more give the quadrant. */
  const dropAt = (e: React.DragEvent<HTMLElement>, id: string) => {
    const el = e.currentTarget;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const left = r.left + parseFloat(cs.paddingLeft);
    const w = r.width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const fx = (e.clientX - left) / Math.max(1, w);
    const fy = (e.clientY - r.top) / Math.max(1, r.height);
    if (!split) return paneDrop(shownSlots, id, fy > 0.72 ? 'below' : fx > 0.5 ? 'right' : 'here', nameOf);
    const q = (fy > paneSplit.y ? 2 : 0) + (fx > paneSplit.x ? 1 : 0);
    return paneDrop(shownSlots, id, q, nameOf);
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
      setPaneSplit(last);
    };
    const up = () => {
      bar.removeEventListener('pointermove', move);
      bar.removeEventListener('pointerup', up);
      bar.removeEventListener('pointercancel', up);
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
  // Dividers: between the columns over the rows where two panes sit side by side, between the rows over the
  // columns where two panes are stacked.
  const colRows = [0, 1].filter((r) => cells[r * 2] && cells[r * 2 + 1] && cells[r * 2] !== cells[r * 2 + 1]);
  const rowCols = [0, 1].filter((c) => cells[c] && cells[c + 2] && cells[c] !== cells[c + 2]);

  return (
    <div className="shell" data-pending={focusIntent || closing.length ? '' : undefined}>
      <MenuBar app={menuApp} />

      <div
        className={`body${inspecting ? (detailsThin && !detailsAuto ? ' inspecting thin' : ' inspecting') : ''}${strip && !railAuto ? ' strip' : ''}${railAuto ? ' l-auto' : ''}${detailsAuto ? ' r-auto' : ''}`}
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
          <RailStrip L={L} home={s.home} open={openLane} beside={openBeside} onNext={nextStable} close={requestClose} filesOpen={filesOverlay} onFiles={toggleOverlay} onToggle={toggleRailStable} onAccounts={openSettings} windows={shownPanes.length} onWindows={windowsStable} />
        ) : (
          <Rail
            L={L}
            home={s.home}
            open={openLane}
            beside={openBeside}
            close={requestClose}
            openFile={openFile}
            files={railFiles ? railFilesNode : undefined}
            filesRow={filesRow}
            onToggle={toggleRailStable}
            needsId={others[0]?.id}
            needsName={others[0] && rowText(others[0].name, others[0].swatch)}
            needsMore={Math.max(0, others.length - 1)}
            onNeeds={openOther}
            onAccounts={openSettings}
            windows={shownPanes.length}
            onWindows={windowsStable}
          />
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
          <main
            className={`center panes pnx-grid n${shownPanes.length}`}
            style={{ gridTemplateColumns: `minmax(0, ${paneSplit.x}fr) 8px minmax(0, ${1 - paneSplit.x}fr)`, gridTemplateRows: `minmax(0, ${paneSplit.y}fr) 2px minmax(0, ${1 - paneSplit.y}fr)${raceF ? ' auto' : ''}` }}
            onDragOver={(e) => {
              if (!e.dataTransfer.types.includes('text/x-quill-session')) return;
              // A session on screen over its own pane, or the only pane: no zone.
              const d = dropAt(e, draggedId);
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
              setDrop(undefined);
              document.body.classList.remove('dragging-session');
              const d = id ? dropAt(e, id) : undefined;
              if (!id || !d) return;
              e.preventDefault();
              applyDrop(d, id);
            }}
          >
            {raceF && <RaceBar race={raceF} waiting={raceF.sides.map((x) => x.laneId).filter((id) => laneById.get(id)?.status === 'waiting').join(' ')} say={say} />}
            {drop && (
              <div className="drop-zone pnx-drop" style={areaStyle(drop.area)} aria-hidden="true">
                <span>{drop.label}</span>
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
            {mountOrder.current.map((id) => {
              const st = stateOf(id);
              const shown = shownSet.has(id);
              if (!st) {
                const me = laneById.get(id);
                return shown && me ? <PaneShell key={`shell:${id}`} me={me} display={displayOf.get(id)} split={split} area={areaFor(quadArea(cellsOf(cells, id)))} /> : null;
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
          </main>
        )}

        {/* display: contents: the Details column stays a grid child; it carries the tab colour (--tab), unused by Details now, and the session's project's Display. */}
        <div className={`df-tab${meF?.color ? ' tabbed' : ''}`} data-palette={detailsDisplay} style={detailsTab}>
          <PaneDisplay.Provider value={detailsDisplay}>
          {inspecting && detailsThin && !detailsAuto && (
            <DetailsThin s={stD ?? s} L={detailsL} onExpand={expandDetails} />
          )}
          {inspecting && (!detailsThin || detailsAuto) && appView === 'council' ? (
            <CouncilDetails accounts={limitAccounts(L)} onLeave={() => setAppView('lanes')} />
          ) : (
            inspecting &&
            (!detailsThin || detailsAuto) && <Details s={stD ?? s} L={detailsL} onBeside={openBeside} onSplit={shownPanes.length < MAX_PANES ? fnsFor(stateFocus).split : undefined} onCollapse={collapseDetails} onAccounts={openSettings} onOpenFile={openFromTree} onMentionFile={mentionFromTree} />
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
      <ContextHost />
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
