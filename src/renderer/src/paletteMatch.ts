/**
 * The command palette's matching (Ctrl+K, `Palette.tsx`), kept free of React and the DOM so tests can check it: every
 * word of the query must appear in the entry's label or group; earlier and whole-word hits rank first.
 */
export type PaletteText = { label: string; group: string };

/** A score for one entry, or -1 when it does not match. Higher is better; an empty query keeps the given order. */
export function paletteScore(e: PaletteText, query: string): number {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return 0;
  const label = e.label.toLowerCase();
  const hay = `${label} ${e.group.toLowerCase()}`;
  let score = 0;
  for (const w of words) {
    const at = hay.indexOf(w);
    if (at < 0) return -1;
    const inLabel = label.indexOf(w);
    if (inLabel === 0) score += 30;
    else if (inLabel > 0 && /\W/.test(label[inLabel - 1])) score += 20;
    else if (inLabel > 0) score += 8;
    else score += 4;
  }
  return score;
}

/** The entries that match, best first (stable for equal scores). */
export function paletteRank<T extends PaletteText>(entries: T[], query: string): T[] {
  return entries
    .map((e, i) => ({ e, i, s: paletteScore(e, query) }))
    .filter((x) => x.s >= 0)
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((x) => x.e);
}
