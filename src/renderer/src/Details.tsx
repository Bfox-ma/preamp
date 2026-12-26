import { GhAvatar, GhTag, GithubGroup, ghFor, ghKey } from './GitHub';
import { RackMenu } from './RackMenu';
import { openContext } from './Context';
import { whenText } from '../../core/cron';
import React, { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { Ico, type IconName } from './icons';
import { focusSession, motion, openConversation, useAnswerGuard } from './instant';
import { openAgentIn, useTick, useViewingAgent } from './Agents';
import { askWords, detailsNext, detailsPress, DetailsToggle, NowBlock, REVEAL_EVENT, RunTime, SHOT_OPEN, slideIn, useNow } from './DetailsNow';
import { detailsRuns, openRunIn, WorkflowSection } from './Workflow';
import { engineModes } from './Composer';
import { ServerKeys, ServerLog } from './Servers';
import { effectiveEffort, resumeCommand } from './Commands';
import type { LanesWire, SessionSummary, WireState } from '../../main/index';
import { agentLabel, engineLabel } from '../../core/tools';
const engineName = (e?: string) => engineLabel(e ?? 'claude');
import { DetailsMenu, UNIT_NAME, useLaneCheck } from './Rails';
import { Suggest } from './Suggest';
import { toggleDetailsFold, useDetailsRack } from './viewPrefs';
import { DETAILS_UNITS, IN_NOW, type DetailsUnit } from '../../core/viewprefs';
import { openChangeIn, OPINION_EVENT, TASK_EVENT, openMcpIn, tilde, modelLabel, ago, leftOf, noProject, resetsPhrase, repoOf, runInTerm, COMMIT_PROMPT, compactRuleOf, compactSession, FOLLOW_NOTE } from './common';
import { RENAME_EVENT, Swatch } from './SessionList';
import { rowText } from '../../core/rowname';
import { limitAccounts, type Limits } from './Accounts';
import { FilesUnit, LimitsUnit, NotesUnit, OutlineUnit, useGitInfo, useScripts } from './DetailsUnits';
import { treeWords } from '../../core/gitinfo';
import { userTurnsOf } from '../../core/turns';
import { TeamUnit } from './Team';

/*
 * The Details column (docs/systems/sessions-and-panes.md, ADR 0020 and 0044): the session's name and branch, the Now block
 * (DetailsNow.tsx), then the rack of units (`Details`, `DfRow`, `DF_ICON` / `DfIcon`, `UnitHead`; more units in
 * DetailsUnits.tsx), and the follow line and auto-continue note the pane shows too (`FollowLine`, `AutoContinue`).
 */

const openTaskIn = (laneId: string, taskId: string) => window.dispatchEvent(new CustomEvent(TASK_EVENT, { detail: { laneId, taskId } }));

// ---------------------------------------------------------------- details

/** '5h resets in 2h · week resets Thu': only windows whose reset is still ahead. */
const resetsLine = (lim?: Limits) => {
  const ahead = (w?: Limits[string]) => (w?.resetsAt && w.resetsAt * 1000 > Date.now() ? w.resetsAt : 0);
  const f = ahead(lim?.five_hour);
  const w = ahead(lim?.seven_day);
  return [f && `5h ${resetsPhrase(f)}`, w && `week ${resetsPhrase(w)}`].filter(Boolean).join(' · ');
};
/** The Accounts row's limits, short enough for 240px: '5h 2h · wk Thu' (resetsLine() is the title). */
const resetsShort = (lim?: Limits) => {
  const ahead = (w?: Limits[string]) => (w?.resetsAt && w.resetsAt * 1000 > Date.now() ? w.resetsAt : 0);
  const when = (sec: number) => (sec * 1000 - Date.now() >= 86_400_000 ? new Date(sec * 1000).toLocaleDateString([], { weekday: 'short' }) : leftOf(sec));
  const f = ahead(lim?.five_hour);
  const w = ahead(lim?.seven_day);
  return [f && `5h ${when(f)}`, w && `wk ${when(w)}`].filter(Boolean).join(' · ');
};
const CONV_BUSY = 'Wait for the turn to finish';

/** 'Copy resume command': the terminal line that carries this conversation on in Claude Code. */
function CopyResume({ cmd, title, className = 'link rs-copy-insp', short, icon }: { cmd: string; title: string; className?: string; short?: boolean; icon?: boolean }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(false), 1500);
    return () => clearTimeout(t);
  }, [done]);
  return (
    <button className={className} title={title} aria-label={icon ? (done ? 'Copied' : 'Copy resume command') : undefined} onClick={() => navigator.clipboard.writeText(cmd).then(() => setDone(true), () => {})}>
      {icon ? <DfIcon n={done ? 'check' : 'copy'} cls="" /> : done ? 'Copied' : short ? 'Copy resume' : 'Copy resume command'}
    </button>
  );
}

export const followWhere = (src: 'terminal' | 'app') => (src === 'terminal' ? 'the terminal' : 'another session');

/**
 * Live follow: the line that replaces the prompt while another process (the terminal) writes this
 * conversation. Continue here forks it into this session; Copy resume command goes back to the terminal.
 */
export function FollowLine({ s, active }: { s: WireState; active: boolean }) {
  const f = s.follow!;
  const btn = useRef<HTMLButtonElement>(null);
  // No prompt to type in: the pane's focus lands on Continue here, so Enter takes it over.
  useEffect(() => {
    if (active && !document.activeElement?.closest('input, textarea, [contenteditable]')) btn.current?.focus({ preventScroll: true });
  }, [active]);
  const where = followWhere(f.source);
  return (
    <div className="follow-line" role="status" aria-label={f.idle ? `Idle in ${where}` : `Live in ${where}, following`}>
      <span className={`follow-dot${f.idle ? ' follow-idle' : s.busy ? ' follow-busy' : ''}`} aria-hidden="true" />
      <span className="follow-text ellipsis">{f.idle ? `Idle in ${where}` : `Live in ${where}`} · following</span>
      <span className="grow" />
      <button ref={btn} className="follow-continue" title="Fork it into this session and type here; the conversation in the terminal is left as it is" onClick={() => window.quill.continueHere(s.laneId)}>
        Continue here <span className="follow-key">enter</span>
      </button>
      {s.sessionId && <CopyResume className="link follow-copy" cmd={resumeCommand(s.cwd, s.sessionId)} title={`${resumeCommand(s.cwd, s.sessionId)}\nPaste in a terminal to go back to it there.`} />}
    </div>
  );
}

/** After a usage limit, the CLI's line under it: the turn continues by itself at the reset. */
export function AutoContinue({ at }: { at: number }) {
  const when = new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return <div className="ac-line dim">Continuing automatically at {when} · Esc to cancel</div>;
}

/**
 * A workflow run's compact phase / agent tree, under the Work rows, only while a run is live (or,
 * once it ended, until your next prompt).
 */
function DetailsWorkflow({ s }: { s: WireState }) {
  const runs = detailsRuns(s.workflows, !!s.follow, s.startedAt);
  // A followed session's ended run leaves after 30s: re-check while one is shown.
  useTick(!!s.follow && runs.some((r) => r.status !== 'running'));
  return <WorkflowSection runs={runs} onRun={(runId) => openRunIn(s.laneId, runId)} onAgent={(agentId) => openAgentIn(s.laneId, agentId)} />;
}

/** Open a memory file in its session's preview column (Details' Edit memory rows): never an outside editor. */
export const MEMORY_EVENT = 'quill:open-memory';
const openMemoryIn = (laneId: string, path: string) => window.dispatchEvent(new CustomEvent(MEMORY_EVENT, { detail: { laneId, path } }));

const MODE_PICK: [string, string][] = [
  ['default', 'default'],
  ['acceptEdits', 'accept edits'],
  ['plan', 'plan'],
  ['auto', 'auto'],
  ['bypassPermissions', 'bypass permissions'],
];
const EFFORT_ORDER = ['low', 'medium', 'high', 'xhigh', 'max'];

/** Details row icons: the Details names for the shared set (icons.tsx). */
const DF_ICON: Record<string, IconName> = {
  model: 'model', effort: 'effort', mode: 'mode', fast: 'fast', thinking: 'thinking', compact: 'compact',
  clear: 'close', open: 'open', run: 'run', server: 'server', file: 'file', tasks: 'list', plug: 'plug', memory: 'memory',
  chat: 'chat', clock: 'clock', usage: 'usage', stash: 'stash', warn: 'warn', copy: 'copy', rename: 'rename', check: 'check', branch: 'branch',
};
const DfIcon = ({ n, cls = 'df-ic' }: { n: string; cls?: string }) => <Ico n={DF_ICON[n]} className={cls || undefined} />;

/** One Details row: a command with its current value or key hint. Sub-rows (parent) list under an open group. */
type DfRow = {
  id: string;
  sec: 'wait' | DetailsUnit;
  icon?: string;
  label: React.ReactNode;
  value?: React.ReactNode;
  /** A key cap or slash command ('Shift Tab', '/compact'). */
  hint?: string;
  /** By mouse with its event; from the list's keys without. */
  run?: (e?: React.MouseEvent) => void;
  /** Left / Right on the row (effort). */
  step?: (d: number) => void;
  disabled?: boolean;
  title?: string;
  tone?: 'need' | 'warn' | 'bad';
  parent?: string;
  /** This group is open (its sub-rows show). */
  open?: boolean;
  /** The current choice in an open list. */
  on?: boolean;
  mono?: boolean;
  /** Drawn instead of a row: an open server's log and keys under its row. */
  block?: React.ReactNode;
  /** A second button on the row (Copy, Stop). */
  extra?: DfExtra | DfExtra[];
};
type DfExtra = { label: string; title: string; onClick: () => void; tone?: 'bad' };
const SCRIPTS_CAP = 8;
type LampTone = 'working' | 'waiting' | 'done' | 'error' | 'warn' | 'off';
/** A unit's head: its name, and while folded its state and readout (open, the rows say them). The whole bar folds and unfolds it. */
function UnitHead({ id, folded, lamp = 'off', read }: { id: DetailsUnit; folded: boolean; lamp?: LampTone; read?: React.ReactNode }) {
  const name = UNIT_NAME[id];
  return (
    <button className="df-lbl" aria-expanded={!folded} title={folded ? `Open ${name}` : `Fold ${name} to one line`} onClick={() => toggleDetailsFold(id)}>
      <span className="hf-label">{name}</span>
      {folded && lamp !== 'off' && <span className={`hf-lamp ${lamp}`} aria-hidden="true" />}
      <span className="hf-rule" />
      {folded && read !== undefined && read !== '' && <span className="df-lbl-v" title={typeof read === 'string' ? read : undefined}>{read}</span>}
      <Ico n={folded ? 'chevron-right' : 'chevron-down'} size={11} />
    </button>
  );
}
/**
 * Details (Ctrl I): the home for what the CLI makes you run a command to see or change. The Now block, then the units in
 * your order (core/viewprefs.ts, DetailsMenu), each with what the block does not already say; one with nothing to show
 * hides. Up / Down move between rows, Enter runs; a followed session is read-only.
 *
 * Memoised: App passes the focused session's state without its transcript, a slim L (this session's summary, limits,
 * accounts, its project) and stable callbacks.
 */
export const Details = React.memo(function Details({ s, L, onAccounts, onCollapse, onBeside, onSplit, onOpenFile, onMentionFile }: {
  /** The Files unit, as the rail's tree: open beside the chat, or put the path in the prompt. */
  onOpenFile: (rel: string) => void;
  onMentionFile: (rel: string) => void;
  /** Show the next session beside this one; left out while every pane is taken. */
  onSplit?: () => void;
  /** Show another session beside this one (a worker's Split). */
  onBeside: (id: string) => void;
  s: WireState;
  L: LanesWire;
  /** Left out while Details is compact: there is no collapsed form to go to. */
  onCollapse?: () => void;
  onAccounts: () => void;
}) {
  const rack = useDetailsRack();
  const [rackMenu, setRackMenu] = useState<{ x: number; y: number }>();
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [allSessions, setAllSessions] = useState(false);
  const [memory, setMemory] = useState<{ path: string; label: string }[]>([]);
  /** The server row opened in place (its log and keys show under it). */
  const [srvOpen, setSrvOpen] = useState(SHOT_OPEN ? 'demo-atlas-api' : undefined);
  const [open, setOpen] = useState<string | undefined>();
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    window.quill.listSessions().then(setSessions, () => setSessions([]));
  }, [s.laneId, s.cwd, s.busy]);
  useEffect(() => {
    window.quill.sessionInfo(s.laneId).then((i) => setMemory(i?.memory ?? []), () => setMemory([]));
  }, [s.laneId, s.cwd]);
  /** A Now section, a unit or a row to go to. Kept until it is drawn, as a failed check is known only after the column
   *  mounts; another reveal, a collapse or another session drops it. */
  const wanted = useRef<{ group: string; focus?: boolean; laneId: string }>(undefined);
  const laneNow = useRef(s.laneId);
  laneNow.current = s.laneId;
  const [, retry] = useReducer((n: number) => n + 1, 0);
  const reveal = (group: string, focus?: boolean) => {
    wanted.current = { group, focus, laneId: laneNow.current };
    retry();
  };
  useEffect(() => {
    const go = () => {
      const { group, focus } = detailsNext;
      if (!group) return;
      detailsNext.group = undefined;
      detailsNext.focus = false;
      reveal(group, focus);
    };
    go();
    window.addEventListener(REVEAL_EVENT, go);
    return () => window.removeEventListener(REVEAL_EVENT, go);
  }, []);
  const lit = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(lit.current), []);
  useEffect(() => {
    const w = wanted.current;
    if (!w) return;
    if (w.laneId !== s.laneId) return void (wanted.current = undefined);
    const unit = DETAILS_UNITS.find((u) => u === w.group) ?? rows.find((r) => r.id === w.group)?.sec;
    // Unfolding draws again, and this runs again.
    if (unit && unit !== 'wait' && rack.folds.includes(unit)) return toggleDetailsFold(unit);
    const el = list.current?.querySelector<HTMLElement>(`[data-now="${w.group}"], [data-drow="${w.group}"], [data-unit="${w.group}"]`);
    if (!el) return;
    wanted.current = undefined;
    el.scrollIntoView({ block: 'nearest' });
    clearTimeout(lit.current);
    list.current?.querySelector('.now-lit')?.classList.remove('now-lit');
    el.classList.add('now-lit');
    lit.current = setTimeout(() => {
      const { backgroundColor } = getComputedStyle(el);
      el.classList.remove('now-lit');
      const how = motion('--fade-t', '--ease-out');
      if (how) el.animate([{ backgroundColor, offset: 0 }], how);
    }, 700);
    // The keyboard may have moved on while this waited.
    const held = document.activeElement;
    if (w.focus && (!held || held === document.body || held.closest('.df-tab'))) (el.matches('button:not(:disabled)') ? el : el.querySelector<HTMLElement>('button:not(:disabled)'))?.focus({ preventScroll: true });
  });
  // Another session: its own lists start closed.
  const shownLane = useRef(s.laneId);
  useEffect(() => {
    if (shownLane.current === s.laneId) return;
    shownLane.current = s.laneId;
    setOpen(undefined);
    setAllSessions(false);
  }, [s.laneId]);

  const me = L.lanes.find((l) => l.id === s.laneId);
  const name = me?.name || 'This session';
  const data = useNow(s, me);
  const { edited } = data;
  const viewingAgent = useViewingAgent(s.laneId);
  const talkAgent = viewingAgent ? s.agents.find((x) => x.id === viewingAgent) : undefined;
  const shells = s.tasks.filter((t) => t.status === 'running');
  const follow = !!s.follow;
  const idle = !s.busy && !follow;
  const { check, last, checking, note: checkNote, run: runCheck } = useLaneCheck(s, me);
  const project = L.userProjects?.find((p) => p.id === me?.projectId);
  const toggle = (id: string) => setOpen((v) => (v === id ? undefined : id));
  const shows = (u: DetailsUnit) => !rack.hidden.includes(u);
  const isOpen = (u: DetailsUnit) => shows(u) && !rack.folds.includes(u);
  const blank = noProject(s.root);
  const git = useGitInfo(s, edited.length, shows('git'));
  const scripts = useScripts(s, shows('scripts') && !blank);
  const turns = useMemo(() => (shows('outline') ? userTurnsOf(s.entries) : []), [s.entries, rack.hidden]);
  /** The commit whose hash was just copied. */
  const [copiedHash, setCopiedHash] = useState<string>();
  useEffect(() => {
    if (!copiedHash) return;
    const t = setTimeout(() => setCopiedHash(undefined), 1400);
    return () => clearTimeout(t);
  }, [copiedHash]);
  // Session controls.
  const models = s.models?.length ? s.models : undefined;
  const modelValue = s.modelChoice || 'default';
  const curModel = models?.find((m) => m.value === modelValue);
  const levels = curModel?.levels?.length ? curModel.levels : (s.effortLevels ?? EFFORT_ORDER);
  const effort = effectiveEffort(s) ?? 'auto';
  const effortSteps = ['auto', ...levels];
  const setEffortTo = (next: string) => next !== effort && window.quill.setEffort(s.laneId, next === 'auto' ? 'default' : next);
  const stepEffort = (d: number) => {
    const i = Math.max(0, effortSteps.indexOf(effort));
    setEffortTo(effortSteps[Math.min(effortSteps.length - 1, Math.max(0, i + d))]);
  };
  const noEffort = !!curModel && !curModel.effort && !s.effortLevels;
  const lim = L.limitsByAccount[s.accountId];
  const compact = compactRuleOf(me);
  const compactGuard = useAnswerGuard(s.laneId, !compact.off);
  const multi = L.accounts.length > 1;
  const runs = detailsRuns(s.workflows, follow, s.startedAt);
  const busyNote = 'Wait for the turn to finish';
  const folder = blank ? 'No project' : s.cwd.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || s.cwd;

  const rows: DfRow[] = [];
  // Waiting on you: the ask (a click puts focus on its box) and hidden characters to look at.
  if (s.pending) {
    const p = s.pending;
    const words = askWords(p);
    rows.push({
      id: 'ask',
      sec: 'wait',
      tone: 'need',
      label: <>{words}{p.agent && <span className="dim"> · {agentLabel(p.agent)}</span>}</>,
      value: s.waiting > 0 ? `+${s.waiting}` : undefined,
      title: follow ? FOLLOW_NOTE : `${p.summary || words}\nGo to the question`,
      disabled: follow,
      run: () => {
        focusSession(s.laneId);
        requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-pane="${s.laneId}"] .pcard`)?.focus());
      },
    });
  }
  for (const t of s.trust) {
    const file = t.file.replace(/\\/g, '/');
    rows.push({
      id: `trust:${t.file}`,
      sec: 'wait',
      icon: 'warn',
      tone: 'warn',
      label: <>Hidden characters <span className="dim">{file.split('/').pop()}</span></>,
      value: t.count,
      title: `${tilde(t.file, s.home)}\nInvisible characters can carry instructions you can't read. Remove them unless you put them there.`,
      run: () => window.quill.openTrustFile(s.laneId, t.file),
    });
  }

  // A crash is said here only; a failed check in its own unit too.
  for (const x of data.now.crashed) {
    const on = srvOpen === x.id;
    rows.push({
      id: `down:${x.id}`,
      sec: 'wait',
      icon: 'server',
      tone: 'bad',
      label: `${x.name} crashed`,
      value: `exit ${me?.crashed?.find((c) => c.server === x.id)?.code}`,
      title: `${x.name} on :${x.port}\n${on ? 'Hide' : 'Show'} its output, Restart, Dismiss`,
      open: on,
      run: () => setSrvOpen(on ? undefined : x.id),
    });
    if (on)
      rows.push({ id: `srv:${x.id}`, sec: 'wait', label: '', block: <div className="srv-open in-df" ref={slideIn}><ServerLog id={x.id} live={false} /><ServerKeys laneId={s.laneId} id={x.id} url={`http://localhost:${x.port}`} exited /></div> });
  }
  const checkSec = shows('scripts') ? 'scripts' : 'work';
  if (check.cmd && last && !last.ok && !checking)
    rows.push({
      id: 'check-failed',
      sec: 'wait',
      icon: 'warn',
      tone: 'bad',
      label: 'Check failed',
      value: ago(last.at),
      title: checkNote,
      run: shows(checkSec) ? () => reveal('check') : runCheck,
      extra: { label: 'Run', title: `Run ${check.cmd} again`, onClick: runCheck },
    });

  // Session: each control's current value; activating it changes it here.
  // On the default choice, say the model it is (Opus 5.5), not the picker's 'Default (recommended)'.
  const modelName =
    modelValue === 'default'
      ? s.model && s.model !== 'default'
        ? modelLabel(s.model)
        : curModel?.resolved
          ? modelLabel(curModel.resolved)
          : 'Default model'
      : curModel?.label ?? (modelLabel(s.model) || modelValue);
  // Jobs the session scheduled with Claude Code (CronCreate, ScheduleWakeup, /loop): when each wakes it, and Cancel.
  for (const c of me?.crons ?? []) {
    rows.push({
      id: `cron-${c.id}`,
      sec: 'session',
      icon: 'clock',
      label: c.next ? `Wakes ${whenText(c.next)}` : `Scheduled (${c.schedule})`,
      value: c.recurring ? 'repeats' : 'once',
      title: `${c.recurring ? 'Repeats' : 'Runs once'} (${c.schedule}): ${c.prompt}`,
      tone: 'warn',
      extra: { label: 'Cancel', title: 'Ask the session to cancel this job (CronDelete)', tone: 'bad', onClick: () => window.quill.send(s.laneId, `Cancel the scheduled job ${c.id} with CronDelete, then confirm in one line.`, true) },
    });
  }
  rows.push({
    id: 'model',
    sec: 'session',
    icon: 'model',
    label: 'Model',
    value: <>{modelName}{models && !follow ? (open === 'model' ? ' ⌄' : ' ›') : ''}</>,
    title: follow ? FOLLOW_NOTE : '/model (Alt+P)',
    disabled: follow || !models,
    open: open === 'model',
    run: () => toggle('model'),
  });
  for (const m of models ?? [])
    rows.push({
      id: `model:${m.value}`,
      parent: 'model',
      sec: 'session',
      label: m.label,
      title: m.description,
      on: m.value === modelValue,
      disabled: follow,
      run: () => {
        if (m.value !== modelValue) window.quill.setModel(s.laneId, m.value);
        setOpen(undefined);
      },
    });
  rows.push({
    id: 'effort',
    sec: 'session',
    icon: 'effort',
    // Antigravity calls it the thinking level (its thought_level option); same control.
    label: s.engine === 'antigravity' ? 'Thinking level' : 'Effort',
    value: noEffort ? 'not supported' : (
      <span className="df-step">
        <span className={`df-step-b${follow || effort === 'auto' ? ' off' : ''}`} aria-hidden="true" onClick={(e) => (e.stopPropagation(), !follow && stepEffort(-1))}>{'‹'}</span>
        <span className="df-effort">{effort}</span>
        <span className={`df-step-b${follow || effort === levels[levels.length - 1] ? ' off' : ''}`} aria-hidden="true" onClick={(e) => (e.stopPropagation(), !follow && stepEffort(1))}>{'›'}</span>
      </span>
    ),
    title: follow ? FOLLOW_NOTE : `/effort: Enter steps up and wraps, Left / Right step (Shift+Up / Shift+Down in the prompt)${s.effort === 'default' && effort !== 'auto' ? '\nFrom your Claude Code settings' : ''}`,
    disabled: follow || noEffort,
    run: () => setEffortTo(effortSteps[(Math.max(0, effortSteps.indexOf(effort)) + 1) % effortSteps.length]),
    step: stepEffort,
  });
  // A Codex or Antigravity session: its own modes, in its words and order (ADR 0028).
  const codex = s.engine === 'codex';
  const agentModes = engineModes(s.engine);
  const pick: [string, string][] = agentModes ? Object.entries(agentModes).map(([v, [w]]) => [v, w.toLowerCase()]) : MODE_PICK;
  const modes = pick.filter(([v]) => v !== 'bypassPermissions' || s.canBypass || s.mode === v);
  const modeWord = pick.find(([v]) => v === s.mode)?.[1] ?? s.mode;
  rows.push({
    id: 'mode',
    sec: 'session',
    icon: 'mode',
    label: 'Mode',
    value: <span className={`df-mode mode-${s.mode}`}>{modeWord}</span>,
    hint: 'Shift Tab',
    title: follow ? FOLLOW_NOTE : agentModes ? `${agentModes[s.mode]?.[1] ?? 'Permission mode'} (Shift+Tab in the prompt)` : 'Permission mode (Shift+Tab in the prompt)',
    disabled: follow,
    open: open === 'mode',
    run: () => toggle('mode'),
  });
  for (const [v, word] of modes)
    rows.push({
      id: `mode:${v}`,
      parent: 'mode',
      sec: 'session',
      label: <span className={`df-mode mode-${v}`}>{word}</span>,
      on: v === s.mode,
      disabled: follow,
      run: () => {
        if (v !== s.mode) window.quill.setMode(s.laneId, v);
        setOpen(undefined);
      },
    });
  // Fast mode and the thinking switch are Claude Code's; another agent's speed is its model, its thinking the effort row.
  if (!s.engine) rows.push({
    id: 'fast',
    sec: 'session',
    icon: 'fast',
    label: 'Fast mode',
    value: <span className={`df-onoff${s.fast ? ' df-on' : ''}`}>{s.fast ? 'on' : 'off'}<span className={`hf-lamp ${s.fast ? 'lit' : 'off'}`} /></span>,
    title: follow ? FOLLOW_NOTE : idle ? '/fast (Alt+O)' : busyNote,
    disabled: !idle,
    run: () => window.quill.send(s.laneId, '/fast'),
  });
  if (!s.engine) rows.push({
    id: 'thinking',
    sec: 'session',
    icon: 'thinking',
    label: 'Thinking',
    value: <span className={`df-onoff${s.thinking !== false ? ' df-on' : ''}`}>{s.thinking !== false ? 'on' : 'off'}<span className={`hf-lamp ${s.thinking !== false ? 'lit' : 'off'}`} /></span>,
    title: follow ? FOLLOW_NOTE : 'Thinking (Alt+T)',
    disabled: follow,
    run: () => window.quill.setThinking(s.laneId, s.thinking === false),
  });

  // Verify before done (the Session menu's too): the check after every turn that edits files.
  rows.push({
    id: 'verify',
    sec: 'session',
    label: 'Verify',
    value: <span className={`df-onoff${me?.verify ? ' df-on' : ''}`}>{me?.verify === 'running' ? 'running' : me?.verify ? 'on' : 'off'}<span className={`hf-lamp ${me?.verify ? 'lit' : 'off'}`} /></span>,
    title: follow ? FOLLOW_NOTE : "Verify before done: after each turn that edits files, run the project's check; a failure goes back to the agent, up to 3 times",
    disabled: follow,
    run: () => window.quill.setVerify(s.laneId, !me?.verify),
  });

  // The two commands that change the context: keys under Usage, or rows under Session while that is off.
  const contextKeys: DfRow[] = [];
  contextKeys.push({
    id: 'compact',
    sec: 'session',
    icon: 'compact',
    label: compact.label,
    hint: compact.running ? undefined : '/compact',
    title: compact.title,
    disabled: compact.off,
    run: (e) => (e ? compactGuard.may(e) : compactGuard.ready()) && compactSession(s.laneId),
  });
  contextKeys.push({
    id: 'clear',
    sec: 'session',
    icon: 'clear',
    label: 'Clear',
    hint: '/clear',
    title: follow ? FOLLOW_NOTE : idle ? '/clear: start fresh (this conversation stays in the list)' : busyNote,
    disabled: !idle,
    run: () => window.quill.send(s.laneId, '/clear'),
  });

  if (rack.display === 'off') rows.push(...contextKeys);

  // Work: what the Now block leaves out. A server that ended without crashing keeps its output, Restart and Dismiss here.
  for (const c of me?.crashed ?? []) {
    if (data.now.crashed.some((x) => x.id === c.server)) continue;
    const on = srvOpen === c.server;
    rows.push({
      id: `ended:${c.server}`,
      sec: 'work',
      icon: 'server',
      label: c.name,
      mono: true,
      value: <>ended {on ? '⌄' : '›'}</>,
      title: `${c.name} exited with code ${c.code ?? '?'}\nShow its output, Restart`,
      open: on,
      run: () => setSrvOpen(on ? undefined : c.server),
    });
    if (on)
      rows.push({ id: `srv:${c.server}`, sec: 'work', label: '', block: <div className="srv-open in-df"><ServerLog id={c.server} live={false} /><ServerKeys laneId={s.laneId} id={c.server} url={`http://localhost:${c.port}`} exited /></div> });
  }
  for (const t of shells)
    rows.push({
      id: `shell:${t.id}`,
      sec: 'work',
      icon: 'run',
      mono: true,
      label: t.description || t.command,
      value: <RunTime from={t.startedAt} />,
      title: `${t.command ?? t.description}\nOpen its output`,
      run: () => openTaskIn(s.laneId, t.id),
      extra: !follow ? { label: 'Stop', title: 'Stop this command', tone: 'bad', onClick: () => void window.quill.stopTask(s.laneId, t.id) } : undefined,
    });
  // Review with another agent what is not committed; a worktree with commits reviews its whole branch below instead.
  const wt = s.worktree;
  const branchReview = !!wt?.ahead && !wt.merged;
  const canReview = edited.length > 0 && !!s.dirty;
  const reviewChanges = () => window.dispatchEvent(new CustomEvent(OPINION_EVENT, { detail: { laneId: s.laneId, changes: '' } }));
  const reviewBranch = () => window.dispatchEvent(new CustomEvent(OPINION_EVENT, { detail: { laneId: s.laneId, changes: `base ${wt!.into}` } }));
  if (canReview && !branchReview)
    rows.push({
      id: 'review',
      sec: 'work',
      icon: 'run',
      label: 'Review changes',
      value: <span className="dim">another agent ›</span>,
      title: 'Another agent (Codex, Antigravity or Claude, read-only) reviews the uncommitted changes; its findings show over the prompt',
      disabled: !idle,
      run: reviewChanges,
    });
  if (check.cmd)
    rows.push({
      id: 'check',
      sec: checkSec,
      icon: 'check',
      label: 'Check',
      value: checking ? <span className="df-on">running</span> : last ? <span className={last.ok ? 'df-pass' : 'df-fail'}>{last.ok ? `PASS ${(last.ms / 1000).toFixed(1)}s` : 'FAIL'}</span> : <span className="dim">never run</span>,
      title: checkNote,
      extra: checking ? undefined : { label: 'Run', title: `Run ${check.cmd} in this session's folder`, onClick: runCheck },
    });
  // Scripts: what the project can run, typed into the Terminal tab. The check above is not listed twice.
  const runnable = scripts.filter((x) => x.cmd !== check.cmd);
  for (const x of open === 'scripts' ? runnable : runnable.slice(0, SCRIPTS_CAP))
    rows.push({
      id: `script:${x.id}`,
      sec: 'scripts',
      icon: 'run',
      mono: true,
      label: x.name,
      value: x.body && <span className="dim">{x.body}</span>,
      title: `${x.cmd}${x.body ? `\n${x.body}` : ''}\nRun it in the Terminal tab`,
      run: () => runInTerm(s.laneId, x.cmd),
    });
  if (runnable.length > SCRIPTS_CAP)
    rows.push({ id: 'scripts-more', sec: 'scripts', label: <span className="dim">{open === 'scripts' ? 'Show fewer' : `Show all ${runnable.length}`}</span>, run: () => toggle('scripts') });

  // Git: the branch and its sync, the working tree and what to do with it, the worktree, the last commits. No push here.
  const g = git.info;
  const gitSec = shows('git') ? 'git' : 'work';
  if (g) {
    rows.push({
      id: 'git-branch',
      sec: 'git',
      icon: 'branch',
      // The branch itself is in the head.
      label: !g.upstream ? 'Local branch' : g.ahead || g.behind ? <>{g.ahead > 0 && `${g.ahead} to push`}{g.ahead > 0 && g.behind > 0 && ' \u00b7 '}{g.behind > 0 && <span className="df-warn-t">{g.behind} to pull</span>}</> : 'In sync',
      title: `${g.branch ?? 'No branch checked out'}\n${g.upstream ? `Follows ${g.upstream}: ${g.ahead} to push, ${g.behind} to pull` : 'A local branch: it follows no remote one'}`,
      extra: [
        { label: git.op === 'fetch' ? 'Fetching' : 'Fetch', title: 'git fetch: see what is new on the remote', onClick: () => git.act('fetch') },
        ...(g.behind > 0 ? [{ label: git.op === 'pull' ? 'Pulling' : 'Pull', title: `git pull --ff-only: take the ${g.behind} new ${g.behind === 1 ? 'commit' : 'commits'} (refused when the branches have parted)`, onClick: () => git.act('pull') }] : []),
      ],
    });
    const dirty = g.changed + g.untracked > 0;
    rows.push({
      id: 'git-tree',
      sec: 'git',
      icon: 'file',
      label: dirty ? <span className="df-warn-t">{treeWords(g)}</span> : <span className="dg-clean">Clean</span>,
      title: dirty ? 'Not committed yet\nOpen the Changes tab' : 'Nothing to commit\nOpen the Changes tab',
      run: () => openChangeIn(s.laneId),
    });
    const keys: { label: string; title: string; run: () => void; off?: boolean }[] = [];
    if (dirty) keys.push({ label: 'Commit', title: follow ? FOLLOW_NOTE : idle ? 'Ask this session to commit the work with a clear message' : busyNote, off: !idle || !!s.pending, run: () => window.quill.send(s.laneId, COMMIT_PROMPT) });
    if (g.changed) keys.push({ label: git.op === 'stash' ? 'Stashing' : 'Stash', title: s.busy ? busyNote : `git stash: put the ${g.changed} changed ${g.changed === 1 ? 'file' : 'files'} aside${g.untracked ? ' (untracked files stay)' : ''}`, off: s.busy, run: () => git.act('stash') });
    if (g.stashes) keys.push({ label: git.op === 'stash-pop' ? 'Popping' : `Pop (${g.stashes})`, title: s.busy ? busyNote : `git stash pop: bring back the newest stash\n${g.stash ?? ''}`, off: s.busy, run: () => git.act('stash-pop') });
    if (keys.length)
      rows.push({ id: 'git-keys', sec: 'git', label: '', block: <div className="dg-keys">{keys.map((x) => <button key={x.label} className="df-x" title={x.title} disabled={x.off || !!git.op} onClick={x.run}>{x.label}</button>)}</div> });
    if (git.note) rows.push({ id: 'git-note', sec: 'git', label: '', block: <div className={`dg-note${git.note.ok ? '' : ' bad'}`} role="status">{git.note.note}</div> });
    if (!s.worktree)
      rows.push({ id: 'git-worktree', sec: 'git', icon: 'open', label: 'New worktree', title: 'A new session in its own worktree of this repo', run: () => window.quill.newWorktreeSession(s.laneId) });
  }
  if (s.worktree) {
    const w = s.worktree;
    const idle = !s.busy && !s.pending;
    rows.push({
      id: 'worktree',
      sec: gitSec,
      icon: 'branch',
      label: 'Worktree',
      value: w.merged ? <>merged into {w.into}</> : w.ahead ? <>{w.ahead} ahead of {w.into}{w.behind ? <span className="dim"> · {w.behind} behind</span> : null}</> : <span className="dim">nothing to merge yet</span>,
      title: w.merged
        ? `${w.branch} is in ${w.into}: Enter closes the session and removes the worktree`
        : w.ahead
          ? `${w.branch}: Enter merges it into ${w.into} (${w.repo}), then closes the session and removes the worktree`
          : `${w.branch}, made from ${w.into}. Commits here can be merged into ${w.into} when the work is done.`,
      disabled: !idle || (!w.ahead && !w.merged),
      run: () => void window.quill.mergeWorktree(s.laneId),
      extra: { label: 'Discard', title: `Delete ${w.branch}, its folder and this session`, tone: 'bad', onClick: () => void window.quill.discardWorktree(s.laneId) },
    });
    // Review with another agent before Merge: the branch's commits since it left w.into, plus anything uncommitted.
    if (branchReview)
      rows.push({
        id: 'worktree-review',
        sec: gitSec,
        icon: 'run',
        label: 'Review the branch',
        value: <span className="dim">another agent ›</span>,
        title: `Another agent (Codex, Antigravity or Claude, read-only) reviews ${w.branch} against ${w.into}; its findings show over the prompt`,
        disabled: !idle,
        run: reviewBranch,
      });
  }
  // Open PR: only for a GitHub origin with an account signed in to gh; main says what it pushes and asks first.
  if (s.worktree?.ahead && !s.worktree.merged && L.github?.owners[ghKey(s.worktree.repo)] && L.github.accounts.length > 0) {
    const w = s.worktree;
    rows.push({
      id: 'worktree-pr',
      sec: gitSec,
      icon: 'run',
      label: 'Open PR',
      value: <span className="dim">push {w.branch}…</span>,
      title: `Push ${w.branch} to ${L.github.owners[ghKey(w.repo)]}'s repository on GitHub and open the new pull request page. Asks first.`,
      disabled: !!s.busy || !!s.pending,
      run: () => void window.quill.openPr(s.laneId),
    });
  }
  for (const c of g?.commits ?? [])
    rows.push({
      id: `commit:${c.hash}`,
      sec: 'git',
      label: <><span className="dg-hash">{c.hash}</span> {c.subject}</>,
      value: copiedHash === c.hash ? 'Copied' : ago(c.at * 1000).replace(' ago', '').replace('just now', 'now'),
      title: `${c.subject}\nCopy ${c.hash}`,
      run: () => void navigator.clipboard.writeText(c.hash).then(() => setCopiedHash(c.hash), () => {}),
    });
  // Coordinating (ADR 0032): who works with this session (TeamUnit, Team.tsx draws the unit).
  const mates = L.lanes.filter((x) => x.id !== s.laneId && (x.orchestratorId === s.laneId || x.id === me?.orchestratorId || me?.peers?.some((p) => p.id === x.id) || me?.watching?.some((p) => p.id === x.id)));
  // One row; the list and its actions live in the /mcp manage screen it opens (sign in, reconnect, enable, disable).
  if (s.mcp.length) {
    const ok = s.mcp.filter((m) => m.status === 'connected').length;
    const auth = s.mcp.filter((m) => m.status === 'needs-auth').length;
    const bad = s.mcp.filter((m) => m.status === 'failed').length;
    // Codex and Antigravity: what their config files name; whether it runs is theirs to know.
    const set = s.mcp.filter((m) => m.status === 'configured').length;
    rows.push({
      id: 'connectors',
      sec: 'project',
      icon: 'plug',
      label: 'Connectors',
      value: (
        <>
          {s.engine ? `${set} configured` : `${ok} connected`}
          {bad > 0 && <span className="df-del"> · {bad} failed</span>}
          {auth > 0 && <span className="dim"> · {auth} not signed in</span>} ›
        </>
      ),
      title: s.engine ? `The MCP servers in ${engineName(s.engine)}'s config (/mcp)` : 'Manage connectors (/mcp)',
      run: () => openMcpIn(s.laneId),
    });
  }
  // GitHub account per project: what this session pushes and commits as (G2); a click opens the picker.
  const myLane = L.lanes.find((x) => x.id === s.laneId);
  const ghRoot = myLane ? repoOf(myLane) : undefined;
  const gh = ghFor(L.github, ghRoot);
  if (gh.a && ghRoot) {
    const a = gh.a;
    rows.push({
      id: 'github',
      sec: 'project',
      icon: 'branch',
      label: 'GitHub',
      value: (
        <span className="gh-val">
          <GhAvatar a={a} size={16} dim={!gh.picked} />
          <span className="mono">{a.login}</span>
          <GhTag a={a} />
        </span>
      ),
      title: `${gh.picked ? 'This project pushes and commits as' : "No pick for this project: gh's active account,"} ${a.login}${a.org ? ` (${a.org})` : ''}\nClick to choose`,
      run: () => {
        const el = list.current?.querySelector<HTMLElement>('[data-drow^="github"]');
        const r = el?.getBoundingClientRect();
        setGhAt(r ? { x: r.left, y: r.bottom + 2 } : { x: 400, y: 200 });
      },
    });
  }
  if (memory.length) {
    rows.push({
      id: 'memory',
      sec: 'project',
      icon: 'memory',
      label: 'Edit memory',
      value: memory.length === 1 ? memory[0].label : <>{memory.length} files {open === 'memory' ? '⌄' : '›'}</>,
      title: memory.length === 1 ? `${memory[0].path}\nOpen it (/memory)` : 'Memory files (/memory)',
      open: open === 'memory',
      run: memory.length === 1 ? () => openMemoryIn(s.laneId, memory[0].path) : () => toggle('memory'),
    });
    if (memory.length > 1)
      for (const m of memory)
        rows.push({
          id: `mem:${m.path}`,
          parent: 'memory',
          sec: 'project',
          label: <>{m.label} <span className="dim">{tilde(m.path, s.home).replace(/\\/g, '/')}</span></>,
          title: `${m.path}\nOpen it`,
          run: () => openMemoryIn(s.laneId, m.path),
        });
  }
  if (sessions.length) {
    const convBusy = s.busy && !follow;
    rows.push({
      id: 'conversations',
      sec: 'project',
      icon: 'chat',
      label: <>Conversations <span className="dim">in {folder}</span></>,
      value: <>{sessions.length} {open === 'conversations' ? '⌄' : '›'}</>,
      open: open === 'conversations',
      run: () => toggle('conversations'),
    });
    rows.push({
      id: 'conv-new',
      parent: 'conversations',
      sec: 'project',
      label: 'New conversation',
      title: convBusy ? busyNote : 'Start fresh here; the current one stays in this list',
      disabled: convBusy,
      run: () => window.quill.newSession(s.laneId),
    });
    for (const x of allSessions ? sessions : sessions.slice(0, 5)) {
      const untitled = /^(dev|claude|untitled)$/i.test(x.title.trim());
      rows.push({
        id: `conv:${x.id}`,
        parent: 'conversations',
        sec: 'project',
        label: <span className={untitled ? 'dim' : undefined}>{untitled ? 'Untitled conversation' : x.title}</span>,
        value: ago(x.modified).replace(' ago', '').replace('just now', 'now'),
        on: x.id === s.sessionId,
        title: convBusy ? busyNote : x.title,
        disabled: convBusy,
        run: () => void (x.id !== s.sessionId && openConversation(s.laneId, x)),
      });
    }
    if (sessions.length > 5)
      rows.push({
        id: 'conv-all',
        parent: 'conversations',
        sec: 'project',
        label: <span className="dim">{allSessions ? 'Show fewer' : `Show all (${sessions.length})`}</span>,
        run: () => setAllSessions((v) => !v),
      });
  }
  // Several accounts and the Limits unit off: which windows reset when, and the way to switch.
  if (multi && !shows('limits'))
    rows.push({
      id: 'usage',
      sec: 'project',
      icon: 'usage',
      label: 'Accounts',
      value: rack.display === 'full' ? undefined : resetsShort(lim) || undefined,
      title: `${resetsLine(lim) || 'Plan limits'}\nOpen Accounts`,
      run: onAccounts,
    });

  // Quick actions (off by default): what this session can do now, as keys.
  const actions: { label: string; title: string; run: () => void; disabled?: boolean }[] = [];
  if (branchReview || canReview) actions.push({ label: 'Review', title: branchReview ? `Another agent reviews ${wt!.branch} against ${wt!.into}` : 'Another agent reviews the uncommitted changes', run: branchReview ? reviewBranch : reviewChanges, disabled: !idle });
  if (check.cmd) actions.push({ label: checking ? 'Checking' : 'Check', title: checking ? checkNote : `Run ${check.cmd}`, run: runCheck, disabled: checking });
  if (s.branch && !wt) actions.push({ label: 'Worktree', title: 'A new session in its own worktree of this repo', run: () => window.quill.newWorktreeSession(s.laneId) });
  if (onSplit) actions.push({ label: 'Split', title: 'Another session beside this one', run: onSplit });

  // An open group shows its sub-rows. Session leads with its switches and what will wake it, then the model.
  const rank = (r: DfRow) => (r.sec !== 'session' ? 0 : r.id.startsWith('cron-') ? 3 : ['verify', 'thinking', 'fast'].includes(r.id) ? ['verify', 'thinking', 'fast'].indexOf(r.id) : 4);
  const shown = rows.filter((r) => !r.parent || r.parent === open).sort((a, b) => rank(a) - rank(b));
  /** Usage has this session's account while it is on Full. */
  const allAccounts = limitAccounts(L);
  const others = allAccounts.filter((a) => a.id !== s.accountId);
  const accounts = rack.display === 'full' ? others : [...allAccounts.filter((a) => a.id === s.accountId), ...others];
  /** The parts of a unit that are not rows. Files and Outline are only made while open. */
  const own: Partial<Record<DetailsUnit, React.ReactNode>> = {
    coord: me && !follow && (!blank || mates.length > 0 || !!me.teamNote) && <TeamUnit key={s.laneId} me={me} onBeside={onBeside} />,
    notes: <NotesUnit laneId={s.laneId} sessionId={s.sessionId} project={project} />,
    actions: actions.length > 0 && <div className="df-acts-grid">{actions.map((x) => <button key={x.label} title={x.title} disabled={x.disabled} onClick={x.run}>{x.label}</button>)}</div>,
    limits: accounts.length > 0 && <LimitsUnit s={s} accounts={accounts} limits={L.limitsByAccount} canAsk={canReview && idle} />,
    files: !blank && (isOpen('files') ? <FilesUnit laneId={s.laneId} root={s.root} touched={s.touched} busy={!!s.busy} onOpen={onOpenFile} onMention={onMentionFile} /> : <i />),
    outline: turns.length > 1 && (isOpen('outline') ? <OutlineUnit laneId={s.laneId} turns={turns} /> : <i />),
  };
  const live = shells.length + runs.filter((r) => r.status === 'running').length;
  /** Each unit's lamp (state only) and its readout on the head. */
  const heads: Partial<Record<DetailsUnit, { lamp?: LampTone; read?: React.ReactNode }>> = {
    git: { read: g && ([g.ahead > 0 && `${g.ahead} to push`, g.behind > 0 && `${g.behind} to pull`, g.changed > 0 ? `${g.changed} modified` : g.untracked > 0 && `${g.untracked} untracked`].filter(Boolean).join(' \u00b7 ') || 'Clean') },
    work: { lamp: live ? 'working' : 'off', read: live ? `${live} running` : undefined },
    scripts: { lamp: checking ? 'working' : last && !last.ok ? 'error' : 'off', read: runnable.length || undefined },
    outline: { read: turns.length || undefined },
    coord: { lamp: mates.some((w) => w.status === 'waiting') ? 'waiting' : mates.some((w) => w.status === 'working') ? 'working' : 'off', read: mates.length || undefined },
    session: { lamp: me?.crons?.length ? 'warn' : 'off' },
  };
  const [ghAt, setGhAt] = useState<{ x: number; y: number } | null>(null);
  /** Up / Down between the row buttons themselves (Tab works too); Left / Right step effort. */
  const rowKey = (e: React.KeyboardEvent<HTMLElement>, r?: DfRow) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      // A folded unit's rows are there but not drawn, and focus() on one does nothing.
      const all = [...(list.current?.querySelectorAll<HTMLButtonElement>(':is(.df-row, .now-b):not(:disabled)') ?? [])].filter((x) => x.checkVisibility());
      const i = all.indexOf(e.target as HTMLButtonElement);
      const next = all[i + (e.key === 'ArrowDown' ? 1 : -1)];
      next?.focus();
      e.preventDefault();
    } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && r?.step) {
      r.step(e.key === 'ArrowRight' ? 1 : -1);
      e.preventDefault();
    }
  };

  const rowView = (r: DfRow) => r.block ? (
    <div key={r.id} className="df-line df-block">{r.block}</div>
  ) : (
    <div key={r.id} className={`df-line${r.parent ? ' sub' : ''}`}>
      <button
        data-drow={r.id}
        className={`df-row${r.tone ? ` ${r.tone}` : ''}${r.on ? ' on' : ''}${!r.run ? ' static' : ''}`}
        disabled={r.disabled || !r.run}
        aria-expanded={r.open !== undefined ? r.open : undefined}
        aria-current={r.on || undefined}
        title={r.title}
        onClick={(e) => r.run?.(e)}
        onKeyDown={(e) => rowKey(e, r)}
      >
        {r.tone === 'need' ? <span className="df-dot hf-lamp waiting" aria-hidden="true" /> : r.icon ? <DfIcon n={r.icon} /> : r.parent ? <span className="df-mark" aria-hidden="true">{r.on ? '✔' : ''}</span> : <span className="df-ic" />}
        <span className={`df-main${r.mono ? ' mono' : ''}`}>{r.label}</span>
        {r.value !== undefined && r.value !== '' && <span className="df-v">{r.value}</span>}
        {r.hint && <span className="df-k">{r.hint}</span>}
      </button>
      {(Array.isArray(r.extra) ? r.extra : r.extra ? [r.extra] : []).map((x) => (
        <button key={x.label} className={`df-x${x.tone ? ` ${x.tone}` : ''}`} title={x.title} onClick={x.onClick}>
          {x.label}
        </button>
      ))}
    </div>
  );
  const waiting = shown.filter((r) => r.sec === 'wait');
  const where = `${tilde(s.cwd, s.home).replace(/\\/g, '/')}${s.version ? `\nClaude Code ${s.version} (${s.cli === 'installed' ? 'installed' : 'bundled'})` : ''}`;

  return (
    <aside
      className="inspector wl df"
      aria-label="Session details"
      onContextMenu={(e) => {
        if (e.defaultPrevented || (e.target as HTMLElement).closest('input, textarea')) return;
        e.preventDefault();
        setRackMenu({ x: e.clientX, y: e.clientY });
      }}
    >
      {rackMenu && <DetailsMenu at={rackMenu} onClose={() => setRackMenu(undefined)} onRail={onCollapse} open />}
      {onCollapse && <DetailsToggle open onClick={onCollapse} />}
      <header className="df-head">
        <span className="df-name" title={name}>
          {me && (me.swatch || me.color) && <Swatch l={me} />}
          <span className="now-t">{rowText(name, me?.swatch)}</span>
        </span>
        <div className="df-sub">
          <span className="df-where ellipsis" title={s.branch ? `${s.branch}${s.dirty ? ', with uncommitted changes' : ''}\n${where}` : where}>
            {s.branch ?? folder}{s.dirty && <span className="df-dirty"> *</span>}
          </span>
          <div className="df-acts">
            {s.sessionId && (
              <CopyResume
                className="df-btn"
                icon
                cmd={resumeCommand(s.cwd, s.sessionId)}
                title={`Copy resume command\n${resumeCommand(s.cwd, s.sessionId)}\nPaste in a terminal to carry on there. claude -c won't pick up sessions started here.`}
              />
            )}
            <button className="df-btn" aria-label="Rename" title="Rename this session (F2)" onClick={() => window.dispatchEvent(new CustomEvent(RENAME_EVENT, { detail: s.laneId }))}>
              <DfIcon n="rename" cls="" />
            </button>
            <button
              className="df-btn"
              aria-label="Details menu"
              aria-haspopup="menu"
              title="What Details shows and in what order (also a right-click anywhere in it)"
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setRackMenu({ x: r.left, y: r.bottom + 4 });
              }}
            >
              <Ico n="menu" />
            </button>
          </div>
        </div>
      </header>
      {s.warnings.map((w) => (
        <div key={w} className="warn df-warn" title="From what the Claude process reported when it started">{w}</div>
      ))}

      {ghAt && (() => {
        const ml = L.lanes.find((x) => x.id === s.laneId);
        const root = ml ? repoOf(ml) : undefined;
        return root ? (
          <RackMenu at={ghAt} name="GitHub" label="GitHub account for this project" onClose={() => setGhAt(null)}>
            <GithubGroup gh={L.github} root={root} onPicked={() => setGhAt(null)} />
          </RackMenu>
        ) : null;
      })()}
      {talkAgent && (
        // Only while this session's pane shows an agent: where the prompt goes, and the way back.
        <div className="df-talk" title={`${talkAgent.name}: ${talkAgent.description}`}>
          <span className="df-talk-l">Typing to</span>
          <span className="df-talk-n">{talkAgent.description || agentLabel(talkAgent.name)}</span>
          <button className="df-talk-back" onClick={() => openAgentIn(s.laneId, '')}>Main chat</button>
        </div>
      )}

      <div className="df-list" ref={list} onClickCapture={() => (detailsPress.at = performance.now())} onKeyDown={(e) => (e.target as HTMLElement).matches('.now-b') && rowKey(e)}>
        <NowBlock
          s={s}
          me={me}
          data={data}
          needs={waiting.length > 0 ? waiting.map(rowView) : undefined}
          suggest={<Suggest s={s} L={L} />}
          server={srvOpen}
          onServer={setSrvOpen}
          usage={rack.display === 'off' ? undefined : { lim, slim: rack.display === 'slim', keys: contextKeys }}
        />
        {/* CSS hides it when no unit follows. */}
        <h3 className="now-l df-more">More</h3>
        {rack.order.filter((u) => !rack.hidden.includes(u) && !IN_NOW.includes(u)).map((sec) => {
          const folded = rack.folds.includes(sec);
          const mine = shown.filter((r) => r.sec === sec);
          const flow = sec === 'work' && runs.length > 0;
          const extra = own[sec];
          if (!mine.length && !flow && !extra) return null;
          return (
            <section key={sec} className={`df-sec df-sec-${sec}${folded ? ' df-folded' : ''}`} aria-label={UNIT_NAME[sec]} data-unit={sec}>
              <UnitHead id={sec} folded={folded} {...heads[sec]} />
              {extra && <div className="df-own">{extra}</div>}
              {/* Design DA: a section's rows sit in one recessed panel. */}
              {mine.length > 0 && (<div className="df-well">
              {mine.map(rowView)}
              </div>)}
              {flow && (
                <div data-drow="flow">
                  <DetailsWorkflow s={s} />
                </div>
              )}
            </section>
          );
        })}
      </div>
    </aside>
  );
});
