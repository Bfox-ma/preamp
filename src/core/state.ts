/** The session state model: State, Entry, ToolCall, SubAgent, Pending, Decision and the other shapes Session builds and the wire carries. */
import { type CtxCost, type CtxStep, type CtxTotal } from './ctxsteps';
import { type Capability } from './engine';
import { type EffortLevel, type PermissionMode, type PermissionUpdate, type SlashCommand } from '@anthropic-ai/claude-agent-sdk';
import { type Fold, type Hunk, type ToolResult } from './tools.js';
import { type ServerAsk, type SessionAsk, type ToolReply, type Walkthrough, type ProjectAsk } from './walkthrough.js';
import { type Draft } from './draft.js';
import { type WorkflowRun } from './workflows.js';

/**
 * A background task Claude Code runs for this session: a shell started with run_in_background (or moved
 * there with Ctrl+B), a Monitor, a workflow or MCP task. Sub-agents are tracked as agents, not here.
 */
export type BgTask = {
  /** Claude Code's task_id (what stop and the output read take). */
  id: string;
  toolUseId?: string;
  /** Claude Code's task_type: local_bash, monitor, workflow, mcp_task, ... */
  type: string;
  description: string;
  /** The shell command, when the task is one. */
  command?: string;
  startedAt: number;
  endedAt?: number;
  status: 'running' | 'done' | 'error' | 'stopped';
  /** In the background (a foreground shell is one its tool call still waits on; Ctrl+B moves it). */
  background: boolean;
  outputFile?: string;
  summary?: string;
};

/** One line of Claude's latest TodoWrite checklist. */
export type Todo = { content: string; status: 'pending' | 'in_progress' | 'completed'; activeForm?: string };

/** An MCP server (connector) as Claude Code reports it. */
export type McpServer = {
  name: string;
  /** connected | failed | needs-auth | pending | disabled; configured: in the agent's config file (Codex, Antigravity) */
  status: string;
  /** Where it is configured: user, project, local, claudeai, plugin, managed... */
  scope?: string;
  error?: string;
  tools?: number;
  /** The config file it comes from (Codex, Antigravity: read-only here). */
  file?: string;
};

export type ToolCall = {
  id: string;
  name: string;
  summary: string;
  at: Date;
  /** A shell call's own timeout (input.timeout, ms): its running line says 'timeout 2m'. */
  timeoutMs?: number;
  status: 'running' | 'ok' | 'error';
  /** How Claude Code's transcript names it: 'Update' and 'src/x.ts' for Update(src/x.ts). */
  label?: string;
  arg?: string;
  /** What it printed, once finished (the '⎿' lines). */
  result?: ToolResult;
  /** You said no to it at the permission prompt. */
  rejected?: boolean;
  /** What you told Claude instead, when you said no with words. */
  note?: string;
  /** How it joins a collapsed group ('Read 2 files, ran 1 shell command'); none draws its own row. */
  fold?: Fold;
  /** Refused without a prompt: by the auto-mode classifier, or by a permission rule / safety check. */
  denial?: 'auto' | 'rule';
  /** The auto-mode classifier approved it ('Allowed by auto mode' under its own row). */
  autoAllowed?: boolean;
  /** Never got a result: the turn ended (Esc, an error) or the transcript stops before it (its row reads INTERRUPTED_NOTE). */
  cut?: boolean;
  /** The app's draft tool (ADR 0025): what Claude drafted, drawn as an editable card. */
  draft?: Draft;
  /** How long it took (start to result, ms), when both times are known: the row's duration readout (ADR 0026). */
  ms?: number;
  /** Tokens its result added to the context (core/ctxsteps.ts): the chat's expensive-step line. */
  ctx?: number;
  /** A full read of a file unchanged since this session read it in full this many requests ago. */
  reread?: number;
  /** The app's long-running tools (consult_agent, wait_for_sessions): what it is doing now, under the running row. */
  progress?: string;
};

/** Set the progress line of the newest running call whose name ends with `tool` (an app tool's bare name); false if none. */
export function setCallProgress(entries: Entry[], tool: string, line: string): boolean {
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e.kind !== 'tools') continue;
    for (let j = e.calls.length - 1; j >= 0; j--) {
      const c = e.calls[j];
      if (c.status === 'running' && (c.name === tool || c.name.endsWith(`__${tool}`))) {
        if (c.progress === line) return false;
        c.progress = line;
        return true;
      }
    }
  }
  return false;
}

/** A sub-agent's own step: something it said, or a tool call (with its result once it ends). */
/** user: a message you sent it from its view (the CLI's 'Message @<agent>…'). */
export type AgentItem = { kind: 'text'; at: Date; text: string } | { kind: 'user'; at: Date; text: string } | { kind: 'call'; call: ToolCall };

/** A sub-agent (Task / Agent tool call), keyed by that tool call's id. */
export type SubAgent = {
  id: string;
  /** subagent_type: 'Explore', 'general-purpose', ... */
  name: string;
  /** The name Claude gave it (the Agent tool's name), which SendMessage addresses it by. */
  given?: string;
  description: string;
  prompt: string;
  /** The agent that started it, for nested agents. */
  parent?: string;
  startedAt: number;
  endedAt?: number;
  /** Resumed (SendMessage woke it after it finished): when this run started, and how long its earlier runs took. */
  runFrom?: number;
  priorMs?: number;
  status: 'running' | 'done' | 'error' | 'interrupted';
  /** Claude Code's own count when it reports one (task_progress / the Task result), else the latest message's usage. */
  tokens: number;
  toolUses: number;
  /** Claude Code's one-line progress summary for it, when it sends one. */
  summary?: string;
  /** What its latest tool call is doing, as an activity ('Reading void_events.py'). */
  lastTool?: string;
  /** It went to the background: it keeps running after its Task call returned. */
  background?: boolean;
  /** The error line when it failed. */
  note?: string;
  /** Its steps, oldest first, capped (dropped says how many older ones were let go). */
  log: AgentItem[];
  dropped: number;
  /** Bumped on every change, so the window knows when to re-read the log. */
  rev: number;
};

/** How many steps a sub-agent keeps, and how many sub-agents a session keeps. */
export const AGENT_LOG_CAP = 500;
export const AGENT_CAP = 100;
export const isAgentTool = (name: string) => name === 'Task' || name === 'Agent';

export type Entry = (
  | {
      kind: 'user';
      /** Unknown for messages of a resumed chat whose transcript has no timestamp (the UI hides it). */
      at?: Date;
      text: string;
      /** The message's uuid: rewind restores files to their state at this message. */
      uuid?: string;
      /** The transcript entry just before this message: rewinding the chat / forking resumes up to here. */
      forkPoint?: string;
      /** Sent while Claude was working (steering), not as a fresh turn. */
      steer?: boolean;
      /** Small previews (data URLs) of the images sent with it. */
      images?: string[];
    }
  /** A '!' command you ran yourself (the CLI's bash mode): its output goes to Claude with your next message. */
  | { kind: 'shell'; at: Date; cmd: string; out: string; err: string; code?: number | null; running?: boolean }
  /** narration: a narration thinking block ('● <text> · summary' in the CLI). */
  /** thought: the thinking just before this reply, when Claude Code hands its text over (capped, THOUGHT_CAP), and how
   *  long it took when that was seen live: the reply's folded 'Thought' line. */
  | { kind: 'assistant'; at?: Date; text: string; streaming?: boolean; narration?: boolean; thought?: string; thoughtMs?: number }
  | { kind: 'tools'; at: Date; calls: ToolCall[] }
  | {
      kind: 'perm';
      at: Date;
      tool: string;
      summary: string;
      state: 'pending' | 'allowed' | 'denied';
      /** What you told Claude instead, on a deny. */
      note?: string;
      /** Nothing to print: the denied call's own row says it was rejected, or nobody answered (a cancel). */
      onCall?: boolean;
    }
  /** The turn line: text is the duration; seed picks the verb (the transcript line's uuid); end is when it finished. */
  /** pendingAgents / pendingWorkflows: background agents and workflows still going when the turn ended (the CLI's
   *  'Waiting for N background agents and N dynamic workflows to finish' while any is still going). */
  | { kind: 'turn'; at: Date; text: string; seed?: string; end?: number; pendingAgents?: number; pendingWorkflows?: number }
  /** api: an API error Claude Code prints as its own reply line ('● API Error: …' in the warning colour); otherwise a red '⎿' line. */
  | { kind: 'error'; at: Date; text: string; api?: boolean }
  /**
   * A dim note. tone: recap = Claude Code's away summary ('※ recap:'), notice / warning = its informational lines,
   * compact = the compaction line, attach = a transcript attachment line ('⎿ Loaded CLAUDE.md'), recall = memories
   * recalled into the turn, saved = 'Saved N memories', killed = 'All background agents stopped'.
   * agent: the task id a 'task' notice is about. bold: parts of text drawn bold (first match of each, in order).
   * sub: a dim line under it (the compaction line's 'Earlier messages are saved in <file>').
   */
  | {
      kind: 'info';
      at: Date;
      text: string;
      agent?: string;
      tone?: 'recap' | 'notice' | 'suggestion' | 'warning' | 'compact' | 'task' | 'message' | 'attach' | 'recall' | 'saved' | 'killed';
      bold?: string[];
      sub?: string;
    }
  /**
   * What a slash command printed (the CLI's local command output: /context, /usage, /help...), as markdown
   * under the elbow. cmd is the typed command when the line has no user entry of its own (a command Preamp ran).
   */
  | { kind: 'cmd'; at: Date; text: string; cmd?: string; ctx?: ContextGrid }
) & {
  /** Stable per session: React keys and the window's entry patches use it. */
  id?: number;
};

/** The Context display (docs/systems/chat-transcript.md, Context): Claude Code's breakdown when a process is up, plus
 *  the steps the app measured (core/ctxsteps.ts). mcp: per server, used when this session called one of its tools. */
export type ContextReport = {
  model?: string;
  used: number;
  max: number;
  compactAt?: number;
  cats: { id: string; name: string; tokens: number }[];
  mcp: { server: string; tokens: number; used: boolean }[];
  memory: { path: string; tokens: number }[];
  steps: CtxStep[];
  costs: CtxCost[];
  /** Results added up per file / command since the last compaction (the app's measure). */
  totals: CtxTotal[];
  /** Claude Code's split of the messages: what the conversation itself is made of. */
  messages?: { toolResults: number; toolCalls: number; attachments: number; assistant: number; user: number };
  /** Why Claude Code's breakdown is missing, when it is: no process yet, following a terminal, or its error. */
  why?: string;
  /** The biggest skills and system tools by name. */
  items?: { kind: 'skill' | 'tool' | 'agent'; name: string; tokens: number }[];
};

/** Claude Code's message breakdown for the Context display: attachments only when they fit inside Messages. */
export function messageSplit(
  m: { toolResultTokens: number; toolCallTokens: number; attachmentTokens: number; assistantMessageTokens: number; userMessageTokens: number },
  total: number,
): ContextReport['messages'] {
  const known = m.toolResultTokens + m.toolCallTokens + m.assistantMessageTokens + m.userMessageTokens;
  return {
    toolResults: m.toolResultTokens,
    toolCalls: m.toolCallTokens,
    assistant: m.assistantMessageTokens,
    user: m.userMessageTokens,
    attachments: known + m.attachmentTokens <= total * 1.05 ? m.attachmentTokens : 0,
  };
}

/**
 * /context's data (Claude Code's getContextUsage), drawn as the CLI's coloured grid and legend; the cmd
 * entry's text is the markdown fallback.
 */
export type ContextGrid = {
  model: string;
  totalTokens: number;
  rawMaxTokens: number;
  percentage: number;
  categories: { name: string; tokens: number; color: string; isDeferred?: boolean }[];
  gridRows: { color: string; categoryName: string; squareFullness: number }[][];
  mcpTools: number;
  mcpTokens: number;
  agents: number;
  agentTokens: number;
  memoryFiles: number;
  memoryTokens: number;
  skills: number;
  skillTokens: number;
};

/** The account Claude Code runs as (SDK accountInfo), without any token. */
export type AccountSummary = { email?: string; organization?: string; subscriptionType?: string; tokenSource?: string; apiKeySource?: string; apiProvider?: string };

/** An image sent with a prompt (base64, no data: prefix), plus a small preview for the transcript. */
export type PromptImage = { data: string; mediaType: string; thumb?: string };

/** What the UI sends back for a pending tool call. */
export type Decision =
  /** note: Tab-to-amend on Yes; the SDK's allow carries no message, so it follows as your next (steering) message. */
  | { behavior: 'allow'; updatedInput?: Record<string, unknown>; always?: boolean; mode?: PermissionMode; user?: boolean; note?: string; rule?: string; images?: PromptImage[] }
  | {
      behavior: 'deny';
      message?: string;
      /** Images pasted into the answer's field (the plan's feedback, a question's 'Type something.' or notes). */
      images?: PromptImage[];
      /** The message is the user's own words: show it. */
      typed?: boolean;
      /** Stop the turn too (the CLI's 'No' without words, or Esc): Claude waits for your next message. */
      interrupt?: boolean;
      /** You answered (not a cancel from an abort, an interrupt or closing the session). */
      user?: boolean;
    }
  /**
   * A dialog's answer (Pending.dialog): value is the dialog's own result (an outside-read choice, a refusal
   * choice); for an MCP elicitation, action and content. cancelled: dismissed (Esc).
   */
  | { behavior: 'answer'; value?: unknown; action?: 'accept' | 'decline' | 'cancel'; content?: Record<string, unknown>; cancelled?: boolean };

/** What Claude Code tells the model when you say no without words. */
export const REJECT_MESSAGE =
  "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). STOP what you are doing and wait for the user to tell you how to proceed.";

/** How many queued prompts behind the current one State.queued carries (the batch box). */
export const QUEUED_MAX = 8;

export type Pending = {
  /** Unique per prompt, so an answer can never land on a different prompt. */
  id: number;
  tool: string;
  summary: string;
  /** The tool's full input, so the UI can show the whole command, diff, plan or questions. */
  input: Record<string, unknown>;
  /** What "always allow" would grant (rules / mode change), as suggested by Claude Code. */
  suggestions?: PermissionUpdate[];
  /** The tool call it asks about (its transcript row waits until answered, as in the CLI). */
  toolUseId?: string;
  /** The sub-agent asking (its name and Task id), when it isn't the main conversation. */
  agent?: string;
  agentId?: string;
  /** Claude Code's reason for asking (a hook, a safety check, a working-directory rule), shown in the box. */
  decisionReason?: string;
  /** MCP tools: the server's name as configured (the box's '<server> — <tool> Tool:' title). */
  mcpServer?: string;
  /** MCP tools: the tool's own description (mcpServerStatus), the box's collapsed 'About the … Tool:'. */
  description?: string;
  /**
   * Not a tool call but a dialog Claude Code asks the host to draw (SDK request_user_dialog, or an MCP
   * server's elicitation): kind is the dialog kind ('auto_mode_outside_reads', 'refusal_fallback_prompt',
   * 'mcp_elicitation'), payload what it sent. tool is 'dialog:<kind>'. Answered with a Decision 'answer'.
   */
  dialog?: { kind: string; payload: Record<string, unknown> };
  /** When it started waiting (ms): the box's 'waiting 0:42'. */
  since?: number;
  respond: (d: Decision) => void;
  /** Shorthand used by the terminal UI and headless scripts. */
  answer: (choice: 'allow' | 'always' | 'deny') => void;
};

export type State = {
  entries: Entry[];
  busy: boolean;
  startedAt?: number;
  /** The model Claude reports it is running. */
  model: string;
  /** What the user picked; 'default' sends nothing so their settings decide (never pinned by init). */
  modelChoice: string;
  /** 'default' sends nothing, so the user's own settings (modelSettings effortLevel) apply. */
  effort: EffortLevel | 'default';
  mode: PermissionMode;
  sessionId?: string;
  /** The current (or last) turn ended in an error: a 'turn' row always follows it, so the last entry can't tell. */
  turnError?: boolean;
  turnTokens: number;
  /** Of turnTokens, how many totalTokens already has (each result of a busy stretch adds its own). */
  turnCounted?: number;
  /** A thinking block is streaming since (ms), or the last one took thoughtMs: the spinner's 'thinking' / 'thought for Ns'. */
  thinkingAt?: number;
  thoughtMs?: number;
  /** What it is thinking right now, one short line (thoughtPreview()), while thinkingAt is set. */
  thinkingPreview?: string;
  totalTokens: number;
  ctxTokens: number;
  ctxMax: number;
  costUsd: number;
  /** Time spent waiting on the user (permission asks, questions, plans) since this session was opened in the app. */
  waitMs: number;
  lastPrompt?: string;
  /** Claude: the last custom-title line (/rename or a hook), never a generated title. Antigravity: the title agy generated. */
  title?: string;
  /** Custom title of the conversation this one continues (Continue on..., Continue here, a rewind). Its own title wins. */
  inheritedTitle?: string;
  touched: string[];
  /** Absolute paths Claude worked with, newest last (file tools, cd targets). Lets a blank lane find its project. */
  paths: string[];
  trace: { at: Date; name: string; summary: string }[];
  /** Sub-agents this conversation started (live, or read back from a resumed transcript), oldest first. */
  agents: SubAgent[];
  /** The prompt to show now: the oldest of those waiting. */
  pending?: Pending;
  /** How many more prompts are waiting behind it (parallel subagents can ask at once). */
  waiting: number;
  /** The prompts behind pending, oldest first, at most QUEUED_MAX (the batch box; an app extra). */
  queued?: Pending[];
  /** Messages typed while a turn was running; sent together when it ends. */
  queue: string[];
  /** Subscription limits from rate_limit events, keyed by type (five_hour, seven_day, ...). pct is 0-100. */
  limits: Record<string, { pct: number; resetsAt?: number }>;
  /** Claude Code's predicted next prompt (grey ghost text in the empty prompt), cleared by the next send. */
  suggestion?: string;
  /** Claude Code's slash commands for this session (supportedCommands / commands_changed); empty until one is known. */
  commands: SlashCommand[];
  /** The effort the user's settings give this model when effort is 'default' (modelSettings / effortLevel). */
  settingsEffort?: string;
  /** Another agent's own effort steps (Antigravity's thinking levels) when it has no per-model list yet. */
  effortLevels?: string[];
  /** Claude's TaskCreate/TaskUpdate list (the CLI's Ctrl+T task list, 'Next:' line and spinner verb), oldest first. */
  taskList?: TaskItem[];
  /** An API retry in progress (SDK system/api_retry): replaces the spinner row as the CLI does. */
  retry?: RetryState;
  /** Claude Code is compacting the conversation (SDK system/status 'compacting'). */
  compacting?: boolean;
  /** Jobs this session scheduled with Claude Code (CronCreate, ScheduleWakeup, /loop): the Stop hook's session_crons
   *  at the last turn end, so the app can show what will wake it and when. */
  crons?: { id: string; schedule: string; recurring: boolean; prompt: string }[];
  /** Footer notices Claude Code raises (SDK system/notification), newest last; each clears after its timeout. */
  notices?: FooterNotice[];
  /** The request phase for the spinner arrow: 'up' while sending, 'down' while receiving. */
  streamDir?: 'up' | 'down';
  /** The mode before plan mode (the plan dialog offers 'Yes, and use auto mode' when it was auto). */
  prePlanMode?: string;
  /** The model your settings pick for new sessions (settings.json 'model'), undefined for Claude Code's default. */
  baseModel?: string;
  /** Claude Code's model list for /model (supportedModels), with what each supports. */
  models?: ModelRow[];
  /** Fast mode is on (Claude Code's fast_mode_state). */
  fast?: boolean;
  /**
   * Calls auto mode refused in this session (SDK permission_denied with a classifier reason), newest last:
   * the /permissions 'Recently blocked' tab. label is the call as its row reads ('Bash(rm -rf x)').
   */
  blocked?: { id: string; tool: string; label: string; reason?: string; at: number }[];
  /** Alt+T 'Toggle thinking mode': false turns thinking off for this session (set_max_thinking_tokens 0); undefined = on. */
  thinking?: boolean;
  /** Claude Code's version, from the process's init. */
  version?: string;
  /** Extra working directories (/add-dir), passed to every process this session starts. */
  addDirs: string[];
  /** The session was started in bypass permissions, so Shift+Tab may cycle back to it (as the CLI). */
  canBypass: boolean;
  /** A usage limit stopped the last turn: it continues by itself at this time (ms), unless Esc cancels. */
  autoContinueAt?: number;
  /** Background shells and other tasks this Claude process runs (sub-agents are in agents, workflows in workflows), oldest first. */
  tasks: BgTask[];
  /**
   * Workflow runs (the Workflow tool) in this conversation, oldest first: live from Claude Code's task stream
   * and the run's files, or read back. Their agents are listed only here, never in agents.
   */
  workflows: WorkflowRun[];
  /** Claude's latest TodoWrite checklist in the main conversation. */
  todos: Todo[];
  /** MCP servers (connectors) and their status, from the process's init and mcpServerStatus. */
  mcp: McpServer[];
  /**
   * A saved conversation is being opened (load()): set and emitted the moment the load starts, cleared in
   * the emit that brings its transcript in. While set, entries are still the old ones (or none): draw a
   * loading placeholder, never the start screen. Sub-agent logs, runs and the 'Resumed conversation' line
   * arrive after it clears, as ordinary patches. since is when the load started (ms).
   */
  loading?: { sessionId: string; since: number };
  /** One-line problems with what the Claude process loaded (a managed plugin or the user's hooks missing). */
  warnings: string[];
  /** Which Claude Code runs this session: the user's installed CLI or the SDK's bundled one. */
  cli?: 'installed' | 'bundled';
  /**
   * Live follow: another Claude Code process (the terminal, or another app session) is still writing this
   * conversation, so it streams in read-only. idle: nothing written for a long while; waiting: it looks
   * like that process waits on a permission answer.
   */
  follow?: { source: FollowSource; idle: boolean; waiting: boolean; queued?: string[] };
  /** Claude's latest walkthrough (show_code steps), for the preview column. */
  walkthrough?: Walkthrough;
  /** Set on a session that runs on another agent than Claude Code (src/core/codexEngine.ts); absent for Claude. */
  engine?: 'codex' | 'antigravity';
  /** What that engine lacks (src/core/engine.ts `Capability`): the UI hides those controls. Absent for Claude. */
  lacks?: Capability[];
  /**
   * The latest finished file edit in this conversation (sub-agents' too), for follow edits: seq counts
   * edits, file is absolute, at is when it landed (ms; old for a read-back transcript), hunks as the result.
   */
  lastEdit?: LastEdit;
};

export type LastEdit = { seq: number; file: string; at: number; hunks?: Hunk[]; created?: boolean };

/** Who is writing a followed conversation: the terminal CLI, or an SDK client (another app session). */
export type FollowSource = 'terminal' | 'app';

export type SessionOptions = {
  /** Started by another session (spawn_agent): it gets no spawn_agent of its own (ADR 0032). */
  worker?: boolean;
  /** Run the user's Claude Code hooks. Unset (scripts): disableAllHooks. The app's sessions set it (addLane). */
  hooks?: boolean;
  /** Extra environment for the Claude process (e.g. QUILL_LANE so hooks and scripts can tell). */
  env?: Record<string, string>;
  /** Secrets the user allowed this session (request_env), read as each '!' command starts: its variables, and what
   *  takes their values out of the output (it goes to the agent). Never part of the agent's own process. */
  secrets?: () => { env: Record<string, string>; hide: (text: string) => string } | undefined;
  /** Called with the Claude process id each time a turn starts one (lets Preamp map dev servers to lanes). */
  onProcess?: (pid: number) => void;
  /** The app's dev servers: dev_server starts / lists / stops them (src/main/devservers.ts). Absent: no dev_server tool. */
  onServer?: (ask: ServerAsk) => Promise<{ ok: boolean; text: string }>;
  /** ask_session: a side question to another open session (@session). Absent: no ask_session tool. */
  onAsk?: (ask: SessionAsk) => Promise<{ ok: boolean; text: string }>;
  /** The sessions tool: who else works in this project now (main builds the list). */
  onSessions?: () => Promise<{ ok: boolean; text: string }>;
  /** Project sessions: recall, code_map, claim_files, run_check, orchestration (main runs them). */
  onProject?: (ask: ProjectAsk) => Promise<ToolReply>;
  /** Read when a Claude process starts: text appended to Claude Code's system prompt (the board's brief). */
  systemAppend?: () => string | undefined;
  /** Read as each prompt goes in (Claude Code's UserPromptSubmit hook): context added to that prompt for Claude only
   *  (the project's code map lines that match it). */
  promptContext?: (prompt: string) => string | undefined;
  /** A turn stopped at a usage limit: true when main moves the session to another account (and continues it), so the
   *  session does not wait for the reset itself. */
  onLimit?: () => boolean;
  /** The permission mode to start in (bypassPermissions only when the session was launched with it). */
  mode?: PermissionMode;
  /**
   * Never start a Claude process (demo and screenshot runs): whatever would start one says so in the
   * transcript instead, prefixed with this ('Demo run').
   */
  noClaude?: string;
};

/** Where the next process should resume: a whole session, or a fork of one cut at a transcript entry. */
export type ResumePlan = { sessionId: string; at?: string; fork?: boolean };

export type TaskItem = { id: string; subject: string; activeForm?: string; status: 'pending' | 'in_progress' | 'completed'; blockedBy?: string[] };
/**
 * kind: the SDK's error kind (rate_limit, overloaded, server_error...); status: the HTTP status (none for a
 * connection error); retryAt: when the next try goes (ms); noResponse: the API sent no headers within the
 * first-byte window (waitedMs, and how long the retry waits for them).
 */
export type RetryState = { attempt: number; maxAttempts?: number; retryAt?: number; error?: string; status?: number; kind?: string; noResponse?: { waitedMs: number; retryWaitMs: number } };
export type FooterNotice = { key: string; text: string; color?: string; priority?: string; until?: number };
export type ModelRow = { value: string; label: string; description: string; effort: boolean; levels?: string[]; fast?: boolean; /** The model id an alias row stands for ('opus' -> 'claude-opus-5-5'). */ resolved?: string };

/**
 * request_user_dialog kinds the app draws (supportedDialogKinds). Claude Code only sends a kind declared here;
 * one that arrives anyway is never answered (an answer to an undeclared kind would settle it as dismissed).
 */
export const DIALOG_KINDS = ['auto_mode_outside_reads', 'refusal_fallback_prompt'];
