/** What single transcript / stream lines mean: prompt cleaning, queued prompts, task notifications, interrupt and denial marks, verdicts, paths. */
import { type ToolResult } from './tools.js';
import { DRAFT_NOTE_RE } from './draft.js';
import { type SubAgent } from './state.js';
import { BASH_TAG } from './shell.js';

/** Prompts the CLI writes into transcripts that the user never typed (command wrappers, reminders). */
export const SYNTHETIC = /^\s*<(command-|local-command|system-reminder|bash-|user-memory|task-notification|tools-used|teammate-message|agent-message)/;
/** An app note for Claude (Session.tellClaude) as a self-closing tag; quotes and angle brackets are dropped so the tag stays one. */
export const noteTag = (text: string) => `<user-action note="${text.replace(/\s+/g, ' ').replace(/"/g, "'").replace(/[<>]/g, '').trim()}"/>`;
/** The summary Claude Code writes as a user line when it compacts a conversation. */
export const COMPACT_MARK = /^\s*This session is being continued from a previous conversation/;
/**
 * A user line's text without the harness's leftovers: reminder blocks and empty or self-closing tags such as
 * '<artifact-content-authored-by-others/>' (harness tags are hyphenated, so typed JSX like '<Button />' stays).
 */
export function cleanPrompt(t: string): string {
  return t
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '')
    .replace(/<earlier-conversation>[\s\S]*?<\/earlier-conversation>\s*/g, '')
    .replace(DRAFT_NOTE_RE, '')
    .replace(/<([a-z]+(?:-[a-z]+)+)(\s[^<>]*)?\/>/g, '')
    .replace(/<([a-z]+(?:-[a-z]+)+)>\s*<\/\1>/g, '')
    .trim();
}
/** A user-role line Claude Code wrote that the user never typed (skill bodies, peer messages, compaction, notifications). */
export const notTyped = (j: { isMeta?: boolean; isCompactSummary?: boolean; origin?: { kind?: string } }) =>
  !!j.isMeta || !!j.isCompactSummary || (!!j.origin?.kind && j.origin.kind !== 'human');

/**
 * A prompt the user typed while Claude was busy: Claude Code writes it as a queued-command attachment (not a
 * user line) when it goes into the running turn. Undefined for anything else, including queued lines the
 * user never typed (task notifications, peer messages). ids: the message id it was sent as, then the line's own.
 */
export function queuedPrompt(j: { type?: string; uuid?: string; isSidechain?: boolean; attachment?: unknown }): { text: string; ids: string[] } | undefined {
  if (j.type !== 'attachment' || j.isSidechain) return undefined;
  const a = j.attachment as { type?: string; prompt?: unknown; source_uuid?: unknown; commandMode?: unknown; isMeta?: boolean; origin?: { kind?: string } } | undefined;
  if (a?.type !== 'queued_command' || notTyped(a) || (a.commandMode !== undefined && a.commandMode !== 'prompt')) return undefined;
  const p = a.prompt;
  const text = typeof p === 'string' ? p : Array.isArray(p) ? p.map((b: { type?: string; text?: string }) => (b?.type === 'text' ? (b.text ?? '') : '')).join('\n') : '';
  if (!text.trim()) return undefined;
  const ids = [typeof a.source_uuid === 'string' ? a.source_uuid : '', j.uuid ?? ''].filter(Boolean);
  return { text, ids };
}

/** A background task ended: what Claude Code's '<task-notification>' says (matched to an agent by its call id or agent id). */
export type TaskNotice = { key: string; toolUseId?: string; taskId?: string; status: SubAgent['status']; at?: number; tokens?: number; toolUses?: number; durationMs?: number };
/** The text of a line that can carry a task-notification: the user message, its queued-command attachment or queue entry. */
export function noticeText(j: { type?: string; message?: { content?: unknown }; attachment?: { prompt?: unknown }; content?: unknown }): string {
  if (j.type === 'attachment') return typeof j.attachment?.prompt === 'string' ? j.attachment.prompt : '';
  if (j.type === 'queue-operation') return typeof j.content === 'string' ? j.content : '';
  if (j.type !== 'user') return '';
  const c = j.message?.content;
  return typeof c === 'string' ? c : Array.isArray(c) ? c.map((b: { type?: string; text?: string }) => (b?.type === 'text' ? (b.text ?? '') : '')).join('\n') : '';
}
/**
 * Apply one queue-operation line to a queue (what the CLI holds while busy): enqueue adds, dequeue takes
 * the oldest, remove takes the one with that content. True when the queue changed.
 */
export function queueOp(j: { type?: string; operation?: unknown; content?: unknown }, q: string[]): boolean {
  if (j.type !== 'queue-operation') return false;
  const text = typeof j.content === 'string' ? j.content : '';
  if (j.operation === 'enqueue') return q.push(text), true;
  // Claude Code also logs entries with no text (never dequeued in step with the rest), so 'take the oldest' means
  // the oldest entry that has text; only when none has any is it the oldest at all.
  if (j.operation === 'dequeue') {
    if (!q.length) return false;
    const i = q.findIndex((x) => x.trim());
    q.splice(i >= 0 ? i : 0, 1);
    return true;
  }
  if (j.operation === 'remove') return dropQueued(q, text);
  return false;
}
/**
 * Take one entry out of a rebuilt queue for text Claude Code says it removed or delivered: an exact match, else
 * one that matches once trimmed, else one that contains it or is contained by it (the CLI can log the delivered
 * text with attachments or whitespace changed). True when one was removed.
 */
export function dropQueued(q: string[], text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  let i = q.indexOf(text);
  if (i < 0) i = q.findIndex((x) => x.trim() === t);
  if (i < 0) i = q.findIndex((x) => x.trim() && (x.includes(t) || t.includes(x.trim())));
  if (i < 0) return false;
  q.splice(i, 1);
  return true;
}
/** The prompts a queue shows (typed text, not notifications or empty entries). */
export const shownQueue = (q: string[]) => q.filter((x) => x.trim() && !x.includes('<task-notification>'));

export function noticeOf(text: string, at?: number): TaskNotice | undefined {
  if (!text.includes('<task-notification>')) return undefined;
  const tag = (k: string) => BASH_TAG(text, k)?.trim() || undefined;
  const num = (k: string) => {
    const v = Number(tag(k));
    return Number.isFinite(v) && tag(k) !== undefined ? v : undefined;
  };
  const toolUseId = tag('tool-use-id');
  const taskId = tag('task-id');
  if (!toolUseId && !taskId) return undefined;
  const st = tag('status');
  const durationMs = num('duration_ms');
  return {
    key: `${toolUseId ?? taskId}:${durationMs ?? st}`,
    toolUseId,
    taskId,
    status: st === 'completed' ? 'done' : st === 'failed' ? 'error' : 'interrupted',
    at,
    tokens: num('subagent_tokens') ?? num('total_tokens'),
    toolUses: num('tool_uses'),
    durationMs,
  };
}
/** The marker the CLI writes into a transcript when you interrupt. */
export const INTERRUPT_MARK = /^\s*\[Request interrupted by user( for tool use)?\]\s*$/;
/** A tool result that says you said no to it. */
export const REJECTED = /^\s*The user (denied|doesn't want to proceed)/;
/** A call the auto-mode classifier refused, and one a permission rule or safety check refused (their tool_result text). */
export const AUTO_DENIED = /^\s*Permission for this action was denied by the Claude Code auto mode classifier/;
export const RULE_DENIED = /^\s*Permission (for this command|to use \S+) (was|has been) denied/;
/** What a transcript line says decided a call: the classifier allowed it, or who refused it. */
export type Verdict = 'allowed' | 'auto' | 'rule' | 'user';
/** A transcript line's permissionDecision / toolDenialKind as a Verdict. */
export function verdictOf(j: { permissionDecision?: { decision?: string; reasonType?: string }; toolDenialKind?: string }): Verdict | undefined {
  if (j.toolDenialKind === 'automode-blocked') return 'auto';
  if (j.toolDenialKind === 'permission-rule') return 'rule';
  if (j.toolDenialKind === 'user-rejected') return 'user';
  if (j.permissionDecision?.decision === 'accept' && j.permissionDecision.reasonType === 'classifier') return 'allowed';
  return undefined;
}
/** Claude's task-list tools whose results build State.taskList. */
export const TASK_TOOLS = new Set(['TaskCreate', 'TaskUpdate', 'TaskList']);
/** How long a footer notice stays when Claude Code gives no timeout (its notification queue's default). */
export const NOTICE_MS = 8000;
/** What the CLI prints when you interrupt a turn (its row under a cut call and the user line's marker, too). */
export const INTERRUPTED_NOTE = 'Interrupted · What should Claude do instead?';
/** The row under a call that never got its result. */
export const INTERRUPTED: ToolResult = { summary: INTERRUPTED_NOTE, dim: true };

export const ABS = /^[A-Za-z]:[\\/]/;
/** Absolute paths a tool call points at: file tools' paths, and cd / git -C targets in shell commands. */
export function pathsIn(name: string, input: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const k of ['file_path', 'notebook_path', 'path']) {
    const v = input[k];
    if (typeof v === 'string' && ABS.test(v)) out.push(v);
  }
  if (typeof input.command === 'string') {
    const re = /(?:\bcd|Set-Location|pushd|git\s+-C)\s+["']?([A-Za-z]:[\\/][^"'&;|\s]*|\/[A-Za-z]\/[^"'&;|\s]*)/g;
    // Git Bash writes C:\Dev as /c/Dev.
    for (const m of input.command.matchAll(re)) out.push(m[1].startsWith('/') ? `${m[1][1].toUpperCase()}:${m[1].slice(2).replace(/\//g, '\\')}` : m[1]);
  }
  return out;
}

/** Cut a quote at a word near n characters, with '...' when it was cut. */
export const quote = (t: string, n: number) => {
  const one = t.replace(/\s+/g, ' ').trim();
  if (one.length <= n) return one;
  const cut = one.slice(0, n);
  const sp = cut.lastIndexOf(' ');
  return `${(sp > n / 2 ? cut.slice(0, sp) : cut).replace(/[\s.,;:]+$/, '')}...`;
};
