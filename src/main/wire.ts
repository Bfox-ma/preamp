/** The wire's types: what main sends the window about each session (WireState, LaneSummary, LanesWire...), and the agent / workflow previews. */
import type { Goal } from '../core/goal';
import type { EngineKind } from '../core/engine';
import type { RaceWire } from './race';
import type { RailMode, UserProject } from './userprojects';
import type { AccountInfo } from './accounts';
import type { Entry, Hunk, State, SubAgent, ToolCall, WorkflowAgent, WorkflowRun } from '../core/session';
import type { GithubWire } from './github';
import type { TrustNote } from './index';
import type { WorktreeInfo } from './worktrees';

// ---------------------------------------------------------------- wire types

export type Meta = {
  laneId: string;
  /** Where the lane's session runs (C:\Dev for a blank lane). */
  cwd: string;
  /** The project the lane is working in: inferred from paths, else cwd. Explorer + prompt line use it. */
  root: string;
  home: string;
  branch?: string;
  dirty: boolean;
  hasMemory: boolean;
  /** Which saved Claude subscription this lane runs on ('default' = the Claude Code login). */
  accountId: string;
  accountLabel: string;
  /** Stable random seed for the lane's pixel sigil (survives restarts and renames). */
  seed: string;
  /** The session runs in a git worktree of a repo (src/main/worktrees.ts): its branch, how far ahead, merged. */
  worktree?: WorktreeInfo;
};
export type { WorktreeInfo } from './worktrees';
export type WirePending = {
  id: number;
  tool: string;
  /** The sub-agent asking ('Explore'), when it isn't the main conversation. */
  agent?: string;
  agentId?: string;
  summary: string;
  input: Record<string, unknown>;
  /** Another lane has already edited the file this edit targets. */
  conflict?: string;
  suggestions?: unknown[];
  toolUseId?: string;
  /** Write only: line count of the file it would replace, or null when it creates a new file. */
  existingLines?: number | null;
  /** Edit / MultiEdit: the edit as diff hunks against the file now, with its surrounding lines (unset when not found). */
  hunks?: Hunk[];
  /** Claude Code's reason for asking, and an MCP tool's server name (Pending). */
  decisionReason?: string;
  mcpServer?: string;
  /** An MCP tool's description (Pending.description): the box's collapsed 'About the … Tool:'. */
  description?: string;
  /** A dialog Claude Code (or an MCP server) asks the app to draw instead of a tool call (Pending.dialog). */
  dialog?: { kind: string; payload: Record<string, unknown> };
  /** When it started waiting (ms), for the box's wait timer. */
  since?: number;
  /** On the front ask only: the asks queued behind it (State.queued, bounded), for the batch box. */
  queued?: WirePending[];
};
/** "While you were away": what happened in a lane since you last looked at it. */
export type Recap = { fromId: number; text: string };
export type TrustWarning = { file: string; count: number; kinds: string[] };
/** A lane's state for the window. trace and paths stay in main (the rail's 'now' line and inferRoot read them; the window never did). */
export type WireState = Omit<State, 'pending' | 'queued' | 'agents' | 'workflows' | 'trace' | 'paths'> &
  Meta & { pending?: WirePending; recap?: Recap; trust: TrustWarning[]; conflicts: Conflict[]; agents: AgentWire[]; workflows: WorkflowRunWire[]; trustNote?: TrustNote; statusLine?: string};
/** A sub-agent for the window: its totals and its tool rows' names, without results (the agent view reads its log). */
export type AgentWire = Omit<SubAgent, 'log'> & { calls: Pick<ToolCall, 'id' | 'name' | 'label' | 'arg' | 'summary' | 'status' | 'rejected'>[]; texts: number };
/** An agent's tool-row names and text count, walked from its log only when the agent changed (SubAgent.rev is bumped on every change). */
const agentCalls = new WeakMap<SubAgent, { rev: number; n: number; calls: AgentWire['calls']; texts: number }>();
export const agentWire = <A extends SubAgent>(a: A): Omit<A, 'log'> & Pick<AgentWire, 'calls' | 'texts'> => {
  const { log, ...rest } = a;
  let c = agentCalls.get(a);
  if (!c || c.rev !== a.rev || c.n !== log.length) {
    const calls: AgentWire['calls'] = [];
    let texts = 0;
    for (const it of log) {
      if (it.kind === 'text') texts++;
      else if (it.kind === 'call') calls.push({ id: it.call.id, name: it.call.name, label: it.call.label, arg: it.call.arg, summary: it.call.summary, status: it.call.status, rejected: it.call.rejected });
    }
    agentCalls.set(a, (c = { rev: a.rev, n: log.length, calls, texts }));
  }
  return { ...rest, calls: c.calls, texts: c.texts };
};
/**
 * A workflow agent for the window. It is an AgentWire (AgentView opens it as one; its log comes from the
 * agentLog channel) plus its run's fields: label, phase, state ('queued' | 'running' | 'done' | 'failed' |
 * 'stopped'), lastActivityAt, result, error... calls is empty: read the log for its tool rows.
 */
export type WorkflowAgentWire = Omit<WorkflowAgent, 'log'> & Pick<AgentWire, 'calls' | 'texts'>;
/** A workflow run for the window (State.workflows): name, status, phases, its agents and totals. */
export type WorkflowRunWire = Omit<WorkflowRun, 'agents'> & { agents: WorkflowAgentWire[] };
/**
 * Agents' prompts and results go as previews (sub-agents and workflow agents alike): a full prompt runs to
 * 20 KB, a session to dozens of agents, and the wire is compared whole on every change. The agentLog channel
 * gives the full text when an agent is opened.
 */
const WIRE_PREVIEW = 400;
export const preview = (t: string | undefined) => (t && t.length > WIRE_PREVIEW ? `${t.slice(0, WIRE_PREVIEW)}...` : t);
export const runWire = (r: WorkflowRun): WorkflowRunWire => ({
  ...r,
  agents: r.agents.map((a) => ({ ...agentWire(a), prompt: preview(a.prompt) ?? '', result: preview(a.result) })),
});
/** A file this session edited that another open session (id, name) edited too. */
export type Conflict = { file: string; lane: string; id: string };
export type { ResumeScope, SessionSummary } from './conversations';
export type LaneStatus = 'working' | 'waiting' | 'done' | 'error' | 'idle';
/** A card a session pinned to the suggestions widget (pin_card): a countdown (until), progress (percent) or a note. */
export type LanePin = { title: string; detail?: string; until?: number; percent?: number; at: number; expires: number };
/** The menus' window and edit actions (`winAction` channel). */
export type WinAction = 'info' | 'minimize' | 'maximize' | 'reload' | 'devtools' | 'undo' | 'redo' | 'cut' | 'copy' | 'paste' | 'selectAll';
export type WinInfo = { maximized: boolean; version: string; electron: string; dev: boolean };
/** A prompt saved for later in one session (Later, Alt+L): its text and when it was saved. */
export type LaterItem = { id: string; text: string; at: number };
export type LaneSummary = {
  id: string;
  name: string;
  /** The emoji that opens name, when you or your hook set that name (ADR 0041). name still has it. */
  swatch?: string;
  root: string;
  /** The project you put it in (userprojects.ts); undefined = Unsorted. */
  projectId?: string;
  /** Pinned to the top of its group in the rail (Session menu). */
  pinned?: boolean;
  /** The session it works for: the one that started it (spawn_agent, ADR 0032), or that it was paired with. */
  orchestratorId?: string;
  /** You allowed it to start and message sessions without asking (Details, Coordinating). */
  allowOrchestration?: boolean;
  /** Sessions it is linked with as an equal: they may message each other within a budget. */
  peers?: { id: string; name: string }[];
  /** Sessions whose turns wake it (watch_session, Send & watch), and whether that is paused until you write to it. */
  watching?: { id: string; name: string }[];
  watchPaused?: boolean;
  /** The session holding its team's note, when it is in a team; teamNote: the note this one holds. */
  teamId?: string;
  teamNote?: string;
  /** What it is for in its team, in the orchestrator's words. */
  teamRole?: string;
  /** Used since your last prompt: wakes by its watches (of MAX_WATCH_WAKES), and its team's messages between agents (of MAX_PEER_HOPS). */
  watchWakes?: number;
  peerHops?: number;
  /** The goal it leads, or works on. */
  goalId?: string;
  /** The race it runs in (/race), while both racers are open. */
  race?: RaceWire;
  /** Verify before done (Session menu): on, or its check running now. */
  verify?: 'on' | 'running';
  /** Its project's check is running (Details' Check row, or an agent's run_check). */
  checking?: boolean;
  /** Codex or Antigravity; undefined for Claude. */
  engine?: 'codex' | 'antigravity';
  /** Its account hit a usage limit and nothing on the same agent has room: where it could carry on (Continue on...). */
  handoff?: { from: string; options: { id: string; label: string; pct?: number; color?: string }[] };
  /** The conversation it continues (Continue on...): your note on that one is copied to this session. */
  noteFrom?: string;
  /** The open session it was made from (Continue on...): the window puts it beside that one. */
  continues?: string;
  branch?: string;
  status: LaneStatus;
  /** Short line under the name: "Working 2m 14s", "Allow Bash", "Done 4m ago". */
  /** What a working lane is doing right now (its latest tool call). */
  now?: string;
  model: string;
  /** First line of the last reply, so a finished session's card says what happened. */
  gist?: string;
  startedAt?: number;
  finishedAt?: number;
  /** When the current ask started waiting on you. */
  waitingSince?: number;
  /** How many more asks are queued behind the one shown. */
  waitingMore: number;
  /** Something happened here you haven't looked at yet (the list shows the name bold). */
  unread: boolean;
  /** The card this session pinned to the suggestions widget, while it lasts. */
  pin?: LanePin;
  /** Jobs the session scheduled with Claude Code (CronCreate, ScheduleWakeup, /loop), soonest first. */
  crons?: { id: string; schedule: string; recurring: boolean; prompt: string; next?: number }[];
  /** The wrap-up while one is on (ADR 0049). Its line is also `now`, unless it still waits. */
  wrapup?: import('../core/wrapup').WrapupWire;
  /** Compact is the bare /compact here: this session's turn ends count as its task done. */
  compactBare?: boolean;
  loading?: boolean;
  /** Compacting the conversation (a working mark in the sidebar); on Codex also while it is not working, for a typed /compact. */
  compacting?: boolean;
  /** Stopped at a usage limit, waiting to continue by itself (the rail's walking dot). */
  limited?: boolean;
  ctxPct: number;
  /** As exact as k() prints it: a push for a digit nobody sees is wasted. */
  ctxTokens: number;
  ctxMax: number;
  waitingTool?: string;
  /** The pending prompt's id and target, so the lane card can show and answer it. */
  waitingId?: number;
  waitingSummary?: string;
  /** Full path the ask touches (file tools), so the rail can check it's inside the project. */
  waitingPath?: string;
  /** Plain tool permission (answerable from the card) vs a plan / question (needs the lane open). */
  waitingPlain?: boolean;
  /** Has the lane had any conversation yet (blank lanes show the start screen). */
  blank: boolean;
  /** Seed for the pixel mark: the project folder, so the same project always gets the same mark. */
  seed: string;
  /** A colour you picked for this session (#rrggbb), like a Windows Terminal tab colour. */
  color?: string;
  /** The name is just the first prompt (no title yet, none typed). */
  provisional: boolean;
  /** Last error text when the lane stopped with an error. */
  error?: string;
  /** Files this lane edited that another session edited too, while that one is active or edited it in the last hour. */
  conflicts: Conflict[];
  /** Hidden characters found in this project's CLAUDE.md / skills / settings. */
  trust: TrustWarning[];
  accountId: string;
  accountLabel: string;
  /** Prompts saved for later in this session, newest first. */
  later: LaterItem[];
  /** Dev servers (5170-5199, 8000-8099) whose process tree runs back to this lane's Claude, then the ones the app runs
   *  for it (dev_server; `server` is its id, for Stop). */
  ports: { port: number; name: string; server?: string; /** The app's, not listening yet. */ starting?: boolean }[];
  /** A command runs in its Terminal tab: the tab's lamp. */
  termBusy?: boolean;
  /** Servers the app ran for this session that exited (crashed), until restarted or dismissed. */
  crashed?: { server: string; name: string; port: number; code?: number | null }[];
  /** The session works in its own git worktree (the rail groups it under the repo). */
  worktree?: WorktreeInfo;
  /** Its project's main checkout when its folder is a linked git worktree of another repo (projectHome). */
  home?: string;
  /** The Claude Code conversation this lane holds, so the start screen can mark it 'open'. */
  sessionId?: string;
  /** Sub-agents running now. */
  agents: number;
  /** Background shells still running (run_in_background): the session is not done while they run. */
  shells: number;
  /** The running sub-agents' types ('Explore', 'Plan'), for the rail's "Waiting on 2 agents" line. */
  agentTypes: string[];
  /** Live follow: another process (the terminal) is writing this conversation; read-only here. */
  following?: 'live' | 'idle';
  /** The newest live workflow run's progress for the rail ("Verify 1/3"): its current phase, that phase's done / total, failures in the run. */
  workflow?: { phase: string; done: number; total: number; failed: number; /** The phase's place (1-based) and how many phases the run has, for the rail's phase bar. */ index: number; phases: number };
  /** Goes up when a changeStats answer for its folder is out of date (dropChangeStats). */
  changeRev?: number;
  /** The rail's preview card (any session, focused or not), bounded so the push stays cheap: see peekOf(). */
  peek: LanePeek;
  /**
   * Bumped only when anything else in this summary changed (main compares each lane's JSON), so the window
   * can keep its previous object for an unchanged lane (an IPC message always arrives as fresh objects).
   */
  v: number;
  /** The pending ask as the preview card draws and answers it (plain tool permissions only). */
  ask?: LaneAsk;
};
/** What the rail's preview card shows for a session it does not have the full state of. */
export type LanePeek = {
  /** Your last prompt (first 160 characters). */
  prompt?: string;
  /** The latest activity, oldest first, at most PEEK_TAIL lines: tool calls as the CLI names them, with their result line. */
  tail: { head: string; sub?: string; tone?: 'run' | 'err' | 'text' }[];
  /** Files this session edited, relative to its folder, newest last (at most 6); editedN counts them all. */
  edited: string[];
  editedN: number;
  mode: string;
  effort?: string;
  /** Background shells running and messages queued behind the turn. */
  shells: number;
  queued: number;
};
/** A plain tool permission for the preview card: the CLI's row, the diff (capped) or command, and whether 'allow all edits' is offered. */
export type LaneAsk = { label: string; arg: string; body?: string; hunks?: Hunk[]; cut: number; question: string; editsMode: boolean };
/** Only the transcript entries that changed since the last send (long chats stream cheaply). */
export type EntriesPatch = { laneId: string; reset: boolean; len: number; items: [number, Entry][] };
/** One thing sessions did with each other (team.ts keeps the newest; the Orchestration view and Details list them). */
export type TeamEvent = {
  id: number;
  at: number;
  /** The session that held the team then. */
  teamId?: string;
  kind: 'message' | 'watch' | 'spawn' | 'link' | 'unlink' | 'note' | 'stop' | 'budget' | 'goal';
  /** No fromId: you. */
  fromId?: string;
  from: string;
  fromEngine?: EngineKind;
  toId?: string;
  to?: string;
  toEngine?: EngineKind;
  summary: string;
  detail?: string;
  tone?: 'ok' | 'warn' | 'err';
};
export type LanesWire = {
  lanes: LaneSummary[];
  /** Goals you set whose Lead is open (goals.ts): running, waiting for you, or ready for review. */
  goals?: Goal[];
  /** What sessions did with each other, newest last. */
  teamEvents?: TeamEvent[];
  focused: string;
  visible: string[];
  /** Plan limits per account (each subscription has its own 5h and weekly windows). */
  limitsByAccount: Record<string, State['limits']>;
  /** Where sessions move when their account runs out (Settings > Accounts): account ids in order, and those left out. */
  switchOrder?: string[];
  switchOff?: string[];
  accounts: AccountInfo[];
  /** The Codex login (`codex login`) when signed in: its limits are in `limitsByAccount` under its id; not a session
   *  account yet (docs/codex-plan.md). */
  codexAccount?: AccountInfo;
  /** The Antigravity login (`agy login`) when signed in (src/main/agyAccount.ts): picked in the prompt's account
   *  picker, a session on it runs on agy (src/core/acpEngine.ts). */
  agyAccount?: AccountInfo;
  defaultAccountId: string;
  /** GitHub accounts gh keeps, each project's pick and its origin owner (src/main/github.ts; no tokens). */
  github?: GithubWire;
  /** Your projects, in your order (src/main/userprojects.ts), and how the rail shows sessions. */
  userProjects?: UserProject[];
  railMode?: RailMode;
};
export type DirEntry = { name: string; dir: boolean };
/** What changed in a file versus the last commit: a unified diff, a new (untracked, or no commits yet)
 *  file, a deleted one (text is its removal diff), nothing, or no git to ask (text says why). */
/** hash: sha1 of the file on disk when the diff was computed ('' when it changed during the diff); Changes' Revert sends it back. */
export type FileDiff = { kind: 'diff' | 'new' | 'deleted' | 'none' | 'nogit'; text: string; hash?: string };
/** Changes' per-hunk Revert (and its undo): replace lines at..at+expect.length of the file with put. */
export type RevertRequest = { at: number; expect: string[]; put: string[]; hash: string; root?: string; note: string; undoOf?: string };
export type RevertResult = { ok: true; hash: string } | { ok: false; reason: 'changed' | 'gone' | 'binary' | 'large' | 'encoding' | 'mismatch' | 'moved' | 'demo' | 'follow' };
/** +/- lines per changed file, keyed by its path relative to the session folder (lowercase, forward slashes). */
export type ChangeStat = { add: number; del: number; /** 'same': as last committed. No entry at all: not measured. */ status?: 'new' | 'deleted' | 'renamed' | 'same'; binary?: boolean };
export type { FileView, SaveResult } from './files';
export type { ModelUse, StatsRange, UsageStats } from './stats';
