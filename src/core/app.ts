/** The app's user-visible name: window title, toasts, Start menu shortcut, terminal titles. Rename here. */
export const APP_NAME = 'Preamp';

/**
 * Account colours (ADR 0002 amendment, 2026-11-27): one per Claude account, shown only on the account's own mark
 * (the prompt strip's account cell, the session hover card, the Accounts settings). No teal. The first six are handed
 * out in turn to accounts without a pick; the rest (and any custom colour) are there to choose in Settings > Accounts.
 */
export const ACCOUNT_COLORS: readonly (readonly [name: string, hex: string])[] = [
  ['blue', '#6fa8ff'],
  ['rose', '#ff7eb6'],
  ['sand', '#e6c79c'],
  ['sky', '#8fd8ff'],
  ['lime', '#c9ef6b'],
  ['white', '#e8eaee'],
  ['cobalt', '#4f7dff'],
  ['indigo', '#8a8fff'],
  ['periwinkle', '#b3bfff'],
  ['ice', '#c8eeff'],
  ['pink', '#ffa6d2'],
  ['magenta', '#e86bff'],
  ['plum', '#c58ad8'],
  ['red', '#ff5f6d'],
  ['salmon', '#ff9a8a'],
  ['peach', '#ffc29e'],
  ['orange', '#ff9b45'],
  ['copper', '#d8875a'],
  ['gold', '#ffd75e'],
  ['lemon', '#f4f07a'],
  ['olive', '#b7c46a'],
  ['moss', '#8fbf6a'],
  ['silver', '#b9bec7'],
  ['slate', '#8e9aaf'],
];
/** How many of `ACCOUNT_COLORS` are handed out in turn. */
export const ACCOUNT_COLORS_AUTO = 6;

/** Curated gradient presets for accounts (stored as `grad:#hex1,#hex2[,...]`). Antigravity's rainbow is first. */
export const ACCOUNT_GRADIENTS: readonly (readonly [name: string, value: string])[] = [
  ['antigravity', 'grad:#3186ff,#00b95c,#ffe432,#fc413d'],
  ['sunset', 'grad:#ff9b45,#ff5f6d'],
  ['claude', 'grad:#ff9b45,#e6c79c'],
  ['aurora', 'grad:#6fa8ff,#c58ad8'],
  ['prism', 'grad:#8fd8ff,#b3bfff,#ff7eb6'],
  ['neon', 'grad:#c9ef6b,#8fd8ff'],
  ['ember', 'grad:#ffd75e,#ff7eb6'],
  ['cyber', 'grad:#e86bff,#4f7dff'],
];
export const ANTIGRAVITY_GRADIENT = ACCOUNT_GRADIENTS[0][1];

const HEX_RE = /^#[0-9a-f]{6}$/i;
const GRAD_RE = /^grad:#[0-9a-f]{6}(?:,#[0-9a-f]{6}){1,3}$/i;

/** True for a solid #rrggbb colour or a 2-4 stop gradient (`grad:#rrggbb,#rrggbb,...`). */
export const isAccountColor = (v: string): boolean => HEX_RE.test(v) || GRAD_RE.test(v);

/** The hex stops of an account colour (one stop for a solid colour, 2-4 for a gradient). */
export function colorStops(v?: string): string[] {
  if (!v) return [];
  if (GRAD_RE.test(v)) return v.slice(5).toLowerCase().split(',');
  return HEX_RE.test(v) ? [v.toLowerCase()] : [];
}

/** A single CSS colour representing `v` (first stop for gradients), safe for color-mix, shadows and SVG charts. */
export function colorSolid(v?: string): string | undefined {
  if (!v) return undefined;
  const stops = colorStops(v);
  return stops.length ? stops[0] : v;
}

/** A CSS background value for `v`: linear-gradient(...) for gradients, the solid colour otherwise. */
export function colorCss(v?: string, angle = 135): string | undefined {
  if (!v) return undefined;
  const stops = colorStops(v);
  return stops.length > 1 ? `linear-gradient(${angle}deg, ${stops.join(', ')})` : v;
}
