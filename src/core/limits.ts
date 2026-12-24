/** Usage-limit and API-error wording, and why a turn ended early. */
import { type Entry, type State } from './state.js';

/** '4:10 PM' for a time in seconds. */
export const clockAt = (sec: number) => new Date(sec * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
/** When a usage limit resets (seconds): the window Claude Code said rejected the request, else the fullest one. */
export function limitReset(limits: State['limits'], rejected?: number): number | undefined {
  if (rejected) return rejected;
  return Object.values(limits).sort((a, b) => b.pct - a.pct)[0]?.resetsAt;
}
/** When a Codex or Antigravity login's plan limit resets (seconds): the week's when that is what ran out, else the five
 *  hours'. Undefined when it is not known or already past (the reading is an old one). */
export function planReset(w: State['limits'] | undefined, now = Date.now()): number | undefined {
  const at = ((w?.seven_day?.pct ?? 0) >= 99.5 ? w?.seven_day : w?.five_hour)?.resetsAt;
  return at && at * 1000 > now ? at : undefined;
}
/**
 * The line for an API error whose message carried no text of its own (Claude Code's message text, e.g.
 * 'API Error: 500 …' or "You've hit your session limit · resets 9:20pm", is used whenever there is one).
 */
export function apiErrorNote(err: string, limits: State['limits'], rejected?: number): string {
  if (err === 'rate_limit') {
    const at = limitReset(limits, rejected);
    return `Usage limit reached${at ? ` · limit resets ${clockAt(at)}` : ''}`;
  }
  return 'API Error: Please wait a moment and try again.';
}
/** An API error message's own text (its text blocks), as Claude Code prints it. */
export function apiErrorText(content: unknown): string {
  if (typeof content === 'string') return content.trim();
  if (!Array.isArray(content)) return '';
  return (content as { type?: string; text?: string }[])
    .map((b) => (b?.type === 'text' && typeof b.text === 'string' ? b.text : ''))
    .join('\n')
    .trim();
}
/** An API error as its transcript entry: a usage limit is a red '⎿' line, anything else Claude Code's '● API Error: …'. */
export function apiErrorEntry(err: string, content: unknown, at: Date, limits: State['limits'], rejected?: number): Entry {
  return { kind: 'error', at, text: apiErrorText(content) || apiErrorNote(err, limits, rejected), api: err !== 'rate_limit' || undefined };
}
/** Past this the CLI won't wait: the task doesn't resume on its own. */
export const AUTO_CONTINUE_HORIZON = 24 * 3600 * 1000;
/**
 * Why a turn ended early when nothing else said so: Claude Code's own print-mode words (the interactive CLI has
 * no turn or budget cap; its API errors print as their own line, so 'Execution error' only shows when none did).
 */
export function endNote(m: { subtype: string; errors?: string[] }): string {
  const said = m.errors?.find((x) => typeof x === 'string' && x.trim())?.trim();
  if (m.subtype === 'error_max_turns') {
    const n = /^Reached maximum number of turns \((\d+)\)$/.exec(said ?? '')?.[1];
    return `Error: Reached max turns${n === undefined ? '' : ` (${n})`}`;
  }
  if (m.subtype === 'error_max_budget_usd') return 'Error: Exceeded USD budget';
  if (m.subtype === 'error_during_execution') return said ?? 'Execution error';
  return `Error: ${said ?? m.subtype}`;
}
