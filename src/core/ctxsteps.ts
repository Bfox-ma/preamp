// What fills the context, step by step (docs/systems/chat-transcript.md, Context): every main-conversation request
// reports how big the context was (usage: input + cache read + cache write), so the growth between two requests is
// what went in between: the last reply and the tool results that came back. That growth is shared out over those
// results by their length, which is exact when one result arrived and a fair split when several did. A full Read of a
// file that has not changed since this session last read it in full is a re-read (live only: a replayed transcript
// cannot know what the file was then). Plain TypeScript, no Electron.
import { statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

/** One request's context size, in order: the growth chart. label names the biggest result that went in before it. */
export type CtxStep = { at: number; tokens: number; label?: string };
/** A result that cost a lot, for the biggest-steps list. */
export type CtxCost = { id: string; label: string; tokens: number; step: number; reread?: number };
/** All the results with one label added up ('Read index.ts': 3 reads, 88k), for the by-file list. */
export type CtxTotal = { label: string; tokens: number; count: number; rereads: number };

type Pending = { id: string; label: string; chars: number; reread?: number };
type Seen = { mtime: number; size: number; step: number };

const STEP_CAP = 600;

export class CtxSteps {
  steps: CtxStep[] = [];
  costs: CtxCost[] = [];
  private totals = new Map<string, CtxTotal>();
  private pending: Pending[] = [];
  private lastMsg?: string;
  private lastIn = 0;
  private lastOut = 0;
  private reads = new Map<string, Seen>();
  /** Files the session wrote since it last read them: a read after that is not a re-read. */
  private written = new Set<string>();

  constructor(private cwd: string) {}

  /** A main-conversation tool result came back. Returns the step count since an unchanged full read of the same file
   *  (a re-read), when it is one. */
  result(id: string, name: string, input: Record<string, unknown>, chars: number, live: boolean): number | undefined {
    const path = typeof input.file_path === 'string' ? input.file_path : typeof input.notebook_path === 'string' ? input.notebook_path : undefined;
    const label = path ? `${name} ${path.split(/[\\/]/).pop()}` : name === 'Bash' || name === 'PowerShell' ? `${name} output` : name;
    const p: Pending = { id, label, chars: Math.max(chars, 1) };
    this.pending.push(p);
    if (!path) return undefined;
    const abs = isAbsolute(path) ? path : join(this.cwd, path);
    if (/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(name)) {
      this.written.add(abs);
      return undefined;
    }
    if (name !== 'Read' || input.offset !== undefined || input.limit !== undefined || !live) return undefined;
    let st: { mtimeMs: number; size: number };
    try {
      st = statSync(abs);
    } catch {
      return undefined;
    }
    const was = this.reads.get(abs);
    const step = this.steps.length;
    this.reads.set(abs, { mtime: st.mtimeMs, size: st.size, step });
    const wrote = this.written.delete(abs);
    if (was && !wrote && was.mtime === st.mtimeMs && was.size === st.size) p.reread = Math.max(1, step - was.step);
    return p.reread;
  }

  /** A main-conversation request's usage. Returns what each pending result cost (tool call id to tokens). */
  usage(msgId: string | undefined, input: number, output: number, at: number): Map<string, number> | undefined {
    if (input <= 0) return undefined;
    if (msgId && msgId === this.lastMsg) {
      this.lastOut = Math.max(this.lastOut, output);
      return undefined;
    }
    this.lastMsg = msgId;
    // Compacted: what was read is gone from the context, so reading it again is not a waste, and the totals restart.
    if (this.lastIn && input < this.lastIn * 0.7) {
      this.reads.clear();
      this.totals.clear();
    }
    let costs: Map<string, number> | undefined;
    const grew = this.lastIn ? input - this.lastIn - this.lastOut : 0;
    if (grew > 0 && this.pending.length) {
      const chars = this.pending.reduce((n, p) => n + p.chars, 0);
      costs = new Map();
      let top: Pending | undefined;
      for (const p of this.pending) {
        const t = Math.round((grew * p.chars) / chars);
        costs.set(p.id, t);
        if (!top || p.chars > top.chars) top = p;
      }
      for (const p of this.pending) {
        const t = costs.get(p.id)!;
        this.costs.push({ id: p.id, label: p.label, tokens: t, step: this.steps.length, reread: p.reread });
        const was = this.totals.get(p.label) ?? { label: p.label, tokens: 0, count: 0, rereads: 0 };
        this.totals.set(p.label, { label: p.label, tokens: was.tokens + t, count: was.count + 1, rereads: was.rereads + (p.reread ? 1 : 0) });
      }
      this.costs.sort((a, b) => b.tokens - a.tokens);
      this.costs.length = Math.min(this.costs.length, 12);
      this.steps.push({ at, tokens: input, label: top?.label });
    } else this.steps.push({ at, tokens: input });
    if (this.steps.length > STEP_CAP) this.steps.splice(0, this.steps.length - STEP_CAP);
    this.pending = [];
    this.lastIn = input;
    this.lastOut = output;
    return costs;
  }

  /** What went in since the last compaction, added up per label, biggest first. */
  byLabel(n = 6): CtxTotal[] {
    return [...this.totals.values()].sort((a, b) => b.tokens - a.tokens).slice(0, n);
  }
}
