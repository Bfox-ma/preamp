// The sidebar (ADR 0046, docs/systems/sessions-and-panes.md): open (`Rail`), collapsed (`RailStrip`) and the open form
// laid over the windows while the pointer is on the strip (`StripPeek`). Recents, then your projects, then the plan
// limits (SidebarUsage.tsx) and the foot. What it lists comes from past.ts and core/recents.ts alone.
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { LaneSummary, LanesWire, SessionSummary, UserProject } from '../../main/index';
import { whenText } from '../../core/cron';
import { linkInfo } from '../../core/orchestration';
import { canDropBeside, movedBeside, shownStatus } from '../../core/railorder';
import { closedWhen, historyWhen, laneOrderOf, monogram, openOrder, type SidebarModel } from '../../core/recents';
import { rowText } from '../../core/rowname';
import { engineLabel } from '../../core/tools';
import { limitAccounts } from './Accounts';
import { KIND_WORD, railKind, StateMark } from './ActivityMark';
import { base, INITIAL_VIEW, openNewProject, store } from './common';
import { useUnsaved } from './Files';
import { goalsByLead, goalTitle } from './Goals';
import { titleOf } from './Home';
import { useTick } from './instant';
import { OPEN_MENUS } from './MenuBar';
import { openingOf, pastById, reopen, useSidebarModel } from './past';
import { ProjectMenu, type ProjectMenuAt } from './ProjectMenu';
import { MenuGroup, MenuItem, RackMenu } from './RackMenu';
import { draggedId, PROJECT_MENU_EVENT, RAIL_FILTER_EVENT, RAIL_TOGGLE_EVENT, RENAME_EVENT, sessionDrag, useSessionMenu } from './SessionList';
import type { SessionMenuStage } from './SessionMenu';
import { bgLive, peekAcct, PEEK_SHOT, PreviewCard, stateCounts, usePeek, type PeekAcct } from './SessionRail';
import { SidebarUsage, SidePopover } from './SidebarUsage';
import { useTeamHover } from './Team';
import { toolName } from './ui';
import { setOpenProjects, setProjectOpen, toggleRailAutoHide, useOpenProjects, useRailAutoHide } from './viewPrefs';

/** Closed conversations under Recents, and how many more each press on "N earlier" adds. */
const CLOSED = 4;
const MORE = 10;
/** Rows a filter shows of the closed ones. */
const FOUND = 60;

const PATHS = {
  panel: <><rect x="2.5" y="3.5" width="13" height="11" rx="2.5" /><path d="M7 3.5v11" /></>,
  search: <><circle cx="8" cy="8" r="4.5" /><path d="M11.5 11.5 15 15" /></>,
  plus: <path d="M9 4v10M4 9h10" />,
  folder: <path d="M2.5 5.5a1.5 1.5 0 0 1 1.5-1.5h3l1.5 1.8H14a1.5 1.5 0 0 1 1.5 1.5v5.2A1.5 1.5 0 0 1 14 14H4a1.5 1.5 0 0 1-1.5-1.5v-7Z" />,
  more: <g fill="currentColor" stroke="none"><circle cx="4.5" cy="9" r="1.3" /><circle cx="9" cy="9" r="1.3" /><circle cx="13.5" cy="9" r="1.3" /></g>,
};
const Glyph = ({ n, size = 18 }: { n: keyof typeof PATHS; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {PATHS[n]}
  </svg>
);
const Chevron = () => (
  <svg className="sb-ch" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m4.5 2.5 3.5 3.5-3.5 3.5" />
  </svg>
);

const FOLD_MS = 200;
/** Its height opens and closes. The last content stays drawn while it closes. enter: also opens on mount. */
function Fold({ open, enter, children }: { open: boolean; enter?: boolean; children: React.ReactNode }) {
  const [drawn, setDrawn] = useState(open);
  const [out, setOut] = useState(open && !enter);
  const box = useRef<HTMLDivElement>(null);
  const last = useRef(children);
  if (open) last.current = children;
  useLayoutEffect(() => {
    if (!open) {
      setOut(false);
      // Not transitionend: reduced motion has no transition.
      const t = setTimeout(() => setDrawn(false), FOLD_MS + 20);
      return () => clearTimeout(t);
    }
    setDrawn(true);
  }, [open]);
  useLayoutEffect(() => {
    if (!open || !drawn || out) return;
    box.current?.getBoundingClientRect(); // the closed state has to be laid out once, or there is nothing to move from
    setOut(true);
  }, [open, drawn, out]);
  if (!drawn && !open) return null;
  return (
    <div ref={box} className={`sb-fold${out && open ? ' open' : ''}`} inert={!open}>
      <div>{drawn || open ? last.current : null}</div>
    </div>
  );
}

/**
 * One Tab stop for a list of rows ([data-nav]): the row last used, else the focused session's. Arrows, Home and End
 * walk what is drawn, so folded rows are never reached.
 */
function useNav(focused: string) {
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<string>();
  const rows = () => [...(box.current?.querySelectorAll<HTMLElement>('[data-nav]') ?? [])].filter((x) => !x.closest('[inert]'));
  useEffect(() => {
    if (!box.current?.contains(document.activeElement)) setAt(undefined);
  }, [focused]);
  const stop = at ?? focused;
  useEffect(() => {
    const all = rows();
    if (all.length && !all.some((x) => x.dataset.nav === stop)) setAt(all[0].dataset.nav);
  });
  const bind = {
    ref: box,
    onFocus: (e: React.FocusEvent) => {
      const n = (e.target as HTMLElement).closest<HTMLElement>('[data-nav]')?.dataset.nav;
      if (n) setAt(n);
    },
    onKeyDown: (e: React.KeyboardEvent) => {
      const all = rows();
      const i = all.indexOf(e.target as HTMLElement);
      if (i < 0 || e.defaultPrevented || e.ctrlKey || e.altKey || e.shiftKey) return;
      const to = e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowUp' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : -1;
      if (!all[to]) return;
      e.preventDefault();
      e.stopPropagation();
      all[to].focus();
    },
  };
  return { stop, bind, box };
}

// ---------------------------------------------------------------- rows

const isFileTool = (t?: string) => !!t && /^(Edit|Write|MultiEdit|Read|NotebookEdit|NotebookRead)$/.test(t);
/** The one second line a row can have: what the session asks you. */
function askLine(l: LaneSummary): string | undefined {
  if (l.status !== 'waiting') return undefined;
  const tool = l.waitingTool ?? '';
  const what = l.waitingSummary && (isFileTool(tool) ? base(l.waitingSummary) : l.waitingSummary);
  const ask =
    tool && l.waitingPlain
      ? `Approve ${tool.startsWith('mcp__') ? toolName(tool) : tool.toLowerCase()}${what ? ` · ${what}` : ''}`
      : tool === 'ExitPlanMode'
        ? 'A plan is ready for you'
        : tool === 'AskUserQuestion'
          ? `${engineLabel(l.engine ?? 'claude')} has a question`
          : l.now ?? 'Waiting for you';
  return l.waitingMore > 0 ? `${ask} · ${l.waitingMore} more` : ask;
}

/** The title's emoji, else the tab colour, else a quiet dot. */
const Lead = ({ swatch, color }: { swatch?: string; color?: string }) => (
  <span className="sb-mk" aria-hidden="true">{swatch || <i style={color ? { background: color, opacity: 1 } : undefined} />}</span>
);

/** Its name; while a reopened conversation loads, the one it had when it closed. */
function nameOf(l: LaneSummary): { name: string; swatch?: string } {
  const was = l.blank ? pastById(l.sessionId) : undefined;
  return was ? { name: rowText(titleOf(was.title), was.swatch), swatch: was.swatch } : { name: rowText(l.name, l.swatch), swatch: l.swatch };
}

/** QUILL_VIEW session-*: the focused row opens its menu once, at this stage. */
const MENU_VIEWS: Record<string, SessionMenuStage> = { 'session-menu': 'menu', 'session-colors': 'colors', 'session-custom': 'custom', 'session-menu-colors': 'menu' };
let menuShown = false;

type RowLine = 'above' | 'below';
type RowActions = { open: (id: string) => void; beside: (id: string) => void; close: (id: string) => void };
type RowProps = RowActions & {
  l: LaneSummary;
  on: boolean;
  shown: boolean;
  /** The list's Tab stop. */
  stop: boolean;
  index: number;
  acct?: PeekAcct;
  /** What only the card says: project, goal, links. One value, so a row redraws only when it changes. */
  notes: string;
  linkIds?: string;
  line?: RowLine;
};

const SessionRow = React.memo(function SessionRow({ l, on, shown, stop, index, open, beside, close, acct, notes, linkIds = '', line }: RowProps) {
  const [editing, setEditing] = useState(false);
  const cancelled = useRef(false);
  const row = useRef<HTMLDivElement>(null);
  const menu = useSessionMenu();
  const peek = usePeek();
  const mates = useTeamHover(l.id, linkIds);
  const unsaved = useUnsaved(l.id).length;
  const { name, swatch } = nameOf(l);
  const kind = railKind(l, bgLive(l));
  const ask = askLine(l);
  useEffect(() => {
    const fn = (e: Event) => {
      if ((e as CustomEvent<string>).detail !== l.id) return;
      peek.close();
      setEditing(true);
    };
    window.addEventListener(RENAME_EVENT, fn);
    return () => window.removeEventListener(RENAME_EVENT, fn);
  }, [l.id]);
  useEffect(() => {
    const stage = MENU_VIEWS[INITIAL_VIEW];
    if (!stage || !on || menuShown || !row.current) return;
    menuShown = true;
    const r = row.current.getBoundingClientRect();
    menu.open(l.id, { x: r.left + 48, y: r.top + 22 }, row.current, stage);
    if (INITIAL_VIEW === 'session-menu-colors') setTimeout(() => document.querySelector<HTMLElement>('.smenu-item')?.click(), 600);
  }, [on]);
  useEffect(() => {
    if (!PEEK_SHOT) return;
    const t = setTimeout(() => {
      if (row.current && document.querySelector(`.sb-row[data-state="${PEEK_SHOT}"]`) === row.current) peek.show(row.current);
    }, 900);
    return () => clearTimeout(t);
  }, []);
  const card = [
    ...(notes ? notes.split('\n') : []),
    ...(l.crons?.length ? [`Wakes itself${l.crons[0].next ? ` ${whenText(l.crons[0].next)}` : ''}${l.crons.length > 1 ? ` and ${l.crons.length - 1} more` : ''}`] : []),
    ...(unsaved ? [`${unsaved} unsaved ${unsaved === 1 ? 'file' : 'files'}`] : []),
  ];
  return (
    <div
      ref={row}
      className={`rl-row sb-row${ask ? ' two' : ''}${on ? ' on' : ''}${menu.openId || peek.isOpen ? ' lit' : ''}${mates.on ? ' mate' : ''}${line ? ` line-${line}` : ''}`}
      data-lane={l.id}
      data-nav={l.id}
      data-state={shownStatus(l)}
      {...peek.bind}
      {...mates.bind}
      role="button"
      tabIndex={stop ? 0 : -1}
      aria-current={on ? 'true' : undefined}
      aria-label={`${name}, ${KIND_WORD[kind]}${l.unread ? ', unread' : ''}${ask ? `, ${ask}` : ''}${l.pinned ? ', pinned' : ''}${index < 9 ? `, Ctrl ${index + 1}` : ''}`}
      aria-haspopup="dialog"
      draggable={!editing}
      {...sessionDrag(l.id)}
      onMouseDown={(e) => {
        peek.close();
        if (e.button === 1) e.preventDefault();
      }}
      onClick={(e) => (e.altKey ? beside(l.id) : open(l.id))}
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
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (peek.key(e)) {
          e.preventDefault();
          e.stopPropagation();
        } else if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          open(l.id);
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
      {menu.render(l, () => setEditing(true), on || shown)}
      {!editing && !menu.openId && peek.render((done) => <PreviewCard l={l} index={index} onOpen={() => open(l.id)} onBeside={on || shown ? undefined : () => beside(l.id)} close={done} acct={acct} notes={card} />)}
      <Lead swatch={swatch} color={l.color} />
      {editing ? (
        <input
          className="sb-rename"
          autoFocus
          defaultValue={l.name}
          aria-label="Session name"
          onClick={(e) => e.stopPropagation()}
          onBlur={(e) => {
            const v = e.currentTarget.value.trim();
            if (!cancelled.current && v && v !== l.name) window.quill.renameLane(l.id, v);
            cancelled.current = false;
            setEditing(false);
          }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Escape') cancelled.current = true;
            if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur();
          }}
        />
      ) : (
        <span className="sb-nm" onDoubleClick={() => setEditing(true)}>{name}</span>
      )}
      <span className="sb-st"><StateMark kind={kind} /></span>
      {ask && <span className="sb-ask">{ask}</span>}
    </div>
  );
});

const PastRow = React.memo(function PastRow({ x, stop, when, kid, onOpen }: { x: SessionSummary; stop: boolean; when: string; kid?: boolean; onOpen: (x: SessionSummary) => void }) {
  const name = rowText(titleOf(x.title), x.swatch);
  return (
    <button className={`sb-row past${kid ? ' kid' : ''}`} data-nav={`past:${x.id}`} tabIndex={stop ? 0 : -1} title={`${name}\n${x.cwd ?? ''}\n${new Date(x.modified).toLocaleString()}\nClick to reopen it`} aria-label={`${name}, closed, ${when}. Reopen`} onClick={() => onOpen(x)}>
      {!kid && <Lead swatch={x.swatch} />}
      <span className="sb-nm">{name}</span>
      <span className="sb-st">{when}</span>
    </button>
  );
});

/**
 * Dragging a session above or below another in the sidebar or the strip: the row says where it lands, the drop sends
 * the whole order. No line where it would not stay (canDropBeside).
 */
function useRowDrop(shown: LaneSummary[]) {
  const [line, setLine] = useState<{ id: string; at: RowLine }>();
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
      if (!row || !id || !canDropBeside(shown, draggedId, id, false)) return line && setLine(undefined);
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      const at = lineAt(e, row);
      if (line?.id !== id || line.at !== at) setLine({ id, at });
    },
    onDragLeave: (e: React.DragEvent) => !e.currentTarget.contains(e.relatedTarget as Node) && setLine(undefined),
    onDrop: (e: React.DragEvent) => {
      const id = e.dataTransfer.getData('text/x-quill-session');
      if (!line || !id) return;
      e.preventDefault();
      setLine(undefined);
      window.quill.laneOrder(laneOrderOf(movedBeside(shown.map((l) => l.id), id, line.id, line.at === 'below')));
    },
  };
  return { bind, lineOf: (id: string) => (line?.id === id ? line.at : undefined) };
}
/** Above or below the middle of what the pointer is over. */
const lineAt = (e: React.DragEvent, el: Element): RowLine => {
  const r = el.getBoundingClientRect();
  return e.clientY > r.top + r.height / 2 ? 'below' : 'above';
};

// ---------------------------------------------------------------- projects

/** The project being dragged, and its own type: never taken for a session by the panes or the rows. */
let draggedProject = '';
const PROJECT_DRAG = 'text/x-quill-project';
/** The fold key of the conversations in no project. Not a project's id, which starts with p. */
const LOOSE = 'none';
const PROJECT_VIEWS = ['projects-open', 'usage-card', 'strip-projects'];

function Projects({ L, model, stop, onOpen, events }: { L: LanesWire; model: SidebarModel; stop: string; onOpen: (x: SessionSummary) => void; /** This copy answers PROJECT_MENU_EVENT. */ events?: boolean }) {
  const list = L.userProjects ?? [];
  const ids = list.map((p) => p.id);
  const opened = useOpenProjects();
  const box = useRef<HTMLElement>(null);
  const [menu, setMenu] = useState<ProjectMenuAt>();
  const from = useRef<HTMLElement | null>(null);
  const [over, setOver] = useState<{ id: string; at?: RowLine }>();
  useEffect(() => {
    const end = () => setOver(undefined);
    document.addEventListener('dragend', end);
    return () => document.removeEventListener('dragend', end);
  }, []);
  // QUILL_VIEW projects-open / usage-card / strip-projects: the project with the most to show, open.
  useEffect(() => {
    if (!PROJECT_VIEWS.includes(INITIAL_VIEW) || opened.length || !model.earlier) return;
    const most = [...model.projects].sort((a, b) => b.history.length - a.history.length)[0];
    if (most) setProjectOpen(most.id, true);
    setTimeout(() => box.current?.querySelector(`[data-project="${most?.id}"]`)?.scrollIntoView({ block: 'start' }), 400);
  }, [model.earlier]);
  const menuAt = (p: UserProject, x: number, y: number) => setMenu({ project: p, index: ids.indexOf(p.id), count: ids.length, x, y });
  // A project made a moment ago reaches the wire after its menu was asked for: it opens when it lands.
  const wanted = useRef<{ id: string; x?: number; y?: number }>(undefined);
  const show = () => {
    const d = wanted.current;
    const p = d && list.find((x) => x.id === d.id);
    if (!d || !p) return;
    wanted.current = undefined;
    const el = box.current?.querySelector<HTMLElement>(`[data-project="${p.id}"]`);
    el?.scrollIntoView({ block: 'nearest' });
    const r = el?.getBoundingClientRect();
    menuAt(p, d.x ?? (r ? r.left + 40 : 60), d.y ?? (r ? r.top + 10 : 120));
  };
  useEffect(() => {
    if (!events) return;
    const on = (e: Event) => {
      wanted.current = (e as CustomEvent<{ id: string; x?: number; y?: number }>).detail;
      show();
    };
    window.addEventListener(PROJECT_MENU_EVENT, on);
    return () => window.removeEventListener(PROJECT_MENU_EVENT, on);
  });
  useEffect(show, [L.userProjects]);
  // The open menu follows the wire: a colour or a folder shows at once.
  const shownAt = menu && ids.indexOf(menu.project.id);
  const shownMenu = menu && shownAt !== undefined && shownAt >= 0 ? { ...menu, project: list[shownAt], index: shownAt, count: list.length } : undefined;
  const folder = (id: string, name: string, history: SessionSummary[], p?: UserProject) => {
    const open = opened.includes(id);
    const mark = over?.id === id ? (over.at ? ` line-${over.at}` : ' drop') : '';
    return (
      <React.Fragment key={id}>
        <button
          className={`sb-row fold${open ? ' open' : ''}${mark}`}
          data-nav={`project:${id}`}
          data-project={id}
          tabIndex={stop === `project:${id}` ? 0 : -1}
          aria-expanded={open}
          aria-label={`${name}, ${history.length} earlier`}
          title={p ? `${p.notes ? `${p.notes}\n` : ''}${p.folders[0] ?? 'No folder'}\nRight-click for a new session here, its name, folders and note` : 'Conversations in no project'}
          onClick={() => setProjectOpen(id, !open)}
          onContextMenu={(e) => {
            if (!p) return;
            e.preventDefault();
            from.current = e.currentTarget;
            menuAt(p, e.clientX, e.clientY);
          }}
          onKeyDown={(e) => {
            if ((e.key === 'ArrowRight' && !open) || (e.key === 'ArrowLeft' && open)) {
              e.preventDefault();
              setProjectOpen(id, !open);
            } else if (p && (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey))) {
              e.preventDefault();
              const r = e.currentTarget.getBoundingClientRect();
              from.current = e.currentTarget;
              menuAt(p, r.left + 40, r.top + 22);
            }
          }}
          draggable={!!p}
          onDragStart={(e) => {
            e.dataTransfer.setData(PROJECT_DRAG, id);
            e.dataTransfer.effectAllowed = 'move';
            draggedProject = id;
          }}
          onDragEnd={() => (draggedProject = '')}
          onDragOver={(e) => {
            const moving = e.dataTransfer.types.includes(PROJECT_DRAG);
            if (moving ? !p || id === draggedProject : !e.dataTransfer.types.includes('text/x-quill-session')) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            const at = moving ? lineAt(e, e.currentTarget) : undefined;
            if (over?.id !== id || over.at !== at) setOver({ id, at });
          }}
          onDragLeave={() => setOver(undefined)}
          onDrop={(e) => {
            setOver(undefined);
            const moved = e.dataTransfer.getData(PROJECT_DRAG);
            const lane = e.dataTransfer.getData('text/x-quill-session');
            if (!moved && !lane) return;
            e.preventDefault();
            if (lane) window.quill.laneProject(lane, p?.id ?? '');
            else if (p && moved !== id) window.quill.projectOrder(movedBeside(ids, moved, id, lineAt(e, e.currentTarget) === 'below'));
          }}
        >
          <Chevron />
          <span className="sb-nm">{name}</span>
          <span className="sb-st">{history.length || ''}</span>
        </button>
        <Fold open={open}>
          {history.map((x) => <PastRow key={x.id} x={x} kid stop={stop === `past:${x.id}`} when={historyWhen(x.modified)} onOpen={onOpen} />)}
          {!history.length && <div className="sb-none kid">Nothing earlier here</div>}
        </Fold>
      </React.Fragment>
    );
  };
  return (
    <section aria-label="Projects" ref={box}>
      <div className="sb-sec">
        <h2>Projects</h2>
        <button className="sb-add" aria-label="New project" title="New project: a name, and any folders you like" onClick={openNewProject}>
          <Glyph n="plus" size={16} />
        </button>
      </div>
      {model.projects.map((p) => folder(p.id, p.name, p.history, list.find((x) => x.id === p.id)))}
      {model.loose.length > 0 && folder(LOOSE, 'Unsorted', model.loose)}
      {!model.projects.length && !model.loose.length && <div className="sb-none">No projects yet</div>}
      {shownMenu && (
        <ProjectMenu
          at={shownMenu}
          gh={L.github}
          order={ids}
          onClose={() => {
            setMenu(undefined);
            from.current?.focus({ preventScroll: true });
            from.current = null;
          }}
        />
      )}
    </section>
  );
}

// ---------------------------------------------------------------- the lists

type StateFilter = 'all' | 'waiting' | 'working' | 'error';
const STATE_PILLS: [StateFilter, string][] = [['all', 'All'], ['waiting', 'Needs you'], ['working', 'Working'], ['error', 'Errors']];

/** Right-click on the sidebar or the strip where nothing has a menu of its own. */
function RailMenu({ at, onClose, strip, projects }: { at: { x: number; y: number }; onClose: () => void; strip?: boolean; projects: string[] }) {
  const auto = useRailAutoHide();
  const opened = useOpenProjects();
  const run = (f: () => void) => () => (f(), onClose());
  return (
    <RackMenu at={at} name="Sessions" lamp="var(--hf-silver)" label="Sidebar" onClose={onClose}>
      <MenuGroup label="Sidebar" />
      <MenuItem label="Compact: hide until hovered" checked={auto} onClick={run(() => toggleRailAutoHide())} />
      {!strip && <MenuItem icon="list" label={opened.length ? 'Fold all projects' : 'Unfold all projects'} onClick={run(() => setOpenProjects(opened.length ? [] : projects))} />}
      <MenuItem icon={strip ? 'panel-left-expand' : 'panel-left-collapse'} label={strip ? 'Open the sidebar' : 'Collapse the sidebar'} keys="Ctrl Shift L" onClick={run(() => window.dispatchEvent(new Event(RAIL_TOGGLE_EVENT)))} />
    </RackMenu>
  );
}

type ListProps = RowActions & { L: LanesWire; say: (text: string) => void };

/** Reopens a closed conversation; says so when its folder is gone. */
const useReopen = (L: LanesWire, say: (text: string) => void) => {
  const from = useRef(L.focused);
  from.current = L.focused;
  return useCallback((x: SessionSummary) => void reopen(x, from.current).then((ok) => !ok && say(`The folder of this conversation is gone${x.cwd ? `: ${x.cwd}` : ''}`)), [say]);
};

const Lists = React.memo(function Lists({ L, open, beside, close, say, filterOn, setFilterOn }: ListProps & { filterOn: boolean; setFilterOn: (on: boolean) => void }) {
  useTick(true, 60_000); // the closed rows' times
  const [extra, setExtra] = useState(0);
  const model = useSidebarModel(L, CLOSED + extra);
  const nav = useNav(L.focused);
  const field = useRef<HTMLInputElement>(null);
  const reopenRow = useReopen(L, say);
  const byId = useMemo(() => new Map(L.lanes.map((l) => [l.id, l])), [L.lanes]);
  const shown = useMemo(() => openOrder(L.lanes), [L.lanes]);
  const drop = useRowDrop(shown);
  // Each account's card line, rebuilt only when it changes, so the memoised rows keep still.
  const accounts = limitAccounts(L);
  const acctKey = JSON.stringify([accounts, accounts.map((a) => L.limitsByAccount[a.id]?.five_hour)]);
  const accts = useMemo(() => new Map(accounts.map((a) => [a.id, peekAcct(L, a.id)])), [acctKey]);
  const goals = useMemo(() => goalsByLead(L), [L.goals]);
  const links = useMemo(() => new Map(L.lanes.map((l) => [l.id, linkInfo(L.lanes, l.id)])), [L.lanes]);
  // Whatever brought a session into focus puts its row on screen.
  useEffect(() => {
    requestAnimationFrame(() => nav.box.current?.querySelector(`[data-lane="${L.focused}"]`)?.scrollIntoView({ block: 'nearest' }));
  }, [L.focused, L.lanes.length]);

  const [query, setQuery] = useState('');
  const [only, setOnly] = useState<StateFilter>('all');
  const q = query.trim().toLowerCase();
  const filtering = filterOn && (!!q || only !== 'all');
  useEffect(() => {
    if (filterOn) field.current?.focus();
    else {
      setQuery('');
      setOnly('all');
    }
  }, [filterOn]);
  useEffect(() => {
    const fn = () => {
      setFilterOn(true);
      field.current?.focus();
      field.current?.select();
    };
    window.addEventListener(RAIL_FILTER_EVENT, fn);
    return () => window.removeEventListener(RAIL_FILTER_EVENT, fn);
  }, []);
  const has = (...texts: (string | undefined)[]) => !q || texts.some((t) => t?.toLowerCase().includes(q));
  const hits = filtering ? shown.filter((l) => (only === 'all' || shownStatus(l) === only) && has(l.name, base(l.root), l.branch)) : [];
  const found = q && only === 'all' ? [...model.closed, ...model.projects.flatMap((p) => p.history), ...model.loose].filter((x) => has(x.title, x.cwd && base(x.cwd))).sort((a, b) => b.modified - a.modified).slice(0, FOUND) : [];

  const row = (id: string) => {
    const l = byId.get(id);
    if (!l) {
      const x = pastById(openingOf(id));
      return x && (
        <div key={id} className="sb-row" aria-busy="true">
          <Lead swatch={x.swatch} />
          <span className="sb-nm">{rowText(titleOf(x.title), x.swatch)}</span>
          <span className="sb-st"><StateMark kind="working" /></span>
        </div>
      );
    }
    const link = links.get(id);
    const goal = goals.get(id);
    const project = L.userProjects?.find((p) => p.id === l.projectId)?.name;
    return (
      <SessionRow
        key={id}
        l={l}
        on={id === L.focused}
        shown={L.visible.includes(id)}
        stop={nav.stop === id}
        index={shown.indexOf(l)}
        open={open}
        beside={beside}
        close={close}
        acct={accts.get(l.accountId)}
        notes={[project && project !== base(l.root) && `In ${project}`, goal && goalTitle(goal).replace('\n', ', '), link?.title].filter(Boolean).join('\n')}
        linkIds={link?.ids.join(' ')}
        line={drop.lineOf(id)}
      />
    );
  };
  const past = (x: SessionSummary) => <PastRow key={x.id} x={x} stop={nav.stop === `past:${x.id}`} when={closedWhen(x.modified)} onOpen={reopenRow} />;
  const closed = model.closed as SessionSummary[];
  const more = closed.slice(CLOSED);
  const counts = stateCounts(L.lanes);
  return (
    <>
      {filterOn && (
        <div
          className="sb-find"
          // Leaving it closes it, unless it is filtering; a state key leaves the keyboard in the field.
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
          <label>
            <Glyph n="search" size={16} />
            <input
              ref={field}
              aria-label="Find a session, open or closed"
              placeholder="Find a session"
              value={query}
              onChange={(e) => setQuery(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') return; // the box's: text, then state, then close
                e.stopPropagation();
                if (e.key === 'Enter' && (hits[0] || found[0])) {
                  e.preventDefault();
                  if (hits[0]) open(hits[0].id);
                  else reopenRow(found[0]);
                  setQuery('');
                } else if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  nav.box.current?.querySelector<HTMLElement>('[data-nav]')?.focus();
                }
              }}
            />
          </label>
          <div className="sb-pills" role="group" aria-label="Show only">
            {STATE_PILLS.map(([id, word]) => {
              const n = id === 'all' ? L.lanes.length : counts[id];
              return (
                <button key={id} aria-pressed={only === id} disabled={!n && only !== id} onMouseDown={(e) => e.preventDefault()} onClick={() => setOnly(only === id ? 'all' : id)}>
                  {word}
                  {id !== 'all' && n > 0 && <b>{n}</b>}
                </button>
              );
            })}
          </div>
        </div>
      )}
      <div className="sb-lib" {...nav.bind}>
        {filtering ? (
          <section aria-label="Found">
            {hits.map((l) => row(l.id))}
            {hits.length > 0 && found.length > 0 && <div className="sb-gap" />}
            {found.map((x) => past(x as SessionSummary))}
            {!hits.length && !found.length && <div className="sb-none">No session matches</div>}
          </section>
        ) : (
          <>
            <section aria-label="Recents">
              <div className="sb-sec"><h2>Recents</h2></div>
              <div {...drop.bind}>{model.open.map(row)}</div>
              {closed.length > 0 && <div className="sb-gap" />}
              {closed.slice(0, CLOSED).map(past)}
              <Fold open={more.length > 0}>
                {Array.from({ length: Math.ceil(more.length / MORE) }, (_, i) => (
                  <Fold key={i} open enter={i > 0}>{more.slice(i * MORE, (i + 1) * MORE).map(past)}</Fold>
                ))}
              </Fold>
              {model.earlier > 0 && (
                <button className="sb-more" data-nav="more" tabIndex={nav.stop === 'more' ? 0 : -1} title={`Show ${Math.min(MORE, model.earlier)} more here`} onClick={() => setExtra((n) => n + MORE)}>
                  {model.earlier} earlier
                </button>
              )}
              {extra > 0 && (
                <button className="sb-more" data-nav="less" tabIndex={nav.stop === 'less' ? 0 : -1} onClick={() => setExtra(0)}>
                  Show fewer
                </button>
              )}
            </section>
            <div className="sb-gap" />
            <Projects L={L} model={model} stop={nav.stop} onOpen={reopenRow} events />
          </>
        )}
      </div>
    </>
  );
});

// ---------------------------------------------------------------- the foot

type FootProps = {
  L: LanesWire;
  onAccounts: () => void;
  /** Windows on screen. */
  windows: number;
  onWindows: (n: number) => void;
};
const LAYOUT_LINES = ['', 'M8 2.5v11', 'M8 2.5v11M8 8h6', 'M8 2.5v11M2 8h12'];
const LayoutMark = ({ n }: { n: number }) => (
  <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
    <rect x="2" y="2.5" width="12" height="11" rx="2.2" />
    <path d={LAYOUT_LINES[n - 1]} />
  </svg>
);

/** A layout or a resize can swap the open sidebar and the strip: the key that had focus, by its place, for the new foot. */
let footFocus = -1;

/** Layout and More. More keeps focus where it was, so the Edit menu acts on that field. */
function Foot({ L, windows, onWindows, strip }: FootProps & { strip?: boolean }) {
  const [at, setAt] = useState<{ x: number; y: number }>();
  // RackMenu closes on this same press, before the key hears it: without the time, the click would open it again.
  const closedAt = useRef(0);
  const wasOpen = useRef(false);
  const key = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const keys = [...(box.current?.querySelectorAll<HTMLElement>(':scope > button') ?? [])];
    keys[footFocus]?.focus({ preventScroll: true });
    footFocus = -1;
    return () => void (footFocus = keys.indexOf(document.activeElement as HTMLElement));
  }, []);
  const shut = () => {
    closedAt.current = performance.now();
    setAt(undefined);
    key.current?.focus({ preventScroll: true });
  };
  const running = L.lanes.reduce((n, l) => n + l.ports.length, 0);
  const crashed = L.lanes.reduce((n, l) => n + (l.crashed?.length ?? 0), 0);
  const servers = crashed ? `${crashed} dev ${crashed === 1 ? 'server' : 'servers'} crashed` : running ? `${running} dev ${running === 1 ? 'server' : 'servers'} running` : '';
  return (
    <div className="sb-foot" ref={box}>
      <button
        ref={key}
        className="sb-key"
        aria-label="Layout"
        aria-haspopup="menu"
        aria-expanded={!!at}
        title="Layout: how many windows to show"
        onPointerDown={() => (wasOpen.current = performance.now() - closedAt.current < 50)}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          if (!wasOpen.current) setAt({ x: strip ? r.right + 10 : r.left, y: strip ? r.top - 40 : r.top - 130 });
          wasOpen.current = false;
        }}
      >
        <LayoutMark n={4} />
        {!strip && 'Layout'}
      </button>
      <button
        className="sb-key rl-menu"
        aria-label={`More${servers ? `, ${servers}` : ''}`}
        aria-haspopup="menu"
        title={`More: files, servers, team, commands, settings and every menu (tap Alt)${servers ? `\n${servers}` : ''}`}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => window.dispatchEvent(new Event(OPEN_MENUS))}
      >
        {servers && <span className={`sb-srv${crashed ? ' bad' : ''}`} aria-hidden="true">{crashed || running}</span>}
        <Glyph n="more" />
      </button>
      {at && (
        <RackMenu at={at} name="Windows" label="Layout" row onClose={shut}>
          <div className="rl-layout">
            {[1, 2, 3, 4].map((n) => (
              <button
                key={n}
                role="menuitemradio"
                aria-checked={windows === n}
                aria-label={`${n} ${n === 1 ? 'window' : 'windows'}`}
                disabled={n > L.lanes.length}
                title={n > L.lanes.length ? 'Open another session first' : `Show ${n} ${n === 1 ? 'window' : 'windows'}`}
                onClick={() => (shut(), onWindows(n))}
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

// ---------------------------------------------------------------- open

/** Share of the sidebar the file tree takes (remembered); 2/5 unless you drag it. */
const RAIL_FILES_KEY = 'quill.railFilesShare';
const clampShare = (v: number) => Math.min(0.8, Math.max(0.15, v));

export type RailProps = ListProps & FootProps & {
  files?: React.ReactNode;
  onToggle: () => void;
  /** Over the windows, from the strip: its panel key opens the sidebar for good. */
  peeking?: boolean;
};
/** The open sidebar. Memoised: App passes stable callbacks and a memoised files node, so only L (a lanes push) redraws it. */
export const Rail = React.memo(function Rail({ L, open, beside, close, say, files, onToggle, peeking, onAccounts, windows, onWindows }: RailProps) {
  const [filterOn, setFilterOn] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number }>();
  const [share, setShare] = useState(() => {
    const v = Number(store.get(RAIL_FILES_KEY, '0.4'));
    return Number.isFinite(v) ? clampShare(v) : 0.4;
  });
  const drag = (e: React.PointerEvent<HTMLDivElement>) => {
    const area = e.currentTarget.parentElement;
    if (!area || e.button !== 0) return;
    e.preventDefault();
    const bar = e.currentTarget;
    bar.setPointerCapture(e.pointerId);
    const r = area.getBoundingClientRect();
    let last = share;
    const move = (ev: PointerEvent) => setShare((last = clampShare((r.bottom - ev.clientY) / r.height)));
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
  const toggleWord = peeking ? 'Keep the sidebar open' : 'Collapse the sidebar';
  return (
    <nav
      className="rail sb"
      aria-label="Sessions"
      style={files ? ({ '--rail-files': share } as React.CSSProperties) : undefined}
      onContextMenu={(e) => {
        if (e.defaultPrevented || (e.target as HTMLElement).closest('input, textarea')) return;
        e.preventDefault();
        setMenu({ x: e.clientX, y: e.clientY });
      }}
    >
      <div className="sb-head">
        <button className="sb-ib" aria-label={toggleWord} title={`${toggleWord} (Ctrl Shift L)`} onClick={onToggle}>
          <Glyph n="panel" />
        </button>
        <span />
        <button className="sb-ib" aria-label="Find a session" aria-expanded={filterOn} title="Find a session, open or closed (Ctrl P)" onMouseDown={(e) => e.preventDefault()} onClick={() => setFilterOn((v) => !v)}>
          <Glyph n="search" />
        </button>
        <button className="sb-ib" aria-label="New session" title="New session (Ctrl Shift N)" onClick={() => window.quill.newLane()}>
          <Glyph n="plus" />
        </button>
      </div>
      <div className="sb-main">
        <div className="sb-lists">
          <Lists L={L} open={open} beside={beside} close={close} say={say} filterOn={filterOn} setFilterOn={setFilterOn} />
        </div>
        {files && (
          <>
            <div className="rail-files-divider" role="separator" aria-orientation="horizontal" aria-label="Resize the file tree" title="Drag to resize (Ctrl Shift E hides the files)" onPointerDown={drag} />
            {files}
          </>
        )}
      </div>
      <SidebarUsage L={L} onAccounts={onAccounts} />
      <Foot L={L} onAccounts={onAccounts} windows={windows} onWindows={onWindows} />
      {menu && <RailMenu at={menu} projects={L.userProjects?.map((p) => p.id) ?? []} onClose={() => setMenu(undefined)} />}
    </nav>
  );
});

// ---------------------------------------------------------------- collapsed

/** The sidebar as a 56px strip (window under STRIP_BELOW, two windows or more, or your pick). The same order and drags. */
export const RailStrip = React.memo(function RailStrip({ L, open, beside, close, say, onToggle, onAccounts, windows, onWindows }: ListProps & FootProps & { onToggle: () => void }) {
  const session = useSessionMenu();
  const [menu, setMenu] = useState<{ x: number; y: number }>();
  const [projects, setProjects] = useState(false);
  useEffect(() => {
    if (INITIAL_VIEW !== 'strip-projects') return;
    const t = setTimeout(() => setProjects(true), 900);
    return () => clearTimeout(t);
  }, []);
  const folder = useRef<HTMLButtonElement>(null);
  const shown = useMemo(() => openOrder(L.lanes), [L.lanes]);
  const nav = useNav(L.focused);
  const drop = useRowDrop(shown);
  // No row to rename in: the session comes into its window, whose tab takes the rename.
  const rename = (l: LaneSummary) => {
    open(l.id);
    setTimeout(() => window.dispatchEvent(new CustomEvent(RENAME_EVENT, { detail: l.id })), 60);
  };
  useEffect(() => {
    nav.box.current?.querySelector(`[data-lane="${L.focused}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [L.focused, L.lanes.length]);
  return (
    <nav
      className="rail rail-strip sb-strip"
      aria-label="Sessions"
      onContextMenu={(e) => {
        if (e.defaultPrevented) return;
        e.preventDefault();
        setMenu({ x: e.clientX, y: e.clientY });
      }}
    >
      <button className="sb-ib" aria-label="Open the sidebar" title="Open the sidebar (Ctrl Shift L)" onClick={onToggle}>
        <Glyph n="panel" />
      </button>
      <button className="sb-ib" aria-label="New session" title="New session (Ctrl Shift N)" onClick={() => window.quill.newLane()}>
        <Glyph n="plus" />
      </button>
      <i className="sb-hr" />
      <div className="sb-tiles" {...nav.bind} {...drop.bind}>
        {shown.map((l, i) => {
          const { name, swatch } = nameOf(l);
          const kind = railKind(l, bgLive(l));
          const on = l.id === L.focused;
          const line = drop.lineOf(l.id);
          const words = `${name}\n${KIND_WORD[kind][0].toUpperCase()}${KIND_WORD[kind].slice(1)}${l.status === 'waiting' ? `: ${askLine(l)}` : ''}`;
          return (
            <button
              key={l.id}
              className={`sb-tile${on ? ' on' : ''}${session.openId === l.id ? ' lit' : ''}${line ? ` line-${line}` : ''}`}
              data-lane={l.id}
              data-nav={l.id}
              tabIndex={nav.stop === l.id ? 0 : -1}
              aria-current={on ? 'true' : undefined}
              aria-label={`${name}, ${KIND_WORD[kind]}${l.unread ? ', unread' : ''}${i < 9 ? `, Ctrl ${i + 1}` : ''}`}
              title={words}
              draggable
              {...sessionDrag(l.id)}
              onClick={(e) => (e.altKey ? beside(l.id) : open(l.id))}
              onMouseDown={(e) => e.button === 1 && e.preventDefault()}
              onAuxClick={(e) => {
                if (e.button !== 1) return;
                e.preventDefault();
                close(l.id);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                session.open(l.id, { x: e.clientX, y: e.clientY }, e.currentTarget);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Delete') {
                  e.preventDefault();
                  close(l.id);
                } else if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
                  e.preventDefault();
                  const r = e.currentTarget.getBoundingClientRect();
                  session.open(l.id, { x: r.right - 4, y: r.top + 8 }, e.currentTarget);
                }
              }}
            >
              {swatch ? <span aria-hidden="true">{swatch}</span> : <span className="sb-mono" style={l.color ? { boxShadow: `inset 0 0 0 1.5px ${l.color}` } : undefined} aria-hidden="true">{monogram(name)}</span>}
              {kind !== 'seen' && kind !== 'idle' && (
                <span className="sb-bd" data-kind={kind} aria-hidden="true">{kind === 'working' || kind === 'compacting' || kind === 'background' ? <StateMark kind={kind} /> : <i />}</span>
              )}
            </button>
          );
        })}
      </div>
      <i className="sb-hr" />
      <button ref={folder} className="sb-ib" aria-label="Projects" aria-haspopup="dialog" aria-expanded={projects} title="Projects and their earlier sessions" onMouseDown={(e) => e.preventDefault()} onClick={() => setProjects((v) => !v)}>
        <Glyph n="folder" />
      </button>
      <span className="sb-sp" />
      <SidebarUsage L={L} onAccounts={onAccounts} strip />
      <Foot L={L} onAccounts={onAccounts} windows={windows} onWindows={onWindows} strip />
      {projects && folder.current && (
        <SidePopover anchor={folder.current} place="right" label="Projects" until={L.focused} onClose={() => setProjects(false)} className="sb-projects">
          <ProjectsCard L={L} say={say} />
        </SidePopover>
      )}
      {menu && <RailMenu at={menu} strip projects={[]} onClose={() => setMenu(undefined)} />}
      {session.render(L.lanes.find((x) => x.id === session.openId), rename, L.visible.includes(session.openId ?? ''))}
    </nav>
  );
});

/** The strip's Projects: the same folders. Nothing else lists the last closed ones here, so none are held back. */
function ProjectsCard({ L, say }: { L: LanesWire; say: (text: string) => void }) {
  const model = useSidebarModel(L, 0);
  const nav = useNav('');
  const onOpen = useReopen(L, say);
  return <div {...nav.bind}><Projects L={L} model={model} stop={nav.stop} onOpen={onOpen} /></div>;
}

const PEEK_MS = 180;
const LEAVE_MS = 100;
/** Slides in and out (custom.css, sb-over). */
const SLIDE_MS = 160;
/** A click this soon after the peek slid under the pointer was meant for the strip. */
const MEANT_MS = 300;
const STRIP_W = 56;
/** Something opened from the peek, or typing in it, holds it out. Not any focus: a card gives it back to its key, and the peek would stay. */
const held = () => !!document.querySelector('.rk-menu, .smenu-wrap, .mbar.active, .sb-pop, .peek, .sb-over input:focus');
const PEEK_VIEW = INITIAL_VIEW === 'strip-peek' || INITIAL_VIEW === 'narrow-hover';

/**
 * The strip, and the open sidebar over the windows while the pointer rests on it. Handlers sit on one wrapper around
 * both: the peek's menus and cards are portals below it in React's tree, so the pointer on them has not left.
 */
export function StripPeek({ strip, rail }: { strip: React.ReactNode; rail: React.ReactNode }) {
  const [at, setAt] = useState<'in' | 'out' | 'away'>();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const openedAt = useRef(0);
  /** Pressed on the strip: no peek until the pointer has left it. */
  const quiet = useRef(false);
  const later = (ms: number, f: () => void) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(f, ms);
  };
  const shut = () => {
    setAt('out');
    later(SLIDE_MS, () => setAt(undefined));
  };
  const leave = () => (PEEK_VIEW || held() ? later(400, leave) : shut());
  useEffect(() => {
    if (PEEK_VIEW) later(500, () => setAt('in'));
    const end = () => setAt((v) => (v === 'away' ? undefined : v));
    document.addEventListener('dragend', end);
    return () => {
      clearTimeout(timer.current);
      document.removeEventListener('dragend', end);
    };
  }, []);
  return (
    <div
      className="sb-hold"
      onMouseEnter={() => {
        if (at === 'away') return;
        if (at) return later(0, () => setAt('in'));
        if (!quiet.current && !draggedId)
          later(PEEK_MS, () => {
            openedAt.current = performance.now();
            setAt('in');
          });
      }}
      onMouseLeave={() => {
        quiet.current = false;
        if (at === 'in') later(LEAVE_MS, leave);
        else if (!at) clearTimeout(timer.current);
      }}
      onMouseDownCapture={() => {
        if (at) return;
        quiet.current = true;
        clearTimeout(timer.current);
      }}
      onClickCapture={(e) => {
        if (!at || e.clientX > STRIP_W || e.detail === 0 || performance.now() - openedAt.current > MEANT_MS) return;
        const meant = document.elementsFromPoint(e.clientX, e.clientY).find((x) => x.closest('.sb-strip'))?.closest('button');
        if (!meant) return;
        e.preventDefault();
        e.stopPropagation();
        openedAt.current = 0; // meant.click() comes through here too
        meant.click();
      }}
      // A row dragged off it, onto a window: out of the way, but drawn, or the drag loses its source.
      onDragLeave={(e) => {
        if (at === 'in' && draggedId && !e.currentTarget.contains(e.relatedTarget as Node)) setAt('away');
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || at !== 'in' || e.defaultPrevented) return;
        e.preventDefault();
        e.stopPropagation();
        shut();
      }}
    >
      {strip}
      {at && <div className={`sb-over ${at}`}>{rail}</div>}
    </div>
  );
}
