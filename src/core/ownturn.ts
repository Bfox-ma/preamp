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
  /** at: its place in the queue while it waits. due: off the queue, being sent now. id: its turn runs. */
  private job?: { text: string; on: OnTurn; at?: number; due?: boolean; id?: string };
  /** The running /compact really compacted: a slash command that only printed also ends well. */
  compacted = false;
  /** Its own turn wrote something: compacting around an empty note loses what the note was for. */
  said = false;

  /** By place, never by text: the queue is plain text, and yours can hold the very same. */
  get place(): number | undefined {
    return this.job?.at;
  }
  get running(): string | undefined {
    return this.job?.id;
  }
  /** Whether the text now being sent is it. */
  is(text: string): boolean {
    return !!this.job?.due && this.job.text === text;
  }

  /** Engine.send with `turn`. now: sends the text as typed. */
  async send(text: string, on: OnTurn, queue: string[], wait: boolean, now: () => Promise<void>) {
    this.job = { text, on };
    if (wait) {
      // The compaction goes ahead of prompts queued behind the note: they start on the compacted conversation.
      if (text.startsWith('/')) queue.unshift(text);
      else queue.push(text);
      this.job.at = text.startsWith('/') ? 0 : queue.length - 1;
      return;
    }
    this.job.due = true;
    const sent = now(); // on Claude it resolves only when the turn ends
    this.sent();
    await sent;
  }

  /** The engine took n prompts off the front of the queue, to send them. */
  taken(n: number) {
    const { job } = this;
    if (job?.at === undefined) return;
    if (job.at >= n) return void (job.at -= n);
    job.at = undefined;
    job.due = true;
  }
  /** After that send: one that started no turn was refused. */
  sent() {
    if (this.job?.due) this.drop('failed');
  }
  /** The prompt at i was taken out of the queue. */
  removed(i: number) {
    const { job } = this;
    if (job?.at === undefined || i > job.at) return;
    if (i === job.at) this.drop('stopped');
    else job.at--;
  }

  /** The engine starts a turn on this text; true when it is the followed prompt. */
  start(text: string, id: string = randomUUID()): boolean {
    if (!this.is(text)) return false;
    this.job!.due = false;
    this.job!.id = id;
    this.compacted = this.said = false;
    this.job!.on({ type: 'turnStarted', id });
    return true;
  }
  /** Call it while the engine is still busy: what the listener sends next then queues, ahead of the engine's own drain. */
  end(outcome: TurnOutcome) {
    const { job } = this;
    if (!job?.id) return;
    this.job = undefined;
    if (!job.text.startsWith('/')) {
      if (outcome === 'ok' && !this.said) outcome = 'failed';
    } else if (this.compacted) outcome = 'ok';
    else if (outcome === 'ok') outcome = 'failed';
    job.on({ type: 'turnEnded', id: job.id, outcome });
  }
  /** The turn before it was stopped, or hit a limit: it does not go out later by itself. */
  leave(queue: string[], outcome: 'stopped' | 'failed') {
    if (this.place === undefined) return;
    queue.splice(this.place, 1);
    this.drop(outcome);
  }
  /** The conversation it was for goes. Every such path of an engine comes here: a wrap-up left active keeps Compact off for good. */
  forget(queue: string[], why?: string) {
    const { job } = this;
    if (!job) return;
    if (job.at !== undefined) queue.splice(job.at, 1);
    this.job = undefined;
    job.on({ type: 'reset', why });
  }
  private drop(outcome: 'stopped' | 'failed') {
    const { on } = this.job!;
    this.job = undefined;
    on({ type: 'turnDropped', outcome });
  }
}
