// The start screen of every blank session, wherever it is (docs/systems/projects.md; reworked 2026-12-22). Top to bottom:
// the usage deck (every account's 5 hours and week; a click runs this session on it; model, effort and mode at its
// foot), the target (your projects, a folder, or neither, and what to know before you start there), starters (/race,
// Council, your skills: they go in the prompt), and Resume (the last few conversations, or all of them searched).
import { useEffect, useMemo, useRef, useState } from 'react';
import type { LaneCheck, LaneStatus, LaneSummary, LanesWire, SessionSummary, UserProject, WireState } from '../../main/index';
import { ago, elapsed, meterTone, modelLabel, noProject, resetsPhrase } from './common';
import { effectiveEffort, pinnedCommands, type Cmd } from './Commands';
import { modeWord } from './Composer';
import { OPEN_COUNCIL } from './Council';
import { colorSolid } from '../../core/app';
import { pickRacePair, starterSkills } from '../../core/home';
import { AccountMark, Ico } from './icons';
import { focusSession, openConversation, useCached, useTick } from './instant';
import { ProjectMenu } from './ProjectMenu';

const keyOf = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
const under = (p: string | undefined, dir: string) => !!p && (keyOf(p) === keyOf(dir) || keyOf(p).startsWith(`${keyOf(dir)}/`));
const leafOf = (p: string) => p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? p;
const generic = (t: string) => /^(dev|claude|untitled|new lane|new session)$/i.test(t.trim());
export const titleOf = (t: string) => (generic(t) ? 'Untitled conversation' : t.replace(/^(dev|quill|poc): /i, ''));
const short = (ms: number) => ago(ms).replace(' ago', '').replace('just now', 'now');
const lampOf = (st?: LaneStatus) => (st === 'waiting' ? 'need' : st === 'error' ? 'err' : st === 'working' ? 'on' : st === 'done' ? 'done' : '');
const DAY = 86_400_000;
/** How many conversations Resume shows until you search, filter or ask for all, and then. */
const RECENT = 8;
const MOST = 120;
const AGENT = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' } as const;

type Acct = LanesWire['accounts'][number];
type Filter = { k: 'all' } | { k: 'open' } | { k: 'proj'; id: string } | { k: 'none' };

const toneOf = (pct?: number) => ({ '': '', ' warm': 'w', ' hot': 'c' })[meterTone(pct)];
/** A meter's LED segments, lit up to `pct`. */
const Segs = ({ of, pct = 0 }: { of: number; pct?: number }) => (
  <span className="hm-seg" aria-hidden="true">
    {Array.from({ length: of }, (_, i) => (
      <i key={i} className={i < Math.round((Math.min(100, pct) / 100) * of) ? toneOf(pct) || 'l' : ''} />
    ))}
  </span>
);
/** A section's header bar, as in Details: a lamp, what it is, and its value at the end. */
const Head = ({ label, lamp, value }: { label: string; lamp?: string; value?: string }) => (
  <div className="hm-hd">
    <span className={`hm-lamp ${lamp ?? ''}`} aria-hidden="true" />
    <h2>{label}</h2>
    {value && <span className="hm-hv">{value}</span>}
  </div>
);
const projStyle = (color?: string) => (color ? ({ '--proj': color } as React.CSSProperties) : undefined);

/** One account as a key: its 5 hours, when they reset, its week. A click runs this session on it. */
function Meter({ a, lim, on, onPick }: { a: Acct; lim?: LanesWire['limitsByAccount'][string]; on: boolean; onPick: () => void }) {
  const five = lim?.five_hour?.pct;
  const at = lim?.five_hour?.resetsAt;
  const reset = at && at * 1000 > Date.now() ? resetsPhrase(at) : '';
  const week = lim?.seven_day ? `${Math.round(lim.seven_day.pct)}%` : undefined;
  return (
    <button
      className={`hm-mtr${on ? ' on' : ''}`}
      role="radio"
      style={a.color ? ({ '--acct': colorSolid(a.color) } as React.CSSProperties) : undefined}
      aria-checked={on}
      tabIndex={on ? 0 : -1}
      title={`${a.label}: 5-hour ${five === undefined ? 'unknown' : `${Math.round(five)}%`}${reset ? `, ${reset}` : ''}; week ${week ?? 'unknown'}\n${on ? 'This session runs on it' : 'Run this session on it'}`}
      onClick={onPick}
    >
      <span className={`hm-lamp${on ? ' lit' : ''}`} />
      <AccountMark kind={a.kind} color={a.color} size={11} />
      <span className="hm-mn">{a.label.split('@')[0]}</span>
      <Segs of={20} pct={five} />
      <b className={toneOf(five)}>{five === undefined ? '--' : `${Math.round(five)}%`}</b>
      <span className="hm-rst">{reset}</span>
      <span className="hm-segw">
        <Segs of={10} pct={lim?.seven_day?.pct} />
      </span>
      <span className={`hm-wk ${toneOf(lim?.seven_day?.pct)}`}>wk {week ?? '--'}</span>
    </button>
  );
}

/** Every signed-in account, Claude, Codex and Antigravity alike, then the agents you are not signed in to. */
function Meters({ accounts, limits, current, onPick, onSignIn }: { accounts: Acct[]; limits: LanesWire['limitsByAccount']; current?: string; onPick: (id: string) => void; onSignIn: () => void }) {
  useTick(true, 60_000); // the countdowns
  const missing = (['claude', 'codex', 'antigravity'] as const).filter((k) => !accounts.some((a) => (a.kind ?? 'claude') === k));
  return (
    <div
      className="hm-mtrs"
      role="radiogroup"
      aria-label="Account and agent for this session"
      onKeyDown={(e) => {
        const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
        if (!step) return;
        const keys = [...e.currentTarget.querySelectorAll<HTMLElement>('.hm-mtr')];
        const to = keys[keys.indexOf(document.activeElement as HTMLElement) + step];
        e.stopPropagation();
        e.preventDefault();
        to?.focus();
      }}
    >
      {accounts.map((a) => (
        <Meter key={a.id} a={a} lim={limits[a.id]} on={a.id === current} onPick={() => onPick(a.id)} />
      ))}
      {accounts.length > 0 &&
        missing.map((k) => (
          <button key={k} className="hm-mtr out" title={`Not signed in to ${AGENT[k]}: Settings > Accounts`} onClick={onSignIn}>
            <span className="hm-lamp" />
            <AccountMark kind={k === 'claude' ? undefined : k} size={11} />
            <span className="hm-mn">{AGENT[k]}</span>
            <span className="hm-in">Sign in…</span>
          </button>
        ))}
    </div>
  );
}

/** What to know before you start in this folder: its branch, the last check, a worktree of its own, your note. */
function Before({ s, mine, lanes, checking, onWorktree }: { s: WireState; mine?: UserProject; lanes: LaneSummary[]; checking: boolean; onWorktree: () => void }) {
  const where = noProject(s.root) ? '' : s.root;
  const check = useCached<LaneCheck>(`check:${keyOf(s.root)}`, () => window.quill.laneCheckInfo(s.laneId), {}, [s.laneId, checking]);
  const [moving, setMoving] = useState(false);
  useEffect(() => {
    if (!moving) return;
    const t = setTimeout(() => setMoving(false), 20_000); // it failed (main said why); on success this session is gone
    return () => clearTimeout(t);
  }, [moving]);
  if (!where && !mine) return null;
  const also = where && !s.worktree ? lanes.find((l) => l.id !== s.laneId && !l.worktree && keyOf(l.root) === keyOf(s.root)) : undefined;
  const last = check?.last;
  const state = checking ? 'running' : !last ? 'not run' : last.ok ? 'PASS' : 'FAIL';
  return (
    <div className="hm-before">
      <div className="hm-ctx">
        {where ? (
          <span className="hm-here-f" title={where}>
            <Ico n="folder" />
            <b>{leafOf(s.worktree?.repo ?? where)}</b>
            {s.branch && s.branch !== 'HEAD' ? <span className="hm-here-b">· {s.branch}</span> : null}
          </span>
        ) : (
          <span className="hm-here-b">{mine!.name} has no folder yet</span>
        )}
        {where && s.dirty && <span className="hm-dirty">* uncommitted changes</span>}
        {where && check?.cmd && (
          <span className={`hm-chk${checking || !last ? '' : last.ok ? ' ok' : ' bad'}`} title={`${check.cmd}${last ? `\nLast run ${ago(last.at)}` : ''}`}>
            Check: {state}
            {last && !checking ? ` ${elapsed(Date.now() - last.ms)}` : ''}
          </span>
        )}
        {s.worktree ? (
          <span className="hm-here-b">in its own worktree</span>
        ) : where && s.branch ? (
          <>
            <button
              className={`hm-key${also ? ' sel' : ''}`}
              disabled={moving}
              title="Give this session its own copy of the repo on a new branch, so it never edits the same files as another"
              onClick={() => {
                setMoving(true);
                onWorktree();
              }}
            >
              {moving ? 'Making it…' : 'Use worktree'}
            </button>
            {also && (
              <span className="hm-also" title={`${also.name} is open in this checkout too`}>
                {also.name} works here too
              </span>
            )}
          </>
        ) : null}
      </div>
      {mine?.notes?.trim() && (
        <div className="hm-note" title={mine.notes}>
          {mine.notes.trim()}
        </div>
      )}
    </div>
  );
}

const NO_CONVS: SessionSummary[] = [];
const NO_PROJECTS: UserProject[] = [];

export function Home(p: {
  s: WireState;
  lanes: LaneSummary[];
  projects?: UserProject[];
  accounts: LanesWire['accounts'];
  limitsByAccount: LanesWire['limitsByAccount'];
  successor?: React.ReactNode;
  /** The '/' menu's commands: your own skills are starters. */
  commands: Cmd[];
  onRetarget: (dir: string) => void;
  onAccount: (id: string) => void;
  onProject: (id: string) => void;
  onWorktree: () => void;
  /** Put a starter in the prompt, in front of what is typed, and go there. */
  onPrompt: (text: string) => void;
  onModel: () => void;
  onEffort: (dir: 1 | -1) => void;
  onMode: () => void;
  /** Settings > Accounts. */
  onAccounts: () => void;
  onExit: () => void;
}) {
  const { s } = p;
  const projects = p.projects ?? NO_PROJECTS;
  // The last list read shows at once (a new session's start screen opens full); a fresh one replaces it.
  const convs = useCached(`sessions:all:${s.cwd}`, () => window.quill.listSessions(s.laneId, 'all'), NO_CONVS, [s.laneId]) ?? NO_CONVS;
  const others = useMemo(() => p.lanes.filter((l) => l.id !== s.laneId), [p.lanes, s.laneId]);
  const me = p.lanes.find((l) => l.id === s.laneId);
  const mine = projects.find((x) => x.id === me?.projectId);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>(() => (mine ? { k: 'proj', id: mine.id } : { k: 'all' }));
  const [at, setAt] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  // + New project opens the new project's menu here, on its name, as soon as it reaches the wire.
  const [menuId, setMenuId] = useState<string>();
  const [menuAt, setMenuAt] = useState({ x: 0, y: 0 });
  const menuIndex = menuId ? projects.findIndex((x) => x.id === menuId) : -1;
  const openOf = (x: SessionSummary) => others.find((l) => l.sessionId === x.id);
  // A conversation belongs to the project whose folder holds it (the longest match), as a session's folder does.
  const projectOf = (cwd?: string) => {
    let best: UserProject | undefined;
    let len = -1;
    for (const pr of projects) for (const f of pr.folders) if (under(cwd, f) && f.length > len) (best = pr), (len = f.length);
    return best;
  };
  const inProject = (x: SessionSummary, id: string) => projectOf(x.cwd)?.id === id;

  // Resume: filtered by the keys and the search, grouped by when.
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const found = useMemo(() => {
    const hit = (x: SessionSummary) => words.every((w) => `${titleOf(x.title)} ${x.branch ?? ''} ${x.cwd ?? ''}`.toLowerCase().includes(w));
    return convs
      .filter((x) => (filter.k === 'open' ? !!openOf(x) : filter.k === 'proj' ? inProject(x, filter.id) : filter.k === 'none' ? !projectOf(x.cwd) : true))
      .filter(hit);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [convs, filter, q, others, projects]);
  // A few until you search, pick a filter or ask for all.
  const [all, setAll] = useState(false);
  const wide = all || !!words.length;
  const shown = found.slice(0, wide ? MOST : RECENT);
  const now = Date.now();
  const when = (x: SessionSummary) => (now - x.modified < DAY ? 'Today' : now - x.modified < 7 * DAY ? 'This week' : 'Earlier');
  useEffect(() => setAt(0), [q, filter]);
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-i="${at}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [at]);

  const resume = (x: SessionSummary) => {
    const live = openOf(x);
    if (live) focusSession(live.id);
    // A Codex thread or an Antigravity conversation opens as a new session on that engine.
    else if (x.engine) void window.quill.openSessionIn(x.cwd || s.cwd, x.id, s.laneId, x.engine);
    else if (x.cwd && keyOf(x.cwd) !== keyOf(s.cwd)) void window.quill.openSessionIn(x.cwd, x.id, s.laneId);
    else openConversation(s.laneId, x);
  };
  const fork = (x: SessionSummary) => void window.quill.openSessionIn(x.cwd || s.cwd, x.id, s.laneId, x.engine, true);
  /** A filter key: that part of every conversation (All goes back to the few). */
  const show = (to: Filter) => {
    setFilter(to);
    setAll(to.k !== 'all');
  };
  const startIn = (pr: UserProject) => {
    p.onProject(pr.id);
    setFilter({ k: 'proj', id: pr.id });
  };
  const openFolder = async () => {
    const dir = await window.quill.chooseFolder(noProject(s.root) ? undefined : s.root);
    if (dir) p.onRetarget(dir);
  };
  const leave = () => {
    if (mine) window.quill.laneProject(s.laneId, '');
    if (!noProject(s.root)) p.onRetarget('');
    setFilter({ k: 'all' });
  };
  // A few projects as filter keys: this session's first, then the ones with the newest conversations.
  const keyProjects = useMemo(() => {
    const out: UserProject[] = mine ? [mine] : [];
    for (const x of convs) {
      const pr = projectOf(x.cwd);
      if (pr && !out.includes(pr)) out.push(pr);
      if (out.length >= 4) break;
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [convs, projects, mine?.id]);

  const cur = shown[at];
  const openN = others.length;
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') (e.preventDefault(), setAt((a) => Math.min(shown.length - 1, a + 1)));
    else if (e.key === 'ArrowUp') (e.preventDefault(), at <= 0 ? p.onExit() : setAt((a) => Math.max(0, a - 1)));
    else if (e.key === 'Enter' && cur && !(e.target as HTMLElement).closest('button')) (e.preventDefault(), resume(cur));
    else if (e.key === 'Escape') (e.preventDefault(), q ? setQ('') : p.onExit());
    // Ctrl 1-9 stay the app's: they switch sessions everywhere, here too.
  };
  const modelName = s.modelChoice === 'default' ? `Default${s.model && s.model !== 'default' ? ` (${modelLabel(s.model)})` : ''}` : modelLabel(s.model || s.modelChoice);
  const where = noProject(s.root) ? '' : s.root;
  const row = s.models?.find((m) => m.value === s.modelChoice) ?? s.models?.find((m) => m.value === s.model);
  const effort = !row || row.effort ? effectiveEffort(s) ?? 'default' : undefined;
  // A race started from a Claude session runs on that session's account.
  const pair = pickRacePair(s.engine ? p.accounts : p.accounts.filter((a) => a.kind || a.id === s.accountId), p.limitsByAccount);
  const skills = useMemo(() => starterSkills(p.commands, pinnedCommands()), [p.commands]);

  let lastWhen = '';
  return (
    <div className="hm" onKeyDown={onKey}>
      {menuIndex >= 0 && (
        <ProjectMenu
          at={{ project: projects[menuIndex], index: menuIndex, count: projects.length, ...menuAt }}
          order={projects.map((x) => x.id)}
          onClose={() => setMenuId(undefined)}
        />
      )}
      <div className="hm-disp">
        <Meters
          accounts={p.accounts}
          limits={p.limitsByAccount}
          current={s.accountId}
          onSignIn={p.onAccounts}
          onPick={(id) => {
            if (id !== s.accountId) p.onAccount(id);
            p.onExit();
          }}
        />
        <div className="hm-set">
          <button className="hm-key" onClick={p.onModel} title="Model for this session (Alt P)">
            {modelName} <span>Alt P</span>
          </button>
          {effort && (
            <span className="hm-step" role="group" aria-label={`Effort: ${effort}`}>
              <button className="hm-key" aria-label="Less effort" title="Less effort (Shift Down)" onClick={() => p.onEffort(-1)}>
                -
              </button>
              <span>Effort {effort}</span>
              <button className="hm-key" aria-label="More effort" title="More effort (Shift Up)" onClick={() => p.onEffort(1)}>
                +
              </button>
            </span>
          )}
          <button className={`hm-key hm-mode mode-${s.mode}`} onClick={p.onMode} title="Permission mode: click for the next one (Shift Tab)">
            Mode <b>{modeWord(s.mode, s.engine)}</b> <span>Shift Tab</span>
          </button>
        </div>
      </div>
      {p.successor}

      <div className="hm-unit hm-band">
        <Head label="Target" lamp={mine || where ? 'lit' : ''} value={mine?.name ?? (where ? leafOf(where) : 'Quick session')} />
        <div className="hm-ub">
          <div className="hm-keys hm-targets">
            {projects.map((pr) => (
              <button key={pr.id} className={`hm-chip${pr.id === mine?.id ? ' sel' : ''}`} aria-pressed={pr.id === mine?.id} title={`${pr.name}\n${pr.folders.join('\n') || 'No folder'}`} onClick={() => startIn(pr)}>
                <span className="hm-dot" style={projStyle(pr.color)} />
                <span className="hm-mn">{pr.name}</span>
              </button>
            ))}
            <button className={`hm-chip${!mine && !where ? ' sel' : ''}`} aria-pressed={!mine && !where} title="No project and no folder" onClick={leave}>
              Quick session
            </button>
            <button
              className="hm-chip add"
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setMenuAt({ x: r.left, y: r.bottom + 4 });
                void window.quill.projectNew('New project', where || undefined).then((id) => {
                  window.quill.startInProject(s.laneId, id);
                  setMenuId(id);
                });
              }}
              title={where ? `A new project with ${leafOf(where)} as its folder; this session goes in it, and its menu opens to name it` : 'A new project; this session goes in it, and its menu opens to name it'}
            >
              + New project
            </button>
            <button className="hm-chip add" onClick={() => void openFolder()} title="Run this session in a folder you pick">
              Open folder…
            </button>
          </div>
          <Before s={s} mine={mine} lanes={p.lanes} checking={!!me?.checking} onWorktree={p.onWorktree} />
        </div>
      </div>

      <div className="hm-unit hm-band">
        <Head label="Start" />
        <div className="hm-ub">
          <div className="hm-keys" role="group" aria-label="Start with">
            {pair && (
              <button
                className="hm-chip cmd"
                disabled={!s.branch}
                title={s.branch ? `${AGENT[pair[0]]} and ${AGENT[pair[1]]} have the most room: both get your prompt, each in its own worktree, and you merge the one you like` : 'A race needs a git repository: pick a project or folder first'}
                onClick={() => p.onPrompt(`/race ${pair.map((e) => (e === 'antigravity' ? 'agy' : e)).join(' ')} `)}
              >
                /race
              </button>
            )}
            <button className="hm-chip" title="Claude, Codex and Antigravity debate one question about this folder, read-only" onClick={() => window.dispatchEvent(new Event(OPEN_COUNCIL))}>
              Council
            </button>
            {skills.map((c) => (
              <button key={c.name} className="hm-chip cmd" title={c.blurb || c.description} onClick={() => p.onPrompt(`/${c.name} `)}>
                /{c.name}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="hm-unit hm-right">
        <Head label="Resume" lamp={openN ? 'on' : ''} value={`${convs.length}`} />
        <div className="hm-ub">
          <label className="hm-search">
            <input className="pick" value={q} placeholder={`Search ${convs.length} conversations`} spellCheck={false} onChange={(e) => setQ(e.currentTarget.value)} />
            <span className="hm-cmd" title="Down from the empty prompt comes here">↓</span>
          </label>
          <div className="hm-keys">
            <button className={`hm-key${filter.k === 'all' ? ' lit' : ''}`} onClick={() => show({ k: 'all' })}>
              All {convs.length}
            </button>
            <button className={`hm-key${filter.k === 'open' ? ' lit' : ''}`} onClick={() => show({ k: 'open' })}>
              <span className={`hm-lamp${openN ? ' on' : ''}`} />
              Open now {openN}
            </button>
            {keyProjects.map((pr) => (
              <button key={pr.id} className={`hm-key${filter.k === 'proj' && filter.id === pr.id ? ' lit' : ''}`} onClick={() => show({ k: 'proj', id: pr.id })}>
                {pr.color && <span className="hm-dot" style={projStyle(pr.color)} />}
                {pr.name}
              </button>
            ))}
            <button className={`hm-key${filter.k === 'none' ? ' lit' : ''}`} onClick={() => show({ k: 'none' })}>
              No project
            </button>
          </div>
          <div className="hm-list" ref={list} role="listbox" aria-label="Conversations to resume">
            {shown.length === 0 && <div className="hm-empty">{q ? 'Nothing matches.' : 'No conversations here yet.'}</div>}
            {shown.map((x, i) => {
              const live = openOf(x);
              const pr = projectOf(x.cwd);
              const w = when(x);
              const head = w !== lastWhen ? ((lastWhen = w), (<div className="hm-when">{w}</div>)) : null;
              const on = i === at;
              return (
                <div key={x.id}>
                  {head}
                  <div
                    className={`hm-crow${on ? ' on' : ''}`}
                    data-i={i}
                    role="option"
                    aria-selected={on}
                    onMouseMove={() => at !== i && setAt(i)}
                    onClick={() => resume(x)}
                    title={x.cwd ?? ''}
                  >
                    <span className={`hm-lamp ${lampOf(live?.status)}`} />
                    <span className={`hm-ct${generic(x.title) ? ' dim' : ''}`}>
                      {x.engine && <span className="hm-eng">{x.engine === 'codex' ? 'codex' : 'agy'}</span>}
                      {titleOf(x.title)}
                    </span>
                    <span className="hm-cp">
                      <span className="hm-dot" style={projStyle(pr?.color)} />
                      {pr ? pr.name : x.cwd && !noProject(x.cwd) ? leafOf(x.cwd) : 'No project'}
                    </span>
                    <span className="hm-cb">{x.branch && x.branch !== 'HEAD' ? x.branch : ''}</span>
                    <span className="hm-ca">{short(x.modified)}</span>
                    <span className="hm-fk">
                      {on && !live && (
                        <button
                          title="A copy that goes its own way; the original stays as it is"
                          onClick={(e) => {
                            e.stopPropagation();
                            fork(x);
                          }}
                        >
                          Fork
                        </button>
                      )}
                    </span>
                    <span className={`hm-go${live ? ' o' : ''}`}>{live ? 'Open ›' : 'Resume ›'}</span>
                  </div>
                </div>
              );
            })}
            {!words.length && (found.length > RECENT || all) && filter.k !== 'open' && (
              <button className="hm-all" onClick={() => setAll((v) => !v)}>
                {all ? 'Show fewer' : `Show all (${found.length})`}
              </button>
            )}
            {wide && found.length > MOST && <div className="hm-more">The newest {MOST} of {found.length}. Search to find an older one.</div>}
          </div>
        </div>
      </div>

      <div className="hm-foot">
        <span>
          <span className="hm-kb">↑↓</span> move
        </span>
        <span>
          <span className="hm-kb">Enter</span> resume
        </span>
        <span>
          <span className="hm-kb">Esc</span> to the prompt
        </span>
        <span className="grow" />
        <span>
          {convs.length} conversations · {projects.length} projects
        </span>
      </div>
    </div>
  );
}
