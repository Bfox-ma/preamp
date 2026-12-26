import { CtxSteps } from './ctxsteps';
import { ALL_CAPABILITIES, carriedText, transcriptText, type Capability, type Engine, type SendOpts } from './engine';
import { OwnTurn } from './ownturn';
import { getSessionMessages, query, type EffortLevel, type HookJSONOutput, type ElicitationRequest, type ElicitationResult, type PermissionMode, type PermissionResult, type PermissionUpdate, type Query, type SDKMessage, type SDKUserMessage, type SlashCommand, type UserDialogRequest, type UserDialogResult } from '@anthropic-ai/claude-agent-sdk';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, realpath, watch } from 'node:fs';
import { open, readdir, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { activityOf, agentName, cliDuration, cliTool, isNarration, contentText, describeTool, displayPath, EDIT, foldOf, gitOps, hasBashDiff, mcpServerLabel, SHOW_CODE_TOOL, DRAFT_TOOL, DEV_SERVER_TOOL, ASK_SESSION_TOOL, SESSIONS_TOOL, PROJECT_TOOLS, toolResult, WALK_SERVER } from './tools.js';
import { addStep, walkContext, walkServer, walkthroughPrompt } from './walkthrough.js';
import { DraftEdits, draftOf } from './draft.js';
import { ThoughtAcc } from './thought.js';
import { endRun, launchOf, mergeProgress, newRun, readAgentLog, reviveRun, RunFiles, type WorkflowRun } from './workflows.js';
import { type BgTask, type McpServer, type ToolCall, type AgentItem, type SubAgent, AGENT_LOG_CAP, AGENT_CAP, isAgentTool, type Entry, type ContextReport, messageSplit, type ContextGrid, type AccountSummary, type PromptImage, type Decision, REJECT_MESSAGE, QUEUED_MAX, type Pending, type State, type FollowSource, type SessionOptions, type ResumePlan, type TaskItem, type FooterNotice, DIALOG_KINDS, setCallProgress } from './state.js';
import { ownSetting, settingsModel, settingsMode, settingsEffort, claudeExecutable, expectedPlugins, userHookEvents } from './settings.js';
import { thoughtPreview } from './turns.js';
import { SYNTHETIC, noteTag, COMPACT_MARK, cleanPrompt, notTyped, queuedPrompt, type TaskNotice, noticeText, queueOp, dropQueued, shownQueue, noticeOf, INTERRUPT_MARK, REJECTED, AUTO_DENIED, RULE_DENIED, type Verdict, verdictOf, TASK_TOOLS, NOTICE_MS, INTERRUPTED_NOTE, INTERRUPTED, pathsIn, quote } from './lines.js';
import { BASH_TAG, SHELL_CONTEXT_CAP, ANSI, capText, shellEnv, killTree } from './shell.js';
import { slicer, transcriptExtras, agentLogsOf, AGENT_QUIET_MS, metaFinished, mtimeOf, ownDir, transcriptFile, locateTranscript, readLines, peerEntry, sysEntry, attachEntry, recallEntry, LIVE_TAIL_MS, LIVE_TAIL_IDLE_MS, liveAttachLine, attachIndex, type LiveTail, type Usage, type Block } from './transcript.js';
import { tidyTitle } from './title.js';
import { TitleTail } from './titletail.js';
import { IDLE_MS, WAIT_MS, FOLLOW_POLL_MS, NO_ASK, ALWAYS_ASK, EDIT_TOOLS, type FollowSig, sigOf, FOLLOW_NOTE, SAFE_CUT, type Follower } from './follow.js';
import { limitReset, apiErrorNote, apiErrorEntry, AUTO_CONTINUE_HORIZON, endNote } from './limits.js';
export type { WorkflowAgent, WorkflowAgentState, WorkflowRun } from './workflows.js';
export type { WalkStep, Walkthrough } from './walkthrough.js';
export { activityOf, agentName, describeTool, groupLabel } from './tools.js';
export type { Hunk, ToolResult } from './tools.js';
export type { SlashCommand } from '@anthropic-ai/claude-agent-sdk';
export { REJECT_MESSAGE, QUEUED_MAX, DIALOG_KINDS } from './state.js';
export type { BgTask, Todo, McpServer, ToolCall, AgentItem, SubAgent, Entry, ContextReport, ContextGrid, AccountSummary, PromptImage, Decision, Pending, State, LastEdit, FollowSource, SessionOptions, ResumePlan, TaskItem, RetryState, FooterNotice, ModelRow } from './state.js';
export { settingsModel, settingsMode, settingsEffort, claudeExecutable } from './settings.js';
export { cleanPrompt, verdictOf, INTERRUPTED_NOTE } from './lines.js';
export type { Verdict } from './lines.js';
export { transcriptFile, locateTranscript, liveAttachLine, attachIndex } from './transcript.js';
export type { TailLine, AttachAnchor } from './transcript.js';
export { LIVE_MS, liveElsewhere, heldByTerminal, FOLLOW_NOTE } from './follow.js';
export { clockAt } from './limits.js';

/** Shift+Tab's cycle, as the CLI's (bypassPermissions joins it only when the session started in it). */
export const MODES: PermissionMode[] = ['default', 'acceptEdits', 'plan', 'auto'];
const EFFORTS: (EffortLevel | 'default')[] = ['default', 'low', 'medium', 'high', 'xhigh', 'max'];
/** Short names /model takes (Claude Code's aliases); any full model id works too. */
const MODEL_ALIASES = ['default', 'opus', 'sonnet', 'haiku', 'fable', 'opus[1m]'];
/** The last command list any session got from Claude Code: a new session's '/' menu starts from it. */
let lastCommands: SlashCommand[] = [];

/** Kept across /clear (reset): the session's settings, not its conversation. */
type Kept = 'model' | 'modelChoice' | 'effort' | 'mode' | 'limits' | 'commands' | 'settingsEffort' | 'baseModel' | 'models' | 'fast' | 'version' | 'addDirs' | 'canBypass' | 'mcp' | 'warnings' | 'cli';

const TASK_STATUS: Record<string, BgTask['status']> = { completed: 'done', failed: 'error', killed: 'stopped', stopped: 'stopped', running: 'running', pending: 'running', paused: 'running' };
const TASK_CAP = 50;
/** A workflow run's task type (listed as a WorkflowRun, not a BgTask). */
const isWorkflowTask = (type?: string) => type === 'local_workflow' || type === 'workflow';
/** Not activity rows: sub-agents (listed as agents), workflow runs (listed as workflows) and the ambient watchers Claude Code marks. */
const skipTask = (type?: string, ambient?: boolean) => type === 'local_agent' || isWorkflowTask(type) || !!ambient;
/** How often live workflow runs are re-read from disk. */
const RUN_POLL_MS = 2000;
/** A read-back run with no end in its files counts as over once its folder has been quiet this long. */
const RUN_QUIET_MS = 2 * 60_000;
/** A run stopped for going quiet is still looked at this often (its json can land, or it can write again)... */
const RUN_STALL_POLL_MS = 30_000;
/** ...until its folder has been quiet this long. */
const RUN_STALL_GIVE_UP_MS = 60 * 60_000;
/** How many workflow runs a session keeps. */
const RUN_CAP = 30;

const fresh = (): Omit<State, Kept> => ({
  entries: [],
  busy: false,
  turnTokens: 0,
  totalTokens: 0,
  ctxTokens: 0,
  ctxMax: 1_000_000,
  costUsd: 0,
  waitMs: 0,
  touched: [],
  paths: [],
  trace: [],
  agents: [],
  queue: [],
  waiting: 0,
  tasks: [],
  workflows: [],
  todos: [],
});

/** Claude Code's own reminder for a /btw side question (sent before the question). */
const BTW_REMINDER = `<system-reminder>This is a side question from the user. You must answer this question directly in a single response.

IMPORTANT CONTEXT:
- You are a separate, lightweight agent spawned to answer this one question
- The main agent is NOT interrupted - it continues working independently in the background
- You share the conversation context but are a completely separate instance
- Do NOT reference being interrupted or what you were "previously doing" - that framing is incorrect

CRITICAL CONSTRAINTS:
- You have NO tools available - you cannot read files, run commands, search, or take any actions
- Do NOT write tool calls or tool output as text (for example invoke or function_calls XML blocks) - nothing you write here is executed; if answering would need reading files, running commands, or searching, say that can't be checked from a side question and suggest asking in the main conversation
- This is a one-off response - there will be no follow-up turns
- You can ONLY provide information based on what you already know from the conversation context
- NEVER say things like "Let me try...", "I'll now...", "Let me check...", or promise to take any action
- If you don't know the answer, say so - do not offer to look it up or investigate

Simply answer the question with the information you have.</system-reminder>`;

/** The messages a frame says it answers. Claude Code sends the list, the last one alone, or neither. */
function answeredBy(m: object): string[] {
  const x = m as { user_message_uuids?: string[]; user_message_uuid?: string };
  return x.user_message_uuids?.length ? x.user_message_uuids : x.user_message_uuid ? [x.user_message_uuid] : [];
}

export class Session implements Engine {
  readonly kind = 'claude' as const;
  /** Claude Code has every feature the app knows. */
  readonly capabilities: ReadonlySet<Capability> = new Set(ALL_CAPABILITIES);
  state: State;
  private listeners = new Set<() => void>();
  private q?: Query;
  private abort?: AbortController;
  private calls = new Map<string, ToolCall>();
  /** What each request's context was and what each result cost (the Context display and the expensive-step line). */
  ctxSteps: CtxSteps;
  /** Refusals reported (permission_denied) before their tool call arrived. */
  private denials = new Map<string, 'auto' | 'rule'>();
  /** Inputs of calls still waiting for their result (to describe the result; never sent to the window). */
  private inputs = new Map<string, Record<string, unknown>>();
  private outByMsg = new Map<string, number>();
  /** The busy stretch's tokens from earlier segments (a steer answered mid-turn), so the count keeps going. */
  private segBase = 0;
  private turnCalls: ToolCall[] = [];
  /** The assistant entry currently receiving streamed text, if any. */
  private live?: Extract<Entry, { kind: 'assistant' }>;
  /** Prompts waiting for an answer, oldest first. */
  private prompts: Pending[] = [];
  private nextPromptId = 1;
  private disposed = false;
  /** A load() is under way (until its second pass is done): prompts queue, another load is ignored. */
  private loading = false;
  private readonly titles: TitleTail;
  /** Bumped by reset(): a load that yielded and finds it changed was overtaken (a /clear, another conversation). */
  private loadGen = 0;
  get resets() {
    return this.loadGen;
  }
  /** Feeds user messages into the long-lived Claude process. */
  private inbox?: { push: (m: SDKUserMessage) => void; close: () => void };
  /** Resolves the promise send() returned when its turn ends. */
  private turnDone?: () => void;
  /** Options changed that only apply at start-up (effort): restart before the next turn. */
  private stale = false;
  /** The deferred-restart line was shown for the current stale change. */
  private staleNoted = false;
  /** total_cost_usd is cumulative for one Claude process; this is its value at the last turn end. */
  private processCost = 0;
  /** The user stopped this turn, so its error ending is expected, not a failure. */
  private interrupted = false;
  /** noClaude's refusal was noted (the background starts, '/' menu and MCP status, say it once). */
  private refusalNoted = false;
  /** Counts turns, so a process start deferred for one turn can tell it is still that turn. */
  private turnSeq = 0;
  /** uuids of messages sent to the current process that no result has answered yet. */
  private inflight: string[] = [];
  /** This Claude Code names the messages a result answers. */
  private listsAnswers = false;
  /** A frame said the turn now running answers the followed prompt. */
  private ownSeen = false;
  private own = new OwnTurn();
  /** The latest transcript entry uuid (assistant / user), i.e. where a fork taken now would cut. */
  private lastChainUuid?: string;
  /** Set by rewind/fork: the next process resumes here instead of the plain session. */
  private resumePlan?: ResumePlan;
  /** Sub-agents by their Task call id; which agent made each sub-agent call; Claude Code's agent ids. */
  private agentMap = new Map<string, SubAgent>();
  private callAgent = new Map<string, string>();
  private agentIds = new Map<string, string>();
  /** Agents Claude Code reports progress for (its token count wins over ours). */
  private progressed = new Set<string>();
  /** Task notifications already applied (the same one is written as a queue entry, an attachment and a user line). */
  private noticed = new Set<string>();
  /** Each sub-agent's own transcript file, and its latest line there: when, and whether it was a final reply. */
  private agentFileOf = new Map<string, string>();
  private agentLast = new Map<string, { at: number; final: boolean }>();
  /** A resumed (not followed) conversation with a background agent still being written elsewhere: checks when it ends. */
  private quietTimer?: ReturnType<typeof setInterval>;
  /** Claude Code's task id for each sub-agent (by its Task call id), so a background agent can be stopped. */
  private agentTasks = new Map<string, string>();
  /** Finished '!' commands (CLI wrappers) that go to Claude ahead of your next message. */
  private shellContext: string[] = [];
  /** '!' commands still running (Esc kills them). */
  private shells = new Set<ChildProcess>();
  /** Images of messages that had to wait in the queue; they go with the next send. */
  private queuedImages: PromptImage[] = [];
  /** App notes for Claude held while idle (Changes' Revert): self-closing tags that ride ahead of the next prompt. */
  private notes: string[] = [];
  /** Drafts the user edited since Claude last saw them (ADR 0025): go ahead of the next prompt. */
  private drafts = new DraftEdits();
  /** This turn printed something (a reply, a tool call, command output): its result text isn't needed. */
  private turnPrinted = false;
  /** Claude itself answered this turn (text or a tool call), not only a command's printout. */
  private replied = false;
  /** This turn ran a slash command: no 'Worked for' line when all it did was print. */
  private slashTurn = false;
  /** Follow edits counter; outside state so reset() / load() never restart it (the panes remember the last seq). */
  private editSeq = 0;
  /** This turn stopped on a usage limit (auto-continue arms when it ends). */
  private limitHit = false;
  /** Clears expired footer notices (State.notices). */
  private noticeTimer?: ReturnType<typeof setTimeout>;
  /** resetsAt (seconds) of the window Claude Code last said rejected a request. */
  private rejectedReset?: number;
  private autoTimer?: ReturnType<typeof setTimeout>;
  /** What auto-continue sends: the prompt again when Claude hadn't answered yet, else 'continue'. */
  private autoText = 'continue';
  /** Set while this session follows a conversation another process is writing (live follow). */
  private follower?: Follower;
  /** Set while this session's own process runs: its transcript, read for the attachment rows the SDK doesn't stream. */
  private liveTail?: LiveTail;
  /** Workflow runs' files on disk, by run id; runs this Claude process runs (it reports their end); the poll. */
  private runFiles = new Map<string, RunFiles>();
  /** The stream index of the thinking block now streaming. */
  private thinkIndex?: number;
  /** Thinking whose reply has not come yet: it waits across tool calls. */
  private thought = new ThoughtAcc();
  /** The thinking block now streaming, for state.thinkingPreview. */
  private thinkText = '';
  /** Agents (task ids) that sent a hand-back or peer message this session. */
  private peers = new Set<string>();
  private ownRuns = new Set<WorkflowRun>();
  private runTimer?: ReturnType<typeof setInterval>;
  private runReading = false;
  /** A read was asked for while one ran (a run added mid-read, say): read again when it ends. */
  private runAgain = false;

  constructor(
    readonly cwd: string,
    private opts: SessionOptions = {},
  ) {
    const mode = opts.mode ?? settingsMode(cwd);
    this.ctxSteps = new CtxSteps(cwd);
    this.titles = new TitleTail(cwd, (t) => this.takeTitle(t) && this.emit(), (n) => this.state.busy || n % 5 === 0);
    this.state = {
      ...fresh(),
      model: 'default',
      modelChoice: 'default',
      effort: 'default',
      mode,
      limits: {},
      commands: lastCommands,
      settingsEffort: settingsEffort(cwd, 'default'),
      baseModel: settingsModel(cwd),
      addDirs: [],
      canBypass: mode === 'bypassPermissions',
      mcp: [],
      warnings: [],
    };
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getState = () => this.state;

  /** show_code drew a step: it goes into the walkthrough and onto the screen. */
  private showStep(step: Parameters<typeof addStep>[1], place: Parameters<typeof addStep>[2]) {
    this.state.walkthrough = addStep(this.state.walkthrough, step, place);
    this.emit();
  }

  /** Prev / Next in the walkthrough (local: Claude is told only with your next prompt). */
  walkTo(index: number) {
    const w = this.state.walkthrough;
    if (!w || index < 0 || index >= w.steps.length) return;
    this.state.walkthrough = { ...w, at: index, single: undefined, open: true };
    this.emit();
  }

  /** Close the walkthrough panel (Claude's next show_code opens it again). */
  closeWalkthrough() {
    const w = this.state.walkthrough;
    if (!w?.open) return;
    this.state.walkthrough = { ...w, open: false };
    this.emit();
  }

  /**
   * Tell Claude something the user did outside the chat (Changes' Revert hunk), so its picture of the files
   * is not stale. While it works the note reaches it at its next step without cutting the step short (like a
   * message to an agent); while idle it is held and goes ahead of the next prompt. It is a self-closing tag,
   * so cleanPrompt() drops it on read-back. Never for a followed session (ADR 0012).
   */
  tellClaude(text: string) {
    if (this.disposed || this.state.follow || !text.trim()) return;
    const tag = noteTag(text);
    if (this.state.busy && this.q && this.inbox && !this.loading) {
      this.inbox.push({ type: 'user', message: { role: 'user', content: tag }, parent_tool_use_id: null, priority: 'next', uuid: randomUUID() } as SDKUserMessage);
      this.push({ kind: 'info', at: new Date(), text: `Told Claude: ${text}`, tone: 'notice' });
    } else {
      this.notes.push(tag);
      this.push({ kind: 'info', at: new Date(), text: `Claude will be told with your next prompt: ${text}`, tone: 'notice' });
    }
    this.emit();
  }
  /**
   * The user edited a draft card (ADR 0025); text is its whole current text (draftText()). Held for the next
   * prompt, which carries it to Claude; editing back to what Claude last saw takes it back. Never for a followed
   * session (ADR 0012).
   */
  editDraft(id: string, text: string) {
    const d = this.calls.get(id)?.draft;
    if (this.disposed || this.state.follow || !d) return;
    this.drafts.edit(id, text, d);
  }
  /** Take back a note still held for the next prompt (Undo revert). False when it already went. */
  dropNote(text: string): boolean {
    const i = this.notes.indexOf(noteTag(text));
    if (i < 0) return false;
    this.notes.splice(i, 1);
    this.push({ kind: 'info', at: new Date(), text: `Note taken back: ${text}`, tone: 'notice' });
    this.emit();
    return true;
  }

  /** You saved this file from the app: it counts as edited in this session (Changes, tree dots, overlaps). */
  markTouched(path: string) {
    if (this.state.touched.includes(path)) return this.emit();
    this.state.touched = [...this.state.touched, path];
    this.emit();
  }

  private emit() {
    // A new state object per change; the entries array is not copied (main diffs entries by fingerprint, not by reference).
    this.state = { ...this.state };
    for (const fn of this.listeners) fn();
  }

  private nextEntryId = 1;
  private push<T extends Entry>(e: T): T {
    e.id = this.nextEntryId++;
    this.state.entries.push(e);
    if (e.kind === 'user' && !e.steer) this.thought.drop(); // thinking no reply took: the turn before ended without one
    if (e.kind === 'error' && this.state.busy) this.state.turnError = true;
    return e;
  }

  /** When the current wait on the user began (an ask showing), for state.waitMs. */
  private waitSince?: number;
  private syncPrompts() {
    if (this.prompts[0] && this.waitSince === undefined) this.waitSince = Date.now();
    else if (!this.prompts[0] && this.waitSince !== undefined) {
      this.state.waitMs += Date.now() - this.waitSince;
      this.waitSince = undefined;
    }
    this.state.pending = this.prompts[0];
    this.state.waiting = Math.max(0, this.prompts.length - 1);
    this.state.queued = this.prompts.slice(1, 1 + QUEUED_MAX);
    // A background agent's box waits while no turn runs: what it held up goes once it is answered.
    if (!this.prompts.length && !this.state.busy && this.own.waiting) setImmediate(() => !this.prompts.length && !this.state.busy && !this.disposed && this.drain());
  }

  /**
   * Images that came with an answer. The CLI puts them in the same message as the tool's result (its
   * contentBlocks); the SDK's permission answer carries text only, so they follow at once as a message at
   * priority 'next', which Claude Code adds at Claude's next step, beside that result.
   */
  private answerImages(images?: PromptImage[]) {
    if (!images?.length || !this.inbox) return;
    const content = images.map((i) => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: i.mediaType as 'image/png', data: i.data } }));
    this.inbox.push({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null, priority: 'next', uuid: randomUUID() } as SDKUserMessage);
  }

  /** Answer a specific prompt; ignored if it is no longer waiting. */
  respond(id: number, d: Decision) {
    const p = this.prompts.find((x) => x.id === id);
    if (!p) return;
    p.respond(d);
    if (d.behavior === 'allow' && d.note?.trim()) void this.send(d.note.trim());
  }

  /** Stop for good (the window switched away). Nothing queued may run afterwards. */
  dispose() {
    this.disposed = true;
    this.own.forget(this.state.queue);
    this.stopFollow();
    this.stopLiveTail();
    this.titles.close();
    clearTimeout(this.autoTimer);
    clearTimeout(this.noticeTimer);
    clearInterval(this.quietTimer);
    clearInterval(this.runTimer);
    this.state.queue = [];
    for (const p of [...this.prompts]) p.respond({ behavior: 'deny', message: 'The session was closed.' });
    for (const c of this.shells) killTree(c);
    this.q?.interrupt().catch(() => {});
    this.closeQuery();
    this.abort?.abort();
    this.listeners.clear();
  }

  setPermissionMode(mode: PermissionMode) {
    if (this.followBlocked()) return;
    this.setMode(mode);
    this.emit();
  }

  /** Every mode change goes through here, so the mode before plan mode is known. */
  private noteMode(mode: string) {
    if (mode === 'plan' && this.state.mode !== 'plan') this.state.prePlanMode = this.state.mode;
    this.state.mode = mode as PermissionMode;
  }
  private setMode(mode: PermissionMode) {
    this.noteMode(mode);
    this.q?.setPermissionMode(mode).catch(() => {});
  }

  cycleMode() {
    if (this.followBlocked()) return;
    const ring: PermissionMode[] = this.state.canBypass ? [...MODES, 'bypassPermissions'] : MODES;
    const i = ring.indexOf(this.state.mode);
    this.setMode(ring[(i + 1) % ring.length]);
    this.emit();
  }

  /** A line in the transcript that no turn wrote: a command Preamp ran itself (with what it printed), or a note. */
  hostAsk(tool: string, summary: string, input: Record<string, unknown>, reason?: string): Promise<Decision> {
    return new Promise((resolve) => {
      let done = false;
      const p: Pending = {
        id: this.nextPromptId++,
        tool,
        summary,
        input,
        decisionReason: reason,
        since: Date.now(),
        respond: (d) => {
          if (done) return;
          done = true;
          this.prompts = this.prompts.filter((x) => x !== p);
          this.syncPrompts();
          this.emit();
          resolve(d);
        },
        answer: (c) => p.respond(c === 'deny' ? { behavior: 'deny', user: true } : { behavior: 'allow', always: c === 'always', user: true }),
      };
      this.prompts.push(p);
      this.syncPrompts();
      this.emit();
    });
  }

  callProgress(tool: string, line: string) {
    if (setCallProgress(this.state.entries, tool, line)) this.emit();
  }
  note(text: string, cmd?: string) {
    if (this.disposed) return;
    if (cmd !== undefined) this.push({ kind: 'cmd', at: new Date(), text, cmd });
    else this.push({ kind: 'info', at: new Date(), text });
    this.emit();
  }

  /**
   * Claude Code's command list for the '/' menu. Starts this session's process when none runs (the next
   * turn reuses it), so the list has this folder's commands, skills, plugins and MCP prompts.
   */
  async loadCommands(): Promise<void> {
    if (this.disposed || this.state.follow) return;
    // Not before a pending rewind/fork's first message: that process would take the fork's place.
    const free = () => !this.state.busy && !this.loading && !this.resumePlan && !this.state.follow;
    // Until it reports, the menu shows the last list any session got (State.commands starts from it).
    const q = this.q ?? (free() ? await this.startSoon(free, true) : undefined);
    if (!q) return;
    try {
      const list = await q.supportedCommands();
      if (this.q === q) this.setCommands(list);
    } catch {
      /* keep what we have */
    }
  }

  private setCommands(list: SlashCommand[]) {
    if (!Array.isArray(list) || !list.length) return;
    this.state.commands = list;
    lastCommands = list;
    this.emit();
  }

  /** /add-dir: one more working directory, from the next process on (the current one restarts before the next turn). */
  addDir(dir: string): boolean {
    if (this.state.addDirs.some((d) => d.toLowerCase() === dir.toLowerCase())) return false;
    this.state.addDirs = [...this.state.addDirs, dir];
    this.stale = true;
    this.emit();
    return true;
  }

  /** Settings changed on disk (a /permissions rule): the next turn starts a fresh process that reads them. */
  restartSoon() {
    this.stale = true;
  }

  /** /permissions Workspace: drop a directory this session added (the current process restarts before the next turn). */
  removeDir(dir: string): boolean {
    const next = this.state.addDirs.filter((d) => d.toLowerCase() !== dir.toLowerCase());
    if (next.length === this.state.addDirs.length) return false;
    this.state.addDirs = next;
    this.stale = true;
    this.emit();
    return true;
  }

  interrupt() {
    for (const c of this.shells) killTree(c);
    if (this.state.busy && this.followBlocked()) return;
    if (!this.state.busy) return;
    this.interrupted = true;
    for (const p of [...this.prompts]) p.respond({ behavior: 'deny', message: 'The user interrupted.' });
    // The turn's process has not started yet (send defers it): nothing reached Claude, so the turn just ends.
    if (!this.q) return this.finishTurn();
    this.q.interrupt().catch(() => this.abort?.abort());
  }

  unqueue(i: number) {
    this.state.queue = this.state.queue.filter((_, j) => j !== i);
    this.own.check(this.state.queue);
    this.emit();
  }

  /** Start a new conversation (keeps model, effort and mode). */
  reset() {
    if (this.state.busy && !this.state.follow) return;
    this.own.forget(this.state.queue);
    this.stopFollow();
    this.stopLiveTail();
    this.titles.unbind();
    clearTimeout(this.autoTimer);
    this.closeQuery();
    this.resumePlan = undefined;
    this.lastChainUuid = undefined;
    this.loadGen++;
    const { model, modelChoice, effort, mode, limits, commands, settingsEffort, baseModel, models, fast, version, addDirs, canBypass, mcp, warnings, cli } = this.state;
    this.state = { ...fresh(), model, modelChoice, effort, mode, limits, commands, settingsEffort, baseModel, models, fast, version, addDirs, canBypass, mcp, warnings, cli };
    this.agentTasks.clear();
    this.shellContext = [];
    this.queuedImages = [];
    this.notes = [];
    this.drafts.clear();
    this.calls.clear();
    this.ctxSteps = new CtxSteps(this.cwd);
    this.inputs.clear();
    this.agentMap.clear();
    this.callAgent.clear();
    this.agentIds.clear();
    this.progressed.clear();
    this.noticed.clear();
    this.agentFileOf.clear();
    this.agentLast.clear();
    clearInterval(this.quietTimer);
    this.quietTimer = undefined;
    this.runFiles.clear();
    this.ownRuns.clear();
    this.peers.clear();
    clearInterval(this.runTimer);
    this.runTimer = undefined;
    this.emit();
  }

  /**
   * Load a saved session's transcript and continue it on the next prompt. With follow, another process
   * (the terminal) is still writing it: show it read-only and stream its new lines in (live follow).
   */
  async load(sessionId: string, when?: number, plan?: ResumePlan & { detached?: boolean }, follow?: FollowSource | Promise<FollowSource | undefined>, inheritedTitle?: string) {
    if (this.follower) {
      // Switching away from a followed conversation (or re-reading it after the file was cut short).
      this.stopFollow();
      this.state.busy = false;
    }
    if (this.state.busy || this.loading) return;
    this.loading = true;
    // Said at once, so the window can show it is loading (State.loading) instead of waiting on the reads.
    const loading = { sessionId, since: Date.now() };
    this.state.loading = loading;
    this.emit();
    const quit = () => {
      this.loading = false;
      if (this.state.loading === loading) {
        delete this.state.loading;
        this.emit();
      }
    };
    let msgs: Awaited<ReturnType<typeof getSessionMessages>>;
    let extras: Awaited<ReturnType<typeof transcriptExtras>>;
    let found: string | undefined;
    let file: string | undefined;
    let tailFrom = 0;
    let mtime = Date.now();
    try {
      const followed = await follow;
      follow = followed;
      found = await locateTranscript(sessionId, this.cwd);
      // Tailing starts at the last whole line written before the reads below, so nothing falls in between.
      file = followed && !plan ? found : undefined;
      // The long form: fs.watch on Windows trips over short (8.3) path names.
      if (file) file = await new Promise<string>((ok) => realpath.native(file!, (err, p) => ok(err ? file! : p)));
      if (file) {
        try {
          const st = await stat(file);
          mtime = st.mtimeMs;
          const n = Math.min(st.size, 256 * 1024);
          const buf = Buffer.alloc(n);
          const fh = await open(file, 'r');
          try {
            await fh.read(buf, 0, n, st.size - n);
          } finally {
            await fh.close();
          }
          tailFrom = st.size - n + buf.lastIndexOf(10) + 1;
        } catch {
          /* read from the start */
        }
      }
      // The SDK's reader builds the conversation's chain; one streamed pass of our own reads what it drops.
      // Found outside this folder's own project folder (opened from another folder): no dir, so the SDK searches every project.
      const elsewhere = !!found && found.toLowerCase() !== join(ownDir(this.cwd), `${sessionId}.jsonl`).toLowerCase();
      [msgs, extras] = await Promise.all([getSessionMessages(sessionId, elsewhere ? {} : { dir: this.cwd }), transcriptExtras(found)]);
    } catch (err) {
      quit();
      throw err;
    }
    if (this.state.busy || this.disposed) return quit(); // a turn started while we were reading
    const queued = this.state.queue;
    this.reset();
    const gen = this.loadGen;
    this.state.queue = queued;
    this.state.loading = loading; // reset dropped it; still loading until the transcript is in
    const fallback = new Date(when ?? Date.now());
    this.bindId(sessionId, extras.readTo);
    this.state.inheritedTitle = inheritedTitle;
    let prev: string | undefined;
    let sig: FollowSig | undefined;
    let safe: string | undefined;
    let promptAt: number | undefined;
    this.state.title = extras.title;
    // Task notifications go in where they happened (a dim note), ending their agents.
    const notices = extras.notices;
    let ni = 0;
    const steers = extras.steers;
    const steerIds = new Set(steers.flatMap((q) => q.ids));
    let si = 0;
    // System lines (turn lines, recaps, notices) go in where they happened. With nothing from the reader, the tail reads them.
    // Only lines on the conversation's chain (a rewound or forked branch keeps its own): parent read back, or a kept system line.
    const onChain = new Set(msgs.map((m) => m.uuid));
    const sys = msgs.length
      ? extras.sys.filter((y) => {
          if (!y.parent || !onChain.has(y.parent)) return false;
          if (y.uuid) onChain.add(y.uuid);
          return true;
        })
      : [];
    let yi = 0;
    const flush = (until: number) => {
      while (ni < notices.length && (notices[ni].at ?? 0) <= until) this.applyNotice(notices[ni++], true);
      while (yi < sys.length && sys[yi].at <= until) {
        const y = sys[yi++];
        if (y.peer) this.handedBack(y.peer);
        this.push(y.e);
      }
      // Prompts typed mid-turn go in where they were sent.
      while (si < steers.length && steers[si].at <= until) {
        const q = steers[si++];
        this.steerFromTranscript(q.text, new Date(q.at), q.ids, prev);
      }
    };
    // Another load, a /clear or closing the session while this one yielded: drop what is left of it.
    const stale = () => this.disposed || this.loadGen !== gen;
    const slice = slicer();
    try {
    for (const m of msgs) {
      const y = slice();
      if (y) {
        await y;
        if (stale()) return;
      }
      if (m.parent_tool_use_id) {
        const c = (m.message as { content?: string | Block[] } | undefined)?.content;
        const t = extras.times.get(m.uuid);
        if (m.type === 'assistant' && Array.isArray(c)) this.subAssistant(m.parent_tool_use_id, c, undefined, t ? new Date(t) : fallback);
        continue;
      }
      const t = extras.times.get(m.uuid);
      if (t) flush(t);
      // The reader turns some queued prompts into user lines (under the id they were sent as): shown once, as the steer.
      const steer = steerIds.has(m.uuid) ? steers.findIndex((q) => q.ids.includes(m.uuid)) : -1;
      if (steer >= 0) {
        if (steer >= si) {
          const q = steers.splice(steer, 1)[0];
          this.steerFromTranscript(q.text, new Date(q.at), q.ids, prev);
        }
        prev = m.uuid;
        continue;
      }
      const before = prev;
      prev = m.uuid;
      const at = t ? new Date(t) : undefined;
      const msg = m.message as { id?: string; content?: string | Block[]; stop_reason?: unknown; usage?: Usage } | undefined;
      if (extras.skip.has(m.uuid)) {
        if (extras.compact.has(m.uuid)) this.push({ kind: 'info', at: at ?? fallback, text: 'Conversation compacted', tone: 'compact' });
        continue;
      }
      if (m.type === 'assistant') this.ctxFrom(msg?.usage, msg?.id, at);
      // 'Allowed by auto mode' is a live-only note in the CLI (read once, then dropped): a replay never shows it.
      // Denial verdicts stay, since the CLI draws those from the transcript too.
      this.ingest(
        m.type,
        m.uuid,
        msg?.content,
        at,
        fallback,
        before,
        (id) => extras.results.get(id),
        (id) => {
          const v = extras.verdicts.get(id);
          return v === 'allowed' ? undefined : v;
        },
        extras.apiErrors.get(m.uuid),
      );
      if (file) {
        const g = sigOf(m.type, msg?.content, msg?.stop_reason);
        if (g) {
          sig = g;
          if (SAFE_CUT.has(g.kind)) safe = m.uuid;
          if (g.kind === 'prompt') promptAt = t;
        }
      }
    }
    // Nothing came back from the reader: the tail below reads it all, notifications included.
    if (msgs.length) flush(Infinity);
    this.lastChainUuid = prev;
    // The other process's queue as of where tailing starts (the tail applies the rest): its lines came with the pass above.
    const queue: string[] = [];
    if (file) {
      const from = msgs.length ? tailFrom : 0;
      for (const { line, end } of extras.queueOps) {
        if (end >= from) continue;
        try {
          queueOp(JSON.parse(line), queue);
        } catch {
          /* a partial line */
        }
      }
      this.state.follow = { source: follow as FollowSource, idle: false, waiting: false, queued: shownQueue(queue) };
    }
    // The transcript is in: show it now. Sub-agent logs, runs and the end-of-load settling follow and patch it
    // (a rewind point waits for them, since its cut and compaction note depend on the whole list).
    delete this.state.loading;
    if (!plan) {
      this.markCompactSaved();
      this.emit();
    }

    // Second pass: the sub-agents' own transcripts, read and replayed in slices.
    const { agentLogs, agentFiles } = await agentLogsOf(found);
    if (stale()) return;
    for (const [f, a] of agentFiles) this.agentFileOf.set(a.id, f);
    if (!(await this.replayAgents(agentLogs, stale))) return;
    this.loading = false;
    void this.scanRuns(!!file);
    if (file) {
      // Followed: what is still running stays running (the other process is on it), unless its own file says it is over.
      for (const [, a] of agentFiles) {
        const ag = this.agentMap.get(a.id);
        if (a.finished && ag?.status === 'running') this.endAgentAs(ag, 'done', this.agentLast.get(ag.id)?.at);
      }
      this.settleQuiet(false);
      this.markCompactSaved();
      this.startFollow({
        file,
        queue,
        // Nothing came back from the reader (it can miss a file still being written): tail it all.
        offset: msgs.length ? tailFrom : 0,
        seen: new Set([...msgs.map((m) => m.uuid), ...(msgs.length ? [...steers.flatMap((q) => q.ids), ...extras.sys.flatMap((y) => (y.uuid ? [y.uuid] : []))] : [])]),
        subDir: join(file.replace(/\.jsonl$/, ''), 'subagents'),
        // Tailing it all from the start: the agents' files too (their agents only appear as the tail reads on).
        agents: msgs.length ? agentFiles : new Map(),
        source: follow as FollowSource,
        sig,
        safe,
        promptAt,
        mode: extras.mode,
        lastWrite: mtime,
      });
      this.refreshFollow();
      this.emit();
      return;
    }
    this.endRunning();
    this.markCompactSaved();
    if (plan) {
      // A rewind or fork saved before its first reply: show the transcript cut where it was cut.
      const cut = plan.at ? this.state.entries.findIndex((e) => e.kind === 'user' && e.forkPoint === plan.at) : -1;
      if (cut >= 0) this.state.entries = this.state.entries.slice(0, cut);
      this.resumePlan = { sessionId: plan.sessionId, at: plan.at, fork: plan.fork };
      this.lastChainUuid = plan.at;
      if (plan.detached) {
        this.state.title = undefined; // not inherited: a fork made with forkFrom() has its own name
        this.bindId(undefined);
      }
    }
    this.push({ kind: 'info', at: new Date(), text: plan ? (plan.fork && !plan.at ? 'Forked: your next prompt starts a copy, the original stays as it is' : 'Restored to the rewind point') : 'Resumed conversation' });
    this.emit();
    // Anything sent while the transcript was loading goes now.
    if (this.state.queue.length && !this.state.busy) void this.send(this.state.queue.splice(0).join('\n\n'));
    } finally {
      // However it ended (done, dropped as stale, or thrown), the session is no longer loading.
      this.loading = false;
      if (this.state.loading === loading) {
        delete this.state.loading;
        this.emit();
      }
    }
  }

  /**
   * The CLI's 'Earlier messages are saved in <file>' under the newest compaction line only, when this
   * conversation's transcript file is known. Older compaction lines lose it (new objects, so the window redraws them).
   */
  private markCompactSaved() {
    const s = this.state;
    const file = s.sessionId ? transcriptFile(s.sessionId, this.cwd) : undefined;
    const sub = file ? `Earlier messages are saved in ${displayPath(file, this.cwd, homedir())}` : undefined;
    let last = -1;
    s.entries.forEach((e, i) => {
      if (e.kind === 'info' && e.tone === 'compact') last = i;
    });
    s.entries = s.entries.map((e, i) => {
      if (e.kind !== 'info' || e.tone !== 'compact') return e;
      const want = i === last ? sub : undefined;
      return e.sub === want ? e : { ...e, sub: want };
    });
  }

  /** A loaded transcript's calls and agents that never finished were cut off: show them interrupted. */
  private endRunning() {
    for (const c of this.calls.values()) {
      if (c.status !== 'running') continue;
      c.status = 'error';
      c.result = INTERRUPTED;
      c.cut = true;
    }
    // A background agent keeps running only while its own file is still being written (another process runs it).
    let live = false;
    for (const a of this.agentMap.values()) {
      if (a.status !== 'running') continue;
      if (a.background && this.agentLive(a)) {
        live = true;
        continue;
      }
      this.endAgentAs(a, a.background ? 'done' : 'interrupted', this.agentLast.get(a.id)?.at ?? a.startedAt);
    }
    if (live && !this.quietTimer) {
      this.quietTimer = setInterval(() => {
        if (this.settleQuiet(true)) this.emit();
        if (![...this.agentMap.values()].some((a) => a.status === 'running' && a.background)) {
          clearInterval(this.quietTimer);
          this.quietTimer = undefined;
        }
      }, 15_000);
    }
  }

  /** A background agent's own transcript is still being written and doesn't say it is over. */
  private agentLive(a: SubAgent): boolean {
    const file = this.agentFileOf.get(a.id);
    return Date.now() - mtimeOf(file) < AGENT_QUIET_MS && !this.agentLast.get(a.id)?.final && !metaFinished(file);
  }

  /**
   * Background agents whose own transcript has gone quiet: finished when its last line was a final reply or
   * Claude Code marked it finished (strict: when quiet at all, for a conversation nothing here is tailing).
   */
  private settleQuiet(strict: boolean): boolean {
    let changed = false;
    const now = Date.now();
    for (const a of this.agentMap.values()) {
      if (a.status !== 'running' || !a.background) continue;
      const file = this.agentFileOf.get(a.id);
      const mtime = mtimeOf(file);
      if (file && now - mtime < AGENT_QUIET_MS) continue;
      const last = this.agentLast.get(a.id);
      if (!strict && file && !last?.final && !metaFinished(file)) continue;
      this.endAgentAs(a, 'done', last?.at ?? (mtime || undefined));
      changed = true;
    }
    return changed;
  }

  /** A task-notification: its agent ended (Claude Code's own totals win). With note, a dim line says so in the transcript. */
  private applyNotice(n: TaskNotice, note: boolean): boolean {
    if (this.noticed.has(n.key)) return false;
    this.noticed.add(n.key);
    // A workflow run ended (its json, written as it ends, gives the final numbers).
    const run = this.runOf(n.toolUseId, n.taskId);
    if (run) {
      const ended = endRun(run, n.status === 'done' ? 'done' : n.status === 'error' ? 'error' : 'stopped', n.durationMs !== undefined ? run.startedAt + n.durationMs : n.at);
      if (this.runFiles.has(run.id)) this.pollRuns();
      return ended;
    }
    const a =
      (n.toolUseId ? this.agentMap.get(n.toolUseId) : undefined) ??
      (n.taskId ? this.agentMap.get(this.agentIds.get(n.taskId) ?? [...this.agentTasks].find(([, t]) => t === n.taskId)?.[0] ?? '') : undefined);
    if (!a) return false;
    if (n.tokens !== undefined) {
      a.tokens = n.tokens;
      this.progressed.add(a.id);
    }
    if (n.toolUses !== undefined) a.toolUses = Math.max(a.toolUses, n.toolUses);
    if (a.status === 'running') this.endAgentAs(a, n.status, this.runEnd(a, n.durationMs) ?? n.at);
    else a.rev++;
    // An agent that handed back already has its 'Message from' row: the CLI draws no second line for its end.
    if (note && !(n.taskId && this.peers.has(n.taskId))) {
      const word = n.status === 'done' ? 'finished' : n.status === 'error' ? 'failed' : 'stopped';
      this.push({ kind: 'info', at: new Date(n.at ?? Date.now()), text: `Agent ${word}: ${a.description || a.name}`, tone: 'task', agent: n.taskId });
    }
    return true;
  }

  /** An agent handed back: its 'Message from' row stands in for the end notice (queued just before it, so drop that one). */
  private handedBack(from: string) {
    this.peers.add(from);
    const s = this.state;
    if (s.entries.some((e) => e.kind === 'info' && e.tone === 'task' && e.agent === from)) s.entries = s.entries.filter((e) => !(e.kind === 'info' && e.tone === 'task' && e.agent === from));
  }

  /** Context use from a main-thread assistant message of a transcript (the CLI's own count is only there live). */
  private ctxFrom(u: Usage | undefined, id?: string, at?: Date) {
    if (!u) return;
    this.ctxStep(id, u, (at ?? new Date()).getTime());
    const n = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.output_tokens ?? 0);
    if (n > 0) this.state.ctxTokens = n;
  }

  /** A main-conversation request's usage into the context steps; the results it measured get their cost. */
  private ctxStep(id: string | undefined, u: Usage, at: number) {
    const input = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
    const costs = this.ctxSteps.usage(id, input, u.output_tokens ?? 0, at);
    for (const [cid, t] of costs ?? []) {
      const c = this.calls.get(cid);
      if (c) c.ctx = t;
    }
  }

  /** One main-conversation message of a transcript (read back, or tailed live) into entries. */
  private ingest(type: string, uuid: string, content: string | Block[] | undefined, at: Date | undefined, fallback: Date, before: string | undefined, result: (toolUseId: string) => unknown, verdict?: (toolUseId: string) => Verdict | undefined, apiError?: string) {
    const s = this.state;
    // An API error Claude Code wrote as an assistant line: its text, drawn as the CLI draws errors.
    if (type === 'assistant' && apiError) {
      this.push(apiErrorEntry(apiError, content, at ?? fallback, s.limits));
      return;
    }
    if (type === 'user') {
      if (typeof content === 'string') {
        if (this.shellFromTranscript(content, at ?? fallback)) return;
        if (this.commandFromTranscript(content, at ?? fallback, uuid, before)) return;
        if (INTERRUPT_MARK.test(content)) this.push({ kind: 'info', at: at ?? fallback, text: INTERRUPTED_NOTE });
        else this.typedPrompt(content, at, fallback, uuid, before);
        return;
      }
      for (const b of content ?? []) {
        if (b.type === 'text' && b.text && this.shellFromTranscript(b.text, at ?? fallback)) continue;
        if (b.type === 'text' && b.text && this.commandFromTranscript(b.text, at ?? fallback, uuid, before)) continue;
        if (b.type === 'text' && b.text && INTERRUPT_MARK.test(b.text)) {
          this.push({ kind: 'info', at: at ?? fallback, text: INTERRUPTED_NOTE });
        } else if (b.type === 'text' && b.text) {
          this.typedPrompt(b.text, at, fallback, uuid, before);
        } else if (b.type === 'tool_result' && b.tool_use_id) {
          this.settleCall(b.tool_use_id, !!b.is_error, (b as { content?: unknown }).content, result(b.tool_use_id), at ?? fallback, verdict?.(b.tool_use_id));
        }
      }
    } else if (type === 'assistant' && Array.isArray(content)) {
      for (const b of content) {
        if (b.type === 'text' && b.text?.trim()) this.push({ kind: 'assistant', at, text: b.text.trim(), ...this.thought.take() });
        else if (isNarration(b)) this.push({ kind: 'assistant', at, text: b.thinking!.trim(), narration: true });
        else if (b.type === 'thinking') this.thought.add(b.thinking);
        else if (b.type === 'tool_use' && b.id && b.name) this.addToolCall(b.id, b.name, b.input ?? {}, at ?? fallback, null);
      }
    }
  }

  /** A user line's text from a transcript: a '> ' prompt only when the user typed it (harness wrappers and tags left out). */
  private typedPrompt(raw: string, at: Date | undefined, fallback: Date, uuid: string, before: string | undefined) {
    if (SYNTHETIC.test(raw)) return;
    if (COMPACT_MARK.test(raw)) {
      this.push({ kind: 'info', at: at ?? fallback, text: 'Conversation compacted', tone: 'compact' });
      return;
    }
    const text = cleanPrompt(raw);
    if (!text || SYNTHETIC.test(text) || COMPACT_MARK.test(text)) return;
    this.push({ kind: 'user', at, text, uuid, forkPoint: before });
    this.state.lastPrompt = text;
  }

  /**
   * A prompt typed while Claude was busy, read from a transcript (a queued-command attachment): a '> ' line
   * with the steer tag. Shown once: not when a user line with one of its ids, or the same text close in time,
   * is already there. True when it was added.
   */
  private steerFromTranscript(raw: string, at: Date, ids: string[], before: string | undefined): boolean {
    const text = cleanPrompt(raw);
    if (!text || SYNTHETIC.test(text)) return false;
    const dup = this.state.entries.some(
      (e) => e.kind === 'user' && ((!!e.uuid && ids.includes(e.uuid)) || (e.text === text && (!e.at || Math.abs(e.at.getTime() - at.getTime()) < 120_000))),
    );
    if (dup) return false;
    this.push({ kind: 'user', at, text, uuid: ids[0], forkPoint: before, steer: true });
    this.state.lastPrompt = text;
    return true;
  }

  // ---------------------------------------------------------------- live attachment rows

  /**
   * Tail this session's own transcript while its turns run: Claude Code writes attachment lines there
   * ('Loaded CLAUDE.md', @-mentioned files) that the SDK never streams. Their rows go in under the prompt or
   * tool row they hang off, as a resume would draw them. What is on disk already was drawn by load().
   */
  private tailLive() {
    if (this.liveTail || this.follower || this.disposed) return;
    const t: LiveTail = { offset: 0, since: Date.now(), lines: new Map(), reading: false, lastBusy: Date.now(), timer: setInterval(() => void this.liveRead(), LIVE_TAIL_MS) };
    t.timer.unref?.();
    t.id = this.state.sessionId;
    this.liveTail = t;
    if (!t.id) return;
    // Where the file ends now, found without blocking (a send is on its way); reads wait for it.
    t.reading = true;
    void (async () => {
      try {
        t.file = await locateTranscript(t.id!, this.cwd);
        if (t.file) t.offset = (await stat(t.file)).size;
      } catch {
        /* read from the start */
      } finally {
        t.reading = false;
      }
    })();
  }

  private takeTitle(title: string): boolean {
    const changed = this.state.title !== title;
    this.state.title = title;
    return changed;
  }

  /** The only way to change sessionId: a title belongs to one transcript, and a fork's file may have none. The old
   *  one is inherited; a new conversation goes through reset(), which leaves none. */
  private bindId(id: string | undefined, readTo = 0) {
    if (this.state.sessionId === id) return;
    this.state.sessionId = id;
    this.state.inheritedTitle = tidyTitle(this.state.title) ?? this.state.inheritedTitle;
    this.state.title = undefined;
    if (id) this.titles.bind(id, readTo);
    else this.titles.unbind();
  }

  /** state.title is up to date with the transcript once this settles. */
  readTitle(): Promise<void> {
    return this.titles.read();
  }

  private stopLiveTail() {
    if (!this.liveTail) return;
    clearInterval(this.liveTail.timer);
    this.liveTail = undefined;
  }

  private async liveRead() {
    const t = this.liveTail;
    if (!t || t.reading) return;
    if (this.follower || this.disposed) return this.stopLiveTail();
    if (this.state.busy) t.lastBusy = Date.now();
    else if (Date.now() - t.lastBusy > LIVE_TAIL_IDLE_MS) return;
    // A new conversation id (the first init, a fork): its file from the start (history it copied predates since).
    if (t.id !== this.state.sessionId) {
      t.id = this.state.sessionId;
      t.file = undefined;
      t.offset = 0;
      t.lines.clear();
    }
    if (!t.id) return;
    t.reading = true;
    try {
      // Not written yet: its own folder is checked each time, the full scan at most every MISS_MS.
      if (!t.file) {
        const id = t.id;
        const f = await locateTranscript(id, this.cwd);
        if (this.liveTail !== t || t.id !== id) return;
        t.file = f;
      }
      if (!t.file) return;
      const r = await readLines(t.file, t.offset);
      if (this.liveTail !== t || t.id !== this.state.sessionId) return;
      if (r.size < t.offset) {
        t.offset = 0; // rewritten: read again (since keeps what was drawn from coming back)
        return;
      }
      t.offset = r.next;
      let changed = false;
      for (const line of r.lines) {
        if (!line.includes('"uuid"')) continue;
        const got = liveAttachLine(line, t.lines, t.since);
        if (!got) continue;
        got.e.id = this.nextEntryId++;
        const es = this.state.entries;
        es.splice(attachIndex(es, got.anchor), 0, got.e);
        changed = true;
      }
      if (changed) this.emit();
    } catch {
      /* not written yet */
    } finally {
      t.reading = false;
    }
  }

  // ---------------------------------------------------------------- live follow

  private startFollow(init: Omit<Follower, 'watchers' | 'watchingSub' | 'timer' | 'reading' | 'again' | 'runWrite'>) {
    this.stopLiveTail();
    this.titles.unbind(); // followLine() reads them now
    const f: Follower = {
      ...init,
      runWrite: 0,
      watchers: [],
      watchingSub: false,
      timer: setInterval(() => void this.followRead(), FOLLOW_POLL_MS),
      reading: false,
      again: false,
    };
    f.timer.unref?.();
    this.follower = f;
    try {
      const w = watch(f.file, () => this.followSoon());
      // Deleting or renaming a watched path makes the watcher error (EPERM on Windows); unheard, that
      // would crash main. The poll keeps catching writes.
      w.on('error', () => {
        try {
          w.close();
        } catch {
          /* already closed */
        }
      });
      f.watchers.push(w);
    } catch {
      /* the poll still catches every write */
    }
    this.watchSub(f);
    void this.followRead();
  }

  /** Watch the sub-agent folder too once it exists (Claude Code makes it with the first sub-agent). */
  private watchSub(f: Follower) {
    if (f.watchingSub || !existsSync(f.subDir)) return;
    f.watchingSub = true;
    try {
      const w = watch(f.subDir, () => this.followSoon());
      w.on('error', () => {
        try {
          w.close();
        } catch {
          /* already closed */
        }
        f.watchers = f.watchers.filter((x) => x !== w);
        f.watchingSub = false; // watched again if the folder comes back
      });
      f.watchers.push(w);
    } catch {
      /* polled */
    }
  }

  private followSoon() {
    const f = this.follower;
    if (!f || f.soon) return;
    f.soon = setTimeout(() => {
      f.soon = undefined;
      void this.followRead();
    }, 80);
  }

  private stopFollow() {
    const f = this.follower;
    if (!f) return;
    this.follower = undefined;
    if (this.state.sessionId) this.titles.bind(this.state.sessionId, f.offset);
    clearInterval(f.timer);
    clearTimeout(f.soon);
    for (const w of f.watchers) {
      try {
        w.close();
      } catch {
        /* already closed */
      }
    }
  }

  /** Read whatever was written since last time (main transcript and sub-agents) and show it. */
  private async followRead() {
    const f = this.follower;
    if (!f || this.disposed) return;
    if (f.reading) {
      f.again = true;
      return;
    }
    f.reading = true;
    try {
      let changed = false;
      let r: Awaited<ReturnType<typeof readLines>> | undefined;
      try {
        r = await readLines(f.file, f.offset);
      } catch {
        r = undefined; // gone for now: it reads as idle after a while
      }
      if (this.follower !== f) return;
      if (r) {
        if (r.size < f.offset) {
          // Cut short or replaced: read it again from the start.
          const id = this.state.sessionId;
          if (id) void this.load(id, undefined, undefined, f.source, this.state.inheritedTitle);
          return;
        }
        if (r.lines.length) f.lastWrite = Math.max(f.lastWrite, r.mtime);
        for (const line of r.lines) if (line.trim() && this.followLine(f, line)) changed = true;
        f.offset = r.next;
      }
      if (await this.followAgents(f)) changed = true;
      if (this.follower !== f) return;
      if (this.refreshFollow()) changed = true;
      if (changed) this.emit();
    } finally {
      f.reading = false;
      if (f.again && this.follower === f) {
        f.again = false;
        void this.followRead();
      }
    }
  }

  /** One new line of the followed transcript. True when it changed what is shown. */
  private followLine(f: Follower, line: string): boolean {
    let j: {
      type?: string;
      subtype?: string;
      uuid?: string;
      timestamp?: string;
      isSidechain?: boolean;
      isMeta?: boolean;
      isCompactSummary?: boolean;
      origin?: { kind?: string };
      teamName?: string;
      permissionMode?: string;
      customTitle?: unknown;
      toolUseResult?: unknown;
      content?: unknown;
      level?: unknown;
      durationMs?: unknown;
      message?: { id?: string; content?: string | Block[]; stop_reason?: unknown; usage?: Usage };
    };
    try {
      j = JSON.parse(line);
    } catch {
      return false;
    }
    // A prompt that reached the conversation (a typed line or a queued-command attachment) is no longer waiting:
    // drop its queued copy, so a missed or mismatched queue line can't leave it shown as queued.
    if ((j.type === 'user' || j.type === 'attachment') && !j.isSidechain && f.queue.length) {
      const said = noticeText(j as Parameters<typeof noticeText>[0]);
      if (said && !said.includes('<task-notification>') && dropQueued(f.queue, said) && this.state.follow) {
        this.state.follow = { ...this.state.follow, queued: shownQueue(f.queue) };
      }
    }
    // A prompt typed in the other process while it was busy waits in its queue (shown under the transcript).
    if (j.type === 'queue-operation') {
      if (!queueOp(j as Parameters<typeof queueOp>[0], f.queue)) return false;
      if (this.state.follow) this.state.follow = { ...this.state.follow, queued: shownQueue(f.queue) };
      return true;
    }
    if (j.type === 'custom-title' && typeof j.customTitle === 'string') return this.takeTitle(j.customTitle);
    // A background agent ended (as a queue entry, a queued-command attachment or a user line: applied once).
    let noted = false;
    if (!j.isSidechain && line.includes('<task-notification>')) {
      const t = j.timestamp ? Date.parse(j.timestamp) : NaN;
      const n = noticeOf(noticeText(j as Parameters<typeof noticeText>[0]), Number.isNaN(t) ? undefined : t);
      if (n) noted = this.applyNotice(n, true);
    }
    // A Shift+Tab mode change is its own line (no uuid).
    if (j.type === 'permission-mode' && typeof j.permissionMode === 'string') {
      const changed = f.mode !== j.permissionMode;
      f.mode = j.permissionMode;
      return changed;
    }
    // Lines the first load already showed aren't shown again, but still move the turn state on, so an
    // older turn_duration in the replayed window can't win over a later prompt or tool call.
    const seen = !!j.uuid && f.seen.has(j.uuid);
    if (j.uuid) f.seen.add(j.uuid);
    if (j.isSidechain || j.teamName || !j.type) return false;
    if (j.type === 'system') {
      const e = seen ? undefined : sysEntry(j);
      if (e) this.push(e);
      if (j.subtype !== 'turn_duration') return !!e;
      f.sig = { kind: 'end' };
      return !seen;
    }
    // A prompt typed while Claude was busy (it goes into the running turn as a queued-command attachment).
    if (j.type === 'attachment') {
      const ae = seen ? undefined : attachEntry(j as Parameters<typeof attachEntry>[0]);
      if (ae) {
        this.push(ae);
        return true;
      }
      const q = seen ? undefined : queuedPrompt(j);
      if (!q) return noted;
      const t = j.timestamp ? Date.parse(j.timestamp) : NaN;
      return this.steerFromTranscript(q.text, Number.isNaN(t) ? new Date() : new Date(t), q.ids, this.lastChainUuid) || noted;
    }
    if ((j.type !== 'user' && j.type !== 'assistant') || !j.uuid) return noted;
    if (j.type === 'user' && notTyped(j)) {
      // Not typed: skill bodies, peer messages, notifications (noted above); a compaction gets its one line.
      const pe = seen ? undefined : peerEntry(j as Parameters<typeof peerEntry>[0]);
      if (pe) {
        if (pe.from) this.handedBack(pe.from);
        this.push(pe.e);
        return true;
      }
      if (seen || !j.isCompactSummary) return noted;
      this.push({ kind: 'info', at: new Date(), text: 'Conversation compacted', tone: 'compact' });
      this.markCompactSaved();
      return true;
    }
    if (typeof j.permissionMode === 'string') f.mode = j.permissionMode;
    const t = j.timestamp ? Date.parse(j.timestamp) : NaN;
    const at = Number.isNaN(t) ? new Date() : new Date(t);
    const content = j.message?.content;
    if (!seen) {
      const toolUseResult = j.toolUseResult;
      const v = verdictOf(j as Parameters<typeof verdictOf>[0]);
      const ap = j as { isApiErrorMessage?: boolean; error?: unknown };
      const apiError = j.type === 'assistant' && ap.isApiErrorMessage ? (typeof ap.error === 'string' ? ap.error : 'unknown') : undefined;
      this.ingest(j.type, j.uuid, content, at, at, this.lastChainUuid, () => toolUseResult, () => v, apiError);
      this.lastChainUuid = j.uuid;
      if (j.type === 'assistant') this.ctxFrom(j.message?.usage, j.message?.id, at);
    }
    const g = sigOf(j.type, content, j.message?.stop_reason);
    if (g) {
      f.sig = g;
      if (SAFE_CUT.has(g.kind)) f.safe = j.uuid;
      if (g.kind === 'prompt') f.promptAt = at.getTime();
    }
    return !seen || noted;
  }

  /** New sub-agent files, and new lines in the running ones. */
  private async followAgents(f: Follower): Promise<boolean> {
    let changed = false;
    this.watchSub(f);
    if (!f.watchingSub && !existsSync(f.subDir)) return false;
    let names: string[] = [];
    try {
      names = await readdir(f.subDir);
    } catch {
      return false;
    }
    for (const n of names) {
      if (!n.endsWith('.meta.json')) continue;
      const file = join(f.subDir, n.replace(/\.meta\.json$/, '.jsonl'));
      if (f.agents.has(file)) continue;
      try {
        const meta = JSON.parse(await readFile(join(f.subDir, n), 'utf8')) as { toolUseId?: string };
        // Its Task call shows up in the transcript first; until then, look again next time.
        if (meta.toolUseId && this.agentMap.has(meta.toolUseId)) {
          f.agents.set(file, { id: meta.toolUseId, offset: 0 });
          this.agentFileOf.set(meta.toolUseId, file);
        }
      } catch {
        /* half written: next time */
      }
    }
    for (const [file, a] of f.agents) {
      if (a.final) continue;
      const agent = this.agentMap.get(a.id);
      // A finished agent gets one last read (its final lines land just before its Task result).
      if (!agent || agent.status !== 'running') a.final = true;
      let r: Awaited<ReturnType<typeof readLines>>;
      try {
        r = await readLines(file, a.offset);
      } catch {
        continue;
      }
      if (this.follower !== f) return false;
      if (r.size < a.offset) a.offset = 0;
      if (!r.lines.length) continue;
      f.lastWrite = Math.max(f.lastWrite, r.mtime);
      for (const line of r.lines) if (line.trim() && this.agentLine(a.id, line)) changed = true;
      a.offset = r.next;
    }
    // Background agents that went quiet after their final reply (no notification seen) are over.
    if (this.settleQuiet(false)) changed = true;
    return changed;
  }

  /**
   * Busy, idle and waiting for a followed conversation, from its last line and how long the file has been
   * quiet (best effort: the transcript doesn't say when a permission prompt is up). True when it changed.
   */
  private refreshFollow(): boolean {
    const f = this.follower;
    const s = this.state;
    if (!f || !s.follow) return false;
    const quiet = Date.now() - f.lastWrite;
    const sig = f.sig;
    const idle = Date.now() - Math.max(f.lastWrite, f.runWrite) > IDLE_MS;
    const busy = !idle && !!sig && (sig.kind === 'prompt' || sig.kind === 'result' || sig.kind === 'tool' || (sig.kind === 'more' && quiet < 60_000));
    const tool = sig?.kind === 'tool' ? (sig.tool ?? '') : '';
    // Auto mode rarely stops on a tool (a long build or test run is not a y/n); only the always-ask ones wait.
    const autoMode = f.mode === 'auto' || f.mode === 'dontAsk';
    const asks =
      ALWAYS_ASK.has(tool) ||
      (!autoMode && quiet > WAIT_MS && !NO_ASK.has(tool) && f.mode !== 'bypassPermissions' && !(EDIT_TOOLS.has(tool) && f.mode === 'acceptEdits'));
    const waiting = busy && !!tool && asks;
    const startedAt = busy ? (f.promptAt ?? s.startedAt ?? f.lastWrite) : undefined;
    const prev = s.follow;
    if (s.busy === busy && s.startedAt === startedAt && prev.idle === idle && prev.waiting === waiting) return false;
    s.busy = busy;
    s.startedAt = startedAt;
    s.follow = { source: f.source, idle, waiting };
    return true;
  }

  /**
   * "Continue here": stop following and make this a normal session that forks the conversation at its
   * latest message (resume + forkSession on the next prompt), so the terminal's own one is left alone.
   */
  continueHere(): boolean {
    if (!this.state.follow) return false;
    const f = this.follower;
    this.stopFollow();
    const s = this.state;
    const sessionId = s.sessionId;
    const source = s.follow!.source;
    s.follow = undefined;
    s.busy = false;
    s.startedAt = undefined;
    this.endRunning();
    const at = f?.safe ?? this.lastChainUuid;
    if (sessionId) {
      this.resumePlan = { sessionId, at, fork: true };
      this.bindId(undefined); // set from the fork's init; the other process keeps its own id
    }
    this.lastChainUuid = at;
    this.push({ kind: 'info', at: new Date(), text: `Continued here as a fork · the conversation in ${source === 'terminal' ? 'the terminal' : 'the other session'} is left as it was` });
    this.emit();
    return true;
  }

  /** Followed sessions are read-only: say so instead of acting. Deliberate: see docs/decisions/0012-live-follow-read-only.md */
  private followBlocked(): boolean {
    if (!this.state.follow) return false;
    this.push({ kind: 'info', at: new Date(), text: FOLLOW_NOTE });
    this.emit();
    return true;
  }

  /** Local slash commands; anything else goes to the agent (which knows its own slash commands). */
  private local(text: string): boolean {
    const parts = text.trim().match(/^(\S+)\s*([\s\S]*)$/);
    const cmd = parts?.[1] ?? '';
    const arg = parts?.[2]?.trim() || undefined;
    const now = new Date();
    switch (cmd) {
      case '/clear':
      case '/reset':
      case '/new':
        if (this.state.busy) return false;
        this.reset();
        return true;
      case '/model': {
        const choice = arg?.toLowerCase();
        if (!choice) this.push({ kind: 'info', at: now, text: `Model: ${this.state.model} · /model ${MODEL_ALIASES.join(' | ')} | <model id>` });
        else {
          this.setModel(choice === 'default' ? 'default' : choice);
          this.push({ kind: 'info', at: now, text: choice === 'default' ? 'Set model to Default (your Claude Code default)' : `Set model to ${choice}` });
        }
        this.emit();
        return true;
      }
      case '/effort': {
        let choice = arg?.toLowerCase();
        if (choice === 'auto') choice = 'default'; // the model's own default, as the CLI's 'auto'
        if (choice && EFFORTS.includes(choice as EffortLevel)) {
          this.state.effort = choice as EffortLevel | 'default';
          this.applyEffort();
          this.push({ kind: 'info', at: now, text: choice === 'default' ? 'Set effort level to default' : `Set effort level to ${choice}` });
        } else {
          const cur = this.state.effort === 'default' ? (this.state.settingsEffort ? `${this.state.settingsEffort} (from your settings)` : 'auto') : this.state.effort;
          this.push({
            kind: 'info',
            at: now,
            text: choice && choice !== 'status' ? `Invalid effort level: ${choice}. Valid options: low, medium, high, xhigh, max, auto` : `Current effort level: ${cur}`,
          });
        }
        this.emit();
        return true;
      }
    }
    return false;
  }

  /** Replace the Claude process's extra environment (e.g. switch account); applies from the next turn. */
  setEnv(env: Record<string, string>) {
    this.opts.env = env;
    this.stale = true;
  }

  setEffort(e: EffortLevel | 'default') {
    this.state.effort = e;
    this.applyEffort();
    this.emit();
  }

  /** Alt+T: thinking on (null = Claude Code's default budget) or off (0), live as the CLI does; later processes start with it. */
  setThinking(on: boolean) {
    this.state.thinking = on ? undefined : false;
    this.q?.setMaxThinkingTokens(on ? null : 0).catch(() => {});
    this.emit();
  }

  /** Effort applies to the running process live, as the CLI's /effort does; a restart only if that fails. */
  private applyEffort() {
    const q = this.q;
    if (!q) return; // the next process starts with it
    const e = this.state.effort;
    q.applyFlagSettings({ effortLevel: e === 'default' ? null : e }).catch(() => {
      if (this.q === q) this.stale = true;
    });
  }

  /** Background tasks and background sub-agents still running (they end with the Claude process). */
  /** Background shells and agents still running: a restart (an account or settings change) waits for them. */
  runningInBackground(): number {
    return this.backgroundRunning();
  }

  private backgroundRunning(): number {
    let n = 0;
    for (const t of this.state.tasks) if (t.status === 'running') n++;
    for (const a of this.agentMap.values()) if (a.status === 'running' && a.background) n++;
    return n;
  }

  /** /effort's Enter: the level saved as the default for new sessions (main wrote settings.json effortLevel). */
  effortSaved(e: string | undefined) {
    this.state.settingsEffort = e;
    this.emit();
  }

  /** /model's Enter: saved as the default for new sessions (the main process wrote settings.json). */
  defaultSaved(model: string | undefined) {
    this.state.baseModel = model;
    this.emit();
  }
  setModel(m: string) {
    this.state.model = this.state.modelChoice = m;
    this.state.settingsEffort = settingsEffort(this.cwd, m);
    this.q?.setModel(m === 'default' ? undefined : m).catch(() => {
      this.stale = true;
      // A compaction already running ends first: the restart waits for an idle moment.
      if (!this.own.running || !this.slashTurn) this.own.forget(this.state.queue, 'The new model restarts Claude, so the wrap-up stopped: the conversation was not compacted.');
    });
    this.emit();
  }

  /** A rewind/fork cut that hasn't been used yet (saved so a restart keeps it). */
  pendingPlan(): ResumePlan | undefined {
    return this.resumePlan ? { ...this.resumePlan } : undefined;
  }

  /** Send a prompt; resolves when that turn ends (or at once if it was queued or handled locally). */
  send(text: string, opts: SendOpts = {}): Promise<void> {
    if (!text.trim() || this.disposed) return Promise.resolve();
    if (opts.turn) return this.own.send(text, opts.turn, this.state.queue, this.loading || this.state.busy || !!this.prompts.length, () => this.send(text)).then(() => this.emit());
    if (this.followBlocked()) return Promise.resolve();
    if (!opts.quiet && text.startsWith('/') && this.local(text)) return Promise.resolve();
    if (!this.q && this.refuse()) return Promise.resolve();
    // What Claude gets: /walkthrough expanded, and the walkthrough step on screen ahead of a typed
    // prompt. Never ahead of a slash command (Claude Code would read it as plain text) or an
    // automatic continue: none of those is about the step on screen.
    const ctx = walkContext(this.state.walkthrough);
    const expanded = opts.quiet ? undefined : walkthroughPrompt(text);
    const tag = ctx && !text.startsWith('/') && !opts.auto && !opts.quiet;
    let wire = expanded ?? (tag ? `${ctx}\n${text}` : text);
    this.cancelAutoContinue(true); // a new prompt replaces the automatic continue
    // Always go through this.state: emit() replaces the object, so a cached reference goes stale.
    if (this.loading || (this.state.busy && (opts.queue || text.startsWith('/') || !this.q))) {
      this.state.queue.push(text);
      if (opts.images?.length) this.queuedImages.push(...opts.images);
      this.emit();
      return Promise.resolve();
    }
    this.state.suggestion = undefined;
    if (this.notes.length && !opts.quiet && !text.startsWith('/')) wire = `${this.notes.splice(0).join('\n')}\n${wire}`;
    if (this.drafts.size && !opts.quiet && !text.startsWith('/')) wire = [this.drafts.take((id) => this.calls.get(id)?.draft), wire].filter(Boolean).join('\n');
    const images = [...this.queuedImages.splice(0), ...(opts.images ?? [])];
    const thumbs = images.map((i) => i.thumb).filter((t): t is string => !!t);
    const shown = thumbs.length ? { images: thumbs } : {};
    if (this.state.busy && opts.quiet) {
      // Not a steer: it waits for Claude's next step without cutting the current one short.
      this.inbox!.push({ type: 'user', message: { role: 'user', content: this.content(wire, images) }, parent_tool_use_id: null, priority: 'next', uuid: randomUUID() } as SDKUserMessage);
      return Promise.resolve();
    }
    if (this.state.busy) {
      // Steering: priority 'next' folds it in at Claude's next tool step without stopping the turn. Deliberate:
      // not 'now', which since CLI 2026-11-16 is 'send now' and interrupts the running turn (scripts/check-steer.ts).
      const uuid = randomUUID();
      this.push({ kind: 'user', at: new Date(), text, uuid, forkPoint: this.lastChainUuid, steer: true, ...shown });
      this.state.lastPrompt = text;
      this.inflight.push(uuid);
      this.tailLive();
      this.inbox!.push({ type: 'user', message: { role: 'user', content: this.content(wire, images) }, parent_tool_use_id: null, priority: 'next', uuid } as SDKUserMessage);
      this.emit();
      return Promise.resolve();
    }

    const uuid = randomUUID();
    if (!opts.quiet) {
      this.push({ kind: 'user', at: new Date(), text, uuid, forkPoint: this.lastChainUuid, ...shown });
      this.state.lastPrompt = text;
    }
    this.beginTurn();
    if (this.own.start(text, uuid)) this.ownSeen = false;
    this.slashTurn = !expanded && /^\/[^\s/]/.test(text);
    this.emit();

    if (this.stale) {
      // A restart would kill background work: keep this process until none runs.
      const n = this.q ? this.backgroundRunning() : 0;
      if (n) {
        if (!this.staleNoted) {
          this.staleNoted = true;
          this.push({ kind: 'info', at: new Date(), text: `Change applies once ${n} background task${n === 1 ? '' : 's'} finish${n === 1 ? 'es' : ''}` });
        }
      } else {
        this.closeQuery();
        this.stale = false;
        this.staleNoted = false;
      }
    }
    const done = new Promise<void>((r) => (this.turnDone = r));
    const msg = { type: 'user', message: { role: 'user', content: this.content(wire, images) }, parent_tool_use_id: null, uuid } as SDKUserMessage;
    this.tailLive();
    if (this.q) {
      this.inflight.push(uuid);
      this.inbox!.push(msg);
      return done;
    }
    // No process yet: it starts once this IPC message and the turn's wire push have gone out (startSoon).
    // Messages sent meanwhile queue (busy without a process); an Esc meanwhile just ends the turn (interrupt).
    const turn = this.turnSeq;
    const mine = () => this.turnSeq === turn && this.state.busy && !this.interrupted && !this.disposed;
    void this.startSoon(mine).then((q) => {
      if (!mine()) return;
      if (!q || !this.inbox) return this.finishTurn();
      this.inflight.push(uuid); // after startQuery, which clears inflight
      this.inbox.push(msg);
    });
    return done;
  }

  /**
   * The prompt while an agent's view is open (the CLI's 'Message @<agent>…'). In the CLI the message joins that
   * agent's transcript and its queue of pending messages (delivered at its next step; a finished agent is
   * resumed with it), the same queue SendMessage feeds. The Agent SDK gives a host no way into that queue, so
   * the message goes to Claude with a request to pass it on with SendMessage, addressed as SendMessage
   * addresses agents (its name, else its agent id). It shows in the agent's view, not as a prompt of yours.
   */
  messageAgent(id: string, text: string, images: PromptImage[] = []) {
    const a = this.agentMap.get(id);
    if (!a || !text.trim() || this.disposed || this.followBlocked()) return;
    const to = a.given ?? [...this.agentIds].find(([, v]) => v === a.id)?.[0] ?? this.agentTasks.get(a.id);
    if (!to) {
      this.push({ kind: 'info', at: new Date(), text: `${a.name} has no name or agent id yet to send a message to; try again in a moment` });
      this.emit();
      return;
    }
    this.addAgentItem(a, { kind: 'user', at: new Date(), text: text.trim() });
    const wire = [
      `The user sent a message to the "${to}" agent. Pass it on with SendMessage (to: "${to}"), word for word${images.length ? ', with a note that images came with it' : ''}, and do nothing else:`,
      '',
      text.trim(),
    ].join('\n');
    void this.send(wire, { quiet: true, images });
    this.emit();
  }

  /** The message content: finished '!' commands first (as the CLI writes them), then images, then the text. */
  private content(text: string, images: PromptImage[]): SDKUserMessage['message']['content'] {
    const ctx = this.shellContext.splice(0);
    if (!images.length && !ctx.length) return text;
    return [
      ...ctx.map((t) => ({ type: 'text' as const, text: t })),
      ...images.map((i) => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: i.mediaType as 'image/png', data: i.data } })),
      { type: 'text' as const, text },
    ];
  }

  /**
   * '!' mode, like the CLI: run a command yourself in the session folder (PowerShell), show its output in
   * the chat, and hand command + output to Claude with your next message. No turn, no permission prompt.
   */
  shell(cmd: string) {
    if (!cmd.trim() || this.disposed || this.followBlocked()) return;
    this.state.suggestion = undefined;
    const e: Extract<Entry, { kind: 'shell' }> = this.push({ kind: 'shell', at: new Date(), cmd, out: '', err: '', running: true });
    this.emit();
    const script = `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; $ProgressPreference = 'SilentlyContinue'\n${cmd}`;
    // Started on the next tick: the row above goes to the window first (on Windows a spawn blocks this thread
    // for tens of ms, which would hold the row back).
    setImmediate(() => {
      if (this.disposed) return;
      const secrets = this.opts.secrets?.();
      const hide = secrets?.hide ?? ((t: string) => t);
      const raw = { out: '', err: '' };
      let child: ChildProcess;
      try {
        child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], {
          cwd: this.cwd,
          env: { ...shellEnv(this.opts.env), ...secrets?.env },
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true,
        });
      } catch (err) {
        e.err = err instanceof Error ? err.message : String(err);
        e.running = false;
        e.code = -1;
        this.emit();
        return;
      }
      this.shells.add(child);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const soon = () => {
        if (!timer) timer = setTimeout(() => ((timer = undefined), this.emit()), 120);
      };
      const DISPLAY_CAP = 400_000;
      child.stdout?.on('data', (d: Buffer) => {
        if (raw.out.length < DISPLAY_CAP) e.out = hide((raw.out += d.toString('utf8').replace(ANSI, '')));
        soon();
      });
      child.stderr?.on('data', (d: Buffer) => {
        if (raw.err.length < DISPLAY_CAP) e.err = hide((raw.err += d.toString('utf8').replace(ANSI, '')));
        soon();
      });
      const end = (code: number | null, why?: string) => {
        if (!e.running) return;
        clearTimeout(timer);
        this.shells.delete(child);
        e.running = false;
        e.code = code;
        if (why) e.err += (e.err ? '\n' : '') + why;
        e.out = e.out.replace(/\r\n/g, '\n');
        e.err = e.err.replace(/\r\n/g, '\n');
        this.shellContext.push(
          `<bash-input>${cmd}</bash-input>\n<bash-stdout>${capText(e.out.trimEnd(), SHELL_CONTEXT_CAP)}</bash-stdout><bash-stderr>${capText(e.err.trimEnd(), SHELL_CONTEXT_CAP)}</bash-stderr>`,
        );
        if (!this.disposed) this.emit();
      };
      child.on('error', (err) => end(-1, err.message));
      child.on('close', (code) => end(code));
    });
  }

  /** A '!' command saved in a transcript (the CLI's wrappers): show it as its row again. */
  private shellFromTranscript(text: string, at: Date): boolean {
    if (!/^\s*<bash-(input|stdout|stderr)>/.test(text)) return false;
    const cmd = BASH_TAG(text, 'bash-input');
    const out = BASH_TAG(text, 'bash-stdout') ?? '';
    const err = BASH_TAG(text, 'bash-stderr') ?? '';
    const last = this.state.entries.at(-1);
    if (cmd !== undefined) this.push({ kind: 'shell', at, cmd, out, err });
    else if (last?.kind === 'shell' && !last.out && !last.err) {
      last.out = out;
      last.err = err;
    }
    return true;
  }

  /** A slash command saved in a transcript: '<command-name>' is the line you typed, '<local-command-stdout>' what it printed. */
  private commandFromTranscript(text: string, at: Date, uuid: string, forkPoint?: string): boolean {
    const name = BASH_TAG(text, 'command-name');
    if (name !== undefined && /^\s*<command-(name|message)>/.test(text)) {
      const args = (BASH_TAG(text, 'command-args') ?? '').trim();
      const typed = `${name.startsWith('/') ? '' : '/'}${name}${args ? ` ${args}` : ''}`;
      this.push({ kind: 'user', at, text: typed, uuid, forkPoint });
      return true;
    }
    if (/^\s*<local-command-(stdout|stderr)>/.test(text)) {
      const out = (BASH_TAG(text, 'local-command-stdout') ?? BASH_TAG(text, 'local-command-stderr') ?? '').replace(ANSI, '').trim();
      if (out) this.push({ kind: 'cmd', at, text: out });
      return true;
    }
    return false;
  }

  /** What a command printed this turn, once (the SDK can send it as output, as a replayed message and as the result). */
  private commandOutput(text: string, at: Date): boolean {
    const t = text.replace(ANSI, '').trim();
    if (!t) return false;
    const last = this.state.entries.at(-1);
    if (last?.kind === 'cmd' && last.text === t) return false;
    this.push({ kind: 'cmd', at, text: t });
    this.turnPrinted = true;
    return true;
  }

  private beginTurn() {
    this.turnSeq++;
    this.state.busy = true;
    this.state.streamDir = 'up';
    this.state.retry = undefined;
    this.state.turnError = false;
    this.state.startedAt = Date.now();
    this.state.turnTokens = 0;
    this.segBase = 0;
    this.state.turnCounted = undefined;
    this.state.thinkingAt = undefined;
    this.state.thoughtMs = undefined;
    this.state.thinkingPreview = undefined;
    this.thinkIndex = undefined;
    this.thought.drop();
    this.interrupted = false;
    this.turnCalls = [];
    this.outByMsg.clear();
    this.live = undefined;
    this.turnPrinted = false;
    this.replied = false;
    this.slashTurn = false;
    this.limitHit = false;
  }

  // ---------------------------------------------------------------- usage-limit auto-continue

  /** After a turn a usage limit stopped: continue by itself once the limit resets, as the CLI does. */
  private armAutoContinue() {
    const sec = limitReset(this.state.limits, this.rejectedReset);
    if (!sec) return; // reset time unknown: Retry is the way on
    const ms = sec * 1000;
    if (ms - Date.now() > AUTO_CONTINUE_HORIZON) {
      this.push({
        kind: 'info',
        at: new Date(),
        text: 'Automatic continue stopped · the usage limit now resets more than 24 hours out, so this task will not resume on its own',
      });
      return;
    }
    this.autoText = this.replied || !this.state.lastPrompt ? 'continue' : this.state.lastPrompt;
    this.state.autoContinueAt = ms;
    clearTimeout(this.autoTimer);
    // A few seconds past the reset so the window has really rolled over.
    this.autoTimer = setTimeout(() => this.fireAutoContinue(), Math.max(1000, ms - Date.now() + 3000));
  }

  private fireAutoContinue(manual = false) {
    clearTimeout(this.autoTimer);
    this.autoTimer = undefined;
    if (this.state.autoContinueAt === undefined || this.disposed) return;
    this.state.autoContinueAt = undefined;
    this.rejectedReset = undefined;
    if (this.state.busy || this.loading) return this.emit();
    if (!manual) this.push({ kind: 'info', at: new Date(), text: 'Usage limit available again · continuing now' });
    void this.send(this.autoText, { auto: true });
  }

  /** When the usage limit that stopped the last turn resets (seconds), when known. */
  limitResetsAt(): number | undefined {
    return limitReset(this.state.limits, this.rejectedReset) || undefined;
  }

  /** After a move to another account: send what an automatic continue would (the stopped prompt, or 'continue'). */
  resumeAfterLimit() {
    this.cancelAutoContinue(true);
    this.rejectedReset = undefined;
    void this.send(this.replied || !this.state.lastPrompt ? 'continue' : this.state.lastPrompt, { auto: true });
  }

  /** 'Continue now' while an automatic continue waits: send what it would send. False when none waits. */
  continueNow(): boolean {
    if (this.state.autoContinueAt === undefined || this.state.follow) return false;
    this.fireAutoContinue(true);
    return true;
  }

  /** Esc (or, quietly, a new prompt): don't continue by itself. True when one was waiting. */
  cancelAutoContinue(quiet = false): boolean {
    if (this.state.autoContinueAt === undefined) return false;
    clearTimeout(this.autoTimer);
    this.autoTimer = undefined;
    this.state.autoContinueAt = undefined;
    if (!quiet) {
      this.push({ kind: 'info', at: new Date(), text: 'Automatic continue cancelled' });
      this.emit();
    }
    return true;
  }

  // ---------------------------------------------------------------- /btw

  /**
   * /btw: a one-off side question answered from this conversation's context, with no tools and one
   * turn, in a forked process that saves nothing. The answer never enters this conversation.
   */
  async btw(question: string, signal?: AbortSignal): Promise<{ text?: string; error?: string }> {
    if (this.disposed) return { error: 'The session was closed.' };
    if (this.state.follow) return { error: FOLLOW_NOTE };
    if (this.opts.noClaude) return { error: `${this.opts.noClaude}: Claude is not started` };
    const abort = new AbortController();
    signal?.addEventListener('abort', () => abort.abort());
    const resume = this.resumePlan?.sessionId ?? this.state.sessionId;
    async function* input(): AsyncGenerator<SDKUserMessage> {
      yield {
        type: 'user',
        message: { role: 'user', content: [{ type: 'text', text: BTW_REMINDER }, { type: 'text', text: question }] },
        parent_tool_use_id: null,
      } as SDKUserMessage;
    }
    let text = '';
    try {
      const q = query({
        prompt: input(),
        options: {
          cwd: this.cwd,
          model: this.state.modelChoice === 'default' ? undefined : this.state.modelChoice,
          resume,
          resumeSessionAt: resume ? this.resumePlan?.at : undefined,
          forkSession: resume ? true : undefined,
          persistSession: false,
          tools: [],
          maxTurns: 1,
          additionalDirectories: this.state.addDirs.length ? this.state.addDirs : undefined,
          abortController: abort,
          settingSources: ['user', 'project', 'local'],
          settings: { disableAllHooks: true },
          systemPrompt: { type: 'preset', preset: 'claude_code' },
          env: this.opts.env ? { ...process.env, ...this.opts.env } : undefined,
          pathToClaudeCodeExecutable: claudeExecutable(),
          spawnClaudeCodeProcess: (o) => spawn(o.command, o.args, { cwd: o.cwd, env: o.env, signal: o.signal, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true }),
          canUseTool: async () => ({ behavior: 'deny', message: 'Side questions cannot use tools' }),
        },
      });
      for await (const m of q) {
        if (m.type === 'assistant' && m.parent_tool_use_id === null) {
          const t = m.message.content.map((b) => (b.type === 'text' ? b.text : '')).join('').trim();
          if (t) text = t;
          if (m.error === 'rate_limit') return { error: apiErrorNote(m.error, this.state.limits, this.rejectedReset) };
        } else if (m.type === 'result') {
          if (!this.disposed && m.total_cost_usd) {
            this.state.costUsd += m.total_cost_usd;
            this.emit();
          }
          if (m.subtype === 'success' && m.result?.trim()) text = m.result.trim();
          break;
        }
      }
    } catch (err) {
      if (abort.signal.aborted && signal?.aborted) return {};
      return { error: `Failed to get response${err instanceof Error && err.message ? `: ${err.message}` : ''}` };
    } finally {
      abort.abort();
    }
    return text ? { text } : { error: 'No response received' };
  }

  // ---------------------------------------------------------------- rewind

  /** Preview or apply restoring files to their state at a user message (needs a live or resumable process). */
  async rewindFiles(entryId: number, dryRun: boolean): Promise<{ ok: boolean; error?: string; files?: string[]; insertions?: number; deletions?: number }> {
    if (this.state.follow) return { ok: false, error: FOLLOW_NOTE };
    const e = this.state.entries.find((x) => x.id === entryId);
    if (!e || e.kind !== 'user' || !e.uuid) return { ok: false, error: 'That message has no checkpoint.' };
    if (this.state.busy) return { ok: false, error: 'Wait for the turn to finish (or interrupt it) first.' };
    if (!this.q && !this.state.sessionId) return { ok: false, error: 'Nothing to rewind yet.' };
    // Resumes the session so its file history is reachable.
    const q = this.q ?? (await this.startSoon(() => !this.state.busy && !this.loading && !this.state.follow));
    if (!q) return { ok: false, error: this.opts.noClaude ? `${this.opts.noClaude}: Claude is not started` : 'Claude could not be started.' };
    try {
      const r = await q.rewindFiles(e.uuid, { dryRun });
      if (!r.canRewind) return { ok: false, error: r.error ?? 'Claude Code could not rewind those files.' };
      if (!dryRun) {
        const n = r.filesChanged?.length ?? 0;
        this.push({ kind: 'info', at: new Date(), text: `Restored ${n} ${n === 1 ? 'file' : 'files'} to before "${quote(e.text, 30)}"` });
        this.emit();
      }
      return { ok: true, files: r.filesChanged, insertions: r.insertions, deletions: r.deletions };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  /**
   * Cut the conversation back to just before a message: the transcript is trimmed and the next
   * turn resumes a fork of the session at that point. Returns the message text so the UI can put
   * it back in the input.
   */
  rewindChat(entryId: number): string | undefined {
    if (this.followBlocked()) return undefined;
    const i = this.state.entries.findIndex((x) => x.id === entryId);
    const e = this.state.entries[i];
    if (i < 0 || !e || e.kind !== 'user' || this.state.busy) return undefined;
    const sessionId = this.state.sessionId;
    this.closeQuery();
    this.state.entries = this.state.entries.slice(0, i);
    this.own.forget(this.state.queue);
    this.state.queue = [];
    this.dropCutAgents();
    if (sessionId && e.forkPoint) this.resumePlan = { sessionId, at: e.forkPoint, fork: true };
    else {
      this.resumePlan = undefined;
      this.bindId(undefined); // rewound to the very start: a fresh conversation
    }
    this.lastChainUuid = e.forkPoint;
    this.push({ kind: 'info', at: new Date(), text: 'Rewound the chat to here.' });
    this.emit();
    return e.text;
  }

  /** Start this (new) session as a fork of another, cut just before one of its messages. */
  /** Continue another agent's conversation (Continue on...): shown here, and carried to Claude as text with the next prompt. */
  carryFrom(source: { name: string; agent: string; work?: string }, entries: Entry[]) {
    this.state.entries = entries.map((x) => ({ ...x }));
    this.nextEntryId = Math.max(0, ...entries.map((x) => x.id ?? 0)) + 1;
    const text = transcriptText(entries);
    if (text) this.notes.push(carriedText(text, source.agent, source.work));
    this.push({ kind: 'info', at: new Date(), text: `Continued from ${source.name} (${source.agent}). The conversation so far goes to Claude with your next message.` });
    this.emit();
  }

  async forkFrom(source: { sessionId: string; forkPoint?: string; cwd: string; name?: string }, entries: Entry[]) {
    this.state.entries = entries.map((x) => ({ ...x }));
    this.nextEntryId = Math.max(0, ...entries.map((x) => x.id ?? 0)) + 1;
    if (source.forkPoint) {
      this.resumePlan = { sessionId: source.sessionId, at: source.forkPoint, fork: true };
      this.bindId(undefined); // set from the new session's init; the source keeps its own id
    }
    this.lastChainUuid = source.forkPoint;
    this.push({ kind: 'info', at: new Date(), text: source.name ? `Forked from ${source.name}` : 'Forked from another session' });
    this.emit();
  }

  /**
   * The process starts on the first action that needs it (a prompt, the '/' menu, /mcp, /context, a rewind),
   * never because a session is shown or loaded. query() spawns claude.exe synchronously (300-400 ms on
   * Windows), so it runs after the current task (the IPC reply, the wire push) has gone out; ok() is checked
   * again then. Resolves with the process, or undefined when none was started (noClaude, disposed, !ok()).
   */
  private startSoon(ok: () => boolean = () => true, quiet = false): Promise<Query | undefined> {
    if (this.q) return Promise.resolve(this.q);
    if (this.refuse(quiet)) return Promise.resolve(undefined);
    return new Promise((done) =>
      setImmediate(() => {
        if (!this.q && !this.disposed && ok()) this.startQuery();
        done(this.q);
      }),
    );
  }

  /**
   * noClaude (demo / screenshot runs): true, with a line in the transcript saying Claude is not started.
   * quiet (the background starts: '/' menu, MCP status): said once per session.
   */
  private refuse(quiet = false): boolean {
    const why = this.opts.noClaude;
    if (!why) return false;
    if (quiet && this.refusalNoted) return true;
    this.refusalNoted = true;
    this.push({ kind: 'info', at: new Date(), text: `${why}: Claude is not started`, tone: 'notice' });
    this.emit();
    return true;
  }

  /**
   * One Claude process per lane for as long as it's useful, like a terminal session: background
   * shells (dev servers) it starts outlive the turn, and turns skip the start-up cost.
   */
  private async stopHook(input: unknown): Promise<HookJSONOutput> {
    const c = (input as { session_crons?: unknown }).session_crons;
    if (Array.isArray(c)) {
      const next = c
        .filter((x): x is Record<string, unknown> => !!x && typeof (x as { id?: unknown }).id === 'string')
        .map((x) => ({ id: String(x.id), schedule: String(x.schedule ?? ''), recurring: !!x.recurring, prompt: String(x.prompt ?? '') }));
      if (JSON.stringify(next) !== JSON.stringify(this.state.crons ?? [])) {
        this.state.crons = next;
        this.emit();
      }
    }
    return {};
  }

  private async promptHook(input: unknown): Promise<HookJSONOutput> {
    const prompt = (input as { prompt?: unknown }).prompt;
    let text: string | undefined;
    try {
      text = typeof prompt === 'string' ? this.opts.promptContext?.(prompt) : undefined;
    } catch {
      text = undefined;
    }
    return text ? { hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: text } } : {};
  }

  private startQuery() {
    // A new process reads the current settings: nothing is waiting to apply.
    this.stale = false;
    this.staleNoted = false;
    // A new process holds none of the old one's session-scoped jobs; the next turn's end reports what it has.
    this.state.crons = undefined;
    const waiting: SDKUserMessage[] = [];
    let wake: (() => void) | undefined;
    let closed = false;
    async function* input() {
      while (!closed) {
        while (waiting.length) yield waiting.shift()!;
        if (closed) break;
        await new Promise<void>((r) => (wake = r));
        wake = undefined;
      }
    }
    this.inbox = {
      push: (m) => {
        waiting.push(m);
        wake?.();
      },
      close: () => {
        closed = true;
        wake?.();
      },
    };
    this.abort = new AbortController();
    this.processCost = 0;
    this.inflight = [];
    const cli = claudeExecutable();
    this.state.cli = cli ? 'installed' : 'bundled';
    const q = query({
      prompt: input(),
      options: {
        cwd: this.cwd,
        model: this.state.modelChoice === 'default' ? undefined : this.state.modelChoice,
        effort: this.state.effort === 'default' ? undefined : this.state.effort,
        thinking: this.state.thinking === false ? { type: 'disabled' } : undefined,
        permissionMode: this.state.mode,
        resume: this.resumePlan?.sessionId ?? this.state.sessionId,
        resumeSessionAt: this.resumePlan?.at,
        forkSession: this.resumePlan?.fork,
        additionalDirectories: this.state.addDirs.length ? this.state.addDirs : undefined,
        enableFileCheckpointing: true,
        abortController: this.abort,
        includePartialMessages: true,
        // Sub-agents' own text (not only their tool calls), and Claude Code's one-line progress summaries for them.
        forwardSubagentText: true,
        agentProgressSummaries: true,
        // The grey next-prompt suggestion in the empty prompt, as in the CLI.
        promptSuggestions: true,
        // Preamp draws a Stop control per background task, so Esc ends the turn and leaves them running (as the CLI).
        perTaskStopAffordance: true,
        pathToClaudeCodeExecutable: cli,
        // Load CLAUDE.md, permissions and MCP config from every layer, but not the user's
        // CLI hooks (status/title hooks etc.) unless asked: they leak into the conversation.
        settingSources: ['user', 'project', 'local'],
        settings: this.opts.hooks ? undefined : { disableAllHooks: true },
        systemPrompt: { type: 'preset', preset: 'claude_code', append: this.opts.systemAppend?.() || undefined },
        // The project's code map lines that match each prompt, as context for Claude (main's mapContext).
        hooks: {
          ...(this.opts.promptContext ? { UserPromptSubmit: [{ hooks: [(input) => this.promptHook(input)] }] } : {}),
          // What the session has scheduled to wake it (CronCreate etc.), as Claude Code reports it at each turn's end.
          Stop: [{ hooks: [(input) => this.stopHook(input)] }],
        },
        env: this.opts.env ? { ...process.env, ...this.opts.env } : undefined,
        spawnClaudeCodeProcess: (o) => {
          const child = spawn(o.command, o.args, { cwd: o.cwd, env: o.env, signal: o.signal, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
          if (child.pid) this.opts.onProcess?.(child.pid);
          return child;
        },
        // Walkthrough mode: show_code drives the preview column. Display only, so it is allowed without a prompt.
        mcpServers: { [WALK_SERVER]: walkServer(this.cwd, (step, place) => this.showStep(step, place), this.opts.onServer, this.opts.onAsk, this.opts.onSessions, this.opts.onProject, this.opts.worker) },
        canUseTool: (tool, input, { signal, suggestions, toolUseID, agentID, decisionReason, mcpServer }) =>
          this.askPermission(tool, input, signal, suggestions, toolUseID, agentID, { decisionReason, mcpServer: mcpServer?.name }),
        // Dialogs Claude Code asks the host to draw (the CLI's own boxes), and MCP servers' questions.
        supportedDialogKinds: DIALOG_KINDS,
        onUserDialog: (req, { signal }) => this.askDialog(req, signal),
        onElicitation: (req, { signal }) => this.askElicitation(req, signal),
      },
    });
    this.q = q;
    // Claude Code hands over empty thinking blocks unless asked for summaries; without them there is no Thought line and no
    // live preview. Your own showThinkingSummaries setting wins. Refused (an old model): it stays as it was.
    if (this.state.thinking !== false && ownSetting(this.cwd, 'showThinkingSummaries') === undefined) q.setMaxThinkingTokens(null, 'summarized').catch(() => {});
    // The '/' menu's list: Claude Code's built-ins plus this folder's commands, skills, plugins and MCP prompts.
    q.supportedCommands().then(
      (list) => this.q === q && this.setCommands(list),
      () => {},
    );
    // /model's list, as Claude Code offers it for this account.
    q.supportedModels().then(
      (list) => {
        if (this.q !== q || !Array.isArray(list) || !list.length) return;
        this.state.models = list.map((m) => ({ value: m.value, label: m.displayName, description: m.description, effort: m.supportsEffort === true, levels: m.supportedEffortLevels, fast: m.supportsFastMode, resolved: m.resolvedModel }));
        this.emit();
      },
      () => {},
    );
    void (async () => {
      try {
        for await (const m of q) if (this.q === q) this.handle(m);
      } catch (err) {
        if (this.q === q && this.state.busy && !this.abort?.signal.aborted) {
          this.push({ kind: 'error', at: new Date(), text: err instanceof Error ? err.message : String(err) });
        }
      } finally {
        // The process ended (closed, crashed or killed). If a turn was still running, end it.
        if (this.q === q) {
          this.q = undefined;
          this.inbox = undefined;
          this.own.leave(this.state.queue, 'failed');
          const ended = this.endTasks();
          if (this.state.busy) this.finishTurn();
          else if (ended && !this.disposed) this.emit();
        }
      }
    })();
  }

  /** The model's real context window and how full it is (the CLI knows; usage fields don't say). */
  private refreshContext() {
    const q = this.q;
    q?.getContextUsage()
      .then((u) => {
        if (this.q !== q || !u.maxTokens) return;
        this.state.ctxTokens = u.totalTokens;
        this.state.ctxMax = u.maxTokens;
        this.emit();
      })
      .catch(() => {});
  }

  /** Stop feeding the current process; it exits once its input ends. */
  private closeQuery() {
    this.inbox?.close();
    this.inbox = undefined;
    if (this.q) this.endTasks(); // its background shells end with the process
    this.q = undefined;
  }

  /** A turn is over: settle its state, wake whoever awaited send(), then send anything queued. */
  private finishTurn() {
    this.own.end(this.interrupted ? 'stopped' : 'failed'); // no result came: the process ended, or never started
    if (this.interrupted) this.own.leave(this.state.queue, 'stopped');
    else if (this.limitHit) this.own.leave(this.state.queue, 'failed');
    for (const c of this.turnCalls) {
      if (c.status !== 'running') continue;
      c.status = 'error';
      c.result = INTERRUPTED;
      c.cut = true;
    }
    for (const a of this.agentMap.values()) if (a.status === 'running' && !a.background) this.endAgentAs(a, 'interrupted');
    this.endStream();
    this.state.busy = false;
    this.state.streamDir = undefined;
    this.state.retry = undefined;
    this.state.compacting = false;
    this.prompts = [];
    this.syncPrompts();
    if (this.limitHit && !this.interrupted && !this.disposed && !this.opts.onLimit?.()) this.armAutoContinue();
    this.emit();
    const done = this.turnDone;
    this.turnDone = undefined;
    done?.();

    if (this.state.queue.length && !this.disposed && !this.interrupted) this.drain();
  }

  /** A queued slash command, or the wrap-up's note (OwnTurn), runs on its own; plain messages typed together go as one. */
  private drain() {
    const q = this.state.queue;
    if (!q.length) return;
    const alone = q.findIndex((x) => x.startsWith('/') || x === this.own.waiting);
    const n = alone === 0 ? 1 : alone === -1 ? q.length : alone;
    const next = q.splice(0, n).join('\n\n');
    this.emit();
    void this.send(next);
    this.own.check(this.state.queue, 'failed');
  }

  private endStream() {
    if (this.live) this.live.streaming = false;
    this.live = undefined;
  }

  private askPermission(
    tool: string,
    input: Record<string, unknown>,
    signal: AbortSignal,
    suggestions?: PermissionUpdate[],
    toolUseId?: string,
    agentID?: string,
    why?: { decisionReason?: string; mcpServer?: string },
  ): Promise<PermissionResult> {
    // ask_session is a tool-less side question.
    if (tool === SHOW_CODE_TOOL || tool === DRAFT_TOOL || tool === ASK_SESSION_TOOL || tool === SESSIONS_TOOL || PROJECT_TOOLS.includes(tool)) return Promise.resolve({ behavior: 'allow', updatedInput: input });
    // dev_server: listing, reading logs and stopping this session's own servers never ask; starting one runs a command, so it asks like Bash.
    if (tool === DEV_SERVER_TOOL && input.action && input.action !== 'start') return Promise.resolve({ behavior: 'allow', updatedInput: input });
    // Which sub-agent asks: by the call it asks about, else by Claude Code's agent id (or the only one running).
    let ag = toolUseId ? this.agentMap.get(this.callAgent.get(toolUseId) ?? '') : undefined;
    if (!ag && agentID) {
      ag = this.agentMap.get(this.agentIds.get(agentID) ?? '');
      const running = [...this.agentMap.values()].filter((a) => a.status === 'running');
      if (!ag && running.length === 1) ag = running[0];
    }
    if (ag && agentID) this.agentIds.set(agentID, ag.id);
    return new Promise((resolve) => {
      const summary = describeTool(tool, input);
      const entry: Entry = { kind: 'perm', at: new Date(), tool, summary, state: 'pending' };
      this.push(entry);
      let done = false;
      const id = this.nextPromptId++;
      const respond = (d: Decision) => {
        if (done || d.behavior === 'answer') return;
        done = true;
        entry.state = d.behavior === 'deny' ? 'denied' : 'allowed';
        if (d.behavior === 'deny' && d.typed && d.message?.trim()) entry.note = d.message.trim();
        // A main-transcript call shows 'User rejected ...' (and your words) on its own row; the questions and
        // the plan keep their line. A cancel nobody answered prints nothing: the call ends as interrupted.
        const call = toolUseId ? this.calls.get(toolUseId) : undefined;
        if (d.behavior === 'deny') {
          if (!d.user) entry.onCall = true;
          else if (call && this.turnCalls.includes(call) && tool !== 'AskUserQuestion' && tool !== 'ExitPlanMode') {
            call.rejected = true;
            call.note = entry.note;
            entry.onCall = true;
          }
        }
        this.prompts = this.prompts.filter((p) => p.id !== id);
        this.syncPrompts();
        if (d.behavior === 'allow') {
          // The CLI's editable prefix on 'don't ask again for <prefix> commands': the first rule takes your edit.
          let edited = false;
          const updates: PermissionUpdate[] = (d.always ? (suggestions ?? []) : []).map((u) => {
            if (edited || !d.rule?.trim() || u.type !== 'addRules' || !u.rules?.length) return u;
            edited = true;
            return { ...u, rules: [{ ...u.rules[0], ruleContent: d.rule.trim() }, ...u.rules.slice(1)] };
          });
          if (d.mode) {
            updates.push({ type: 'setMode', mode: d.mode, destination: 'session' });
            this.noteMode(d.mode);
          }
          resolve({ behavior: 'allow', updatedInput: d.updatedInput ?? input, updatedPermissions: updates.length ? updates : undefined });
          this.answerImages(d.images);
        } else {
          resolve({ behavior: 'deny', message: d.message?.trim() || REJECT_MESSAGE, interrupt: d.interrupt || undefined });
          this.answerImages(d.images);
          if (d.interrupt) {
            // Like Esc in the CLI: the turn stops, and nothing else queued may answer for you.
            this.interrupted = true;
            for (const p of [...this.prompts]) p.respond({ behavior: 'deny', message: 'The user interrupted.', interrupt: true });
          }
        }
        this.emit();
      };
      const answer = (c: 'allow' | 'always' | 'deny') =>
        respond(c === 'deny' ? { behavior: 'deny', interrupt: true, user: true } : { behavior: 'allow', always: c === 'always', user: true });
      const pending: Pending = { id, tool, summary, input, suggestions, toolUseId, agent: ag?.name, agentId: ag?.id, decisionReason: why?.decisionReason, mcpServer: why?.mcpServer, since: Date.now(), respond, answer };
      this.prompts.push(pending);
      if (tool.startsWith('mcp__')) void this.describeMcp(pending);
      this.syncPrompts();
      signal.addEventListener('abort', () => respond({ behavior: 'deny', message: 'Cancelled.' }));
      this.emit();
    });
  }

  /**
   * A dialog Claude Code asks the host to draw, queued with the permission prompts (it replaces the prompt
   * box the same way). Only declared kinds are answered; anything else gets no reply (null), as the protocol
   * asks. Esc, an interrupt or closing the session settle it as cancelled (the CLI applies its default).
   */
  private askDialog(req: UserDialogRequest, signal: AbortSignal): Promise<UserDialogResult | null> {
    if (!DIALOG_KINDS.includes(req.dialogKind)) return Promise.resolve(null);
    return new Promise((resolve) => {
      this.queueDialog(req.dialogKind, req.payload ?? {}, req.toolUseID, signal, (d) => {
        if (d.behavior === 'answer' && !d.cancelled && d.value !== undefined) resolve({ behavior: 'completed', result: d.value });
        else resolve({ behavior: 'cancelled' });
      });
    });
  }

  /** An MCP server asks for input (a form, or a URL to open): the CLI's elicitation dialog. */
  private askElicitation(req: ElicitationRequest, signal: AbortSignal): Promise<ElicitationResult> {
    return new Promise((resolve) => {
      const payload: Record<string, unknown> = { ...req };
      this.queueDialog('mcp_elicitation', payload, undefined, signal, (d) => {
        if (d.behavior !== 'answer' || d.cancelled) return resolve({ action: 'cancel' });
        const action = d.action ?? 'cancel';
        resolve(action === 'accept' && d.content ? { action, content: d.content as ElicitationResult['content'] } : { action });
      });
    });
  }

  private queueDialog(kind: string, payload: Record<string, unknown>, toolUseId: string | undefined, signal: AbortSignal, settle: (d: Decision) => void) {
    let done = false;
    const id = this.nextPromptId++;
    const respond = (d: Decision) => {
      if (done) return;
      done = true;
      this.prompts = this.prompts.filter((p) => p.id !== id);
      this.syncPrompts();
      settle(d);
      this.emit();
    };
    const tool = `dialog:${kind}`;
    const summary = typeof payload.title === 'string' ? payload.title : typeof payload.message === 'string' ? payload.message : kind;
    this.prompts.push({
      id,
      tool,
      summary,
      input: {},
      toolUseId,
      dialog: { kind, payload },
      since: Date.now(),
      respond,
      // The terminal shorthand can't pick a dialog's option: any answer dismisses it.
      answer: () => respond({ behavior: 'answer', cancelled: true }),
    });
    this.syncPrompts();
    signal.addEventListener('abort', () => respond({ behavior: 'answer', cancelled: true }));
    this.emit();
  }

  /** A tool_result came back: status and the CLI-style result lines. */
  /** A footer notice (SDK system/notification): replaces one with the same key; each leaves at its until. */
  private addNotice(n: FooterNotice) {
    this.state.notices = [...(this.state.notices ?? []).filter((x) => x.key !== n.key && (x.until ?? Infinity) > Date.now()), n];
    this.armNotices();
  }

  /** Drop expired footer notices when the soonest one is due (one timer per session). */
  private armNotices() {
    clearTimeout(this.noticeTimer);
    const next = Math.min(...(this.state.notices ?? []).map((x) => x.until ?? Infinity));
    if (!Number.isFinite(next)) return;
    this.noticeTimer = setTimeout(() => {
      const now = Date.now();
      const keep = (this.state.notices ?? []).filter((x) => (x.until ?? Infinity) > now);
      this.state.notices = keep.length ? keep : undefined;
      if (!this.disposed) this.emit();
      this.armNotices();
    }, Math.max(0, next - Date.now()) + 5);
    this.noticeTimer.unref?.();
  }

  /**
   * Claude's task list (the CLI's Ctrl+T list) from its TaskCreate / TaskUpdate / TaskList results, live and
   * read back alike (both settle calls here). The CLI reads the list from disk; the calls are what this sees.
   */
  private trackTask(name: string, input: Record<string, unknown>, out: unknown, text: string) {
    const s = this.state;
    const o = (out && typeof out === 'object' ? out : {}) as { task?: { id?: unknown }; success?: unknown; tasks?: unknown };
    const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v : undefined);
    const list = [...(s.taskList ?? [])];
    if (name === 'TaskCreate') {
      const id = str(o.task?.id) ?? /^Task #(\S+) created/.exec(text)?.[1];
      const subject = str(input.subject);
      if (!id || !subject) return;
      const item: TaskItem = { id, subject, activeForm: str(input.activeForm), status: 'pending' };
      const i = list.findIndex((t) => t.id === id);
      if (i >= 0) list[i] = item;
      else list.push(item);
    } else if (name === 'TaskUpdate') {
      if (o.success === false || (out === undefined && !/^Updated task #/.test(text))) return;
      const id = str(input.taskId);
      if (!id) return;
      if (input.status === 'deleted') {
        s.taskList = list.filter((t) => t.id !== id);
        return;
      }
      const i = list.findIndex((t) => t.id === id);
      const had = i >= 0 ? list[i] : undefined;
      const subject = str(input.subject) ?? had?.subject;
      if (!subject) return;
      const status = input.status === 'pending' || input.status === 'in_progress' || input.status === 'completed' ? input.status : (had?.status ?? 'pending');
      const add = Array.isArray(input.addBlockedBy) ? input.addBlockedBy.filter((x): x is string => typeof x === 'string') : [];
      const blockedBy = [...new Set([...(had?.blockedBy ?? []), ...add])];
      const item: TaskItem = { id, subject, activeForm: str(input.activeForm) ?? had?.activeForm, status, blockedBy: blockedBy.length ? blockedBy : undefined };
      if (i >= 0) list[i] = item;
      else list.push(item);
    } else if (name === 'TaskList') {
      // The whole list as the tool saw it ('#1 [pending] subject (owner) [blocked by #2]' in a read-back transcript).
      type Row = { id?: unknown; subject?: unknown; status?: unknown; blockedBy?: unknown };
      let rows: Row[] | undefined = Array.isArray(o.tasks) ? (o.tasks as Row[]) : undefined;
      if (!rows && (text.trim() === 'No tasks found' || /^#\S+ \[/.test(text.trim()))) {
        rows = text.trim() === 'No tasks found' ? [] : text.split('\n').flatMap((l) => {
          const m = /^#(\S+) \[(\w+)\] (.*?)(?: \([^)]*\))?(?: \[blocked by ([^\]]+)\])?$/.exec(l.trim());
          return m ? [{ id: m[1], status: m[2], subject: m[3], blockedBy: m[4]?.split(/,\s*/).map((x) => x.replace(/^#/, '')) }] : [];
        });
      }
      if (!rows) return;
      const next: TaskItem[] = [];
      for (const r of rows) {
        const id = str(r.id);
        const subject = str(r.subject);
        if (!id || !subject) continue;
        const status = r.status === 'in_progress' || r.status === 'completed' ? r.status : 'pending';
        const blockedBy = Array.isArray(r.blockedBy) ? r.blockedBy.filter((x): x is string => typeof x === 'string') : [];
        next.push({ id, subject, status, activeForm: list.find((t) => t.id === id)?.activeForm, blockedBy: blockedBy.length ? blockedBy : undefined });
      }
      s.taskList = next;
      return;
    } else return;
    s.taskList = list;
  }

  private settleCall(id: string, isError: boolean, content: unknown, out: unknown, at?: Date, decision?: Verdict) {
    const call = this.calls.get(id);
    if (!call) return;
    call.status = isError ? 'error' : 'ok';
    // The row's duration readout (ADR 0026): live calls end now, read-back ones at their result line's time.
    const took = (at ?? new Date()).getTime() - new Date(call.at).getTime();
    if (took >= 0 && took < 86_400_000) call.ms = took;
    const text = contentText(content);
    // A resumed transcript has no permission answers: a denial reads as an error unless it says so.
    if (isError && !call.rejected && !call.denial && (decision === 'user' || REJECTED.test(text))) call.rejected = true;
    if (isError && !call.rejected && !call.denial) {
      if (decision === 'auto' || AUTO_DENIED.test(text)) call.denial = 'auto';
      else if (decision === 'rule' || RULE_DENIED.test(text)) call.denial = 'rule';
    }
    if (decision === 'allowed' && !isError) call.autoAllowed = true;
    const input = this.inputs.get(id) ?? {};
    // Main-conversation results feed the context steps; a live full Read of an unchanged file is a re-read.
    if (!this.callAgent.has(id)) {
      const again = this.ctxSteps.result(id, call.name, input, text.length, at === undefined);
      if (again) call.reread = again;
    }
    call.result = toolResult(call.name, input, out, content, isError, this.cwd, homedir());
    if (!isError && TASK_TOOLS.has(call.name)) this.trackTask(call.name, input, out, text);
    // Fullscreen groups: git steps a shell command made, and whether its file diff pops it out of its group.
    if (call.fold && (call.name === 'Bash' || call.name === 'PowerShell')) {
      const o = (out && typeof out === 'object' ? out : {}) as { stdout?: unknown; stderr?: unknown };
      const printed = typeof o.stdout === 'string' || typeof o.stderr === 'string' ? [o.stdout, o.stderr].filter((x) => typeof x === 'string').join('\n') : text;
      const cmd = typeof input.command === 'string' ? input.command : '';
      const git = call.fold.kind === 'shell' && !isError ? gitOps(cmd, printed) : [];
      call.fold = { ...call.fold, ...(git.length ? { git } : {}), ...(hasBashDiff(out) ? { popOut: true } : {}) };
    }
    // Follow edits: the file and its diff, whoever made it (main conversation or a sub-agent).
    const file = (input.file_path ?? input.notebook_path) as string | undefined;
    if (!isError && EDIT.has(call.name) && typeof file === 'string') {
      const hunks = call.result.hunks;
      this.state.lastEdit = { seq: ++this.editSeq, file, at: (at ?? new Date()).getTime(), hunks, created: !hunks && call.name === 'Write' };
    }
    this.inputs.delete(id);
    // A shell started in (or moved to) the background: its task, in case no task_started named it.
    const bgId = (out as { backgroundTaskId?: unknown } | null | undefined)?.backgroundTaskId;
    if (typeof bgId === 'string' && this.q && !this.state.tasks.some((t) => t.id === bgId)) {
      const cmd = typeof input.command === 'string' ? input.command : call.arg;
      const desc = typeof input.description === 'string' && input.description ? input.description : (cmd ?? call.name);
      this.upsertTask({ id: bgId, toolUseId: id, type: 'local_bash', description: desc, command: cmd, background: true });
    }
    const owner = this.agentMap.get(this.callAgent.get(id) ?? '');
    if (owner) owner.rev++;
    const a = this.agentMap.get(id);
    if (a) this.endAgent(a, call, out);
    // A Workflow call returns at launch: the run goes on in the background, in its own folder.
    if (call.name === 'Workflow' && !isError && !this.callAgent.has(id)) {
      const l = launchOf(out, contentText(content));
      if (l.runId || l.taskId) {
        this.trackRun({ toolUseId: id, taskId: l.taskId, runId: l.runId, dir: l.dir, scriptPath: l.scriptPath, name: l.name, description: l.summary, at: call.at.getTime() }, !!this.q && !this.follower);
      }
    }
  }

  // ---------------------------------------------------------------- background tasks

  private upsertTask(t: Omit<BgTask, 'startedAt' | 'status'> & Partial<Pick<BgTask, 'startedAt' | 'status'>>): BgTask {
    const list = this.state.tasks;
    const had = list.find((x) => x.id === t.id);
    if (had) {
      Object.assign(had, { ...t, command: t.command ?? had.command, background: had.background || t.background });
      return had;
    }
    const task: BgTask = { startedAt: Date.now(), status: 'running', ...t };
    list.push(task);
    if (list.length > TASK_CAP) {
      const i = list.findIndex((x) => x.status !== 'running');
      list.splice(i >= 0 ? i : 0, 1);
    }
    return task;
  }

  /** task_started: a shell / monitor / workflow task (sub-agents only note their task id). */
  private taskStarted(m: { task_id: string; tool_use_id?: string; description: string; task_type?: string; is_backgrounded?: boolean; ambient?: boolean; workflow_name?: string }): boolean {
    if (isWorkflowTask(m.task_type)) {
      this.trackRun({ toolUseId: m.tool_use_id, taskId: m.task_id, name: m.workflow_name, description: m.description }, true);
      return true;
    }
    if (m.task_type === 'local_agent' || (!m.task_type && m.tool_use_id && this.agentMap.has(m.tool_use_id))) {
      const a = m.tool_use_id ? this.agentMap.get(m.tool_use_id) : undefined;
      if (a) {
        this.agentTasks.set(a.id, m.task_id);
        if (m.is_backgrounded && !a.background) {
          a.background = true;
          a.rev++;
          return true;
        }
      }
      return false;
    }
    if (skipTask(m.task_type, m.ambient)) return false;
    const input = m.tool_use_id ? this.inputs.get(m.tool_use_id) : undefined;
    const call = m.tool_use_id ? this.calls.get(m.tool_use_id) : undefined;
    const cmd = typeof input?.command === 'string' ? input.command : call && /^(Bash|PowerShell)$/.test(call.name) ? call.arg : undefined;
    this.upsertTask({ id: m.task_id, toolUseId: m.tool_use_id, type: m.task_type ?? 'local_bash', description: m.description || cmd || 'task', command: cmd, background: !!m.is_backgrounded });
    return true;
  }

  private taskUpdated(m: { task_id: string; patch: { status?: string; description?: string; end_time?: number; is_backgrounded?: boolean } }): boolean {
    const t = this.state.tasks.find((x) => x.id === m.task_id);
    if (!t) {
      // A sub-agent moved to the background (Ctrl+B): it keeps running after its Task call returns.
      const aid = [...this.agentTasks].find(([, tid]) => tid === m.task_id)?.[0];
      const a = aid ? this.agentMap.get(aid) : undefined;
      if (a && m.patch.is_backgrounded && !a.background) {
        a.background = true;
        a.rev++;
        return true;
      }
      return false;
    }
    const p = m.patch;
    if (p.is_backgrounded) t.background = true;
    if (p.description) t.description = p.description;
    if (p.status && TASK_STATUS[p.status]) t.status = TASK_STATUS[p.status];
    if (t.status !== 'running') t.endedAt = p.end_time ?? t.endedAt ?? Date.now();
    return true;
  }

  /** Claude Code's full set of live background tasks (replace semantics): add new ones, end the gone ones. */
  private backgroundChanged(live: { task_id: string; task_type: string; description: string; ambient?: boolean }[]): boolean {
    const ids = new Set(live.map((x) => x.task_id));
    let changed = false;
    for (const x of live) {
      if (skipTask(x.task_type, x.ambient)) continue;
      const had = this.state.tasks.find((t) => t.id === x.task_id);
      if (had && had.background && had.status === 'running') continue;
      this.upsertTask({ id: x.task_id, type: x.task_type, description: had?.description ?? x.description, background: true });
      changed = true;
    }
    for (const t of this.state.tasks) {
      if (t.background && t.status === 'running' && !ids.has(t.id)) {
        t.status = 'done';
        t.endedAt = Date.now();
        changed = true;
      }
    }
    return changed;
  }

  /** task_notification for a shell / monitor task: how it ended, and where its output is. */
  private taskEnded(m: { task_id: string; status: string; output_file?: string; summary?: string; usage?: { duration_ms: number } }): boolean {
    const t = this.state.tasks.find((x) => x.id === m.task_id);
    if (!t) return false;
    t.status = TASK_STATUS[m.status] ?? 'done';
    t.endedAt = m.usage ? t.startedAt + m.usage.duration_ms : (t.endedAt ?? Date.now());
    if (m.output_file) t.outputFile = m.output_file;
    if (m.summary?.trim()) t.summary = m.summary.trim();
    return true;
  }

  /** The Claude process ended: its background tasks went with it. True when any was still running. */
  private endTasks(): boolean {
    let any = false;
    for (const t of this.state.tasks) {
      if (t.status !== 'running') continue;
      t.status = 'stopped';
      t.endedAt = Date.now();
      any = true;
    }
    for (const a of this.agentMap.values()) {
      if (a.status === 'running' && a.background) {
        this.endAgentAs(a, 'interrupted');
        any = true;
      }
    }
    for (const r of this.ownRuns) if (endRun(r, 'stopped')) any = true;
    return any;
  }

  /**
   * The end of a task's output (at most the last 8 KB, as the CLI's /tasks detail reads it): asked of the
   * running Claude process, else read from the output file its task_notification named.
   */
  async taskOutput(id: string): Promise<{ output: string; total: number } | undefined> {
    const q = this.q as (Query & { getTaskOutput?: (id: string) => Promise<{ output: string; total_bytes: number }> }) | undefined;
    if (q?.getTaskOutput) {
      try {
        const r = await q.getTaskOutput(id);
        if (r && typeof r.output === 'string') return { output: r.output, total: r.total_bytes ?? r.output.length };
      } catch {
        /* the file below, if known */
      }
    }
    const f = this.state.tasks.find((t) => t.id === id)?.outputFile;
    if (!f) return undefined;
    try {
      const buf = await readFile(f);
      return { output: buf.subarray(Math.max(0, buf.length - 8192)).toString('utf8'), total: buf.length };
    } catch {
      return undefined;
    }
  }

  /** Stop one background task (a shell, or a sub-agent by its Task call id). */
  async stopTask(id: string): Promise<boolean> {
    const q = this.q;
    if (!q) return false;
    const taskId = this.agentTasks.get(id) ?? id;
    try {
      await q.stopTask(taskId);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Ctrl+B: move the running shell commands and sub-agents to the background (Claude Code's own control), so
   * the turn goes on and they keep running. False when nothing in the foreground could move.
   */
  async backgroundNow(): Promise<boolean> {
    const q = this.q;
    if (!q || !this.state.busy) return false;
    const fg =
      this.state.tasks.some((t) => t.status === 'running' && !t.background) ||
      this.turnCalls.some((c) => c.status === 'running' && (/^(Bash|PowerShell)$/.test(c.name) || isAgentTool(c.name)));
    if (!fg) return false;
    try {
      return await q.backgroundTasks();
    } catch {
      return false;
    }
  }

  // ---------------------------------------------------------------- MCP servers

  /**
   * Refresh the MCP servers' status. With start, a session with no Claude process starts one (the next turn
   * reuses it), as loadCommands does; without, it only asks a running one.
   */
  async refreshMcp(start = false): Promise<McpServer[]> {
    if (this.disposed) return this.state.mcp;
    const free = () => !this.state.busy && !this.loading && !this.resumePlan && !this.state.follow;
    // Until it answers, the dialog shows what the last init or status said (State.mcp).
    const q = this.q ?? (start && free() ? await this.startSoon(free, true) : undefined);
    if (!q) return this.state.mcp;
    try {
      const list = await q.mcpServerStatus();
      if (this.q !== q) return this.state.mcp;
      this.state.mcp = list.map((x) => ({ name: x.name, status: x.status, scope: x.scope ?? x.source, error: x.error, tools: x.tools?.length }));
      this.noteMcpTools(list);
      this.emit();
    } catch {
      /* keep what init said */
    }
    return this.state.mcp;
  }

  /** MCP tools by server name, for their descriptions (the permission box's 'About the … Tool:'). */
  private mcpTools = new Map<string, { name: string; description?: string }[]>();
  private noteMcpTools(list: { name: string; tools?: { name: string; description?: string }[] }[]) {
    for (const x of list) if (x.tools) this.mcpTools.set(x.name, x.tools);
  }

  /**
   * An MCP tool's description, as the CLI's permission box shows it (blank lines dropped). Undefined when not
   * known yet; '' when the tool has none.
   */
  private mcpDescription(tool: string, server?: string): string | undefined {
    const m = /^mcp__(.+?)__(.+)$/.exec(tool);
    if (!m) return undefined;
    const norm = (n: string) => n.replace(/[^a-zA-Z0-9_-]/g, '_');
    const lists = server ? [this.mcpTools.get(server)] : [...this.mcpTools.values()];
    for (const l of lists) {
      const t = l?.find((x) => x.name === tool || x.name === m[2] || norm(x.name) === m[2]);
      if (t) return (t.description ?? '').split('\n').filter((x) => x.trim()).join('\n').trim();
    }
    return undefined;
  }

  /** Fill a waiting MCP permission prompt's description, asking the process for its servers' tools when not known. */
  private async describeMcp(p: Pending) {
    const known = this.mcpDescription(p.tool, p.mcpServer);
    if (known !== undefined) {
      p.description = known || undefined;
      return;
    }
    const q = this.q;
    if (!q) return;
    try {
      this.noteMcpTools(await q.mcpServerStatus());
    } catch {
      return;
    }
    const d = this.mcpDescription(p.tool, p.mcpServer);
    if (!d || !this.prompts.includes(p)) return;
    p.description = d;
    this.emit();
  }

  /** The account the live Claude process runs as (no process: undefined; never starts one). */
  async accountInfo(): Promise<AccountSummary | undefined> {
    const q = this.q;
    if (!q) return undefined;
    try {
      const a = await q.accountInfo();
      return { email: a.email, organization: a.organization, subscriptionType: a.subscriptionType, tokenSource: a.tokenSource, apiKeySource: a.apiKeySource, apiProvider: a.apiProvider };
    } catch {
      return undefined;
    }
  }

  /** The Context display's data: Claude Code's own breakdown (when a Claude process is up), which MCP servers this
   *  session called, and the steps the app measured. Never starts a process just for this. */
  async contextReport(): Promise<ContextReport> {
    const s = this.state;
    const usedServers = new Set<string>();
    for (const c of this.calls.values()) {
      const m = /^mcp__(.+?)__/.exec(c.name);
      if (m) usedServers.add(m[1]);
    }
    const base: ContextReport = { used: s.ctxTokens, max: s.ctxMax, cats: [], mcp: [], memory: [], steps: this.ctxSteps.steps, costs: this.ctxSteps.costs, totals: this.ctxSteps.byLabel() };
    const q = this.q;
    if (!q) return { ...base, why: 'Claude is not running in this session yet: send a message and it fills in.' };
    if (this.state.follow) return { ...base, why: 'This session follows a terminal, which keeps the breakdown.' };
    try {
      const u = await Promise.race([q.getContextUsage(), new Promise<never>((_, no) => setTimeout(() => no(new Error('Claude Code did not answer in 10 s')), 10_000))]);
      const servers = new Map<string, number>();
      for (const t of u.mcpTools ?? []) if (t.isLoaded !== false) servers.set(t.serverName, (servers.get(t.serverName) ?? 0) + t.tokens);
      for (const t of u.mcpInstructions ?? []) servers.set(t.serverName, (servers.get(t.serverName) ?? 0) + t.tokens);
      return {
        ...base,
        model: u.model,
        used: u.totalTokens,
        max: u.rawMaxTokens || u.maxTokens,
        compactAt: u.isAutoCompactEnabled ? u.autoCompactThreshold : undefined,
        cats: (u.categories ?? []).filter((c) => c.kind === 'used' && c.tokens > 0).map((c) => ({ id: c.id ?? c.name, name: c.name, tokens: c.tokens })),
        mcp: [...servers].map(([server, tokens]) => ({ server, tokens, used: usedServers.has(server) })).sort((a, b) => b.tokens - a.tokens),
        memory: (u.memoryFiles ?? []).map((f) => ({ path: f.path, tokens: f.tokens })).sort((a, b) => b.tokens - a.tokens),
        // Claude Code's split of the messages. Its attachments are mostly its own (a prompt snapshot, the skill
        // listing, instructions) and can outweigh the Messages row itself, so they only count when they fit in it.
        messages: u.messageBreakdown ? messageSplit(u.messageBreakdown, (u.categories ?? []).find((c) => c.id === 'messages')?.tokens ?? 0) : undefined,
        items: [
          ...(u.skills?.skillFrontmatter ?? []).map((x) => ({ kind: 'skill' as const, name: x.name, tokens: x.tokens })),
          ...(u.systemTools ?? []).map((x) => ({ kind: 'tool' as const, name: x.name, tokens: x.tokens })),
          ...(u.agents ?? []).map((x) => ({ kind: 'agent' as const, name: x.agentType, tokens: x.tokens })),
        ]
          .sort((a, b) => b.tokens - a.tokens)
          .slice(0, 5),
      };
    } catch (err) {
      return { ...base, why: `Claude Code's breakdown failed: ${err instanceof Error ? err.message : String(err)}` };
    }
  }

  /**
   * /context: Claude Code's context breakdown (starts the process when none runs, as /mcp does) printed as
   * the CLI's grid. False when there is no process to ask (the command then goes to Claude Code as typed).
   */
  async showContext(cmd: string): Promise<boolean> {
    if (this.disposed || this.state.follow) return false;
    const free = () => !this.state.busy && !this.loading && !this.resumePlan && !this.state.follow;
    const q = this.q ?? (free() ? await this.startSoon(free) : undefined);
    if (!q) return false;
    try {
      const u = await q.getContextUsage();
      const sum = (xs: { tokens: number }[]) => xs.reduce((n, x) => n + x.tokens, 0);
      const ctx: ContextGrid = {
        model: u.model,
        totalTokens: u.totalTokens,
        rawMaxTokens: u.rawMaxTokens,
        percentage: u.percentage,
        categories: u.categories.map((c) => ({ name: c.name, tokens: c.tokens, color: c.color, isDeferred: c.isDeferred })),
        gridRows: u.gridRows.map((r) => r.map((c) => ({ color: c.color, categoryName: c.categoryName, squareFullness: c.squareFullness }))),
        mcpTools: u.mcpTools.length,
        mcpTokens: sum(u.mcpTools),
        agents: u.agents.length,
        agentTokens: sum(u.agents),
        memoryFiles: u.memoryFiles.length,
        memoryTokens: sum(u.memoryFiles),
        skills: u.skills?.skillFrontmatter.length ?? 0,
        skillTokens: u.skills?.tokens ?? 0,
      };
      const k = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k` : String(n));
      const rows = ctx.categories.filter((c) => c.tokens > 0).map((c) => `- ${c.name}: ${k(c.tokens)} tokens (${((c.tokens / ctx.rawMaxTokens) * 100).toFixed(1)}%)`);
      const text = `**Context Usage**\n\n${ctx.model} · ${k(ctx.totalTokens)}/${k(ctx.rawMaxTokens)} tokens (${ctx.percentage}%)\n\n${rows.join('\n')}`;
      this.push({ kind: 'cmd', at: new Date(), text, cmd, ctx });
      this.emit();
      return true;
    } catch {
      return false;
    }
  }

  /** Reconnect, or turn a server on / off; the error text when Claude Code refuses. */
  async mcpAction(name: string, action: 'reconnect' | 'enable' | 'disable'): Promise<string | undefined> {
    const q = this.q;
    if (!q) return 'Claude is not running in this session yet: send a message first';
    try {
      if (action === 'reconnect') await q.reconnectMcpServer(name);
      else await q.toggleMcpServer(name, action === 'enable');
      return undefined;
    } catch (err) {
      return err instanceof Error ? err.message : String(err);
    } finally {
      await this.refreshMcp();
    }
  }

  /** After init: did the plugins the settings turn on load, and (with hooks on) did the user's hooks? */
  private checkLoaded(m: { plugins?: { name: string }[]; plugin_errors?: { plugin: string; message: string }[] }) {
    const warn: string[] = [];
    const loaded = (m.plugins ?? []).map((p) => p.name.toLowerCase());
    for (const id of expectedPlugins(this.cwd)) {
      const name = id.split('@')[0].toLowerCase();
      if (loaded.some((p) => p === name || p === id.toLowerCase() || p.startsWith(`${name}@`))) continue;
      warn.push(name === 'dev-time' ? "dev-time plugin not loaded: time won't log" : `${name} plugin not loaded`);
    }
    for (const e of m.plugin_errors ?? []) warn.push(`${e.plugin} plugin: ${e.message}`.slice(0, 200));
    this.state.warnings = warn;
    const events = this.opts.hooks ? userHookEvents() : [];
    const q = this.q as (Query & { getHooksListing?: () => Promise<{ hooks?: { event: string }[] }> }) | undefined;
    if (!events.length || !q?.getHooksListing) return;
    q.getHooksListing().then(
      (r) => {
        if (this.q !== q || !Array.isArray(r?.hooks)) return;
        const got = new Set(r.hooks.map((h) => h.event));
        const missing = events.filter((e) => !got.has(e));
        if (!missing.length) return;
        this.state.warnings = [...this.state.warnings, `Your hooks did not load: ${missing.join(', ')}`];
        this.emit();
      },
      () => {},
    );
  }

  // ---------------------------------------------------------------- workflow runs

  private runOf(toolUseId?: string, taskId?: string, runId?: string): WorkflowRun | undefined {
    if (!toolUseId && !taskId && !runId) return undefined;
    return this.state.workflows.find((r) => (!!toolUseId && r.toolUseId === toolUseId) || (!!taskId && r.taskId === taskId) || (!!runId && r.runId === runId));
  }

  /**
   * A workflow run Claude launched: from its task_started (own: this Claude process runs it and reports its
   * end), its Workflow call's result (which names its folder), or its folder found on disk.
   */
  private trackRun(
    k: { toolUseId?: string; taskId?: string; runId?: string; dir?: string; scriptPath?: string; name?: string; description?: string; at?: number },
    own = false,
  ): WorkflowRun {
    const list = this.state.workflows;
    let run = this.runOf(k.toolUseId, k.taskId, k.runId);
    if (!run) {
      run = newRun(k.runId ?? k.taskId ?? k.toolUseId ?? `run-${list.length + 1}`, { startedAt: k.at ?? Date.now() });
      list.push(run);
      if (list.length > RUN_CAP) {
        const i = list.findIndex((r) => r.status !== 'running');
        const [gone] = list.splice(i >= 0 ? i : 0, 1);
        this.runFiles.delete(gone.id);
        this.ownRuns.delete(gone);
      }
    }
    run.toolUseId ??= k.toolUseId;
    run.taskId ??= k.taskId;
    if (k.runId && run.id !== k.runId) {
      const files = this.runFiles.get(run.id);
      this.runFiles.delete(run.id);
      run.id = k.runId;
      if (files) this.runFiles.set(run.id, files);
      for (const a of run.agents) a.run = run.id;
    }
    if (k.runId) run.runId = k.runId;
    if (k.name && (run.name === 'workflow' || !run.name)) run.name = k.name;
    if (k.description && !run.description) run.description = k.description;
    if (k.at && k.at < run.startedAt) run.startedAt = k.at;
    if (own) this.ownRuns.add(run);
    run.rev++;
    if (k.dir && !this.runFiles.has(run.id)) {
      this.runFiles.set(run.id, new RunFiles(run, k.dir, k.scriptPath, this.cwd));
      this.pollRuns();
    }
    return run;
  }

  /** Claude Code's live report for a workflow task: its agents list (workflow_progress), totals, its end. */
  private runReport(m: { subtype: string; task_id?: string; tool_use_id?: string; status?: string; usage?: { total_tokens: number; tool_uses: number; duration_ms: number } }): boolean {
    const run = this.runOf(m.tool_use_id, m.task_id);
    if (!run) return false;
    mergeProgress(run, (m as { workflow_progress?: unknown }).workflow_progress);
    if (m.usage) {
      run.totalTokens = Math.max(run.totalTokens, m.usage.total_tokens);
      run.toolUses = Math.max(run.toolUses, m.usage.tool_uses);
    }
    if (m.subtype === 'task_notification') {
      endRun(run, m.status === 'completed' ? 'done' : m.status === 'failed' ? 'error' : 'stopped', m.usage ? run.startedAt + m.usage.duration_ms : undefined);
      if (this.runFiles.has(run.id)) this.pollRuns(); // its json lands as it ends
    }
    run.rev++;
    return true;
  }

  /** Re-read live runs' files now, and every RUN_POLL_MS while any is live. */
  private pollRuns() {
    if (!this.runTimer) {
      this.runTimer = setInterval(() => void this.readRuns(), RUN_POLL_MS);
      this.runTimer.unref?.();
    }
    void this.readRuns();
  }

  private async readRuns() {
    if (this.disposed) return;
    if (this.runReading) {
      this.runAgain = true;
      return;
    }
    this.runReading = true;
    this.runAgain = false;
    let changed = false;
    let open = false;
    try {
      for (const rf of [...this.runFiles.values()]) {
        if (rf.final) continue;
        const run = rf.run;
        const own = this.ownRuns.has(run);
        if (!own && rf.stalled) {
          // Stopped for going quiet: a slow look for its json (it settles the run) or a new write (it revives it).
          if (Date.now() - rf.stalledCheck < RUN_STALL_POLL_MS) {
            open = true;
            continue;
          }
          rf.stalledCheck = Date.now();
          const last = await rf.lastWrite();
          if (last > (run.endedAt ?? 0)) {
            rf.stalled = false;
            if (reviveRun(run)) changed = true;
          } else {
            if (await rf.refresh(false)) changed = true;
            if (rf.final) continue;
            if (Date.now() - last > RUN_STALL_GIVE_UP_MS) rf.final = true;
            else open = true;
            continue;
          }
        }
        if (!own && run.status === 'running') {
          // Another process runs it (followed), or nothing does any more (read back): stopped once its folder
          // goes quiet. Checked before reading it, so a run a killed process left is not read in full first.
          const last = await rf.lastWrite();
          if (Date.now() - last > (this.follower ? IDLE_MS : RUN_QUIET_MS)) {
            await rf.refresh(false);
            if (!rf.final) {
              endRun(run, 'stopped', last || undefined);
              rf.stalled = true;
              rf.stalledCheck = Date.now();
              open = true;
            }
            changed = true;
            continue;
          }
          // A followed conversation whose workflow is at work is not idle (its main transcript can sit quiet).
          if (this.follower && last > this.follower.runWrite) this.follower.runWrite = last;
        }
        if (await rf.refresh()) changed = true;
        if (rf.final) continue;
        if (run.status !== 'running') {
          // Ended, json not written yet (it lands as the run ends): look a little longer.
          if (Date.now() - (run.endedAt ?? 0) < 60_000) open = true;
          else rf.final = true;
          continue;
        }
        open = true;
      }
    } finally {
      this.runReading = false;
    }
    if (this.disposed) return;
    if (!open && !this.runAgain) {
      clearInterval(this.runTimer);
      this.runTimer = undefined;
    }
    if (changed) {
      if (this.follower) this.refreshFollow();
      this.emit();
    }
    // Runs added while this read ran were not in its list: read them now.
    if (this.runAgain) void this.readRuns();
  }

  /**
   * After a load: runs still going whose Workflow call the transcript reader did not return (cut by a
   * compaction), found by their folders; then a first read of every run.
   */
  private async scanRuns(follow: boolean) {
    const id = this.state.sessionId;
    const file = id ? transcriptFile(id, this.cwd) : undefined;
    if (file) {
      const root = join(file.replace(/\.jsonl$/, ''), 'subagents', 'workflows');
      let names: string[] = [];
      try {
        names = await readdir(root);
      } catch {
        /* no runs */
      }
      for (const n of names) {
        if (this.state.sessionId !== id) return;
        if (!/^wf_[\w-]+$/.test(n) || this.runOf(undefined, undefined, n)) continue;
        const rf = new RunFiles(newRun(n, { runId: n }), join(root, n));
        const jf = rf.jsonFile;
        if (jf && existsSync(jf)) continue; // finished: shown from its Workflow call, when the transcript has it
        if (Date.now() - (await rf.lastWrite()) > (follow ? IDLE_MS : RUN_QUIET_MS)) continue;
        if (this.state.sessionId !== id) return;
        this.trackRun({ runId: n, dir: join(root, n) });
      }
    }
    if (this.runFiles.size) this.pollRuns();
  }

  /**
   * A workflow agent's whole log, full prompt and result, read from its transcript (for its agent view and
   * the run view's inline agent; the wire carries only previews of the prompt and result).
   */
  async workflowAgentLog(agentId: string): Promise<{ log: AgentItem[]; dropped: number; prompt?: string; result?: string } | undefined> {
    const run = this.state.workflows.find((r) => r.agents.some((a) => a.id === agentId));
    const rf = run && this.runFiles.get(run.id);
    if (!rf || agentId.startsWith('#')) return undefined;
    const result = run.agents.find((a) => a.id === agentId)?.result;
    const file = rf.files.get(agentId)?.file ?? join(rf.dir, `agent-${agentId}.jsonl`);
    try {
      return { ...(await readAgentLog(file, this.cwd)), result };
    } catch {
      return result === undefined ? undefined : { log: [], dropped: 0, result };
    }
  }

  // ---------------------------------------------------------------- sub-agents

  private startAgent(id: string, input: Record<string, unknown>, at: Date, parent: string | null) {
    if (this.agentMap.has(id)) return;
    const s = (k: string) => (typeof input[k] === 'string' ? (input[k] as string) : '');
    const owner = parent !== null ? this.agentFor(parent) : undefined;
    const a: SubAgent = {
      id,
      name: agentName(input),
      given: s('name') || undefined,
      description: s('description'),
      prompt: s('prompt'),
      parent: owner?.id,
      startedAt: at.getTime(),
      status: 'running',
      tokens: 0,
      toolUses: 0,
      log: [],
      dropped: 0,
      rev: 1,
    };
    this.agentMap.set(id, a);
    const list = this.state.agents;
    list.push(a);
    if (list.length > AGENT_CAP) {
      const i = list.findIndex((x) => x.status !== 'running');
      const [gone] = list.splice(i >= 0 ? i : 0, 1);
      this.agentMap.delete(gone.id);
    }
  }

  /** The agent a sub-agent message belongs to: its Task call, else the agent that made that call, else the newest running one. */
  private agentFor(parent: string): SubAgent | undefined {
    const a = this.agentMap.get(parent) ?? this.agentMap.get(this.callAgent.get(parent) ?? '');
    if (a) return a;
    const running = this.state.agents.filter((x) => x.status === 'running');
    return running[running.length - 1];
  }

  private addAgentItem(a: SubAgent, item: AgentItem) {
    a.log.push(item);
    if (a.log.length > AGENT_LOG_CAP) {
      const n = a.log.length - AGENT_LOG_CAP;
      a.log.splice(0, n);
      a.dropped += n;
    }
    a.rev++;
  }

  /** An assistant message from inside a sub-agent: its text, its tool calls, its token use. */
  private subAssistant(
    parent: string,
    content: { type: string; text?: string; id?: string; name?: string; input?: unknown }[],
    usage: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null } | undefined,
    at: Date,
    live = false,
  ) {
    // Workflow agents live in their run (read from their own files), never as plain sub-agents.
    if (this.runOf(parent)) return;
    const a = this.agentFor(parent);
    // A finished agent working again (SendMessage resumed it): running again, its time and counts carry on.
    if (live && a && a.status !== 'running') this.reopenAgent(a, at.getTime());
    for (const b of content) {
      if (b.type === 'text' && b.text?.trim() && a) this.addAgentItem(a, { kind: 'text', at, text: b.text.trim() });
      // Its hand-back is its reply to the session: shown in its view as its text, not a cut-off tool row.
      else if (b.type === 'tool_use' && b.name === 'SubagentHandback' && a) {
        const msg = (b.input as { message?: unknown } | undefined)?.message;
        if (typeof msg === 'string' && msg.trim()) this.addAgentItem(a, { kind: 'text', at, text: msg.trim() });
      } else if (b.type === 'tool_use' && b.id && b.name) this.addToolCall(b.id, b.name, (b.input ?? {}) as Record<string, unknown>, at, parent);
    }
    // Deliberate: see docs/decisions/0016-background-agents-finish-by-notification.md
    // Its hand-back call is a sub-agent's last act: it is done there (a later result or notification adds totals).
    if (a && a.status === 'running' && content.some((b) => b.type === 'tool_use' && b.name === 'SubagentHandback')) this.endAgentAs(a, 'done', at.getTime());
    // Like the Task result's totalTokens: the latest message's whole usage (context + output). Claude Code's own report wins.
    if (a && usage && a.status === 'running' && !this.progressed.has(a.id)) {
      a.tokens = (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + (usage.output_tokens ?? 0);
      a.rev++;
    }
  }

  /** The Task call returned: the agent is done (or failed), with Claude Code's totals when it gives them. */
  private endAgent(a: SubAgent, call: ToolCall, out: unknown) {
    const o = (out && typeof out === 'object' ? out : {}) as { status?: string; isAsync?: boolean; agentId?: unknown; totalTokens?: number; totalToolUseCount?: number; totalDurationMs?: number };
    if (o.isAsync || o.status === 'async_launched') {
      // Deliberate (ADR 0016): not done yet. Launched in the background: it keeps running; its task-notification (by call id or this agent id) ends it.
      if (typeof o.agentId === 'string') this.agentIds.set(o.agentId, a.id);
      a.background = true;
      a.rev++;
      return;
    }
    if (typeof o.totalTokens === 'number') a.tokens = o.totalTokens;
    if (typeof o.totalToolUseCount === 'number') a.toolUses = o.totalToolUseCount;
    const failed = call.status === 'error' || !!call.rejected;
    const interrupted = call.result === INTERRUPTED;
    this.endAgentAs(a, failed ? (interrupted ? 'interrupted' : 'error') : 'done', this.runEnd(a, typeof o.totalDurationMs === 'number' ? o.totalDurationMs : undefined));
    if (failed && !interrupted && call.result?.summary) a.note = call.result.summary;
  }

  private reopenAgent(a: SubAgent, at: number) {
    a.priorMs = (a.priorMs ?? 0) + Math.max(0, (a.endedAt ?? at) - (a.runFrom ?? a.startedAt));
    a.runFrom = at;
    a.status = 'running';
    a.endedAt = undefined;
    a.note = undefined;
    this.progressed.delete(a.id);
    a.rev++;
  }

  /** When a run that took ms ended: from its own start (a resumed run started at runFrom). */
  private runEnd(a: SubAgent, ms: number | undefined) {
    return ms === undefined ? undefined : (a.runFrom ?? a.startedAt) + ms;
  }

  private endAgentAs(a: SubAgent, status: SubAgent['status'], endedAt?: number) {
    a.status = status;
    a.endedAt = endedAt ?? Date.now();
    a.rev++;
  }

  /** Claude Code's progress / end reports for a task: its token and tool-use counts, the summary line. */
  private taskReport(m: { subtype: string; tool_use_id?: string; summary?: string; status?: string; usage?: { total_tokens: number; tool_uses: number; duration_ms: number } }) {
    const a = m.tool_use_id ? this.agentMap.get(m.tool_use_id) : undefined;
    if (!a) return false;
    if (m.usage && (a.status === 'running' || m.subtype === 'task_notification')) {
      a.tokens = m.usage.total_tokens;
      a.toolUses = Math.max(a.toolUses, m.usage.tool_uses);
      this.progressed.add(a.id);
    }
    if (m.subtype === 'task_progress' && m.summary?.trim()) a.summary = m.summary.trim();
    if (m.subtype === 'task_notification' && a.status === 'running') {
      this.endAgentAs(a, m.status === 'completed' ? 'done' : m.status === 'failed' ? 'error' : 'interrupted', this.runEnd(a, m.usage?.duration_ms));
    }
    a.rev++;
    return true;
  }

  /**
   * A resumed conversation: read each sub-agent's own transcript (nested ones too) into its log. Runs in
   * slices after the transcript is on screen; false when stale() says the load was overtaken meanwhile.
   */
  private async replayAgents(logs: Map<string, string>, stale: () => boolean): Promise<boolean> {
    const queue = [...this.agentMap.keys()];
    const seen = new Set<string>();
    const slice = slicer();
    while (queue.length) {
      const id = queue.shift()!;
      if (seen.has(id)) continue;
      seen.add(id);
      const text = logs.get(id);
      if (!text) continue;
      const before = new Set(this.agentMap.keys());
      for (const line of text.split('\n')) {
        this.agentLine(id, line);
        const y = slice();
        if (y) {
          await y;
          if (stale()) return false;
        }
      }
      for (const k of this.agentMap.keys()) if (!before.has(k)) queue.push(k);
    }
    return true;
  }

  /** One line of a sub-agent's own transcript into its log (read back, or tailed live). True when it added something. */
  private agentLine(id: string, line: string): boolean {
    if (!line.includes('"message"')) return false;
    try {
      const j = JSON.parse(line) as {
        type?: string;
        timestamp?: string;
        toolUseResult?: unknown;
        message?: { content?: unknown; usage?: Parameters<Session['subAssistant']>[2]; stop_reason?: unknown };
      };
      const content = j.message?.content;
      if (!Array.isArray(content)) return false;
      const t = j.timestamp ? Date.parse(j.timestamp) : NaN;
      const at = Number.isNaN(t) ? new Date(this.agentMap.get(id)?.startedAt ?? Date.now()) : new Date(t);
      // Its latest line: a reply with no tool call is its final one (it ends there unless it is sent more).
      if (j.type === 'assistant' || j.type === 'user') {
        const final = j.type === 'assistant' && j.message?.stop_reason === 'end_turn' && !content.some((b: { type?: string }) => b?.type === 'tool_use');
        this.agentLast.set(id, { at: at.getTime(), final });
      }
      if (j.type === 'assistant') this.subAssistant(id, content, j.message?.usage, at);
      else if (j.type === 'user') {
        for (const b of content as { type?: string; tool_use_id?: string; is_error?: boolean; content?: unknown }[]) {
          if (b?.type === 'tool_result' && b.tool_use_id) this.settleCall(b.tool_use_id, !!b.is_error, b.content, j.toolUseResult, at);
        }
      } else return false;
      return true;
    } catch {
      return false; // a partial line
    }
  }

  /** After a rewind: forget agents whose Task call was cut from the transcript. */
  private dropCutAgents() {
    const kept = new Set<string>();
    for (const e of this.state.entries) if (e.kind === 'tools') for (const c of e.calls) kept.add(c.id);
    const root = (a: SubAgent): SubAgent => {
      const up = a.parent ? this.agentMap.get(a.parent) : undefined;
      return up ? root(up) : a;
    };
    const keep = this.state.agents.filter((a) => kept.has(root(a).id));
    for (const a of this.state.agents) if (!keep.includes(a)) this.agentMap.delete(a.id);
    this.state.agents = keep;
    this.state.workflows = this.state.workflows.filter((r) => {
      if (!r.toolUseId || kept.has(r.toolUseId)) return true;
      this.runFiles.delete(r.id);
      this.ownRuns.delete(r);
      return false;
    });
  }

  /** An auto-mode refusal for /permissions 'Recently blocked' (newest last, the last 50). */
  private noteBlocked(id: string, tool: string, reason?: string) {
    const s = this.state;
    const input = this.inputs.get(id);
    const t = input ? cliTool(tool, input, this.cwd, homedir()) : undefined;
    const label = t?.label ? `${t.label}${t.arg ? `(${t.arg})` : ''}` : tool;
    s.blocked = [...(s.blocked ?? []).filter((b) => b.id !== id), { id, tool, label, reason: reason?.trim() || undefined, at: Date.now() }].slice(-50);
  }

  private addToolCall(id: string, name: string, input: Record<string, unknown>, at: Date, parent: string | null) {
    const s = this.state;
    const call: ToolCall = { id, name, summary: describeTool(name, input), at, status: 'running', ...cliTool(name, input, this.cwd, homedir()), ...(typeof input.timeout === 'number' ? { timeoutMs: input.timeout } : {}) };
    const fold = foldOf(name, input, this.cwd, homedir());
    // An MCP call's group label is its server's own name, when the init message listed it.
    if (fold?.kind === 'mcp') {
      const m = /^mcp__(.+?)__/.exec(name);
      if (m) fold.server = mcpServerLabel(m[1], s.mcp.map((x) => x.name));
    }
    if (fold) call.fold = fold;
    if (name === DRAFT_TOOL) call.draft = draftOf(input);
    const early = this.denials.get(id);
    if (early) {
      call.denial = early;
      this.denials.delete(id);
    }
    const b = s.blocked?.find((x) => x.id === id);
    if (b && b.label === b.tool && call.label) b.label = `${call.label}${call.arg ? `(${call.arg})` : ''}`;
    this.calls.set(id, call);
    this.inputs.set(id, input);
    s.trace.push({ at, name, summary: call.summary });
    if (s.trace.length > 300) s.trace.splice(0, s.trace.length - 300);
    if (EDIT.has(name)) {
      const p = (input.file_path ?? input.notebook_path) as string | undefined;
      if (p && !s.touched.includes(p)) s.touched.push(p);
    }
    for (const p of pathsIn(name, input)) {
      s.paths = [...s.paths.filter((x) => x !== p), p].slice(-40);
    }
    if (isAgentTool(name)) this.startAgent(id, input, at, parent);
    if (name === 'TodoWrite' && parent === null && Array.isArray(input.todos)) {
      s.todos = (input.todos as Record<string, unknown>[])
        .filter((t) => t && typeof t.content === 'string')
        .map((t) => ({
          content: t.content as string,
          status: t.status === 'completed' || t.status === 'in_progress' ? t.status : 'pending',
          activeForm: typeof t.activeForm === 'string' ? t.activeForm : undefined,
        }));
    }
    if (parent !== null) {
      // A sub-agent's call goes in that agent's own log (the agent view), not the main transcript.
      const a = this.agentFor(parent);
      if (a) {
        this.callAgent.set(id, a.id);
        if (a.status === 'running') a.toolUses++;
        a.lastTool = activityOf(name, input);
        this.addAgentItem(a, { kind: 'call', call });
      }
      return;
    }
    this.turnCalls.push(call);
    const last = s.entries[s.entries.length - 1];
    if (last?.kind === 'tools') last.calls.push(call);
    else this.push({ kind: 'tools', at, calls: [call] });
  }

  /** Claude Code reports fast mode on init and with each result. */
  private fastFrom(m: unknown) {
    const f = (m as { fast_mode_state?: string }).fast_mode_state;
    if (f) this.state.fast = f === 'on';
  }

  private handle(m: SDKMessage) {
    const s = this.state;
    const now = new Date();
    if ((m.type === 'assistant' || m.type === 'stream_event') && this.own.running && answeredBy(m).includes(this.own.running)) this.ownSeen = true;
    switch (m.type) {
      case 'system':
        if (m.subtype === 'init') {
          s.model = m.model;
          this.bindId(m.session_id);
          s.version = m.claude_code_version;
          s.settingsEffort = settingsEffort(this.cwd, m.model);
          this.fastFrom(m);
          this.resumePlan = undefined; // the fork/rewind now lives in this session
          s.mcp = (m.mcp_servers ?? []).map((x) => ({ name: x.name, status: x.status, scope: x.source }));
          this.checkLoaded(m);
        } else if (m.subtype === 'task_started') {
          if (!this.taskStarted(m)) return;
        } else if (m.subtype === 'task_updated') {
          if (!this.taskUpdated(m)) return;
        } else if (m.subtype === 'background_tasks_changed') {
          if (!this.backgroundChanged(m.tasks)) return;
        } else if ((m as { subtype?: string }).subtype === 'permission_denied') {
          // Refused without a prompt (auto-mode classifier, a rule): the group says 'Blocked by auto mode'.
          const d = m as unknown as { tool_use_id?: string; tool_name?: string; decision_reason_type?: string; decision_reason?: string };
          const kind = d.decision_reason_type === 'classifier' ? 'auto' : d.decision_reason_type === 'rule' || d.decision_reason_type === 'safetyCheck' ? 'rule' : undefined;
          if (!d.tool_use_id || !kind) return;
          if (kind === 'auto') this.noteBlocked(d.tool_use_id, d.tool_name ?? '', d.decision_reason);
          const c = this.calls.get(d.tool_use_id);
          if (c) c.denial = kind;
          else this.denials.set(d.tool_use_id, kind);
          return;
        } else if (m.subtype === 'status') {
          if (m.permissionMode) this.noteMode(m.permissionMode); // e.g. Claude entered plan mode itself
          // 'Compacting conversation…' while it runs; a failed compaction raises its own footer notice.
          s.compacting = m.status === 'compacting';
          if (m.status === 'requesting' && s.busy) s.streamDir = 'up';
        } else if (m.subtype === 'api_retry') {
          // The CLI replaces its spinner row with the retry line until the stream resumes.
          s.retry = {
            attempt: m.attempt,
            maxAttempts: m.max_retries,
            retryAt: Date.now() + m.retry_delay_ms,
            status: m.error_status ?? undefined,
            kind: m.error,
            noResponse: m.no_response ? { waitedMs: m.no_response.waited_ms, retryWaitMs: m.no_response.retry_wait_ms } : undefined,
          };
          s.streamDir = 'up';
        } else if (m.subtype === 'notification') {
          this.addNotice({ key: m.key, text: m.text, color: m.color, priority: m.priority, until: Date.now() + (m.timeout_ms ?? NOTICE_MS) });
        } else if (m.subtype === 'informational' || m.subtype === 'model_refusal_fallback') {
          // Drawn as the transcript draws them (sysEntry): notice / warning / suggestion lines, the fallback in gold.
          const e = sysEntry({ type: 'system', subtype: m.subtype, content: m.content, level: m.subtype === 'informational' ? m.level : undefined });
          if (m.subtype === 'model_refusal_fallback' && m.scope !== 'local' && m.fallback_model) s.model = m.fallback_model;
          if (!e) return;
          this.push(e);
        } else if (m.subtype === 'memory_recall') {
          if (!m.memories?.length) return;
          this.push(recallEntry(m.memories.length, now));
        } else if (m.subtype === 'task_progress' || m.subtype === 'task_notification') {
          if (this.runReport(m)) break;
          const forAgent = this.taskReport(m);
          const forTask = m.subtype === 'task_notification' && this.taskEnded(m);
          if (!forAgent && !forTask) return;
        } else if (m.subtype === 'commands_changed') {
          this.setCommands(m.commands);
          return;
        } else if (m.subtype === 'local_command_output') {
          if (!this.commandOutput(m.content, now)) return;
        } else if (m.subtype === 'compact_boundary') {
          this.push({ kind: 'info', at: now, text: 'Conversation compacted', tone: 'compact' });
          this.markCompactSaved();
          s.compacting = false;
          this.own.compacted = true;
          this.turnPrinted = true;
          this.refreshContext();
        } else return;
        break;

      // Streaming text: grow one assistant entry as deltas arrive.
      case 'stream_event': {
        if (m.parent_tool_use_id !== null) return;
        if (!s.busy) this.beginTurn();
        // Bytes are coming in: the spinner's arrow points down and any retry line goes.
        const turned = s.streamDir !== 'down' || !!s.retry;
        s.streamDir = 'down';
        s.retry = undefined;
        const ev = m.event;
        if (ev.type === 'content_block_start' && (ev.content_block.type === 'thinking' || ev.content_block.type === 'redacted_thinking')) {
          this.thinkIndex = ev.index;
          s.thinkingAt = Date.now();
          s.thoughtMs = undefined;
          s.thinkingPreview = undefined;
          this.thinkText = '';
        } else if (ev.type === 'content_block_delta' && ev.delta.type === 'thinking_delta' && s.thinkingAt) {
          this.thinkText += ev.delta.thinking;
          const line = thoughtPreview(this.thinkText) || undefined;
          if (line === s.thinkingPreview && !turned) return;
          s.thinkingPreview = line;
        } else if (ev.type === 'content_block_stop' && ev.index === this.thinkIndex && s.thinkingAt) {
          s.thoughtMs = Date.now() - s.thinkingAt;
          s.thinkingAt = undefined;
          s.thinkingPreview = undefined;
          this.thinkIndex = undefined;
        } else if (ev.type === 'content_block_start' && ev.content_block.type === 'text') {
          this.live = this.push({ kind: 'assistant', at: now, text: '', streaming: true });
        } else if (ev.type === 'content_block_delta' && ev.delta.type === 'text_delta' && this.live) {
          this.live.text += ev.delta.text;
        } else if (!turned) return; // nothing visible changed
        break;
      }

      case 'assistant': {
        if (m.parent_tool_use_id !== null) {
          this.subAssistant(m.parent_tool_use_id, m.message.content, m.message.usage ?? undefined, now, true);
          break;
        }
        this.lastChainUuid = m.uuid;
        if (!s.busy) this.beginTurn(); // Claude is working on something we didn't start (a leftover steer)
        s.retry = undefined;
        const u = m.message.usage;
        if (u) {
          this.ctxStep(m.message.id, u, now.getTime());
          s.ctxTokens = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.output_tokens ?? 0);
          this.outByMsg.set(m.message.id, u.output_tokens ?? 0);
          s.turnTokens = this.segBase + [...this.outByMsg.values()].reduce((a, b) => a + b, 0);
        }
        if (m.error) {
          // Claude Code's synthetic API error message: its text is the line the CLI prints ('API Error: …').
          if (m.error === 'rate_limit') this.limitHit = true;
          if (this.live) {
            s.entries = s.entries.filter((e) => e !== this.live);
            this.live = undefined;
          }
          this.push(apiErrorEntry(m.error, m.message.content, now, s.limits, this.rejectedReset));
          this.turnPrinted = true;
          break;
        }
        for (const block of m.message.content) {
          if (block.type === 'text') {
            // The full block replaces whatever streamed in for it.
            if (this.live) {
              this.live.text = block.text.trim();
              this.live.streaming = false;
              if (block.text.trim()) Object.assign(this.live, this.thought.take());
              if (!this.live.text) s.entries = s.entries.filter((e) => e !== this.live);
              this.live = undefined;
            } else if (block.text.trim()) {
              this.push({ kind: 'assistant', at: now, text: block.text.trim(), ...this.thought.take() });
            }
          } else if (block.type === 'tool_use') {
            this.addToolCall(block.id, block.name, (block.input ?? {}) as Record<string, unknown>, now, null);
          } else if (block.type === 'thinking' && isNarration(block)) {
            this.push({ kind: 'assistant', at: now, text: block.thinking.trim(), narration: true });
          } else if (block.type === 'thinking') {
            // The whole block can come just before its content_block_stop, so its time may still be running.
            this.thought.add(block.thinking, s.thoughtMs ?? (s.thinkingAt ? now.getTime() - s.thinkingAt : 0));
          }
          if (block.type === 'tool_use' || (block.type === 'text' && block.text.trim())) {
            this.turnPrinted = true;
            this.replied = true;
          }
        }
        break;
      }

      case 'user': {
        const content = m.message.content;
        // A command's printout can come back as a replayed message ('<local-command-stdout>').
        const stdout = (t: string) => {
          const out = BASH_TAG(t, 'local-command-stdout') ?? BASH_TAG(t, 'local-command-stderr');
          if (out !== undefined && m.parent_tool_use_id === null) this.commandOutput(out, now);
        };
        if (typeof content === 'string') {
          stdout(content);
          break;
        }
        for (const block of content) {
          if (block.type === 'text') stdout(block.text);
          if (block.type === 'tool_result') {
            this.settleCall(block.tool_use_id, !!block.is_error, block.content, (m as { tool_use_result?: unknown }).tool_use_result, undefined, verdictOf(m as Parameters<typeof verdictOf>[0]));
            // The result goes back to the model: the next request is on its way up.
            if (m.parent_tool_use_id === null && s.busy) s.streamDir = 'up';
          }
        }
        break;
      }

      case 'rate_limit_event': {
        // Utilization is a 0-1 fraction. Current CLIs report every window under
        // unifiedWindows ({ five_hour: {...}, seven_day: {...} }); older ones put one on the top level.
        const r = m.rate_limit_info as typeof m.rate_limit_info & {
          unifiedWindows?: Record<string, { utilization?: number; resetsAt?: number }>;
        };
        const next = { ...s.limits };
        for (const [k, w] of Object.entries(r.unifiedWindows ?? {})) {
          if (typeof w?.utilization === 'number') next[k] = { pct: w.utilization * 100, resetsAt: w.resetsAt };
        }
        if (r.rateLimitType && typeof r.utilization === 'number') next[r.rateLimitType] = { pct: r.utilization * 100, resetsAt: r.resetsAt };
        s.limits = next;
        if (r.status === 'rejected' && r.resetsAt) this.rejectedReset = r.resetsAt;
        else if (r.status === 'allowed') this.rejectedReset = undefined;
        break;
      }

      case 'result': {
        const turnCost = Math.max(0, (m.total_cost_usd ?? 0) - this.processCost);
        this.processCost = m.total_cost_usd ?? this.processCost;
        s.costUsd += turnCost;
        s.totalTokens += s.turnTokens - (s.turnCounted ?? 0);
        s.turnCounted = s.turnTokens;
        this.fastFrom(m);
        const printed = this.turnPrinted;
        s.retry = undefined;
        s.compacting = false;
        if (m.subtype !== 'success') {
          if (this.interrupted) this.push({ kind: 'info', at: now, text: INTERRUPTED_NOTE });
          // An API error already printed its own line this turn; otherwise say why it stopped.
          else if (!s.turnError) this.push({ kind: 'error', at: now, text: endNote(m) });
        } else if (!printed && typeof m.result === 'string' && m.result.trim()) {
          // A command that answers only in its result (nothing streamed, no output message).
          if (this.slashTurn) this.commandOutput(m.result, now);
          else this.push({ kind: 'assistant', at: now, text: m.result.trim() });
        }
        // Time only, as the CLI prints it ('Worked for 2m 18s'); a command that only printed gets none.
        const printedOnly = m.subtype === 'success' && this.slashTurn && !this.turnCalls.length && !this.replied;
        // No turn line after an interrupt, as in the CLI.
        if (!printedOnly && !this.interrupted) {
          const pa = [...this.agentMap.values()].filter((a) => a.background && a.status === 'running').length;
          const pw = s.workflows.filter((r) => r.status === 'running').length;
          this.push({ kind: 'turn', at: now, text: cliDuration(m.duration_ms ?? 0), seed: (m as { uuid?: string }).uuid, end: now.getTime(), pendingAgents: pa || undefined, pendingWorkflows: pw || undefined });
        }
        // A result answers the messages it lists (a steer makes Claude wrap up and answer it as a
        // new turn, so one send can produce two results). Stay busy until everything is answered.
        const answered = answeredBy(m);
        const own = this.own.running;
        this.listsAnswers ||= answered.length > 0;
        if (answered.length) this.inflight = this.inflight.filter((u) => !answered.includes(u));
        // A turn Claude Code started itself (a finished background task) names none. Not the note's, then, unless a frame
        // said that the note was being answered, or this Claude Code never names any: the note's end is not known then.
        else if (!(own && own === this.inflight[0] && this.listsAnswers && !this.ownSeen && !this.slashTurn && m.subtype === 'success' && !m.is_error)) this.inflight.shift();
        if (this.interrupted) this.inflight = [];
        if (own && !this.inflight.includes(own)) {
          const whole = answered.includes(own) && m.subtype === 'success' && !m.is_error && !this.limitHit && !!m.result?.trim();
          // A /compact's evidence is its compact_boundary (OwnTurn.compacted), not its result.
          this.own.end(this.interrupted ? 'stopped' : whole || this.slashTurn ? 'ok' : 'failed');
        }
        if (s.busy && this.inflight.length === 0) this.finishTurn();
        else if (s.busy) {
          // Next segment of the same busy stretch.
          this.turnPrinted = false;
          this.replied = false;
          this.slashTurn = false;
          this.turnCalls = [];
          // The count runs on until the whole busy stretch ends, as the working line's clock does.
          this.segBase = s.turnTokens;
          this.outByMsg.clear();
        }
        this.refreshContext();
        break;
      }

      case 'prompt_suggestion':
        if (s.busy || !m.suggestion?.trim()) return;
        s.suggestion = m.suggestion.trim();
        break;

      default:
        return;
    }
    this.emit();
  }
}
