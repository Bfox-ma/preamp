// Walkthrough mode: an in-process MCP server (standard MCP, so any engine can use it) whose tool show_code
// lets Claude drive the preview column: open a file, highlight a range, attach a note. Its second tool, draft
// (ADR 0025), shows an editable draft card in the transcript. Both are display only: they never change files,
// so sessions allow them without a prompt.
import { createSdkMcpServer, tool, type McpSdkServerConfigWithInstance } from '@anthropic-ai/claude-agent-sdk';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { z } from 'zod';
import {
  ASK_SESSION,
  COUNCIL,
  CONSULT_AGENT,
  WORK_WITH,
  SPAWN_AGENT,
  WAIT_SESSIONS,
  WATCH_SESSION,
  LINK_SESSIONS,
  TEAM_NOTE,
  UPDATE_GOAL,
  PROPOSE_GOAL_PLAN,
  COMPLETE_GOAL,
  ESCALATE_GOAL,
  CLAIM_FILES,
  CODE_MAP,
  DEV_SERVER,
  DRAFT,
  PIN_CARD,
  RECALL,
  REQUEST_ENV,
  RUN_CHECK,
  SESSIONS,
  SHOW_CODE,
  WALK_SERVER,
} from './tools.js';
import { DRAFT_DESCRIPTION } from './draft.js';
import type { CriterionUpdate } from './goal.js';

/** One step: a highlighted range with Claude's note. file is absolute; rel is relative to the session folder.
 *  n: Claude's own step number (a step that failed validation leaves a gap; the header follows Claude). */
export type WalkStep = { file: string; rel: string; start: number; end: number; note: string; n?: number };
/** The session's walkthrough: its steps so far, the one on screen, and whether the panel is open. */
export type Walkthrough = {
  title?: string;
  /** Numbered steps, in Claude's step order. */
  steps: WalkStep[];
  /** How many steps Claude said there will be (total_steps), when it said. */
  total?: number;
  /** The step on screen (index into steps). */
  at: number;
  /** A single view (show_code without a step number) shown over a walkthrough; Prev / Next leave it. */
  single?: WalkStep;
  open: boolean;
};

/** Where the step goes: step n of total, or a single view when Claude gave no step number. */
export type WalkPlace = { step?: number; total?: number; title?: string };

/** The project tools (docs/systems/projects.md): search the project's history, read its code map, claim files, run the check, and orchestration. */
/** What the app answers a tool call with. */
export type ToolReply = { ok: boolean; text: string };
export type ProjectAsk =
  | { kind: 'env'; names: string[]; reason: string }
  | { kind: 'recall'; query: string }
  | { kind: 'map'; path?: string }
  | { kind: 'claim'; paths: string[]; release?: boolean }
  | { kind: 'check' }
  | { kind: 'pin'; title: string; detail?: string; until?: string; percent?: number; minutes?: number; clear?: boolean }
  | { kind: 'council'; question: string; rounds?: number }
  | { kind: 'consult'; agent: 'claude' | 'codex' | 'antigravity'; question: string; files?: string[]; model?: string }
  | { kind: 'work'; session: string; action: 'inspect' | 'ask' | 'message' | 'stop' | 'check'; message?: string; includeDiff?: boolean; turns?: number; watch?: boolean }
  | { kind: 'watch'; session: string; active: boolean; events?: ('done' | 'error' | 'waiting')[]; note?: string }
  | { kind: 'link'; sessions: string[]; mode: 'peers' | 'worker' | 'unlink'; reason?: string }
  | { kind: 'note'; action: 'read' | 'append' | 'set'; content?: string; heading?: string }
  | { kind: 'goal'; op: 'update'; criteria?: CriterionUpdate[]; review?: { worker?: string; verdict: 'revise' | 'ok'; summary: string } }
  | { kind: 'goal'; op: 'plan'; plan: string }
  | { kind: 'goal'; op: 'complete'; summary: string; criteria: CriterionUpdate[]; reviewedFiles: string[]; caughtAndFixed?: string[] }
  | { kind: 'goal'; op: 'escalate'; question: string; recommendation?: string; options?: string[] }
  | { kind: 'spawn'; engine: 'claude' | 'codex' | 'antigravity'; task: string; name?: string; worktree?: boolean; folder?: string; mode?: string; model?: string; effort?: string; role?: string; peers?: string[]; watch?: boolean }
  | { kind: 'wait'; sessions: string[]; mode: 'all' | 'any'; timeoutSeconds?: number };
const REQUEST_ENV_DESCRIPTION = `Ask the user to let this session use secrets they saved in the app (a database URL, an API key), by variable name. The user sees the names and your reason and decides each time. On yes they are put in the environment of what you start with dev_server from then on (and of the user's own ! commands), never in your own shell tool; you never see a value, and it is hidden in the output you read. Use it when a server or script you start needs a credential. Never ask the user to paste a secret in the chat, and never write one to a file.`;
const COUNCIL_DESCRIPTION = `Convene the user's Council: two to six AI agents (Claude, Codex, Antigravity, on the user's accounts) read this folder's code, read-only, debate one question turn by turn, answer each other, and write a verdict: the route most of them back, its steps, and the dissent. Takes several minutes and spends tokens on every seat, so use it only when the user asks for a council (or types /council), never on your own. The seats do not see this conversation: question must stand alone, with the goal, the constraints, what was decided already and the files that matter. rounds: 1-5 (default 3). Answers with the verdict and where the room stood; the user watches the debate live on the Council screen.`;
const CONSULT_DESCRIPTION = `Ask another AI agent (Claude, Codex or Antigravity, on the user's accounts) for a read-only second opinion in this session's folder: it reads the real files, changes nothing, and answers briefly. It does not see this conversation, so the question must stand alone: the goal, the constraints, your hypothesis or design, and what you want checked. files: paths (relative to the folder) it should read first. Use it when the user asks you to consult or check with another agent, or when you are genuinely stuck or about to make a risky design call; not for routine work. Takes a minute or a few and spends that agent's tokens.`;
const WORK_WITH_DESCRIPTION = `Work with another open session in this app (any engine: Claude, Codex or Antigravity), by its name (a close match is fine). action inspect (default): its engine, folder, branch or worktree, state, what it is doing, its last reply, the files it edited, its last commits, and its uncommitted diff or, with nothing uncommitted, its latest commit's (include_diff, default true, capped); turns: 2 to 8 adds its last turns, to catch up on a session you join midway. action ask: a side question it answers from its own conversation without being interrupted (like ask_session). action message: types message into its prompt as its next message, marked as from you; it waits its turn if that session is busy; watch: true also starts watching it (watch_session). action stop: interrupts its running turn. action check: runs the project's check in its folder (a worker's worktree) and returns pass or fail with the end of the output. message, stop and check need the user's permission unless they allowed orchestration in this session or the session is your own worker or linked with you (link_sessions). Messages between peers are limited per user prompt. Use the sessions tool to see the names.`;
const WATCH_DESCRIPTION = `Watch another open session without waiting on it: you carry on (or end your turn), and the app sends you an update as a new message when it finishes a turn, stops with an error, or waits on the user. Use it when the user asks you to observe, review or guide a session as it works; use wait_for_sessions instead when you need the result inside this turn. After setting it, end your turn: do not poll. active: false stops it. on_events: which of done, error, waiting (default all). note: what to check when woken, given back with each update. The user is asked first unless the session is linked with you or they allowed orchestration. Updates pause after 12 until the user writes to you.`;
const LINK_DESCRIPTION = `Link open sessions so they can work together. mode peers (default): 2 to 4 sessions, by id or name, become peers under you: each is told who the others are, and they may message each other without asking the user, up to 6 messages per user prompt. mode worker: the sessions named become your workers, as if you had started them. mode unlink: removes the links between the sessions named (or, with one, all its links to your team). reason: one line they are told. The user is asked first for sessions that are not already yours.`;
const NOTE_DESCRIPTION = `Your team's shared note (markdown, at most 16,000 characters): one per orchestrator and its workers and peers; the user reads and edits it too. action read (default); append adds content under your name and the time, with an optional heading: use it for contracts, decisions, findings and checklists; set replaces the whole note, for the orchestrator to organise or prune. Read it before you start on shared work.`;
const SPAWN_DESCRIPTION = `Start a worker: a new session in this app on Claude, Codex or Antigravity that works on a task while you carry on. It runs in its own git worktree of this repo by default (worktree: false to share the folder), in your project, marked as your worker; it does not see this conversation, so task must stand alone (goal, files, constraints, how to know it is done). Returns at once with its session id, name, branch and folder; use wait_for_sessions to wait for it, work_with_session to check on or message it. The user is asked first unless they allowed orchestration in this session. role: what it is for ("Implementation"). peers: other sessions, by id or name, it works with; each is told about the other. watch: true sends you an update when it finishes or needs the user (watch_session), so you can end your turn. At most 4 open workers; workers cannot start workers; nothing is merged for you (the user merges). Use it when the user asks for parallel or cross-engine work, not for small steps you can do yourself.`;
const WAIT_DESCRIPTION = `Wait for sessions (your workers, or any open session, by id or name) to finish their turn, without polling. mode all (default): until every one is done or waiting on the user; any: until the first is. timeout_seconds: default 180, at most 300; on a timeout it says which are still running, so call it again to keep waiting. Each finished session comes back with its state, the end of what it said, the files it changed, its branch and how many commits it is ahead.`;
const RECALL_DESCRIPTION = `Search what this project has already done before you explore: commit messages, and past conversations (titles, and what the user and Claude said in them). Use it first when a task touches something that may have been worked on before ("tuner dial hover", "why no header"").`;
const CODE_MAP_DESCRIPTION = `The project's code map: every tracked source file with its one-line purpose and the names it exports, grouped by folder (kept in .claude/map.md, rebuilt when HEAD moves). Read it instead of listing and opening files to find where something lives. path: a folder to show just that part.`;
const CLAIM_FILES_DESCRIPTION = `Say which files you are about to edit, so other sessions in this project are warned before they touch them (the sessions tool shows claims; a session editing a file you claimed is told). Claim before a set of edits; release when done (release: true, with the paths or none for all). Claims end when your session closes.`;
const RUN_CHECK_DESCRIPTION = `Run the project's check (the "check" command in the repo's .claude/project.json that says work here is done, like "npm run check") in this session's folder and get pass or fail with the end of its output. Run it before you mark a task done or say you are finished.`;
const PIN_CARD_DESCRIPTION = `Pin a small card to the app's suggestions widget (top of Details) for something the user will want to watch over the next while and act on: a countdown to a time that matters (a usage reset, a deploy, a job you scheduled), the progress of a long run you started, or a thing to come back to. Use it rarely: never for status you can just say in your reply, never for routine progress. One card per session; pinning again replaces it; clear: true removes it (do that when it no longer matters). title: a few words. detail: one line. until: a time as HH:MM (24h, local) for a countdown. percent: 0-100 for progress. minutes: how long it stays (default 120).`;
/** An ask_session call: which session, and the question. */
export type SessionAsk = { session: string; question: string };

const SESSIONS_DESCRIPTION = `Who else is working in this project right now: each other open session's name, state (working, waiting on the user, done, idle), what it is doing, and the files it has edited. Check it before starting on something or editing shared files, so two sessions do not do the same work or edit the same file; ask one with ask_session.`;

const ASK_DESCRIPTION = `Ask another open session in this app a question and get its answer back. It answers from its own conversation (what it has already read and done), without tools, as a side question that does not interrupt its work and is not saved into it. Use it to borrow another session's findings instead of exploring the same code again, or when the user writes @session(<name>) or @<session name>.

session: the other session's name as the user sees it (a close match is fine). question: self-contained; the other session does not see this conversation.`;

/** A dev_server call, as the session hands it to the app (folder resolved against the session folder). */
export type ServerAsk = { action: 'start' | 'stop' | 'list' | 'logs'; command?: string; name?: string; folder: string; kind?: 'frontend' | 'backend' };

const SERVER_DESCRIPTION = `Start, list, read the logs of, or stop a local dev server (Vite, uvicorn, Next, any long-running command that listens on a port). Use this instead of starting a dev server through Bash or PowerShell: the app picks a free port that no other session or project uses (the same one this folder had last time when it is free), sets the browser tab title, runs the server outside your shell, waits until it listens and returns the URL. It keeps running after your turn, shows in the session's servers, and stops when the session closes.

- start: command is the shell command (cmd.exe) to run, with {port} where the port goes, e.g. "npx vite --port {port} --strictPort" or "uvicorn app.main:app --reload --port {port}". Without {port}, Vite and uvicorn get the flag added and everything else gets a PORT environment variable. folder: where to run it, relative to the session folder (default the session folder). name: a short name such as "frontend" or "backend"; starting a name that already runs restarts it. kind: 'frontend' (ports 5170-5199) or 'backend' (8000-8099), guessed from the command when left out.
- logs: the server's last output and its log file path (read the file for more).
- list: this session's servers.
- stop: stop the named server.
Tell the user the URL on its own line when a server starts.`;

const MAX_BYTES = 2 * 1024 * 1024;

/** A file inside root (real paths, so links pointing out are refused), with its line count; or why not. */
function resolveInside(root: string, file: string): { abs: string; rel: string; lines: number } | string {
  let rootReal: string;
  let abs: string;
  try {
    rootReal = realpathSync.native(root);
    abs = realpathSync.native(isAbsolute(file) ? file : resolve(root, file));
  } catch {
    return `File not found: ${file}`;
  }
  const rel = relative(rootReal, abs);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return `${file} is outside the session folder (${root})`;
  const st = statSync(abs);
  if (!st.isFile()) return `${file} is not a file`;
  if (st.size > MAX_BYTES) return `${file} is too large to show (over 2 MB)`;
  const text = readFileSync(abs, 'utf8');
  if (text.includes('\u0000')) return `${file} is a binary file`;
  const lines = text.replace(/\r?\n$/, '').split(/\r?\n/).length;
  return { abs, rel: rel.replace(/\\/g, '/'), lines };
}

const DESCRIPTION = `Show the user a range of code in the code panel beside the chat: opens the file, highlights start_line to end_line and shows your note next to it. Display only (it never changes files).

Use it to:
- walk the user through code or through changes step by step: one call per step, in reading order, with step and total_steps set (step 1 starts a new walkthrough). Write one or two sentences of narration in your reply before each call; the user can page back and forth through the steps and ask questions about the one on screen.
- point at one place ("where does X happen?"): a single call without step numbers.

Keep each range focused (a function or a block, not a whole file) and each note short: what to notice in the highlighted lines, in 1-3 sentences.`;

const CRITERION = z.object({ index: z.number().int().min(1).describe('Its number, from 1'), status: z.enum(['open', 'met', 'blocked']), evidence: z.string().optional().describe('The file, commit or test that shows it') });
const goalReply = (r: ToolReply) => ({ content: [{ type: 'text' as const, text: r.text }], isError: !r.ok });

/**
 * The MCP server for one session. root: the session folder (files are confined to it). onShow records a
 * valid step (the session's state); the tool's reply tells Claude what the user now sees, or what was wrong.
 */
export function walkServer(
  root: string,
  onShow: (step: WalkStep, place: WalkPlace) => void,
  onServer?: (ask: ServerAsk) => Promise<{ ok: boolean; text: string }>,
  onAsk?: (ask: SessionAsk) => Promise<{ ok: boolean; text: string }>,
  onSessions?: () => Promise<{ ok: boolean; text: string }>,
  onProject?: (ask: ProjectAsk) => Promise<ToolReply>,
  /** A worker (spawned by another session): no spawn_agent, watch_session, link_sessions or goal tools, so orchestration stays one level deep (ADR 0032). */
  worker?: boolean,
): McpSdkServerConfigWithInstance {
  return createSdkMcpServer({
    name: WALK_SERVER,
    version: '1.0.0',
    alwaysLoad: true,
    tools: [
      tool(
        SHOW_CODE,
        DESCRIPTION,
        {
          file: z.string().describe('Path of the file, relative to the working directory'),
          start_line: z.number().int().min(1).describe('First line to highlight (1-based)'),
          end_line: z.number().int().min(1).describe('Last line to highlight (inclusive)'),
          note: z.string().describe('What to notice in these lines, 1-3 sentences'),
          step: z.number().int().min(1).optional().describe("This step's number in a walkthrough (1 starts a new one); omit for a single view"),
          total_steps: z.number().int().min(1).optional().describe('How many steps the walkthrough will have'),
          title: z.string().optional().describe('Short title for the walkthrough (with step 1)'),
        },
        async (a) => {
          const fail = (text: string) => ({ content: [{ type: 'text' as const, text }], isError: true });
          const f = resolveInside(root, a.file);
          if (typeof f === 'string') return fail(f);
          if (a.start_line > f.lines) return fail(`start_line ${a.start_line} is past the end of ${f.rel} (${f.lines} lines)`);
          if (a.end_line < a.start_line) return fail('end_line is before start_line');
          const end = Math.min(a.end_line, f.lines);
          onShow({ file: f.abs, rel: f.rel, start: a.start_line, end, note: a.note.trim() }, { step: a.step, total: a.total_steps, title: a.title });
          const where = a.step ? ` (step ${a.step}${a.total_steps ? ` of ${a.total_steps}` : ''})` : '';
          return { content: [{ type: 'text' as const, text: `Showing ${f.rel}:${a.start_line}-${end}${where} to the user with your note.` }] };
        },
        { annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false } },
      ),
      // ADR 0025: an editable draft card in the transcript. Display only; the session draws it from the call's input.
      tool(
        DRAFT,
        DRAFT_DESCRIPTION,
        {
          kind: z
            .enum(['email', 'message', 'text'])
            .describe("'email' (has to / subject), 'message' (chat, text message, comment, reply) or 'text' (a post, PR description, anything else)"),
          body: z.string().describe('The full text of the draft, plain text (no markdown fences)'),
          to: z.string().optional().describe('Recipient(s), comma-separated: email addresses for an email, a name for a message'),
          cc: z.string().optional().describe('Cc recipients, comma-separated (email)'),
          subject: z.string().optional().describe('Subject line (email)'),
          title: z.string().optional().describe("Short label for the card, e.g. 'reply to Sam' (defaults to kind and recipient)"),
        },
        async () => ({ content: [{ type: 'text' as const, text: 'Draft shown to the user; they can edit it in place.' }] }),
        { annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false } },
      ),
      ...(onProject
        ? [
            tool(
              REQUEST_ENV,
              REQUEST_ENV_DESCRIPTION,
              {
                names: z.array(z.string()).min(1).describe('The variables, like ["DATABASE_URL"]'),
                reason: z.string().describe('Why, in one sentence for the user: what will use it'),
              },
              async (a) => {
                const r = await onProject({ kind: 'env', names: a.names, reason: a.reason });
                return { content: [{ type: 'text' as const, text: r.text }], isError: !r.ok };
              },
              { annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false } },
            ),
            tool(
              COUNCIL,
              COUNCIL_DESCRIPTION,
              {
                question: z.string().describe('The question for the council, self-contained: goal, constraints, decisions so far, files'),
                rounds: z.number().int().min(1).max(5).optional().describe('Debate rounds, 1-5 (default 3)'),
              },
              async (a) => {
                const r = await onProject({ kind: 'council', question: a.question, rounds: a.rounds });
                return { content: [{ type: 'text' as const, text: r.text }], isError: !r.ok };
              },
              { annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false } },
            ),
            tool(
              CONSULT_AGENT,
              CONSULT_DESCRIPTION,
              {
                agent: z.enum(['claude', 'codex', 'antigravity']).describe('Which agent to consult'),
                question: z.string().describe('Self-contained: goal, constraints, your hypothesis, what to check'),
                files: z.array(z.string()).optional().describe('Paths (relative to the folder) it should read first'),
                model: z.string().optional().describe("A model for that agent (default: its own default)"),
              },
              async (a) => {
                const r = await onProject({ kind: 'consult', agent: a.agent, question: a.question, files: a.files, model: a.model });
                return { content: [{ type: 'text' as const, text: r.text }], isError: !r.ok };
              },
              { annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false } },
            ),
            tool(
              WORK_WITH,
              WORK_WITH_DESCRIPTION,
              {
                session: z.string().describe("The other session's name"),
                action: z.enum(['inspect', 'ask', 'message', 'stop', 'check']).optional().describe('What to do (default inspect)'),
                message: z.string().optional().describe('ask: the question, self-contained. message: what to type into it'),
                include_diff: z.boolean().optional().describe('inspect: include its diff (default true)'),
                turns: z.number().int().min(1).max(8).optional().describe('inspect: how many of its last turns to include (default 1: the last reply)'),
                watch: z.boolean().optional().describe('message: also watch it from now on'),
              },
              async (a) => {
                const r = await onProject({ kind: 'work', session: a.session, action: a.action ?? 'inspect', message: a.message, includeDiff: a.include_diff, turns: a.turns, watch: a.watch });
                return { content: [{ type: 'text' as const, text: r.text }], isError: !r.ok };
              },
              { annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false } },
            ),
            ...(worker
              ? []
              : [
                  tool(
                    SPAWN_AGENT,
                    SPAWN_DESCRIPTION,
                    {
                      engine: z.enum(['claude', 'codex', 'antigravity']).describe('Which agent runs the worker'),
                      task: z.string().describe('The task, self-contained'),
                      name: z.string().optional().describe('A short name for the session'),
                      worktree: z.boolean().optional().describe('Its own git worktree (default true in a git repo)'),
                      folder: z.string().optional().describe('A folder relative to yours (default your repo)'),
                      mode: z.enum(['default', 'acceptEdits', 'plan', 'auto']).optional().describe('Its permission mode (default acceptEdits; under a goal, in its own worktree, auto)'),
                      model: z.string().optional().describe('A model for it (default the engine default)'),
                      effort: z.enum(['low', 'medium', 'high', 'xhigh', 'max']).optional().describe('Reasoning effort'),
                      role: z.string().optional().describe('What it is for, in a word or two'),
                      peers: z.array(z.string()).max(3).optional().describe('Open sessions (ids or names) it works with as peers'),
                      watch: z.boolean().optional().describe('Also watch it (default false)'),
                    },
                    async (a) => {
                      const r = await onProject({ kind: 'spawn', ...a });
                      return { content: [{ type: 'text' as const, text: r.text }], isError: !r.ok };
                    },
                    { annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false } },
                  ),
                  tool(
                    WATCH_SESSION,
                    WATCH_DESCRIPTION,
                    {
                      session: z.string().describe("The other session's id or name"),
                      active: z.boolean().optional().describe('false stops watching (default true)'),
                      on_events: z.array(z.enum(['done', 'error', 'waiting'])).optional().describe('Default all three'),
                      note: z.string().optional().describe('What to check when woken'),
                    },
                    async (a) => {
                      const r = await onProject({ kind: 'watch', session: a.session, active: a.active !== false, events: a.on_events, note: a.note });
                      return { content: [{ type: 'text' as const, text: r.text }], isError: !r.ok };
                    },
                    { annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false } },
                  ),
                  tool(
                    LINK_SESSIONS,
                    LINK_DESCRIPTION,
                    {
                      sessions: z.array(z.string()).min(1).max(4).describe('Session ids or names'),
                      mode: z.enum(['peers', 'worker', 'unlink']).optional().describe('Default peers'),
                      reason: z.string().optional().describe('Why, in one line'),
                    },
                    async (a) => {
                      const r = await onProject({ kind: 'link', sessions: a.sessions, mode: a.mode ?? 'peers', reason: a.reason });
                      return { content: [{ type: 'text' as const, text: r.text }], isError: !r.ok };
                    },
                    { annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false } },
                  ),
                  tool(
                    UPDATE_GOAL,
                    'Keep the goal you lead up to date: criteria by number (from 1) with evidence, and each review of a worker (revise sends it back and counts a round). Only while the user has set you a goal ([Goal] message).',
                    {
                      criteria: z.array(CRITERION).optional(),
                      review: z.object({ worker: z.string().optional(), verdict: z.enum(['revise', 'ok']), summary: z.string() }).optional(),
                    },
                    async (a) => goalReply(await onProject({ kind: 'goal', op: 'update', ...a })),
                    { annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false } },
                  ),
                  tool(
                    PROPOSE_GOAL_PLAN,
                    'For a goal that asks for its plan first: show the user the plan and who does what (markdown), then end your turn until it is approved.',
                    { plan: z.string() },
                    async (a) => goalReply(await onProject({ kind: 'goal', op: 'plan', plan: a.plan })),
                    { annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false } },
                  ),
                  tool(
                    COMPLETE_GOAL,
                    'Sign off the goal you lead. The app verifies it (criteria with evidence, workers settled and committed, branches that merge, your inspection after the last edit, the project check on the final code) and says what is missing. May run the check, so it can take minutes.',
                    {
                      summary: z.string().describe('For a user who was away: what was done and what to know'),
                      criteria: z.array(CRITERION),
                      reviewed_files: z.array(z.string()).describe('Changed files you read yourself'),
                      caught_and_fixed: z.array(z.string()).optional().describe('What your reviews caught, one line each'),
                    },
                    async (a) => goalReply(await onProject({ kind: 'goal', op: 'complete', summary: a.summary, criteria: a.criteria, reviewedFiles: a.reviewed_files, caughtAndFixed: a.caught_and_fixed })),
                    { annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false } },
                  ),
                  tool(
                    ESCALATE_GOAL,
                    'Ask the user for a decision on the goal you lead: a real product question, scope that exploded, or a hard blocker. Never to ask whether to continue. Then end your turn.',
                    { question: z.string(), recommendation: z.string().optional().describe('What you would do'), options: z.array(z.string()).max(6).optional() },
                    async (a) => goalReply(await onProject({ kind: 'goal', op: 'escalate', ...a })),
                    { annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false } },
                  ),
                ]),
            tool(
              TEAM_NOTE,
              NOTE_DESCRIPTION,
              {
                action: z.enum(['read', 'append', 'set']).optional().describe('Default read'),
                content: z.string().optional().describe('append, set: the text'),
                heading: z.string().optional().describe('append: a short heading'),
              },
              async (a) => {
                const r = await onProject({ kind: 'note', action: a.action ?? 'read', content: a.content, heading: a.heading });
                return { content: [{ type: 'text' as const, text: r.text }], isError: !r.ok };
              },
              { annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false } },
            ),
            tool(
              WAIT_SESSIONS,
              WAIT_DESCRIPTION,
              {
                sessions: z.array(z.string()).min(1).describe('Session ids or names'),
                mode: z.enum(['all', 'any']).optional().describe('Wait for all (default) or the first'),
                timeout_seconds: z.number().optional().describe('Default 180, at most 300'),
              },
              async (a) => {
                const r = await onProject({ kind: 'wait', sessions: a.sessions, mode: a.mode ?? 'all', timeoutSeconds: a.timeout_seconds });
                return { content: [{ type: 'text' as const, text: r.text }], isError: !r.ok };
              },
              { annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false } },
            ),
            tool(
              RECALL,
              RECALL_DESCRIPTION,
              { query: z.string().describe('A few words: what you are looking for') },
              async (a) => {
                const r = await onProject({ kind: 'recall', query: a.query });
                return { content: [{ type: 'text' as const, text: r.text }], isError: !r.ok };
              },
              { annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false } },
            ),
            tool(
              CODE_MAP,
              CODE_MAP_DESCRIPTION,
              { path: z.string().optional().describe('A folder, like src/main') },
              async (a) => {
                const r = await onProject({ kind: 'map', path: a.path });
                return { content: [{ type: 'text' as const, text: r.text }], isError: !r.ok };
              },
              { annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false } },
            ),
            tool(
              CLAIM_FILES,
              CLAIM_FILES_DESCRIPTION,
              {
                paths: z.array(z.string()).optional().describe('Files (relative to the project) you will edit'),
                release: z.boolean().optional().describe('Release these (or all) instead'),
              },
              async (a) => {
                const r = await onProject({ kind: 'claim', paths: a.paths ?? [], release: a.release });
                return { content: [{ type: 'text' as const, text: r.text }], isError: !r.ok };
              },
              { annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false } },
            ),
            tool(
              RUN_CHECK,
              RUN_CHECK_DESCRIPTION,
              {},
              async () => {
                const r = await onProject({ kind: 'check' });
                return { content: [{ type: 'text' as const, text: r.text }], isError: !r.ok };
              },
              { annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false } },
            ),
            tool(
              PIN_CARD,
              PIN_CARD_DESCRIPTION,
              {
                title: z.string().describe('A few words'),
                detail: z.string().optional().describe('One line'),
                until: z.string().optional().describe('HH:MM (24h, local) for a countdown'),
                percent: z.number().min(0).max(100).optional().describe('0-100 for progress'),
                minutes: z.number().int().min(1).max(1440).optional().describe('How long it stays (default 120)'),
                clear: z.boolean().optional().describe("Remove this session's card"),
              },
              async (a) => {
                const r = await onProject({ kind: 'pin', title: a.title, detail: a.detail, until: a.until, percent: a.percent, minutes: a.minutes, clear: a.clear === true });
                return { content: [{ type: 'text' as const, text: r.text }], isError: !r.ok };
              },
              { annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false } },
            ),
          ]
        : []),
      ...(onSessions
        ? [
            tool(
              SESSIONS,
              SESSIONS_DESCRIPTION,
              {},
              async () => {
                const r = await onSessions();
                return { content: [{ type: 'text' as const, text: r.text }], isError: !r.ok };
              },
              { annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false } },
            ),
          ]
        : []),
      ...(onAsk
        ? [
            tool(
              ASK_SESSION,
              ASK_DESCRIPTION,
              {
                session: z.string().describe("The other session's name"),
                question: z.string().describe('The question, self-contained'),
              },
              async (a) => {
                const r = await onAsk({ session: a.session, question: a.question });
                return { content: [{ type: 'text' as const, text: r.text }], isError: !r.ok };
              },
              { annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false } },
            ),
          ]
        : []),
      ...(onServer
        ? [
            tool(
              DEV_SERVER,
              SERVER_DESCRIPTION,
              {
                action: z.enum(['start', 'stop', 'list', 'logs']).describe('What to do (default start)').optional(),
                command: z.string().optional().describe('start: the command, with {port} where the port goes'),
                name: z.string().optional().describe("A short name, e.g. 'frontend' or 'backend' (default 'dev')"),
                folder: z.string().optional().describe('Where to run it, relative to the session folder (default the session folder)'),
                kind: z.enum(['frontend', 'backend']).optional().describe('Port range: frontend 5170-5199, backend 8000-8099 (guessed from the command)'),
              },
              async (a) => {
                const r = await onServer({
                  action: a.action ?? 'start',
                  command: a.command,
                  name: a.name,
                  folder: a.folder ? resolve(root, a.folder) : root,
                  kind: a.kind,
                });
                return { content: [{ type: 'text' as const, text: r.text }], isError: !r.ok };
              },
              { annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false } },
            ),
          ]
        : []),
    ],
  });
}

/** The step on screen: the single view when one is up, else the walkthrough step at `at`. */
export function shownStep(w: Walkthrough | undefined): WalkStep | undefined {
  return w ? (w.single ?? w.steps[w.at]) : undefined;
}

/** The step count the header shows: Claude's total, or the highest step number seen. */
export function walkCount(w: Walkthrough): number {
  return Math.max(w.total ?? 0, w.steps.length, ...w.steps.map((s) => s.n ?? 0));
}

/**
 * Put a step into the walkthrough. Step 1 (or no walkthrough yet) starts a new one; other numbers slot in by
 * Claude's number (a repeat replaces). No number: a single view, shown over a walkthrough without
 * discarding it (Prev / Next go back to the steps), or on its own when there is none.
 */
export function addStep(w: Walkthrough | undefined, step: WalkStep, place: WalkPlace): Walkthrough {
  const numbered = !!w?.steps.some((s) => s.n);
  if (!place.step) {
    if (w && numbered) return { ...w, single: step, open: true };
    return { steps: [step], at: 0, open: true };
  }
  const fresh = !w || !numbered || place.step === 1;
  const s: WalkStep = { ...step, n: place.step };
  const steps = (fresh ? [] : w.steps.filter((x) => x.n !== place.step)).concat(s).sort((a, b) => (a.n ?? 0) - (b.n ?? 0));
  const total = Math.max(place.total ?? (fresh ? 0 : (w?.total ?? 0)), place.step);
  return { title: place.title?.trim() || (fresh ? undefined : w?.title), steps, total: total || undefined, at: steps.indexOf(s), open: true };
}

/** /council [what to plan]: Claude frames a self-contained question, convenes the Council with the council tool,
 *  and turns the verdict into a plan (no changes until the user says). */
export function councilPrompt(topic: string): string {
  return [
    topic ? `Convene the council to help plan this: ${topic}` : 'Convene the council to help plan what we are working on right now.',
    '',
    `First write the question for the ${COUNCIL} tool. The seats do not see this conversation, so make it stand alone: the goal, the constraints, what we have already decided and why, the options on the table, and the files and symbols that matter. Read what you need to get that right, but keep it to a few paragraphs. Then call ${COUNCIL}.`,
    '',
    'When the verdict comes back, turn it into a plan for me: the route, the steps in order with the files, the dissent and whether it changes anything, and where you disagree with the council and why. Do not change any files until I say go.',
  ].join('\n');
}

/** /walkthrough and /walkthrough review: the prompt Claude gets (the transcript shows the command). */
export function walkthroughPrompt(text: string): string | undefined {
  const c = text.trim().match(/^\/council(?:\s+([\s\S]*))?$/i);
  if (c) return councilPrompt(c[1]?.trim() ?? '');
  const m = text.trim().match(/^\/walkthrough(?:\s+(review))?\s*$/i);
  if (!m) return undefined;
  if (m[1])
    return `Review the current uncommitted changes in this repository as a code review (use git diff, and git status for new files), walking me through them with the ${SHOW_CODE} tool: one step per change or concern, in a sensible reading order, with step and total_steps set. In each note say what changed and flag any risk (bugs, edge cases, missing error handling, security, performance), or say it looks fine. Write a sentence of narration before each step, and finish with a short summary of the risks. If there are no uncommitted changes, say so and stop.`;
  return `Walk me through the changes you made in this session with the ${SHOW_CODE} tool: one step per meaningful change, in a sensible reading order, with step and total_steps set. Highlight the changed lines and say in each note what changed and why. Write a sentence of narration before each step. If you made no changes in this session, say so and stop.`;
}

/** The step on screen, sent ahead of a prompt typed while a walkthrough is open (so "why?" has a subject). A
 *  self-closing hyphenated tag: cleanPrompt() drops it when the conversation is read back. */
export function walkContext(w: Walkthrough | undefined): string | undefined {
  const s = w?.open ? shownStep(w) : undefined;
  if (!s || !w) return undefined;
  const q = (v: string) => v.replace(/"/g, "'");
  const place = !w.single && s.n ? `step="${s.n}" of="${walkCount(w)}" ` : '';
  return `<walkthrough-step ${place}file="${q(s.rel)}" lines="${s.start}-${s.end}"/>`;
}
