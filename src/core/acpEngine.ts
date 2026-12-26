// The Antigravity engine (docs/antigravity-plan.md phases 3-6): a session that runs on `agy acp` (Google's
// Antigravity CLI over the Agent Client Protocol: JSON-RPC 2.0, one message per line on stdio) instead of Claude
// Code, behind the same `Engine` seam as Codex (src/core/engine.ts). One agy process per session; ACP's session id is
// the session id. session/update notifications map onto the transcript model: message and thought chunks, tool calls
// (commands as shell rows, reads, edits with their diff), the plan as the todo list, the context meter, the title.
// session/request_permission becomes the app's permission box. The app's tools reach agy over the localhost MCP
// bridge (mcpBridge.ts), passed in session/new's mcpServers. agy reads and writes files itself (the client offers
// no fs or terminal), so nothing here touches the disk but '!' commands.
import { APP_NAME } from './app.js';
import type { SessionOptions } from './state.js';
import { spawn, type ChildProcess } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { AGY_MISSING, findAgy } from './agy.js';
import { FileCheckpoints, keyOfEntry, type CheckpointOptions } from './checkpoints.js';
import { AppServer } from './codex.js';
import { PLAN_ASK, reviewPlan, stripPlanAsk } from './planreview.js';
import { sharedCommands, sharedPrompt, shownCall, type Playbook } from './playbooks.js';
import { AutoContinue, CONTINUE_TEXT } from './autocontinue.js';
import { DraftEdits, draftOf } from './draft.js';
import { ALL_CAPABILITIES, carriedText, draftIn, takeQueued, transcriptText, workSoFar, type Capability, type Engine, type SendOpts } from './engine.js';
import { agyMcpFiles, parseAgyMcp, readMcp } from './mcpconfig.js';
import { serveMcp, type Bridge, type McpLike } from './mcpBridge.js';
import type { AccountSummary, AgentItem, ContextReport, Decision, Entry, McpServer, Pending, PromptImage, ResumePlan, State, ToolCall } from './session.js';
import { OwnTurn } from './ownturn.js';
import { setCallProgress } from './state.js';
import { ThoughtAcc } from './thought.js';
import { thoughtPreview } from './turns.js';
import { cliDuration, cliTool, DRAFT_TOOL, EDIT, editSummary, foldOf, relPath, toolResult, WALK_SERVER, type Hunk } from './tools.js';
import { addStep, walkContext, walkthroughPrompt } from './walkthrough.js';

/** An Antigravity conversation for /resume (session/list). */
export type AcpThread = { id: string; title: string; modified: number; cwd?: string };

export type AcpOptions = {
  /** Secrets the user allowed this session, for '!' commands (SessionOptions.secrets). */
  secrets?: SessionOptions['secrets'];
  /** Never start agy (demo and screenshot runs): whatever would start it says so, prefixed with this. */
  noClaude?: string;
  mode?: State['mode'];
  /** The project's briefing, sent ahead of a new conversation's first message. */
  systemAppend?: () => string | undefined;
  /** Context added to each prompt (the code map lines that match it). */
  promptContext?: (prompt: string) => string | undefined;
  /** Claude Code's skills and custom commands for this folder, offered in the / menu and expanded here. */
  playbooks?: () => Playbook[];
  /** Raise the plan box when a turn in plan mode ends with a plan (the app's sessions; not the Council's seats). */
  planReview?: boolean;
  onProcess?: (pid: number) => void;
  /** The plan's usage limit was hit (main offers Continue on...). */
  onLimit?: () => boolean;
  /** When this login's plan limit resets (seconds), when known: the session then continues by itself. */
  limitReset?: () => number | undefined;
  /** File checkpoints (src/core/checkpoints.ts): the shadow store and how git runs; none: no file rewind. */
  checkpoints?: CheckpointOptions;
  /** The app's tools as an MCP server (walkServer); onShow records a show_code step in this session. */
  tools?: (onShow: (step: Parameters<typeof addStep>[1], place: Parameters<typeof addStep>[2]) => void) => { instance: unknown };
};

/** What Antigravity has of the features that differ. ACP cannot cut a conversation at a message, so rewind and fork
 *  carry the part before it into a new conversation as context; files rewind from the app's checkpoints; /btw asks a
 *  copy of the conversation (session/fork) in a second agy. */
const CAPS: ReadonlySet<Capability> = new Set<Capability>(['slashCommands', 'rewind', 'fork', 'btw', 'planMode']);
const LACKS = ALL_CAPABILITIES.filter((c) => !CAPS.has(c));
/** The app's modes and agy's (session/set_mode), in agy's own order (Shift+Tab cycles them so). Default asks before
 *  edits and commands; Accept edits approves file edits; Auto approves edits and safe commands; Plan plans first. */
const MODE_IDS: Partial<Record<State['mode'], string>> = { default: 'default', acceptEdits: 'accept-edits', auto: 'auto', plan: 'plan' };
/** agy's thinking level (config option thought_level) is the app's effort; 'default' leaves agy's own. */
const THOUGHT = 'thought_level';
const AGY_LEVELS = ['low', 'medium', 'high', 'xhigh'];
const MODES = Object.keys(MODE_IDS) as State['mode'][];
/** The mode a session here starts in, from the app's (your default, or the session it replaces): agy has no bypass and no
 *  "don't ask", so they become its nearest. */
export function acpInitialMode(mode?: State['mode']): State['mode'] {
  if (mode === 'bypassPermissions') return 'auto';
  return mode && MODES.includes(mode) ? mode : 'default';
}
const modeOf = (id: string): State['mode'] => (Object.entries(MODE_IDS).find(([, v]) => v === id)?.[0] as State['mode']) ?? 'default';
/** Commands this engine answers itself, listed in the / menu ahead of agy's own. */
const OWN_COMMANDS: State['commands'] = [{ name: 'compact', description: 'Clear conversation history but keep a summary in context', argumentHint: '', builtin: true }];
/** What a conversation is asked for when agy has no /compact of its own. */
const SUMMARY_ASK = `Write a handoff summary of this conversation, so that someone who has not read it can carry on the work. Without tools and without changing anything. Under short headings: the goal, decisions made and why, what is done, the files that changed, what is left, and anything the user asked to be kept in mind. Be concise and concrete (paths, names, commands). Only the summary.`;
const NOT_HERE = (what: string) => `${what} is not available in an Antigravity session yet.`;
/** A plan limit, as the agents word it ('You've hit your usage limit', 'quota exceeded', 'rate limit reached'). */
export const LIMIT_RE = /usage limit|quota|rate.?limit|limit (?:reached|exceeded)|resource.?exhausted/i;
const SHELL_CAP = 30_000;
// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07/g;
const cap = (t: string) => (t.length > SHELL_CAP ? `${t.slice(0, SHELL_CAP)}\n... (${t.length - SHELL_CAP} more characters cut)` : t);

/** agy writes some paths as '/C:/x/y': back to 'C:\x\y' on Windows. */
export function winPath(p: string): string {
  if (process.platform !== 'win32') return p;
  return p.replace(/^\/([A-Za-z]:)/, '$1').replace(/\//g, '\\');
}

/** Old and new text as one hunk with up to 3 lines of context (common lines at both ends trimmed). */
export function textHunks(oldText: string, newText: string): Hunk[] {
  const a = oldText.replace(/\r/g, '').replace(/\n$/, '').split('\n');
  const b = newText.replace(/\r/g, '').replace(/\n$/, '').split('\n');
  if (!oldText) return [{ oldStart: 0, newStart: 1, lines: b.map((l) => `+${l}`) }];
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let e = 0;
  while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
  if (s === a.length && s === b.length) return [];
  const pre = Math.max(0, s - 3);
  const lines = [...a.slice(pre, s).map((l) => ` ${l}`), ...a.slice(s, a.length - e).map((l) => `-${l}`), ...b.slice(s, b.length - e).map((l) => `+${l}`), ...a.slice(a.length - e, Math.min(a.length, a.length - e + 3)).map((l) => ` ${l}`)];
  return [{ oldStart: pre + 1, newStart: pre + 1, lines }];
}

type AcpToolCall = {
  toolCallId: string;
  name?: string;
  title?: string;
  kind?: string;
  status?: string;
  args?: Record<string, unknown>;
  rawInput?: Record<string, unknown>;
  rawOutput?: { output?: string; exit_code?: number; error?: string };
  locations?: { path: string }[];
  content?: ({ type: 'content'; content?: { type: string; text?: string } } | { type: 'diff'; path: string; oldText?: string | null; newText?: string } | { type: string })[];
};

/** An ACP tool call as the app's tool name and input (so rows read like Claude Code's). */
export function asTool(t: AcpToolCall): { name: string; input: Record<string, unknown> } {
  const a = { ...(t.rawInput ?? {}), ...(t.args ?? {}) } as Record<string, unknown>;
  const str = (...keys: string[]) => {
    for (const k of keys) if (typeof a[k] === 'string' && a[k]) return a[k] as string;
    return '';
  };
  const path = winPath(str('Path', 'AbsolutePath', 'TargetFile', 'path', 'file_path') || t.locations?.[0]?.path || '');
  const name = t.name ?? '';
  if (name === 'call_mcp_tool') return { name: `mcp__${str('ServerName')}__${str('ToolName')}`, input: (a.Arguments as Record<string, unknown>) ?? {} };
  if (name.startsWith('mcp_') || name.includes('__')) return { name: name.startsWith('mcp__') ? name : `mcp__${name.replace(/^mcp_/, '').replace(/_/, '__')}`, input: a };
  switch (t.kind) {
    case 'execute':
      return { name: 'Bash', input: { command: str('CommandLine', 'command') || t.title || '' } };
    case 'read':
      return { name: 'Read', input: { file_path: path } };
    case 'edit':
      if (/write|create/i.test(name)) return { name: 'Write', input: { file_path: path, content: str('CodeContent', 'content') } };
      return { name: 'Edit', input: { file_path: path, old_string: str('Target', 'old_string'), new_string: str('Replacement', 'new_string') } };
    case 'delete':
      return { name: 'Bash', input: { command: `delete ${path}` } };
    case 'search':
      return { name: 'Grep', input: { pattern: str('Query', 'Pattern', 'query', 'pattern') || t.title || '', path } };
    case 'fetch':
      return /search/i.test(name) ? { name: 'WebSearch', input: { query: str('query', 'Query') || t.title || '' } } : { name: 'WebFetch', input: { url: str('Url', 'url') || t.title || '' } };
  }
  return { name: name || t.title || 'Tool', input: a };
}

/** A message as sent, as the user typed it: without the briefing, the walkthrough step tag and the app's context. */
export const shownText = (t: string) =>
  shownCall(t
    .replace(/^<project-briefing>[\s\S]*?<\/project-briefing>\s*/, '')
    .replace(/^<earlier-conversation>[\s\S]*?<\/earlier-conversation>\s*/, '')
    .replace(/^<walkthrough-step[^>]*\/>\n/, '')
    .replace(/\s*<app-context>[\s\S]*?<\/app-context>\s*$/, ''));

type Live = { call: ToolCall; started: number; acp: AcpToolCall };


export class AcpEngine implements Engine {
  readonly kind = 'antigravity' as const;
  readonly capabilities = CAPS;
  state: State;
  private listeners = new Set<() => void>();
  private srv?: AppServer;
  private ready?: Promise<void>;
  private sid?: string;
  private turnStarted = 0;
  /** Bumped when a turn starts and when it ends: whether the one an await belongs to is still on. */
  private turnSeq = 0;
  private own = new OwnTurn();
  get ownAt() {
    return this.own.place;
  }
  private nextEntryId = 1;
  private nextPromptId = 1;
  private prompts: Pending[] = [];
  private live = new Map<string, Live>();
  /** The reply chunks are going into, by agy's messageId. */
  private msg?: { id: string; entry: Extract<Entry, { kind: 'assistant' }> };
  /** The thought now streaming, for state.thinkingPreview. */
  private think = { id: '', text: '' };
  /** Thinking whose reply has not come yet. */
  private thought = new ThoughtAcc();
  /** Drafts the user edited since the agent last saw them. */
  private drafts = new DraftEdits();
  private auto = new AutoContinue({
    state: () => this.state,
    resetsAt: () => this.limitResetsAt(),
    say: (text) => void this.push({ kind: 'info', at: new Date(), text }),
    emit: () => this.emit(),
    send: (text) => void this.send(text, { auto: true }),
  });
  private tell: string[] = [];
  private disposed = false;
  private waitSince?: number;
  private bridge?: Promise<Bridge | undefined>;
  private shells = new Set<ChildProcess>();
  private shellContext: string[] = [];
  /** session/load is replaying the conversation: updates build history, not a live turn. */
  private replaying = false;
  /** The replayed user message chunks are going into, as sent (shownText makes what shows). */
  private userRaw?: { entry: Entry; raw: string };
  /** The briefing still has to go ahead of the first message of this conversation. */
  private briefPending = true;
  /** The conversation before a rewind or fork point, for the next new conversation to start from. */
  private seed?: string;
  /** The agent the seed's conversation was held with (Continue on...). */
  private seedFrom?: string;
  private seedWork?: string;
  private cp?: FileCheckpoints;
  /** agy's own commands (available_commands_update), without the shared playbooks. */
  private native: State['commands'] = [];
  /** The conversation this session moved on from (a rewind, a fork, a compaction): what it still sends is not ours. */
  private left?: string;
  /** The next message starts a new conversation (from `seed`); state.sessionId names the old one until then, so an app
   *  restart in between loses nothing. */
  private startNew = false;
  /** ensureSession() is loading the conversation again after a restart: its history is already here. */
  private reloading = false;
  /** The mode is one the app or you chose, not agy's own. */
  private modeSet: boolean;
  /** agy's mode when its session was made or loaded. */
  private agyMode?: string;
  /** A /compact now running. */
  private compaction?: AbortController;
  /** agy said, while its own /compact ran, that the context is smaller than `from`. */
  private shrink?: { from: number; seen: boolean };


  constructor(
    readonly cwd: string,
    private opts: AcpOptions = {},
  ) {
    const mode = acpInitialMode(opts.mode);
    this.modeSet = opts.mode !== undefined;
    this.cp = opts.checkpoints ? new FileCheckpoints(cwd, opts.checkpoints) : undefined;
    this.state = {
      entries: [],
      busy: false,
      turnTokens: 0,
      totalTokens: 0,
      ctxTokens: 0,
      ctxMax: 1_048_576,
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
      model: 'Antigravity',
      modelChoice: 'default',
      effort: 'default',
      // agy 1.6's thinking levels and default until its session says (tookOptions()).
      effortLevels: AGY_LEVELS,
      settingsEffort: 'high',
      mode,
      limits: {},
      commands: [],
      addDirs: [],
      canBypass: false,
      mcp: [],
      warnings: [],
      engine: 'antigravity',
      lacks: LACKS,
    };
    void this.refreshMcp();
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };

  private emit() {
    if (this.replaying) return;
    this.state = { ...this.state };
    for (const fn of this.listeners) fn();
  }

  private push<T extends Entry>(e: T): T {
    e.id = this.nextEntryId++;
    this.state.entries.push(e);
    if (e.kind === 'error' && this.state.busy) this.state.turnError = true;
    return e;
  }

  // ---------------------------------------------------------------- the process

  private start(): Promise<void> {
    if (this.ready) return this.ready;
    const s = new AppServer({ exe: findAgy(), args: ['acp'], name: 'Antigravity', missing: AGY_MISSING });
    this.srv = s;
    // QUILL_ACP_LOG=<file>: every update as a line, for working out what agy sends.
    const log = process.env.QUILL_ACP_LOG;
    s.onNotify = (m, p) => {
      if (log) appendFileSync(log, `${JSON.stringify({ m, p })}\n`);
      if (m === 'session/update' && !(this.left && p?.sessionId === this.left)) this.onUpdate(p?.update ?? {}, p?.sessionId);
    };
    s.onRequest = (m, p) => this.onRequest(m, p);
    s.onExit = (why) => {
      if (this.srv !== s) return;
      this.srv = undefined;
      this.ready = undefined;
      this.sid = undefined; // a new process loads the conversation again (ensureSession)
      this.own.leave(this.state.queue, 'failed');
      this.clearPrompts();
      if (this.state.busy) this.endTurn('failed', why);
      else if (!this.disposed) {
        this.push({ kind: 'error', at: new Date(), text: why });
        this.emit();
      }
    };
    this.ready = (async () => {
      await s.request('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: { name: 'preamp', title: APP_NAME, version: '1' } });
      const pid = (s as unknown as { proc?: { pid?: number } }).proc?.pid;
      if (pid) this.opts.onProcess?.(pid);
    })();
    this.ready.catch(() => {});
    return this.ready;
  }

  private toolsUrl(): Promise<string | undefined> {
    const make = this.opts.tools;
    if (!make) return Promise.resolve(undefined);
    this.bridge ??= serveMcp(() => make((step, place) => this.showStep(step, place)).instance as McpLike).catch(() => undefined);
    return this.bridge.then((b) => b?.url);
  }

  /** session/new's (load's) MCP servers: the app's tools over http, named as for Claude. */
  private async mcpServers(): Promise<unknown[]> {
    const url = await this.toolsUrl();
    return url ? [{ type: 'http', name: WALK_SERVER, url, headers: [] }] : [];
  }

  /** What session/new and session/load answer: the models and modes. */
  private took(r: any) {
    this.tookOptions(r?.configOptions);
    const models: { modelId: string; name: string; description?: string }[] = r?.models?.availableModels ?? [];
    if (models.length) this.state.models = models.map((m) => ({ value: m.modelId, label: m.name || m.modelId, description: m.description ?? '', effort: !!this.levels.length, levels: this.levels }));
    const cur = r?.models?.currentModelId;
    if (cur) this.state.model = models.find((m) => m.modelId === cur)?.name ?? cur;
    this.agyMode = r?.modes?.currentModeId;
    // No mode chosen here: show the one agy is in.
    if (!this.modeSet && this.state.mode === 'default' && this.agyMode) this.state.mode = modeOf(this.agyMode);
  }
  /** agy's session into this one's mode, when it is in another. */
  private async applyMode(sid: string) {
    const id = MODE_IDS[this.state.mode] ?? 'default';
    if ((this.agyMode ?? 'default') !== id) await this.srv!.request('session/set_mode', { sessionId: sid, modeId: id }).catch(() => {});
  }

  /** agy's thinking levels (session/new's configOptions, config_option_update). */
  private levels: string[] = AGY_LEVELS;
  private defaultLevel?: string;
  private tookOptions(opts: { id: string; currentValue?: string; options?: { value: string }[] }[] | undefined) {
    const t = opts?.find((o) => o.id === THOUGHT);
    if (!t?.options?.length) return;
    this.levels = t.options.map((o) => o.value);
    this.state.effortLevels = this.levels;
    // The first level agy names (session/new, before the app sets one) is its default.
    if (!this.defaultLevel && t.currentValue) this.defaultLevel = this.state.settingsEffort = t.currentValue;
    for (const m of this.state.models ?? []) (m.effort = true), (m.levels = this.levels);
  }
  /** Your effort, if you picked one, on agy's conversation. */
  private applyEffort(sid: string) {
    if (this.state.effort !== 'default' && this.levels.includes(this.state.effort))
      void this.srv?.request('session/set_config_option', { sessionId: sid, configId: THOUGHT, value: this.state.effort }).catch(() => {});
  }

  /** The conversation: a new one, or (after the process restarted) the one this session had, loaded again. */
  private async ensureSession(): Promise<string> {
    await this.start();
    if (this.sid) return this.sid;
    const mcpServers = await this.mcpServers();
    const had = this.startNew ? undefined : this.state.sessionId;
    if (had) {
      this.replaying = this.reloading = true;
      try {
        this.took(await this.srv!.request('session/load', { sessionId: had, cwd: this.cwd, mcpServers }));
      } finally {
        this.replaying = this.reloading = false;
      }
      this.sid = had;
    } else {
      const r = await this.srv!.request('session/new', { cwd: this.cwd, mcpServers });
      this.startNew = false;
      this.sid = r.sessionId as string;
      this.state.sessionId = this.sid;
      this.briefPending = true;
      this.took(r);
    }
    const sid = this.sid!;
    this.cp?.bind(sid);
    if (this.state.modelChoice !== 'default') await this.srv!.request('session/set_model', { sessionId: sid, modelId: this.state.modelChoice }).catch(() => {});
    await this.applyMode(sid);
    this.applyEffort(sid);
    return sid;
  }

  // ---------------------------------------------------------------- turns

  async send(text: string, opts: SendOpts = {}): Promise<void> {
    const t = text.trim();
    if (!t && !opts.images?.length) return;
    if (opts.turn) {
      await this.own.send(t, opts.turn, this.state.queue, this.state.busy || !!this.prompts.length, () => this.send(t));
      return this.emit();
    }
    if (this.opts.noClaude) {
      this.push({ kind: 'user', at: new Date(), text: t });
      this.push({ kind: 'info', at: new Date(), text: `${this.opts.noClaude}: Antigravity not started`, tone: 'notice' });
      return this.emit();
    }
    if (!opts.quiet && t.startsWith('/') && this.local(t)) return;
    this.auto.cancel(true); // a new prompt replaces the automatic continue
    if (this.state.busy) {
      // ACP has no steering: everything typed meanwhile waits for the turn to end.
      this.state.queue.push(t);
      return this.emit();
    }
    const images = opts.images ?? [];
    const thumbs = images.map((i) => i.thumb).filter((x): x is string => !!x);
    if (this.prompts.length) this.clearPrompts(); // a plan box left open: this message is the answer
    const expanded = opts.quiet ? undefined : walkthroughPrompt(t) ?? sharedPrompt(t, this.native, this.opts.playbooks?.() ?? []);
    const ctx = walkContext(this.state.walkthrough);
    const tag = ctx && !t.startsWith('/') && !opts.auto && !opts.quiet;
    const body = expanded ?? (tag ? `${ctx}\n${t}` : t);
    const entry: Entry | undefined = opts.quiet ? undefined : this.push({ kind: 'user', at: new Date(), text: t, ...(thumbs.length ? { images: thumbs } : {}) });
    const turn = ++this.turnSeq;
    this.own.start(t);
    this.state.lastPrompt = t;
    this.state.suggestion = undefined;
    this.state.busy = true;
    this.state.startedAt = Date.now();
    this.state.turnError = undefined;
    this.state.turnTokens = 0;
    this.state.thoughtMs = undefined;
    this.turnStarted = Date.now();
    this.msg = undefined;
    this.dropThinking();
    this.emit();
    let sid: string;
    try {
      if (entry?.id !== undefined) { const k = keyOfEntry(this.state.entries, entry.id); if (k) await this.cp?.snapshot(k); }
      sid = await this.ensureSession();
    } catch (e) {
      if (turn !== this.turnSeq) return;
      return this.endTurn('failed', (e as Error).message);
    }
    if (turn !== this.turnSeq) return; // stopped before it reached agy
    // A slash command goes first and alone, as typed: agy expands its own commands from the text.
    const brief = this.briefPending && !body.startsWith('/') ? this.opts.systemAppend?.() : undefined;
    this.briefPending = false;
    const extra = [this.opts.planReview && this.state.mode === 'plan' && !body.startsWith('/') && !this.own.running ? PLAN_ASK : '', this.opts.promptContext?.(t), opts.quiet || t.startsWith('/') ? '' : this.drafts.take((id) => draftIn(this.state.entries, id)), ...this.shellContext.splice(0), ...this.tell.splice(0)].filter(Boolean).join('\n\n');
    const seed = this.seed && !body.startsWith('/') ? this.seed : undefined;
    const seedFrom = this.seedFrom;
    const seedWork = this.seedWork;
    if (seed) (this.seed = undefined), (this.seedFrom = undefined), (this.seedWork = undefined);
    const earlier = seed ? carriedText(seed, seedFrom, seedWork) : '';
    const full = [brief ? `<project-briefing>\n${brief}\n</project-briefing>` : '', earlier, body, extra ? `<app-context>\n${extra}\n</app-context>` : ''].filter(Boolean).join('\n\n');
    const prompt = [...(full ? [{ type: 'text', text: full }] : []), ...images.map((i) => ({ type: 'image', mimeType: i.mediaType, data: i.data }))];
    this.srv!.request('session/prompt', { sessionId: sid, prompt }).then(
      (r: any) => {
        if (turn !== this.turnSeq) return;
        const u = r?.usage;
        if (typeof u?.totalTokens === 'number') this.state.totalTokens += u.totalTokens;
        if (typeof u?.outputTokens === 'number') this.state.turnTokens = u.outputTokens;
        const why = r?.stopReason;
        // max_tokens and max_turn_requests cut a turn short too: no whole note.
        this.endTurn(why === 'cancelled' ? 'interrupted' : why === 'refusal' ? 'failed' : 'completed', why === 'refusal' ? 'The model refused this request.' : undefined, why === 'end_turn');
      },
      (e: Error) => void (turn === this.turnSeq && this.endTurn('failed', e.message)),
    );
  }

  /** Slash commands this engine answers itself; true when handled. */
  private local(t: string): boolean {
    const m = t.match(/^(\S+)\s*([\s\S]*)$/);
    const cmd = (m?.[1] ?? '').toLowerCase();
    const arg = m?.[2]?.trim() || undefined;
    const say = (text: string) => {
      this.push({ kind: 'info', at: new Date(), text });
      this.emit();
      return true;
    };
    switch (cmd) {
      case '/clear':
      case '/reset':
      case '/new':
        if (this.state.busy) return false;
        this.reset();
        return true;
      case '/model':
        if (!arg) return say(`Model: ${this.state.model} · /model <model id> | default`);
        this.setModel(arg);
        return say(arg === 'default' ? "Set model to Default (Antigravity's default)" : `Set model to ${this.state.models?.find((x) => x.value === arg)?.label ?? arg}`);
      case '/effort': {
        const e = (arg ?? '').toLowerCase();
        const valid = [...this.levels, 'default', 'auto'];
        if (e && valid.includes(e)) {
          this.setEffort((e === 'auto' ? 'default' : e) as State['effort']);
          return say(e === 'default' || e === 'auto' ? "Set thinking level to Antigravity's default" : `Set thinking level to ${e}`);
        }
        return say(e ? `Invalid thinking level: ${e}. Valid options: ${valid.join(', ')}` : `Current thinking level: ${this.state.effort === 'default' ? `default (${this.defaultLevel ?? 'Antigravity decides'})` : this.state.effort}`);
      }
      case '/compact':
        if (this.state.busy) return false; // queued: runs when the turn ends
        if (!this.state.sessionId || this.startNew || !this.state.entries.some((e) => e.kind === 'user')) return say('Nothing to compact yet.');
        void this.compact(t);
        return true;
      case '/fast':
        return say('/fast is not available in an Antigravity session: pick a faster model with /model.');
    }
    return false;
  }


  /**
   * /compact. agy has one of its own that rewrites the conversation in place (seen in 1.6.3, over ACP): that is what
   * runs. An agy without it is asked for a summary on a read-only copy instead (else the transcript's text serves), and
   * the next message starts a new conversation from that. The chat here stays either way.
   */
  private async compact(cmd: string) {
    const job = (this.compaction = new AbortController());
    this.push({ kind: 'cmd', at: new Date(), text: 'Compacting conversation…', cmd });
    this.turnSeq++;
    const own = this.own.start(cmd);
    const shrink: NonNullable<AcpEngine['shrink']> = (this.shrink = { from: this.state.ctxTokens, seen: false });
    this.state.busy = this.state.compacting = true;
    this.state.startedAt = this.turnStarted = Date.now();
    this.state.turnError = undefined;
    this.state.turnTokens = 0;
    this.emit();
    let how: 'done' | 'cancelled' | 'failed' | 'none' = 'none';
    let why = '';
    try {
      const sid = await this.ensureSession();
      await this.commandsKnown();
      if (job.signal.aborted) how = 'cancelled';
      else if (this.native.some((c) => c.name === 'compact')) {
        const r: any = await this.srv!.request('session/prompt', { sessionId: sid, prompt: [{ type: 'text', text: cmd }] });
        how = r?.stopReason === 'cancelled' ? 'cancelled' : r?.stopReason === 'refusal' ? 'failed' : 'done';
        why = 'the model refused';
      }
    } catch (e) {
      // The conversation is as it was: say so, rather than swap it for a shorter one behind a limit or a lost connection.
      how = job.signal.aborted ? 'cancelled' : 'failed';
      why = (e as Error).message;
    }
    if (how === 'none' && this.compaction === job) {
      const focus = cmd.replace(/^\S+\s*/, '');
      const r = await this.askCopy(focus ? `${SUMMARY_ASK}\n\n${focus}` : SUMMARY_ASK, job.signal);
      if (job.signal.aborted) how = 'cancelled';
      else if (this.compaction === job) {
        this.seed = r.text ? `Summary of the conversation so far:\n\n${r.text}` : transcriptText(this.state.entries);
        this.seedFrom = undefined;
        this.seedWork = workSoFar(this.state.touched.map((p) => relPath(p, this.cwd).replace(/\\/g, '/')));
        this.left = this.sid;
        this.sid = undefined;
        this.startNew = this.briefPending = true;
        shrink.seen = true; // the app replaces the conversation itself
        how = 'done';
      }
    }
    if (this.compaction !== job || this.disposed) return; // the process ended meanwhile, and endTurn() said so
    this.compaction = undefined;
    if (own && job.signal.aborted) how = 'cancelled'; // agy can end it as a finished turn all the same
    this.closeMsg();
    this.dropThinking();
    this.turnSeq++;
    this.shrink = undefined;
    this.own.compacted = how === 'done' && shrink.seen;
    this.own.end(how === 'done' ? 'ok' : how === 'cancelled' ? 'stopped' : 'failed');
    if (how === 'cancelled') this.own.leave(this.state.queue, 'stopped');
    this.state.busy = this.state.compacting = false;
    this.state.startedAt = undefined;
    if (how === 'cancelled') this.push({ kind: 'info', at: new Date(), text: 'Compaction canceled.', tone: 'notice' });
    else if (how === 'failed') this.push({ kind: 'error', at: new Date(), text: `Error during compaction: ${why}` });
    else if (!own || shrink.seen) {
      this.state.ctxTokens = 0; // agy says the new size with the next turn
      this.push({ kind: 'info', at: new Date(), text: 'Conversation compacted', tone: 'compact' });
    }
    this.emit();
    void this.flush();
  }

  tellClaude(text: string) {
    this.tell.push(text);
  }
  dropNote(text: string): boolean {
    if (!this.state.queue.length || this.own.place === this.state.queue.length - 1) return false;
    this.state.queue[this.state.queue.length - 1] += `\n\n${text}`;
    this.emit();
    return true;
  }
  unqueue(i: number) {
    this.state.queue.splice(i, 1);
    this.own.removed(i);
    this.emit();
  }

  interrupt() {
    if (!this.state.busy) return;
    this.clearPrompts();
    this.compaction?.abort();
    if (this.sid && this.srv) this.srv.notify('session/cancel', { sessionId: this.sid });
    else if (!this.compaction) this.endTurn('interrupted');
  }

  /** Send what queued meanwhile, a slash command by itself; the rest waits when that starts a turn. */
  private async flush() {
    while (!this.disposed && !this.state.busy && this.state.queue.length) {
      const had = this.state.queue.length;
      const next = takeQueued(this.state.queue, this.own.place);
      this.own.taken(had - this.state.queue.length);
      const sent = this.send(next);
      this.own.sent();
      await sent;
    }
  }

  private endTurn(status: 'completed' | 'interrupted' | 'failed', error?: string, whole = false) {
    if (!this.state.busy) return;
    for (const l of this.live.values())
      if (l.call.status === 'running') {
        l.call.status = 'error';
        l.call.cut = true;
      }
    this.live.clear();
    this.closeMsg();
    this.dropThinking();
    this.compaction = undefined;
    this.state.compacting = undefined;
    this.clearPrompts();
    if (status === 'interrupted') this.push({ kind: 'info', at: new Date(), text: 'Interrupted · What should Antigravity do instead?', tone: 'notice' });
    if (status === 'failed') this.push({ kind: 'error', at: new Date(), text: error || 'The turn failed.' });
    const limited = status === 'failed' && !!error && LIMIT_RE.test(error);
    const now = new Date();
    this.push({ kind: 'turn', at: now, text: cliDuration(Date.now() - this.turnStarted), end: now.getTime() });
    this.turnSeq++;
    const ours = !!this.own.running;
    this.own.end(status === 'interrupted' ? 'stopped' : status === 'completed' && whole ? 'ok' : 'failed');
    if (status === 'interrupted') this.own.leave(this.state.queue, 'stopped');
    else if (limited) this.own.leave(this.state.queue, 'failed');
    this.state.busy = false;
    this.state.startedAt = undefined;
    if (status === 'completed' && this.opts.planReview && !ours && !this.disposed) reviewPlan(this);
    this.emit();
    // What queued stays queued behind a limit: it goes once the session carries on.
    if (!limited) void this.flush();
    else if (!this.opts.onLimit?.() && !this.disposed) this.auto.arm();
  }

  // ---------------------------------------------------------------- what agy sends

  /** The open reply is complete: it takes the thinking that led to it; one with nothing in it leaves no row. */
  private closeMsg() {
    const e = this.msg?.entry;
    if (!e) return;
    this.msg = undefined;
    e.streaming = false;
    if (e.text.trim()) Object.assign(e, this.thought.take());
    else this.state.entries = this.state.entries.filter((x) => x !== e);
  }

  /** A reply's chunk: into the open entry when it is the same message, else a new entry. */
  private chunk(id: string, text: string) {
    this.endThought();
    if (this.msg && this.msg.id !== id) this.closeMsg();
    this.msg ??= { id, entry: this.push({ kind: 'assistant', at: new Date(), text: '', streaming: !this.replaying }) };
    this.msg.entry.text += text;
  }

  /** A thought's chunk: the spinner's 'thinking' with one line of it, no row. False when nothing visible changed. */
  private thinkChunk(id: string, text: string): boolean {
    const wrote = !!this.msg;
    this.closeMsg();
    if (this.think.id !== id) this.endThought();
    this.think.id = id;
    this.think.text += text;
    if (this.replaying) return false;
    const line = thoughtPreview(this.think.text) || undefined;
    if (!wrote && this.state.thinkingAt && line === this.state.thinkingPreview) return false;
    if (!this.state.thinkingAt) this.state.thoughtMs = undefined;
    this.state.thinkingAt ??= Date.now();
    this.state.thinkingPreview = line;
    return true;
  }

  /** The thought is complete: it waits for the reply it leads to. */
  private endThought() {
    const { text } = this.think;
    const ms = this.state.thinkingAt ? Date.now() - this.state.thinkingAt : 0;
    if (ms) this.state.thoughtMs = ms;
    this.thought.add(text, ms);
    this.think = { id: '', text: '' };
    this.state.thinkingAt = undefined;
    this.state.thinkingPreview = undefined;
  }

  /** Thinking no reply took: the turn is over, or another begins. */
  private dropThinking() {
    this.endThought();
    this.thought.drop();
  }

  private onUpdate(u: any, sid?: string) {
    const here = !!sid && sid === this.sid; // what counts for the wrap-up is this conversation's own word
    if (this.disposed) return;
    if (this.reloading && /_chunk$|^tool_call|^plan$/.test(String(u.sessionUpdate))) return;
    switch (u.sessionUpdate) {
      case 'user_message_chunk': {
        // Only in a replay (session/load): the user's message, after the turn before it.
        const text = u.content?.type === 'text' ? String(u.content.text ?? '') : '';
        this.closeMsg();
        this.dropThinking();
        const last = this.state.entries[this.state.entries.length - 1];
        if (last?.kind === 'user' && this.userRaw?.entry === last) {
          this.userRaw.raw += text;
          last.text = shownText(this.userRaw.raw);
          break;
        }
        // Replays carry no turn times, so no turn lines between them.
        const entry = this.push({ kind: 'user', at: new Date(), text: shownText(text) });
        this.userRaw = { entry, raw: text };
        break;
      }
      case 'agent_message_chunk':
        if (here && u.content?.type === 'text' && u.content.text?.trim()) this.own.said = true;
        if (u.content?.type === 'text') this.chunk(String(u.messageId ?? 'm'), String(u.content.text ?? ''));
        break;
      case 'agent_thought_chunk':
        if (u.content?.type !== 'text' || !this.thinkChunk(String(u.messageId ?? 't'), String(u.content.text ?? ''))) return;
        break;
      case 'tool_call':
        this.toolStarted(u);
        break;
      case 'tool_call_update':
        this.toolUpdated(u);
        break;
      case 'plan':
        this.state.todos = (u.entries ?? []).map((x: { content: string; status: string }) => ({ content: x.content, status: x.status === 'completed' ? 'completed' : x.status === 'in_progress' ? 'in_progress' : 'pending' }));
        break;
      case 'usage_update':
        if (typeof u.used === 'number') {
          if (here && this.shrink && u.used < this.shrink.from) this.shrink.seen = true;
          this.state.ctxTokens = u.used;
        }
        if (typeof u.size === 'number' && u.size > 0) this.state.ctxMax = u.size;
        if (typeof u._meta?.antigravity?.turnUsage?.outputTokens === 'number') this.state.turnTokens = u._meta.antigravity.turnUsage.outputTokens;
        break;
      case 'session_info_update':
        if (typeof u.title === 'string' && u.title.trim()) this.state.title = u.title.trim();
        break;
      case 'available_commands_update':
        this.native = (u.availableCommands ?? []).map((c: { name: string; description?: string; input?: { hint?: string } }) => ({ name: c.name, description: c.description ?? '', argumentHint: c.input?.hint ?? '' }));
        this.listCommands();
        break;
      case 'current_mode_update':
        // While a conversation is loaded again its old modes are history, not now.
        if (typeof u.currentModeId === 'string' && !this.replaying) this.state.mode = modeOf(u.currentModeId);
        break;
      case 'config_option_update':
        this.tookOptions(u.configOptions);
        break;
      default:
        return;
    }
    this.emit();
  }

  private addCall(c: ToolCall) {
    const last = this.state.entries[this.state.entries.length - 1];
    if (last?.kind === 'tools') last.calls.push(c);
    else this.push({ kind: 'tools', at: new Date(), calls: [c] });
  }

  /** agy reads an MCP tool's schema from its own folder before calling it (as Claude Code's ToolSearch): no row. */
  private hidden = new Set<string>();
  private toolStarted(t: AcpToolCall) {
    if (!t.toolCallId || this.hidden.has(t.toolCallId)) return;
    if (t.kind === 'read' && /[\\/]\.gemini[\\/]antigravity-cli[\\/]mcp[\\/]/i.test(String(t.locations?.[0]?.path ?? t.args?.Path ?? ''))) {
      this.hidden.add(t.toolCallId);
      return;
    }
    if (this.live.has(t.toolCallId)) return this.toolUpdated(t);
    this.endThought();
    this.closeMsg();
    const { name, input } = asTool(t);
    const { label, arg } = cliTool(name, input, this.cwd);
    const call: ToolCall = { id: t.toolCallId, name, summary: arg, at: new Date(), status: 'running', label, arg, fold: foldOf(name, input, this.cwd) };
    if (name === DRAFT_TOOL) call.draft = draftOf(input);
    this.live.set(t.toolCallId, { call, started: Date.now(), acp: { ...t } });
    this.addCall(call);
    if (t.status === 'completed' || t.status === 'failed') this.toolUpdated(t);
  }

  private toolUpdated(u: AcpToolCall) {
    if (this.hidden.has(u.toolCallId)) return;
    const l = this.live.get(u.toolCallId);
    if (!l) return;
    const t: AcpToolCall = { ...l.acp, ...Object.fromEntries(Object.entries(u).filter(([, v]) => v !== undefined && v !== null)) };
    l.acp = t;
    if (t.status !== 'completed' && t.status !== 'failed') return;
    this.live.delete(u.toolCallId);
    const c = l.call;
    const { name, input } = asTool(t);
    const text = (t.content ?? [])
      .map((x) => (x.type === 'content' ? ((x as { content?: { text?: string } }).content?.text ?? '') : ''))
      .filter(Boolean)
      .join('\n');
    const failed = t.status === 'failed' || (typeof t.rawOutput?.exit_code === 'number' && t.rawOutput.exit_code !== 0);
    c.status = failed ? 'error' : 'ok';
    c.ms = this.replaying ? undefined : Date.now() - l.started;
    // The call's input can come in only with a later update.
    if (name === DRAFT_TOOL) Object.assign(c, { draft: draftOf(input), arg: cliTool(name, input, this.cwd).arg });
    if (name === 'Bash') {
      const out = String(t.rawOutput?.output ?? text).replace(/^Command exited with code -?\d+\.\s*(Command output:\s*)?/, '').replace(/\r\n/g, '\n');
      c.result = failed && out.trim() ? toolResult('Bash', input, undefined, out, true, this.cwd) : toolResult('Bash', input, { stdout: out }, out, false, this.cwd);
    } else if (name === 'Edit' || name === 'Write') {
      const diffs = (t.content ?? []).filter((x): x is { type: 'diff'; path: string; oldText?: string | null; newText?: string } => x.type === 'diff');
      const hunks = diffs.flatMap((d) => textHunks(d.oldText ?? '', d.newText ?? ''));
      const created = diffs.length > 0 && diffs.every((d) => !d.oldText);
      const path = String(input.file_path ?? '');
      if (failed) c.result = toolResult(name, input, undefined, text || t.rawOutput?.error || 'Failed', true, this.cwd);
      else if (created && diffs[0]) {
        const body = (diffs[0].newText ?? '').replace(/\n$/, '').split('\n');
        c.result = { summary: `Wrote ${body.length} ${body.length === 1 ? 'line' : 'lines'} to ${relPath(path, this.cwd)}`, body: body.slice(0, 10), total: body.length };
      } else c.result = hunks.length ? { summary: editSummary(hunks), hunks } : { summary: 'Done' };
      if (!failed)
        for (const d of diffs.length ? diffs : [{ path }]) {
          const p = winPath(d.path);
          if (!p) continue;
          if (!this.state.touched.includes(p)) this.state.touched.push(p);
          this.state.paths.push(p);
          if (!this.replaying) this.cp?.edited(p);
        }
      if (!failed && !this.replaying && path) this.state.lastEdit = { seq: (this.state.lastEdit?.seq ?? 0) + 1, file: path, at: Date.now(), hunks, created };
    } else c.result = toolResult(name, input, undefined, text || (failed ? t.rawOutput?.error || 'Failed' : ''), failed, this.cwd);
    if (name === 'Read' && !failed && input.file_path) this.state.paths.push(String(input.file_path));
  }

  // ---------------------------------------------------------------- permissions

  private syncPrompts() {
    if (this.prompts[0] && this.waitSince === undefined) this.waitSince = Date.now();
    else if (!this.prompts[0] && this.waitSince !== undefined) {
      this.state.waitMs += Date.now() - this.waitSince;
      this.waitSince = undefined;
    }
    this.state.pending = this.prompts[0];
    this.state.waiting = Math.max(0, this.prompts.length - 1);
    this.state.queued = this.prompts.slice(1, 9);
    // As in CodexEngine: a box with no turn running.
    if (!this.prompts.length && !this.state.busy && this.own.place !== undefined) setImmediate(() => !this.prompts.length && void this.flush());
  }

  private clearPrompts() {
    for (const p of [...this.prompts]) p.respond({ behavior: 'deny', interrupt: true, message: 'cancel' });
    this.prompts = [];
    this.syncPrompts();
  }

  private onRequest(method: string, p: any): unknown {
    if (method !== 'session/request_permission') throw new Error(`${method} is not offered by this client`);
    const t: AcpToolCall = p.toolCall ?? {};
    const options: { optionId: string; kind: string }[] = p.options ?? [];
    const pick = (...kinds: string[]) => {
      for (const k of kinds) {
        const o = options.find((x) => x.kind === k);
        if (o) return { outcome: { outcome: 'selected', optionId: o.optionId } };
      }
      return { outcome: { outcome: 'cancelled' } };
    };
    // The app's own tools (display, servers, project tools...): they ask the user themselves where it matters.
    if (t.name === 'call_mcp_tool' && (t.args?.ServerName ?? t.rawInput?.ServerName) === WALK_SERVER) return pick('allow_once', 'allow_always');
    // The row it is about (agy sends the call first), else one made from the request.
    if (t.toolCallId && !this.live.has(t.toolCallId)) this.toolStarted({ ...t, status: 'pending' });
    const { name, input } = asTool(t);
    const tool = name === 'Edit' ? 'MultiEdit' : name;
    const boxInput = name === 'Edit' ? { file_path: input.file_path, edits: [{ old_string: input.old_string ?? '', new_string: input.new_string ?? '' }] } : input;
    const summary = cliTool(name, input, this.cwd).arg;
    // The box's option 2: edits switch the mode, as in Claude; anything else only when agy offers to remember it.
    const suggestions: Pending['suggestions'] =
      EDIT.has(tool) || tool === 'Write'
        ? [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }]
        : options.some((o) => o.kind === 'allow_always')
          ? [{ type: 'addRules', rules: [{ toolName: tool }], behavior: 'allow', destination: 'session' }]
          : undefined;
    return new Promise((resolve) => {
      const id = this.nextPromptId++;
      let done = false;
      const box: Pending = {
        id,
        tool,
        summary,
        input: boxInput,
        suggestions,
        toolUseId: t.toolCallId,
        since: Date.now(),
        respond: (d) => {
          if (done) return;
          done = true;
          this.prompts = this.prompts.filter((x) => x !== box);
          this.syncPrompts();
          this.emit();
          // The mode covers what comes next, so this one needs no lasting rule.
          if (d.behavior === 'allow' && d.mode) this.setPermissionMode(d.mode);
          if (d.behavior === 'allow') return resolve(d.always && !d.mode ? pick('allow_always', 'allow_once') : pick('allow_once', 'allow_always'));
          if (d.behavior !== 'deny' || d.interrupt) return resolve({ outcome: { outcome: 'cancelled' } });
          if (d.message && d.typed) this.tell.push(`I declined that: ${d.message}`);
          const live = t.toolCallId ? this.live.get(t.toolCallId) : undefined;
          if (live) live.call.rejected = true;
          resolve(pick('reject_once', 'reject_always'));
        },
        answer: (c) => box.respond(c === 'deny' ? { behavior: 'deny', user: true } : { behavior: 'allow', always: c === 'always', user: true }),
      };
      this.prompts.push(box);
      this.syncPrompts();
      this.emit();
    });
  }

  respond(id: number, d: Decision) {
    const p = this.prompts.find((x) => x.id === id);
    if (!p) return;
    p.respond(d);
    if (d.behavior === 'allow' && d.note?.trim()) void this.send(d.note.trim());
  }

  // ---------------------------------------------------------------- resume

  async load(sessionId: string, _when?: number, plan?: ResumePlan & { detached?: boolean }, _follow?: unknown, inheritedTitle?: string): Promise<void> {
    if (this.opts.noClaude) return;
    this.own.forget(this.state.queue);
    this.state.loading = { sessionId, since: Date.now() };
    this.emit();
    this.left = undefined;
    this.startNew = false;
    this.seed = this.seedFrom = this.seedWork = undefined;
    try {
      await this.start();
      this.state.entries = [];
      this.replaying = true;
      try {
        this.took(await this.srv!.request('session/load', { sessionId, cwd: this.cwd, mcpServers: await this.mcpServers() }));
      } finally {
        this.replaying = false;
        this.closeMsg();
        this.dropThinking();
        this.userRaw = undefined;
        this.state.entries = this.state.entries.filter((e) => e.kind !== 'user' || e.text.trim());
      }
      if (plan?.fork) return await this.forkLoaded(sessionId);
      this.sid = sessionId;
      this.state.sessionId = sessionId;
      this.state.inheritedTitle = inheritedTitle;
      this.cp?.bind(sessionId);
      this.briefPending = false;
      for (const l of this.live.values()) l.call.status = l.call.status === 'running' ? 'ok' : l.call.status;
      this.live.clear();
      await this.applyMode(sessionId);
      this.applyEffort(sessionId);
      this.push({ kind: 'info', at: new Date(), text: 'Resumed conversation', tone: 'notice' });
    } catch (e) {
      this.push({ kind: 'error', at: new Date(), text: `Could not open the Antigravity conversation: ${(e as Error).message}` });
    } finally {
      this.state.loading = undefined;
      this.emit();
    }
  }

  /** The conversation just loaded, as a copy that goes its own way (Home's Fork): agy copies it whole (session/fork), and
   *  the original stays as it is. An agy that will not: a new conversation that gets it as text. */
  private async forkLoaded(from: string) {
    for (const l of this.live.values()) l.call.status = l.call.status === 'running' ? 'ok' : l.call.status;
    this.live.clear();
    this.left = from;
    const name = this.state.title;
    const r: any = await this.srv!.request('session/fork', { sessionId: from, cwd: this.cwd, mcpServers: await this.mcpServers() }).catch(() => undefined);
    void this.srv?.request('session/close', { sessionId: from }).catch(() => {});
    if (!r?.sessionId) return this.forkFrom({ sessionId: from, cwd: this.cwd, name }, this.state.entries);
    this.took(r);
    this.sid = this.state.sessionId = r.sessionId as string;
    this.cp?.bind(this.sid);
    this.briefPending = false;
    await this.applyMode(this.sid);
    this.applyEffort(this.sid);
    this.push({ kind: 'info', at: new Date(), text: name ? `Forked from ${name}` : 'Forked from another session' });
  }

  /** Antigravity's saved conversations in this folder, newest first (session/list), for /resume. */
  async listThreads(): Promise<AcpThread[]> {
    if (this.opts.noClaude) return [];
    try {
      await this.start();
      const out: AcpThread[] = [];
      let cursor: string | undefined;
      for (let i = 0; i < 10; i++) {
        const r = await this.srv!.request<{ sessions?: { sessionId: string; cwd?: string; title?: string | null; updatedAt?: string | null }[]; nextCursor?: string | null }>('session/list', { cwd: this.cwd, ...(cursor ? { cursor } : {}) });
        for (const s of r.sessions ?? []) out.push({ id: s.sessionId, title: (s.title || '(no title)').replace(/\s+/g, ' ').slice(0, 200), modified: s.updatedAt ? Date.parse(s.updatedAt) || 0 : 0, cwd: s.cwd });
        cursor = r.nextCursor ?? undefined;
        if (!cursor) break;
      }
      return out.sort((a, b) => b.modified - a.modified);
    } catch {
      return [];
    }
  }

  resets = 0;
  reset() {
    this.resets++;
    this.own.forget(this.state.queue);
    this.interrupt();
    this.clearPrompts();
    this.auto.cancel(true);
    this.dropThinking();
    this.drafts.clear();
    this.seed = this.seedFrom = this.seedWork = undefined;
    this.startNew = false;
    this.left = this.sid;
    this.sid = undefined;
    this.briefPending = true;
    this.state.sessionId = undefined;
    this.state.inheritedTitle = undefined;
    this.state.title = undefined;
    this.state.entries = [];
    this.state.todos = [];
    this.state.touched = [];
    this.state.ctxTokens = 0;
    this.state.walkthrough = undefined;
    this.emit();
  }

  /** Continue another agent's conversation (Continue on...): shown here, carried as text with the first message. */
  carryFrom(source: { name: string; agent: string; work?: string }, entries: Entry[]) {
    this.state.entries = entries.map((x) => ({ ...x }));
    this.nextEntryId = Math.max(0, ...entries.map((x) => x.id ?? 0)) + 1;
    this.seed = transcriptText(entries) || undefined;
    this.seedFrom = source.agent;
    this.seedWork = source.work;
    this.push({ kind: 'info', at: new Date(), text: `Continued from ${source.name} (${source.agent}). The conversation so far goes to Antigravity with your next message.` });
    this.emit();
  }

  /** Start this (new) session from another's conversation up to a message: a new conversation that gets the part
   *  before it as context with its first message (ACP cannot cut one). Files are untouched. */
  async forkFrom(source: { sessionId: string; forkPoint?: string; cwd: string; name?: string }, entries: Entry[]) {
    this.state.entries = entries.map((x) => ({ ...x }));
    this.nextEntryId = Math.max(0, ...entries.map((x) => x.id ?? 0)) + 1;
    this.seed = transcriptText(entries) || undefined;
    this.push({ kind: 'info', at: new Date(), text: `${source.name ? `Forked from ${source.name}` : 'Forked from another session'}. Antigravity starts a new conversation with the part before here as context.` });
    this.emit();
  }

  /** Cut the chat back to just before a message: the next message starts a new conversation that gets the part
   *  before it as context. Files stay (Esc Esc offers restoring them). Returns the message's text. */
  rewindChat(entryId: number): string | undefined {
    const i = this.state.entries.findIndex((x) => x.id === entryId);
    const e = this.state.entries[i];
    if (i < 0 || !e || e.kind !== 'user' || this.state.busy) return undefined;
    const before = this.state.entries.slice(0, i);
    this.seed = transcriptText(before) || undefined;
    this.auto.cancel(true);
    this.startNew = false;
    this.left = this.sid;
    this.sid = undefined;
    this.state.sessionId = undefined;
    this.briefPending = true;
    this.state.entries = before;
    this.own.forget(this.state.queue);
    this.state.queue = [];
    this.push({ kind: 'info', at: new Date(), text: 'Rewound the chat to here. Antigravity continues in a new conversation that starts with the part before here as context.' });
    this.emit();
    return e.text;
  }

  /** Files the agent edited since a message, back as they were then (the app's checkpoints). */
  async rewindFiles(entryId: number, dryRun: boolean) {
    if (this.state.busy) return { ok: false, error: 'Wait for the turn to finish (or interrupt it) first.' };
    if (!this.cp) return { ok: false, error: NOT_HERE('Restoring files') };
    const e = this.state.entries.find((x) => x.id === entryId);
    const key = keyOfEntry(this.state.entries, entryId);
    const r = key ? await this.cp.restore(key, dryRun) : { ok: false, error: 'That message has no checkpoint.' };
    if (r.ok && !dryRun && e?.kind === 'user') {
      const n = r.files?.length ?? 0;
      this.push({ kind: 'info', at: new Date(), text: `Restored ${n} ${n === 1 ? 'file' : 'files'} to before "${e.text.replace(/\s+/g, ' ').slice(0, 30)}"` });
      this.emit();
    }
    return r;
  }
  pendingPlan(): ResumePlan | undefined {
    return this.state.sessionId ? { sessionId: this.state.sessionId } : undefined;
  }

  dispose() {
    this.disposed = true;
    this.own.forget(this.state.queue);
    this.auto.stop();
    this.compaction?.abort();
    this.clearPrompts();
    this.srv?.close('Session closed.');
    this.srv = undefined;
    void this.bridge?.then((b) => b?.close());
    for (const c of this.shells) c.kill();
    this.shells.clear();
    this.cp?.dispose();
  }

  // ---------------------------------------------------------------- settings

  setModel(m: string) {
    this.state.modelChoice = m;
    if (m !== 'default') this.state.model = this.state.models?.find((x) => x.value === m)?.label ?? m;
    if (m !== 'default' && this.sid) void this.srv?.request('session/set_model', { sessionId: this.sid, modelId: m }).catch((e: Error) => this.note(`Could not switch the model: ${e.message}`));
    this.emit();
  }
  setEffort(e: State['effort']) {
    this.state.effort = e;
    // Back to default: agy's own level ('high' today; the first option is not its default, so ask for the one it named).
    const value = e === 'default' ? (this.defaultLevel ?? 'high') : e;
    if (this.sid && value && this.levels.includes(value)) void this.srv?.request('session/set_config_option', { sessionId: this.sid, configId: THOUGHT, value }).catch(() => {});
    this.emit();
  }
  setThinking(on: boolean) {
    this.state.thinking = on ? undefined : false;
    this.emit();
  }
  setPermissionMode(mode: State['mode']) {
    mode = acpInitialMode(mode);
    this.modeSet = true;
    this.state.mode = mode;
    if (this.sid) void this.srv?.request('session/set_mode', { sessionId: this.sid, modeId: MODE_IDS[mode] ?? 'default' }).catch(() => {});
    this.emit();
  }
  cycleMode() {
    this.setPermissionMode(MODES[(MODES.indexOf(this.state.mode) + 1) % MODES.length]);
  }

  // ---------------------------------------------------------------- the rest of the seam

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
  note(text: string, _cmd?: string) {
    this.push({ kind: 'info', at: new Date(), text, tone: 'notice' });
    this.emit();
  }
  private notHere(what: string) {
    this.note(NOT_HERE(what));
  }
  /** A '!' command: run here in PowerShell, its row in the chat, command and output to agy with your next message. */
  shell(cmd: string) {
    if (!cmd.trim() || this.disposed) return;
    const e: Extract<Entry, { kind: 'shell' }> = this.push({ kind: 'shell', at: new Date(), cmd, out: '', err: '', running: true });
    this.emit();
    const script = `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; $ProgressPreference = 'SilentlyContinue'\n${cmd}`;
    setImmediate(() => {
      if (this.disposed) return;
      const secrets = this.opts.secrets?.();
      const hide = secrets?.hide ?? ((t: string) => t);
      const raw = { out: '', err: '' };
      let child: ChildProcess;
      try {
        child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { cwd: this.cwd, env: secrets ? { ...process.env, ...secrets.env } : undefined, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
      } catch (err) {
        e.err = (err as Error).message;
        e.running = false;
        e.code = -1;
        return this.emit();
      }
      this.shells.add(child);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const soon = () => void (timer ??= setTimeout(() => ((timer = undefined), this.emit()), 120));
      child.stdout?.on('data', (d: Buffer) => ((e.out = hide((raw.out += d.toString('utf8').replace(ANSI, '')))), soon()));
      child.stderr?.on('data', (d: Buffer) => ((e.err = hide((raw.err += d.toString('utf8').replace(ANSI, '')))), soon()));
      const end = (code: number | null, why?: string) => {
        if (!e.running) return;
        clearTimeout(timer);
        this.shells.delete(child);
        e.running = false;
        e.code = code;
        if (why) e.err += (e.err ? '\n' : '') + why;
        e.out = e.out.replace(/\r\n/g, '\n');
        e.err = e.err.replace(/\r\n/g, '\n');
        this.shellContext.push(`I ran this command myself:\n<command>${cmd}</command>\n<stdout>${cap(e.out.trimEnd())}</stdout>\n<stderr>${cap(e.err.trimEnd())}</stderr>`);
        if (!this.disposed) this.emit();
      };
      child.on('error', (err) => end(-1, err.message));
      child.on('close', (code) => end(code));
    });
  }
  /** /btw: a side question to a copy of the conversation (session/fork) in a second agy, read-only and closed after;
   *  nothing reaches this conversation. */
  async btw(question: string, signal?: AbortSignal): Promise<{ text?: string; error?: string }> {
    if (this.opts.noClaude) return { error: `${this.opts.noClaude}: Antigravity not started` };
    if (!this.state.sessionId) return { error: 'Ask after the first message: there is no conversation yet.' };
    return this.askCopy(`A side question; answer it briefly from what you already know of this conversation, without tools and without changing anything:\n\n${question}`, signal);
  }
  private async askCopy(prompt: string, signal?: AbortSignal): Promise<{ text?: string; error?: string }> {
    const s = new AppServer({ exe: findAgy(), args: ['acp'], name: 'Antigravity', missing: AGY_MISSING });
    let text = '';
    let fork: string | undefined;
    s.onNotify = (m, p) => m === 'session/update' && p?.sessionId === fork && p.update?.sessionUpdate === 'agent_message_chunk' && (text += p.update.content?.text ?? '');
    s.onRequest = () => ({ outcome: { outcome: 'cancelled' } }); // nothing runs for a side question
    const stop = () => s.close('Stopped.');
    signal?.addEventListener('abort', stop);
    try {
      await s.request('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false } });
      fork = (await s.request('session/fork', { sessionId: this.state.sessionId, cwd: this.cwd, mcpServers: [] })).sessionId;
      if (this.state.modelChoice !== 'default') await s.request('session/set_model', { sessionId: fork, modelId: this.state.modelChoice }).catch(() => {});
      await s.request('session/set_mode', { sessionId: fork, modeId: 'plan' }).catch(() => {});
      await s.request('session/prompt', { sessionId: fork, prompt: [{ type: 'text', text: prompt }] });
      void s.request('session/close', { sessionId: fork }).catch(() => {});
      return text.trim() ? { text: text.trim() } : { error: 'No answer came back.' };
    } catch (e) {
      return { error: signal?.aborted ? 'Stopped.' : (e as Error).message };
    } finally {
      signal?.removeEventListener('abort', stop);
      setTimeout(() => s.close(), 500);
    }
  }
  continueHere() {
    return false;
  }
  markTouched(path: string) {
    if (!this.state.touched.includes(path)) this.state.touched.push(path);
  }
  /** The user edited a draft card (ADR 0025): held for the next prompt, as on Claude Code. */
  editDraft(id: string, text: string) {
    const d = this.disposed ? undefined : draftIn(this.state.entries, id);
    if (d) this.drafts.edit(id, text, d);
  }
  private showStep(step: Parameters<typeof addStep>[1], place: Parameters<typeof addStep>[2]) {
    this.state.walkthrough = addStep(this.state.walkthrough, step, place);
    this.emit();
  }
  walkTo(index: number) {
    const w = this.state.walkthrough;
    if (!w || index < 0 || index >= w.steps.length) return;
    this.state.walkthrough = { ...w, at: index, single: undefined, open: true };
    this.emit();
  }
  closeWalkthrough() {
    const w = this.state.walkthrough;
    if (!w?.open) return;
    this.state.walkthrough = { ...w, open: false };
    this.emit();
  }
  limitResetsAt(): number | undefined {
    return this.opts.limitReset?.();
  }
  resumeAfterLimit() {
    this.auto.cancel(true);
    void this.send(CONTINUE_TEXT, { auto: true });
  }
  continueNow() {
    return this.auto.now();
  }
  cancelAutoContinue(quiet = false) {
    return this.auto.cancel(quiet);
  }
  defaultSaved() {}
  effortSaved() {}
  setEnv() {}
  restartSoon() {}
  addDir() {
    this.notHere('/add-dir');
    return false;
  }
  removeDir() {
    return false;
  }
  /** agy's commands follow session/new's answer as a notification. */
  private async commandsKnown() {
    for (let i = 0; i < 25 && !this.native.length && !this.disposed; i++) await new Promise((res) => setTimeout(res, 200));
  }
  private listCommands() {
    const native = [...OWN_COMMANDS, ...this.native.filter((c) => !OWN_COMMANDS.some((o) => o.name === c.name))];
    this.state.commands = [...native, ...sharedCommands(native, this.opts.playbooks?.() ?? [])];
  }
  /** The / menu: agy sends its commands (available_commands_update) once a conversation starts; start one early so
   *  the menu has them before the first message. */
  async loadCommands() {
    if (this.opts.noClaude || this.native.length) return;
    try {
      await this.ensureSession();
      await this.commandsKnown();
      this.listCommands();
      this.emit();
    } catch {
      /* the menu then lists the app's own commands */
    }
  }
  runningInBackground() {
    return 0;
  }
  async backgroundNow() {
    return false;
  }
  async taskOutput() {
    return undefined;
  }
  async stopTask() {
    return false;
  }
  messageAgent() {
    this.notHere('Messaging an agent');
  }
  async workflowAgentLog(): Promise<{ log: AgentItem[]; dropped: number } | undefined> {
    return undefined;
  }
  /** The servers in the agent's own config files (mcpconfig.ts), read-only: it does not say which of them run. */
  async refreshMcp(): Promise<McpServer[]> {
    if (this.opts.noClaude) return this.state.mcp;
    const mcp = await readMcp(agyMcpFiles(this.cwd), parseAgyMcp);
    if (!this.disposed && JSON.stringify(mcp) !== JSON.stringify(this.state.mcp)) {
      this.state.mcp = mcp;
      this.emit();
    }
    return mcp;
  }
  async mcpAction() {
    return NOT_HERE('/mcp');
  }
  async accountInfo(): Promise<AccountSummary | undefined> {
    return undefined;
  }
  async contextReport(): Promise<ContextReport> {
    return { model: this.state.model, used: this.state.ctxTokens, max: this.state.ctxMax, cats: [], mcp: [], memory: [], steps: [], costs: [], totals: [], why: 'Antigravity reports a total only, no breakdown.' };
  }
  async showContext(cmd: string) {
    const pct = this.state.ctxMax ? Math.round((this.state.ctxTokens / this.state.ctxMax) * 100) : 0;
    this.push({ kind: 'cmd', at: new Date(), text: `Context: ${this.state.ctxTokens.toLocaleString()} of ${this.state.ctxMax.toLocaleString()} tokens (${pct}%). Antigravity reports a total only, no breakdown.`, cmd });
    this.emit();
    return true;
  }
}
