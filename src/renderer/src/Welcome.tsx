import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { APP_NAME } from '../../core/app';
import { store } from './common';
import { openNewProject } from './common';
import { openGhLogin } from './GhLogin';
import { FIXED_LOOK, PALETTES, usePalette } from './Themes';
import { Kbd, Modal, ModalClose } from './ui';
import type { LanesWire } from '../../main/index';

/*
 * First launch (design S1 + W1 + F1, 2026-12-14): the welcome sheet, the spotlight tour and Help > All features.
 * The sheet shows once per machine (localStorage), never in demo runs (?demo, unless ?view=welcome / tour /
 * features asks for it); Help > Welcome, Take the tour and All features bring each back. The setup rows only read
 * what is already there and open the screens that change it; nothing here is a new setting.
 */

export const OPEN_WELCOME = 'quill:welcome';
export const OPEN_TOUR = 'quill:tour';
export const OPEN_FEATURES = 'quill:features';
const SEEN = 'quill.welcomed';

type Show = 'welcome' | 'tour' | 'features' | undefined;

function firstShow(): Show {
  const q = new URLSearchParams(location.search);
  const view = q.get('view');
  if (view === 'welcome' || view === 'tour' || view === 'features') return view;
  if (q.has('demo') || view) return undefined;
  return store.get(SEEN, '') ? undefined : 'welcome';
}

const AGENT_NAMES = ['Claude', 'Codex', 'Antigravity'];

export function Onboarding({ L, version, openSettings }: { L: LanesWire; version?: string; openSettings: (tab: 'accounts' | 'appearance') => void }) {
  const [show, setShow] = useState<Show>(firstShow);
  useEffect(() => {
    const on = (s: Show) => () => setShow(s);
    const w = on('welcome'), t = on('tour'), f = on('features');
    window.addEventListener(OPEN_WELCOME, w);
    window.addEventListener(OPEN_TOUR, t);
    window.addEventListener(OPEN_FEATURES, f);
    return () => {
      window.removeEventListener(OPEN_WELCOME, w);
      window.removeEventListener(OPEN_TOUR, t);
      window.removeEventListener(OPEN_FEATURES, f);
    };
  }, []);
  const close = () => {
    store.set(SEEN, '1');
    setShow(undefined);
  };
  if (show === 'welcome') return <Welcome L={L} version={version} openSettings={openSettings} onClose={close} go={setShow} />;
  if (show === 'tour') return <Tour onClose={close} />;
  if (show === 'features') return <Features onClose={close} />;
  return null;
}

/* ---------------------------------------------------------------- the welcome sheet (S1) */

type Row = { key: string; label: string; state: 'done' | 'waiting' | 'off'; value: string; sub?: string; action?: React.ReactNode };

function Welcome({ L, version, openSettings, onClose, go }: { L: LanesWire; version?: string; openSettings: (tab: 'accounts' | 'appearance') => void; onClose: () => void; go: (s: Show) => void }) {
  const pal = PALETTES.find((p) => p.id === usePalette()) ?? PALETTES[0];
  useEffect(() => void window.quill.reloadGithub(), []);

  const claude = L.accounts.filter((a) => !a.kind);
  const main = claude.find((a) => a.id === L.defaultAccountId) ?? claude[0];
  // Claude, Codex and Antigravity as equals: whichever are signed in.
  const agents = [claude.length && { name: 'Claude' }, L.codexAccount && { name: 'Codex' }, L.agyAccount && { name: 'Antigravity' }].filter((x): x is { name: string } => !!x);
  const gh = L.github?.accounts ?? [];
  const projects = L.userProjects ?? [];
  const later = (fn: () => void) => () => (onClose(), fn());

  const rows: Row[] = [
    {
      key: 'agents',
      label: 'Agents',
      state: agents.length ? 'done' : 'waiting',
      value: agents.length ? agents.map((x) => x.name).join(' · ') : 'Not signed in to any agent',
      sub: agents.length
        ? [main && `Claude as ${main.email ?? main.label}${claude.length > 1 ? ` (${claude.length} accounts)` : ''}`, version && `Claude Code ${version}`, agents.length < 3 && `${AGENT_NAMES.filter((n) => !agents.some((x) => x.name === n)).join(' and ')} not signed in`].filter(Boolean).join(' · ')
        : 'Sign in to Claude, Codex or Antigravity: each session runs on the one you pick',
      action: (
        <button className="wl-key" onClick={later(() => openSettings('accounts'))}>
          {agents.length ? 'Accounts' : 'Sign in'}
        </button>
      ),
    },
    {
      key: 'projects',
      label: 'Projects',
      state: projects.length ? 'done' : 'waiting',
      value: projects.length ? projects.map((p) => p.name).slice(0, 4).join(' · ') + (projects.length > 4 ? ` +${projects.length - 4}` : '') : 'No projects yet',
      sub: 'A project is a name with any folders (or none); the sidebar keeps its closed sessions together. Optional: sessions run in any folder',
      action: (
        <button className="wl-key" onClick={later(openNewProject)}>
          New project
        </button>
      ),
    },
    {
      key: 'github',
      label: 'GitHub',
      state: gh.length ? 'done' : 'waiting',
      value: gh.length ? `gh is signed in as ${gh.map((a) => a.login).join(' and ')}` : 'gh is not signed in',
      sub: gh.length > 1 ? 'Each repo can push as its own account (a project\'s menu)' : gh.length ? 'PRs and issues a reply names open in the chat' : 'Needed for PRs, issues and pushing',
      action: (
        <button className="wl-key" onClick={() => openGhLogin()}>
          {gh.length ? 'Add account' : 'Sign in'}
        </button>
      ),
    },
    ...(FIXED_LOOK ? [] : [{
      key: 'look',
      label: 'Look',
      state: 'done',
      value: `Studio · ${pal.label}`,
      sub: pal.note,
      action: (
        <button className="wl-key" onClick={later(() => openSettings('appearance'))}>
          Change
        </button>
      ),
    } satisfies Row]),
  ];

  return (
    <Modal label={`Welcome to ${APP_NAME}`} onClose={onClose} className="wl">
      <div className="wl-gut" aria-hidden="true">
        <i />
        <b>Welcome</b>
      </div>
      <div className="wl-main">
        <div className="wl-head">
          <div className="wl-eyebrow">Welcome to {APP_NAME}</div>
          <ModalClose onClose={onClose} />
        </div>
        <h2 className="wl-h1">Several agent sessions, one window.</h2>
        <p className="wl-lede">
          Each session is a real conversation in a folder, on Claude Code, Codex or Antigravity. Run several at once, see which one needs you, review what they changed,
          and come back to any of them later. {FIXED_LOOK ? 'Three' : 'Four'} things to check first; everything else has a sensible default.
        </p>
        <div className="wl-rows">
          {rows.map((r) => (
            <div key={r.key} className="wl-row">
              <span className={`hf-lamp ${r.state}`} />
              <span className="wl-lbl">{r.label}</span>
              <span className="wl-val">
                <span className="wl-v">{r.value}</span>
                {r.sub && <span className="wl-sub">{r.sub}</span>}
              </span>
              <span className="wl-act">{r.action}</span>
            </div>
          ))}
        </div>
        <div className="wl-foot">
          <span className="wl-hint">More &gt; Help &gt; Welcome brings this back</span>
          <span className="grow" />
          <button className="wl-key" onClick={() => go('features')}>
            All features
          </button>
          <button className="wl-key" onClick={() => go('tour')}>
            Take the tour
          </button>
          <button className="wl-key lit" data-autofocus onClick={onClose}>
            Start
          </button>
        </div>
      </div>
    </Modal>
  );
}

/* ---------------------------------------------------------------- the spotlight tour (W1) */

type Stop = { sel?: string; title: string; body: React.ReactNode };

const STOPS: Stop[] = [
  {
    sel: '.rail, .rail-strip',
    title: 'Sessions',
    body: (
      <>
        Recents has the open sessions, then the ones you closed last: a click opens one again. The mark at the end of a row says it is working, needs you or has finished. Projects keeps the rest. <Kbd>Ctrl 1</Kbd>-<Kbd>9</Kbd> jumps to an
        open one; hover a row for a preview, right-click for its menu.
      </>
    ),
  },
  {
    sel: '.pnx-head .tabs',
    title: 'Chat, Changes, Terminal',
    body: (
      <>
        Each session has three views. Chat reads like the agent's own terminal; Changes is every file it touched, as diffs you can edit or send back; Terminal is a shell in its folder.{' '}
        <Kbd>Alt 1</Kbd> <Kbd>Alt 2</Kbd> <Kbd>Alt 3</Kbd>.
      </>
    ),
  },
  {
    sel: '.dock',
    title: 'The prompt',
    body: (
      <>
        Type as in the terminal: <Kbd>/</Kbd> for commands, <Kbd>@</Kbd> for files, <Kbd>!</Kbd> for a shell command. Paste or drop images. <Kbd>Esc</Kbd> stops a turn;{' '}
        <Kbd>Esc Esc</Kbd> rewinds.
      </>
    ),
  },
  {
    sel: '.inspector.df',
    title: 'Details',
    body: (
      <>
        The session at a glance: model, context, tasks, agents, dev servers and the project. <Kbd>Ctrl I</Kbd> makes it thin.
      </>
    ),
  },
  {
    sel: '.sb-use',
    title: 'Limits',
    body: <>Your 5-hour and weekly use, a line for each AI. Click for every account, its pace and its resets. When one runs out, sessions can move to another.</>,
  },
  {
    sel: '.rl-menu',
    title: 'More',
    body: (
      <>
        Files, servers, team, skills, commands and settings, then every menu, with its shortcuts. Tap <Kbd>Alt</Kbd> to drive the menus from the keyboard.
      </>
    ),
  },
  {
    title: 'More than one at once',
    body: (
      <>
        <Kbd>Ctrl Shift N</Kbd> opens a new session, <Kbd>Ctrl \</Kbd> splits two side by side, and <Kbd>Ctrl J</Kbd> jumps to the next one that needs you. A session can also
        start workers on Claude, Codex or Antigravity in their own worktrees.
      </>
    ),
  },
  {
    title: "That's the tour",
    body: <>More &gt; Help &gt; All features lists everything the app does, with its keys. Take the tour, beside it, runs this again.</>,
  },
];

/** The first match that is on screen. */
function findTarget(sel?: string): DOMRect | undefined {
  if (!sel) return undefined;
  for (const el of document.querySelectorAll<HTMLElement>(sel)) {
    const r = el.getBoundingClientRect();
    if (r.width > 4 && r.height > 4 && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight) return r;
  }
  return undefined;
}

const CARD_W = 340;
const PAD = 6;
/** The ring around a target, kept 2px inside the window so a part on its edge (menus, limits, Details) shows all four sides. */
function ringBox(r: DOMRect): React.CSSProperties {
  const left = Math.max(2, r.left - PAD), top = Math.max(2, r.top - PAD);
  const right = Math.min(innerWidth - 2, r.right + PAD), bottom = Math.min(innerHeight - 2, r.bottom + PAD);
  return { left, top, width: right - left, height: bottom - top };
}

function Tour({ onClose }: { onClose: () => void }) {
  const [i, setI] = useState(0);
  const [rect, setRect] = useState<DOMRect | undefined>();
  const [, bump] = useState(0);
  const card = useRef<HTMLDivElement>(null);
  const [cardH, setCardH] = useState(160);
  const stop = STOPS[i];
  const last = i === STOPS.length - 1;

  useLayoutEffect(() => {
    // .l-tour / .r-tour (custom.css) hold a compact rail or Details out, with no slide: findTarget measures at once.
    const at = stop.sel ? document.querySelector(stop.sel) : null;
    const body = document.querySelector('.body');
    body?.classList.toggle('l-tour', !!at?.closest('.rail'));
    body?.classList.toggle('r-tour', !!at?.closest('.df-tab'));
    setRect(findTarget(stop.sel));
    const on = () => (setRect(findTarget(stop.sel)), bump((n) => n + 1));
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, [stop.sel]);
  useEffect(() => () => document.querySelector('.body')?.classList.remove('l-tour', 'r-tour'), []);
  useLayoutEffect(() => {
    if (card.current) setCardH(card.current.offsetHeight);
    card.current?.focus();
  }, [i]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const next = e.key === 'ArrowRight' || e.key === 'Enter';
      const back = e.key === 'ArrowLeft';
      if (!next && !back && e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') onClose();
      else if (back) setI((n) => Math.max(0, n - 1));
      else if (last) onClose();
      else setI((n) => n + 1);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [last, onClose]);

  // The card sits beside the ring: right of it, else left, else below, else above; centred when there is no target.
  const pos = useMemo(() => {
    const W = innerWidth, H = innerHeight;
    const clampY = (y: number) => Math.max(12, Math.min(H - cardH - 12, y));
    const clampX = (x: number) => Math.max(12, Math.min(W - CARD_W - 12, x));
    if (!rect) return { left: (W - CARD_W) / 2, top: (H - cardH) / 2 };
    const gap = 14;
    if (rect.right + gap + CARD_W < W - 12 && rect.width < W * 0.6) return { left: rect.right + gap, top: clampY(rect.top + 24) };
    if (rect.left - gap - CARD_W > 12 && rect.width < W * 0.6) return { left: rect.left - gap - CARD_W, top: clampY(rect.top + 24) };
    if (rect.bottom + gap + cardH < H - 12) return { left: clampX(rect.left + 24), top: rect.bottom + gap };
    return { left: clampX(rect.left + 24), top: clampY(rect.top - gap - cardH) };
  }, [rect, cardH]);

  return (
    <div className="tour" role="dialog" aria-modal="true" aria-label={`Tour, ${i + 1} of ${STOPS.length}: ${stop.title}`}>
      {rect ? (
        <div className="tour-ring" style={ringBox(rect)} />
      ) : (
        <div className="tour-dim" />
      )}
      <div ref={card} className="tour-card" tabIndex={-1} style={{ left: pos.left, top: pos.top, width: CARD_W }}>
        <div className="tour-gut" aria-hidden="true">
          <i />
          <b>Tour</b>
        </div>
        <div className="tour-step">
          {i + 1} of {STOPS.length} · {stop.title}
        </div>
        <div className="tour-pips" aria-hidden="true">
          {STOPS.map((_, n) => (
            <i key={n} className={n === i ? 'on' : n < i ? 'past' : undefined} />
          ))}
        </div>
        <p className="tour-body">{stop.body}</p>
        <div className="tour-foot">
          <button className="wl-key" disabled={i === 0} onClick={() => setI((n) => Math.max(0, n - 1))}>
            Back
          </button>
          <span className="grow" />
          {!last && (
            <button className="wl-key" onClick={onClose}>
              End tour
            </button>
          )}
          <button className="wl-key lit" onClick={() => (last ? onClose() : setI((n) => n + 1))}>
            {last ? 'Done' : 'Next'}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- Help > All features (F1) */

type Feature = [name: string, keys?: string, where?: string];
const GROUPS: { name: string; items: Feature[] }[] = [
  {
    name: 'Sessions',
    items: [
      ['Command palette: run anything, go to a session', 'Ctrl K'],
      ['New session', 'Ctrl Shift N'],
      ['New session in a worktree: its own branch and folder', undefined, 'Session menu'],
      ['Jump to a session', 'Ctrl 1-9'],
      ['Next session that needs you', 'Ctrl J'],
      ['Split two side by side', 'Ctrl \\'],
      ['Several sessions as tabs in one window', undefined, '+ in its header, or drag'],
      ['Previous / next tab in a window', 'Ctrl PageUp / PageDown'],
      ['Rename', 'F2'],
      ['Reopen the last closed session', 'Ctrl Shift T'],
      ['Resume a saved conversation', '/resume'],
      ['Fork from the last message', undefined, 'Session menu'],
      ['Tab colour, pin and more', undefined, 'right-click a session'],
    ],
  },
  {
    name: 'The chat',
    items: [
      ['Claude sessions use Claude Code\'s own words and keys'],
      ['Permission, plan and question boxes'],
      ['Rewind to an earlier prompt', 'Esc Esc'],
      ['Transcript mode', 'Ctrl O'],
      ['Find in the transcript', 'Ctrl F'],
      ['Previous / next prompt', 'Alt Up / Down'],
      ['Copy the last reply', '/copy'],
      ['Images a reply names, shown under it'],
      ['Drafts you can edit, copy or email'],
      ['Later: save a prompt without sending'],
      ['Wrap long lines', 'Alt Z'],
      ['Dense transcript', 'Ctrl Shift D'],
    ],
  },
  {
    name: 'Changes and files',
    items: [
      ['Changes tab: every edit as a diff', 'Alt 2'],
      ['Files and preview', 'Ctrl Shift E'],
      ['Editor with save'],
      ['Follow edits as they happen', 'Ctrl Shift F'],
      ['Terminal tab in the session folder', 'Alt 3'],
    ],
  },
  {
    name: 'Agents and runs',
    items: [
      ['Sub-agents and background tasks', undefined, 'Details'],
      ['Dev servers on free ports', undefined, 'Go > Servers'],
    ],
  },
  {
    name: 'Projects',
    items: [
      ['Your projects: any folders, or none', undefined, 'Session > New project'],
      ['Reopen a closed session', undefined, 'Recents and Projects in the sidebar'],
      ['Find a session, open or closed', 'Ctrl P'],
      ['Drag a session onto a project', undefined, 'The sidebar'],
      ['GitHub account per repo', undefined, "A project's menu"],
    ],
  },
  {
    name: 'Accounts and limits',
    items: [
      ['Sessions on Claude, Codex or Antigravity', undefined, 'Session > New session on'],
      ['Several Claude accounts, plus the Codex and Antigravity logins', undefined, 'Settings > Accounts'],
      ['5-hour and weekly meters', undefined, 'Foot of the sidebar'],
      ['Move to another account when one runs out', undefined, 'Settings > Accounts'],
      ['Usage by session and account', undefined, 'Go > Usage'],
    ],
  },
  {
    name: 'Look',
    items: [
      ...(FIXED_LOOK ? [] : [["Display, chassis and glow: Studio's readouts, panels and light", undefined, 'Settings > Display'] satisfies [string, undefined, string]]),
      ['Words while the agent works', undefined, 'Settings > Chat'],
      ['Compact sidebar and Details', undefined, 'View menu'],
      ['Thin Details', 'Ctrl I'],
    ],
  },
];
const COUNT = GROUPS.reduce((n, g) => n + g.items.length, 0);

function Features({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState('');
  const groups = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (!t) return GROUPS;
    return GROUPS.map((g) => ({ ...g, items: g.items.filter((f) => f.some((s) => s?.toLowerCase().includes(t)) || g.name.toLowerCase().includes(t)) })).filter((g) => g.items.length);
  }, [q]);
  return (
    <Modal label="All features" onClose={onClose} wide className="feat">
      <div className="feat-head">
        <h2 className="wl-h1">What {APP_NAME} can do</h2>
        <span className="wl-eyebrow">
          More &gt; Help &gt; All features · {COUNT} features
        </span>
        <span className="grow" />
        <input className="feat-q" placeholder="Filter features…" value={q} onChange={(e) => setQ(e.target.value)} data-autofocus aria-label="Filter features" />
        <ModalClose onClose={onClose} />
      </div>
      <div className="feat-cols">
        {groups.map((g) => (
          <section key={g.name} className="feat-g">
            <div className="feat-gname">{g.name}</div>
            {g.items.map(([name, keys, where]) => (
              <div key={name} className="feat-row">
                <span className="feat-name">{name}</span>
                {keys && <Kbd>{keys}</Kbd>}
                {where && <span className="feat-where">{where}</span>}
              </div>
            ))}
          </section>
        ))}
        {!groups.length && <div className="feat-none">Nothing matches "{q}".</div>}
      </div>
      <div className="feat-foot">
        <span className="wl-hint">More &gt; Help &gt; Take the tour shows the main parts of the window</span>
        <span className="grow" />
        <button className="wl-key" onClick={() => (onClose(), window.dispatchEvent(new Event(OPEN_TOUR)))}>
          Take the tour
        </button>
      </div>
    </Modal>
  );
}
