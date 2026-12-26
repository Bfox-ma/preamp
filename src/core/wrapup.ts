import type { Engine, EngineKind } from './engine.js';
import type { TurnEvent } from './ownturn.js';

export const HANDOFF = 'Get to a clean stopping point: finish or safely pause the step you are on and start nothing new. Then write a handoff note: the goal, what is finished, what is in progress for each page or file, decisions made and why, what was tried and failed, and the next steps.';
export const KEEP = 'Keep the handoff note in full. Preserve the goal, decisions and their reasons, each file changed and what changed in it, open tasks, and my preferences and corrections. Drop tool output and file contents that can be read again.';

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
  | { type: 'sessionClosed' };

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

/** Its prompt still waits for a turn. The compaction can too: behind a message Claude still answers after the note. */
const waits = (s: WrapupState) => s.phase === 'queued' || (s.phase === 'compacting' && s.turn === undefined);

/** The wrap-up's step; '' while there is none. */
export function statusLine(state: WrapupState): string {
  if (waits(state)) return 'Compact after this turn';
  return state.phase === 'handoff' ? 'Writing a handoff note' : state.phase === 'compacting' ? 'Compacting conversation' : '';
}

/** Said once in the chat when it ends short. `at`: the state it ended from. */
export function endNote(at: WrapupState, outcome: 'stopped' | 'failed'): string {
  if (at.phase === 'compacting') return `${outcome === 'stopped' ? 'Compacting was stopped' : 'The compaction failed, or was not confirmed'}. The handoff note is in the chat.`;
  if (outcome === 'stopped') return 'Wrap-up stopped: the conversation was not compacted.';
  return `${at.phase === 'queued' ? 'The wrap-up could not start' : 'The handoff note was not finished'}, so the conversation was not compacted.`;
}

/** A session's wrap-up as the window gets it. */
export type WrapupWire = {
  /** Before its note: the keys read "Queued". */
  queued: boolean;
  /** statusLine(). */
  line: string;
  /** Its prompt's place in State.queue while it waits; the session is then still at something else. */
  row?: number;
};

/** One session's wrap-up (ADR 0049): the reducer, tied to its engine. */
export class Wrapup {
  private state: WrapupState = { phase: 'idle' };
  /** The prompt last sent, to find it in the engine's queue. */
  private sent = '';
  /** A run's events count for that run only. */
  private run = 0;

  constructor(
    private engine: Pick<Engine, 'kind' | 'state' | 'send' | 'unqueue' | 'note'>,
    private changed: () => void,
  ) {}

  get wire(): WrapupWire | undefined {
    if (!isActive(this.state)) return undefined;
    const row = waits(this.state) ? this.engine.state.queue.indexOf(this.sent) : -1;
    return { queued: this.state.phase === 'queued', line: statusLine(this.state), ...(row >= 0 ? { row } : {}) };
  }

  /** Whether it may start, looked at when the press arrives: the window's picture of the session can be old. */
  get allowed(): boolean {
    const s = this.engine.state;
    // The queue holds plain text: beside your own copy of the note, the app's could not be told apart.
    return !isActive(this.state) && !s.follow && !s.loading && !s.compacting && s.ctxTokens > 0 && !s.queue.includes(HANDOFF);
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
    this.cancel();
  }

  /** Only while its prompt waits: the running work goes on. */
  cancel() {
    if (!isActive(this.state) || this.state.turn !== undefined) return;
    const i = this.engine.state.queue.indexOf(this.sent);
    if (i >= 0) this.engine.unqueue(i);
  }

  /** The session closes, or its account changes (`why`). A compaction already running ends by itself. */
  reset(why?: string) {
    if (!isActive(this.state) || (why && this.state.phase === 'compacting' && this.state.turn)) return;
    this.run++;
    const queued = this.state.turn === undefined;
    this.step({ type: 'reset', why });
    const i = queued ? this.engine.state.queue.indexOf(this.sent) : -1;
    if (i >= 0) this.engine.unqueue(i);
  }

  private step(event: WrapupEvent) {
    const at = this.state;
    if (event.type === 'turnEnded' && event.outcome === 'ok' && at.phase === 'handoff' && !this.noted()) event = { ...event, outcome: 'failed' };
    const { state, effect } = reduceWrapup(at, event, this.engine.kind);
    this.state = isActive(state) ? state : { phase: 'idle' };
    if (state.phase === 'stopped' || state.phase === 'failed') this.engine.note(endNote(at, state.phase));
    if (event.type === 'reset' && event.why && isActive(at)) this.engine.note(event.why);
    if (effect) {
      const { run } = this;
      this.sent = effect.text;
      void this.engine.send(effect.text, { turn: (e) => void (run === this.run && this.step(e)) });
    }
    this.changed();
  }

  /** The turn wrote something: compacting around an empty note loses what the note was for. */
  private noted(): boolean {
    const es = this.engine.state.entries;
    const from = es.map((e) => e.kind === 'user' && e.text === HANDOFF).lastIndexOf(true);
    return from >= 0 && es.slice(from).some((e) => e.kind === 'assistant' && !!e.text.trim());
  }
}
