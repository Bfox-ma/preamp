// The Codex engine (docs/codex-plan.md phases 4-5): a session that runs on `codex app-server` (OpenAI Codex CLI)
// instead of Claude Code, behind the same `Engine` seam (src/core/engine.ts). One app-server process per session;
// the thread id is the session id. Codex items map onto the transcript model the Claude engine builds: messages,
// reasoning as narration, commands as shell rows with live output, file changes as Update / Write rows with their
// diff, MCP calls, web searches, plans as the todo list. Approvals (server requests) become the app's permission
// boxes (`Pending`), answered from `availableDecisions`; Codex's questions become the question box. The middle
// path (docs/decisions/0028-codex-sessions-native.md): the app's shell is the same, inside it Codex behaves as
// Codex. Features Codex lacks are left out of `capabilities` (and listed in State.lacks, so the UI hides them);
// their methods answer with a note. The app's own tools reach Codex over a localhost MCP bridge (mcpBridge.ts).
import { APP_NAME } from './app.js';
import type { SessionOptions } from './state.js';
import { spawn, type ChildProcess } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { FileCheckpoints, keyOfEntry, type CheckpointOptions } from './checkpoints.js';
import { AppServer, shortCommand } from './codex.js';
import { PLAN_ASK, reviewPlan, stripPlanAsk } from './planreview.js';
import { sharedCommands, sharedPrompt, shownCall, type Playbook } from './playbooks.js';
import { AutoContinue, CONTINUE_TEXT } from './autocontinue.js';
import { DRAFT_NOTE_RE, DraftEdits, draftOf } from './draft.js';
import { ALL_CAPABILITIES, carriedText, draftIn, takeQueued, transcriptText, type Capability, type Engine, type SendOpts } from './engine.js';
import { codexMcpFiles, parseCodexMcp, readMcp } from './mcpconfig.js';
import { serveMcp, type Bridge, type McpLike } from './mcpBridge.js';
import type { AccountSummary, AgentItem, ContextReport, Decision, Entry, McpServer, Pending, PromptImage, ResumePlan, State, ToolCall } from './session.js';
import { OwnTurn } from './ownturn.js';
import { setCallProgress } from './state.js';
import { ThoughtAcc } from './thought.js';
import { thoughtPreview } from './turns.js';
import { cliDuration, cliTool, DRAFT_TOOL, editSummary, foldOf, relPath, toolResult, WALK_SERVER, type Hunk } from './tools.js';
import { addStep, walkContext, walkthroughPrompt } from './walkthrough.js';

/** A Codex thread for /resume (thread/list). */
export type CodexThread = { id: string; title: string; modified: number; cwd?: string; archived?: boolean };

export type CodexOptions = {
  /** Secrets the user allowed this session, for '!' commands (SessionOptions.secrets). */
  secrets?: SessionOptions['secrets'];
  /** Never start Codex (demo and screenshot runs): whatever would start it says so, prefixed with this. */
  noClaude?: string;
  /** The permission mode to start in. */
  mode?: State['mode'];
  /** Developer instructions for a new thread (the project's briefing). */
  systemAppend?: () => string | undefined;
  /** Context added to each prompt for Codex only (the code map lines that match it). */
  promptContext?: (prompt: string) => string | undefined;
  /** The plan's usage limit was hit (main offers Continue on...). */
  onLimit?: () => boolean;
  /** When this login's plan limit resets (seconds), when known: the session then continues by itself. */
  limitReset?: () => number | undefined;
  /** File checkpoints (src/core/checkpoints.ts): the shadow store and how git runs; none: chat-only rewind. */
  checkpoints?: CheckpointOptions;
  /** Claude Code's skills and custom commands for this folder, offered in the / menu and expanded here. */
  playbooks?: () => Playbook[];
  /** Raise the plan box when a turn in plan mode ends with a plan (the app's sessions; not the Council's seats). */
  planReview?: boolean;
  /** Called with the app-server's process id once it runs. */
  onProcess?: (pid: number) => void;
  /** The app's tools as an MCP server (walkServer); onShow records a show_code step in this session. */
  tools?: (onShow: (step: Parameters<typeof addStep>[1], place: Parameters<typeof addStep>[2]) => void) => { instance: unknown };
};

/** What Codex has of the features that differ (src/core/engine.ts). Codex keeps no file checkpoints: files rewind from
 *  the app's own (src/core/checkpoints.ts). /btw asks an ephemeral fork of the thread in a second app-server. */
const CAPS: ReadonlySet<Capability> = new Set<Capability>(['fork', 'rewind', 'slashCommands', 'btw', 'planMode']);
const LACKS = ALL_CAPABILITIES.filter((c) => !CAPS.has(c));
const MODES: State['mode'][] = ['default', 'acceptEdits', 'plan'];
const NOT_ON_CODEX = (what: string) => `${what} is not available in a Codex session yet.`;

/** What Preamp's modes mean to Codex: default asks before commands outside the sandbox and edits outside the folder
 *  (and the ones added with /add-dir). */
export function policyFor(mode: State['mode'], dirs: readonly string[] = []): { approvalPolicy: string; sandbox: string; sandboxPolicy: Record<string, unknown> } {
  if (mode === 'bypassPermissions') return { approvalPolicy: 'never', sandbox: 'danger-full-access', sandboxPolicy: { type: 'dangerFullAccess' } };
  if (mode === 'plan') return { approvalPolicy: 'on-request', sandbox: 'read-only', sandboxPolicy: { type: 'readOnly', networkAccess: false } };
  return { approvalPolicy: 'on-request', sandbox: 'workspace-write', sandboxPolicy: { type: 'workspaceWrite', writableRoots: [...dirs], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false } };
}

/** A unified diff (one file's hunks, '@@ -a,b +c,d @@' headers) as the transcript's hunks. */
export function parseHunks(diff: string): Hunk[] {
  const out: Hunk[] = [];
  let cur: Hunk | undefined;
  for (const line of diff.replace(/\r/g, '').split('\n')) {
    const m = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (m) {
      cur = { oldStart: Number(m[1]), newStart: Number(m[2]), lines: [] };
      out.push(cur);
    } else if (cur && /^[ +-]/.test(line) && !/^(\+\+\+|---) /.test(line)) cur.lines.push(line);
    else if (cur && line === '') cur.lines.push(' ');
  }
  for (const h of out) while (h.lines.length && h.lines[h.lines.length - 1] === ' ') h.lines.pop();
  return out;
}

/** The hunks as Edit-style old / new pairs, for the permission box's diff. */
const editsOf = (hunks: Hunk[]) =>
  hunks.map((h) => ({
    old_string: h.lines.filter((l) => !l.startsWith('+')).map((l) => l.slice(1)).join('\n'),
    new_string: h.lines.filter((l) => !l.startsWith('-')).map((l) => l.slice(1)).join('\n'),
  }));

type Change = { path: string; kind?: { type?: string }; diff?: string };
type Skill = { name: string; description: string; shortDescription?: string; path: string; enabled: boolean };
/** Most of a '!' command's output Codex gets (per stream), as the Claude engine caps it. */
/** A plan limit, as the agents word it ('You've hit your usage limit', 'quota exceeded', 'rate limit reached'). */
export const LIMIT_RE = /usage limit|quota|rate.?limit|limit (?:reached|exceeded)|resource.?exhausted/i;
const SHELL_CAP = 30_000;
// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07/g;
const cap = (t: string) => (t.length > SHELL_CAP ? `${t.slice(0, SHELL_CAP)}\n... (${t.length - SHELL_CAP} more characters cut)` : t);
/** Codex's reasoning efforts (the /effort command's words). */
const EFFORTS = ['minimal', 'low', 'medium', 'high', 'xhigh'];
/** A Codex sub-agent call as the Agent row's input (spawnAgent shows its prompt; the others name what they did). */
const collabInput = (item: any) => {
  const words: Record<string, string> = { spawnAgent: '', sendInput: 'Message', sendMessage: 'Message', resumeAgent: 'Resume', wait: 'Wait for', closeAgent: 'Close', followupTask: 'Follow-up for', interruptAgent: 'Interrupt', listAgents: 'List' };
  const prompt = String(item.prompt ?? '').replace(/\s+/g, ' ').trim();
  const n = (item.receiverThreadIds ?? []).length;
  const what = words[item.tool] ?? String(item.tool ?? '');
  const description = item.tool === 'spawnAgent' ? prompt.slice(0, 80) || 'sub-agent' : `${what} ${n === 1 ? 'agent' : `${n} agents`}${prompt ? `: ${prompt.slice(0, 60)}` : ''}`;
  return { description, prompt, ...(item.model ? { model: item.model } : {}) };
};
/** A pasted image as Codex input (a data URL; no temp file to clean up). */
const imageInput = (i: PromptImage) => ({ type: 'image', url: `data:${i.mediaType};base64,${i.data}` });
/** Commands this engine runs itself, listed in the / menu beside Codex's skills. */
const OWN_COMMANDS = [{ name: 'compact', description: 'Clear conversation history but keep a summary in context', argumentHint: '', builtin: true }];
type Live = { entry: Entry; call?: ToolCall; text?: string; out?: string; started: number; changes?: Change[] };

export class CodexEngine implements Engine {
  readonly kind = 'codex' as const;
  readonly capabilities = CAPS;
  state: State;
  private listeners = new Set<() => void>();
  private srv?: AppServer;
  private ready?: Promise<void>;
  private threadId?: string;
  private turnId?: string;
  private turnStarted = 0;
  /** Bumped when a turn starts and when it ends: whether the one an await belongs to is still on. */
  private turnSeq = 0;
  private own = new OwnTurn();
  get ownAt() {
    return this.own.place;
  }
  /** Ends that came before turn/start said which turn is ours; one of them can be it. */
  private early?: any[];
  /** Turns stopped before their id was known: they end on their own, and none of them is the running one. */
  private strays = new Set<string>();
  /** A running thread/compact/start and its turn. `own`: the wrap-up's, which is busy like a turn; a typed one is not. */
  private compaction?: { own: boolean; turnId?: string; stop?: boolean; started: Set<string> };
  /** Turns of this thread that wrote a message since the last send: a note is one only if its own turn did. */
  private spoke = new Set<string>();
  private nextEntryId = 1;
  private nextPromptId = 1;
  private prompts: Pending[] = [];
  private live = new Map<string, Live>();
  /** The reasoning item now streaming, for state.thinkingPreview. */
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
  /** The model list, read once (model/list). */
  private modelsRead = false;
  /** The last finished turn: a new message's fork point (thread/fork's lastTurnId). */
  private lastTurnId?: string;
  /** The user entry of the running turn (gets the turn's id once turn/start answers). */
  private turnEntry?: Extract<Entry, { kind: 'user' }>;
  /** Set by forkFrom: the first turn forks that thread through that turn instead of starting a new one. */
  private forkPlan?: { threadId: string; lastTurnId: string };
  private skills: Skill[] = [];
  private bridge?: Promise<Bridge | undefined>;
  private shells = new Set<ChildProcess>();
  /** '!' commands and their output, for Codex with the next message. */
  private shellContext: string[] = [];
  private cp?: FileCheckpoints;

  /** Replaying a saved thread (resume): its edits are not this run's. */
  private replaying = false;

  constructor(
    readonly cwd: string,
    private opts: CodexOptions = {},
  ) {
    const mode = opts.mode && MODES.includes(opts.mode) ? opts.mode : opts.mode === 'bypassPermissions' ? 'bypassPermissions' : 'default';
    this.cp = opts.checkpoints ? new FileCheckpoints(cwd, opts.checkpoints) : undefined;
    this.state = {
      entries: [],
      busy: false,
      turnTokens: 0,
      totalTokens: 0,
      ctxTokens: 0,
      ctxMax: 1_000_000, // replaced by the model's window on the first token count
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
      model: 'Codex',
      modelChoice: 'default',
      effort: 'default',
      mode,
      limits: {},
      commands: [],
      addDirs: [],
      canBypass: mode === 'bypassPermissions',
      mcp: [],
      warnings: [],
      engine: 'codex',
      lacks: LACKS,
    };
    void this.refreshMcp();
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };

  private emit() {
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

  /** Start (once) the app-server and its handshake. */
  private start(): Promise<void> {
    if (this.ready) return this.ready;
    const s = new AppServer();
    this.srv = s;
    s.onNotify = (m, p) => void (this.srv === s && this.onNotify(m, p));
    s.onRequest = (m, p) => this.onRequest(m, p);
    s.onExit = (why) => {
      if (this.srv !== s) return;
      this.srv = undefined;
      this.ready = undefined;
      this.own.leave(this.state.queue, 'failed');
      this.clearPrompts();
      if (!this.compaction?.own) this.compactionOver();
      if (this.state.busy) this.endTurn('failed', why);
      else if (!this.disposed) {
        this.push({ kind: 'error', at: new Date(), text: why });
        this.emit();
      }
    };
    this.ready = (async () => {
      await s.request('initialize', { clientInfo: { name: 'preamp', title: APP_NAME, version: '1' } });
      s.notify('initialized');
      const pid = (s as unknown as { proc?: { pid?: number } }).proc?.pid;
      if (pid) this.opts.onProcess?.(pid);
      void this.readModels();
      void this.checkSandbox();
    })();
    this.ready.catch(() => {});
    return this.ready;
  }

  /**
   * Windows: say once when Codex's sandbox is not set up (commands inside it then fail). Setting it up changes the
   * system (a sandbox user), so the app never does it; `codex` in a terminal offers it.
   */
  private sandboxChecked = false;
  private async checkSandbox() {
    if (this.sandboxChecked || process.platform !== 'win32' || !this.srv) return;
    this.sandboxChecked = true;
    try {
      const r = await this.srv.request<{ status: string }>('windowsSandbox/readiness', {});
      if (r.status === 'ready') return;
      const why = r.status === 'updateRequired' ? 'needs an update' : 'is not set up';
      this.push({ kind: 'info', at: new Date(), text: `Codex's Windows sandbox ${why}, so commands inside it may fail. Run codex in a terminal once to set it up (it asks before changing anything).`, tone: 'warning' });
      this.emit();
    } catch {
      /* older Codex: no readiness check */
    }
  }

  private async readModels() {
    if (this.modelsRead || !this.srv) return;
    this.modelsRead = true;
    try {
      const r = await this.srv.request<{ data: { id: string; model: string; displayName: string; description: string; hidden: boolean; supportedReasoningEfforts?: { reasoningEffort: string }[] }[] }>('model/list', {});
      this.state.models = r.data
        .filter((m) => !m.hidden)
        .map((m) => ({ value: m.model, label: m.displayName || m.model, description: m.description ?? '', effort: !!m.supportedReasoningEfforts?.length, levels: m.supportedReasoningEfforts?.map((x) => x.reasoningEffort) }));
      this.emit();
    } catch {
      /* the picker then lists nothing */
    }
  }

  /** The folder as Codex's Windows sandbox needs it: the long path (an 8.3 path makes every command fail). */
  private longCwd() {
    return this.longPath(this.cwd);
  }
  private longPath(dir: string) {
    try {
      return realpathSync.native(dir);
    } catch {
      return dir;
    }
  }

  /** The app's tools, served once for this session; undefined without tools or when the port would not open. */
  private toolsUrl(): Promise<string | undefined> {
    const make = this.opts.tools;
    if (!make) return Promise.resolve(undefined);
    this.bridge ??= serveMcp(() => make((step, place) => this.showStep(step, place)).instance as McpLike).catch(() => undefined);
    return this.bridge.then((b) => b?.url);
  }

  /** thread/start's (resume's, fork's) config override: the app's tools as an MCP server, named as for Claude. */
  private async threadConfig(): Promise<Record<string, unknown> | undefined> {
    const url = await this.toolsUrl();
    return url ? { [`mcp_servers.${WALK_SERVER}`]: { url, tool_timeout_sec: 900 } } : undefined;
  }

  private async ensureThread(): Promise<string> {
    await this.start();
    if (this.threadId) return this.threadId;
    const pol = policyFor(this.state.mode);
    const common = {
      cwd: this.longCwd(),
      approvalPolicy: pol.approvalPolicy,
      sandbox: pol.sandbox,
      config: await this.threadConfig(),
      developerInstructions: this.opts.systemAppend?.() || undefined,
      ...(this.state.modelChoice !== 'default' ? { model: this.state.modelChoice } : {}),
    };
    const fork = this.forkPlan;
    this.forkPlan = undefined;
    const r = fork ? await this.srv!.request('thread/fork', { threadId: fork.threadId, lastTurnId: fork.lastTurnId, excludeTurns: true, ...common }) : await this.srv!.request('thread/start', common);
    this.threadId = r.thread.id;
    this.state.sessionId = r.thread.id;
    this.cp?.bind(r.thread.id);
    if (r.model) this.state.model = r.model;
    return r.thread.id;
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
      this.push({ kind: 'info', at: new Date(), text: `${this.opts.noClaude}: Codex not started`, tone: 'notice' });
      return this.emit();
    }
    if (!opts.quiet && t.startsWith('/') && (await this.local(t))) return;
    this.auto.cancel(true); // a new prompt replaces the automatic continue
    const images = opts.images ?? [];
    const thumbs = images.map((i) => i.thumb).filter((x): x is string => !!x);
    const shown = thumbs.length ? { images: thumbs } : {};
    if (this.state.busy) {
      if (opts.queue || t.startsWith('/') || this.compaction?.own) {
        this.state.queue.push(t);
        return this.emit();
      }
      // Steering: Codex adds it to the running turn.
      this.push({ kind: 'user', at: new Date(), text: t, steer: true, ...shown });
      this.emit();
      try {
        await this.srv!.request('turn/steer', { threadId: this.threadId, expectedTurnId: this.turnId, input: [{ type: 'text', text: t, text_elements: [] }, ...images.map(imageInput)] });
      } catch (e) {
        this.push({ kind: 'error', at: new Date(), text: `Could not add that to the running turn: ${(e as Error).message}` });
        this.emit();
      }
      return;
    }
    // What Codex gets: /walkthrough expanded, a skill as its own input, the walkthrough step on screen ahead of a typed prompt.
    if (this.prompts.length) this.clearPrompts(); // a plan box left open: this message is the answer
    const expanded = opts.quiet ? undefined : walkthroughPrompt(t) ?? sharedPrompt(t, this.nativeCommands(), this.opts.playbooks?.() ?? []);
    const skill = !expanded && t.startsWith('/') ? this.skillFor(t) : undefined;
    const ctx = walkContext(this.state.walkthrough);
    const tag = ctx && !t.startsWith('/') && !opts.auto && !opts.quiet;
    const body = expanded ?? (skill ? skill.rest : tag ? `${ctx}\n${t}` : t);
    const entry: Extract<Entry, { kind: 'user' }> | undefined = opts.quiet ? undefined : this.push({ kind: 'user', at: new Date(), text: t, forkPoint: this.lastTurnId, ...shown });
    this.turnEntry = entry;
    const turn = ++this.turnSeq;
    this.own.start(t);
    this.spoke.clear();
    this.state.lastPrompt = t;
    this.state.suggestion = undefined;
    this.state.busy = true;
    this.state.startedAt = Date.now();
    this.state.turnError = undefined;
    this.state.turnTokens = 0;
    this.state.thoughtMs = undefined;
    this.thought.drop();
    this.turnStarted = Date.now();
    this.emit();
    try {
      if (entry?.id !== undefined) { const k = keyOfEntry(this.state.entries, entry.id); if (k) await this.cp?.snapshot(k); }
      const threadId = await this.ensureThread();
      if (turn !== this.turnSeq) return; // stopped before it reached Codex
      const extra = [this.opts.planReview && this.state.mode === 'plan' && !this.own.running ? PLAN_ASK : '', this.opts.promptContext?.(t), opts.quiet || t.startsWith('/') ? '' : this.drafts.take((id) => draftIn(this.state.entries, id)), ...this.shellContext.splice(0), ...this.tell.splice(0)].filter(Boolean).join('\n\n');
      const text = [body, extra].filter(Boolean).join('\n\n');
      const input: unknown[] = [...(skill ? [{ type: 'skill', name: skill.skill.name, path: skill.skill.path }] : []), ...(text ? [{ type: 'text', text, text_elements: [] }] : []), ...images.map(imageInput)];
      const pol = policyFor(this.state.mode, this.state.addDirs.map((d) => this.longPath(d)));
      this.early = [];
      const r = await this.srv!.request('turn/start', {
        threadId,
        input,
        approvalPolicy: pol.approvalPolicy,
        sandboxPolicy: pol.sandboxPolicy,
        ...(this.state.modelChoice !== 'default' ? { model: this.state.modelChoice } : {}),
        ...(this.state.effort !== 'default' ? { effort: this.state.effort } : {}),
      });
      if (entry && r.turn?.id) entry.uuid = r.turn.id;
      if (turn !== this.turnSeq) {
        if (!r.turn?.id) return;
        this.strays.add(r.turn.id);
        void this.srv?.request('turn/interrupt', { threadId, turnId: r.turn.id }).catch(() => {});
        return;
      }
      this.turnId = r.turn?.id;
      const ended = this.early?.find((p) => p.turn?.id === this.turnId);
      this.early = undefined;
      if (ended) this.onNotify('turn/completed', ended);
    } catch (e) {
      if (turn !== this.turnSeq) return; // the refusal of a turn that is over
      this.endTurn('failed', (e as Error).message);
    }
  }

  /** '/name args' naming one of Codex's skills: the skill and what follows it. */
  private skillFor(t: string): { skill: Skill; rest: string } | undefined {
    const m = t.match(/^\/([\w:.-]+)\s*([\s\S]*)$/);
    const skill = m ? this.skills.find((s) => s.enabled && s.name.toLowerCase() === m[1].toLowerCase()) : undefined;
    return skill && m ? { skill, rest: m[2].trim() } : undefined;
  }

  /** Slash commands this engine answers itself; true when handled (nothing goes to Codex). */
  private async local(t: string): Promise<boolean> {
    const m = t.match(/^(\S+)\s*([\s\S]*)$/);
    const cmd = (m?.[1] ?? '').toLowerCase();
    const arg = m?.[2]?.trim().toLowerCase() || undefined;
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
        return say(arg === 'default' ? "Set model to Default (Codex's default)" : `Set model to ${arg}`);
      case '/effort': {
        const e = arg === 'auto' ? 'default' : arg;
        if (e && (e === 'default' || EFFORTS.includes(e))) {
          this.setEffort(e as State['effort']);
          return say(e === 'default' ? 'Set effort level to default' : `Set effort level to ${e}`);
        }
        return say(e && e !== 'status' ? `Invalid effort level: ${e}. Valid options: ${EFFORTS.join(', ')}, auto` : `Current effort level: ${this.state.effort === 'default' ? 'auto' : this.state.effort}`);
      }
      case '/compact':
        if (this.state.busy) return false; // queued: runs when the turn ends
        if (!this.threadId) return say('Nothing to compact yet.');
        return this.compact(t);
      case '/fast':
        return say('/fast is not available in a Codex session.');
      case '/hooks': {
        // Read-only: Codex's hooks are set in its own config files (~/.codex, .codex in the project).
        let text: string;
        try {
          await this.start();
          const r = await this.srv!.request<{ data: { hooks: { eventName: string; matcher: string | null; handlerType: string; command?: string; server?: string; tool?: string; sourcePath: string; enabled: boolean }[]; warnings: string[] }[] }>('hooks/list', { cwds: [this.longCwd()] });
          const hooks = (r.data ?? []).flatMap((d) => d.hooks ?? []);
          text = hooks.length
            ? ['Codex hooks (read-only here; edit them in their files):', ...hooks.map((h) => `  ${h.eventName}${h.matcher ? ` [${h.matcher}]` : ''}  ${h.command ?? (h.server ? `${h.server}:${h.tool}` : h.handlerType)}${h.enabled ? '' : '  (off)'}  ${relPath(h.sourcePath, this.cwd)}`)].join('\n')
            : 'No Codex hooks are set for this folder.';
        } catch (e) {
          text = `Could not read Codex's hooks: ${(e as Error).message}`;
        }
        this.push({ kind: 'cmd', at: new Date(), text, cmd: t });
        this.emit();
        return true;
      }
    }
    return false;
  }


  /** Codex answers thread/compact/start at once and compacts in a turn of its own. */
  private async compact(cmd: string): Promise<true> {
    const own = this.own.is(cmd);
    const job: NonNullable<CodexEngine['compaction']> = (this.compaction = { own, started: new Set() });
    this.push({ kind: 'cmd', at: new Date(), text: 'Compacting conversation…', cmd });
    this.state.compacting = true;
    if (own) {
      this.turnSeq++;
      this.state.busy = true;
      this.state.startedAt = this.turnStarted = Date.now();
      this.state.turnError = undefined;
      this.state.turnTokens = 0;
      this.own.start(cmd);
    }
    this.emit();
    try {
      await this.srv!.request('thread/compact/start', { threadId: this.threadId });
    } catch (e) {
      const why = `Error during compaction: ${(e as Error).message}`;
      if (this.compaction !== job) return true;
      if (own) this.endTurn('failed', why);
      else {
        this.compactionOver();
        this.push({ kind: 'info', at: new Date(), text: why });
        this.emit();
      }
    }
    return true;
  }
  private onThread(p: { threadId?: string }) {
    return !p.threadId || !this.threadId || p.threadId === this.threadId; // none after reset(), while its last turn still ends
  }
  private compactsIn(turnId: string) {
    const c = this.compaction!;
    if (c.turnId === turnId) return;
    c.turnId = turnId;
    if (!c.own) return;
    this.turnId = turnId;
    if (c.stop) this.interrupt();
  }
  private compactionOver() {
    this.compaction = undefined;
    this.state.compacting = undefined;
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
    this.clearPrompts('cancel');
    if (this.threadId && this.turnId) void this.srv?.request('turn/interrupt', { threadId: this.threadId, turnId: this.turnId }).catch(() => {});
    else if (this.compaction?.own) this.compaction.stop = true; // its turn is not known yet: compactsIn()
    else this.endTurn('interrupted');
  }

  /** The turn ended: close what is still running, draw the turn line, send what queued meanwhile. */
  private endTurn(status: 'completed' | 'interrupted' | 'failed', error?: string) {
    if (!this.state.busy) return;
    for (const l of this.live.values()) {
      if (l.call && l.call.status === 'running') {
        l.call.status = 'error';
        l.call.cut = true;
      }
      if (l.entry.kind === 'assistant') l.entry.streaming = false;
    }
    this.live.clear();
    this.clearPrompts('cancel');
    if (status === 'interrupted') this.push({ kind: 'info', at: new Date(), text: 'Interrupted · What should Codex do instead?', tone: 'notice' });
    if (status === 'failed') this.push({ kind: 'error', at: new Date(), text: error || 'The turn failed.' });
    // This turn's own errors: the ones after the last turn line.
    const own = this.state.entries.slice(this.state.entries.map((e) => e.kind).lastIndexOf('turn') + 1);
    const limited = [error, ...own.map((e) => (e.kind === 'error' ? e.text : ''))].some((t) => t && LIMIT_RE.test(t));
    const now = new Date();
    this.push({ kind: 'turn', at: now, text: cliDuration(Date.now() - this.turnStarted), seed: this.turnId, end: now.getTime() });
    if (this.turnId) this.lastTurnId = this.turnId;
    this.turnEntry = undefined;
    this.turnSeq++;
    this.early = undefined;
    if (this.compaction?.own) this.compactionOver();
    const ours = !!this.own.running;
    this.own.said = !!this.turnId && this.spoke.has(this.turnId);
    this.own.end(status === 'interrupted' ? 'stopped' : status === 'failed' || limited ? 'failed' : 'ok');
    if (status === 'interrupted') this.own.leave(this.state.queue, 'stopped');
    else if (limited) this.own.leave(this.state.queue, 'failed');
    this.state.busy = false;
    this.state.startedAt = undefined;
    this.state.thinkingAt = undefined;
    this.state.thinkingPreview = undefined;
    this.think = { id: '', text: '' };
    this.thought.drop();
    this.turnId = undefined;
    if (status === 'completed' && !limited && this.opts.planReview && !ours && !this.disposed) reviewPlan(this);
    this.emit();
    // What queued stays queued behind a limit: it goes once the session carries on.
    if (!limited) void this.flush();
    else if (!this.opts.onLimit?.() && status !== 'interrupted' && !this.disposed) this.auto.arm();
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

  // ---------------------------------------------------------------- what Codex sends

  private onNotify(method: string, p: any) {
    if (this.disposed) return;
    switch (method) {
      case 'item/started':
        // The one word that says which of the turns started since is the compaction.
        if (p.item?.type === 'contextCompaction' && p.threadId === this.threadId && this.compaction?.started.has(p.turnId)) this.compactsIn(p.turnId);
        return this.itemStarted(p.item);
      case 'item/completed':
        if (p.item?.type === 'agentMessage' && p.item.text?.trim() && p.threadId === this.threadId) this.spoke.add(p.turnId);
        return this.itemCompleted(p.item, p.turnId);
      case 'item/agentMessage/delta':
        return this.delta(p.itemId, p.delta);
      case 'item/commandExecution/outputDelta':
        return this.outDelta(p.itemId, p.delta);
      case 'item/reasoning/summaryTextDelta':
      case 'item/reasoning/textDelta':
        return this.thinkDelta(p.itemId, p.delta);
      case 'thread/tokenUsage/updated': {
        const u = p.tokenUsage ?? {};
        if (typeof u.modelContextWindow === 'number') this.state.ctxMax = u.modelContextWindow;
        if (typeof u.last?.inputTokens === 'number') this.state.ctxTokens = u.last.inputTokens + (u.last.outputTokens ?? 0);
        if (typeof u.total?.totalTokens === 'number') this.state.totalTokens = u.total.totalTokens;
        if (typeof u.last?.outputTokens === 'number') this.state.turnTokens += u.last.outputTokens;
        return this.emit();
      }
      case 'turn/plan/updated': {
        const steps = Array.isArray(p.plan) ? p.plan : [];
        this.state.todos = steps.map((s: { step: string; status: string }) => ({
          content: s.step,
          status: s.status === 'completed' ? 'completed' : s.status === 'inProgress' || s.status === 'in_progress' ? 'in_progress' : 'pending',
        }));
        return this.emit();
      }
      case 'turn/started': {
        // thread/compact/start names no turn, and this one can be another's: its contextCompaction item says.
        const id = p.turn?.id;
        if (id && id !== this.lastTurnId && !this.strays.has(id) && p.threadId === this.threadId) this.compaction?.started.add(id);
        return;
      }
      case 'turn/completed': {
        const t = p.turn ?? {};
        if (t.id && t.id === this.compaction?.turnId && t.id !== this.turnId) {
          this.compactionOver();
          return this.emit();
        }
        // Over before it named itself: it failed, or Stop waits for it. One that ended well without compacting was another's.
        if (this.compaction && !this.compaction.turnId && this.compaction.started.delete(t.id) && (t.status !== 'completed' || this.compaction.stop)) {
          if (this.compaction.own) return this.endTurn(this.compaction.stop || t.status === 'interrupted' ? 'interrupted' : 'failed', t.error?.message);
          this.compactionOver();
          return this.emit();
        }
        if (t.id) this.strays.delete(t.id);
        // A sub-agent's thread, or a turn stopped before; while ours has no id yet, that is not known.
        if (this.early && !this.turnId) return void this.early.push(p);
        if (t.id ? t.id !== this.turnId || !this.onThread(p) : !!this.own.running) return;
        return this.endTurn(t.status === 'interrupted' ? 'interrupted' : t.status === 'failed' ? 'failed' : 'completed', t.error?.message);
      }
      case 'error':
        if (!p.willRetry) {
          this.push({ kind: 'error', at: new Date(), text: p.error?.message ?? 'Codex reported an error.', api: true });
          this.emit();
        }
        return;
      case 'thread/compacted':
        return this.compacted(p.turnId);
      case 'hook/completed': {
        // Codex's own hooks: a line only when one failed or blocked something (as Claude Code shows hook errors).
        const run = p.run ?? {};
        if (run.status !== 'failed' && run.status !== 'blocked') return;
        const said = (run.entries ?? []).map((x: { text?: string }) => x.text).filter(Boolean).join(' ') || run.statusMessage || '';
        this.push({ kind: 'info', at: new Date(), text: `${run.eventName} hook ${run.status === 'blocked' ? 'blocked it' : 'failed'}${said ? `: ${said}` : ''}`, tone: 'warning' });
        return this.emit();
      }
    }
  }

  private call(name: string, input: Record<string, unknown>, id: string): ToolCall {
    const { label, arg } = cliTool(name, input, this.cwd);
    return { id, name, summary: arg, at: new Date(), status: 'running', label, arg, fold: foldOf(name, input, this.cwd) };
  }

  /** A tool row in the current 'tools' group (a new group after any other entry). */
  private addCall(c: ToolCall): Entry {
    const last = this.state.entries[this.state.entries.length - 1];
    if (last?.kind === 'tools') {
      last.calls.push(c);
      return last;
    }
    return this.push({ kind: 'tools', at: new Date(), calls: [c] });
  }

  private itemStarted(item: any) {
    if (!item?.id) return;
    const started = Date.now();
    switch (item.type) {
      case 'agentMessage': {
        const e = this.push({ kind: 'assistant', at: new Date(), text: item.text ?? '', streaming: true });
        this.live.set(item.id, { entry: e, text: item.text ?? '', started });
        break;
      }
      case 'commandExecution': {
        const c = this.call('Bash', { command: shortCommand(item.command ?? '') }, item.id);
        this.live.set(item.id, { entry: this.addCall(c), call: c, out: '', started });
        break;
      }
      case 'fileChange': {
        const ch: Change = item.changes?.[0] ?? { path: '' };
        const add = ch.kind?.type === 'add';
        const c = this.call(add ? 'Write' : 'Edit', { file_path: ch.path, ...(add ? { content: ch.diff ?? '' } : {}) }, item.id);
        if (item.changes?.length > 1) c.arg = `${c.arg} +${item.changes.length - 1}`;
        this.live.set(item.id, { entry: this.addCall(c), call: c, started, changes: item.changes ?? [] });
        break;
      }
      case 'mcpToolCall': {
        const c = this.call(`mcp__${item.server}__${item.tool}`, (item.arguments as Record<string, unknown>) ?? {}, item.id);
        if (c.name === DRAFT_TOOL) c.draft = draftOf((item.arguments as Record<string, unknown>) ?? {});
        this.live.set(item.id, { entry: this.addCall(c), call: c, started });
        break;
      }
      case 'webSearch': {
        const c = this.call('WebSearch', { query: item.query ?? '' }, item.id);
        this.live.set(item.id, { entry: this.addCall(c), call: c, started });
        break;
      }
      case 'collabAgentToolCall': {
        // Codex's sub-agents as rows in the chat (no agents panel: their threads are Codex's own).
        const c = this.call('Agent', collabInput(item), item.id);
        this.live.set(item.id, { entry: this.addCall(c), call: c, started });
        break;
      }
      case 'reasoning':
        if (this.replaying) return;
        this.think = { id: item.id, text: '' };
        this.state.thinkingAt = Date.now();
        this.state.thoughtMs = undefined;
        this.state.thinkingPreview = undefined;
        break;
      default:
        return;
    }
    this.emit();
  }

  private delta(id: string, d: string) {
    const l = this.live.get(id);
    if (!l || l.entry.kind !== 'assistant') return;
    l.text = (l.text ?? '') + d;
    l.entry.text = l.text;
    this.state.thinkingAt = undefined;
    this.state.thinkingPreview = undefined;
    this.emit();
  }

  /** Its reasoning as it streams: the spinner's 'thinking' with one line of it. The whole goes on the reply it leads to. */
  private thinkDelta(id: string, d: unknown) {
    if (this.think.id !== id) this.think = { id, text: '' };
    if (typeof d === 'string') this.think.text += d;
    const line = thoughtPreview(this.think.text) || undefined;
    if (this.state.thinkingAt && this.state.thinkingPreview === line) return;
    this.state.thinkingAt ??= Date.now();
    this.state.thinkingPreview = line;
    this.emit();
  }

  private outDelta(id: string, d: string) {
    const l = this.live.get(id);
    if (!l?.call) return;
    l.out = (l.out ?? '') + d;
    l.call.result = toolResult('Bash', { command: l.call.arg }, { stdout: l.out }, l.out, false, this.cwd);
    this.emit();
  }

  private itemCompleted(item: any, turnId?: string) {
    if (!item?.id) return;
    const l = this.live.get(item.id);
    this.live.delete(item.id);
    const ms = l ? Date.now() - l.started : undefined;
    switch (item.type) {
      case 'agentMessage': {
        const text = item.text ?? l?.text ?? '';
        if (!text.trim()) {
          // An empty message (Codex sometimes ends a tool turn with one): no blank row.
          if (l) this.state.entries = this.state.entries.filter((e) => e !== l.entry);
          break;
        }
        // What it says on the way (commentary) is not the reply its thinking led to.
        const aside = item.phase === 'commentary';
        if (l && l.entry.kind === 'assistant') {
          Object.assign(l.entry, { text, streaming: false }, aside ? { narration: true } : this.thought.take());
        } else this.push({ kind: 'assistant', at: new Date(), text, ...(aside ? { narration: true } : this.thought.take()) });
        break;
      }
      case 'reasoning': {
        const summary = (item.summary ?? []).join('\n\n').trim() || (this.think.id === item.id ? this.think.text : '');
        // Codex keeps when a saved one started and ended; a live one is timed here.
        const took = this.state.thinkingAt ? Date.now() - this.state.thinkingAt : Math.max(0, (item.completedAtMs ?? 0) - (item.startedAtMs ?? 0));
        if (!this.replaying) this.state.thoughtMs = took || undefined;
        this.state.thinkingAt = undefined;
        this.state.thinkingPreview = undefined;
        this.think = { id: '', text: '' };
        this.thought.add(summary, took);
        break;
      }
      case 'commandExecution': {
        const c = l?.call ?? (this.addCall(this.call('Bash', { command: shortCommand(item.command ?? '') }, item.id)), this.lastCall());
        if (!c) break;
        const out = item.aggregatedOutput ?? l?.out ?? '';
        const failed = item.status === 'failed' || item.status === 'declined' || (typeof item.exitCode === 'number' && item.exitCode !== 0);
        c.status = failed ? 'error' : 'ok';
        if (item.status === 'declined') c.rejected = true;
        c.result = failed && out.trim() ? toolResult('Bash', { command: c.arg }, undefined, out, true, this.cwd) : toolResult('Bash', { command: c.arg }, { stdout: out }, out, false, this.cwd);
        c.ms = item.durationMs ?? ms;
        break;
      }
      case 'fileChange': {
        const c = l?.call;
        if (!c) break;
        const changes: Change[] = item.changes ?? [];
        const hunks = changes.flatMap((ch) => (ch.kind?.type === 'add' ? [] : parseHunks(ch.diff ?? '')));
        const add = changes[0]?.kind?.type === 'add';
        c.status = item.status === 'failed' || item.status === 'declined' ? 'error' : 'ok';
        if (item.status === 'declined') c.rejected = true;
        if (add) {
          const body = (changes[0]?.diff ?? '').replace(/\n$/, '').split('\n');
          c.result = { summary: `Wrote ${body.length} ${body.length === 1 ? 'line' : 'lines'} to ${relPath(changes[0].path, this.cwd)}`, body: body.slice(0, 10), total: body.length };
        } else c.result = hunks.length ? { summary: editSummary(hunks), hunks } : { summary: changes.some((x) => x.kind?.type === 'delete') ? 'Deleted' : 'Done' };
        c.ms = ms;
        for (const ch of changes) {
          if (!this.state.touched.includes(ch.path)) this.state.touched.push(ch.path);
          this.state.paths.push(ch.path);
          if (c.status === 'ok' && !this.replaying) this.cp?.edited(ch.path);
        }
        const first = changes[0];
        if (first && c.status === 'ok') this.state.lastEdit = { seq: (this.state.lastEdit?.seq ?? 0) + 1, file: first.path, at: Date.now(), hunks, created: add };
        break;
      }
      case 'mcpToolCall': {
        const c = l?.call;
        if (!c) break;
        const err = item.status === 'failed' || !!item.error;
        c.status = err ? 'error' : 'ok';
        const text = err ? String(item.error?.message ?? 'Failed') : JSON.stringify(item.result?.content ?? item.result ?? '').slice(0, 2000);
        c.result = toolResult(c.name, {}, undefined, text, err, this.cwd);
        c.ms = item.durationMs ?? ms;
        break;
      }
      case 'webSearch': {
        const c = l?.call;
        if (!c) break;
        c.status = 'ok';
        c.result = { summary: 'Did 1 search' };
        c.ms = ms;
        break;
      }
      case 'collabAgentToolCall': {
        const c = l?.call ?? (this.addCall(this.call('Agent', collabInput(item), item.id)), this.lastCall());
        if (!c) break;
        const states = Object.values((item.agentsStates ?? {}) as Record<string, { status: string; message: string | null }>);
        const failed = item.status === 'failed' || states.some((s) => s.status === 'errored');
        c.status = failed ? 'error' : 'ok';
        const said = states.map((s) => s.message).filter(Boolean).join('\n');
        c.result = { summary: said ? said.split('\n')[0].slice(0, 200) : item.status === 'interrupted' ? 'Interrupted' : 'Done', ...(said.includes('\n') ? { body: said.split('\n').slice(0, 10), total: said.split('\n').length } : {}) };
        c.ms = ms;
        break;
      }
      case 'contextCompaction':
        return this.compacted(turnId);
      default:
        return;
    }
    this.emit();
  }

  /** One 'Conversation compacted' line (Codex reports it as an item and as a notification). */
  private compacted(turnId?: string) {
    if (this.compaction?.own) this.own.compacted ||= !!turnId && turnId === this.compaction.turnId;
    else if (this.compaction?.turnId) this.state.compacting = undefined;
    else this.compactionOver(); // a Codex that names no turn for it
    const last = this.state.entries[this.state.entries.length - 1];
    if (last?.kind === 'info' && last.tone === 'compact') return;
    this.push({ kind: 'info', at: new Date(), text: 'Conversation compacted', tone: 'compact' });
    this.emit();
  }

  private lastCall(): ToolCall | undefined {
    const last = this.state.entries[this.state.entries.length - 1];
    return last?.kind === 'tools' ? last.calls[last.calls.length - 1] : undefined;
  }

  // ---------------------------------------------------------------- approvals

  private syncPrompts() {
    if (this.prompts[0] && this.waitSince === undefined) this.waitSince = Date.now();
    else if (!this.prompts[0] && this.waitSince !== undefined) {
      this.state.waitMs += Date.now() - this.waitSince;
      this.waitSince = undefined;
    }
    this.state.pending = this.prompts[0];
    this.state.waiting = Math.max(0, this.prompts.length - 1);
    this.state.queued = this.prompts.slice(1, 9);
    // A box can wait while no turn runs (the plan box): what it held up goes once it is answered, after the answer's own message.
    if (!this.prompts.length && !this.state.busy && this.own.place !== undefined) setImmediate(() => !this.prompts.length && void this.flush());
  }

  private clearPrompts(answer: 'cancel' = 'cancel') {
    for (const p of [...this.prompts]) p.respond({ behavior: 'deny', interrupt: true, message: answer });
    this.prompts = [];
    this.syncPrompts();
  }

  /** A box for a server request; resolves with Codex's answer when the user decides. */
  private ask(tool: string, summary: string, input: Record<string, unknown>, toolUseId: string | undefined, decide: (d: Decision) => unknown, reason?: string): Promise<unknown> {
    return new Promise((resolve) => {
      const id = this.nextPromptId++;
      let done = false;
      const p: Pending = {
        id,
        tool,
        summary,
        input,
        toolUseId,
        decisionReason: reason || undefined,
        since: Date.now(),
        respond: (d) => {
          if (done) return;
          done = true;
          this.prompts = this.prompts.filter((x) => x !== p);
          this.syncPrompts();
          this.emit();
          resolve(decide(d));
        },
        answer: (c) => p.respond(c === 'deny' ? { behavior: 'deny', user: true } : { behavior: 'allow', always: c === 'always', user: true }),
      };
      this.prompts.push(p);
      this.syncPrompts();
      this.emit();
    });
  }

  private onRequest(method: string, p: any): unknown {
    const call = p.itemId ? this.live.get(p.itemId)?.call : undefined;
    if (method === 'item/commandExecution/requestApproval') {
      const offered: unknown[] = Array.isArray(p.availableDecisions) ? p.availableDecisions : ['accept', 'acceptForSession', 'decline', 'cancel'];
      const has = (d: string) => offered.includes(d);
      const command = shortCommand(p.command ?? call?.arg ?? '');
      return this.ask('Bash', command, { command, description: p.reason ?? undefined }, p.itemId, (d) => {
        if (d.behavior === 'allow') return { decision: d.always && has('acceptForSession') ? 'acceptForSession' : 'accept' };
        if (d.behavior === 'deny' && !d.interrupt && d.message && d.typed) this.tell.push(`I declined that command: ${d.message}`);
        return { decision: has('decline') && !(d.behavior === 'deny' && d.interrupt) ? 'decline' : 'cancel' };
      }, p.reason);
    }
    if (method === 'item/fileChange/requestApproval') {
      if (this.state.mode === 'acceptEdits') return { decision: 'accept' };
      const live = p.itemId ? this.live.get(p.itemId) : undefined;
      const item = live?.call;
      const changes: Change[] = live?.changes ?? [];
      const path = item ? String(item.arg ?? '') : '';
      const first = changes[0];
      const input: Record<string, unknown> =
        first?.kind?.type === 'add'
          ? { file_path: first.path, content: first.diff ?? '' }
          : first
            ? { file_path: first.path, edits: editsOf(parseHunks(first.diff ?? '')) }
            : { file_path: path, edits: [] };
      const tool = first?.kind?.type === 'add' ? 'Write' : 'MultiEdit';
      return this.ask(tool, path, input, p.itemId, (d) => {
        // 'Yes, and switch to accept edits for this session': the mode too, so the next file asks nothing.
        if (d.behavior === 'allow' && d.mode) this.setPermissionMode(d.mode);
        if (d.behavior === 'allow') return { decision: d.always ? 'acceptForSession' : 'accept' };
        if (d.behavior === 'deny' && d.message && d.typed) this.tell.push(`I declined that edit: ${d.message}`);
        return { decision: d.behavior === 'deny' && d.interrupt ? 'cancel' : 'decline' };
      }, p.reason);
    }
    if (method === 'item/tool/requestUserInput') {
      // The question box (AskUserQuestion's), answered by question id. A secret question is asked the same way;
      // its answer is not kept anywhere but Codex's reply.
      const qs: { id: string; header: string; question: string; options: { label: string; description: string }[] | null }[] = Array.isArray(p.questions) ? p.questions : [];
      const questions = qs.map((q) => ({ question: q.question, header: q.header || 'Question', options: (q.options ?? []).map((o) => ({ label: o.label, description: o.description ?? '' })), multiSelect: false }));
      return this.ask('AskUserQuestion', qs[0]?.question ?? '', { questions }, p.itemId, (d) => {
        if (d.behavior !== 'allow') {
          if (d.behavior === 'deny' && d.message && d.typed) this.tell.push(d.message);
          return { answers: {} };
        }
        const got = (d.updatedInput?.answers ?? {}) as Record<string, string>;
        return { answers: Object.fromEntries(qs.map((q) => [q.id, { answers: got[q.question] ? [got[q.question]] : [] }])) };
      });
    }
    if (method === 'mcpServer/elicitation/request' && p.serverName === WALK_SERVER) {
      // The app's own tools (display, servers, project tools...): they ask the user themselves where it matters.
      return { action: 'accept', content: {}, _meta: null };
    }
    // Other elicitations, permission widening and anything newer: declined (nothing changes without the user).
    if (method === 'mcpServer/elicitation/request') return { action: 'decline', content: null, _meta: null };
    return { decision: 'decline' };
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
    if (plan?.fork) return this.loadFork(sessionId, plan.at);
    this.state.loading = { sessionId, since: Date.now() };
    this.emit();
    try {
      await this.start();
      const pol = policyFor(this.state.mode);
      // A session just closed on this thread may still be exiting (its process tree ends in the background): retry a few times.
      const config = await this.threadConfig();
      const resume = () => this.srv!.request('thread/resume', { threadId: sessionId, excludeTurns: true, cwd: this.longCwd(), approvalPolicy: pol.approvalPolicy, sandbox: pol.sandbox, config });
      let r: any;
      for (let i = 0; ; i++) {
        try {
          r = await resume();
          break;
        } catch (e) {
          if (i >= 5 || !/already has an active/i.test((e as Error).message)) throw e;
          await new Promise((res) => setTimeout(res, 1500));
        }
      }
      this.threadId = r.thread?.id ?? sessionId;
      this.state.sessionId = this.threadId;
      this.cp?.bind(this.threadId);
      if (r.model) this.state.model = r.model;
      this.replay(await this.turnsOf(this.threadId!));
      this.state.inheritedTitle = inheritedTitle; // after the fetch: a failed resume keeps the old one
      this.push({ kind: 'info', at: new Date(), text: 'Resumed conversation', tone: 'notice' });
    } catch (e) {
      this.push({ kind: 'error', at: new Date(), text: `Could not open the Codex conversation: ${(e as Error).message}` });
    } finally {
      this.state.loading = undefined;
      this.emit();
    }
  }

  private async turnsOf(threadId: string): Promise<any[]> {
    const turns: any[] = [];
    let cursor: string | null | undefined;
    do {
      const page = await this.srv!.request('thread/turns/list', { threadId, sortDirection: 'asc', itemsView: 'full', ...(cursor ? { cursor } : {}) });
      turns.push(...(page.data ?? []));
      cursor = page.nextCursor;
    } while (cursor);
    return turns;
  }

  /** The transcript from a thread's saved turns. */
  private replay(turns: any[]) {
    this.state.entries = [];
    this.lastTurnId = undefined;
    this.replaying = true;
    try {
      for (const t of turns) this.replayTurn(t);
    } finally {
      this.replaying = false;
      this.thought.drop();
    }
  }

  /** Open a saved thread as a copy that goes its own way (Home's Fork): read without resuming it, so the original stays
   *  as it is, then forked at its last finished turn (or `at`) by the first prompt. */
  private async loadFork(sessionId: string, at?: string) {
    this.state.loading = { sessionId, since: Date.now() };
    this.emit();
    try {
      await this.start();
      const [all, info] = await Promise.all([this.turnsOf(sessionId), this.srv!.request('thread/read', { threadId: sessionId, includeTurns: false }).catch(() => undefined)]);
      let turns = all.filter((t) => t.status !== 'inProgress');
      const cut = at ? turns.findIndex((t) => t.id === at) : -1;
      if (cut >= 0) turns = turns.slice(0, cut + 1);
      this.replay(turns);
      const name = String(info?.thread?.name || info?.thread?.preview || '').replace(/\s+/g, ' ').trim().slice(0, 60);
      await this.forkFrom({ sessionId, forkPoint: this.lastTurnId, cwd: this.cwd, name: name || undefined }, this.state.entries);
    } catch (e) {
      this.push({ kind: 'error', at: new Date(), text: `Could not fork the Codex conversation: ${(e as Error).message}` });
    } finally {
      this.state.loading = undefined;
      this.emit();
    }
  }

  /** A saved turn as transcript entries (the same mapping as live items). */
  private replayTurn(t: any) {
    this.thought.drop();
    for (const item of t.items ?? []) {
      if (item.type === 'userMessage') {
        const parts: { type: string; text?: string; name?: string }[] = item.content ?? [];
        const skill = parts.find((c) => c.type === 'skill')?.name;
        const text = [skill ? `/${skill}` : '', ...parts.filter((c) => c.type === 'text').map((c) => shownCall(stripPlanAsk(c.text ?? '').replace(DRAFT_NOTE_RE, '').trim()))].filter(Boolean).join(' ');
        // The first message of a turn carries the turn's ids (rewind and fork); later ones were steering.
        const first = !this.state.entries.some((e) => e.kind === 'user' && e.uuid === t.id);
        if (text) this.push({ kind: 'user', at: item.startedAtMs ? new Date(item.startedAtMs) : undefined, text, ...(first ? { uuid: t.id, forkPoint: this.lastTurnId } : { steer: true }) });
        continue;
      }
      this.itemStarted(item);
      this.itemCompleted(item);
    }
    if (t.status === 'completed' || t.status === 'interrupted' || t.status === 'failed') {
      const end = t.completedAtMs ? new Date(t.completedAtMs) : new Date();
      this.push({ kind: 'turn', at: end, text: cliDuration(t.durationMs ?? 0), seed: t.id, end: end.getTime() });
      this.lastTurnId = t.id;
    }
  }

  resets = 0;
  reset() {
    this.resets++;
    this.own.forget(this.state.queue);
    this.interrupt();
    this.clearPrompts();
    this.auto.cancel(true);
    this.thought.drop();
    this.drafts.clear();
    this.threadId = undefined;
    this.lastTurnId = undefined;
    this.forkPlan = undefined;
    this.state.sessionId = undefined;
    this.state.inheritedTitle = undefined;
    this.state.entries = [];
    this.state.todos = [];
    this.state.touched = [];
    this.state.ctxTokens = 0;
    this.state.walkthrough = undefined;
    this.emit();
  }

  /** Continue another agent's conversation (Continue on...): shown here, carried to Codex as text with the next message. */
  carryFrom(source: { name: string; agent: string; work?: string }, entries: Entry[]) {
    this.state.entries = entries.map((x) => ({ ...x }));
    this.nextEntryId = Math.max(0, ...entries.map((x) => x.id ?? 0)) + 1;
    const text = transcriptText(entries);
    if (text) this.tell.push(carriedText(text, source.agent, source.work));
    this.push({ kind: 'info', at: new Date(), text: `Continued from ${source.name} (${source.agent}). The conversation so far goes to Codex with your next message.` });
    this.emit();
  }

  /** Start this (new) session as a fork of a Codex thread, cut just before one of its messages (files untouched). */
  async forkFrom(source: { sessionId: string; forkPoint?: string; cwd: string; name?: string }, entries: Entry[]) {
    this.state.entries = entries.map((x) => ({ ...x }));
    this.nextEntryId = Math.max(0, ...entries.map((x) => x.id ?? 0)) + 1;
    // Cut before the first message: nothing to carry over, the first turn starts a new thread.
    this.forkPlan = source.forkPoint ? { threadId: source.sessionId, lastTurnId: source.forkPoint } : undefined;
    this.lastTurnId = source.forkPoint;
    this.push({ kind: 'info', at: new Date(), text: source.name ? `Forked from ${source.name}` : 'Forked from another session' });
    this.emit();
  }

  /**
   * Cut the conversation back to just before a message (Codex's thread/revert): the transcript is trimmed and
   * Codex forgets those turns. Files stay as they are (Codex keeps no checkpoints). Returns the message's text.
   */
  rewindChat(entryId: number): string | undefined {
    const i = this.state.entries.findIndex((x) => x.id === entryId);
    const e = this.state.entries[i];
    if (i < 0 || !e || e.kind !== 'user' || this.state.busy) return undefined;
    if (e.uuid && this.threadId) {
      const threadId = this.threadId;
      void this.srv?.request('thread/revert', { threadId, beforeTurnId: e.uuid }).catch((err: Error) => {
        this.push({ kind: 'error', at: new Date(), text: `Codex could not forget those turns: ${err.message}` });
        this.emit();
      });
    } else if (!e.forkPoint) this.threadId = this.state.sessionId = undefined; // the very start: a fresh conversation
    this.state.entries = this.state.entries.slice(0, i);
    this.own.forget(this.state.queue);
    this.state.queue = [];
    this.auto.cancel(true);
    this.lastTurnId = e.forkPoint;
    this.push({ kind: 'info', at: new Date(), text: 'Rewound the chat to here.' });
    this.emit();
    return e.text;
  }

  /** Files Codex edited since a message, back as they were then (the app's checkpoints; Codex keeps none). */
  async rewindFiles(entryId: number, dryRun: boolean) {
    if (this.state.busy) return { ok: false, error: 'Wait for the turn to finish (or interrupt it) first.' };
    if (!this.cp) return { ok: false, error: 'Codex keeps no file checkpoints: only the chat can be rewound.' };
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

  /** /resume's archive on a Codex thread (thread/archive, thread/unarchive). */
  async archiveThread(threadId: string, archived: boolean): Promise<boolean> {
    try {
      await this.start();
      await this.srv!.request(archived ? 'thread/archive' : 'thread/unarchive', { threadId });
      return true;
    } catch {
      return false;
    }
  }

  /** /resume's Ctrl+R on a Codex thread (thread/name/set). */
  async renameThread(threadId: string, name: string): Promise<boolean> {
    try {
      await this.start();
      await this.srv!.request('thread/name/set', { threadId, name });
      return true;
    } catch {
      return false;
    }
  }

  /** /resume's Space on a Codex thread: your prompts, Codex's replies and its tool calls by name (thread/read). */
  async previewThread(threadId: string): Promise<{ rows: { role: 'user' | 'assistant' | 'tool'; text: string }[]; count: number } | null> {
    try {
      await this.start();
      const r = await this.srv!.request<{ thread: { turns?: { items?: any[] }[] } }>('thread/read', { threadId, includeTurns: true });
      const rows: { role: 'user' | 'assistant' | 'tool'; text: string }[] = [];
      for (const t of r.thread.turns ?? [])
        for (const it of t.items ?? []) {
          if (it.type === 'userMessage') {
            const text = (it.content ?? []).map((c: { type: string; text?: string; name?: string }) => (c.type === 'text' ? c.text : c.type === 'skill' ? `/${c.name}` : '')).filter(Boolean).join(' ');
            if (text) rows.push({ role: 'user', text });
          } else if (it.type === 'agentMessage' && it.phase !== 'commentary' && it.text) rows.push({ role: 'assistant', text: it.text });
          else if (it.type === 'commandExecution') rows.push({ role: 'tool', text: `Bash(${shortCommand(it.command ?? '')})` });
          else if (it.type === 'fileChange') rows.push({ role: 'tool', text: `Update(${relPath(it.changes?.[0]?.path ?? '', this.cwd)})` });
          else if (it.type === 'mcpToolCall') rows.push({ role: 'tool', text: `${it.server}:${it.tool}` });
        }
      return { rows: rows.slice(-200), count: rows.length };
    } catch {
      return null;
    }
  }

  /** Codex's saved threads in this folder, newest first (thread/list), for /resume. */
  async listThreads(): Promise<CodexThread[]> {
    if (this.opts.noClaude) return [];
    try {
      await this.start();
      type T = { id: string; preview: string; name?: string | null; updatedAt?: number; createdAt?: number; cwd?: string };
      // Archived ones too, marked: /resume hides them until ctrl+s.
      const page = (archived: boolean) => this.srv!.request<{ data: T[] }>('thread/list', { cwd: this.longCwd(), sortKey: 'updated_at', limit: 100, archived }).then((r) => (r.data ?? []).map((t) => ({ t, archived })));
      const all = (await Promise.all([page(false), page(true).catch(() => [])])).flat().sort((a, b) => (b.t.updatedAt ?? 0) - (a.t.updatedAt ?? 0));
      return all.map(({ t, archived }) => ({ id: t.id, title: (t.name || t.preview || '(no prompt)').replace(/\s+/g, ' ').slice(0, 200), modified: (t.updatedAt ?? t.createdAt ?? 0) * 1000, cwd: t.cwd, ...(archived ? { archived } : {}) }));
    } catch {
      return [];
    }
  }

  pendingPlan(): ResumePlan | undefined {
    // A fork no prompt has started yet: a restart forks again at the same place.
    if (!this.threadId && this.forkPlan) return { sessionId: this.forkPlan.threadId, at: this.forkPlan.lastTurnId, fork: true };
    return this.threadId ? { sessionId: this.threadId } : undefined;
  }

  dispose() {
    this.disposed = true;
    this.own.forget(this.state.queue);
    this.auto.stop();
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
    if (m !== 'default') this.state.model = m;
    this.emit();
  }
  setEffort(e: State['effort']) {
    this.state.effort = e;
    this.emit();
  }
  setThinking(on: boolean) {
    this.state.thinking = on ? undefined : false;
    this.emit();
  }
  setPermissionMode(mode: State['mode']) {
    if (mode === 'bypassPermissions' && !this.state.canBypass) return;
    this.state.mode = MODES.includes(mode) || mode === 'bypassPermissions' ? mode : 'default';
    this.emit();
  }
  cycleMode() {
    const cycle: State['mode'][] = this.state.canBypass ? [...MODES, 'bypassPermissions'] : MODES;
    this.setPermissionMode(cycle[(cycle.indexOf(this.state.mode) + 1) % cycle.length]);
  }

  // ---------------------------------------------------------------- the rest of the seam: small or absent on Codex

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
    this.note(NOT_ON_CODEX(what));
  }
  /**
   * A '!' command: run here in PowerShell (as the Claude engine runs it), its row in the chat, command and output
   * to Codex with your next message. No turn, no approval box.
   */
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
  /** /btw: a side question to an ephemeral fork of the thread in a second app-server, read-only, never approving
   *  anything; nothing reaches this thread. */
  async btw(question: string, signal?: AbortSignal): Promise<{ text?: string; error?: string }> {
    if (this.opts.noClaude) return { error: `${this.opts.noClaude}: Codex not started` };
    if (!this.threadId) return { error: 'Ask after the first message: there is no conversation yet.' };
    const s = new AppServer();
    let text = '';
    let fork: string | undefined;
    let done!: () => void;
    const ended = new Promise<void>((res) => (done = res));
    s.onNotify = (m, p) => {
      if (p?.threadId && fork && p.threadId !== fork) return;
      if (m === 'item/completed' && p.item?.type === 'agentMessage' && p.item.phase !== 'commentary') text = p.item.text ?? text;
      if (m === 'turn/completed') done();
    };
    s.onExit = () => done();
    s.onRequest = () => ({ decision: 'decline' });
    const stop = () => s.close('Stopped.');
    signal?.addEventListener('abort', stop);
    try {
      await s.request('initialize', { clientInfo: { name: 'preamp', title: APP_NAME, version: '1' } });
      s.notify('initialized');
      const ro = { approvalPolicy: 'never', sandbox: 'read-only', cwd: this.longCwd() };
      const r = await s.request('thread/fork', { threadId: this.threadId, ephemeral: true, ...ro }).catch(() => s.request('thread/fork', { threadId: this.threadId, ...ro }));
      fork = r.thread.id;
      await s.request('turn/start', {
        threadId: fork,
        input: [{ type: 'text', text: `A side question; answer it briefly from what you already know of this conversation, without tools and without changing anything:\n\n${question}`, text_elements: [] }],
        approvalPolicy: 'never',
        sandboxPolicy: { type: 'readOnly', networkAccess: false },
        ...(this.state.modelChoice !== 'default' ? { model: this.state.modelChoice } : {}),
      });
      await ended;
      return text.trim() ? { text: text.trim() } : { error: signal?.aborted ? 'Stopped.' : 'No answer came back.' };
    } catch (e) {
      return { error: signal?.aborted ? 'Stopped.' : (e as Error).message };
    } finally {
      signal?.removeEventListener('abort', stop);
      s.close();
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

  /** show_code (through the MCP bridge) drew a step. */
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
  /** /add-dir: one more folder Codex may edit in, from the next turn on (turn/start's writableRoots). */
  addDir(dir: string) {
    if (this.state.addDirs.some((d) => d.toLowerCase() === dir.toLowerCase())) return false;
    this.state.addDirs = [...this.state.addDirs, dir];
    this.emit();
    return true;
  }
  removeDir(dir: string) {
    const next = this.state.addDirs.filter((d) => d.toLowerCase() !== dir.toLowerCase());
    if (next.length === this.state.addDirs.length) return false;
    this.state.addDirs = next;
    this.emit();
    return true;
  }
  private nativeCommands() {
    return [...OWN_COMMANDS, ...this.skills.map((s) => ({ name: s.name, description: `${s.shortDescription || s.description} (skill)`, argumentHint: '' }))];
  }
  /** The / menu: Codex's skills for this folder (skills/list) and /compact. */
  async loadCommands() {
    if (this.opts.noClaude) return;
    try {
      await this.start();
      const r = await this.srv!.request<{ data: { cwd: string; skills: Skill[] }[] }>('skills/list', { cwds: [this.longCwd()] });
      this.skills = (r.data ?? []).flatMap((d) => d.skills ?? []).filter((s) => s.enabled);
    } catch {
      this.skills = [];
    }
    const native = this.nativeCommands();
    this.state.commands = [...native, ...sharedCommands(native, this.opts.playbooks?.() ?? [])];
    this.emit();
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
    const mcp = await readMcp(codexMcpFiles(this.cwd), parseCodexMcp);
    if (!this.disposed && JSON.stringify(mcp) !== JSON.stringify(this.state.mcp)) {
      this.state.mcp = mcp;
      this.emit();
    }
    return mcp;
  }
  async mcpAction() {
    return NOT_ON_CODEX('/mcp');
  }
  async accountInfo(): Promise<AccountSummary | undefined> {
    return undefined;
  }
  async contextReport(): Promise<ContextReport> {
    return { model: this.state.model, used: this.state.ctxTokens, max: this.state.ctxMax, cats: [], mcp: [], memory: [], steps: [], costs: [], totals: [], why: 'Codex reports a total only, no breakdown.' };
  }
  async showContext(cmd: string) {
    const pct = this.state.ctxMax ? Math.round((this.state.ctxTokens / this.state.ctxMax) * 100) : 0;
    this.push({ kind: 'cmd', at: new Date(), text: `Context: ${this.state.ctxTokens.toLocaleString()} of ${this.state.ctxMax.toLocaleString()} tokens (${pct}%). Codex reports a total only, no breakdown.`, cmd });
    this.emit();
    return true;
  }
}
