// Plan mode on Codex and Antigravity (docs/systems/permissions.md, Plans on every agent): neither has Claude Code's
// ExitPlanMode, so when a turn in plan mode ends with a plan, the engine raises the same plan box itself. Pure rules.
import type { Decision, Entry, PromptImage } from './session';

/** Goes with each message in plan mode, so the turn ends in a plan the box can show. Not shown in the transcript. */
export const PLAN_ASK =
  '<plan-mode>\nPlan mode is on: read and investigate only, change no files. When you know what to do, end your turn with the complete plan in markdown under a heading "# Plan": the user approves it, or asks for changes, in a box. If you need an answer first, ask it and do not write the plan yet.\n</plan-mode>';
export const stripPlanAsk = (t: string) => t.replace(/\s*<plan-mode>[\s\S]*?<\/plan-mode>\s*/g, '\n\n').trim();

/** The plan the last turn ended with: its last message, from its Plan heading on. Undefined when it is no plan. */
export function planOf(entries: Entry[]): string | undefined {
  let text = '';
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e.kind === 'user' && !e.steer) break;
    if (e.kind === 'assistant' && !e.narration && e.text.trim()) {
      text = e.text.trim();
      break;
    }
  }
  if (!text) return undefined;
  const head = /^#{1,4}\s+.*\bplan\b.*$/im.exec(text);
  const plan = head ? text.slice(head.index).trim() : text;
  const steps = plan.split('\n').filter((l) => /^\s*(?:[-*+]|\d+[.)])\s+\S/.test(l)).length;
  if (head) return plan.length - head[0].length > 40 ? plan : undefined;
  // No heading: a list of steps long enough to be a plan, unless the turn ends by asking something.
  return plan.length >= 300 && steps >= 3 && !/\?\s*$/.test(plan) ? plan : undefined;
}

/** What the answer to the box means: the mode to go on in and the message to send; nothing to send: wait for the user. */
export function planAnswer(d: Decision, plan: string): { mode?: 'default' | 'acceptEdits' | 'auto' | 'bypassPermissions'; send?: string } {
  if (d.behavior === 'allow') {
    const edited = typeof d.updatedInput?.plan === 'string' && d.updatedInput.plan.trim() !== plan.trim() ? d.updatedInput.plan.trim() : '';
    const mode = d.mode === 'default' || d.mode === 'auto' || d.mode === 'bypassPermissions' ? d.mode : 'acceptEdits';
    return { mode, send: [edited ? `The plan is approved with my edits. Implement this version:\n\n${edited}` : 'The plan is approved. Implement it.', d.note?.trim() ?? ''].filter(Boolean).join('\n\n') };
  }
  if (d.behavior === 'deny' && d.typed && d.message?.trim()) return { send: d.message.trim() };
  return {};
}

type Planner = {
  state: { mode: string; entries: Entry[]; queue: string[] };
  hostAsk(tool: string, summary: string, input: Record<string, unknown>): Promise<Decision>;
  setPermissionMode(mode: 'default' | 'acceptEdits' | 'auto' | 'bypassPermissions'): void;
  send(text: string, opts?: { images?: PromptImage[] }): Promise<void>;
};
/** A finished turn in plan mode: the plan box when it ended with a plan. Call it before the turn's last emit, so the
 *  session goes from working to waiting in one step. */
export function reviewPlan(e: Planner) {
  if (e.state.mode !== 'plan' || e.state.queue.length) return;
  const plan = planOf(e.state.entries);
  if (!plan) return;
  void e.hostAsk('ExitPlanMode', 'Plan ready for review', { plan }).then((d) => {
    const a = planAnswer(d, plan);
    if (a.mode) e.setPermissionMode(a.mode);
    if (a.send) void e.send(a.send, d.behavior !== 'answer' && d.images?.length ? { images: d.images } : {});
  });
}
