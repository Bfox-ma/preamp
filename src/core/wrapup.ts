import type { Engine, EngineKind } from './engine.js';
import type { TurnEvent } from './ownturn.js';

export const HANDOFF = 'Get to a clean stopping point: finish or safely pause the step you are on and start nothing new. Then write a handoff note: the goal, what is finished, what is in progress for each page or file, decisions made and why, what was tried and failed, and the next steps.';
export const KEEP = 'Keep the handoff note in full. Preserve the goal, decisions and their reasons, each file changed and what changed in it, open tasks, and my preferences and corrections. Drop tool output and file contents that can be read again.';

/**
 * Codex's config.compact_prompt on the app's threads: it replaces Codex's own, so it is complete, and automatic
 * compaction uses it too. Not with an OpenAI login: OpenAI compacts there and takes no prompt (ADR 0049).
 */
export const CODEX_COMPACT_PROMPT = `Write the summary that replaces this conversation. Whoever carries the work on sees only this summary and a few recent user messages: what you leave out is lost.

If the conversation contains a handoff note, keep it in full, word for word, and add only what it does not say.

Cover, under short headings:
- The goal, and what the user asked for, in their terms.
- Decisions and the reasons for them.
- Each file changed and what changed in it.
- What is finished, what is in progress (also a step that was cut off part way), and the open tasks, next one first.
- What was tried and failed, and why.
- The user's preferences and corrections.
- Exact names, paths, commands, ids and error messages needed to go on.

Drop tool output and file contents that can be read again. Do not call tools, carry on with the work or ask anything. Reply with the summary only.`;

export function compactCommand(engine: EngineKind): string {
  return engine === 'codex' ? '/compact' : `/compact ${KEEP}`;
}

export type WrapupState = {
  phase: 'idle' | 'queued' | 'handoff' | 'compacting' | 'done' | 'stopped' | 'failed';
  turn?: string;
  /** Stop was pressed: a note that ends well all the same is not compacted. */
  stopping?: true;
};

export type WrapupEvent =
  | { type: 'start'; busy: boolean }
  // Only of the prompt the last effect sent (OwnTurn): the engines' queues merge plain prompts.
  | TurnEvent
  | { type: 'stop' }
  | { type: 'sessionClosed' | 'reset' };

export type WrapupEffect = { type: 'sendHandoff' | 'queueHandoff' | 'sendCompact'; text: string };

export const isActive = ({ phase }: WrapupState) => phase === 'queued' || phase === 'handoff' || phase === 'compacting';

export function reduceWrapup(state: WrapupState, event: WrapupEvent, engine: EngineKind): { state: WrapupState; effect?: WrapupEffect } {
  const { phase, turn } = state;
  const active = isActive(state);
  switch (event.type) {
    case 'start':
      if (active) return { state };
      if (event.busy) return { state: { phase: 'queued' }, effect: { type: 'queueHandoff', text: HANDOFF } };
      return { state: { phase: 'handoff' }, effect: { type: 'sendHandoff', text: HANDOFF } };
    case 'turnStarted':
      if (!active || turn !== undefined) return { state };
      return { state: { phase: phase === 'queued' ? 'handoff' : phase, turn: event.id } };
    case 'turnEnded':
      if (turn !== event.id) return { state };
      if (phase === 'handoff') {
        if (event.outcome !== 'ok') return { state: { phase: event.outcome } };
        if (state.stopping) return { state: { phase: 'stopped' } };
        return { state: { phase: 'compacting' }, effect: { type: 'sendCompact', text: compactCommand(engine) } };
      }
      if (phase === 'compacting') return { state: { phase: event.outcome === 'ok' ? 'done' : event.outcome } };
      return { state };
    case 'turnDropped':
      return { state: active && turn === undefined ? { phase: event.outcome } : state };
    case 'stop':
      return { state: phase === 'handoff' ? { ...state, stopping: true } : state };
    case 'sessionClosed':
    case 'reset':
      return { state: { phase: 'idle' } };
  }
}

/** What the session is doing for the wrap-up; '' while there is none. */
export function statusLine(state: WrapupState, engineLabel: string): string {
  if (state.phase === 'handoff') return 'Writing a handoff note';
  // The compaction can wait too: behind a message Claude still answers after the note.
  if (state.phase === 'queued' || (state.phase === 'compacting' && state.turn === undefined)) return 'Waiting for this step to finish';
  return state.phase === 'compacting' ? `Compacting with ${engineLabel}` : '';
}

/** Said once in the chat when it ends short. `at`: the state it ended from. */
export function endNote(at: WrapupState, outcome: 'stopped' | 'failed'): string {
  if (at.phase === 'compacting') return `Compacting ${outcome === 'stopped' ? 'was stopped' : 'failed'}. The handoff note is in the chat.`;
  return outcome === 'stopped' ? 'Wrap-up stopped: the conversation was not compacted.' : 'The handoff note was not finished, so the conversation was not compacted.';
}

/** One session's wrap-up (ADR 0049): the reducer, tied to its engine. */
export class Wrapup {
  private state: WrapupState = { phase: 'idle' };
  /** The prompt last sent, to find it in the engine's queue. */
  private sent = '';
  /** A run's events count for that run only. */
  private run = 0;

  constructor(
    private engine: Pick<Engine, 'kind' | 'state' | 'send' | 'unqueue' | 'note'>,
    private label: string,
    private changed: () => void,
  ) {}

  /** The status line while it is active. */
  get line(): string | undefined {
    return statusLine(this.state, this.label) || undefined;
  }

  /** Whether it may start, looked at when the press arrives: the window's picture of the session can be old. */
  get allowed(): boolean {
    const s = this.engine.state;
    return !isActive(this.state) && !s.follow && !s.loading && !s.compacting && s.ctxTokens > 0;
  }

  press() {
    if (!this.allowed) return;
    this.run++;
    const s = this.engine.state;
    this.step({ type: 'start', busy: s.busy || !!s.pending });
  }

  /** Before the engine's interrupt(): what still waits is taken back, a running turn's end decides the rest. */
  stop() {
    if (!isActive(this.state)) return;
    this.step({ type: 'stop' });
    this.takeBack();
  }

  /** The conversation or the account it was for is gone. A compaction already running ends by itself. */
  reset(why?: string) {
    if (!isActive(this.state) || (why && this.state.phase === 'compacting' && this.state.turn)) return;
    this.run++;
    this.step({ type: 'reset' });
    this.takeBack();
    if (why) this.engine.note(why);
  }

  private takeBack() {
    if (this.state.turn !== undefined) return;
    const i = this.engine.state.queue.indexOf(this.sent);
    if (i >= 0) this.engine.unqueue(i);
  }

  private step(event: WrapupEvent) {
    const at = this.state;
    const { state, effect } = reduceWrapup(at, event, this.engine.kind);
    this.state = isActive(state) ? state : { phase: 'idle' };
    if (state.phase === 'stopped' || state.phase === 'failed') this.engine.note(endNote(at, state.phase));
    if (effect) {
      const { run } = this;
      this.sent = effect.text;
      void this.engine.send(effect.text, { turn: (e) => void (run === this.run && this.step(e)) });
    }
    this.changed();
  }
}
