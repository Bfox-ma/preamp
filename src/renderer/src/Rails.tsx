import { createPortal } from 'react-dom';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Ico, type IconName } from './icons';
import { ago, meterTone } from './common';
import { agentLabel } from '../../core/tools';
import { planLine } from '../../core/now';
import { askWords, detailsNext, DetailsToggle, files, serverWords, useNow } from './DetailsNow';
import { MenuGroup, MenuItem, MenuPick, RackMenu } from './RackMenu';
import { applyDetailsPreset, foldAllDetails, moveDetailsUnit, resetDetailsRack, setDetailsDisplay, toggleDetailsAutoHide, toggleDetailsUnit, useDetailsAutoHide, useDetailsRack } from './viewPrefs';
import { DETAILS_UNITS, IN_NOW, presetOf, type DetailsDisplay, type DetailsPreset, type DetailsUnit } from '../../core/viewprefs';
import type { LaneCheck, LaneSummary, LanesWire, WireState } from '../../main/index';

/*
 * Details collapsed (`DetailsRail`), its hover cards, the menu both forms share, and the check they both read
 * (docs/systems/sessions-and-panes.md). The session strip and its preview card: SessionRail.tsx.
 */

// ---------------------------------------------------------------- hover card

const VIEW = new URLSearchParams(location.search).get('view') ?? '';
/** Which card a screenshot view opens: 'thin-hover' the needs-you key's. (The session rail's cards: SessionRail.tsx.) */
const SHOT_HOVER = VIEW === 'thin-hover' ? ['needs'] : [];

/**
 * A card beside its anchor after a short hover (or on keyboard focus); never interactive, so moving
 * off the anchor closes it. Rendered in a portal so no rail clips it.
 */
export function Hover({ card, side, children, shot }: { card: () => React.ReactNode; side: 'left' | 'right'; children: React.ReactElement<React.HTMLAttributes<HTMLElement>>; shot?: string }) {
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
      {rect && createPortal(<HoverBox rect={rect} side={side}>{card()}</HoverBox>, document.body)}
    </>
  );
}

function HoverBox({ rect, side, children }: { rect: DOMRect; side: 'left' | 'right'; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(rect.top - 6);
  // Keep the card on screen: slide it up when it would run past the bottom.
  useLayoutEffect(() => {
    const h = box.current?.offsetHeight ?? 0;
    setTop(Math.max(8, Math.min(rect.top - 6, window.innerHeight - h - 8)));
  }, [rect]);
  const style: React.CSSProperties = side === 'right' ? { top, left: rect.right + 8 } : { top, right: window.innerWidth - rect.left + 8 };
  return (
    <div ref={box} className={`hv-card hv-${side}`} style={style} role="tooltip">
      {children}
    </div>
  );
}

export const UNIT_NAME: Record<DetailsUnit, string> = { tasks: 'Tasks', git: 'Git', work: 'Work', scripts: 'Scripts', limits: 'Limits', notes: 'Notes', files: 'Files', outline: 'Outline', coord: 'Coordinating', session: 'Session', actions: 'Quick actions', project: 'Project' };
const PRESETS: [DetailsPreset, string][] = [['studio', 'Studio'], ['builder', 'Builder'], ['orchestrator', 'Orchestrator'], ['minimal', 'Minimal']];
const DISPLAYS: [DetailsDisplay, string][] = [['full', 'Full'], ['slim', 'Slim'], ['off', 'Off']];

/** The rack customizer (the menu key in Details' head, or a right-click on Details, open or collapsed): a preset, Usage's
 *  size, each unit on or off and its place, and the rail rules (design P1). Details changes behind it. */
export function DetailsMenu({ at, onClose, onRail, open }: { at: { x: number; y: number }; onClose: () => void; onRail?: () => void; open?: boolean }) {
  const rack = useDetailsRack();
  const auto = useDetailsAutoHide();
  const units = rack.order.filter((u) => !IN_NOW.includes(u));
  const allFolded = DETAILS_UNITS.every((u) => rack.folds.includes(u));
  const run = (f: () => void) => () => (f(), onClose());
  return (
    <RackMenu at={at} name="Details" label="Details" lamp="var(--hf-silver)" onClose={onClose}>
      <MenuGroup label="Presets" />
      <MenuPick label="Presets" of={PRESETS} at={presetOf(rack)} onPick={applyDetailsPreset} />
      <MenuGroup label="Usage" />
      <MenuPick label="Usage" of={DISPLAYS} at={rack.display} onPick={setDetailsDisplay} />
      <MenuGroup label="Units" />
      {units.map((id, i) => (
        <div key={id} className="rk-unit">
          <MenuItem label={UNIT_NAME[id]} checked={!rack.hidden.includes(id)} onClick={() => toggleDetailsUnit(id)} />
          <button className="rk-mv" aria-label={`Move ${UNIT_NAME[id]} up`} title="Move up" disabled={i === 0} onClick={() => moveDetailsUnit(id, -1)}>
            <Ico n="chevron-up" size={11} />
          </button>
          <button className="rk-mv" aria-label={`Move ${UNIT_NAME[id]} down`} title="Move down" disabled={i === units.length - 1} onClick={() => moveDetailsUnit(id, 1)}>
            <Ico n="chevron-down" size={11} />
          </button>
        </div>
      ))}
      <MenuGroup label="Rail" />
      <MenuItem label="Compact: hide until hovered" checked={auto} onClick={run(() => toggleDetailsAutoHide())} />
      {open && <MenuItem icon="list" label={allFolded ? 'Show all units' : 'Fold all units'} onClick={run(() => foldAllDetails(!allFolded))} />}
      {onRail && <MenuItem icon={open ? 'panel-right-collapse' : 'panel-right-expand'} label={open ? 'Collapse Details' : 'Open Details'} keys="Ctrl I" onClick={run(onRail)} />}
      <MenuItem label="Reset Details" title="The Studio preset" onClick={resetDetailsRack} />
    </RackMenu>
  );
}

/** The project's check for a session: read again when a turn ends or a run does. Details' Check row, and what
 *  needs you when it failed, in Details and its strip. */
export function useLaneCheck(s: WireState, me?: LaneSummary) {
  const checking = !!me?.checking || me?.verify === 'running';
  const [check, setCheck] = useState<LaneCheck>({});
  useEffect(() => {
    let on = true;
    window.quill.laneCheckInfo(s.laneId).then((c) => on && setCheck(c), () => on && setCheck({}));
    return () => void (on = false);
  }, [s.laneId, s.cwd, s.busy, checking]);
  const last = check.last;
  const note = !check.cmd ? "No check command (set one in the project's menu)" : checking ? `${check.cmd} is running` : last ? `${check.cmd} ${last.ok ? 'passed' : `failed (exit ${last.code ?? '?'})`} ${ago(last.at)}${last.ok || !last.tail.trim() ? '' : `\n\n${last.tail.trim()}`}` : `${check.cmd} has not run yet`;
  return { check, last, checking, note, run: () => window.quill.runLaneCheck(s.laneId) };
}

/** 4 figures at most: the strip has 40px for them. */
const short = (n: number) => (n < 10_000 ? String(n) : `${Math.round(n / 1000)}k`);

function Ring({ pct }: { pct: number }) {
  const round = 2 * Math.PI * 8;
  return (
    <svg className={`dr-ring${meterTone(pct, 'context')}`} width={20} height={20} viewBox="0 0 20 20" fill="none" strokeWidth={2.5} aria-hidden="true">
      <circle cx={10} cy={10} r={8} />
      <circle cx={10} cy={10} r={8} strokeDasharray={`${(Math.min(100, pct) / 100) * round} ${round}`} strokeLinecap="round" transform="rotate(-90 10 10)" />
    </svg>
  );
}

/**
 * Details collapsed (Ctrl I): the Now block as icons and figures (ADR 0044). A key opens Details at its section; one with
 * nothing to show is absent. The first warns: a question, else hidden characters, else a failed check.
 */
export const DetailsRail = React.memo(function DetailsRail({ s, L, onExpand }: {
  s: WireState;
  L: LanesWire;
  /** Open the full Details, at a section. */
  onExpand: (section?: string) => void;
}) {
  const [menu, setMenu] = useState<{ x: number; y: number }>();
  const { display } = useDetailsRack();
  const me = L.lanes.find((l) => l.id === s.laneId);
  const { now, outside, counted } = useNow(s, me);
  const chk = useLaneCheck(s, me);
  const { plan, changes } = now;
  const crashed = now.servers.filter((x) => x.state === 'crashed').length;
  const ctx = s.ctxTokens > 0 ? Math.round((s.ctxTokens / s.ctxMax) * 100) : undefined;
  const item = (id: string, icon: React.ReactNode, figure: React.ReactNode, head: string, lines: string[] = [], tone = '') => (
    <Hover
      key={id}
      side="left"
      shot={id}
      card={() => (
        <>
          <div className="hv-head"><span className="hv-title">{head}</span></div>
          {lines.map((x, i) => <div key={i} className="hv-item">{x}</div>)}
        </>
      )}
    >
      <button
        className={`dr-b${tone && ` ${tone}`}`}
        data-strip={id}
        aria-label={[head, ...lines].join(', ')}
        onClick={(e) => {
          detailsNext.focus = e.detail === 0;
          onExpand(id);
        }}
      >
        {icon}
        {figure !== undefined && <span className="dr-n">{figure}</span>}
      </button>
    </Hover>
  );
  const ico = (n: IconName) => <Ico n={n} size={16} />;
  const more = (all: string[], n = 5) => (all.length > n ? [...all.slice(0, n), `${all.length - n} more`] : all);
  return (
    <aside
      className="details-rail"
      aria-label="Session details"
      onContextMenu={(e) => {
        e.preventDefault();
        setMenu({ x: e.clientX, y: e.clientY });
      }}
    >
      <DetailsToggle open={false} onClick={() => onExpand()} />
      <div className="dr-list">
        {s.pending
          ? item('needs', ico('ask'), 1 + s.waiting, 'Needs you', [askWords(s.pending)], 'need')
          : s.trust.length > 0
            ? item('needs', ico('warn'), undefined, 'Hidden characters', s.trust.map((t) => t.file.split(/[\\/]/).pop()!), 'need')
            : chk.last && !chk.last.ok && !chk.checking && item('needs', ico('warn'), undefined, 'Check failed', [ago(chk.last.at)], 'bad')}
        {plan && item('plan', ico('list'), `${plan.step ?? plan.done}/${plan.total}`, planLine(plan), plan.current ? [plan.current] : [])}
        {now.agentCount > 0 && item('agents', ico('agents'), now.agentCount, `${now.agentCount} ${now.agentCount === 1 ? 'agent' : 'agents'} running`, more(now.agents.map((a) => `${agentLabel(a.name)}: ${a.doing}`)))}
        {changes && counted
          ? item('changes', <span className="dr-n df-add">+{short(changes.added)}</span>, <span className="df-del">{'\u2212'}{short(changes.removed)}</span>, `${files(changes.files)} changed`, [`${changes.added} lines added, ${changes.removed} removed`])
          : (changes || outside.length > 0) && item('changes', ico('file'), changes?.files ?? outside.length, `${files(changes?.files ?? outside.length)} changed${changes ? '' : ' outside the project'}`)}
        {now.servers.length > 0 && item('servers', ico('server'), now.servers.length - crashed || crashed, `Servers: ${serverWords(now.servers)}`, more(now.servers.map((x) => `${x.name} :${x.port}${x.state === 'crashed' ? ' crashed' : ''}`)), crashed ? 'bad' : '')}
        {display !== 'off' && ctx !== undefined && item('usage', <Ring pct={ctx} />, `${ctx}%`, 'Context', [`${ctx}% used`], meterTone(ctx, 'context').trim())}
      </div>
      {menu && <DetailsMenu at={menu} onClose={() => setMenu(undefined)} onRail={() => onExpand()} />}
    </aside>
  );
});
