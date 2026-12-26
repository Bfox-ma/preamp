// The agent engine seam (docs/codex-plan.md phase 3, docs/foundation-plan.md step 1): what main calls on a running
// session, so a session can run on Claude Code (`Session`, src/core/session.ts) or, later, on Codex. It is exactly what
// src/main uses today, nothing more: an engine gets its host callbacks from `SessionOptions` at construction and
// reports everything else through `state` and `subscribe`. Features an engine lacks are absent from `capabilities`;
// their methods still exist and answer with a note or a no-op, and the UI hides what the list says is missing.
import type { Draft } from './draft';
import type { OnTurn } from './ownturn';
import type { AccountSummary, AgentItem, ContextReport, Decision, Entry, FollowSource, McpServer, PromptImage, ResumePlan, State } from './session';

/** Which agent runs a session. */
export type EngineKind = 'claude' | 'codex' | 'antigravity';

/** The label of a CLAUDE.md in another agent's list of instruction files (memoryfiles.ts): it does not load it by itself. */
export const CLAUDE_MEMORY = "Claude Code's memory";

/** Features that differ between engines (an engine without one leaves it out of `capabilities`). */
export type Capability =
  /** Rewind the chat and the files to an earlier message. */
  | 'rewind'
  /** Fork a conversation into a new session. */
  | 'fork'
  /** Sub-agents and their panel, background tasks, messaging an agent. */
  | 'subagents'
  /** The plan mode and its approval box. */
  | 'planMode'
  /** Claude Code hooks (the Stop hook for scheduled jobs, the prompt hook for code map lines). */
  | 'hooks'
  /** The agent's own slash commands and skills in the / menu. */
  | 'slashCommands'
  /** /context's per-category breakdown (otherwise a total only). */
  | 'contextBreakdown'
  /** MCP servers listed and managed from the app (/mcp). */
  | 'mcp'
  /** /btw side questions. */
  | 'btw'
  /** Following a conversation running in a terminal (Continue here). */
  | 'follow'
  /** Workflows (multi-agent scripts) and their agents' logs. */
  | 'workflows';

export const ALL_CAPABILITIES: readonly Capability[] = ['rewind', 'fork', 'subagents', 'planMode', 'hooks', 'slashCommands', 'contextBreakdown', 'mcp', 'btw', 'follow', 'workflows'];

export type SendOpts = {
  queue?: boolean;
  auto?: boolean;
  images?: PromptImage[];
  quiet?: boolean;
  /** A turn of its own, never steered or merged, and this hears of that turn alone (OwnTurn): one at a time. */
  turn?: OnTurn;
};

export interface Engine {
  readonly kind: EngineKind;
  readonly capabilities: ReadonlySet<Capability>;
  /** The session folder. */
  readonly cwd: string;
  /** Everything the UI shows; the engine mutates it and calls its subscribers. */
  state: State;
  /** Bumped by every reset(): two conversations without an id yet are told apart by it. */
  readonly resets: number;
  /** The place in State.queue of the prompt sent with `turn`, while it waits there. */
  readonly ownAt: number | undefined;
  subscribe(fn: () => void): () => void;

  // ---- conversation
  /** Resume a saved conversation (`when` its last activity; `follow` a terminal still writing it). Replaces
   *  State.inheritedTitle, only once the conversation is bound. */
  load(sessionId: string, when?: number, plan?: ResumePlan & { detached?: boolean }, follow?: FollowSource | Promise<FollowSource | undefined>, inheritedTitle?: string): Promise<void>;
  /** A fresh conversation in the same session. */
  reset(): void;
  forkFrom(source: { sessionId: string; forkPoint?: string; cwd: string; name?: string }, entries: Entry[]): Promise<void>;
  /** Continue another session's conversation, usually another agent's (Continue on...): its transcript shows here and
   *  goes to this agent as text with the next message (transcriptText, carriedText). Files are untouched. */
  carryFrom(source: { name: string; agent: string; work?: string }, entries: Entry[]): void;
  /** The conversation a restart would resume, if any. */
  pendingPlan(): ResumePlan | undefined;
  continueHere(): boolean;
  rewindChat(entryId: number): string | undefined;
  rewindFiles(entryId: number, dryRun: boolean): Promise<{ ok: boolean; error?: string; files?: string[]; insertions?: number; deletions?: number }>;
  dispose(): void;

  // ---- turns
  send(text: string, opts?: SendOpts): Promise<void>;
  /** Text for the agent with the next message (not shown as the user's). */
  tellClaude(text: string): void;
  /** A queued note joined to the next message; false when there is nothing to join it to. */
  dropNote(text: string): boolean;
  unqueue(i: number): void;
  interrupt(): void;
  respond(id: number, d: Decision): void;
  shell(cmd: string): void;
  btw(question: string, signal?: AbortSignal): Promise<{ text?: string; error?: string }>;
  /** A line in the transcript from the app. */
  note(text: string, cmd?: string): void;
  /** The app's own long tool (by bare name, e.g. consult_agent) reports what it is doing: shown under its running row. */
  callProgress(tool: string, line: string): void;
  /**
   * A permission box the host raises itself (not for a tool the agent runs): orchestration asks (ADR 0032). It queues
   * with the agent's own boxes and settles with your answer, or a deny when the turn is interrupted.
   */
  hostAsk(tool: string, summary: string, input: Record<string, unknown>, reason?: string): Promise<Decision>;
  markTouched(path: string): void;
  editDraft(id: string, text: string): void;
  walkTo(index: number): void;
  closeWalkthrough(): void;

  // ---- limits and continuing
  limitResetsAt(): number | undefined;
  resumeAfterLimit(): void;
  continueNow(): boolean;
  cancelAutoContinue(quiet?: boolean): boolean;

  // ---- settings
  setModel(m: string): void;
  setEffort(e: State['effort']): void;
  setThinking(on: boolean): void;
  setPermissionMode(mode: State['mode']): void;
  cycleMode(): void;
  /** The settings files changed the default model / effort. */
  defaultSaved(model: string | undefined): void;
  effortSaved(e: string | undefined): void;
  setEnv(env: Record<string, string>): void;
  /** Restart the agent process at the next idle moment (new env, folders, MCP config). */
  restartSoon(): void;
  addDir(dir: string): boolean;
  removeDir(dir: string): boolean;
  loadCommands(): Promise<void>;

  // ---- background work, agents, MCP, context
  runningInBackground(): number;
  backgroundNow(): Promise<boolean>;
  taskOutput(id: string): Promise<{ output: string; total: number } | undefined>;
  stopTask(id: string): Promise<boolean>;
  messageAgent(id: string, text: string, images?: PromptImage[]): void;
  workflowAgentLog(agentId: string): Promise<{ log: AgentItem[]; dropped: number; prompt?: string; result?: string } | undefined>;
  refreshMcp(start?: boolean): Promise<McpServer[]>;
  mcpAction(name: string, action: 'reconnect' | 'enable' | 'disable'): Promise<string | undefined>;
  accountInfo(): Promise<AccountSummary | undefined>;
  contextReport(): Promise<ContextReport>;
  showContext(cmd: string): Promise<boolean>;
}

/** The next thing to send from the queue, taken off it: a slash command, or the one at `alone` (OwnTurn.place), by itself, else every message up to the next one. */
export function takeQueued(queue: string[], alone?: number): string {
  const cmd = (t: string, i: number) => i === alone || t.trimStart().startsWith('/');
  let n = 1;
  if (!cmd(queue[0] ?? '', 0)) while (n < queue.length && !cmd(queue[n], n)) n++;
  return queue.splice(0, n).join('\n\n');
}

/** The draft card a call in the conversation drew, if any. */
export function draftIn(entries: Entry[], id: string): Draft | undefined {
  for (const e of entries) if (e.kind === 'tools') for (const c of e.calls) if (c.id === id) return c.draft;
  return undefined;
}

/** The conversation so far as plain text, for a new conversation to start from (rewind, fork): messages and what the
 *  tools did, the newest part kept when it is long. */
export function transcriptText(entries: Entry[], max = 60_000): string {
  const out: string[] = [];
  for (const e of entries) {
    if (e.kind === 'user') out.push(`User: ${e.text}`);
    else if (e.kind === 'assistant' && !e.narration && e.text.trim()) out.push(`Assistant: ${e.text}`);
    else if (e.kind === 'tools') for (const c of e.calls) out.push(`[${c.label}(${c.arg})${c.result?.summary ? `: ${c.result.summary}` : ''}]`);
  }
  const text = out.join('\n\n');
  return text.length > max ? `(earlier part cut)\n${text.slice(-max)}` : text;
}

/** The earlier conversation as the next message carries it to another agent (rewind, fork, Continue on...). */
export function carriedText(text: string, from?: string, work?: string): string {
  return `<earlier-conversation>\nThis conversation continues one${from ? ` held with ${from}` : ''} that went like this (the Assistant parts were said by the agent before you; carry on from there):\n\n${text}${work?.trim() ? `\n\nWhere the work stands now (read these files before you change them):\n${work.trim()}` : ''}\n</earlier-conversation>`;
}

/** Continue on...'s note on the work so far: the files the session edited and what git says is uncommitted. */
export function workSoFar(files: string[], stat?: string): string {
  return [files.length ? `Files it edited: ${files.slice(-30).join(', ')}` : '', stat?.trim() ? `Uncommitted (git diff --stat):\n${stat.trim()}` : ''].filter(Boolean).join('\n');
}
