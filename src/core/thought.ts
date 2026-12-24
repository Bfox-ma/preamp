/** The thinking that led to a reply, collected the same way on every engine (docs/systems/chat-transcript.md, Thought). */

/** The most of it a reply keeps: the newest end, which is what led to the reply. */
export const THOUGHT_CAP = 16_000;

/** Thinking whose reply has not come yet: it waits across tool calls, then goes on the next reply. */
export class ThoughtAcc {
  private text?: string;
  private ms = 0;
  /** One finished block; ms: how long it took, when it was seen live. An empty block keeps nothing. */
  add(text: string | undefined, ms = 0) {
    const t = text?.trim();
    if (!t) return;
    const all = this.text ? `${this.text}\n\n${t}` : t;
    this.text = all.length > THOUGHT_CAP ? `\u2026${all.slice(-THOUGHT_CAP)}` : all;
    this.ms += ms;
  }
  /** What waits, as the reply's fields, and start over. */
  take(): { thought?: string; thoughtMs?: number } {
    const { text, ms } = this;
    this.drop();
    return text ? { thought: text, ...(ms ? { thoughtMs: ms } : {}) } : {};
  }
  drop() {
    this.text = undefined;
    this.ms = 0;
  }
}
