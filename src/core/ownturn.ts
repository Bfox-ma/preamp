// One prompt the app sends and follows to its own end (the wrap-up, ADR 0049). Each engine holds an OwnTurn and says when
// that very prompt starts and how it ended; other prompts, steering and turns the agent starts itself never count.
import { randomUUID } from 'node:crypto';

export type TurnOutcome = 'ok' | 'stopped' | 'failed';
export type TurnEvent =
  | { type: 'turnStarted'; id: string }
  | { type: 'turnEnded'; id: string; outcome: TurnOutcome }
  /** It never became a turn: taken out of the queue, or refused. */
  | { type: 'turnDropped'; outcome: 'stopped' | 'failed' }
  /** Its conversation is gone (rewind, /clear, another one loaded, the session closed). `why`: said in the chat. */
  | { type: 'reset'; why?: string };
export type OnTurn = (e: TurnEvent) => void;

export class OwnTurn {
  private job?: { text: string; on: OnTurn; id?: string };
  /** The running /compact really compacted: a slash command that only printed also ends well. */
  compacted = false;

  /** The prompt still in the queue. The queue holds plain text, so this text is what marks it there. */
  get waiting(): string | undefined {
    return this.job && this.job.id === undefined ? this.job.text : undefined;
  }
  get running(): string | undefined {
    return this.job?.id;
  }

  /** Engine.send with `turn`. now: sends the text as typed. */
  async send(text: string, on: OnTurn, queue: string[], wait: boolean, now: () => Promise<void>) {
    this.job = { text, on };
    if (wait) {
      // The compaction goes ahead of prompts queued behind the note: they start on the compacted conversation.
      if (text.startsWith('/')) queue.unshift(text);
      else queue.push(text);
      return;
    }
    const sent = now(); // on Claude it resolves only when the turn ends
    this.check(queue, 'failed');
    await sent;
    this.check(queue, 'failed');
  }

  /** The engine starts a turn on this text; true when it is the followed prompt. */
  start(text: string, id: string = randomUUID()): boolean {
    if (this.waiting !== text) return false;
    this.job!.id = id;
    this.compacted = false;
    this.job!.on({ type: 'turnStarted', id });
    return true;
  }
  /** Call it while the engine is still busy: what the listener sends next then queues, ahead of the engine's own drain. */
  end(outcome: TurnOutcome) {
    const { job } = this;
    if (!job?.id) return;
    this.job = undefined;
    if (job.text.startsWith('/')) {
      if (this.compacted) outcome = 'ok';
      else if (outcome === 'ok') outcome = 'failed';
    }
    job.on({ type: 'turnEnded', id: job.id, outcome });
  }
  /** Waiting, and gone from the queue without having started. */
  check(queue: string[], outcome: 'stopped' | 'failed' = 'stopped') {
    const { job } = this;
    if (this.waiting === undefined || queue.includes(job!.text)) return;
    this.job = undefined;
    job!.on({ type: 'turnDropped', outcome });
  }
  /** The turn before it was stopped, or hit a limit: it does not go out later by itself. */
  leave(queue: string[], outcome: 'stopped' | 'failed') {
    const i = this.waiting === undefined ? -1 : queue.indexOf(this.waiting);
    if (i >= 0) queue.splice(i, 1);
    this.check(queue, outcome);
  }
  /** The conversation it was for goes. Every such path of an engine comes here: a wrap-up left active keeps Compact off for good. */
  forget(queue: string[], why?: string) {
    const { job, waiting } = this;
    if (!job) return;
    this.job = undefined;
    const i = waiting === undefined ? -1 : queue.indexOf(waiting);
    if (i >= 0) queue.splice(i, 1);
    job.on({ type: 'reset', why });
  }
}
