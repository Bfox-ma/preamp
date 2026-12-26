/** Session names in the rail. Apart from title.ts, whose lines.ts import needs Node. */

export const rowText = (name: string, swatch?: string): string => (swatch && name.startsWith(swatch) ? name.slice(swatch.length).trimStart() : name);

/** Letters only: the caller draws the swatch. Beside one, two letters fit (.sw-code). */
export function stripLabel(name: string, swatch?: string): string {
  // Swatch off first: a keycap's digit counts as a letter here.
  const w = rowText(name, swatch).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const letters = (w[0]?.length ?? 0) > 1 ? w[0]! : w.slice(0, 2).join('');
  return letters.slice(0, swatch ? 2 : 4).toUpperCase();
}
