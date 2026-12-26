import { customTitleOf, locateTranscript, readLines } from './transcript.js';

const TICK_MS = 1000;

/** Newest custom-title of one transcript, for as long as it is bound: another process can retitle an idle session. */
export class TitleTail {
  private at?: { id: string; offset: number };
  /** Bumped by every bind and unbind: a pass that finds it changed neither reads on nor applies. */
  private gen = 0;
  private closed = false;
  private timer?: ReturnType<typeof setInterval>;
  private last: Promise<void> = Promise.resolve();
  private reading = 0;

  constructor(
    private readonly cwd: string,
    private readonly onTitle: (title: string) => void,
    private readonly due: (tick: number) => boolean,
  ) {}

  /** offset: just past the last whole line already read. */
  bind(id: string, offset = 0) {
    this.unbind();
    if (this.closed) return; // a late init after dispose()
    this.at = { id, offset };
    let n = 0;
    this.timer = setInterval(() => {
      if (!this.reading && this.due(++n)) void this.read();
    }, TICK_MS);
    this.timer.unref?.();
  }

  unbind() {
    this.gen++;
    this.at = undefined;
    clearInterval(this.timer);
    this.timer = undefined;
  }

  close() {
    this.closed = true;
    this.unbind();
  }

  /** Settles once every line on disk at the call is read: queued behind a running pass, which may be past the file's end. */
  read(): Promise<void> {
    this.reading++;
    return (this.last = this.last.then(() => this.pass()).finally(() => this.reading--));
  }

  private async pass() {
    const { at, gen } = this;
    if (!at) return;
    let title: string | undefined;
    try {
      const file = await locateTranscript(at.id, this.cwd);
      while (file && this.gen === gen) {
        const r = await readLines(file, at.offset);
        if (r.size < at.offset) {
          at.offset = 0; // rewritten
          continue;
        }
        for (const line of r.lines) title = customTitleOf(line) ?? title;
        if (r.next === at.offset) break;
        at.offset = r.next;
      }
    } catch {
      /* gone, or not written yet: next tick */
    }
    if (title !== undefined && this.gen === gen) this.onTitle(title);
  }
}
