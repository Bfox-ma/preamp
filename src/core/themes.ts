// Studio's looks as plain data and pure helpers (Settings > Appearance, ADR 0031): the Display ids (a readout and
// state colour set each, CSS in studio.css), the Chassis and Glow ids, and the variables of the Custom Display. Main
// uses validDisplay() to keep a project's Display; the renderer (Themes.tsx) does the rest.

export const DISPLAY_IDS = [
  'sonyes', 'hk730', 'hk730m', 'marantz', 'mcintosh', 'pioneer', 'technics', 'nakamichi', 'akai',
  'braun', 'sansui', 'yamaha', 'kenwood', 'beomaster', 'onkyo', 'studer', 'nagra', 'luxman',
] as const;
export type DisplayId = (typeof DISPLAY_IDS)[number] | 'custom';
export const DEFAULT_DISPLAY: DisplayId = 'sonyes';

export const CHASSIS_IDS = ['black', 'gunmetal', 'obsidian', 'avionics'] as const;
export type ChassisId = (typeof CHASSIS_IDS)[number];
export const GLOW_IDS = ['matte', 'studio', 'hifi'] as const;
export type GlowId = (typeof GLOW_IDS)[number];

/** A stored Display as one that exists; undefined when it is none of them. 'sunset' was the default before Champagne ('sonyes'). */
export function knownDisplay(v: unknown): DisplayId | undefined {
  if (v === 'sunset') return DEFAULT_DISPLAY;
  return v === 'custom' || (DISPLAY_IDS as readonly unknown[]).includes(v) ? (v as DisplayId) : undefined;
}
export const validDisplay = (v: unknown): DisplayId => knownDisplay(v) ?? DEFAULT_DISPLAY;
export const validChassis = (v: unknown): ChassisId => ((CHASSIS_IDS as readonly unknown[]).includes(v) ? (v as ChassisId) : 'black');
export const validGlow = (v: unknown): GlowId => ((GLOW_IDS as readonly unknown[]).includes(v) ? (v as GlowId) : 'studio');

/** The Custom Display's three colours, each #rrggbb. */
export type CustomDisplay = { readout: string; work: string; done: string };
export const DEFAULT_CUSTOM: CustomDisplay = { readout: '#7dfad0', work: '#ff9a3d', done: '#a6e86f' };

/** Whatever was stored as three usable colours: a channel that is not #rrggbb falls back to its default. */
export function validCustom(v: unknown): CustomDisplay {
  const c = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const hex = (k: keyof CustomDisplay) => (typeof c[k] === 'string' && /^#[0-9a-f]{6}$/i.test(c[k]) ? c[k].toLowerCase() : DEFAULT_CUSTOM[k]);
  return { readout: hex('readout'), work: hex('work'), done: hex('done') };
}

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const rgb = (hex: string) => channels(hex).join(' ');
/** A colour mixed with white, for text in it. */
const lighter = (hex: string, by: number) => `#${channels(hex).map((n) => Math.round(n + (255 - n) * by).toString(16).padStart(2, '0')).join('')}`;

/**
 * Every variable a Display sets, from the Custom Display's three colours. Needs you is not one of them: it stays the
 * same red, so it can never be tuned into something that reads as fine.
 */
export function customDisplayVars(custom: unknown): Record<`--${string}`, string> {
  const { readout, work, done } = validCustom(custom);
  return {
    '--hf-silver': readout, '--hf-silver-rgb': rgb(readout), '--st-glow-rgb': rgb(readout),
    '--work': work, '--work-rgb': rgb(work), '--work-text': lighter(work, 0.45),
    '--need': '#ff4d5e', '--need-rgb': '255 77 94', '--need-text': '#ff9da6',
    '--done': done, '--done-rgb': rgb(done), '--done-text': lighter(done, 0.45),
    '--zone-0': done, '--zone-1': readout, '--zone-2': work,
    '--dial-scale': readout, '--dial-pointer': work,
    '--c-88c0d0': readout, '--c-8fbcbb': work,
  };
}
