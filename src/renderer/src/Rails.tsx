import React, { useEffect, useState } from 'react';
import { Hover } from './Hover';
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
 * Details collapsed (`DetailsRail`), the menu both forms share, and the check they both read
 * (docs/systems/sessions-and-panes.md). The session strip and its preview card: SessionRail.tsx.
 */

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
 * nothing to show is absent. The first counts everything in Needs you.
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
  const { now, settled } = useNow(s, me);
  const chk = useLaneCheck(s, me);
  const { plan, changes } = now;
  const checkFailed = chk.last && !chk.last.ok && !chk.checking ? chk.last : undefined;
  const needs = [
    ...(s.pending ? [askWords(s.pending)] : []),
    ...(s.waiting > 0 ? [`${s.waiting} more waiting`] : []),
    ...s.trust.map((t) => `Hidden characters in ${t.file.split(/[\\/]/).pop()}`),
    ...now.crashed.map((x) => `${x.name} crashed`),
    ...(checkFailed ? [`Check failed ${ago(checkFailed.at)}`] : []),
  ];
  const needsN = (s.pending ? 1 + s.waiting : 0) + s.trust.length + now.crashed.length + (checkFailed ? 1 : 0);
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
        {needsN > 0 && item('needs', ico(s.pending ? 'ask' : 'warn'), needsN, 'Needs you', more(needs), s.pending || s.trust.length ? 'need' : 'bad')}
        {plan && item('plan', ico('list'), `${plan.step ?? plan.done}/${plan.total}`, planLine(plan), plan.current ? [plan.current] : [])}
        {now.agentCount > 0 && item('agents', ico('agents'), now.agentCount, `${now.agentCount} ${now.agentCount === 1 ? 'agent' : 'agents'} running`, more(now.agents.map((a) => a.task || agentLabel(a.name))))}
        {changes && (changes.unmeasured < changes.files
          ? item('changes', <span className="dr-n df-add">+{short(changes.added)}</span>, <span className="df-del">{'\u2212'}{short(changes.removed)}</span>, `${files(changes.files)} changed`, [`${changes.added} lines added, ${changes.removed} removed`, ...(settled && changes.unmeasured ? [`${changes.unmeasured} not measured`] : [])])
          : item('changes', ico('file'), changes.files, `${files(changes.files)} changed`, settled ? ['Lines not measured'] : []))}
        {now.servers.length > 0 && item('servers', ico('server'), now.servers.length, `Servers: ${serverWords(now.servers)}`, more(now.servers.map((x) => `${x.name} :${x.port}`)))}
        {display !== 'off' && ctx !== undefined && item('usage', <Ring pct={ctx} />, <>{ctx}%<span className="dr-cap">Ctx</span></>, 'Context', [`${ctx}% used`], meterTone(ctx, 'context').trim())}
      </div>
      {menu && <DetailsMenu at={menu} onClose={() => setMenu(undefined)} onRail={() => onExpand()} />}
    </aside>
  );
});

/** The Council is no session's: only the way back to its Details. */
export function CouncilRail({ onExpand }: { onExpand: () => void }) {
  return (
    <aside className="details-rail" aria-label="Council details">
      <DetailsToggle open={false} onClick={onExpand} />
    </aside>
  );
}
