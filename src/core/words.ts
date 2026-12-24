// The app's word lists (Settings > Words): what the working line says while Claude works and the verb
// on the turn's end line. Each list is yours, Claude Code's, or both mixed. Pure: main stores it
// (words.json), the renderer picks from it.

export type WordSource = 'mine' | 'claude' | 'both';
export type Words = {
  /** The working line's verb ('Reading the tea leaves…'), one per turn. */
  thinking: string[];
  thinkingFrom: WordSource;
  /** The turn's end line ('BAKED 41s'), past tense. */
  done: string[];
  doneFrom: WordSource;
};

export const DEFAULT_WORDS: Words = { thinking: [], thinkingFrom: 'claude', done: [], doneFrom: 'claude' };

const MAX_WORDS = 500;
const MAX_LEN = 80;
const SOURCES: WordSource[] = ['mine', 'claude', 'both'];

/** One list as stored: trimmed, no blanks or repeats, capped in count and length. */
export function cleanList(xs: unknown): string[] {
  if (!Array.isArray(xs)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const x of xs) {
    if (typeof x !== 'string') continue;
    const w = x.trim().slice(0, MAX_LEN);
    if (!w || seen.has(w.toLowerCase())) continue;
    seen.add(w.toLowerCase());
    out.push(w);
    if (out.length >= MAX_WORDS) break;
  }
  return out;
}

/** Anything read from disk or sent by the window, made into valid Words. */
export function cleanWords(w: unknown): Words {
  const o = (w && typeof w === 'object' ? w : {}) as Partial<Record<keyof Words, unknown>>;
  const src = (x: unknown): WordSource => (SOURCES.includes(x as WordSource) ? (x as WordSource) : 'claude');
  return { thinking: cleanList(o.thinking), thinkingFrom: src(o.thinkingFrom), done: cleanList(o.done), doneFrom: src(o.doneFrom) };
}

/** The list a pick draws from: yours, Claude Code's, or both; yours empty falls back to Claude Code's. */
export function wordPool(mine: readonly string[], claude: readonly string[], from: WordSource): readonly string[] {
  if (from === 'claude' || !mine.length) return claude;
  return from === 'mine' ? mine : [...mine, ...claude];
}

/** A stable pick for a seed (the same turn always gets the same word). */
export function pickWord(pool: readonly string[], seed: number): string {
  return pool.length ? pool[Math.abs(Math.trunc(seed)) % pool.length] : '';
}
