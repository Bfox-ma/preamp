// A second opinion from another agent (docs/systems/commands.md, Second opinion): one read-only turn on Claude, Codex
// or Antigravity in the session's folder, about a plan or a diff that a session's own agent wrote. The reviewer may
// read the code (Read / Grep / Glob for Claude, Codex's read-only sandbox, Antigravity's plan mode with only reads
// allowed) and changes nothing; nothing is saved and nothing reaches the session until the user sends it.
import { query, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { spawn } from 'node:child_process';
import { AGY_MISSING, findAgy } from './agy.js';
import { AppServer, shortCommand } from './codex.js';
import { claudeExecutable } from './session.js';

export type OpinionBy = 'claude' | 'codex' | 'antigravity';
export type OpinionResult = { text?: string; error?: string; model?: string; ms?: number };
export type OpinionOpts = {
  signal?: AbortSignal;
  /** What the reviewer is doing now ('Read src/x.ts', 'git diff'). */
  onProgress?: (line: string) => void;
  /** Claude: the account's environment (its token). */
  env?: Record<string, string>;
  model?: string;
  clientName?: string;
};

const TIMEOUT_MS = 10 * 60_000;
const READ_TOOLS = ['Read', 'Grep', 'Glob'];

/** The words for the reviewer: who wrote the plan, the plan, and how to answer. */
export function planPrompt(plan: string, author: string): string {
  return [
    `${author} wrote the plan below for the code in this folder and is waiting for approval. Give a second opinion before it is carried out.`,
    'Read the code it touches as much as you need (read-only: change nothing). Then answer briefly, most important first:',
    '- what is wrong or would not work, with file and symbol;',
    '- what is missing (cases, callers, tests, migrations, docs);',
    '- what is risky or over-built, and what you would do instead.',
    'Skip praise and restating the plan. If it is sound, say so in one line and name anything worth checking.',
    '',
    '<plan>',
    plan.trim(),
    '</plan>',
  ].join('\n');
}

/** A question another session (or you, with /ask) puts to this agent: answer it from the code, read-only. */
export function consultPrompt(question: string, author: string, files: string[] = []): string {
  return [
    `${author} is working in this folder and asks you for a second opinion. Read the code you need to answer well (read-only: change nothing).`,
    'Answer briefly and concretely, most important first, with file and symbol where it matters. If the idea is sound, say so in one line and name what is worth checking; if it is not, say what you would do instead.',
    ...(files.length ? ['', `Read these first: ${files.slice(0, 20).join(', ')}`] : []),
    '',
    '<question>',
    question.trim(),
    '</question>',
  ].join('\n');
}

/** A diff review for Claude and Antigravity (Codex has its own review mode); instructions already hold the diff. */
export function changesPrompt(instructions: string, author: string): string {
  return [
    `${author} made the changes below in this folder. Review them as a second pair of eyes: read the surrounding code as needed (read-only: change nothing).`,
    'List real problems only (bugs, broken callers, missed cases, security), most important first, each with file and line and why it matters. If nothing is wrong, say so in one line.',
    '',
    instructions,
  ].join('\n');
}

export async function askOpinion(by: OpinionBy, cwd: string, prompt: string, opts: OpinionOpts = {}): Promise<OpinionResult> {
  const t0 = Date.now();
  if (opts.signal?.aborted) return { error: 'Cancelled.' };
  const r = by === 'claude' ? await askClaude(cwd, prompt, opts) : by === 'codex' ? await askCodex(cwd, prompt, opts) : await askAgy(cwd, prompt, opts);
  return { ...r, ms: Date.now() - t0 };
}

async function askClaude(cwd: string, prompt: string, opts: OpinionOpts): Promise<OpinionResult> {
  const abort = new AbortController();
  const onAbort = () => abort.abort();
  opts.signal?.addEventListener('abort', onAbort);
  const timer = setTimeout(onAbort, TIMEOUT_MS);
  async function* input(): AsyncGenerator<SDKUserMessage> {
    yield { type: 'user', message: { role: 'user', content: [{ type: 'text', text: prompt }] }, parent_tool_use_id: null } as SDKUserMessage;
  }
  let text = '';
  let model: string | undefined;
  try {
    const q = query({
      prompt: input(),
      options: {
        cwd,
        ...(opts.model ? { model: opts.model } : {}),
        persistSession: false,
        tools: READ_TOOLS,
        maxTurns: 40,
        abortController: abort,
        settingSources: [],
        settings: { disableAllHooks: true },
        env: opts.env ? { ...process.env, ...opts.env } : undefined,
        pathToClaudeCodeExecutable: claudeExecutable(),
        spawnClaudeCodeProcess: (o) => spawn(o.command, o.args, { cwd: o.cwd, env: o.env, signal: o.signal, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true }),
        canUseTool: async (name, input) => (READ_TOOLS.includes(name) ? { behavior: 'allow', updatedInput: input } : { behavior: 'deny', message: 'Read-only review: only Read, Grep and Glob.' }),
      },
    });
    for await (const m of q) {
      if (m.type === 'system' && m.subtype === 'init') model = m.model;
      else if (m.type === 'assistant' && m.parent_tool_use_id === null) {
        for (const b of m.message.content) {
          if (b.type === 'tool_use') opts.onProgress?.(`${b.name} ${String((b.input as Record<string, unknown>)?.file_path ?? (b.input as Record<string, unknown>)?.pattern ?? '')}`.trim());
        }
        const t = m.message.content.map((b) => (b.type === 'text' ? b.text : '')).join('').trim();
        if (t) text = t;
      } else if (m.type === 'result') {
        if (m.subtype === 'success' && m.is_error) return { error: m.result?.trim() || 'Claude stopped with an error.' };
        if (m.subtype === 'success' && m.result?.trim()) text = m.result.trim();
        break;
      }
    }
  } catch (err) {
    return { error: opts.signal?.aborted ? 'Cancelled.' : err instanceof Error ? err.message : String(err) };
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener('abort', onAbort);
  }
  return text ? { text, model } : { error: 'No answer came back.' };
}

async function askCodex(cwd: string, prompt: string, opts: OpinionOpts): Promise<OpinionResult> {
  const s = new AppServer();
  let text = '';
  let stopped: string | undefined;
  let done!: (why?: string) => void;
  const ended = new Promise<string | undefined>((res) => (done = res));
  s.onNotify = (m, p) => {
    if (m === 'item/started' && p.item?.type === 'commandExecution' && p.item.command) opts.onProgress?.(shortCommand(p.item.command));
    else if (m === 'item/completed' && p.item?.type === 'agentMessage' && p.item.phase !== 'commentary') text = p.item.text ?? text;
    else if (m === 'error' && !p.willRetry) done(p.error?.message ?? 'Codex reported an error.');
    else if (m === 'turn/completed') done(p.turn?.status === 'failed' ? (p.turn.error?.message ?? 'The review failed.') : undefined);
  };
  s.onExit = (why) => done(stopped ?? why);
  s.onRequest = () => ({ decision: 'decline' });
  const stop = (why: string) => ((stopped ??= why), s.close(why));
  const onAbort = () => stop('Cancelled.');
  opts.signal?.addEventListener('abort', onAbort);
  const timer = setTimeout(() => stop('The review took too long and was stopped.'), TIMEOUT_MS);
  try {
    await s.request('initialize', { clientInfo: { name: opts.clientName ?? 'preamp', title: opts.clientName ?? 'preamp', version: '1' } });
    s.notify('initialized');
    const started = await s.request('thread/start', { cwd, sandbox: 'read-only', approvalPolicy: 'never', ephemeral: true });
    await s.request('turn/start', {
      threadId: started.thread.id,
      input: [{ type: 'text', text: prompt, text_elements: [] }],
      approvalPolicy: 'never',
      sandboxPolicy: { type: 'readOnly', networkAccess: false },
      ...(opts.model ? { model: opts.model } : {}),
    });
    const err = await ended;
    if (err && !text.trim()) return { error: stopped ?? err };
    return text.trim() ? { text: text.trim(), model: started.model } : { error: stopped ?? 'No answer came back.' };
  } catch (e) {
    return { error: stopped ?? (e as Error).message };
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener('abort', onAbort);
    s.close();
  }
}

/** ACP tool kinds a read-only reviewer may use. */
const AGY_READ = new Set(['read', 'search', 'think', 'fetch']);
/** Commands that only read: agy looks around with the shell (a refused call ends its turn), so these may run. */
const READ_VERBS = new Set(['get-childitem', 'gci', 'ls', 'dir', 'get-content', 'gc', 'cat', 'type', 'select-object', 'select', 'select-string', 'sls', 'where-object', 'where', '?', 'sort-object', 'sort', 'measure-object', 'measure', 'format-table', 'ft', 'format-list', 'fl', 'findstr', 'rg', 'grep', 'head', 'tail', 'wc', 'test-path', 'resolve-path', 'get-item', 'gi', 'tree', 'pwd', 'get-location', 'out-string', 'find']);
const READ_GIT = new Set(['status', 'diff', 'log', 'show', 'ls-files', 'grep', 'blame', 'rev-parse', 'branch', 'remote', 'config']);
const GIT_BRANCH_FLAG = /^-(?:a|r|v|vv|l|-(?:all|remotes|verbose|list|show-current|merged|no-merged|contains|sort(?:=.*)?|format(?:=.*)?))$/;
/** True when every part of a shell line only reads (no redirection, no substitution, no scriptblocks, known verbs). */
export function readOnlyCommand(cmd: string): boolean {
  if (/[>`{}]|\$\(|\bset-|\bremove-|\bnew-|\bout-file|\badd-content|\bcopy-|\bmove-|\brename-/i.test(cmd)) return false;
  return cmd
    .split(/\|\||&&|[|;&]/)
    .map((p) => p.trim())
    .filter(Boolean)
    .every((part) => {
      const tokens = part.split(/\s+/);
      const [verb, sub, ...rest] = tokens;
      const v = verb.toLowerCase().replace(/\.exe$/, '');
      if (v === 'git') {
        const s = (sub ?? '').toLowerCase();
        if (!READ_GIT.has(s) || /--output/i.test(part)) return false;
        if (s === 'config') return /^--get(?:-all|-regexp)?$|^-l$|^--list$/i.test(rest[0] ?? '');
        if (s === 'remote') return !rest.length || /^(-v|--verbose|show|get-url)$/i.test(rest[0]);
        if (s === 'branch') {
          let takeArg = false;
          for (const tok of rest) {
            if (takeArg) {
              takeArg = false;
              continue;
            }
            if (!GIT_BRANCH_FLAG.test(tok)) return false;
            if (/^-(?:l|-(?:list|merged|no-merged|contains|sort|format))$/.test(tok)) takeArg = true;
          }
          return true;
        }
        return true;
      }
      return READ_VERBS.has(v);
    });
}

async function askAgy(cwd: string, prompt: string, opts: OpinionOpts): Promise<OpinionResult> {
  const s = new AppServer({ exe: findAgy(), args: ['acp'], name: 'Antigravity', missing: AGY_MISSING });
  let text = '';
  let final = '';
  let afterTool = false;
  let sid: string | undefined;
  let model: string | undefined;
  let stopped: string | undefined;
  let refused: string | undefined;
  s.onNotify = (m, p) => {
    if (m !== 'session/update' || (sid && p?.sessionId !== sid)) return;
    const u = p.update ?? {};
    if (u.sessionUpdate === 'agent_message_chunk') {
      const chunk = String(u.content?.text ?? '');
      if (afterTool && chunk.trim()) {
        text = '';
        afterTool = false;
      }
      text += chunk;
      if (text.trim()) final = text;
    } else if (u.sessionUpdate === 'tool_call') {
      afterTool = true;
      if (u.title) opts.onProgress?.(String(u.title));
    }
  };
  // Reads go ahead; anything that would change something is refused.
  s.onRequest = (method, p) => {
    const options: { optionId: string; kind: string }[] = p?.options ?? [];
    const pick = (k: string) => options.find((o) => o.kind === k);
    const t = p?.toolCall ?? {};
    const cmd = String(t.args?.CommandLine ?? t.rawInput?.CommandLine ?? '');
    const read = AGY_READ.has(String(t.kind ?? '')) || (!!cmd && readOnlyCommand(cmd));
    if (!read) refused = cmd || String(t.title ?? t.name ?? 'a change');
    const o = method === 'session/request_permission' ? (read ? pick('allow_once') : (pick('reject_once') ?? pick('reject_always'))) : undefined;
    return o ? { outcome: { outcome: 'selected', optionId: o.optionId } } : { outcome: { outcome: 'cancelled' } };
  };
  const stop = (why: string) => ((stopped ??= why), s.close(why));
  const onAbort = () => stop('Cancelled.');
  opts.signal?.addEventListener('abort', onAbort);
  const timer = setTimeout(() => stop('The review took too long and was stopped.'), TIMEOUT_MS);
  try {
    await s.request('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: { name: opts.clientName ?? 'preamp', title: opts.clientName ?? 'preamp', version: '1' } });
    const r = await s.request('session/new', { cwd, mcpServers: [] });
    sid = r.sessionId;
    model = r.models?.currentModelId;
    if (opts.model) await s.request('session/set_model', { sessionId: sid, modelId: opts.model }).catch(() => {});
    await s.request('session/set_mode', { sessionId: sid, modeId: 'plan' }).catch(() => {});
    await s.request('session/prompt', { sessionId: sid, prompt: [{ type: 'text', text: prompt }] });
    void s.request('session/close', { sessionId: sid }).catch(() => {});
    return final.trim() ? { text: final.trim(), model: opts.model ?? model } : { error: stopped ?? (refused ? `Antigravity stopped when a step that could change something was refused: ${refused}` : 'No answer came back.') };
  } catch (e) {
    return { error: stopped ?? (e as Error).message };
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener('abort', onAbort);
    setTimeout(() => s.close(), 500);
  }
}
