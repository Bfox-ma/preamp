/** Session names in the rail. Apart from title.ts, whose lines.ts import needs Node. */

export const rowText = (name: string, swatch?: string): string => (swatch && name.startsWith(swatch) ? name.slice(swatch.length).trimStart() : name);

// Scripts that keep to one monospace cell; fullwidth forms count as Latin but take two.
const NARROW = /^(?![\uFF00-\uFFEF])[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}0-9]$/u;

/** Letters only: the caller draws the swatch. Beside one, .sw-code has room for two narrow letters or one wide. */
export function stripLabel(name: string, swatch?: string): string {
  // Swatch off first: a keycap's digit counts as a letter here.
  const w = rowText(name, swatch).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const letters = (w[0]?.length ?? 0) > 1 ? w[0]! : w.slice(0, 2).join('');
  if (!swatch) return letters.slice(0, 4).toUpperCase();
  const two = [...letters.toUpperCase()].slice(0, 2); // after the case change: one letter can become two
  return two.every((c) => NARROW.test(c)) ? two.join('') : two[0]!;
}
