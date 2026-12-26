/*
 * The window's copy of the closed conversations (src/renderer/src/past.ts binds it to IPC and React). Main says when the
 * list is out of date and with which revision; nothing here runs on a clock. No DOM, so tests/pastlist.test.ts drives it.
 */

export type PastItem = { id: string; modified: number; closedAt?: number; engine?: string };
/** rev: main's revision when it began to read. whole: with the agents that are slow to answer. */
export type PastReply<T> = { list: T[]; defaultFolder: string; rev: number };
/** A conversation clicked, and its session once main has said which it is. */
type Opening = { id: string; laneId?: string };
export type PastState<T> = { list: readonly T[]; defaultFolder?: string; opening: readonly Opening[] };
export type ReopenReply = { ok: true; laneId: string } | { ok: false; why: 'folder' | 'load' };

export class PastList<T extends PastItem> {
  state: PastState<T> = { list: [], opening: [] };
  private readonly subs = new Set<() => void>();
  private seq = 0;
  private rev = -1;
  private raw: readonly T[] = [];
  private lanes = new Map<string, string | undefined>();
  /** Sessions main has closed: an answer that names one of these is already over. */
  private readonly gone = new Set<string>();
  /** Closes seen here, so the row is in its place before main's list says so. */
  private readonly closed = new Map<string, number>();

  constructor(
    private readonly fetch: (others: boolean) => Promise<PastReply<T>>,
    private readonly now: () => number = Date.now,
  ) {}

  subscribe = (f: () => void) => (this.subs.add(f), () => void this.subs.delete(f));
  private set(next: Partial<PastState<T>>) {
    this.state = { ...this.state, ...next };
    this.subs.forEach((f) => f());
  }
  private show(raw: readonly T[], defaultFolder = this.state.defaultFolder) {
    this.raw = raw;
    const list = raw.map((x) => {
      const at = this.closed.get(x.id);
      return at && at > (x.closedAt ?? 0) ? { ...x, closedAt: at } : x;
    });
    if (JSON.stringify(list) !== JSON.stringify(this.state.list) || defaultFolder !== this.state.defaultFolder) this.set({ list, defaultFolder });
  }

  /** Reads it. A newer call takes over: the older one's answers are dropped, and its second question is not asked. */
  async read(): Promise<void> {
    const mine = ++this.seq;
    try {
      const quick = await this.fetch(false);
      if (mine !== this.seq) return;
      this.rev = Math.max(this.rev, quick.rev);
      // The slow agents' from the last read stay until they have answered.
      this.show([...quick.list, ...this.raw.filter((x) => x.engine)], quick.defaultFolder);
      const whole = await this.fetch(true);
      if (mine !== this.seq) return;
      this.show(whole.list, whole.defaultFolder);
    } catch {
      /* the last list stays; the next revision asks again */
    }
  }

  /** Main's push: the list changed. A revision a finished read already had is old news. */
  changed(rev: number, closedLane?: string) {
    if (closedLane) {
      this.gone.add(closedLane);
      this.settle();
    }
    if (rev > this.rev) {
      this.rev = rev;
      void this.read();
    }
  }

  /** The open sessions and their conversations, at every push. */
  open(lanes: readonly { id: string; sessionId?: string }[]) {
    const next = new Map(lanes.map((l) => [l.id, l.sessionId]));
    const held = new Set(next.values());
    const left = [...this.lanes.values()].filter((id): id is string => !!id && !held.has(id));
    this.lanes = next;
    for (const id of left) this.closed.set(id, this.now());
    if (left.length) this.show(this.raw);
    this.settle();
  }

  /** Lists it as opening at once, until its session is on the wire, has come and gone, or could not be made. */
  async reopen(id: string, ask: () => Promise<ReopenReply>): Promise<ReopenReply | undefined> {
    if (this.state.opening.some((o) => o.id === id)) return undefined;
    this.set({ opening: [...this.state.opening, { id }] });
    const reply = await ask().catch((): ReopenReply => ({ ok: false, why: 'load' }));
    if (reply.ok) {
      this.set({ opening: this.state.opening.map((o) => (o.id === id ? { id, laneId: reply.laneId } : o)) });
      this.settle();
    } else this.set({ opening: this.state.opening.filter((o) => o.id !== id) });
    return reply;
  }
  private settle() {
    const left = this.state.opening.filter((o) => !o.laneId || (!this.lanes.has(o.laneId) && !this.gone.has(o.laneId)));
    if (left.length < this.state.opening.length) this.set({ opening: left });
  }
}
