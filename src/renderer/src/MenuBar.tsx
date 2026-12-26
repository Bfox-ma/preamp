import { raceDefaults } from '../../core/orchestration';
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { browseCommands, compactSession, FOLLOW_NOTE, openNewProject } from './common';
import { CHASSIS, chassisNow, FIXED_LOOK, GLOWS, glowNow, PALETTES, paletteNow, setChassis, setGlow, setPalette } from './Themes';
import { APP_NAME } from '../../core/app';
import { Modal, ModalClose } from './ui';
import { getDetailsAutoHide, getRailAutoHide, toggleDetailsAutoHide, toggleRailAutoHide } from './viewPrefs';
import { OPEN_SERVERS, serversShown } from './Servers';
import { OPEN_USAGE, usageShown } from './Usage';
import { councilShown, OPEN_COUNCIL } from './Council';
import { OPEN_TEAM, teamShown } from './Orchestration';
import { OPEN_FEATURES, OPEN_TOUR, OPEN_WELCOME } from './Welcome';
import { OPEN_PALETTE, Palette, type PaletteEntry } from './Palette';
import type { LaneStatus, WinAction, WinInfo } from '../../main/index';

/** Keep `MenuBar` mounted while its list is hidden: it owns the command palette, About and the Alt tap (ADR 0042). */

/** From the sidebar's More key, `.rl-menu`, which also anchors the list. */
export const OPEN_MENUS = 'quill:menus';

/** What the focused pane offers the menus (a subset of `PaneApi` in `App.tsx`). */
export type MenuPane = {
  transcript: boolean;
  followEdits: boolean;
  toggleExpand: () => void;
  toggleFollowEdits: () => void;
  command: (text: string) => boolean;
  find: () => void;
  /** Put text in the prompt (the palette's /ask and /council fill it, you finish the words). */
  setInput: (t: string) => void;
  input: () => HTMLTextAreaElement | null;
};

/** The app state and actions the menus show and call; each action is the one its shortcut runs. */
/** The agents a session runs on, as equals (order: Claude, Codex, Antigravity). */
const AGENTS: ['claude' | 'codex' | 'antigravity', string][] = [['claude', 'Claude'], ['codex', 'Codex'], ['antigravity', 'Antigravity']];

export type MenuApp = {
  /** Your projects (the palette's New session in <project>). */
  projects: { id: string; name: string }[];
  /** Sessions in the sidebar's order (Ctrl+1-9 follow it). */
  sessions: { id: string; name: string; status: LaneStatus }[];
  focusedId: string;
  /** The focused session's project folder (its repo for a worktree session), for New session on. */
  focusedRoot?: string;
  /** Compact on the focused session: compactRule()'s. */
  compactOff: boolean;
  compactTitle: string;
  compactLabel: string;
  /** The focused session is mid-turn (rewind / fork wait), or followed read-only (rewind is off). */
  busy: boolean;
  following: boolean;
  canFork: boolean;
  /** Verify before done is on for the focused session (its project's check runs after each turn that edits). */
  verifyOn: boolean;
  toggleVerify: () => void;
  /** The focused session is in a project (a worktree is made from its repo). */
  canWorktree: boolean;
  split: boolean;
  railOpen: boolean;
  detailsOn: boolean;
  detailsThin: boolean;
  filesOn: boolean;
  waiting: number;
  /** Dev servers running and crashed, and sessions linked with another: figures in the list. */
  servers: number;
  crashed: number;
  linked: number;
  claudeVersion?: string;
  /** Which agents a session can start on (signed in): Claude accounts, the Codex login, the Antigravity login. */
  agents: { claude: boolean; codex: boolean; antigravity: boolean };
  /** The focused session's pane, now (for the checkmarks). */
  paneNow: () => MenuPane | undefined;
  /** Runs fn on the focused session's pane, switching to Sessions first when another screen is showing. */
  withPane: (fn: (p: MenuPane) => void) => void;
  /** Snip.tsx: drag a part of the screen into the prompt. */
  snip: () => void;
  newSession: () => void;
  /** A new session in its own git worktree of the focused session's repo. */
  newWorktree: () => void;
  rename: () => void;
  toggleSplit: () => void;
  fork: () => void;
  closeSession: () => void;
  toggleRail: () => void;
  toggleDetails: () => void;
  toggleThin: () => void;
  toggleFiles: () => void;
  toggleWrap: () => void;
  nextNeedsYou: () => void;
  /** The Settings window at a tab. */
  openSettings: (tab: 'accounts' | 'appearance' | 'chat') => void;
  openSession: (id: string) => void;
};

/** sub: a submenu, opened by hovering the item or Right / Enter; a click on an item with both sub and run runs it. */
type Item = { label: string; keys?: string; run?: () => void; sub?: () => Item[]; disabled?: boolean; checked?: boolean; dot?: LaneStatus; title?: string } | 'sep';
/** A title of the list. run: it acts by itself and opens nothing; note: a figure at its end; last: a rule follows. */
type MenuDef = { label: string; access: string; items?: () => Item[]; run?: () => void; checked?: boolean; note?: string; bad?: boolean; title?: string; keys?: string; last?: boolean };
const entries = (m: MenuDef | undefined): Item[] => m?.items?.() ?? [];

/** Where focus was before the bar took it, and what the Edit menu can act on there. */
type Before = { el: HTMLElement | null; editable: boolean; selected: boolean };
const EDITABLE = 'input, textarea, [contenteditable="true"], .cm-editor';
function readBefore(): Before {
  const el = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
  const editable = !!el?.closest(EDITABLE) && !(el as HTMLInputElement).readOnly && !(el as HTMLInputElement).disabled;
  const f = el as HTMLInputElement | null;
  const fieldSel = !!f && /^(INPUT|TEXTAREA)$/.test(f.tagName) && typeof f.selectionStart === 'number' && f.selectionStart !== f.selectionEnd;
  const pageSel = !!window.getSelection()?.toString();
  return { el, editable, selected: fieldSel || pageSel };
}

const ctrlN = (i: number) => (i < 9 ? `Ctrl+${i + 1}` : undefined);

function buildMenus(app: MenuApp, before: Before, win: WinInfo | undefined, about: () => void): MenuDef[] {
  const pane = app.paneNow();
  const edit = (a: WinAction) => () => void window.quill.winAction(a);
  const dev = !!win?.dev;
  const settings: MenuDef = {
    label: 'Settings',
    access: 'T',
    last: true,
    items: () => [
      { label: 'Accounts…', keys: 'Ctrl+,', run: () => app.openSettings('accounts') },
      { label: 'Appearance…', run: () => app.openSettings('appearance') },
      { label: 'Chat and words…', run: () => app.openSettings('chat') },
      ...(FIXED_LOOK ? [] : [
      { label: 'Display', sub: () => PALETTES.map((p): Item => ({ label: p.label, title: p.note, checked: paletteNow() === p.id, run: () => setPalette(p.id) })) },
      { label: 'Chassis', sub: () => CHASSIS.map((c): Item => ({ label: c.label, title: c.note, checked: chassisNow() === c.id, run: () => setChassis(c.id) })) },
      { label: 'Glow', sub: () => GLOWS.map((g): Item => ({ label: g.label, title: g.note, checked: glowNow() === g.id, run: () => setGlow(g.id) })) },
      ]),
      'sep',
      {
        // Claude Code's own settings screens, otherwise only reachable by typing their commands.
        label: 'Claude Code',
        sub: () => [
          { label: 'Config', keys: '/config', run: () => app.withPane((p) => p.command('/config')) },
          { label: 'Permissions', keys: '/permissions', run: () => app.withPane((p) => p.command('/permissions')) },
          { label: 'Hooks', keys: '/hooks', run: () => app.withPane((p) => p.command('/hooks')) },
          { label: 'MCP servers', keys: '/mcp', run: () => app.withPane((p) => p.command('/mcp')) },
          { label: 'Memory', keys: '/memory', run: () => app.withPane((p) => p.command('/memory')) },
        ],
      },
    ],
  };
  return [
    { label: 'Files', access: 'F', keys: 'Ctrl+Shift+E', run: app.toggleFiles, checked: app.filesOn, title: "The session's project files" },
    { label: 'Servers', access: 'R', run: () => window.dispatchEvent(new Event(OPEN_SERVERS)), checked: serversShown(), note: app.crashed ? `${app.crashed} crashed` : app.servers ? String(app.servers) : undefined, bad: app.crashed > 0, title: "Every session's dev servers" },
    { label: 'Team', access: 'M', run: () => window.dispatchEvent(new Event(OPEN_TEAM)), checked: teamShown(), note: app.linked ? String(app.linked) : undefined, title: 'Which sessions work together, what they said to each other, and a prompt for any of them' },
    { label: 'Skills', access: 'K', run: () => browseCommands(), title: app.following ? FOLLOW_NOTE : "The focused session's skills and commands" },
    { label: 'Commands', access: 'C', keys: 'Ctrl+K', run: () => window.dispatchEvent(new Event(OPEN_PALETTE)), title: 'Find and run any menu command, or go to a session' },
    settings,
    {
      label: 'Session',
      access: 'S',
      items: () => [
        { label: 'New session', keys: 'Ctrl+Shift+N', run: app.newSession },
        { label: 'New project', run: openNewProject, title: 'One of your projects: a name, and any folders you like' },
        {
          label: 'New session on',
          title: 'A new session in this project on the agent you pick',
          sub: () =>
            AGENTS.map(([id, name]): Item => ({
              label: name,
              run: () => window.quill.newAgentLane(id, app.focusedRoot),
              disabled: !app.agents[id],
              title: app.agents[id] ? undefined : `Sign in to ${name} first (Settings > Accounts)`,
            })),
        },
        { label: 'New session in a worktree', run: app.newWorktree, disabled: !app.canWorktree, title: app.canWorktree ? 'Its own branch and folder of this repo, so it never edits the same files as another session' : 'Pick a project first' },
        { label: 'Reopen closed session', keys: 'Ctrl+Shift+T', run: () => window.quill.reopenLane(), title: 'Brings back the last session you closed' },
        { label: 'Resume…', keys: '/resume', run: () => app.withPane((p) => p.command('/resume')), disabled: app.busy, title: app.busy ? 'Wait for the turn to finish' : undefined },
        'sep',
        { label: 'Rename…', keys: 'F2', run: app.rename },
        { label: app.split ? 'Unsplit' : 'Split right', keys: 'Ctrl+\\', run: app.toggleSplit },
        { label: 'Fork from last message', run: app.fork, disabled: !app.canFork, title: app.busy ? 'Wait for the turn to finish' : undefined },
        { label: 'Verify before done', run: app.toggleVerify, checked: app.verifyOn, title: "After each turn that edits files, run the project's check; a failure goes back to the agent, up to 3 times" },
        { label: 'Rewind…', keys: 'Esc Esc', run: () => app.withPane((p) => p.command('/rewind')), disabled: app.busy || app.following },
        'sep',
        { label: 'Close session', run: app.closeSession },
      ],
    },
    {
      label: 'Edit',
      access: 'E',
      items: () => [
        { label: 'Undo', keys: 'Ctrl+Z', run: edit('undo'), disabled: !before.editable },
        { label: 'Redo', keys: 'Ctrl+Y', run: edit('redo'), disabled: !before.editable },
        'sep',
        { label: 'Cut', keys: 'Ctrl+X', run: edit('cut'), disabled: !before.editable || !before.selected },
        { label: 'Copy', keys: 'Ctrl+C', run: edit('copy'), disabled: !before.selected },
        { label: 'Paste', keys: 'Ctrl+V', run: edit('paste'), disabled: !before.editable },
        { label: 'Select all', keys: 'Ctrl+A', run: edit('selectAll'), disabled: !before.editable },
        'sep',
        { label: 'Snip screen to prompt', keys: 'Ctrl+Shift+X', run: app.snip },
        'sep',
        { label: 'Copy last reply', keys: '/copy', run: () => app.withPane((p) => p.command('/copy')) },
        'sep',
        { label: 'Find in transcript', keys: 'Ctrl+F', run: () => app.withPane((p) => p.find()) },
      ],
    },
    {
      label: 'View',
      access: 'V',
      items: () => [
        { label: 'Session list', keys: 'Ctrl+Shift+L', run: app.toggleRail, checked: app.railOpen },
        { label: 'Files', keys: 'Ctrl+Shift+E', run: app.toggleFiles, checked: app.filesOn },
        { label: 'Thin Details', keys: 'Ctrl+I', run: app.toggleDetails, checked: app.detailsThin },
        { label: 'Orchestration', run: () => window.dispatchEvent(new Event(OPEN_TEAM)), checked: teamShown(), title: 'Which sessions work together, what they said to each other, and a prompt for any of them' },
        'sep',
        { label: 'Transcript mode', keys: 'Ctrl+O', run: () => app.withPane((p) => p.toggleExpand()), checked: !!pane?.transcript },
        { label: 'Follow edits', keys: 'Ctrl+Shift+F', run: () => app.withPane((p) => p.toggleFollowEdits()), checked: !!pane?.followEdits },
        'sep',
        { label: 'Compact sidebar (hide until hovered)', run: () => void toggleRailAutoHide(), checked: getRailAutoHide() },
        { label: 'Compact Details (hide until hovered)', run: () => void toggleDetailsAutoHide(), checked: getDetailsAutoHide() },
        'sep',
        { label: 'Chat settings…', run: () => app.openSettings('chat'), title: 'Dense transcript (Ctrl+Shift+D), wrap (Alt+Z), turn times, Now header, diffs, Vim keys, words' },
      ],
    },
    {
      label: 'Go',
      access: 'G',
      items: () => [
        { label: app.waiting > 1 ? `Next session needing you (${app.waiting})` : 'Next session needing you', keys: 'Ctrl+J', run: app.nextNeedsYou, disabled: !app.waiting },
        'sep',
        ...app.sessions.slice(0, 9).map((l, i): Item => ({ label: l.name, keys: ctrlN(i), run: () => app.openSession(l.id), checked: l.id === app.focusedId, dot: l.status })),
        'sep',
        { label: 'Servers', run: () => window.dispatchEvent(new Event(OPEN_SERVERS)), checked: serversShown() },
        { label: 'Usage', run: () => window.dispatchEvent(new Event(OPEN_USAGE)), checked: usageShown(), title: 'Which session used how much of which account, and when' },
        { label: 'Council', run: () => window.dispatchEvent(new Event(OPEN_COUNCIL)), checked: councilShown(), title: 'Claude, Codex and Antigravity deliberate on one question, read-only, and write a verdict' },
      ],
    },
    {
      label: 'Window',
      access: 'W',
      items: () => [
        { label: 'Minimize', run: () => void window.quill.winAction('minimize') },
        { label: win?.maximized ? 'Restore' : 'Maximize', run: () => void window.quill.winAction('maximize') },
        ...(dev
          ? (['sep', { label: 'Reload', keys: 'F5', run: () => void window.quill.winAction('reload') }, { label: 'Toggle devtools', keys: 'F12', run: () => void window.quill.winAction('devtools') }] as Item[])
          : []),
      ],
    },
    {
      label: 'Help',
      access: 'H',
      items: () => [
        { label: 'Command palette…', keys: 'Ctrl+K', run: () => window.dispatchEvent(new Event(OPEN_PALETTE)), title: 'Find and run any menu command, or go to a session' },
        { label: 'Welcome…', run: () => window.dispatchEvent(new Event(OPEN_WELCOME)), title: 'The first-launch sheet: what the app is and four things to check' },
        { label: 'Take the tour', run: () => window.dispatchEvent(new Event(OPEN_TOUR)), title: 'The main parts of the window, one at a time' },
        { label: 'All features…', run: () => window.dispatchEvent(new Event(OPEN_FEATURES)), title: 'Everything the app does, with its keys' },
        'sep',
        { label: 'Keyboard shortcuts', keys: '/help', run: () => app.withPane((p) => p.command('/help')) },
        { label: 'Usage and limits', keys: '/usage', run: () => app.withPane((p) => p.command('/usage')) },
        'sep',
        { label: `About ${APP_NAME}`, run: about },
      ],
    },
  ];
}

/** The palette's rows: every menu command (submenus too, as 'Display: Champagne'), then the open sessions. */
function paletteEntries(menus: MenuDef[], app: MenuApp): PaletteEntry[] {
  const out: PaletteEntry[] = [];
  const walk = (items: Item[], group: string, prefix: string) => {
    for (const it of items) {
      if (it === 'sep') continue;
      const label = prefix ? `${prefix}: ${it.label.replace(/…$/, '')}` : it.label.replace(/…$/, '');
      if (it.sub) walk(it.sub(), group, label);
      if (it.run && !/^Command palette/.test(it.label)) out.push({ label, group, keys: it.keys?.replace(/\+/g, ' '), title: it.title, disabled: it.disabled, run: it.run });
    }
  };
  for (const m of menus) walk(entries(m), m.label, '');
  // The focused session's quick commands: /compact runs; /ask and /council fill the prompt for your words.
  if (app.focusedId) {
    const fill = (t: string) => () =>
      app.withPane((p) => {
        p.setInput(t);
        p.input()?.focus();
      });
    out.push({ label: app.compactLabel === 'Compact' ? 'Compact conversation' : `Compact conversation: ${app.compactLabel}`, group: 'Session', keys: '/compact', disabled: app.compactOff, title: app.compactTitle, run: () => compactSession(app.focusedId) });
    for (const [id, name, word] of [['codex', 'Codex', 'codex'], ['antigravity', 'Antigravity', 'agy'], ['claude', 'Claude', 'claude']] as const)
      if (app.agents[id]) out.push({ label: `Consult ${name}`, group: 'Session', keys: `/ask ${word}`, title: `Ask ${name} a question about this folder, read-only`, run: fill(`/ask ${word} `) });
    const pair = raceDefaults((['claude', 'codex', 'antigravity'] as const).filter((e) => app.agents[e]));
    if (pair) out.push({ label: 'Race two agents…', group: 'Session', keys: '/race', title: 'The same prompt on two agents, each in its own worktree; merge the one you like', run: fill(`/race ${pair.map((e) => (e === 'antigravity' ? 'agy' : e)).join(' ')} `) });
    out.push({ label: 'Skills and commands', group: 'Session', keys: '/', disabled: app.following, title: app.following ? FOLLOW_NOTE : "Browse and search what this session can run", run: () => browseCommands() });
    out.push({ label: 'Convene Council', group: 'Session', keys: '/council', title: 'Claude, Codex and Antigravity debate one question, read-only', run: fill('/council ') });
  }
  for (const p of app.projects) out.push({ label: `New session in ${p.name}`, group: 'Projects', run: () => window.quill.newLaneInProject(p.id) });
  for (const s of app.sessions) if (s.id !== app.focusedId) out.push({ label: s.name, group: 'Go to session', dot: s.status, run: () => app.openSession(s.id) });
  return out;
}

const accessAt = (m: MenuDef) => Math.max(0, m.label.toLowerCase().indexOf(m.access.toLowerCase()));
const usable = (it: Item | undefined) => !!it && it !== 'sep' && !it.disabled;

/** Memoised: App builds `app` with useMemo and stable functions, so it re-renders only when a value in it changes. */
export const MenuBar = React.memo(function MenuBar({ app }: { app: MenuApp }) {
  /** The open menu, or -1; `active` is the bar holding the keyboard (Alt tap or a menu open). */
  const [open, setOpen] = useState(-1);
  const [active, setActive] = useState(false);
  /** Opened from the More key: a compact rail stays out under the list. */
  const [keyed, setKeyed] = useState(false);
  /** Access-key underlines: only when the bar was reached from the keyboard (Alt), as in Windows. */
  const [cues, setCues] = useState(false);
  const [bar, setBar] = useState(0);
  const [hl, setHl] = useState(-1);
  const [win, setWin] = useState<WinInfo>();
  const [aboutOpen, setAboutOpen] = useState(false);
  const [palOpen, setPalOpen] = useState(false);
  const before = useRef<Before>({ el: null, editable: false, selected: false });
  const navRef = useRef<HTMLElement>(null);
  const btns = useRef<(HTMLButtonElement | null)[]>([]);
  const dd = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: 0, top: 0 });
  const [anchor, setAnchor] = useState({ left: 8, bottom: 8 });
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const hovered = useRef(-1);
  const overRow = useRef('');
  /** Open submenus: the item index at each level, and the highlighted row in each (Right opens, Left closes). */
  const [chain, setChain] = useState<number[]>([]);
  const [subHl, setSubHl] = useState<number[]>([]);

  const menus = buildMenus(app, before.current, win, () => setAboutOpen(true));
  const items = entries(menus[open]);

  // Ctrl+K (App, or the prompt when nothing is after the caret) and Help > Command palette open it; Edit commands act
  // on what had focus before, as from the menus.
  useEffect(() => {
    const open = () => {
      if (palOpen) return;
      before.current = readBefore();
      void window.quill.winAction('info').then(setWin, () => {});
      setPalOpen(true);
    };
    window.addEventListener(OPEN_PALETTE, open);
    return () => window.removeEventListener(OPEN_PALETTE, open);
  }, [palOpen]);
  const closePalette = () => {
    setPalOpen(false);
    const el = before.current.el;
    if (el?.isConnected) el.focus({ preventScroll: true });
  };
  const remember = () => {
    if (!active) before.current = readBefore();
  };
  const openAt = (i: number, firstRow: boolean) => {
    const n = menus.length;
    const at = ((i % n) + n) % n;
    overRow.current = ''; // a menu that closes under the pointer sends no pointerleave
    setOpen(at);
    setBar(at);
    setActive(true);
    const list = entries(menus[at]);
    setHl(firstRow ? list.findIndex(usable) : -1);
    setChain([]);
    setSubHl([]);
    void window.quill.winAction('info').then(setWin, () => {});
  };
  /** Close everything; focus goes back to where it was unless the click went somewhere else. */
  const closeAll = (restore = true) => {
    clearTimeout(hoverTimer.current);
    hovered.current = -1;
    setOpen(-1);
    setActive(false);
    setCues(false);
    setHl(-1);
    setChain([]);
    setSubHl([]);
    const el = before.current.el;
    if (restore && el?.isConnected) el.focus({ preventScroll: true });
  };
  /** A title from the keyboard, or one that acts by itself. */
  const enter = (i: number, firstRow: boolean) => {
    const act = menus[i]?.run;
    if (!act) return openAt(i, firstRow);
    closeAll(true);
    act();
  };
  const run = (it: Item) => {
    if (it === 'sep' || it.disabled || !it.run) return;
    closeAll(true);
    it.run();
  };
  /** The rows at submenu depth d (0: the menu itself). */
  const levelItems = (d: number): Item[] => {
    let list = items;
    for (let j = 0; j < d; j++) {
      const it = list[chain[j]!];
      list = it && it !== 'sep' && it.sub ? it.sub() : [];
    }
    return list;
  };
  /** Open the submenu of row i at depth d (closing anything deeper), its first row highlighted when asked. */
  const openSub = (d: number, i: number, firstRow: boolean) => {
    const it = levelItems(d)[i];
    if (!it || it === 'sep' || !it.sub) return;
    setChain([...chain.slice(0, d), i]);
    setSubHl([...subHl.slice(0, d), firstRow ? it.sub().findIndex(usable) : -1]);
  };
  const hlAt = (d: number) => (d === 0 ? hl : subHl[d - 1] ?? -1);
  const setHlAt = (d: number, i: number) => (d === 0 ? setHl(i) : setSubHl((h) => [...h.slice(0, d - 1), i]));

  useLayoutEffect(() => {
    if (!active) return;
    // Peeking, there are two: the one that shows is the open sidebar's.
    const k = (document.querySelector('.sb-over .rl-menu') ?? document.querySelector('.rl-menu'))?.getBoundingClientRect();
    // A compact rail is off screen: the window's corner then.
    setAnchor(k && k.right > 0 ? { left: k.left, bottom: window.innerHeight - k.top + 6 } : { left: 8, bottom: 8 });
  }, [active]);
  useEffect(() => navRef.current?.querySelectorAll('.mbar-item.hl').forEach((x) => x.scrollIntoView({ block: 'nearest' })), [hl, subHl]);
  // Not measured in openAt: the titles have no box until the list shows.
  useLayoutEffect(() => {
    const el = dd.current;
    const r = btns.current[open]?.getBoundingClientRect();
    if (!el || !r) return;
    setPos({ left: Math.max(8, Math.min(r.right + 8, window.innerWidth - el.offsetWidth - 8)), top: Math.max(8, Math.min(r.top - 6, window.innerHeight - el.offsetHeight - 12)) });
  }, [open, anchor]);
  // The keyboard goes to the open menu, or to the bar's focused title in Alt mode.
  useEffect(() => {
    if (open >= 0) dd.current?.focus({ preventScroll: true });
    else if (active) btns.current[bar]?.focus({ preventScroll: true });
  }, [open, active, bar]);
  // A click outside, or the window losing focus, closes.
  useEffect(() => {
    if (!active) return;
    const down = (e: PointerEvent) => {
      // The More key toggles: closed here too, its click would open it again.
      if (!navRef.current?.contains(e.target as Node) && !(e.target as Element).closest?.('.rl-menu')) closeAll(false);
    };
    const blur = () => closeAll(false);
    // The rail may swap for its other form next: Foot (Sidebar.tsx) passes the focus on.
    const resize = () => {
      closeAll(false);
      document.querySelector<HTMLElement>('.rl-menu')?.focus({ preventScroll: true });
    };
    document.addEventListener('pointerdown', down, true);
    window.addEventListener('blur', blur);
    window.addEventListener('resize', resize);
    return () => {
      document.removeEventListener('pointerdown', down, true);
      window.removeEventListener('blur', blur);
      window.removeEventListener('resize', resize);
    };
  }, [active]);
  // A bare Alt tap (pressed and released with nothing else) focuses the bar, as in Windows apps. Alt with
  // another key (Alt+Z, Alt+arrows, AltGr) never does.
  useEffect(() => {
    let armed = false;
    const down = (e: KeyboardEvent) => {
      armed = e.key === 'Alt' && !e.ctrlKey && !e.shiftKey && !e.metaKey && !e.repeat;
    };
    const up = (e: KeyboardEvent) => {
      if (e.key !== 'Alt' || !armed) return;
      armed = false;
      if (document.querySelector('.modal[aria-modal="true"]')) return; // a dialog owns the keyboard
      e.preventDefault();
      toggle(true);
    };
    const toggle = (alt: boolean) => {
      if (activeRef.current) return closeAll(true);
      before.current = readBefore();
      // Alt starts at the menus, past the keys: Alt then Enter still opens Session.
      setBar(alt ? menus.findIndex((m) => m.label === 'Session') : 0);
      setActive(true);
      setKeyed(!alt);
      setCues(alt);
    };
    const key = () => toggle(false);
    window.addEventListener(OPEN_MENUS, key);
    const reset = () => (armed = false);
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    window.addEventListener('pointerdown', reset, true);
    window.addEventListener('blur', reset);
    return () => {
      window.removeEventListener(OPEN_MENUS, key);
      window.removeEventListener('keydown', down, true);
      window.removeEventListener('keyup', up, true);
      window.removeEventListener('pointerdown', reset, true);
      window.removeEventListener('blur', reset);
    };
  }, []);
  const activeRef = useRef(active);
  activeRef.current = active;
  // Screenshots: ?view=menu opens View, menu-session / menu-go / menu-alt the others (alt: the bar in Alt mode),
  // menu-palette Settings with its Display submenu open.
  useEffect(() => {
    const v = new URLSearchParams(location.search).get('view') ?? '';
    if (!v.startsWith('menu')) return;
    const t = setTimeout(() => {
      if (v === 'menu-alt') return setActive(true), setCues(true);
      openAt(menus.findIndex((m) => m.label === ({ 'menu-session': 'Session', 'menu-go': 'Go', 'menu-edit': 'Edit', 'menu-palette': 'Settings' }[v] ?? 'View')), true);
      // menu-palette: Settings > Display open, the one in use lit.
      if (v === 'menu-palette' && !FIXED_LOOK) (setChain([3]), setSubHl([Math.max(0, PALETTES.findIndex((p) => p.id === paletteNow()))]), setHl(3));
    }, 300);
    return () => clearTimeout(t);
  }, []);

  const step = (from: number, dir: 1 | -1, list: Item[] = items) => {
    for (let k = 1; k <= list.length; k++) {
      const i = (((from + dir * k) % list.length) + list.length) % list.length;
      if (usable(list[i])) return i;
    }
    return from;
  };
  const onKey = (e: React.KeyboardEvent) => {
    const k = e.key;
    let used = true;
    if (open >= 0) {
      // Keys act on the deepest open level.
      const d = chain.length;
      const list = levelItems(d);
      const h = hlAt(d);
      const cur = h >= 0 ? list[h] : undefined;
      if (k === 'ArrowDown') setHlAt(d, step(h < 0 ? -1 : h, 1, list));
      else if (k === 'ArrowUp') setHlAt(d, step(h < 0 ? list.length : h, -1, list));
      else if (k === 'Home') setHlAt(d, step(-1, 1, list));
      else if (k === 'End') setHlAt(d, step(list.length, -1, list));
      else if (k === 'ArrowRight') {
        if (cur && cur !== 'sep' && cur.sub) openSub(d, h, true);
      } else if (k === 'ArrowLeft') {
        if (d > 0) (setChain(chain.slice(0, d - 1)), setSubHl(subHl.slice(0, d - 1)));
        else (setOpen(-1), setHl(-1));
      } else if (k === 'Enter' || k === ' ') {
        if (cur && cur !== 'sep' && cur.sub && !cur.run) openSub(d, h, true);
        else if (cur) run(cur);
      } else if (k === 'Escape') closeAll(true);
      else if (k === 'Tab') closeAll(true);
      else used = false;
    } else if (active) {
      const access = menus.findIndex((m) => m.access.toLowerCase() === k.toLowerCase());
      if (k === 'ArrowDown') setBar((b) => (b + 1) % menus.length);
      else if (k === 'ArrowUp') setBar((b) => (b + menus.length - 1) % menus.length);
      else if (k === 'Enter' || k === ' ' || (k === 'ArrowRight' && !menus[bar].run)) enter(bar, true);
      else if (k === 'ArrowRight') used = true;
      else if (k === 'ArrowLeft') used = true;
      else if (access >= 0 && !e.ctrlKey && !e.altKey) enter(access, true);
      else if (k === 'Escape' || k === 'Tab') closeAll(true);
      else used = false;
    } else used = false;
    if (used) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  /** A submenu is its menu's next sibling, not a child: a menu that scrolls would clip it. */
  const placeSub = useCallback((el: HTMLDivElement | null) => {
    const r = el?.previousElementSibling?.querySelector('.sub-open')?.getBoundingClientRect();
    if (!el || !r) return;
    el.style.left = `${Math.max(8, Math.min(r.right + 8, window.innerWidth - el.offsetWidth - 8))}px`;
    el.style.top = `${Math.max(8, Math.min(r.top - 6, window.innerHeight - el.offsetHeight - 12))}px`;
  }, []);

  const renderRows = (list: Item[], d: number): React.ReactNode =>
    list.map((it, i) =>
      it === 'sep' ? (
        <div key={`s${i}`} className="mbar-sep hf-rule" role="separator" />
      ) : (
        <div key={`${it.label}${i}`} className="mbar-row">
          <button
            className={`mbar-item${hlAt(d) === i ? ' hl' : ''}${it.sub ? ' has-sub' : ''}${chain[d] === i ? ' sub-open' : ''}`}
            role={it.checked !== undefined ? 'menuitemcheckbox' : 'menuitem'}
            aria-checked={it.checked !== undefined ? it.checked : undefined}
            aria-haspopup={it.sub ? 'menu' : undefined}
            aria-expanded={it.sub ? chain[d] === i : undefined}
            aria-disabled={it.disabled || undefined}
            tabIndex={-1}
            title={it.title}
            onPointerDown={(e) => e.preventDefault()}
            // As on the titles: a menu that opens under a pointer at rest keeps the keyboard's row.
            onPointerMove={(e) => {
              if (overRow.current === `${d}:${i}` || (!e.movementX && !e.movementY)) return;
              overRow.current = `${d}:${i}`;
              setHlAt(d, it.disabled ? -1 : i);
              if (it.sub) openSub(d, i, false);
              else if (chain.length > d) (setChain(chain.slice(0, d)), setSubHl(subHl.slice(0, d)));
            }}
            onPointerLeave={() => (overRow.current = '')}
            onClick={() => (it.run ? run(it) : openSub(d, i, true))}
          >
            <span className="mbar-check" aria-hidden="true">{it.checked ? '✓' : ''}</span>
            <span className="mbar-label ellipsis">
              {it.dot && <span className={`mbar-dot hf-lamp ${it.dot}`} aria-hidden="true" />}
              {it.label}
            </span>
            <span className="mbar-keys">{it.sub ? <span className="mbar-more-ico" aria-hidden="true">›</span> : it.keys && <kbd className="hf-key">{it.keys}</kbd>}</span>
          </button>
        </div>
      ),
    );

  return (
    <>
      {/* Deliberate: aria-modal while the bar holds the keyboard. The app's other key layers (the global handler,
          the transcript pager, waiting boxes) stand down while anything aria-modal is on screen, so arrows and
          Esc go to the menu and never scroll, leave transcript mode or interrupt a session behind it. */}
      <nav ref={navRef} className={`mbar${active ? ` active${keyed ? ' keyed' : ''}` : ''}`} aria-label="Menu" aria-modal={active ? true : undefined} style={anchor} onKeyDown={onKey}>
        {menus.map((m, i) => (
          <button
            key={m.label}
            ref={(el) => void (btns.current[i] = el)}
            className={`mbar-title${open === i ? ' open' : ''}${m.run ? ' act' : ''}${m.checked ? ' now' : ''}${m.last ? ' last' : ''}`}
            aria-haspopup={m.run ? undefined : 'menu'}
            aria-expanded={m.run ? undefined : open === i}
            aria-pressed={m.run && m.checked !== undefined ? m.checked : undefined}
            title={m.title && `${m.title}${m.keys ? ` (${m.keys.replace(/\+/g, ' ')})` : ''}`}
            tabIndex={active && bar === i ? 0 : -1}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.preventDefault(); // focus moves to the menu itself, not the title
              clearTimeout(hoverTimer.current);
              remember();
              setCues(false);
              if (open !== i && !m.run) openAt(i, false);
            }}
            onClick={(e) => {
              // Keyboard activation of a focused title (pointer clicks are handled on pointerdown).
              if (m.run || (e.detail === 0 && open !== i)) enter(i, true);
            }}
            // Delayed: the way from a title to its menu crosses other titles. Not onPointerEnter: that fires when the
            // list appears under a pointer at rest, and an Alt tap would open whatever lies there.
            onPointerMove={(e) => {
              if (hovered.current === i || (!e.movementX && !e.movementY)) return;
              hovered.current = i;
              clearTimeout(hoverTimer.current);
              if (open !== i) hoverTimer.current = setTimeout(() => (m.run ? (setOpen(-1), setBar(i)) : openAt(i, false)), 120);
            }}
            onPointerLeave={() => {
              hovered.current = -1;
              clearTimeout(hoverTimer.current);
            }}
          >
            {cues ? (
              <>
                {/* The access letter where it sits in the word (Settings: t, as S is Session's). */}
                {m.label.slice(0, accessAt(m))}
                <u>{m.label[accessAt(m)]}</u>
                {m.label.slice(accessAt(m) + 1)}
              </>
            ) : (
              m.label
            )}
            {m.note && <span className={`mbar-note${m.bad ? ' bad' : ''}`}>{m.note}</span>}
          </button>
        ))}
        {open >= 0 && (
          <div ref={dd} className="mbar-menu" role="menu" aria-label={menus[open].label} tabIndex={-1} style={{ left: pos.left, top: pos.top }}>
            {renderRows(items, 0)}
          </div>
        )}
        {open >= 0 &&
          chain.map((i, d) => {
            const it = levelItems(d)[i];
            return it && it !== 'sep' && it.sub ? (
              <div key={chain.slice(0, d + 1).join()} ref={placeSub} className="mbar-menu mbar-sub" role="menu" aria-label={it.label}>
                {renderRows(it.sub(), d + 1)}
              </div>
            ) : null;
          })}
      </nav>
      {palOpen && (
        <Palette
          entries={paletteEntries(menus, app)}
          onClose={closePalette}
          onRun={(e) => {
            closePalette();
            e.run();
          }}
        />
      )}
      {aboutOpen && (
        <Modal label={`About ${APP_NAME}`} onClose={() => setAboutOpen(false)}>
          <div className="modal-head">
            <h2>{APP_NAME}</h2>
            <ModalClose onClose={() => setAboutOpen(false)} />
          </div>
          <dl className="mbar-about">
            <dt>Version</dt>
            <dd>{win?.version ?? '-'}</dd>
            <dt>Electron</dt>
            <dd>{win?.electron ?? '-'}</dd>
            <dt>Claude Code</dt>
            <dd>{app.claudeVersion ?? '-'}</dd>
          </dl>
        </Modal>
      )}
    </>
  );
});
