/** Continuing by itself once a usage limit resets, for the Codex and Antigravity engines (Session has its own, which
 *  also knows the window Claude Code said rejected the request). docs/systems/accounts-and-limits.md. */
import { AUTO_CONTINUE_HORIZON } from './limits.js';
import type { State } from './state.js';

/** What the agent is told: its conversation already holds the prompt the limit stopped. */
export const CONTINUE_TEXT = 'Continue.';

type Host = {
  /** The live state: engines replace the object on every emit, so it is asked for each time. */
  state: () => State;
  /** When the login's limit resets (seconds), when known. */
  resetsAt: () => number | undefined;
  say: (text: string) => void;
  emit: () => void;
  send: (text: string) => void;
};

export class AutoContinue {
  private timer?: ReturnType<typeof setTimeout>;
  constructor(private host: Host) {}

  /** After a turn a usage limit stopped. With no reset time known, Retry is the way on. */
  arm() {
    const sec = this.host.resetsAt();
    if (!sec) return;
    const ms = sec * 1000;
    if (ms - Date.now() > AUTO_CONTINUE_HORIZON) {
      this.host.say('Automatic continue stopped · the usage limit now resets more than 24 hours out, so this task will not resume on its own');
      return this.host.emit();
    }
    this.host.state().autoContinueAt = ms;
    clearTimeout(this.timer);
    // A few seconds past the reset so the window has really rolled over.
    this.timer = setTimeout(() => this.fire(), Math.max(1000, ms - Date.now() + 3000));
    this.host.emit();
  }

  private fire(manual = false) {
    this.stop();
    const s = this.host.state();
    if (s.autoContinueAt === undefined) return;
    s.autoContinueAt = undefined;
    if (s.busy) return this.host.emit();
    if (!manual) this.host.say('Usage limit available again · continuing now');
    this.host.send(CONTINUE_TEXT);
  }

  /** 'Continue now' while one waits. False when none does. */
  now(): boolean {
    if (this.host.state().autoContinueAt === undefined) return false;
    this.fire(true);
    return true;
  }

  /** Esc (or, quietly, a new prompt). True when one was waiting. */
  cancel(quiet = false): boolean {
    this.stop();
    const s = this.host.state();
    if (s.autoContinueAt === undefined) return false;
    s.autoContinueAt = undefined;
    if (!quiet) {
      this.host.say('Automatic continue cancelled');
      this.host.emit();
    }
    return true;
  }

  /** The session closed: the timer goes, nothing is said. */
  stop() {
    clearTimeout(this.timer);
    this.timer = undefined;
  }
}
