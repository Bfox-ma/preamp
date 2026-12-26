/** Session names in the rail. Apart from title.ts, whose lines.ts import needs Node. */

export const rowText = (name: string, swatch?: string): string => (swatch && name.startsWith(swatch) ? name.slice(swatch.length).trimStart() : name);

// One cell wide; fullwidth forms count as Latin but take two.
const NARROW = /^(?![\uFF00-\uFFEF])[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}0-9]$/u;

/** A session with no swatch in the collapsed rail: two narrow letters of its name, or one wide. */
export function stripLabel(name: string): string {
  const w = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const two = [...((w[0]?.length ?? 0) > 1 ? w[0]! : w.slice(0, 2).join(''))].slice(0, 2);
  return two.every((c) => NARROW.test(c)) ? two.join('') : two[0]!;
}
