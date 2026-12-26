import { runInTerminal, TerminalView } from './Terminal';
import { openContext } from './Context';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { FILE_DRAG, FilePreview, flashSummary, unsavedIn, useUnsaved, type EditFlash, type TurnEdit } from './Files';
import { OpenFile, Rich } from './Rich';
import { PaneGoal } from './Goals';
import { StickyPrompt } from './TurnBar';
import { FindBar, QuotePill } from './ChatTools';
import { activeTurnAt, findInCalls, PIN_GAP, withQuote } from '../../core/turns';
import { PendingCard, TrustCard, RewindPicker } from './Prompts';
import { currentTask, markBtwUsed, panelTasks, SpinnerSub, TaskList, taskItems, taskVerb, TaskView } from './Tasks';
import { type RewindAsk } from './Rewind';
import { PaneDisplay, useDisplayScope, type DisplayId } from './Themes';
import { ChipSelect, CopyButton, Icon, Ro } from './ui';
import { AccountMark, Ico, type IconName } from './icons';
import { arrive, focusSession, useOpening, clearOpening, takesKeys, useSteady } from './instant';
import { AGENT_EVENT, AgentPanel, AgentView, panelAgents, setViewingAgent, TickPause, useTick } from './Agents';
import { RUN_EVENT, runKey, runMatches, visibleRuns, WorkflowView, type RunViewMem } from './Workflow';
import { Composer, makeDraft, type HistoryItem } from './Composer';
import type { Pulse } from './TuningDial';
import { effectiveEffort, mergeCommands, ModelPicker, runLocalCommand, type DialogReq, type ModelPick } from './Commands';
import { AddDirDialog, SHORTCUTS, CopyPicker, EFFORT_TEXT, EffortDialog, ExportDialog, HelpDialog, McpDialog, MemoryDialog, PermissionsDialog, ResumePane, SettingsDialog, TasksDialog, ThinkingDialog, HooksDialog } from './Dialogs';
import type { AgentWire, ChangeStat, LaneStatus, LaneSummary, LanesWire, ModelSuccessor, WireState, WorkflowRunWire } from '../../main/index';
import type { Entry, FooterNotice, PromptImage } from '../../core/session';
import { groupEntries, type Group } from '../../core/groups';
import { Ansi } from './Ansi';
import { useNowHeader } from './viewPrefs';
import type { OpinionBy, OpinionWhat } from '../../main/opinions';
import { REVISE_ROUNDS, verdictOf } from '../../core/orchestration';
import { CHANGE_EVENT, OPINION_EVENT, TASK_EVENT, MCP_EVENT, k, base, splitTouched, tilde, modelLabel, noProject, shortAccount, elapsed, ago, clock, nowWords, yourQueue, store, modalOpen, INITIAL_VIEW, COPIED_EVENT, COMMIT_PROMPT, JUMP_TURN_EVENT, RUN_IN_TERM_EVENT } from './common';
import { RENAME_EVENT } from './SessionList';
import { WindowMeters } from './Meters';
import { focusWord, WindowTabs } from './WindowTabs';
import { PaneCard, WaitingMark } from './PaneCard';
import { OUTSIDE, OutsideDiff, OutsideList, useOutsideChanges } from './OutsideChanges';
import { RecordColumn } from './Record';
import { bgLive } from './SessionRail';
import { ColsCtx, lastCols, ColsProbe, ToolRow, Working, NO_CAP, Transcript } from './Transcript';
import { DraftLane } from './Draft';
import { EditedFiles } from './VisualRenderers';
import { Start } from './Start';
import { withStarter } from '../../core/home';
import { SEND_EVENT } from './ChatImages';
import { engineLabel } from '../../core/tools';
import { clearComments, commentsOf, formatComments, subscribeComments, whereOf } from './diffComments';
import { followWhere, FollowLine, AutoContinue, MEMORY_EVENT } from './Details';
import { askWords } from './DetailsNow';

/** An unsent prompt on its way to the session that replaces this blank one (another folder or agent); stale after a minute. */
export type Carry = { text: string; at: number };

/** The agents by name (Second opinion, Send to). */
const AGENT_NAME: Record<OpinionBy, string> = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' };

/*
 * One session on screen (docs/systems/sessions-and-panes.md): the pane (`Pane`: header, plate with the
 * transcript and prompt area, Changes tab, preview column), its header pieces (`PaneLamp`, `PaneNow`,
 * `TabLamp`), the placeholder shown before its state arrives (`PaneShell`, `ResumingLine`), the agents dock
 * (`PaneAgents`) and hint-row pieces (`FooterNotices`, `ShortcutsPanel`). App owns layout, wiring and global keys.
 */

/** Permission modes in Claude Code's own words (sentence case where they stand alone). */
/** The mode line, as the CLI prints it (a followed session's footer). */
const MODE_LINE: Record<string, string> = {
  default: '',
  acceptEdits: '\u23F5\u23F5 accept edits on',
  plan: '\u23F8\uFE0E plan mode on',
  auto: '\u23F5\u23F5 auto mode on',
  dontAsk: "\u23F5\u23F5 don't ask on",
  bypassPermissions: '\u23F5\u23F5 bypass permissions on',
};

/** Claude has a pending Edit / Write / NotebookEdit on this file (rel to the session folder). */
function pendingOn(s: WireState, rel: string): boolean {
  const p = s.pending;
  const target = p && /^(Edit|MultiEdit|Write|NotebookEdit)$/.test(p.tool) ? (p.input.file_path ?? p.input.notebook_path) : undefined;
  if (typeof target !== 'string') return false;
  const n = (x: string) => x.replace(/\\/g, '/').replace(/\/$/, '').toLowerCase();
  return n(target) === `${n(s.root)}/${n(rel)}`;
}
/** The preview column's width beside the chat (remembered). */
const FPCOL_KEY = 'quill.previewWidth';
/** Follow edits on / off, remembered per machine (a pane's own toggle wins while the app runs). Off unless you turn it on. */
const FOLLOW_KEY = 'quill.followEdits';

/** Screenshot views that open a command's dialog on the focused session (?view=help ...). */
const DIALOG_VIEWS: Record<string, { d: DialogReq; cmd: string }> = {
  status: { d: { kind: 'settings', tab: 'Status' }, cmd: '/status' },
  config: { d: { kind: 'settings', tab: 'Config' }, cmd: '/config' },
  usage: { d: { kind: 'settings', tab: 'Usage' }, cmd: '/usage' },
  help: { d: { kind: 'help' }, cmd: '/help' },
  permissions: { d: { kind: 'permissions' }, cmd: '/permissions' },
  mcp: { d: { kind: 'mcp' }, cmd: '/mcp' },
  tasks: { d: { kind: 'tasks' }, cmd: '/tasks' },
  resume: { d: { kind: 'resume', query: '' }, cmd: '/resume' },
  effort: { d: { kind: 'effort' }, cmd: '/effort' },
  export: { d: { kind: 'export' }, cmd: '/export' },
  'add-dir': { d: { kind: 'add-dir' }, cmd: '/add-dir' },
  thinking: { d: { kind: 'thinking' }, cmd: '' },
  hooks: { d: { kind: 'hooks' }, cmd: '/hooks' },
  copy: { d: { kind: 'copy', text: 'Here is the fix:\n\n```ts\nexport const BREAKFAST_DAYS = range(0, 7);\n```\n\nand the test:\n\n```ts\nexpect(isBreakfast(sunday)).toBe(true);\n```' }, cmd: '/copy' },
};

export let initialAgentShown = false;
let initialRunShown = false;

/** Screenshots (view 'plan'): the demo's waiting prompt shown as a plan, to see the plan dialog. */
function shotPlan<T extends { tool: string; input: Record<string, unknown> }>(p: T): T {
  // ?view=ask-preview: Claude's question with option previews (the CLI's side-by-side layout, notes under the box).
  if (INITIAL_VIEW === 'ask-preview')
    return {
      ...p,
      tool: 'AskUserQuestion',
      input: {
        questions: [
          {
            question: 'Which layout should the empty state use?',
            header: 'Layout',
            multiSelect: false,
            options: [
              { label: 'Centered', description: 'Headline and button in the middle', preview: ['+------------------------+', '|                        |', '|    No texts yet        |', '|   [ Send first text ]  |', '|                        |', '+------------------------+'].join('\n') },
              { label: 'Left rail', description: 'Tips beside the list', preview: ['+--------+---------------+', '| Tips   | No texts yet  |', '| - one  |               |', '| - two  | [ Send ]      |', '+--------+---------------+'].join('\n') },
              { label: 'Plain', description: 'One line of text' },
            ],
          },
          { question: 'What tone should the copy take?', header: 'Tone', multiSelect: false, options: [{ label: 'Friendly', description: 'Warm, first person' }, { label: 'Plain', description: 'Short and neutral' }] },
        ],
      },
    };
  if (INITIAL_VIEW !== 'plan') return p;
  return {
    ...p,
    tool: 'ExitPlanMode',
    input: {
      plan: ['## Phase 2 copy', '', '1. Rewrite the empty-state headline', '2. Rename the CTA to **Send first text**', '3. Check the onboarding test still passes'].join('\n'),
      planFilePath: '~/.claude/plans/phase-2-copy.md',
    },
  };
}

/**
 * '?' in transcript mode: the CLI's key list (its 'v open in editor' is left out: the app has no external
 * editor to hand the transcript to).
 */
const TM_HELP: [string, string][] = [
  ['\u2191\u2193 j/k', 'scroll'],
  ['ctrl+u/d', 'half page'],
  ['space b', 'page'],
  ['g/G', 'top/bottom'],
  ['{/}', 'prev/next prompt'],
  ['/', 'search'],
  ['n/N', 'next/prev match'],
  ['v', 'open in editor'],
  ['ctrl+o', 'toggle transcript'],
  ['q', 'exit'],
  ['?', 'close help'],
];

/** A footer notice from Claude Code (system/notification), coloured by its role. */
function FooterNoticeText({ n }: { n: FooterNotice }) {
  const tone = n.color === 'error' ? ' foot-err' : n.color === 'warning' ? ' foot-warn' : n.color === 'success' ? ' foot-ok' : '';
  return <span className={`foot-notice${tone}`}>{n.text}</span>;
}

/** '?' on an empty prompt: the CLI's shortcuts grid (three columns, its exact words). */
function ShortcutsPanel() {
  return (
    <div className="foot-keys" aria-label="Shortcuts">
      {SHORTCUTS.map((col, i) => (
        <div key={i} className="foot-keys-col">
          {col.map((t) => (
            <div key={t}>{t}</div>
          ))}
        </div>
      ))}
    </div>
  );
}

/** Where a row begins inside the scroller, as its scrollTop counts (offsetTop would count from the wrap, bar and all). */
const topIn = (el: HTMLElement, row: HTMLElement) => row.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop;

/** Terminal's lamp: a command runs there. */
function TabLamp({ tab, me }: { tab: LaneView['tab']; me?: LaneSummary }) {
  if (tab === 'terminal' && me?.termBusy) return <span className="hf-lamp working" role="img" aria-label="A command is running" />;
  return null;
}
const TAB_LABEL: Record<LaneView['tab'], string> = { chat: 'Chat', changes: 'Changes', terminal: 'Terminal' };
const TAB_ICON: Record<LaneView['tab'], IconName> = { chat: 'chat', changes: 'file', terminal: 'shell' };
/** Names the view: a narrow window draws only its icon. */
const tabTitle = (tab: LaneView['tab'], n: number, me?: LaneSummary) => `${TAB_LABEL[tab]}${tab === 'terminal' && me?.termBusy ? ': a command is running' : ''} (Alt ${n})`;

// ---------------------------------------------------------------- one lane on screen (a pane)

/** file: the file previewed in a column beside the chat (from the rail's tree or a file link). */
export type LaneView = {
  tab: 'chat' | 'changes' | 'terminal';
  file?: string;
  change?: string;
  /** Line to show in the file preview (a file link from a reply). */
  line?: number;
  /** Follow edits (Ctrl+Shift+F): the preview column opens each file Claude edits. Unset: the remembered choice (FOLLOW_KEY), off by default. */
  followEdits?: boolean;
};
/** An absolute path relative to the session root, or undefined when it is outside. */
function relInside(path: string, root: string): string | undefined {
  const p = path.replace(/\\/g, '/');
  const r = root.replace(/\\/g, '/').replace(/\/$/, '') + '/';
  if (!/^([a-z]:)?\//i.test(p)) return p.replace(/^\.\//, '');
  return p.toLowerCase().startsWith(r.toLowerCase()) ? p.slice(r.length) : undefined;
}
/** An edit older than this when it arrives was read back from a transcript, not made just now. */
const FRESH_EDIT_MS = 15_000;
/** The Changes tab's comments waiting to be sent: how many, Send to session, Clear. */
function CommentsBar({ laneId, off, onSent }: { laneId: string; off?: string; onSent: () => void }) {
  const list = useSyncExternalStore(subscribeComments, () => commentsOf(laneId));
  if (!list.length) return null;
  const send = () => {
    if (off) return;
    onSent();
    window.quill.send(laneId, formatComments(list));
    clearComments(laneId);
  };
  return (
    <div className="chg-cmbar">
      <span className="chg-cm-n" title={list.map((c) => `${whereOf(c)}  ${c.text}`).join('\n')}>{list.length} {list.length === 1 ? 'comment' : 'comments'}</span>
      <button className="chip" aria-disabled={!!off} title={off ?? 'Send every comment to the session as one message'} onClick={send}>Send to session</button>
      <button className="chip" title="Drop these comments" onClick={() => clearComments(laneId)}>Clear</button>
    </div>
  );
}

// Deliberate: no Files tab, files live in the rail; see docs/decisions/0013-files-in-the-rail.md
export const TAB_ORDER: LaneView['tab'][] = ['chat', 'changes', 'terminal'];
export type Toast = { text: string; at: number; undo?: () => void; ms?: number };
/** What the app-wide keys need from a pane. */
export type PaneApi = {
  jumpTurn: (dir: 1 | -1) => void;
  input: () => HTMLTextAreaElement | null;
  setInput: (t: string) => void;
  toggleExpand: () => void;
  /** Ctrl+T: the CLI's task list on / off. */
  /** Esc while an agent view is open goes back to the chat (it never interrupts then). True when it did. */
  escape: () => boolean;
  /** Add @rel to the prompt (from the rail's file tree) and put the cursor there. */
  mention: (rel: string) => void;
  /** A snip for the prompt (Snip.tsx): false while the prompt is not on screen. */
  attach: (blob: Blob) => boolean;
  /** The '/' sheet to browse, or away again. False while the prompt cannot take the keyboard. */
  browse: () => boolean;
  /** Ctrl+Shift+F: follow edits on / off in this pane. */
  toggleFollowEdits: () => void;
  /** Alt+[ / Alt+]: the walkthrough's previous / next step. False when no walkthrough is open. */
  walk: (dir: 1 | -1) => boolean;
  /** The menus: run a command the app handles itself (/resume, /rewind, /help); false when it isn't one. */
  command: (text: string) => boolean;
  /** Find in transcript (Ctrl+F): the find bar over the chat, or transcript mode's own '/' search while that is on. */
  find: () => void;
  /** The View menu's checkmarks. */
  transcript: boolean;
  followEdits: boolean;
};

/** The pane header's state lamp: teal working, coral needs you, green done, rose error, grey idle (ADR 0002). */
function PaneLamp({ status }: { status: LaneStatus }) {
  const word: Record<LaneStatus, string> = { working: 'Working', waiting: 'Needs you', done: 'Finished', error: 'Stopped with an error', idle: 'Idle' };
  return <span className={`pnx-lamp hf-lamp ${status}`} role="img" aria-label={word[status]} title={word[status]} />;
}

/**
 * What the session is doing, beside the name: elapsed while working with the current step ('Update(src/x.ts)',
 * at most one change a second), 'waiting 2m' and the ask while it needs you (a click goes to the box), 'done 3m
 * ago', or the error. Its own component so the clock's tick re-renders only this.
 */
/**
 * Continue on... after a usage limit (2026-12-18): where this conversation could carry on, each with its 5-hour use.
 * A pick opens a new session on that account (another agent, usually) with the conversation so far; this one stays.
 */
const HandoffCard = React.memo(function HandoffCard({ id, h }: { id: string; h: NonNullable<LaneSummary['handoff']> }) {
  return (
    <div className="ho-card" role="group" aria-label="Continue on another account">
      <span className="ho-lamp" aria-hidden="true" />
      <span className="ho-text">
        <b>{shortAccount(h.from)}</b> hit its usage limit. Carry this conversation on:
      </span>
      <span className="ho-keys">
        {h.options.map((o) => (
          <button key={o.id} className="ho-key" onClick={() => window.quill.continueOn(id, o.id)} title={`A new session on ${o.label} with the conversation so far; this one stays`}>
            <AccountMark kind={o.id === 'codex' ? 'codex' : o.id === 'antigravity' ? 'antigravity' : 'claude'} color={o.color} size={11} />
            {shortAccount(o.label)}
            {o.pct !== undefined && <span className="ho-pct">5h {Math.round(o.pct)}%</span>}
          </button>
        ))}
        <button className="ho-key ghost" onClick={() => window.quill.dismissHandoff(id)}>
          Wait
        </button>
      </span>
    </div>
  );
});

const PaneNow = React.memo(function PaneNow({ me, pending, onOpen }: { me?: LaneSummary; pending?: WireState['pending']; onOpen: () => void }) {
  const status = me?.status ?? 'idle';
  useTick(status === 'working' || status === 'waiting');
  const working = me && status === 'working' ? nowWords(me) : '';
  const steady = useSteady(working);
  // The state word is a label; the time beside it a silver readout (state colour stays on the lamp).
  const bg = !!me && bgLive(me);
  const word = bg ? 'agents' : status === 'working' ? 'working' : status === 'waiting' ? 'waiting' : status === 'done' && me?.finishedAt ? 'done' : status === 'error' ? 'stopped' : '';
  const time = status === 'working' ? clock(me?.startedAt) : status === 'waiting' ? (me?.waitingSince ? elapsed(me.waitingSince) : '') : status === 'done' && me?.finishedAt ? ago(me.finishedAt) : '';
  const step = bg ? (me!.agents > 0 ? `Waiting on ${me!.agents} ${me!.agents === 1 ? 'agent' : 'agents'}` : `Workflow · ${me!.workflow?.phase ?? ''}`) : status === 'working' ? steady : status === 'waiting' ? (pending ? askWords(pending) : 'Waiting for you') : status === 'error' ? me?.error ?? '' : '';
  if (!word && !time && !step) return null;
  return (
    <span className={`pnx-now ${bg ? 'working bg' : status}`}>
      {word && <span className="pnx-word hf-label">{word}</span>}
      {time && <Ro className="pnx-time" text={time} />}
      {step &&
        (status === 'waiting' || status === 'error' ? (
          <button className="pnx-step" title={step} onClick={onOpen}>{step}</button>
        ) : (
          <span className="pnx-step" title={step}>{step}</span>
        ))}
    </span>
  );
});

/** A bag of callbacks with stable identities, each calling the latest render's function (for memoised children). */
function useStable<T extends Record<string, (...a: never[]) => unknown>>(fns: T): T {
  const ref = useRef(fns);
  ref.current = fns;
  return useMemo(() => {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(fns)) out[k] = (...a: never[]) => ref.current[k](...a);
    return out as T;
  }, []);
}

const NO_LANES: LaneSummary[] = [];
const NO_ROWS: ReadonlySet<string> = new Set();
const HIDDEN_PANE: React.CSSProperties = { display: 'none' };

/**
 * The agents panel under the prompt, with its own clock: finished agents, shells and runs leave it after a
 * while, so it re-checks each second while one is listed. Only this re-renders on that tick, not the pane.
 */
const PaneAgents = React.memo(function PaneAgents({ agents, tasks, workflows, turnFrom, follow, ...p }: {
  agents: AgentWire[];
  tasks: WireState['tasks'];
  workflows: WorkflowRunWire[];
  turnFrom?: number;
  follow: boolean;
  currentRun?: string;
  current?: string;
  onOpen: (id: string) => void;
  onOpenTask: (id: string) => void;
  onOpenRun: (id: string) => void;
  onMain: () => void;
  onLeave: () => void;
}) {
  const listed = panelAgents(agents, follow ? undefined : turnFrom);
  // Shells are listed in Details (Work), not under the prompt (2026-11-25).
  const listedTasks: typeof tasks = [];
  const listedRuns = visibleRuns(workflows, follow ? undefined : turnFrom);
  useTick(listed.some((a) => a.status !== 'running') || listedRuns.some((r) => r.status !== 'running'));
  if (!listed.length && !listedTasks.length && !listedRuns.length) return null;
  return <AgentPanel agents={listed} tasks={listedTasks} runs={listedRuns} {...p} />;
});

/** Claude Code's footer notices (system/notification) still within their time; ticks only while one has an end. */
function FooterNotices({ notices }: { notices?: FooterNotice[] }) {
  const live = (notices ?? []).filter((n) => !n.until || n.until > Date.now());
  useTick(live.some((n) => n.until));
  return <>{live.map((n) => <FooterNoticeText key={n.key} n={n} />)}</>;
}

/**
 * The spinner's sub-line with the turn's elapsed time for its tips (30 s, 30 min): re-renders when a tip's time
 * comes, not on every pane render.
 */
function SpinnerSubAt({ startedAt, ...p }: Omit<React.ComponentProps<typeof SpinnerSub>, 'elapsed'> & { startedAt?: number }) {
  const [, bump] = useState(0);
  const elapsed = Date.now() - (startedAt ?? Date.now());
  useEffect(() => {
    const next = [30_000, 1_800_000].find((t) => t > elapsed);
    if (next === undefined) return;
    const t = setTimeout(() => bump((x) => x + 1), next - elapsed + 50);
    return () => clearTimeout(t);
  }, [startedAt, elapsed >= 30_000, elapsed >= 1_800_000]);
  return <SpinnerSub {...p} elapsed={elapsed} />;
}

/**
 * One session's pane. Memoised: App passes stable props (per-session callbacks, cached area style, the merged
 * state object reused while neither its state nor its entries changed), so another session's push, a toast or
 * a rail hover never re-renders it. The prompt's text lives in a draft store owned by the Composer, so typing
 * does not re-render it either; the transcript is its own memoised component.
 */
const mb = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
/** A saved conversation on its way in: one dim line, as calm as the CLI; the seconds show once it takes a while. */
function ResumingLine({ title, size, since }: { title?: string; size?: number; since: number }) {
  useTick(true);
  const secs = Math.floor((Date.now() - since) / 1000);
  const name = title && !/^(dev|claude|untitled|new lane|new session)$/i.test(title.trim()) ? title : 'conversation';
  return (
    <div className="tx-resuming dim" role="status">
      Resuming {name}
      {size ? ` · ${mb(size)}` : ''}
      {'…'}
      {secs >= 1 ? ` ${secs}s` : ''}
    </div>
  );
}
/** A session picked before its state is here (main sends it with the focus push, a frame or two later): its
 *  header at once, the plate empty for that moment, so the click lands in its own frame. */
export const PaneShell = React.memo(function PaneShell({ me, active, area, split, display }: { me: LaneSummary; active: boolean; area?: React.CSSProperties; split: boolean; display?: DisplayId }) {
  const scope = useDisplayScope(display);
  return (
    <section
      className={`pane${active ? ' active' : ''}${split ? ' split' : ''}${me.color ? ' tabbed' : ''}`}
      data-pane={me.id}
      data-palette={display}
      style={{ ...scope, ...area, ...(me.color && { '--tab': me.color }) } as React.CSSProperties}
      aria-label={me.name}
      aria-busy="true"
    >
      <div className="lane-head pnx-head">
        <PaneLamp status={me.status} />
        <WindowTabs id={me.id} active={active} />
      </div>
      <div className="plate" />
    </section>
  );
});

export const Pane = React.memo(function Pane({
  s,
  me,
  lanes,
  projects,
  accounts,
  codexAccount,
  agyAccount,
  limitsByAccount,
  liveLane,
  hidden,
  active,
  split,
  view,
  setView,
  drafts,
  carry,
  apis,
  onRewind,
  say,
  openSettings,
  closePane,
  armed,
  onExit,
  area,
  ctrlN,
  onSplit,
  card,
  large,
  onFocusMode,
  display,
}: {
  s: WireState;
  me?: LaneSummary;
  /** Its project's own Display (UserProject.display); left out: the app's. */
  display?: DisplayId;
  /** Every session, only while this one has no conversation yet (its start screen marks open ones). */
  lanes?: LaneSummary[];
  /** Your projects, likewise only for the start screen. */
  projects?: LanesWire['userProjects'];
  accounts: LanesWire['accounts'];
  /** The Codex login, for a Codex session's account cell. */
  codexAccount?: LanesWire['codexAccount'];
  agyAccount?: LanesWire['agyAccount'];
  limitsByAccount: LanesWire['limitsByAccount'];
  /** The open session (other than this one) holding a conversation, for /resume's 'open' marks. */
  liveLane: (sessionId: string, not: string) => string | undefined;
  /** Kept mounted but not shown (a recently shown session): display none and inert, ready to come back at once. */
  hidden?: boolean;
  active: boolean;
  split: boolean;
  /** Its place in the pane grid. */
  area?: React.CSSProperties;
  /** Its Ctrl number in the rail order, shown in a split pane's header. */
  ctrlN?: number;
  /** The header's split button (Ctrl+\ alone; split, it adds a session until the grid is full). */
  onSplit?: () => void;
  /** Focus mode (ADR 0047): this window shows a summary card, or is the large one. */
  card?: boolean;
  large?: boolean;
  /** This window large, or back to the equal layout. Only while there are several. */
  onFocusMode?: () => void;
  view: LaneView;
  setView: (patch: Partial<LaneView>) => void;
  drafts: React.MutableRefObject<Record<string, string>>;
  carry: React.MutableRefObject<Carry | undefined>;
  apis: React.MutableRefObject<Record<string, PaneApi>>;
  onRewind: (a: RewindAsk & { laneId: string }) => void;
  say: (t: string) => void;
  openSettings: () => void;
  closePane?: () => void;
  /** 'esc again to interrupt' while the second press would count. */
  armed?: string;
  /** /exit, /quit, Ctrl+D twice: close this session (asks first while it works). */
  onExit: () => void;
}) {
  const id = s.laneId;
  /** The prompt's text (Composer.tsx makeDraft): read and set here, rendered by the Composer alone. */
  const [draft] = useState(() => {
    if (carry.current && Date.now() - carry.current.at < 60_000 && !drafts.current[id]) drafts.current[id] = carry.current.text;
    carry.current = undefined;
    return makeDraft(drafts.current[id] ?? '', (v) => (drafts.current[id] = v));
  });
  const setInput = draft.set;
  const [refresh, setRefresh] = useState(0);
  /** Ctrl O: every tool's full output (like the CLI's transcript toggle), per session. */
  const [expanded, setExpanded] = useState(false);
  /** Rows clicked open (call ids) and groups clicked open ('g:' + first call id), as the fullscreen CLI toggles them. */
  const [openRows, setOpenRows] = useState<ReadonlySet<string>>(() => {
    // Screenshots (QUILL_VIEW=groups-open): every group clicked open, and the first full row.
    if (INITIAL_VIEW !== 'groups-open') return new Set();
    const its = groupEntries(s.entries, s.busy);
    const firstCall = its.find((it) => it.kind === 'call');
    return new Set([...its.flatMap((it) => (it.kind === 'group' ? [`g:${it.key}`] : [])), ...(firstCall?.kind === 'call' ? [firstCall.call.id] : [])]);
  });
  /** Folds rows the search opened; false when it opened none of them. */
  const shutFound = (keys: string[]) => {
    const found = new Set(findKeysNow.current.split('\n'));
    const mine = keys.filter((x) => found.has(x));
    if (mine.length) {
      setFindShut((cur) => new Set([...cur, ...mine]));
      setOpenRows((cur) => new Set([...cur].filter((x) => !mine.includes(x))));
    }
    return mine.length > 0;
  };
  const toggleRow = useCallback(
    (rid: string) => {
      if (shutFound([rid])) return;
      setOpenRows((cur) => {
        const next = new Set(cur);
        if (!next.delete(rid)) next.add(rid);
        return next;
      });
    },
    [],
  );
  /** A group is open while any of its calls' keys is (its first call can pop out and change its key). */
  const groupOpen = (g: Group) => g.calls.some((c) => openRows.has(`g:${c.id}`));
  const toggleGroup = useCallback(
    (g: Group, open: boolean) => {
      if (open && shutFound(g.calls.map((x) => `g:${x.id}`))) return;
      setOpenRows((cur) => {
        const next = new Set(cur);
        for (const c of g.calls) {
          if (open) next.delete(`g:${c.id}`);
          else next.add(`g:${c.id}`);
        }
        return next;
      });
    },
    [],
  );
  const [stats, setStats] = useState<Record<string, ChangeStat>>({});
  const scroller = useRef<HTMLDivElement | null>(null);
  /** The transcript's scroller element (state, so effects that observe it rerun when it mounts or changes). */
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
  const scrollRef = useCallback((n: HTMLDivElement | null) => {
    scroller.current = n;
    setScrollEl(n);
  }, []);
  /** The pane's openMemoryFile, for the Details memory rows' event (set where openMemoryFile is defined). */
  const openMemoryRef = useRef<(path: string) => void>(() => {});
  const pinned = useRef(!s.recap);
  /** The recap divider was asked for before it was drawn: onFill scrolls to it when it appears. */
  const recapWanted = useRef(false);
  /** Bumped when a tail-first transcript mount has filled in its earlier rows (Transcript's onFill). */
  const [filled, setFilled] = useState(0);
  /** Scrolled away from the top / the end: drives the soft fades and the 'Jump to latest' pill. */
  const [edge, setEdge] = useState({ top: false, bottom: false });
  const edgeNow = useRef(edge);
  /** The tool-output column's width in characters (ColsProbe), shared by every row through ColsCtx. */
  const [cols, setCols] = useState(lastCols);
  /** The prompt rows in the transcript, in order. */
  const youRows = useRef<HTMLElement[]>([]);
  /** The prompt you jumped to and where that left the scroll: it stays the pinned one until you scroll, even where the
   *  conversation's end kept its row from reaching the top. */
  const jumped = useRef<{ eid: string; top: number } | undefined>(undefined);
  /** Where the transcript was scrolled to, so a kept (hidden) pane comes back at the same place. */
  const lastTop = useRef(0);
  /**
   * The fades, the 'Jump to latest' pill and the pinned prompt, from the scroll position. Reads only, at most once a
   * frame (measure), never between a write and the next frame; scrolled up, a binary search reads a few prompt rows.
   */
  const measureNow = useCallback(() => {
    const el = scroller.current;
    if (!el || !el.clientHeight) return; // gone, or a hidden pane (display none)
    const top = el.scrollTop > 2;
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight > 2;
    // Compared here, not in an updater: a no-op setState can still run the whole pane once before bailing out.
    const e0 = edgeNow.current;
    if (e0.top !== top || e0.bottom !== bottom) setEdge((edgeNow.current = { top, bottom }));
    // The prompt the view stands under (StickyPrompt): always one while there are any.
    const ys = youRows.current;
    if (jumped.current && Math.abs(jumped.current.top - el.scrollTop) > 1) jumped.current = undefined;
    let k = jumped.current ? ys.findIndex((y) => y.dataset.eid === jumped.current!.eid) : -1;
    // A pixel to spare: a jump's row can land a fraction under its place.
    if (k < 0) k = activeTurnAt(ys.length, (i) => ys[i].getBoundingClientRect().top, pinned.current ? 0 : el.getBoundingClientRect().top + 1, pinned.current);
    const got = k < 0 ? undefined : { text: ys[k].dataset.pin ?? ys[k].querySelector('.you-text')?.textContent ?? '', eid: ys[k].dataset.eid, last: k === ys.length - 1 };
    const x = stickyNow.current;
    if (x?.text !== got?.text || x?.eid !== got?.eid || x?.last !== got?.last) setSticky((stickyNow.current = got));
  }, []);
  const measureRaf = useRef(0);
  const measure = useCallback(() => {
    if (measureRaf.current) return;
    measureRaf.current = requestAnimationFrame(() => {
      measureRaf.current = 0;
      measureNow();
    });
  }, []);
  useEffect(() => () => cancelAnimationFrame(measureRaf.current), []);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  /** The passing line under the prompt ('Esc again to clear', '-- INSERT --'); replaces the mode hint. */
  const [hint, setHint] = useState<string>();
  /** Files dropped anywhere on this session go to its prompt. */
  const dropRef = useRef<((dt: DataTransfer) => void) | undefined>(undefined);
  const attachRef = useRef<((blob: Blob) => void) | undefined>(undefined);
  const browseRef = useRef<{ toggle: () => void; close: () => void } | undefined>(undefined);
  // The windows moved: a sheet placed by this one, or its session's place among them, no longer fits.
  useLayoutEffect(() => browseRef.current?.close(), [area, large, card, split, view.tab]);
  const jumpToRef = useRef<(eid: string) => boolean>(() => false);
  const termBusyRef = useRef(false);
  termBusyRef.current = !!me?.termBusy;
  const activeNow = useRef(active);
  activeNow.current = active;
  const trusting = !!s.trustNote && !s.pending;
  /** Another window has the keyboard: no prompt here. A trust card is a question, so it stays. */
  const quiet = split && !active && !card && !trusting;
  /** Pressed, not yet let go: the window has the focus, but nothing in it moves until the click has landed on what was under the pointer. */
  const [held, setHeld] = useState(false);
  const still = split && !card && (!active || held);
  const lit = useRef(false);
  useEffect(() => void (lit.current = active && !still));
  const asked = useRef(s.pending?.id);
  useLayoutEffect(() => {
    const box = s.pending && s.pending.id !== asked.current && document.querySelector(`[data-pane="${id}"] .pcard`);
    asked.current = s.pending?.id;
    if (box) arrive(box, 'ask');
  }, [s.pending?.id]);
  const pressed = useRef({ at: 0, large: false, card: false });
  const focusMe = () => !active && !card && focusSession(id);
  useEffect(() => {
    if (!held) return;
    // After this press's own click.
    const off = () => setTimeout(() => setHeld(false));
    const ends = ['pointerup', 'pointercancel', 'dragend', 'blur'];
    for (const e of ends) window.addEventListener(e, off);
    return () => ends.forEach((e) => window.removeEventListener(e, off));
  }, [held]);
  const onPress = (e: React.MouseEvent) => {
    const again = e.detail > 1 && performance.now() - pressed.current.at < 600;
    // The window grew under the pointer: the rest of a double-click is not for what stands there now.
    if (again && pressed.current.card) return e.preventDefault(), e.stopPropagation();
    if (!again) pressed.current = { at: performance.now(), large: !!large, card: !!card };
    if (split && !active && !card) setHeld(true);
    focusMe();
  };
  /** The caret to the prompt after the click that focused the window, whatever it was on, unless that takes text or answers itself. */
  const afterClick = (e: React.MouseEvent) => {
    const from = pressed.current;
    if (performance.now() - from.at > 1000) return;
    if (card) {
      if ((e.target as Element).closest('button, input, a')) return;
      return focusSession(id);
    }
    if (!split || (!held && e.detail < 2) || !getSelection()?.isCollapsed) return;
    const a = document.activeElement;
    if (a?.closest('input, textarea, select, .xterm, .cm-editor, .pcard, [aria-modal="true"], [role="menu"], .sb-pop')) return;
    (inputRef.current ?? e.currentTarget.querySelector<HTMLElement>('.pcard'))?.focus({ preventScroll: true });
  };
  const onClickCapture = (e: React.MouseEvent) => {
    if (e.detail > 1 && pressed.current.card && performance.now() - pressed.current.at < 600) e.preventDefault(), e.stopPropagation();
  };
  /** Header with nothing on it. The + menu is a portal: its events come through here too. */
  const freeHead = (e: React.MouseEvent) => !!onFocusMode && e.currentTarget.contains(e.target as Element) && !(e.target as Element).closest('button, input, .wt, .tabs');
  const [renaming, setRenaming] = useState(false);
  // F2 with the rail as a strip (no card to rename in): the window's tab takes it.
  useEffect(() => {
    const fn = (e: Event) => (e as CustomEvent<string>).detail === id && !document.querySelector(`.rl-row[data-lane="${id}"]`) && setRenaming(true);
    window.addEventListener(RENAME_EVENT, fn);
    return () => window.removeEventListener(RENAME_EVENT, fn);
  }, [id]);
  const blankDev = noProject(s.root);
  // Opening a saved conversation: 'Resuming …' from the pick (instant.ts) until main's State.loading ends with
  // the transcript in. Never the start screen in between, and never the old transcript as if nothing happened.
  const opening = useOpening(id);
  const resuming = s.loading
    ? { title: opening?.sessionId === s.loading.sessionId ? opening.title : undefined, size: opening?.sessionId === s.loading.sessionId ? opening.size : undefined, since: s.loading.since }
    : opening && opening.sessionId !== s.sessionId
      ? { title: opening.title, size: opening.size, since: opening.at }
      : undefined;
  useEffect(() => {
    if (!opening) return;
    if (s.loading?.sessionId === opening.sessionId) return void (opening.seen = true);
    if (opening.seen || s.sessionId === opening.sessionId) return clearOpening(id, opening.sessionId);
    // Main never said it was loading (refused, or the reply is lost): give the pane back.
    const t = setTimeout(() => clearOpening(id, opening.sessionId), 5000);
    return () => clearTimeout(t);
  }, [opening, s.loading, s.sessionId]);
  // No project yet: only Chat (Changes and file previews come with the project).
  useEffect(() => {
    if (blankDev && (view.tab !== 'chat' || view.file)) setView({ tab: 'chat', file: undefined, line: undefined });
  }, [blankDev, view.tab, view.file]);
  // Codex and Antigravity sessions rewind files from the app's own checkpoints (src/core/checkpoints.ts), as Claude's do.
  const rewind = useCallback((a: RewindAsk) => onRewind({ ...a, laneId: id }), []);

  /** The sub-agent whose own transcript fills the chat area (this pane only; a new session closes it). */
  const [agentId, setAgentId] = useState<string>();
  // Workflow agents open in the same agent view (they are AgentWire supersets).
  const agentsById = useMemo(() => new Map<string, AgentWire>([...s.agents.map((a) => [a.id, a] as const), ...s.workflows.flatMap((r) => r.agents.map((a) => [a.id, a] as const))]), [s.agents, s.workflows]);
  const agent = agentId ? agentsById.get(agentId) : undefined;
  // Details says where your typing goes: the main chat, or this agent.
  const viewingId = agent && s.agents.some((x) => x.id === agent.id) ? agent.id : undefined;
  useEffect(() => setViewingAgent(id, viewingId), [id, viewingId]);
  useEffect(() => () => setViewingAgent(id, undefined), [id]);
  /** The workflow run whose full view fills the chat area; an agent opened from it returns to it on Esc. */
  const [runId, setRunId] = useState<string>();
  const run = runId ? s.workflows.find((r) => runMatches(r, runId)) : undefined;
  /** A background task whose live output fills the chat area instead (one view at a time). */
  const [taskId, setTaskId] = useState<string>();
  const task = taskId && !agentId ? s.tasks.find((t) => t.id === taskId) : undefined;
  const runShown = run && !agent && !task ? run : undefined;
  /** The run view's selection, inline agent and folds, per run (runKey): they outlive the view (an agent's transcript and back). */
  const runMems = useRef<Record<string, RunViewMem>>({});
  const runMem = (r: WorkflowRunWire) => (runMems.current[runKey(r)] ??= { toggled: {} });
  /** Workflow runs by the tool call that launched them (Transcript's runsFor). */
  const runsByTool = useMemo(() => {
    const m = new Map<string, WorkflowRunWire[]>();
    for (const r of s.workflows) if (r.toolUseId) m.set(r.toolUseId, [...(m.get(r.toolUseId) ?? []), r]);
    return m;
  }, [s.workflows]);
  // Read setView through a ref so these stay stable whatever App passes (the memoised transcript rows get openAgent).
  const setViewRef = useRef(setView);
  setViewRef.current = setView;
  const openAgent = useCallback((aid: string) => {
    setViewRef.current({ tab: 'chat' });
    setTaskId(undefined);
    setRunId(undefined);
    setAgentId(aid);
  }, []);
  const openTask = useCallback((tid: string) => {
    setViewRef.current({ tab: 'chat' });
    setAgentId(undefined);
    setRunId(undefined);
    setTaskId(tid);
  }, []);
  const openRun = useCallback((rid: string) => {
    setViewRef.current({ tab: 'chat' });
    setAgentId(undefined);
    setTaskId(undefined);
    setRunId(rid);
  }, []);
  /** Enter twice on an agent in the run view: its transcript, and Esc comes back to the run. */
  const openRunAgent = useCallback((aid: string) => setAgentId(aid), []);
  const closeAgent = () => {
    if (agentId && runId) {
      setAgentId(undefined);
      return;
    }
    setAgentId(undefined);
    setTaskId(undefined);
    setRunId(undefined);
    requestAnimationFrame(() => inputRef.current?.focus());
  };
  useEffect(() => {
    const fn = (e: Event) => {
      const d = (e as CustomEvent<{ laneId: string; agentId: string }>).detail;
      if (d.laneId !== id) return;
      if (d.agentId) openAgent(d.agentId);
      else {
        // Back to the main chat (Details' 'Main chat' row).
        setAgentId(undefined);
        setTaskId(undefined);
        setRunId(undefined);
      }
    };
    const fnTask = (e: Event) => {
      const d = (e as CustomEvent<{ laneId: string; taskId: string }>).detail;
      if (d.laneId === id) openTask(d.taskId);
    };
    const fnRun = (e: Event) => {
      const d = (e as CustomEvent<{ laneId: string; runId: string }>).detail;
      if (d.laneId === id) openRun(d.runId);
    };
    window.addEventListener(AGENT_EVENT, fn);
    window.addEventListener(TASK_EVENT, fnTask);
    window.addEventListener(RUN_EVENT, fnRun);
    // Details' CHANGED rows: that file's diff in the Changes tab.
    const fnChange = (e: Event) => {
      const d = (e as CustomEvent<{ laneId: string; path?: string }>).detail;
      if (d.laneId === id) setView({ tab: 'changes', ...(d.path && { change: d.path }) });
    };
    window.addEventListener(CHANGE_EVENT, fnChange);
    const fnMemory = (e: Event) => {
      const d = (e as CustomEvent<{ laneId: string; path: string }>).detail;
      if (d.laneId === id) openMemoryRef.current(d.path);
    };
    window.addEventListener(MEMORY_EVENT, fnMemory);
    const fnTerm = (e: Event) => {
      const d = (e as CustomEvent<{ laneId: string; cmd: string }>).detail;
      if (d.laneId !== id) return;
      setView({ tab: 'terminal' });
      runInTerminal(id, d.cmd, termBusyRef.current);
    };
    window.addEventListener(RUN_IN_TERM_EVENT, fnTerm);
    let later: ReturnType<typeof setTimeout> | undefined;
    const fnTurn = (e: Event) => {
      const d = (e as CustomEvent<{ laneId: string; eid: string }>).detail;
      if (d.laneId !== id) return;
      clearTimeout(later);
      setAgentId(undefined);
      setTaskId(undefined);
      setRunId(undefined);
      setView({ tab: 'chat' });
      // From another tab the transcript is drawn first (and scrolls to its end): look for the row for up to two seconds.
      const go = (left: number) => {
        if (jumpToRef.current(d.eid)) return;
        if (left) later = setTimeout(go, 50, left - 1);
      };
      later = setTimeout(go, 60, 40);
    };
    window.addEventListener(JUMP_TURN_EVENT, fnTurn);
    return () => {
      window.removeEventListener(AGENT_EVENT, fn);
      window.removeEventListener(CHANGE_EVENT, fnChange);
      window.removeEventListener(MEMORY_EVENT, fnMemory);
      window.removeEventListener(RUN_IN_TERM_EVENT, fnTerm);
      window.removeEventListener(JUMP_TURN_EVENT, fnTurn);
      clearTimeout(later);
      window.removeEventListener(TASK_EVENT, fnTask);
      window.removeEventListener(RUN_EVENT, fnRun);
    };
  }, [id, openAgent, openTask, openRun]);
  // Screenshots: QUILL_VIEW=workflow-run opens the live run's view once.
  useEffect(() => {
    if (INITIAL_VIEW !== 'workflow-run' || initialRunShown || !active) return;
    const r = s.workflows.find((x) => x.status === 'running');
    if (!r) return;
    initialRunShown = true;
    openRun(r.id);
  }, [s.workflows, active]);
  // Screenshots: QUILL_VIEW=agent opens the running agent's view once.
  useEffect(() => {
    if (INITIAL_VIEW !== 'agent' || initialAgentShown || !active) return;
    const a = s.agents.find((x) => x.status === 'running');
    if (!a) return;
    initialAgentShown = true;
    openAgent(a.id);
  }, [s.agents, active]);
  const runningAgents = s.agents.filter((a) => a.status === 'running').length;
  const [pickRewind, setPickRewind] = useState(() => new URLSearchParams(location.search).get('view') === 'rewind'); // demo view 'rewind' opens it
  /** Ctrl+T: the CLI's task list under the spinner (above the prompt when idle). */
  const tasks = useMemo(() => taskItems(s.taskList, s.todos), [s.taskList, s.todos]);
  const nowTask = currentTask(tasks);
  /** '?' on an empty prompt: the CLI's shortcuts grid in place of the footer row. */
  const [shortcuts, setShortcuts] = useState(false);
  const shortcutsRef = useRef(shortcuts);
  shortcutsRef.current = shortcuts;
  // Typing closes it (read from the draft: the pane does not re-render per key).
  useEffect(() => draft.sub((v) => void (v && shortcutsRef.current && setShortcuts(false))), [draft]);
  /** Ctrl+O's transcript mode (the CLI's detailed transcript screen): every row, no prompt, its own keys. */
  const transcriptMode = expanded && !agent && !task && !runShown;
  /** The external editor's short name ('v to open in notepad'), as the CLI's transcript footer names it. */
  const [editorWord, setEditorWord] = useState<string>();
  useEffect(() => {
    if (!transcriptMode || editorWord) return;
    let live = true;
    void window.quill.editorName().then((n) => live && setEditorWord(n));
    return () => {
      live = false;
    };
  }, [transcriptMode]);
  /** The search in the transcript, one for the find bar (Ctrl+F) and transcript mode's '/' (editing: typing it there); idx: the current match. */
  const [search, setSearch] = useState<{ q: string; editing: boolean; idx: number }>();
  /** Goes up with each Ctrl+F: the find bar takes the keyboard again. */
  const [findAt, setFindAt] = useState(0);
  const openFind = () => {
    setSearch((x) => (transcriptMode ? { q: '', editing: true, idx: 0 } : (x ?? { q: '', editing: false, idx: 0 })));
    setFindAt((n) => n + 1);
  };
  const closeFind = () => {
    setSearch(undefined);
    requestAnimationFrame(() => inputRef.current?.focus());
  };
  // Folded tool calls with a hit open while the search is on (transcript mode folds nothing). Yours stay as you left
  // them; one you fold again during the search stays folded (findShut).
  const [findShut, setFindShut] = useState<ReadonlySet<string>>(NO_ROWS);
  useEffect(() => setFindShut(NO_ROWS), [search?.q]);
  const findKeys = useMemo(() => {
    if (!search?.q || transcriptMode) return '';
    const hit = findInCalls(s.entries, search.q);
    return [...hit.groups.map((x) => `g:${x}`), ...hit.rows].filter((x) => !findShut.has(x)).join('\n');
  }, [s.entries, search?.q, transcriptMode, findShut]);
  const findKeysNow = useRef(findKeys);
  findKeysNow.current = findKeys;
  const shownRows = useMemo(() => (findKeys ? new Set([...openRows, ...findKeys.split('\n')]) : openRows), [openRows, findKeys]);
  /** '?' in transcript mode: the CLI's key list over the footer. */
  const [tmHelp, setTmHelp] = useState(false);
  /**
   * Ctrl+E in transcript mode. Fullscreen Claude Code shows every message there and leaves Ctrl+E idle; the app
   * keeps that, and Ctrl+E gives the CLI's other transcript screen (no fullscreen): only the last 30 messages,
   * under 'ctrl+e to show N previous messages'. Again shows them all.
   */
  const [tmCollapsed, setTmCollapsed] = useState(false);
  const [matchN, setMatchN] = useState(0);
  const matches = useRef<Range[]>([]);
  /** The query and step last scrolled to. */
  const searchWent = useRef('');
  /**
   * The prompt you are reading under, for the pinned bar. last: it is the latest one, so the now header (viewPrefs)
   * shows the turn's live step and timer.
   */
  const [sticky, setSticky] = useState<{ text: string; eid?: string; last: boolean }>();
  const stickyNow = useRef(sticky);
  const nowHeader = useNowHeader();
  useEffect(() => measure(), [nowHeader]);
  /** Messages that arrived since you scrolled up ('N new messages (ctrl+end)'). */
  const msgCount = useMemo(() => s.entries.reduce((n, e) => (e && (e.kind === 'assistant' || e.kind === 'user') ? n + 1 : n), 0), [s.entries]);
  const seenAt = useRef<number | undefined>(undefined);
  /** The footer's right-side notice ('copied N chars to clipboard', 'Thinking on'); cls colours it. */
  const [notice, setNotice] = useState<{ text: string; cls?: string }>();
  const noticeTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const flashNotice = (text: string, cls?: string) => {
    setNotice({ text, cls });
    clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(undefined), 3000);
  };
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const fn = (e: Event) => {
      const d = (e as CustomEvent<{ n: number; node: Node | null }>).detail;
      const pane = scroller.current?.closest('.pane');
      if (!pane || !d.node || !pane.contains(d.node)) return;
      setNotice({ text: `copied ${d.n} ${d.n === 1 ? 'char' : 'chars'} to clipboard` });
      clearTimeout(t);
      t = setTimeout(() => setNotice(undefined), 3000);
    };
    window.addEventListener(COPIED_EVENT, fn);
    return () => (window.removeEventListener(COPIED_EVENT, fn), clearTimeout(t));
  }, []);
  // Entering transcript mode: the list takes the keys (the prompt is hidden).
  useEffect(() => {
    if (transcriptMode) requestAnimationFrame(() => scroller.current?.focus({ preventScroll: true }));
    else setTmHelp(false), setTmCollapsed(false);
    // A search goes along both ways (the find bar here, the footer's /query there); an empty one closes.
    setSearch((x) => (x?.q ? { ...x, editing: false } : undefined));
  }, [transcriptMode]);
  // Another session took this one's place: its search goes.
  useEffect(() => {
    if (hidden) setSearch(undefined);
  }, [hidden]);
  // Search: every match highlighted (CSS Custom Highlight API), the current one brighter and scrolled to.
  useEffect(() => {
    const reg = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights;
    const H = (globalThis as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight;
    if (!reg || !H) return;
    // No search here and nothing highlighted: nothing to do (no state set on every streamed entry).
    if (!search?.q && !matches.current.length) return;
    reg.delete('quill-search');
    reg.delete('quill-search-cur');
    const el = scroller.current;
    const q = search?.q.toLowerCase() ?? '';
    if (!el || !q) {
      searchWent.current = '';
      matches.current = [];
      setMatchN(0);
      return;
    }
    const found: Range[] = [];
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n && found.length < 2000; n = walk.nextNode()) {
      const text = (n.nodeValue ?? '').toLowerCase();
      for (let i = text.indexOf(q); i >= 0; i = text.indexOf(q, i + q.length)) {
        const r = document.createRange();
        r.setStart(n, i);
        r.setEnd(n, i + q.length);
        found.push(r);
      }
    }
    matches.current = found;
    setMatchN(found.length);
    if (!found.length) return;
    reg.set('quill-search', new H(...found));
    const cur = found[((search!.idx % found.length) + found.length) % found.length];
    reg.set('quill-search-cur', new H(cur));
    // Scrolled to when you search or step, not when a new message only adds matches.
    const step = `${search!.idx}\n${q}`;
    if (searchWent.current === step) return;
    searchWent.current = step;
    const show = () => {
      const box = el.getBoundingClientRect();
      const rr = cur.getBoundingClientRect();
      // 48: under the find bar.
      if (rr.top >= box.top + 48 && rr.bottom <= box.bottom - 20) return;
      pinned.current = false;
      el.scrollTop += rr.top - box.top - el.clientHeight / 2;
    };
    show();
    // Rows above it take their real height once drawn (content-visibility): once more on the next frame.
    const f = requestAnimationFrame(show);
    return () => cancelAnimationFrame(f);
  }, [search?.q, search?.idx, s.entries, transcriptMode, shownRows, filled, scrollEl]);
  // The wheel moves 3 rows a notch, as the terminal does (touchpad pixel scrolling passes through).
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      const notch = e.deltaMode === 1 ? e.deltaY / 3 : e.deltaMode === 0 && Math.abs(e.deltaY) >= 50 ? e.deltaY / 100 : 0;
      if (!notch) return;
      e.preventDefault();
      const row = parseFloat(getComputedStyle(el).lineHeight) || 16;
      el.scrollTop += Math.sign(notch) * Math.max(1, Math.round(Math.abs(notch))) * 3 * row;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [scrollEl]);
  // A dialog pins the view to it; when it closes, the view goes back to where you were reading (the CLI's restore).
  const beforeAsk = useRef<{ top: number; pinned: boolean } | undefined>(undefined);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (s.pending) {
      beforeAsk.current ??= { top: el.scrollTop, pinned: pinned.current };
      return;
    }
    const b = beforeAsk.current;
    beforeAsk.current = undefined;
    if (b && !b.pinned) {
      pinned.current = false;
      requestAnimationFrame(() => (el.scrollTop = b.top));
    }
  }, [!!s.pending]);
  // Keys: PgUp / PgDn half a page, Ctrl+Home / Ctrl+End; in transcript mode also the CLI's pager keys.
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      const el = scroller.current;
      if (!el || document.querySelector('[aria-modal="true"]') || e.altKey || e.metaKey) return;
      const t = e.target as HTMLElement;
      const inComposer = !!t.closest?.('.composer') && !t.closest('.sc-browse');
      if (!inComposer && t.closest?.('input, textarea, select, .cm-editor, [contenteditable="true"], .pcard')) return;
      const stop = () => (e.preventDefault(), e.stopPropagation());
      const go = (top: number) => {
        el.scrollTop = top;
        pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        measure();
      };
      const row = parseFloat(getComputedStyle(el).lineHeight) || 16;
      if (e.key === 'PageUp' && !e.ctrlKey) return stop(), go(el.scrollTop - el.clientHeight / 2);
      if (e.key === 'PageDown' && !e.ctrlKey) return stop(), go(el.scrollTop + el.clientHeight / 2);
      if (e.key === 'Home' && e.ctrlKey) return stop(), go(0);
      if (e.key === 'End' && e.ctrlKey) return stop(), go(el.scrollHeight);
      // Transcript mode keeps the CLI's Ctrl+F there (a page down); its search is '/'.
      if (!transcriptMode && e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'f' && s.entries.length) return stop(), openFind();
      if (!transcriptMode) return;
      const k = e.key;
      const half = el.clientHeight / 2;
      const page = el.clientHeight - row;
      const leave = () => (stop(), setExpanded(false), setTmHelp(false), requestAnimationFrame(() => inputRef.current?.focus()));
      if (e.ctrlKey) {
        if (e.shiftKey) return;
        const c = k.toLowerCase();
        if (c === 'u') return stop(), go(el.scrollTop - half);
        if (c === 'd') return stop(), go(el.scrollTop + half);
        if (c === 'b') return stop(), go(el.scrollTop - page);
        if (c === 'f') return stop(), go(el.scrollTop + page);
        if (c === 'p') return stop(), go(el.scrollTop - row);
        if (c === 'n') return stop(), go(el.scrollTop + row);
        if (c === 'e') return stop(), setTmCollapsed((x) => !x);
        if (c === 'c' && !window.getSelection()?.toString()) return leave();
        return;
      }
      if (k === 'Escape' && tmHelp) return stop(), setTmHelp(false);
      if (k === 'Escape' && search?.q) return stop(), setSearch(undefined);
      if (k === 'q' || k === 'Escape') return leave();
      if (k === '?') return stop(), setTmHelp((x) => !x);
      // v: the transcript as text in the external editor, as the CLI opens it.
      if (k === 'v') return stop(), void window.quill.viewInEditor(s.laneId, el.innerText);
      if (k === ' ') return stop(), go(el.scrollTop + page);
      if (k === 'b') return stop(), go(el.scrollTop - page);
      if (k === 'Home') return stop(), go(0);
      if (k === 'End') return stop(), go(el.scrollHeight);
      if (k === 'j' || k === 'ArrowDown') return stop(), go(el.scrollTop + row);
      if (k === 'k' || k === 'ArrowUp') return stop(), go(el.scrollTop - row);
      if (k === 'g') return stop(), go(0);
      if (k === 'G') return stop(), go(el.scrollHeight);
      if (k === '{') return stop(), jumpTurn(-1);
      if (k === '}') return stop(), jumpTurn(1);
      if (k === '/') return stop(), setSearch({ q: '', editing: true, idx: 0 });
      if (k === 'n' && search?.q) return stop(), setSearch({ ...search, idx: search.idx + 1 });
      if (k === 'N' && search?.q) return stop(), setSearch({ ...search, idx: search.idx - 1 });
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [active, transcriptMode, search, tmHelp]);
  // Turn lines read 'Waiting for … to finish' while a background agent or a workflow is going (one object per state, so memoised rows keep).
  const pendAgents = s.agents.some((a) => a.background && a.status === 'running');
  const pendRuns = s.workflows.some((r) => r.status === 'running');
  const pend = React.useMemo(() => ({ agents: pendAgents, workflows: pendRuns }), [pendAgents, pendRuns]);

  // Re-read the tree, diffs and stats after each turn (the agent may have changed them).
  useEffect(() => {
    if (!s.busy) setRefresh((n) => n + 1);
  }, [s.busy]);

  /** Files the agent edited inside this session's folder (relative), and the ones it edited elsewhere. */
  const [edited, outside] = useMemo(() => splitTouched(s.touched, s.root), [s.touched, s.root]);
  const editedSet = useMemo(() => new Set(edited.map((p) => p.toLowerCase())), [edited]);
  const unsavedList = useUnsaved(s.laneId);
  const outsideList = useOutsideChanges(id, outside, view.tab === 'changes', !!s.busy);
  const commitWork = useCallback(() => window.quill.send(id, COMMIT_PROMPT), [id]);
  const toChat = () => setView({ tab: 'chat' });
  const outsideSel = view.change?.startsWith(OUTSIDE) ? view.change.slice(OUTSIDE.length) : undefined;

  // Changes tab: per-file +/- counts; open on the pending card's file or the first change.
  useEffect(() => {
    if (view.tab !== 'changes') return;
    window.quill.changeStats(id, edited).then(setStats, () => setStats({}));
    if (!view.change && edited.length) {
      const target = s.pending && typeof s.pending.input.file_path === 'string' ? s.pending.input.file_path.replace(/\\/g, '/').toLowerCase() : '';
      setView({ change: edited.find((p) => target.endsWith(p.toLowerCase())) ?? edited[0] });
    } else if (!view.change && outside.length) setView({ change: OUTSIDE + outside[0] });
  }, [view.tab, refresh, edited.length]);
  // A rewind can take the previewed file off the list: go back to the first one.
  useEffect(() => {
    if (!view.change) return;
    const gone = view.change.startsWith(OUTSIDE) ? !outside.includes(view.change.slice(OUTSIDE.length)) : !edited.includes(view.change);
    if (gone) setView({ change: edited[0] ?? (outside[0] ? OUTSIDE + outside[0] : undefined) });
  }, [edited, outside]);

  /** A file link in a reply: preview it beside the chat, at the line when the link gives one. */
  const openFile = useCallback(
    (path: string, line?: number) => {
      const p = path.replace(/\\/g, '/');
      const root = s.root.replace(/\\/g, '/').replace(/\/$/, '') + '/';
      const abs = /^([a-z]:)?\//i.test(p);
      if (abs && !p.toLowerCase().startsWith(root.toLowerCase())) return say(`${base(p)} is outside this project`);
      if (blankDev) return say('Pick a project first to preview its files');
      const rel = (abs ? p.slice(root.length) : p).replace(/^\.\//, '');
      window.quill.walkClose(id); // the column shows what you opened, not the step (Claude's next show_code reopens it)
      setView({ tab: 'chat', file: rel, line });
    },
    [s.root, blankDev],
  );

  /** Add @path to the prompt; you stay where you are (preview / Changes) and get a short note. */
  const mention = (rel: string) => {
    setInput((v) => `${v}${v && !v.endsWith(' ') ? ' ' : ''}@${rel} `);
    say(`Added @${rel}`);
  };
  // ---- the file preview column beside the chat
  const [colWidth, setColWidth] = useState(() => {
    if (new URLSearchParams(location.search).get('view') === 'files-narrow') return 300; // screenshot: a narrowed column
    const v = Number(store.get(FPCOL_KEY, '520'));
    return Number.isFinite(v) && v > 0 ? v : 520;
  });
  const closePreview = () => {
    setView({ file: undefined, line: undefined });
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  // ---- follow edits: each file Claude edits (sub-agents too) opens here with the change landing
  const followEdits = view.followEdits ?? store.get(FOLLOW_KEY, '0') === '1';
  const lastEditSeq = useRef(s.lastEdit?.seq);
  const [flash, setFlash] = useState<EditFlash & { rel: string }>();
  // This turn's edits per file (the change gutter's 'this turn' marks), cleared when a new turn starts.
  const [turnEdits, setTurnEdits] = useState<Record<string, TurnEdit[]>>({});
  const wasBusy = useRef(s.busy);
  useEffect(() => {
    if (s.busy && !wasBusy.current) setTurnEdits({});
    wasBusy.current = s.busy;
  }, [s.busy]);
  /** The files follow edits switched to, oldest first (the column's 'Followed: a → b'). */
  const [followTrail, setFollowTrail] = useState<string[]>([]);
  useEffect(() => {
    const e = s.lastEdit;
    if (!e || e.seq === lastEditSeq.current) return;
    lastEditSeq.current = e.seq;
    if (blankDev || Date.now() - e.at > FRESH_EDIT_MS) return;
    const rel = relInside(e.file, s.root);
    if (!rel) return;
    const hunks = e.hunks;
    setTurnEdits((t) => ({ ...t, [rel]: [...(t[rel] ?? []), { hunks, created: e.created }] }));
    // Off: the column stays on the file you chose and never opens by itself.
    if (!followEdits) return;
    setFollowTrail((t) => (t.at(-1) === rel ? t : [...t.slice(-5), rel]));
    // Never switch away from a file you are typing in (that would cost its cursor and undo): a notice instead.
    if (view.file && view.file !== rel && unsavedIn([id]).some((u) => u.rel === view.file)) {
      return say(`Claude edited ${rel} (${flashSummary({ seq: e.seq, hunks, created: e.created })})`);
    }
    setFlash({ seq: e.seq, rel, hunks, created: e.created });
    window.quill.walkClose(id);
    if (view.file !== rel || view.line !== undefined) setView({ file: rel, line: undefined });
  }, [s.lastEdit?.seq]);
  // The project folder moved (a C:\Dev session follows the project Claude works in): the open path would
  // now name another project's file. Close the preview; with unsaved edits it stays, pinned to its folder.
  const lastRoot = useRef(s.root);
  useEffect(() => {
    if (lastRoot.current === s.root) return;
    lastRoot.current = s.root;
    if (view.file && !unsavedIn([id]).length) setView({ file: undefined, line: undefined });
  }, [s.root]);
  const toggleFollowEdits = () => {
    const on = !followEdits;
    setView({ followEdits: on });
    store.set(FOLLOW_KEY, on ? '1' : '0');
    if (on) setFollowTrail(view.file ? [view.file] : []);
    say(on ? (view.file ? 'Following edits' : "Following edits: the preview opens on Claude's next edit") : 'Not following edits');
  };

  // ---- walkthrough: Claude's show_code steps take the preview column while open
  const walk = s.walkthrough?.open && !blankDev ? s.walkthrough : undefined;
  // A single view (show_code without a step number) shows over the walkthrough; Prev / Next go back to the steps.
  const step = walk ? (walk.single ?? walk.steps[walk.at]) : undefined;
  const stepRel = step ? relInside(step.file, s.root) : undefined;
  const walkTotal = walk ? Math.max(walk.total ?? 0, walk.steps.length, ...walk.steps.map((x) => x.n ?? 0)) : 0;
  const walkTo = (i: number) => {
    if (walk && i >= 0 && i < walk.steps.length) window.quill.walkTo(id, i);
  };
  const closeWalk = () => {
    window.quill.walkClose(id);
    requestAnimationFrame(() => inputRef.current?.focus());
  };
  const colFile = stepRel ?? view.file;
  const closeColumn = stepRel ? closeWalk : closePreview;
  const dragCol = (e: React.PointerEvent<HTMLDivElement>) => {
    const row = e.currentTarget.parentElement;
    if (!row || e.button !== 0) return;
    e.preventDefault();
    const bar = e.currentTarget;
    bar.setPointerCapture(e.pointerId);
    const r = row.getBoundingClientRect();
    let last = colWidth;
    const move = (ev: PointerEvent) => {
      // The chat keeps at least 320px; the column at least 260px.
      last = Math.round(Math.max(260, Math.min(r.width - 320, r.right - ev.clientX)));
      setColWidth(last);
    };
    const up = () => {
      bar.removeEventListener('pointermove', move);
      bar.removeEventListener('pointerup', up);
      bar.removeEventListener('pointercancel', up);
      store.set(FPCOL_KEY, String(last));
    };
    bar.addEventListener('pointermove', move);
    bar.addEventListener('pointerup', up);
    bar.addEventListener('pointercancel', up);
  };


  // The prompt rows after each transcript change. A query, no layout read.
  useLayoutEffect(() => {
    const el = scroller.current;
    youRows.current = el ? [...el.querySelectorAll<HTMLElement>(':scope > .you')] : [];
  }, [s.entries, expanded, transcriptMode, tmCollapsed, scrollEl, filled]);
  // Pinned to the bottom unless you scrolled up; on return, the recap divider; the start screen from the top.
  // Writes only here; measure reads on the next frame.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (!s.entries.length) el.scrollTop = 0;
    else if (pinned.current) el.scrollTop = el.scrollHeight;
    measure();
  }, [s.entries, s.busy, view.tab, expanded]);
  // A new permission prompt sits at the end of the transcript: bring it into view.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || !s.pending) return;
    pinned.current = true;
    el.scrollTop = el.scrollHeight;
    measure();
  }, [s.pending?.id]);
  useEffect(() => {
    const el = scrollEl;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      if (pinned.current && el.clientHeight && el.querySelector('.start') === null) el.scrollTop = el.scrollHeight;
      measure();
    });
    ro.observe(el);
    // Rows also grow after they render (highlighting, images, a tool's output, a group opening). The
    // scroller's own box doesn't change then, so each row is watched too, or following drifts up.
    for (const c of el.children) ro.observe(c);
    const mo = new MutationObserver((ms) => {
      for (const m of ms) for (const n of m.addedNodes) if (n instanceof Element) ro.observe(n);
    });
    mo.observe(el, { childList: true });
    return () => (ro.disconnect(), mo.disconnect());
  }, [scrollEl]);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || !s.recap) return;
    const at = el.querySelector(`[data-recap]`) as HTMLElement | null;
    if (at) {
      el.scrollTop = Math.max(0, topIn(el, at) - 24);
      pinned.current = false;
    } else {
      // The divider is not drawn yet (a long transcript mounts its last rows first): the end for now, never the top,
      // and the divider once the earlier rows fill in (onFill).
      recapWanted.current = true;
      pinned.current = true;
      el.scrollTop = el.scrollHeight;
    }
  }, [s.recap?.fromId]);
  // A kept pane, or one behind its card, shown again: display none lost its scroll offset; back to the end, or where you were reading.
  const away = !!hidden || !!card;
  const wasAway = useRef(away);
  useLayoutEffect(() => {
    const back = wasAway.current && !away;
    wasAway.current = away;
    const el = scroller.current;
    if (!back || !el) return;
    el.scrollTop = pinned.current ? el.scrollHeight : lastTop.current;
    measure();
  }, [away]);

  /** Your prompts with their entry index; the same array while they are unchanged (history and the Composer keep). */
  const usersRef = useRef<{ e: Entry; i: number }[]>([]);
  const users = useMemo(() => {
    const next = s.entries.map((e, i) => ({ e, i })).filter((x) => x?.e?.kind === 'user');
    const prev = usersRef.current;
    if (prev.length === next.length && prev.every((x, k) => x.e === next[k].e && x.i === next[k].i)) return prev;
    return (usersRef.current = next);
  }, [s.entries]);
  /** The entry the 'Since you left' line goes before; groups break there so none straddles it. */
  const recapAt = useMemo(() => (s.recap ? s.entries.findIndex((e) => e?.id === s.recap!.fromId) : -1), [s.recap, s.entries]);
  /** The first message that arrived since you scrolled up (entry index), for the 'N new messages' rule; -1 for none. */
  const unseen = seenAt.current;
  const unseenN = unseen !== undefined && msgCount > unseen ? msgCount - unseen : 0;
  const unseenAt = useMemo(() => {
    if (!unseenN || unseen === undefined) return -1;
    let n = 0;
    for (let i = 0; i < s.entries.length; i++) {
      const e = s.entries[i];
      if (e && (e.kind === 'assistant' || e.kind === 'user') && n++ === unseen) return i;
    }
    return -1;
  }, [s.entries, unseen, unseenN]);
  /** Transcript mode collapsed: the first entry shown and how many messages are above it (the CLI's cap of 30). */
  const tmCap = useMemo(() => {
    if (!transcriptMode || !tmCollapsed) return NO_CAP;
    const weight = (e: Entry | undefined) => (!e ? 0 : e.kind === 'tools' ? Math.max(1, e.calls.length * 2) : 1);
    const total = s.entries.reduce((n, e) => n + weight(e), 0);
    let kept = 0;
    let from = s.entries.length;
    while (from > 0 && kept + weight(s.entries[from - 1]) <= 30) kept += weight(s.entries[--from]);
    return { from, hidden: total - kept };
  }, [transcriptMode, tmCollapsed, s.entries]);
  /** To one of your prompts, at once: its row to the top of the transcript. */
  const jumpTo = (eid: string) => {
    const go = () => {
      const el = scroller.current;
      const y = youRows.current.find((x) => x.dataset.eid === eid);
      if (!y || !el) return;
      el.scrollTop = topIn(el, y) - PIN_GAP;
      // At the end already (a short last turn): still following it.
      pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
      jumped.current = { eid, top: el.scrollTop };
      measure();
    };
    go();
    requestAnimationFrame(go); // rows near it take their real height once drawn
  };
  // Details' Outline: false while the chat's rows are not on screen yet.
  jumpToRef.current = (eid) => {
    if (!youRows.current.some((x) => x.dataset.eid === eid && x.isConnected && x.offsetParent)) return false;
    jumpTo(eid);
    return true;
  };
  /** A prompt back or on from the pinned one; back goes to the start of the one you are inside first. */
  const jumpTurn = (dir: 1 | -1) => {
    const el = scroller.current;
    const ys = youRows.current;
    if (!el || !ys.length) return;
    let k = ys.findIndex((y) => y.dataset.eid === stickyNow.current?.eid);
    if (k < 0) k = ys.length - 1;
    if (dir === 1) k++;
    else if (topIn(el, ys[k]) >= el.scrollTop + PIN_GAP - 4) k--;
    const to = ys[k]?.dataset.eid;
    if (to) jumpTo(to);
  };
  apis.current[id] = {
    jumpTurn,
    input: () => inputRef.current,
    setInput,
    // Ctrl+O: transcript mode, as the CLI's (in an agent or task view, that view's full tool output). The run
    // view is opened from the dock or Details, not by this key.
    toggleExpand: () => {
      if (runShown) {
        setRunId(undefined);
        setExpanded(true);
        return requestAnimationFrame(() => inputRef.current?.focus());
      }
      setExpanded((x) => !x);
    },
    escape: () => {
      if (!agent && !task && !runShown) return false;
      closeAgent();
      return true;
    },
    mention: (rel) => {
      setView({ tab: 'chat' });
      mention(rel);
      requestAnimationFrame(() => inputRef.current?.focus());
    },
    attach: (blob) => {
      if (!attachRef.current) return false;
      attachRef.current(blob);
      return true;
    },
    browse: () => {
      if (transcriptMode) setExpanded(false); // it hides the prompt
      if (!browseRef.current || !active || card || view.tab !== 'chat') return false;
      browseRef.current.toggle();
      return true;
    },
    toggleFollowEdits,
    walk: (dir) => {
      if (!walk || !stepRel) return false;
      walkTo(walk.single ? walk.at : walk.at + dir);
      return true;
    },
    command: (text) => runLocalCommand(text, commandCtx),
    find: () => {
      if (agent || task || runShown) closeAgent();
      setView({ tab: 'chat' });
      openFind();
    },
    transcript: transcriptMode,
    followEdits,
  };
  useEffect(() => () => void delete apis.current[id], []);

  // The active pane takes focus: the input, or the waiting box (it replaces the prompt, as in the CLI, so
  // its keys work at once). Never steals from typing outside the panes.
  useEffect(() => {
    if (!active) return;
    const sentHere = takesKeys(id); // read whatever follows, or a later push would take the keyboard for it
    if (view.tab !== 'chat' || modalOpen()) return;
    const a = document.activeElement as HTMLElement | null;
    const mine = !!a && !!a.closest(`[data-pane="${id}"]`);
    // Anything focused outside the panes (the session list, Details, a rename) keeps
    // focus; the other pane's prompt doesn't, since becoming the active pane (Alt arrows, Ctrl J, a toast)
    // means you moved here. So does a pick in the list or a key that goes to a session (takesKeys), but from a field.
    const sent = sentHere && !a?.closest('input, textarea, select, [contenteditable="true"], [role="menu"]');
    if (a && a !== document.body && !a.closest('[data-pane]') && !sent) return;
    if (s.pending) {
      if (mine && a!.closest('.pcard')) return;
      // Another window may have the focus by then. No scroll under a press: it would take the option from under the pointer.
      requestAnimationFrame(() => activeNow.current && document.querySelector<HTMLElement>(`[data-pane="${id}"] .pcard`)?.focus({ preventScroll: held }));
      return;
    }
    if (mine && a !== inputRef.current && (a!.matches('input, textarea, select') || a!.closest('.fpcol, .wf-view'))) return;
    inputRef.current?.focus({ preventScroll: true }); // it may still be rising: a scroll into view would shift the dock
  }, [active, s.busy, s.pending?.id, view.tab]);

  // Changes takes the keyboard with it: the prompt it was in is gone. A terminal does so itself (TermPane). Coming to such
  // a window, its view's own tab: a terminal would keep the keys that lead on to the next window.
  const viewWas = useRef(view.tab);
  useEffect(() => {
    const switched = viewWas.current !== view.tab;
    viewWas.current = view.tab;
    if (!active || view.tab === 'chat' || modalOpen()) return;
    const a = document.activeElement;
    if (a && a !== document.body && !a.closest('[inert]')) return;
    const pane = document.querySelector(`[data-pane="${id}"]`);
    pane?.querySelector<HTMLElement>(switched && view.tab === 'changes' ? '.rc-files' : `.tabs [data-tab="${view.tab}"]`)?.focus({ preventScroll: true });
  }, [active, view.tab]);

  const ctxPct = Math.round((s.ctxTokens / s.ctxMax) * 100);
  // The other sessions' names for '@' (stable while the names are).
  const otherKey = (lanes ?? []).filter((x) => x.id !== id).map((x) => x.name).join('\u0000');
  const otherNames = useMemo(() => (otherKey ? otherKey.split('\u0000') : []), [otherKey]);
  // Every account a session can run on (Claude ones, then the Codex and Antigravity logins), for Home's meters.
  const allAccounts = useMemo(() => [...accounts, ...(codexAccount ? [codexAccount] : []), ...(agyAccount ? [agyAccount] : [])], [accounts, codexAccount, agyAccount]);
  // The prompt strip's account cell; memoised so the Composer's props stay stable between pushes.
  // Every Claude account, then the Codex login when there is one: picking the other engine on a blank session turns
  // it into a session on that engine; with a conversation it opens a new one beside it (setLaneAccount in main).
  const accountCell = useMemo(() => {
    const opt = (aid: string, label: string, color?: string, kind: 'claude' | 'codex' | 'antigravity' = 'claude') => {
      const f = limitsByAccount[aid]?.five_hour;
      return [aid, label, f ? `5h ${Math.round(f.pct)}%` : undefined, color, kind] as [string, string, string?, string?, ('claude' | 'codex' | 'antigravity')?];
    };
    const options = [
      ...accounts.map((a) => opt(a.id, shortAccount(a.label), a.color, 'claude')),
      ...(codexAccount ? [opt(codexAccount.id, shortAccount(codexAccount.label), codexAccount.color, 'codex')] : []),
      ...(agyAccount ? [opt(agyAccount.id, shortAccount(agyAccount.label), agyAccount.color, 'antigravity')] : []),
      ['__manage', 'Manage accounts…'] as [string, string],
    ];
    return (
      <ChipSelect
        label={codexAccount || agyAccount ? 'Account for this session: a Claude account, or another agent' : 'Claude account for this session'}
        gutter="Account"
        value={s.accountId}
        options={options}
        onChange={(v) => (v === '__manage' ? openSettings() : window.quill.setLaneAccount(id, v))}
      />
    );
  }, [s.accountId, accounts, codexAccount, agyAccount, limitsByAccount, openSettings, id]);
  const tabs: LaneView['tab'][] = blankDev ? ['chat', 'terminal'] : ['chat', 'changes', 'terminal'];
  // Enter sends; while Claude works it goes in at the next step (as the CLI does). While a box waits the
  // prompt is hidden (your unsent draft stays and comes back with it).
  /** The sub-agent whose view is open (not a workflow's agent, a shell or a run): the prompt talks to it. */
  const talkTo = agent && !task && !runShown ? s.agents.find((x) => x.id === agent.id) : undefined;
  const submit = (text: string, images: PromptImage[], opts?: { queue?: boolean }) => {
    if (!text || s.pending) return;
    pinned.current = true;
    if (text.startsWith('/') && runLocalCommand(text, commandCtx)) return;
    // An agent's view is open: the prompt is a message for that agent, as in the CLI.
    if (talkTo && !text.startsWith('/')) return window.quill.messageAgent(id, talkTo.id, text, images.length ? images : undefined);
    window.quill.send(id, text, !!opts?.queue, images.length ? images : undefined);
  };
  /** Ctrl+Y's offer at the top of a new conversation (src/main modelSuccessor), asked once the models are known; when it was drawn. */
  const [successor, setSuccessor] = useState<ModelSuccessor>();
  const successorAsked = useRef(false);
  const successorAt = useRef(0);
  const blankLane = s.entries.length === 0;
  useEffect(() => {
    if (!blankLane) return setSuccessor(undefined);
    if (successorAsked.current || !s.models?.length) return;
    successorAsked.current = true;
    window.quill.modelSuccessor(id).then(
      (x) => {
        if (!x) return;
        setSuccessor(x);
        successorAt.current = Date.now();
        void window.quill.modelSuccessorMark(id, x.to, 'shown');
      },
      () => {},
    );
  }, [id, blankLane, s.models?.length]);
  /** Ctrl+Y: as the CLI's '/model <alias>' from the offer: the newer model for this session and as the default. */
  const takeSuccessor = () => {
    const x = successor;
    if (!x || !blankLane || Date.now() - successorAt.current < 1000) return false;
    setSuccessor(undefined);
    void window.quill.modelSuccessorMark(id, x.to, 'answered');
    window.quill.setModel(id, x.alias);
    void window.quill.setDefaultModel(id, x.alias);
    note('/model', `Set model to **${x.toLabel}** and saved as your default for new sessions`);
    return true;
  };
  const runShell = (cmd: string) => {
    window.quill.shell(id, cmd);
    pinned.current = true;
  };
  // Up / Ctrl+R history: what Claude Code's ~/.claude/history.jsonl has for this folder (terminal sessions
  // too), then this session's own prompts (sessions run here don't write that file).
  const [cliHistory, setCliHistory] = useState<HistoryItem[]>([]);
  useEffect(() => {
    if (s.busy) return;
    let on = true;
    window.quill.promptHistory(id).then(
      (h) => on && setCliHistory(h),
      () => {},
    );
    return () => void (on = false);
  }, [id, s.cwd, s.busy]);
  const history = useMemo<HistoryItem[]>(() => {
    const own = users.map((u) => (u.e.kind === 'user' ? { text: u.e.text, at: u.e.at ? +new Date(u.e.at) : 0 } : { text: '', at: 0 })).filter((x) => x.text);
    if (!cliHistory.length) return own;
    // A resumed terminal conversation's prompts are in both: keep one.
    const seen = new Map<string, number[]>();
    for (const h of cliHistory) seen.set(h.text, [...(seen.get(h.text) ?? []), h.at]);
    const extra = own.filter((x) => !(seen.get(x.text) ?? []).some((t) => !x.at || Math.abs(t - x.at) < 120_000));
    return [...cliHistory, ...extra];
  }, [users, cliHistory]);
  const shellRunning = useMemo(() => s.entries.some((e) => e?.kind === 'shell' && e.running), [s.entries]);
  // ---- slash commands: the '/' menu's list, and the pickers some commands open
  const cmdKey = useMemo(() => JSON.stringify(s.commands ?? []), [s.commands]);
  const commands = useMemo(() => mergeCommands(s.commands ?? [], s.engine), [cmdKey, s.engine]);
  /** The model picker replaces the prompt (as the CLI's); 'command' when /model opened it (it prints a line). */
  // Screenshots: view 'model' opens the picker on the focused session.
  const [picker, setPicker] = useState<'command' | 'key' | undefined>(INITIAL_VIEW === 'model' && active ? 'command' : undefined);
  /** A command's dialog in place of the prompt (Dialogs.tsx); cmd is what was typed. Screenshots: ?view=<name> opens one (DIALOG_VIEWS). */
  const [dialog, setDialog] = useState<{ d: DialogReq; cmd: string } | undefined>(() => (active ? DIALOG_VIEWS[INITIAL_VIEW] : undefined));
  // Details' Connectors row opens /mcp here.
  useEffect(() => {
    const fn = (e: Event) => (e as CustomEvent<{ laneId: string }>).detail.laneId === id && setDialog({ d: { kind: 'mcp' }, cmd: '/mcp' });
    window.addEventListener(MCP_EVENT, fn);
    return () => window.removeEventListener(MCP_EVENT, fn);
  }, [id]);
  // A gallery's Pick in this session's chat (ChatImages): sends its words as your message.
  const submitRef = useRef(submit);
  submitRef.current = submit;
  useEffect(() => {
    const fn = (e: Event) => {
      const d = (e as CustomEvent<{ laneId: string; text: string }>).detail;
      if (d.laneId === id && d.text) submitRef.current(d.text, []);
    };
    window.addEventListener(SEND_EVENT, fn);
    return () => window.removeEventListener(SEND_EVENT, fn);
  }, [id]);
  const note = (cmd: string, text: string) => window.quill.note(id, text, cmd);
  /**
   * The side note over the prompt (never part of the conversation); one at a time. /btw's answer, or
   * /codex-review's review (tag 'codex': live progress, its model and time, and Send to Claude).
   */
  const [btw, setBtw] = useState<{ tag: 'btw' | 'codex' | 'opinion' | 'ask'; q: string; text?: string; error?: string; n: number; progress?: string; meta?: string; by?: OpinionBy; what?: OpinionWhat; choose?: OpinionBy[] }>();
  /** Second opinion: the agents that can review this session's work (the others, signed in). */
  const own: OpinionBy = s.engine ?? 'claude';
  const reviewers = useMemo(
    () => (['claude', 'codex', 'antigravity'] as OpinionBy[]).filter((b) => b !== own && (b === 'claude' ? accounts.length > 0 : b === 'codex' ? !!codexAccount : !!agyAccount)),
    [own, accounts.length, codexAccount, agyAccount],
  );
  const btwSeq = useRef(0);
  const askOpinionRef = useRef<(by: OpinionBy | undefined, what: OpinionWhat) => void>(() => {});
  const askBtw = (q: string) => {
    markBtwUsed();
    if (btw && btw.tag !== 'btw' && !btw.text && !btw.error) window.quill.secondOpinionCancel(id);
    const n = ++btwSeq.current;
    setBtw({ tag: 'btw', q, n });
    window.quill.btw(id, q).then(
      (r) => btwSeq.current === n && (r.text || r.error) && setBtw({ tag: 'btw', q, n, ...r }),
      (e) => btwSeq.current === n && setBtw({ tag: 'btw', q, n, error: `Failed to get response: ${String(e?.message ?? e)}` }),
    );
  };
  /** A review by another agent in the note: by undefined with several to pick from shows the pick first. */
  const askOpinion = (by: OpinionBy | undefined, what: OpinionWhat, tag: 'codex' | 'opinion' | 'ask' = 'opinion') => {
    if (btw?.tag === 'btw') window.quill.btwCancel(id);
    else if (btw && !btw.text && !btw.error && !btw.choose) window.quill.secondOpinionCancel(id);
    const n = ++btwSeq.current;
    const q = 'plan' in what ? 'the plan' : 'ask' in what ? what.ask : what.changes || 'the uncommitted changes';
    const pick = by ?? (reviewers.length === 1 ? reviewers[0] : undefined);
    if (!pick) {
      if (reviewers.length) return setBtw({ tag, q, n, what, choose: reviewers });
      return setBtw({ tag, q, n, error: 'No other agent is signed in: sign in to Codex or Antigravity in Settings > Accounts.' });
    }
    setBtw({ tag, q, n, by: pick, what });
    window.quill.secondOpinion(id, pick, what).then(
      (r) => btwSeq.current === n && setBtw({ tag, q, n, by: pick, what, text: r.text, error: r.error, meta: [r.model, r.ms && `${Math.round(r.ms / 1000)}s`].filter(Boolean).join(' · ') }),
      (e) => btwSeq.current === n && setBtw({ tag, q, n, by: pick, what, error: `Review failed: ${String(e?.message ?? e)}` }),
    );
  };
  askOpinionRef.current = askOpinion;
  const askCodex = (args: string) => askOpinion('codex', { changes: args }, 'codex');
  /** /second-opinion [agent] [scope]: the changes, by the agent named first (else the only one, else a pick). */
  const askSecond = (args: string) => {
    const m = args.trim().match(/^(claude|codex|antigravity|agy|gemini|gpt)\b\s*(.*)$/i);
    const word = m?.[1].toLowerCase();
    const by: OpinionBy | undefined = !word ? undefined : word === 'agy' || word === 'gemini' ? 'antigravity' : word === 'gpt' ? 'codex' : (word as OpinionBy);
    if (by === own) return void say(`This session is already ${AGENT_NAME[own]}: ask ${reviewers.map((b) => AGENT_NAME[b]).join(' or ') || 'another agent'}`);
    askOpinion(by, { changes: (m ? m[2] : args).trim() });
  };
  /** /ask <agent> <question>: any agent, this session's own included, answers from the code, read-only, in the note. */
  const askAgent = (args: string) => {
    const m = args.trim().match(/^(claude|codex|antigravity|agy|gemini|gpt)\b\s*([\s\S]*)$/i);
    const word = m?.[1].toLowerCase();
    const by: OpinionBy | undefined = !word ? undefined : word === 'agy' || word === 'gemini' ? 'antigravity' : word === 'gpt' ? 'codex' : (word as OpinionBy);
    if (!by || !m?.[2].trim()) return void say('Usage: /ask <codex|agy|claude> <question>');
    const signed = by === 'claude' ? accounts.length > 0 : by === 'codex' ? !!codexAccount : !!agyAccount;
    if (!signed) return void say(`${AGENT_NAME[by]} is not signed in: Settings > Accounts`);
    askOpinion(by, { ask: m[2].trim() }, 'ask');
  };
  /**
   * Critique & revise (ADR 0032): another agent reviews the plan or the changes, the review goes to this session's
   * agent, and once it has revised (a new plan box, or its turn ended) the same reviewer looks again; it stops when
   * the reviewer's verdict is OK, or after REVISE_ROUNDS revisions. Esc stops it.
   */
  const [revise, setRevise] = useState<{ round: number; what: OpinionWhat; by?: OpinionBy; sent?: boolean; planId?: number }>();
  const startRevise = (what: OpinionWhat) => {
    setRevise({ round: 1, what });
    askOpinion(undefined, { ...what, loop: true } as OpinionWhat);
  };
  const startReviseRef = useRef(startRevise);
  startReviseRef.current = startRevise;
  // A review came back: OK ends the loop; otherwise it goes to the agent, unless the rounds are used up.
  useEffect(() => {
    if (!revise || revise.sent || !btw?.text || !btw.by || !btw.what || !('loop' in btw.what) || !btw.what.loop) return;
    const who = AGENT_NAME[btw.by];
    if (verdictOf(btw.text) === 'ok') {
      setRevise(undefined);
      return void say(`Critique & revise: ${who} has nothing blocking${revise.round > 1 ? ` after ${revise.round - 1} ${revise.round === 2 ? 'revision' : 'revisions'}` : ''}`);
    }
    if (revise.round > REVISE_ROUNDS) {
      setRevise(undefined);
      return void say(`Critique & revise: stopped after ${REVISE_ROUNDS} revisions; ${who}'s last review is in the note`);
    }
    setRevise({ ...revise, by: btw.by, sent: true, planId: s.pending?.tool === 'ExitPlanMode' ? s.pending.id : undefined });
    sendReview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [btw?.text]);
  // The agent revised: a new plan box (plan), or its turn ended (changes). The same reviewer looks again.
  const reviseBusy = useRef(s.busy);
  useEffect(() => {
    const was = reviseBusy.current;
    reviseBusy.current = s.busy;
    if (!revise?.sent || !revise.by) return;
    let next: OpinionWhat | undefined;
    if ('plan' in revise.what) {
      if (s.pending?.tool === 'ExitPlanMode' && s.pending.id !== revise.planId) next = { plan: String(s.pending.input.plan ?? '') };
      else if (was && !s.busy) return void (setRevise(undefined), say('Critique & revise: the plan was not proposed again, so the loop stopped'));
    } else if (was && !s.busy && !s.pending) next = revise.what;
    if (!next) return;
    setRevise({ round: revise.round + 1, what: next, by: revise.by });
    askOpinion(revise.by, { ...next, loop: true } as OpinionWhat);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.busy, s.pending?.id]);
  // The plan box's Second opinion.
  useEffect(() => {
    const fn = (e: Event) => {
      const d = (e as CustomEvent<{ laneId: string; plan?: string; changes?: string; by?: OpinionBy; loop?: boolean }>).detail;
      if (d.laneId !== id) return;
      const what: OpinionWhat = d.plan !== undefined ? { plan: d.plan } : { changes: d.changes ?? '' };
      if (d.loop) startReviseRef.current(what);
      else askOpinionRef.current(d.by, what);
    };
    window.addEventListener(OPINION_EVENT, fn);
    return () => window.removeEventListener(OPINION_EVENT, fn);
  }, [id]);
  // Screenshots: view 'codex-review' opens the review note (main's fixed demo review) on the focused session.
  useEffect(() => {
    if (INITIAL_VIEW === 'codex-review' && active) askCodex('');
    if (INITIAL_VIEW === 'second-opinion' && active) askOpinion(undefined, { plan: 'demo' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // A pane leaves the kept set (KEEP_MOUNTED): its review has nowhere to land, so it stops rather than run unseen.
  const reviewRunning = useRef(false);
  reviewRunning.current = !!btw && btw.tag !== 'btw' && !btw.text && !btw.error && !btw.choose;
  useEffect(() => () => void (reviewRunning.current && window.quill.secondOpinionCancel(id)), [id]);
  // What a running review is doing ('git diff --stat'), shown under its question.
  useEffect(
    () => window.quill.onCodexProgress((lane, line) => lane === id && setBtw((b) => (b && b.tag !== 'btw' && !b.text && !b.error ? { ...b, progress: line } : b))),
    [id],
  );
  const dismissBtw = () => {
    btwSeq.current++;
    if (btw && btw.tag !== 'btw') window.quill.secondOpinionCancel(id);
    else window.quill.btwCancel(id);
    setBtw(undefined);
  };
  /** Send to Claude: the review as a prompt; Claude checks the findings rather than taking them on trust. */
  const sendReview = () => {
    if (!btw?.text || !btw.by) return;
    const who = btw.by === 'codex' ? 'Codex (GPT)' : AGENT_NAME[btw.by];
    if (btw.what && 'ask' in btw.what) {
      window.quill.send(id, `I asked ${who} (read-only, it read the code but not our conversation): ${btw.q}\n\nIts answer is below. Weigh it against what you know; use what holds up and say what you disagree with.\n\n<answer from="${who}">\n${btw.text}\n</answer>`);
      return dismissBtw();
    }
    if (btw.what && 'plan' in btw.what) {
      const text = `${who} gave a second opinion on your plan. Check each point against the code, revise the plan where it is right, and say which points you rejected and why.\n\n<second-opinion>\n${btw.text}\n</second-opinion>`;
      // While the plan waits for approval this is 'No, keep planning' with these words; after, a plain message.
      if (s.pending?.tool === 'ExitPlanMode') window.quill.respond(id, s.pending.id, { behavior: 'deny', message: text, typed: true, user: true });
      else window.quill.send(id, text);
      return dismissBtw();
    }
    const what = btw.q === 'the uncommitted changes' ? 'of the uncommitted changes' : `(${btw.q})`;
    const tag = btw.tag === 'codex' ? 'codex-review' : 'second-opinion';
    window.quill.send(id, `${who} did a code review ${what}. Check each finding against the code: fix the ones that are real, and say which you rejected and why.\n\n<${tag}>\n${btw.text}\n</${tag}>`);
    dismissBtw();
  };
  /** Esc's first job: close the /btw note, else cancel a waiting automatic continue. */
  const onEsc = (): boolean => {
    if (revise) setRevise(undefined);
    if (btw) return dismissBtw(), true;
    if (s.autoContinueAt) return void window.quill.cancelAutoContinue(id), true;
    return false;
  };
  const commandCtx = {
    laneId: id,
    s,
    commands,
    note,
    say,
    send: (t: string) => window.quill.send(id, t),
    openSettings,
    openDialog: (d: DialogReq, cmd: string) => setDialog({ d, cmd }),
    btw: askBtw,
    codexReview: askCodex,
    secondOpinion: askSecond,
    ask: askAgent,
    race: (args: string) => {
      say('Starting the race…');
      void window.quill.startRace(id, args).then((err) => say(err ?? 'Both agents are working on it'), () => say('The race could not start'));
    },
    openModelPicker: () => setPicker('command'),
    rewind: () => rewindLast(),
    startRename: () => (me ? setRenaming(true) : say('Nothing to rename yet')),
    showChanges: () => (blankDev ? say('Pick a project first to see its changes') : setView({ tab: 'changes' })),
    exit: onExit,
  };
  /** A dialog closed: the prompt comes back; its result line prints under the command, as the CLI's. */
  const dialogDone = (text?: string) => {
    const cmd = dialog?.cmd;
    setDialog(undefined);
    requestAnimationFrame(() => inputRef.current?.focus());
    if (text && cmd) note(cmd, text);
  };
  const renderDialog = (d: DialogReq) => {
    switch (d.kind) {
      case 'settings':
        return <SettingsDialog laneId={id} s={s} name={me?.name} tab={d.tab} onDone={dialogDone} />;
      case 'help':
        return <HelpDialog commands={commands} onDone={dialogDone} />;
      case 'permissions':
        return <PermissionsDialog laneId={id} s={s} onDone={dialogDone} />;
      case 'mcp':
        return <McpDialog laneId={id} s={s} onDone={dialogDone} />;
      case 'tasks':
        return <TasksDialog laneId={id} s={s} onOpenTask={openTask} onOpenAgent={openAgent} onDone={dialogDone} />;
      case 'resume':
        return <ResumePane laneId={id} cwd={s.cwd} home={s.home} branch={me?.branch} query={d.query} live={(sid) => liveLane(sid, id)} onDone={dialogDone} />;
      case 'memory':
        return <MemoryDialog laneId={id} engine={s.engine} files={d.files} cwd={s.cwd} home={s.home} onOpen={openMemoryFile} onDone={dialogDone} />;
      case 'effort':
        return (
          <EffortDialog
            current={effectiveEffort(s)}
            onPick={(level, save) => {
              window.quill.setEffort(id, level);
              if (save) void window.quill.setDefaultEffort(id, level);
              dialogDone(`Set effort level to ${level}${save ? ' (saved as your default for new sessions)' : ' (this session only)'}: ${EFFORT_TEXT[level] ?? ''}`);
            }}
            onDone={dialogDone}
          />
        );
      case 'export':
        return <ExportDialog laneId={id} onDone={dialogDone} />;
      case 'copy':
        return <CopyPicker laneId={id} text={d.text} onDone={dialogDone} />;
      case 'hooks':
        return <HooksDialog laneId={id} home={s.home} onDone={dialogDone} />;
      case 'thinking':
        return (
          <ThinkingDialog
            on={s.thinking !== false}
            midConversation={s.entries.some((e) => e?.kind === 'assistant')}
            onPick={(on) => {
              window.quill.setThinking(id, on);
              dialogDone();
              // The CLI's feedback notice: 'Thinking on' (suggestion colour) / 'Thinking off', 3 s.
              flashNotice(`Thinking ${on ? 'on' : 'off'}`, on ? 'foot-sugg' : undefined);
            }}
            onDone={dialogDone}
          />
        );
      case 'add-dir':
        return <AddDirDialog laneId={id} engine={s.engine} initial={d.path} onDone={dialogDone} phrase={(dir, remember) => `Added **${dir}** as a working directory${remember ? ' and saved to local settings' : ' for this session'}`} />;
    }
  };
  const pickerDone = (r?: ModelPick) => {
    const from = picker;
    setPicker(undefined);
    requestAnimationFrame(() => inputRef.current?.focus());
    if (!r) return;
    const before = effectiveEffort(s) ?? 'auto';
    const modelChanged = r.model !== s.modelChoice;
    const effortChanged = r.effort !== before;
    if (modelChanged) window.quill.setModel(id, r.model);
    if (effortChanged) window.quill.setEffort(id, r.effort === 'auto' ? 'default' : r.effort);
    if (r.save) void window.quill.setDefaultModel(id, r.model);
    // The CLI's confirmation: 'Set model to X and saved as your default for new sessions' / '... for this session only'.
    const eff = r.effort === 'auto' ? '' : ` with **${r.effort}** effort`;
    const text = `Set model to **${r.label}**${r.save ? ' and saved as your default for new sessions' : ' for this session only'}${eff}`;
    if (from === 'command') note('/model', text);
    else say(text.replace(/\*\*/g, ''));
  };
  openMemoryRef.current = (path: string) => openMemoryFile(path);
  const openMemoryFile = (path: string) => {
    const cmd = dialog?.cmd ?? '/memory';
    setDialog(undefined);
    requestAnimationFrame(() => inputRef.current?.focus());
    if (!/\.md$/i.test(path)) return window.quill.openMemoryFile(id, path); // the auto-memory folder
    const root = s.root.replace(/\\/g, '/').replace(/\/$/, '') + '/';
    const p = path.replace(/\\/g, '/');
    // Always the app's own editor (preview column): inside the project by its relative path, anything else (your
    // ~/.claude/CLAUDE.md) by its absolute path, which main allows only for this session's memory files.
    if (!blankDev && p.toLowerCase().startsWith(root.toLowerCase())) setView({ tab: 'chat', file: p.slice(root.length), line: undefined });
    else setView({ tab: 'chat', file: path, line: undefined });
    note(cmd, `Opened memory file at ${tilde(path, s.home)}`);
  };
  /** Esc Esc on an empty prompt: the rewind menu on your last message, as in the CLI. */
  const rewindLast = () => {
    if (s.busy) return;
    if (!rewindItems.length) return say('Nothing to rewind yet');
    setPickRewind(true);
  };
  /** Your messages a rewind can go back to (the message selector's rows). */
  const rewindItems = useMemo(() => s.entries.flatMap((e) => (e?.kind === 'user' && e.uuid && e.id !== undefined ? [{ id: e.id, text: e.text, at: e.at }] : [])), [s.entries]);
  /** Down from an empty prompt: into the agents list under it (PaneAgents, when it lists any), or the start screen's picks. */
  const downFromEmpty = (): boolean => {
    const panel = inputRef.current?.closest('.dock')?.querySelector<HTMLElement>('.agent-panel');
    const row = panel ? panel.querySelector<HTMLElement>('.agent-pick') : !s.entries.length ? scroller.current?.querySelector<HTMLElement>('.pick') : null;
    if (!row) return false;
    row.focus();
    return true;
  };
  const mine = yourQueue(s.queue, me?.wrapup);
  /** Up in an empty prompt with messages queued: all of them come back into the prompt to edit (the CLI's way). */
  const pullBackAll = () => {
    for (const q of [...mine].reverse()) window.quill.unqueue(id, q.i);
    setInput(mine.map((q) => q.text).join('\n'));
    setTimeout(() => inputRef.current?.focus(), 0);
  };
  const pullBack = (i: number) => {
    const q = s.queue[i];
    window.quill.unqueue(id, i);
    setInput((v) => (v.trim() ? `${v.replace(/\s+$/, '')}\n${q}` : q));
    setTimeout(() => inputRef.current?.focus(), 0);
  };
  /** The CLI's resting placeholders: queued messages, else 'Try "…"' on a fresh session. */
  const placeholder = mine.length
    ? 'Press up to edit queued messages'
    : s.suggestion ?? (!s.busy ? `Message ${me?.name ?? 'Claude'}` : undefined);
  /** The start screen is about to replace this blank session: what is typed goes along. */
  const takeAlong = () => (carry.current = { text: draft.get(), at: Date.now() });
  /** Shift+Up / Shift+Down: effort up / down over the model's levels (the CLI's 'change effort'). */
  const stepEffort = (dir: 1 | -1) => {
    const row = s.models?.find((m) => m.value === s.modelChoice) ?? s.models?.find((m) => m.value === s.model);
    if (row && !row.effort) return;
    const steps = row?.levels?.length ? row.levels : ['low', 'medium', 'high', 'xhigh', 'max'];
    const cur = effectiveEffort(s) ?? 'high';
    const i = steps.indexOf(cur);
    const next = steps[Math.max(0, Math.min(steps.length - 1, (i < 0 ? steps.indexOf('high') : i) + dir))];
    if (next && next !== cur) window.quill.setEffort(id, next);
  };
  /** Ctrl+X Ctrl+K: stop every background agent, as the CLI's. */
  const killAgents = () => {
    const bg = s.agents.filter((a) => a.background && a.status === 'running');
    if (!bg.length) return false;
    for (const a of bg) void window.quill.stopTask(id, a.id);
    return true;
  };
  // Retry: an error (or an interrupt) since your last message, and nothing running.
  const retry = useMemo(() => {
    if (s.busy || !s.lastPrompt) return false;
    for (let i = s.entries.length - 1; i >= 0; i--) {
      const e = s.entries[i];
      if (!e || e.kind === 'user') return false;
      if (e.kind === 'error' || (e.kind === 'info' && e.text.startsWith('Interrupted ·'))) return true;
    }
    return false;
  }, [s.busy, s.lastPrompt, s.entries]);
  // The live turn for Studio's tuning dial, read each frame through a ref so the Composer skips these pushes.
  const pulse = useRef<Pulse | null>(null);
  pulse.current = { tokens: s.turnTokens, idle: !!s.thinkingAt || s.streamDir === 'up', error: !!s.retry, calls: callSig(s.entries) };
  // Stable callbacks for the memoised Composer and header pieces (each calls this render's function).
  /** The pane's style: its grid area plus its tab colour (--tab; only the rail draws with it now). */
  const tabColor = me?.color;
  const scope = useDisplayScope(display);
  const paneStyle = useMemo<React.CSSProperties>(
    () => ({ ...scope, ...(hidden ? HIDDEN_PANE : { ...area, ...(tabColor && { '--tab': tabColor }) }) }) as React.CSSProperties,
    [hidden, area, tabColor, scope],
  );
  // The pinned prompt, from the first frame on (before the rows are measured, the latest), so it never moves them.
  const lastUser = users[users.length - 1]?.e;
  const pin = agent || task || runShown || lastUser?.kind !== 'user' ? undefined : (sticky ?? { text: lastUser.text, eid: String(lastUser.id), last: true });
  const cb = useStable({
    onFill: () => {
      const el = scroller.current;
      const recapRow = el && s.recap && (!pinned.current || recapWanted.current) ? (el.querySelector('[data-recap]') as HTMLElement | null) : null;
      if (recapRow) recapWanted.current = false;
      if (el && recapRow) (el.scrollTop = Math.max(0, topIn(el, recapRow) - 24)), (pinned.current = false);
      else if (el && pinned.current) el.scrollTop = el.scrollHeight;
      setFilled((n) => n + 1);
      measure();
    },
    onEsc,
    submit,
    runShell,
    pullBackAll,
    pullBack,
    unqueue: (i: number) => window.quill.unqueue(id, i),
    cancelWrapup: () => window.quill.wrapupCancel(id),
    cycleMode: () => window.quill.cycleMode(id),
    showContext: (el: HTMLElement) => openContext(id, el),
    interrupt: () => window.quill.interrupt(id),
    rewindLast,
    downFromEmpty,
    modelPicker: () => setPicker('key'),
    thinking: () => setDialog({ d: { kind: 'thinking' }, cmd: '' }),
    exit: () => onExit(),
    shortcuts: () => setShortcuts((x) => !x),
    stepEffort,
    fast: () => (s.busy ? say('Wait for the turn to finish to toggle fast mode') : window.quill.send(id, '/fast')),
    killAgents,
    takeSuccessor,
    toAsk: () => {
      setView({ tab: 'chat' });
      requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-pane="${id}"] .pcard`)?.focus());
    },
    agentMain: () => {
      setAgentId(undefined);
      setTaskId(undefined);
      setRunId(undefined);
    },
    focusInput: () => inputRef.current?.focus(),
    review: () => {
      setView({ tab: 'chat' });
      focusSession(id);
    },
    jumpTo,
    quote: (text: string) => {
      if (transcriptMode) setExpanded(false); // it hides the prompt
      setInput((v) => withQuote(v, text));
      setTimeout(() => {
        const t = inputRef.current;
        if (!t) return;
        t.focus();
        t.setSelectionRange(t.value.length, t.value.length);
        t.scrollTop = t.scrollHeight;
      }, 0);
    },
  });

  return (
    <section
      className={`pane${active ? ' active' : ''}${s.pending ? ' waiting' : ''}${split ? ' split' : ''}${still ? ' still' : ''}${card ? ' carded' : ''}${me?.color ? ' tabbed' : ''}`}
      data-pane={id}
      data-palette={display}
      style={paneStyle}
      inert={hidden}
      aria-hidden={hidden || undefined}
      aria-label={me?.name ?? 'Session'}
      onMouseDownCapture={onPress}
      onFocusCapture={(e) => (e.target as Element).closest('.qw-mark') || focusMe()}
      onClickCapture={onClickCapture}
      onClick={afterClick}
      onDragOver={(e) => {
        if (view.tab === 'chat' && (e.dataTransfer.types.includes('Files') || e.dataTransfer.types.includes(FILE_DRAG))) e.preventDefault();
      }}
      onDrop={(e) => {
        if (view.tab !== 'chat') return;
        // A file dragged from the rail's tree: @path in this session's prompt (the tree shows the active session).
        const tree = e.dataTransfer.getData(FILE_DRAG);
        if (tree) {
          e.preventDefault();
          try {
            const d = JSON.parse(tree) as { laneId?: string; rel: string };
            if (d.laneId === id) apis.current[id]?.mention(d.rel);
            else say("That file is in another session's project");
          } catch {
            /* not ours */
          }
          return;
        }
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        if (!active) flushSync(() => focusSession(id)); // an inert prompt takes no text
        // Read now: with a box up, or in a session that is followed, there is no prompt to put it in.
        if (dropRef.current) dropRef.current(e.dataTransfer);
        else say(s.follow ? 'This session is read-only here' : 'Answer the box first, then drop the file');
      }}
    >
      <TickPause.Provider value={!!hidden}>
      <PaneDisplay.Provider value={display}>
      {/* ------------------------------------------------ lane header: live state + actions (pane design B) */}
      <div
        className="lane-head pnx-head"
        onMouseDown={(e) => freeHead(e) && e.preventDefault()} // the keyboard stays, and a double-click selects no words
        onDoubleClick={(e) => {
          // From a card: its first click already made it the large one.
          if (freeHead(e) && pressed.current.large === !!large) onFocusMode?.();
        }}
      >
        <PaneLamp status={me?.status ?? 'idle'} />
        <WindowTabs id={id} active={active} renaming={renaming} onRename={setRenaming} />
        <span className="pnx-pad" />
        <div className="pnx-info">
          <PaneNow me={me} pending={s.pending} onOpen={cb.toAsk} />
          <span className="pnx-where" title={`${s.root}${s.branch ? `\n${s.branch}` : ''}`}>
            {!split && (blankDev ? tilde(s.cwd, s.home) : base(s.root))}
            {!split && s.branch && ' · '}
            {s.branch}
            {s.dirty && <span className="dirty-dot" title="Uncommitted changes" />}
          </span>
        </div>
        <WindowMeters id={id} active={active} limits={limitsByAccount} />
        {tabs.length > 1 && (
          <div
            className="tabs"
            role="tablist"
            aria-label="Session view"
            onKeyDown={(e) => {
              if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
              if (e.altKey || e.ctrlKey) return;
              e.preventDefault();
              e.stopPropagation();
              const next = tabs[(tabs.indexOf(view.tab) + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
              const list = e.currentTarget;
              setView({ tab: next });
              requestAnimationFrame(() => list.querySelector<HTMLElement>(`[data-tab="${next}"]`)?.focus());
            }}
          >
            {tabs.map((t, n) => (
              <button
                key={t}
                role="tab"
                data-tab={t}
                aria-label={t === 'changes' && edited.length ? `Changes, ${edited.length}` : TAB_LABEL[t]}
                aria-selected={view.tab === t}
                tabIndex={view.tab === t ? 0 : -1}
                title={tabTitle(t, n + 1, me)}
                onClick={(e) => {
                  if (e.detail) e.currentTarget.blur(); // by mouse: the view takes the keyboard. By key it stays on the tabs.
                  setView({ tab: t });
                }}
              >
                <TabLamp tab={t} me={me} />
                <Ico n={TAB_ICON[t]} size={14} />
                <span className="pnx-tw">{TAB_LABEL[t]}</span>
                {t === 'changes' && edited.length > 0 && (
                  <span className="count" title={`${edited.length} ${edited.length === 1 ? 'file' : 'files'} edited in this session`}>{edited.length}</span>
                )}
              </button>
            ))}
          </div>
        )}
        {/* 'Ctrl 1', not '1': beside 'Changes 1' that read as a second count. */}
        {split && ctrlN && <span className="pnx-key" title={`Ctrl ${ctrlN} focuses this session`}>Ctrl {ctrlN}</span>}
        {(onSplit || onFocusMode || closePane) && <span className="pnx-sep" aria-hidden="true" />}
        {onSplit && (
          <button
            className="icon-btn pnx-act"
            aria-label={split ? 'Add a session to the grid' : 'Split (Ctrl+\\)'}
            title={split ? 'Add a session beside this one (up to four)' : 'Split: show another session beside this one (Ctrl+\\)'}
            onClick={onSplit}
          >
            {split ? Icon.grid(14) : Icon.split(14)}
          </button>
        )}
        {onFocusMode && (
          <button className="icon-btn pnx-act pnx-focus" aria-pressed={!!large} aria-label={focusWord(!!large)} title={`${focusWord(!!large)} (Ctrl+Shift+M, or double-click the header)`} onMouseDown={(e) => e.preventDefault()} onClick={onFocusMode}>
            <Ico n={large ? 'shrink' : 'grow'} size={13} />
          </button>
        )}
        {closePane && (
          <button className="icon-btn pnx-act pane-close" aria-label="Close this window (its sessions keep running)" title="Close this window (its sessions keep running)" onClick={closePane}>{Icon.close(11)}</button>
        )}
      </div>

      {card && me && <PaneCard s={s} me={me} onReview={cb.review} />}
      {still && !trusting && <WaitingMark draft={draft} queued={mine.length} left={lit.current} onGo={() => focusSession(id, true)} />}
      <TickPause.Provider value={away}>
      <div className="plate" inert={card}>
        {view.tab === 'chat' && (
          <div className="fpcol-row">
          <div className="fpcol-chat">
            <PaneGoal laneId={id} />
            <div className="transcript-wrap">
              {pin && (
                <StickyPrompt
                  text={pin.text}
                  now={nowHeader}
                  last={pin.last}
                  eid={pin.eid}
                  entries={s.entries}
                  busy={s.busy}
                  startedAt={s.startedAt}
                  scroll={scrollEl}
                  onJump={cb.jumpTo}
                  onLeave={cb.focusInput}
                />
              )}
              {agent ? (
                <AgentView
                  key={agent.id}
                  laneId={id}
                  a={agent}
                  agents={agentsById}
                  expanded={expanded}
                  renderCall={(c) => <ToolRow c={c} expanded={expanded} />}
                  onBack={closeAgent}
                  onOpen={openAgent}
                >
                  {s.pending && (
                    <OpenFile.Provider value={openFile}>
                      <PendingCard key={`${id}:${s.pending.id}`} laneId={id} p={shotPlan(s.pending)} waiting={s.waiting} active={active} root={s.root} home={s.home} prePlan={s.prePlanMode} agent={engineLabel(s.engine ?? 'claude')} engine={s.engine} canBypass={s.canBypass} respond={(d) => window.quill.respond(id, s.pending!.id, d)} />
                    </OpenFile.Provider>
                  )}
                </AgentView>
              ) : task ? (
                <TaskView key={task.id} laneId={id} t={task} onBack={closeAgent} />
              ) : runShown ? (
                <WorkflowView
                  key={runKey(runShown)}
                  laneId={id}
                  r={runShown}
                  mem={runMem(runShown)}
                  expanded={expanded}
                  initialOpen={INITIAL_VIEW === 'workflow-run' ? runShown.agents.find((a) => a.state === 'running')?.id : undefined}
                  renderCall={(c) => <ToolRow c={c} expanded={expanded} />}
                  onBack={closeAgent}
                  onAgent={openRunAgent}
                >
                  {s.pending && (
                    <OpenFile.Provider value={openFile}>
                      <PendingCard key={`${id}:${s.pending.id}`} laneId={id} p={shotPlan(s.pending)} waiting={s.waiting} active={active} root={s.root} home={s.home} prePlan={s.prePlanMode} agent={engineLabel(s.engine ?? 'claude')} engine={s.engine} canBypass={s.canBypass} respond={(d) => window.quill.respond(id, s.pending!.id, d)} />
                    </OpenFile.Provider>
                  )}
                </WorkflowView>
              ) : (
              <div
                ref={scrollRef}
                className={`transcript tx-rows${edge.top && !pin ? ' fade-top' : ''}${edge.bottom ? ' fade-bottom' : ''}`}
                tabIndex={-1}
                onScroll={(ev) => {
                  const el = ev.currentTarget;
                  if (!el.clientHeight) return; // hidden (display none): keep where it was
                  // Only a move up unpins: growth landing between our snap and this event (an image, an agent card,
                  // the dock growing) leaves the bottom far away without you scrolling, so re-snap instead.
                  const atEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
                  const movedUp = el.scrollTop < lastTop.current - 1;
                  if (atEnd) pinned.current = true;
                  else if (movedUp) (pinned.current = false), (recapWanted.current = false);
                  else if (pinned.current) el.scrollTop = el.scrollHeight;
                  lastTop.current = el.scrollTop;
                  if (pinned.current) seenAt.current = undefined;
                  else seenAt.current ??= msgCount;
                  measure();
                }}
              >
                {resuming ? (
                  <ResumingLine title={resuming.title} size={resuming.size} since={resuming.since} />
                ) : s.entries.length === 0 ? (
                  <Start
                    s={s}
                    successor={successor}
                    lanes={lanes ?? NO_LANES}
                    projects={projects}
                    onRetarget={(dir) => { takeAlong(); window.quill.retargetLane(id, dir); }}
                    onAccount={(aid) => {
                      const kind = allAccounts.find((a) => a.id === aid)?.kind;
                      if (kind !== s.engine) takeAlong(); // another agent: a new session in this one's place
                      window.quill.setLaneAccount(id, aid);
                    }}
                    onProject={(pid) => {
                      const norm = (x: string) => x.replace(/[\\/]+$/, '').replace(/\//g, '\\').toLowerCase();
                      const dir = projects?.find((x) => x.id === pid)?.folders[0];
                      if (dir && norm(dir) !== norm(s.root)) takeAlong(); // its folder: a new session in this one's place
                      window.quill.startInProject(id, pid);
                    }}
                    onWorktree={() => { takeAlong(); window.quill.moveToWorktree(id); }}
                    onPrompt={(text) => {
                      setInput((v) => withStarter(v, text));
                      setTimeout(() => inputRef.current?.focus(), 0);
                    }}
                    onExit={cb.focusInput}
                    onModel={cb.modelPicker}
                    onEffort={cb.stepEffort}
                    onMode={cb.cycleMode}
                    onAccounts={openSettings}
                    commands={commands}
                    accounts={allAccounts}
                    limitsByAccount={limitsByAccount}
                  />
                ) : (
                  <OpenFile.Provider value={openFile}>
                    <ColsCtx.Provider value={cols}>
                      <DraftLane.Provider value={id}>
                      <EditedFiles.Provider value={edited}>
                      <Transcript
                        entries={s.entries}
                        busy={s.busy}
                        expanded={expanded}
                        recap={s.recap}
                        recapAt={recapAt}
                        unseenAt={unseenAt}
                        unseenN={unseenN}
                        tmCap={tmCap}
                        asking={s.pending?.toolUseId}
                        agentsById={agentsById}
                        runsByTool={runsByTool}
                        openRows={shownRows}
                        toggleRow={toggleRow}
                        toggleGroup={toggleGroup}
                        rewind={rewind}
                        quote={cb.quote}
                        openAgent={openAgent}
                        openRun={openRun}
                        pend={pend}
                        onFill={cb.onFill}
                      />
                      </EditedFiles.Provider>
                      </DraftLane.Provider>
                    </ColsCtx.Provider>
                    {retry && s.autoContinueAt !== undefined && <AutoContinue at={s.autoContinueAt} />}
                    {retry && (
                      <div className="retry-row">
                        <button className="btn" onClick={() => window.quill.retryLane(id)}>{s.autoContinueAt !== undefined ? 'Continue now' : 'Retry'}</button>
                        <span className="faint ellipsis">{s.lastPrompt}</span>
                      </div>
                    )}
                    {s.pending && !(INITIAL_VIEW === 'model' && picker) && !(DIALOG_VIEWS[INITIAL_VIEW] && dialog) && (
                      <PendingCard key={`${id}:${s.pending.id}`} laneId={id} p={shotPlan(s.pending)} waiting={s.waiting} active={active} root={s.root} home={s.home} prePlan={s.prePlanMode} agent={engineLabel(s.engine ?? 'claude')} engine={s.engine} canBypass={s.canBypass} respond={(d) => window.quill.respond(id, s.pending!.id, d)} />
                    )}
                    {/* Pane design D: a box in a split pane without the keyboard takes no keys until the pane is focused. */}
                    {s.pending && still && (
                      <div className="pnx-wait-hint">{'❯'} click{ctrlN ? ` or Ctrl+${ctrlN}` : ''} to answer here</div>
                    )}
                  </OpenFile.Provider>
                )}
                <ColsProbe onCols={setCols} />
              </div>
              )}
              {!agent && !task && !runShown && search && !transcriptMode && (
                <FindBar
                  q={search.q}
                  at={matchN ? ((search.idx % matchN) + matchN) % matchN : 0}
                  n={matchN}
                  low={!!pin}
                  focus={findAt}
                  onQuery={(q) => setSearch({ q, editing: false, idx: 0 })}
                  onStep={(d) => setSearch({ ...search, idx: search.idx + d })}
                  onClose={closeFind}
                />
              )}
              {!agent && !task && !runShown && s.entries.length > 0 && <QuotePill scroll={scrollEl} onQuote={cb.quote} />}
              {!agent && !task && !s.pending && s.entries.length > 0 && edge.bottom && !pinned.current && (
                <button
                  className={`jump-latest${unseenN ? ' unseen' : ''}`}
                  onClick={() => {
                    // Instant, as the CLI jumps: a smooth scroll's in-between scroll events read 'not at the
                    // bottom' and turned following off again, and text arriving meanwhile moved the bottom.
                    pinned.current = true;
                    seenAt.current = undefined;
                    const sc = scroller.current;
                    if (sc) sc.scrollTop = sc.scrollHeight;
                  }}
                >
                  {unseenN ? `${unseenN} new ${unseenN === 1 ? 'message' : 'messages'}` : 'Jump to bottom'} (ctrl+end) {'\u2193'}
                </button>
              )}
            </div>

            {/* ------------------------------------------------ dock */}
            <div className={`dock-fold${still && !trusting ? ' folded' : ''}`} inert={quiet}>
            <TickPause.Provider value={away || quiet}>
            <div className="dock">
              {/* Queued prompts as the CLI draws them: grey '❯' rows under the transcript (yours, or the terminal's when followed). */}
              {(s.follow?.queued?.length ?? 0) > 0 && (
                <div className="queued-list" aria-label="Queued messages">
                  <div className="queued-head">Waiting to be delivered</div>
                  {(s.follow?.queued ?? []).map((q, i) => (
                    <div key={`f${i}`} className="queued">
                      <span className="queued-ptr" aria-hidden="true">{'\u276f'}</span>
                      <span className="queued-text">{q}</span>
                    </div>
                  ))}
                </div>
              )}
              {s.follow?.waiting ? (
                <div className="follow-wait dim">waiting for you in {followWhere(s.follow.source)}</div>
              ) : (
                s.busy && !s.pending && (
                  <Working
                    from={s.startedAt}
                    tokens={s.turnTokens}
                    thinkingAt={s.thinkingAt}
                    thoughtMs={s.thoughtMs}
                    thinkingPreview={s.thinkingPreview}
                    where={s.follow ? followWhere(s.follow.source) : undefined}
                    verb={nowTask ? taskVerb(nowTask) : undefined}
                    wrapup={me?.wrapup?.row === undefined ? me?.wrapup?.line : undefined}
                    effort={effectiveEffort(s)}
                    dir={s.streamDir}
                    retry={s.retry}
                    compacting={s.compacting}
                  />
                )
              )}
              {s.busy && !s.pending && !s.follow?.waiting && <SpinnerSubAt tasks={tasks} showTasks={false} retry={s.retry} startedAt={s.startedAt} />}
              {!s.pending && s.trustNote && (
                <TrustCard
                  agent={engineLabel(s.engine ?? 'claude')}
                  note={s.trustNote}
                  home={s.home}
                  active={active}
                  onYes={() => {
                    window.quill.trustFolder(id);
                    requestAnimationFrame(() => inputRef.current?.focus());
                  }}
                  onNo={onExit}
                />
              )}
              {/* A waiting box replaces the prompt, as in the CLI. */}
              {(!s.pending || INITIAL_VIEW === 'model') && picker && <ModelPicker s={s} onDone={pickerDone} />}
              {(!s.pending || DIALOG_VIEWS[INITIAL_VIEW]) && !picker && dialog && renderDialog(dialog.d)}
              {btw && (
                <div className="btw-note" role="note" aria-label={btw.tag === 'codex' ? 'Codex review' : btw.tag === 'opinion' ? 'Second opinion' : btw.tag === 'ask' ? 'Answer from another agent' : 'Side question'}>
                  <div className="btw-q">
                    <span className="btw-tag">{btw.tag === 'codex' ? '/codex-review' : btw.tag === 'opinion' ? `${revise ? `Critique & revise · round ${revise.round}` : 'Second opinion'}${btw.by ? ` · ${AGENT_NAME[btw.by]}` : ''}` : btw.tag === 'ask' ? `/ask${btw.by ? ` · ${AGENT_NAME[btw.by]}` : ''}` : '/btw'}</span> <span className="ellipsis">{btw.q}</span>
                  </div>
                  {btw.text ? (
                    <div className="btw-a"><Rich text={btw.text} /></div>
                  ) : btw.error ? (
                    <div className="btw-a st-error">{btw.error}</div>
                  ) : btw.choose ? (
                    <div className="btw-a op-pick">
                      <span className="dim">Ask</span>
                      {btw.choose.map((b) => (
                        <button key={b} className="link" onClick={() => btw.what && askOpinion(b, btw.what, btw.tag === 'codex' ? 'codex' : btw.tag === 'ask' ? 'ask' : 'opinion')}>
                          {AGENT_NAME[b]}
                        </button>
                      ))}
                    </div>
                  ) : btw.tag !== 'btw' ? (
                    <div className="btw-a dim ellipsis">Reviewing...{btw.progress && ` ${btw.progress}`}</div>
                  ) : (
                    <div className="btw-a dim">Answering...</div>
                  )}
                  <div className="btw-foot dim">
                    <span>Esc to {btw.tag !== 'btw' && !btw.text && !btw.error && !btw.choose ? 'cancel' : 'dismiss'}</span>
                    {btw.text && <CopyButton text={() => btw.text ?? ''} className="link" title={btw.tag === 'codex' ? 'Copy the review' : 'Copy the answer'} />}
                    {btw.tag !== 'btw' && btw.text && (
                      <button className="link" onClick={sendReview} title={`Send the review to ${AGENT_NAME[own]} to check`}>
                        Send to {AGENT_NAME[own]}
                      </button>
                    )}
                    <span className="grow" />
                    {btw.meta && <span>{btw.meta}</span>}
                    <span>not added to the conversation</span>
                  </div>
                </div>
              )}
              {s.follow && !s.pending && <FollowLine s={s} active={active} />}
              {/* Followed: the terminal's own footer under the follow line (status line, its mode, running agents), read only. */}
              {s.follow && !s.pending && (
                <div className="pc-foot follow-foot">
                  <div className="pc-hints">
                    <span className="pc-hints-left">
                      <span className={`mode mode-${s.mode}`}>{MODE_LINE[s.mode] || 'Read-only while it runs there'}</span>
                      {runningAgents > 0 && <span className="foot-part">{'←'} {runningAgents} {runningAgents === 1 ? 'agent' : 'agents'}</span>}
                    </span>
                  </div>
                  {s.statusLine && <Ansi className="cli-statusline pc-status" text={s.statusLine} />}
                </div>
              )}
              {!s.pending && !picker && !dialog && !s.trustNote && (
                <>
                  {pickRewind && (
                    <RewindPicker
                      items={rewindItems}
                      onPick={(i) => {
                        setPickRewind(false);
                        const m = rewindItems[i];
                        if (m) rewind({ entryId: m.id, text: m.text, action: 'both' });
                      }}
                      onCancel={() => {
                        setPickRewind(false);
                        setTimeout(() => inputRef.current?.focus(), 0);
                      }}
                    />
                  )}
                  {transcriptMode && (
                    <div className="tm-foot">
                      {tmHelp && (
                        <div className="tm-help" aria-label="Transcript shortcuts">
                          {TM_HELP.map(([k, v]) => (
                            <div key={k}>
                              <span className="tm-help-key">{k}</span> {v}
                            </div>
                          ))}
                        </div>
                      )}
                      {search?.editing ? (
                        <div className="tm-row">
                          <span className="tm-search">
                            /
                            <input
                              autoFocus
                              value={search.q}
                              aria-label="Search the transcript"
                              spellCheck={false}
                              onChange={(e) => setSearch({ q: e.target.value, editing: true, idx: 0 })}
                              onKeyDown={(e) => {
                                e.stopPropagation();
                                if (e.key === 'Enter') setSearch({ ...search, editing: false }), scroller.current?.focus({ preventScroll: true });
                                else if (e.key === 'Escape') setSearch(undefined), scroller.current?.focus({ preventScroll: true });
                              }}
                            />
                          </span>
                          <span className="grow" />
                          {search.q && (matchN ? <span className="dim">{(((search.idx % matchN) + matchN) % matchN) + 1}/{matchN}</span> : <span className="tm-none">no matches</span>)}
                        </div>
                      ) : search?.q ? (
                        <div className="tm-row">
                          <span className="tm-search">/{search.q}</span>
                          <span className="dim"> {'\u00b7'} n/N to navigate</span>
                          <span className="grow" />
                          {matchN ? <span className="dim">{(((search.idx % matchN) + matchN) % matchN) + 1}/{matchN}</span> : <span className="tm-none">no matches</span>}
                        </div>
                      ) : null}
                      <div className="tm-row">
                        {s.pending && <span className="tm-wait">dialog waiting {'\u00b7'} </span>}
                        <span className="dim">Showing detailed transcript {'\u00b7'} ctrl+o to toggle {'\u00b7'} {'\u2191\u2193'} scroll {'\u00b7'} v to open in {editorWord ?? 'editor'} {'\u00b7'} ? for shortcuts</span>
                        {/* The CLI's right badge: 'verbose' unless the search count stands there. */}
                        {!search?.q && (
                          <>
                            <span className="grow" />
                            <span className="dim">verbose</span>
                          </>
                        )}
                      </div>
                    </div>
                  )}
                  {!s.follow && !pickRewind && !transcriptMode && (<>
                  {me?.handoff && !s.busy && <HandoffCard id={id} h={me.handoff} />}
                  <Composer
                    onEsc={cb.onEsc}
                    laneId={id}
                    sessions={otherNames}
                    root={s.root}
                    sessionName={me?.name}
                    draft={draft}
                    inputRef={inputRef}
                    busy={s.busy || shellRunning}
                    pulse={pulse}
                    suggestion={mine.length ? 'Press up to edit queued messages' : s.suggestion}
                    queued={mine.length}
                    onEditQueued={cb.pullBackAll}
                    history={history}
                    agentOpen={!!agent || !!task || !!runShown}
                    dropRef={dropRef}
                    attachRef={attachRef}
                    browseRef={browseRef}
                    onSubmit={cb.submit}
                    onShell={cb.runShell}
                    onInterrupt={cb.interrupt}
                    onRewindMenu={cb.rewindLast}
                    onDownEmpty={cb.downFromEmpty}
                    onHint={setHint}
                    say={say}
                    commands={commands}
                    onModelPicker={cb.modelPicker}
                    onThinking={cb.thinking}
                    onExit={cb.exit}
                    onShortcuts={cb.shortcuts}
                    shortcutsOpen={shortcuts}
                    placeholder={placeholder}
                    onEffortStep={cb.stepEffort}
                    onFast={cb.fast}
                    onKillAgents={cb.killAgents}
                    onNewerModel={cb.takeSuccessor}
                    agentTarget={talkTo ? (talkTo.given ?? talkTo.name) : undefined}
                    queue={s.queue}
                    wrapupAt={me?.wrapup?.row}
                    onWrapupCancel={cb.cancelWrapup}
                    onQueueEdit={cb.pullBack}
                    onQueueRemove={cb.unqueue}
                    mode={s.mode}
                    engine={s.engine}
                    noSteer={s.engine === 'antigravity'}
                    onCycleMode={cb.cycleMode}
                    modelText={modelLabel(s.model)}
                    effortText={effectiveEffort(s)}
                    fast={s.fast}
                    ctxPct={ctxPct}
                    ctxTip={`${k(s.ctxTokens)} of ${k(s.ctxMax)} tokens`}
                    onContext={cb.showContext}
                    account={accounts.length + (codexAccount ? 1 : 0) + (agyAccount ? 1 : 0) > 1 ? accountCell : undefined}
                    accountColor={s.engine === 'codex' ? codexAccount?.color : s.engine === 'antigravity' ? agyAccount?.color : accounts.length > 1 ? accounts.find((a) => a.id === s.accountId)?.color : undefined}
                    accountKind={s.engine === 'codex' ? 'codex' : s.engine === 'antigravity' ? 'antigravity' : 'claude'}
                    five={limitsByAccount[s.accountId]?.five_hour ?? s.limits.five_hour}
                    later={me?.later}
                    agents={runningAgents}
                    onAgents={cb.downFromEmpty}
                  />
                  {/* '?' on an empty prompt: the CLI's shortcuts grid in place of the hint row. */}
                  {shortcuts && <div className="pc-foot"><ShortcutsPanel /></div>}
                  {/* The hint row under the prompt card: key hints (or what the CLI's footer would say now), limits, account. */}
                  {!shortcuts && (
                    // Prompt design B: nothing under the strip at rest. Only live words show here: esc to interrupt while
                    // Claude works, typing to an agent, a passing hint or notice. Key hints live in Help.
                    <div className="pc-foot pc-foot-b">
                      <div className="pc-hints">
                        <span className="pc-hints-left">
                          {talkTo ? (
                            // In an agent's view the prompt goes to that agent, never the main chat: say so the whole time.
                            <span className="pc-hint-agent">
                              Typing to agent: <b>{talkTo.description || talkTo.given || talkTo.name}</b> (not the main chat) {'·'} <span className="pc-kbd">esc</span> back
                            </span>
                          ) : (s.busy || shellRunning) && !s.pending ? (
                            <>
                              <span className={`pc-hint-work${armed ? ' armed' : ''}`}>{armed || <><span className="pc-kbd">esc</span> to interrupt</>}</span>
                              {notice ? <span className={`qc-hint${notice.cls ? ` ${notice.cls}` : ''}`}>{notice.text}</span> : hint ? <span className="qc-hint">{hint}</span> : !talkTo && !shellRunning && <span className="pc-hint-key pc-opt">{s.engine === 'antigravity' ? 'Messages queue until this turn ends' : 'Steer lands at the next tool step'}</span>}
                            </>
                          ) : notice ? (
                            <span className={`qc-hint${notice.cls ? ` ${notice.cls}` : ''}`}>{notice.text}</span>
                          ) : hint ? (
                            <span className="qc-hint">{hint}</span>
                          ) : null /* idle: no key hints (they live in Help and /help) */}
                          {!notice && !hint && <FooterNotices notices={s.notices} />}
                        </span>
                      </div>
                    </div>
                  )}
                  </>)}
                  <PaneAgents
                    agents={s.agents}
                    tasks={s.tasks}
                    workflows={s.workflows}
                    turnFrom={s.startedAt}
                    follow={!!s.follow}
                    currentRun={runShown?.id}
                    current={agent?.id ?? task?.id}
                    onOpen={openAgent}
                    onOpenTask={openTask}
                    onOpenRun={openRun}
                    onMain={cb.agentMain}
                    onLeave={cb.focusInput}
                  />
                </>
              )}
            </div>
            </TickPause.Provider>
            </div>
          </div>
          {colFile && !blankDev && (
            <>
              <div className="fpcol-divider" role="separator" aria-orientation="vertical" aria-label="Resize the preview" onPointerDown={dragCol} />
              <div
                className="fpcol"
                style={{ width: colWidth }}
                tabIndex={-1}
                aria-label={stepRel ? `Walkthrough step in ${stepRel}` : `Preview of ${colFile}`}
                onKeyDown={(e) => {
                  if (e.key !== 'Escape' || e.defaultPrevented) return;
                  e.preventDefault();
                  e.stopPropagation();
                  closeColumn();
                }}
              >
                {stepRel && walk && step && (
                  <div className="wt-box">
                    <div className="wt-head">
                      <span className="wt-title">
                        <span className="wt-bullet" aria-hidden="true">{'●'}</span>
                        <b>Walkthrough</b>
                        {walk.title ? <span className="wt-name">{walk.title}</span> : null}
                      </span>
                      {walkTotal > 1 && !walk.single && <span className="wt-count">Step {walk.steps[walk.at]?.n ?? walk.at + 1} of {walkTotal}</span>}
                      {walk.single && walk.steps.length > 0 && (
                        <span className="wt-nav">
                          <button className="chip" onClick={() => walkTo(walk.at)} title="Back to the walkthrough (Alt+[ / Alt+])">Back to step {walk.steps[walk.at]?.n ?? walk.at + 1}</button>
                        </span>
                      )}
                      {walkTotal > 1 && !walk.single && (
                        <span className="wt-nav">
                          <button className="chip" aria-disabled={walk.at === 0} onClick={() => walkTo(walk.at - 1)} title="Previous step (Alt+[)">Prev</button>
                          <button className="chip" aria-disabled={walk.at >= walk.steps.length - 1} onClick={() => walkTo(walk.at + 1)} title="Next step (Alt+])">Next</button>
                        </span>
                      )}
                    </div>
                    {step.note && (
                      <div className="wt-note">
                        <span className="wt-elbow" aria-hidden="true">{'⎿'}</span>
                        <span className="wt-note-text">{step.note}</span>
                      </div>
                    )}
                  </div>
                )}
                <FilePreview
                  key={stepRel ? `wt:${stepRel}` : `${colFile}:${view.line ?? ''}`}
                  laneId={id}
                  root={s.root}
                  rel={colFile}
                  line={stepRel ? step!.start : view.line}
                  refresh={refresh}
                  edited={!stepRel && editedSet.has(colFile.toLowerCase())}
                  onMention={() => mention(colFile)}
                  onClose={closeColumn}
                  onSaved={() => setRefresh((n) => n + 1)}
                  claudeWants={pendingOn(s, colFile)}
                  follow={!!s.follow}
                  range={stepRel && step ? { start: step.start, end: step.end } : undefined}
                  flash={!stepRel && flash?.rel === colFile ? flash : undefined}
                  onFlashed={() => setFlash(undefined)}
                  followEdits={followEdits}
                  onFollowEdits={toggleFollowEdits}
                  turnEdits={stepRel ? undefined : turnEdits[colFile]}
                  followTrail={followTrail}
                />
              </div>
            </>
          )}
          </div>
        )}


        {view.tab === 'terminal' && <TerminalView laneId={id} />}
        {view.tab === 'changes' && (
          <div className="split-view rc-view">
            <RecordColumn laneId={id} sessionId={s.sessionId} status={s.busy ? 'working' : 'idle'} changed={edited.length + outside.length} onCommit={commitWork} files={
            <div
              className="rc-files"
              tabIndex={0}
              aria-label="Uncommitted files"
              onKeyDown={(e) => {
                if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
                e.preventDefault();
                const i = edited.indexOf(view.change ?? '');
                const next = edited[Math.max(0, Math.min(edited.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
                if (next) setView({ change: next });
              }}
            >
              {edited.length > 0 && (
                <div className="changes-total st-chg-sum" title="Lines changed vs last commit (includes earlier edits)">
                    <span><span className="hf-label">files</span><span className="st-chg-n">{edited.length}</span></span>
                    {edited.some((p) => stats[p.toLowerCase()] && stats[p.toLowerCase()].status !== 'same') && (
                      <>
                        <span><span className="hf-label">added</span><span className="st-chg-n ok">{edited.reduce((n, p) => n + (stats[p.toLowerCase()]?.add ?? 0), 0)}</span></span>
                        <span><span className="hf-label">removed</span><span className="st-chg-n err">{edited.reduce((n, p) => n + (stats[p.toLowerCase()]?.del ?? 0), 0)}</span></span>
                      </>
                    )}
                  </div>
              )}
              <CommentsBar laneId={id} off={s.follow ? 'This session follows a terminal conversation (read-only)' : s.pending ? 'Answer the box in the chat first' : undefined} onSent={toChat} />
              {edited.length === 0 && !outside.length && <div className="faint" style={{ fontSize: 12, padding: '2px 0' }}>Nothing changed since the last commit.</div>}
              {edited.map((p) => {
                const st = stats[p.toLowerCase()];
                const tag = st?.status === 'new' || st?.status === 'deleted' ? st.status : '';
                return (
                  <button key={p} className={`change-row${view.change === p ? ' sel' : ''}`} onClick={() => setView({ change: p })} title={p}>
                    <span className="ellipsis">
                      <span className="dir">{p.includes('/') ? p.slice(0, p.lastIndexOf('/') + 1) : ''}</span>
                      <span className="name">{base(p)}</span>
                    </span>
                    {tag && <span className="tag">{tag}</span>}
                    {unsavedList.some((u) => u.toLowerCase() === p.toLowerCase()) ? (
                      <span className="tree-unsaved" title="Unsaved changes" aria-label="Unsaved changes">{'●'}</span>
                    ) : (
                      <span className="edit-dot" aria-hidden="true" />
                    )}
                    {me?.conflicts.some((c) => c.file.replace(/\\/g, '/').toLowerCase().endsWith(p.toLowerCase())) && <span className="badge warn">{Icon.warn(10)} overlap</span>}
                    {st && st.status !== 'same' && (
                      <span className="num">
                        {st.binary ? (
                          'binary'
                        ) : (
                          <>
                            <span className="ok">+{st.add}</span> <span className="err">{'−'}{st.del}</span>
                          </>
                        )}
                      </span>
                    )}
                  </button>
                );
              })}
              {outside.length > 0 && (
                <>
                  <div className="oc-head">
                    <span className="hf-label">Outside the project</span>
                    <span className="oc-n">{outside.length}</span>
                  </div>
                  <OutsideList list={outsideList} paths={outside} home={s.home} sel={outsideSel} onSel={(p) => setView({ change: OUTSIDE + p })} />
                </>
              )}
            </div>
            } />
            <div className="split-main">
              {outsideSel ? (
                <OutsideDiff key={outsideSel} laneId={id} path={outsideSel} home={s.home} c={outsideList.find((c) => c.path === outsideSel)} />
              ) : view.change ? (
                <FilePreview key={view.change} laneId={id} root={s.root} rel={view.change} refresh={refresh} edited review turnEdits={turnEdits[view.change]} onMention={() => mention(view.change!)} onSaved={() => setRefresh((n) => n + 1)} claudeWants={pendingOn(s, view.change)} follow={!!s.follow} />
              ) : (
                <div className="empty"><h3>What this session did</h3>The record on the left keeps what you decided, where the direction changed and what was committed. Pick a file under Now to see its diff against the last commit.</div>
              )}
            </div>
          </div>
        )}

      </div>
      </TickPause.Provider>
      </PaneDisplay.Provider>
      </TickPause.Provider>
    </section>
  );
});

/** Changes whenever a tool call starts: the last tool row's place and its number of calls. */
function callSig(entries: readonly { kind: string; calls?: unknown[] }[]): number {
  for (let i = entries.length - 1; i >= Math.max(0, entries.length - 40); i--) {
    const e = entries[i];
    if (e?.kind === 'tools') return i * 1000 + (e.calls?.length ?? 0);
  }
  return 0;
}
