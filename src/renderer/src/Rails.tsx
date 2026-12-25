import { openContext } from './Context';
import { createPortal } from 'react-dom';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Ico } from './icons';
import { useTick } from './Agents';
import { ago, meterTone, openChangeIn, openMcpIn } from './common';
import { fmtDuration } from '../../core/tools';
import { MenuGroup, MenuItem, MenuPick, RackMenu } from './RackMenu';
import { taskItems } from './Tasks';
import { syncText, useGitInfo } from './DetailsUnits';
import { treeWords } from '../../core/gitinfo';
import { applyDetailsPreset, foldAllDetails, moveDetailsUnit, resetDetailsRack, setDetailsDisplay, toggleDetailsAutoHide, toggleDetailsUnit, useDetailsAutoHide, useDetailsRack } from './viewPrefs';
import { DETAILS_UNITS, presetOf, type DetailsDisplay, type DetailsPreset, type DetailsUnit } from '../../core/viewprefs';
import type { LaneCheck, LaneSummary, LanesWire, WireState } from '../../main/index';

/*
 * The Details strip on the right: a column of small glyphs beside the terminal, with the full facts in a
 * hover card (docs/systems/sessions-and-panes.md). The session strip and its preview card: SessionRail.tsx.
 */

// ---------------------------------------------------------------- hover card

const VIEW = new URLSearchParams(location.search).get('view') ?? '';
/** Which card a screenshot view opens: 'thin-hover' the agents tile's. (The session rail's cards: SessionRail.tsx.) */
const SHOT_HOVER = VIEW === 'thin-hover' ? ['ds-agents'] : [];

/**
 * A card beside its anchor after a short hover (or on keyboard focus); never interactive, so moving
 * off the anchor closes it. Rendered in a portal so no rail clips it.
 */
export function Hover({ card, side, children, shot, gutter }: { card: () => React.ReactNode; side: 'left' | 'right'; children: React.ReactElement<React.HTMLAttributes<HTMLElement>>; shot?: string; gutter?: string }) {
  const [rect, setRect] = useState<DOMRect>();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // Screenshots (view '*-hover'): the named card opens once the layout settles.
  useEffect(() => {
    if (!shot || !SHOT_HOVER.includes(shot)) return;
    const t = setTimeout(() => {
      const el = document.querySelector<HTMLElement>(`[data-hover="${shot}"]`);
      if (el) setRect(el.getBoundingClientRect());
    }, 900);
    return () => clearTimeout(t);
  }, [shot]);
  const show = (el: HTMLElement, wait: number) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setRect(el.getBoundingClientRect()), wait);
  };
  const hide = () => {
    clearTimeout(timer.current);
    setRect(undefined);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  const p = children.props;
  const child = React.cloneElement(children, {
    ...(shot ? { 'data-hover': shot } : {}),
    onMouseEnter: (e: React.MouseEvent<HTMLElement>) => {
      p.onMouseEnter?.(e);
      show(e.currentTarget, 220);
    },
    onMouseLeave: (e: React.MouseEvent<HTMLElement>) => {
      p.onMouseLeave?.(e);
      hide();
    },
    onFocus: (e: React.FocusEvent<HTMLElement>) => {
      p.onFocus?.(e);
      if (e.currentTarget.matches(':focus-visible')) show(e.currentTarget, 0);
    },
    onBlur: (e: React.FocusEvent<HTMLElement>) => {
      p.onBlur?.(e);
      hide();
    },
    onMouseDown: (e: React.MouseEvent<HTMLElement>) => {
      p.onMouseDown?.(e);
      hide();
    },
  });
  return (
    <>
      {child}
      {rect && createPortal(<HoverBox rect={rect} side={side} gutter={gutter}>{card()}</HoverBox>, document.body)}
    </>
  );
}

function HoverBox({ rect, side, children, gutter }: { rect: DOMRect; side: 'left' | 'right'; children: React.ReactNode; gutter?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(rect.top - 6);
  // Keep the card on screen: slide it up when it would run past the bottom.
  useLayoutEffect(() => {
    const h = box.current?.offsetHeight ?? 0;
    setTop(Math.max(8, Math.min(rect.top - 6, window.innerHeight - h - 8)));
  }, [rect]);
  const style: React.CSSProperties = side === 'right' ? { top, left: rect.right + 8 } : { top, right: window.innerWidth - rect.left + 8 };
  return (
    <div ref={box} className={`hv-card hv-${side}`} style={style} role="tooltip" data-gutter={gutter}>
      {children}
    </div>
  );
}

/** One fact in a hover card: a dim key and its value. */
const Row = ({ k, children, tone, wrap }: { k: string; children: React.ReactNode; tone?: string; wrap?: boolean }) => (
  <>
    <span className="hv-k">{k}</span>
    <span className={`hv-v${tone ? ` ${tone}` : ''}${wrap ? ' hv-wrap' : ''}`}>{children}</span>
  </>
);

// ---------------------------------------------------------------- Details rail (right)

const MODE_SHORT: Record<string, string> = { default: 'default', acceptEdits: 'accept edits', plan: 'plan mode', auto: 'auto mode', dontAsk: "don't ask", bypassPermissions: 'bypass permissions' };
/** The rail's short codes: a value always fits its row. */
const MODE_CODE: Record<string, string> = { default: 'Def', acceptEdits: 'Edit', plan: 'Plan', auto: 'Auto', dontAsk: 'Dont', bypassPermissions: 'Byp' };
const EFFORT_CODE: Record<string, string> = { auto: 'Auto', low: 'Low', medium: 'Med', high: 'High', xhigh: 'Xhi', max: 'Max' };
const MODEL_CODE: [RegExp, string][] = [[/opus/i, 'Opus'], [/sonnet/i, 'Son'], [/haiku/i, 'Haiku'], [/fable/i, 'Fable'], [/gpt|codex/i, 'GPT'], [/gemini/i, 'Gem']];
const modelCode = (model?: string) => (!model || model === 'default' ? 'Def' : (MODEL_CODE.find(([re]) => re.test(model))?.[1] ?? model.split(/[-\s]/)[0]!.slice(0, 5)));
/** The CLI's effort glyphs. */
const EFFORT_GLYPH: Record<string, string> = { auto: '◌', low: '○', medium: '◐', high: '●', xhigh: '◉', max: '◉' };
/** Studio's hover cards carry the tile's name down their gutter. */
const GUTTER: Record<string, string> = { ctx: 'Context', git: 'Git', branch: 'Repository', model: 'Model', mode: 'Mode', ports: 'Servers', wf: 'Workflow', agents: 'Agents', tasks: 'Shells', todos: 'Tasks', limits: 'Limits', mcp: 'Connectors', coord: 'Coordinating' };
const kTok = (n: number) => (n >= 1_000_000 ? `${+(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));

export type DetailsRailProps = {
  s: WireState;
  L: LanesWire;
  /** Changed-file count (the same as Details' 'changes'). */
  edited: number;
  effort?: string;
  conversations: number;
  /** A tile was clicked: open the full Details (and that section's fold, when it has one). */
  onExpand: (section?: string) => void;
};

// ---------------------------------------------------------------- Details rail (design S1a, 2026-12-09)

/** A level as 14 steps, drawn as one bar and toned by its scale. */
function DotMeter({ pct, scale }: { pct: number; scale?: 'context' }) {
  const n = 14;
  const lit = Math.round((Math.max(0, Math.min(100, pct)) / 100) * n);
  return (
    <svg className={`dr-meter${meterTone(pct, scale)}`} width={n * 5 - 2} height={4} aria-hidden="true">
      {Array.from({ length: n }, (_, i) => (
        <rect key={i} x={i * 5} y={1} width={3} height={3} fill={i < lit ? 'currentColor' : 'var(--hf-unlit)'} />
      ))}
    </svg>
  );
}

export const UNIT_NAME: Record<DetailsUnit, string> = { tasks: 'Tasks', git: 'Git', work: 'Work', scripts: 'Scripts', limits: 'Limits', notes: 'Notes', files: 'Files', outline: 'Outline', coord: 'Coordinating', session: 'Session', actions: 'Quick actions', project: 'Project' };
const PRESETS: [DetailsPreset, string][] = [['studio', 'Studio'], ['builder', 'Builder'], ['orchestrator', 'Orchestrator'], ['minimal', 'Minimal']];
const DISPLAYS: [DetailsDisplay, string][] = [['full', 'Full'], ['slim', 'Slim'], ['off', 'Off']];

/** The rack customizer (Rack in Details' head, or a right-click on Details, open or collapsed): a preset, the
 *  display's size, each unit on or off and its place, and the rail rules (design P1). Details changes behind it. */
export function DetailsMenu({ at, onClose, onRail, open }: { at: { x: number; y: number }; onClose: () => void; onRail?: () => void; open?: boolean }) {
  const rack = useDetailsRack();
  const auto = useDetailsAutoHide();
  const allFolded = DETAILS_UNITS.every((u) => rack.folds.includes(u));
  const run = (f: () => void) => () => (f(), onClose());
  return (
    <RackMenu at={at} name="Rack" label="Details rack" lamp="var(--hf-silver)" onClose={onClose}>
      <MenuGroup label="Presets" />
      <MenuPick label="Presets" of={PRESETS} at={presetOf(rack)} onPick={applyDetailsPreset} />
      <MenuGroup label="Display" />
      <MenuPick label="Display" of={DISPLAYS} at={rack.display} onPick={setDetailsDisplay} />
      <MenuGroup label="Units" />
      {rack.order.map((id, i) => (
        <div key={id} className="rk-unit">
          <MenuItem label={UNIT_NAME[id]} checked={!rack.hidden.includes(id)} onClick={() => toggleDetailsUnit(id)} />
          <button className="rk-mv" aria-label={`Move ${UNIT_NAME[id]} up`} title="Move up" disabled={i === 0} onClick={() => moveDetailsUnit(id, -1)}>
            <Ico n="chevron-up" size={11} />
          </button>
          <button className="rk-mv" aria-label={`Move ${UNIT_NAME[id]} down`} title="Move down" disabled={i === rack.order.length - 1} onClick={() => moveDetailsUnit(id, 1)}>
            <Ico n="chevron-down" size={11} />
          </button>
        </div>
      ))}
      <MenuGroup label="Rail" />
      <MenuItem label="Compact: hide until hovered" checked={auto} onClick={run(() => toggleDetailsAutoHide())} />
      {open && <MenuItem icon="list" label={allFolded ? 'Show all units' : 'Fold all units'} onClick={run(() => foldAllDetails(!allFolded))} />}
      {onRail && <MenuItem icon={open ? 'panel-right-collapse' : 'panel-right-expand'} label={open ? 'Collapse Details' : 'Open Details'} keys="Ctrl Shift I" onClick={run(onRail)} />}
      <MenuItem label="Reset rack" title="The Studio preset" onClick={resetDetailsRack} />
    </RackMenu>
  );
}

/** The project's check for a session: read again when a turn ends or a run does. Details' Check row and CHK lamp, and
 *  the collapsed Details' CHK tile. */
export function useLaneCheck(s: WireState, me?: LaneSummary) {
  const checking = !!me?.checking || me?.verify === 'running';
  const [check, setCheck] = useState<LaneCheck>({});
  useEffect(() => {
    let on = true;
    window.quill.laneCheckInfo(s.laneId).then((c) => on && setCheck(c), () => on && setCheck({}));
    return () => void (on = false);
  }, [s.laneId, s.cwd, s.busy, checking]);
  const last = check.last;
  const state = !check.cmd ? undefined : checking ? ('running' as const) : last && (last.ok ? ('ok' as const) : ('bad' as const));
  const note = !check.cmd ? "No check command (set one in the project's menu)" : checking ? `${check.cmd} is running` : last ? `${check.cmd} ${last.ok ? 'passed' : `failed (exit ${last.code ?? '?'})`} ${ago(last.at)}${last.ok || !last.tail.trim() ? '' : `\n\n${last.tail.trim()}`}` : `${check.cmd} has not run yet`;
  return { check, last, checking, state, note, run: () => window.quill.runLaneCheck(s.laneId) };
}

/**
 * The collapsed Details as an 84px rail in the left rail's style (design S1a): a recessed display with context, the
 * 5-hour limit (digits and a dot meter each) and tokens; a scheduled job as an amber WAKES line; then code + value
 * rows under small heads, quiet ones dimmed: the units Details' rack has on, in its order (Scripts, Limits, Notes, Files, Outline and
 * Quick actions have nothing to say this small). Hover a row for its card. CHG, SRV, CHK and MCP act on a click (the Changes tab, the
 * server in the browser, run the check, the connectors); the others open Details there; right-click opens the rack's menu.
 */
export function DetailsRail({ s, L, edited, effort, conversations, onExpand }: DetailsRailProps) {
  const rack = useDetailsRack();
  const [menu, setMenu] = useState<{ x: number; y: number }>();
  const me = L.lanes.find((l) => l.id === s.laneId);
  const ctxPct = s.ctxTokens > 0 ? Math.round((s.ctxTokens / s.ctxMax) * 100) : 0;
  const lim = L.limitsByAccount[s.accountId];
  const five = lim?.five_hour?.pct;
  const agents = s.agents.filter((a) => a.status === 'running');
  const tasks = s.tasks.filter((t) => t.status === 'running');
  const list = taskItems(s.taskList, s.todos);
  const listDone = list.filter((t) => t.status === 'completed').length;
  const mine = L.lanes.find((l) => l.id === s.laneId);
  const workers = L.lanes.filter((l) => l.orchestratorId === s.laneId || l.id === mine?.orchestratorId || [...(mine?.peers ?? []), ...(mine?.watching ?? [])].some((x) => x.id === l.id));
  const run = s.workflows.find((r) => r.status === 'running');
  const failedMcp = s.mcp.filter((m) => m.status === 'failed').length;
  const cron = me?.crons?.[0];
  const chk = useLaneCheck(s, me);
  const g = useGitInfo(s, edited, !rack.hidden.includes('git')).info;
  const ports = [...(me?.ports ?? [])].sort((a, b) => a.port - b.port);
  useTick(agents.length > 0 || tasks.length > 0);
  const head = (t: string) => <div className="hv-head"><span className="hv-title">{t}</span></div>;
  const row = (key: string, code: string, value: React.ReactNode, card: () => React.ReactNode, opts: { off?: boolean; tone?: string; section?: string; run?: () => void } = {}) => (
    <Hover key={key} side="left" card={card} gutter={GUTTER[key] ?? key}>
      <button className={`dr-row${opts.off ? ' off' : ''}${opts.tone ? ` ${opts.tone}` : ''}`} onClick={opts.run ?? (() => onExpand(opts.section))}>
        <span className="dr-k">{code}</span>
        <span className="dr-v">{value}</span>
      </button>
    </Hover>
  );
  const tok = kTok(s.totalTokens + (s.busy ? s.turnTokens : 0));
  const hm = (t: number) => new Date(t).toTimeString().slice(0, 5);
  const word = (x: string, n: number) => x.split(/[-\s]/)[0].slice(0, n);
  /** The units with something to say at this width. */
  const blocks: Partial<Record<DetailsUnit, () => React.ReactNode>> = {
    tasks: () => list.length > 0 && (
      <React.Fragment key="tasks">
        <div className="dr-h">
          Tasks
          <i />
        </div>
        {row('todos', 'Tasks', `${listDone}/${list.length}`, () => (<>{head('Tasks')}<div className="hv-list">{list.map((t) => <div key={t.id} className="hv-item">{t.subject}</div>)}</div></>), { tone: listDone < list.length ? 'live' : '' })}
      </React.Fragment>
    ),
    git: () => g && (
      <React.Fragment key="git">
        <div className="dr-h">
          Git
          <i />
        </div>
        {row('git', 'Git', syncText(g) || (g.changed + g.untracked ? `${g.changed + g.untracked}*` : 'OK'), () => (<>{head('Git')}<div className="hv-grid"><Row k="branch">{g.branch ?? 'detached'}</Row><Row k="sync">{!g.upstream ? 'local' : syncText(g) || 'in sync'}</Row><Row k="tree">{treeWords(g)}</Row>{g.stashes > 0 && <Row k="stashes">{g.stashes}</Row>}{g.commits[0] && <Row k="last" wrap>{g.commits[0].subject}</Row>}</div><div className="hv-foot">Click for Git in Details</div></>), { off: !syncText(g) && !(g.changed + g.untracked), tone: g.behind || g.changed + g.untracked ? 'amber' : '', section: 'git' })}
      </React.Fragment>
    ),
    work: () => (
      <React.Fragment key="work">
        <div className="dr-h">
          Work
          <i />
        </div>
        {run && row('wf', 'Run', `${run.agents.filter((a) => a.status === 'done' || a.status === 'error').length}/${run.agents.length}`, () => (<>{head(`Workflow ${run.name}`)}<div className="hv-dim">{run.agents.filter((a) => a.status === 'running').length} agents running</div></>), { tone: 'live', section: 'work' })}
        {row('agents', 'Agents', agents.length, () => (<>{head('Agents')}{agents.length ? <div className="hv-list">{agents.map((a) => <div key={a.id} className="hv-item"><span className="hv-live" /> <span className="hv-name">{a.description || a.name}</span><span className="hv-dim"> {fmtDuration(Date.now() - a.startedAt)}</span></div>)}</div> : <div className="hv-dim">None running</div>}</>), { off: !agents.length, tone: agents.length ? 'live' : '', section: 'work' })}
        {row('tasks', 'Shells', tasks.length, () => (<>{head('Background shells')}{tasks.length ? <div className="hv-list">{tasks.map((t) => <div key={t.id} className="hv-item"><span className="hv-live" /> <span className="hv-name">{t.description || t.command}</span></div>)}</div> : <div className="hv-dim">None running</div>}</>), { off: !tasks.length, tone: tasks.length ? 'live' : '', section: 'work' })}
        {row('branch', 'Files', edited, () => (<>{head('Repository')}<div className="hv-grid"><Row k="branch">{s.branch || 'none'}</Row><Row k="changes">{edited} {edited === 1 ? 'file' : 'files'} edited here</Row><Row k="tree">{s.dirty ? 'uncommitted changes' : 'clean'}</Row></div>{edited > 0 && <div className="hv-foot">Click for the Changes tab</div>}</>), { off: !edited, tone: edited ? 'amber' : '', section: 'work', run: edited ? () => openChangeIn(s.laneId) : undefined })}
        {ports.length > 0 && row('ports', 'Port', ports[0]!.port, () => (<>{head('Dev servers')}<div className="hv-grid">{ports.map((p) => <Row key={p.port} k={`:${p.port}`}>{p.name || 'listening'}</Row>)}</div><div className="hv-foot">Click to open :{ports[0]!.port} in the browser</div></>), { run: () => void window.open(`http://localhost:${ports[0]!.port}`) })}
        {chk.check.cmd && row('check', 'Check', { ok: 'Pass', bad: 'Fail', running: 'Runs', none: '--' }[chk.state ?? 'none'], () => (<>{head('Check')}<div className="hv-grid"><Row k="command">{chk.check.cmd}</Row><Row k="last run">{chk.last ? `${ago(chk.last.at)}, ${(chk.last.ms / 1000).toFixed(1)}s` : 'never'}</Row></div><div className="hv-foot">{chk.checking ? 'Running now' : 'Click to run it'}</div></>), { off: !chk.state, tone: chk.state && { ok: 'ok', bad: 'hot', running: 'live' }[chk.state], run: () => void (!chk.checking && chk.run()) })}
      </React.Fragment>
    ),
    coord: () => workers.length > 0 && (
      <React.Fragment key="coord">
        <div className="dr-h">
          Coord
          <i />
        </div>
        {row('coord', 'Team', workers.length, () => (<>{head('Coordinating')}<div className="hv-list">{workers.map((w) => <div key={w.id} className="hv-item"><span className="hv-name">{w.name}</span><span className="hv-dim"> {w.status === 'waiting' ? 'needs you' : w.status}</span></div>)}</div></>), { tone: workers.some((w) => w.status === 'waiting') ? 'hot' : workers.some((w) => w.status === 'working') ? 'live' : '', section: 'coord' })}
      </React.Fragment>
    ),
    session: () => (
      <React.Fragment key="session">
        <div className="dr-h">
          Session
          <i />
        </div>
        {row('model', 'Model', modelCode(s.model), () => (<>{head('Model')}<div className="hv-grid"><Row k="model">{(s.model || 'default').replace(/^claude-/, '')}</Row><Row k="effort">{effort ?? 'auto'}</Row></div><div className="hv-foot">Alt+P to switch</div></>), { section: 'session' })}
        {row('effort', 'Effort', EFFORT_CODE[effort ?? 'auto'] ?? word(effort!, 4), () => (<>{head('Effort')}<div className="hv-line">{effort ? `${EFFORT_GLYPH[effort] ?? ''} ${effort}` : 'auto'}</div></>), { section: 'session' })}
        {row('mode', 'Mode', MODE_CODE[s.mode] ?? word(s.mode, 4), () => (<>{head('Permission mode')}<div className="hv-line">{MODE_SHORT[s.mode] ?? s.mode}</div><div className="hv-foot">Shift+Tab to cycle</div></>), { section: 'session', off: s.mode === 'default' })}
      </React.Fragment>
    ),
    project: () => (
      <React.Fragment key="project">
        <div className="dr-h">
          Project
          <i />
        </div>
        {row('mcp', 'MCP', s.mcp.length, () => (<>{head('Connectors')}{s.mcp.length ? <div className="hv-grid">{s.mcp.map((m) => <Row key={m.name} k={m.status}>{m.name}</Row>)}</div> : <div className="hv-dim">None</div>}</>), { off: !s.mcp.length, tone: failedMcp ? 'hot' : '', run: () => openMcpIn(s.laneId) })}
        {row('conv', 'Chats', conversations, () => (<>{head('Conversations')}<div className="hv-dim">{conversations} saved in this folder</div></>), { off: !conversations, section: 'project' })}
      </React.Fragment>
    ),
  };
  return (
    <aside
      className="details-rail"
      aria-label="Session details"
      onContextMenu={(e) => {
        e.preventDefault();
        setMenu({ x: e.clientX, y: e.clientY });
      }}
    >
      {rack.display !== 'off' && (
        <Hover
          side="left"
          gutter="Context"
          card={() => (
            <>
              {head('Context and limits')}
              <div className="hv-grid">
                <Row k="context">{ctxPct ? `${ctxPct}% · ${kTok(s.ctxTokens)} of ${kTok(s.ctxMax)}` : 'not started'}</Row>
                <Row k="5 hours">{five !== undefined ? `${Math.round(five)}%` : 'n/a'}</Row>
                <Row k="week">{lim?.seven_day ? `${Math.round(lim.seven_day.pct)}%` : 'n/a'}</Row>
                {lim?.five_hour?.resetsAt ? <Row k="resets">{hm(lim.five_hour.resetsAt * 1000)}</Row> : null}
                <Row k="tokens">{tok} written</Row>
              </div>
            </>
          )}
        >
          <button className="dr-disp" title="What fills the context" onClick={(e) => (ctxPct ? openContext(s.laneId, e.currentTarget) : onExpand())}>
            <span className="dr-r">
              <i>Ctx</i>
              <b className={meterTone(ctxPct, 'context').trim()}>{ctxPct ? `${ctxPct}%` : '-'}</b>
            </span>
            <DotMeter pct={ctxPct} scale="context" />
            <span className="dr-r">
              <i>5h</i>
              <b className={meterTone(five).trim()}>{five !== undefined ? `${Math.round(five)}%` : '-'}</b>
            </span>
            <DotMeter pct={five ?? 0} />
            <span className="dr-r">
              <i>Tokens</i>
              <b className="sm">{tok}</b>
            </span>
          </button>
        </Hover>
      )}
      {cron?.next && (
        <Hover
          side="left"
          gutter="Scheduled"
          card={() => (
            <>
              {head('Scheduled to wake this session')}
              <div className="hv-grid">
                {(me?.crons ?? []).map((c) => (
                  <Row key={c.id} k={c.next ? hm(c.next) : c.schedule}>
                    {c.prompt.slice(0, 90)}
                  </Row>
                ))}
              </div>
            </>
          )}
        >
          <button className="dr-wake" onClick={() => onExpand('session')}>
            <span>Wakes</span>
            <b>{hm(cron.next)}</b>
          </button>
        </Hover>
      )}
      {rack.order.filter((u) => !rack.hidden.includes(u)).map((u) => blocks[u]?.())}
      <span className="dr-grow" />
      <div className="dr-foot">
        <button className="strip-btn strip-toggle" aria-label="Open Details" title="Open Details (Ctrl Shift I) · right-click the rail for its menu" onClick={() => onExpand()}>
          <Ico n="panel-right-expand" />
        </button>
      </div>
      {menu && <DetailsMenu at={menu} onClose={() => setMenu(undefined)} onRail={() => onExpand()} />}
    </aside>
  );
}
