/** How a rail row writes a session's name beside its swatch (LaneSummary.swatch). Apart from title.ts, whose lines.ts import needs Node. */

export const rowText = (name: string, swatch?: string): string => (swatch && name.startsWith(swatch) ? name.slice(swatch.length).trimStart() || name : name);

/** A session's short name on the strip: its first word, four letters at most (a one-letter word takes the next too); two beside a swatch, all that fits. */
export function stripLabel(name: string, swatch?: string): string {
  const w = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const letters = (w[0]?.length ?? 0) > 1 ? w[0]! : w.slice(0, 2).join('');
  return (swatch ?? '') + letters.slice(0, swatch ? 2 : 4).toUpperCase();
}
