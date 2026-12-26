import React, { createContext, useContext, useMemo, useSyncExternalStore } from 'react';
import { customDisplayVars, DEFAULT_CUSTOM, DEFAULT_DISPLAY, validChassis, validCustom, validDisplay, validGlow } from '../../core/themes';
import type { ChassisId, CustomDisplay, DisplayId, GlowId } from '../../core/themes';
import { store } from './common';
import { SCHEME } from './Ansi';
import { Vfd } from './ui';

/*
 * This fork applies none of the choices below and hides their pickers: FIXED_LOOK, ADR 0038. Upstream's code and stored
 * values stay so its changes still merge. What follows is upstream's behaviour.
 * index.html sets <html data-theme="night"> (studio.css is scoped to it) before anything paints. Remembered per machine:
 *   Chassis  what the panels are made of (<html data-chassis>; black: no attribute)
 *   Display  the readouts' and states' colours (<html data-palette>; Champagne: no attribute), 18 or your own three
 *   Glow     how much light they give off (<html data-glow>; studio: no attribute)
 * A project can have its own Display (UserProject.display): its sessions' panes and Details carry data-palette
 * themselves (useDisplayScope). A demo run's ?palette= / ?chassis= / ?glow= win for that run without being stored.
 * It is all CSS variables (studio.css): no component draws differently for one of them.
 */

export type { ChassisId, CustomDisplay, DisplayId, GlowId };
/** The Display's old name; the stored key and ?palette= keep it. */
export type PaletteId = DisplayId;

const PKEY = 'quill.studioPalette';
const CKEY = 'quill.studioChassis';
const GKEY = 'quill.studioGlow';
const CUSTOM_KEY = 'quill.studioCustom';

/** Studio's Displays: readout, working, needs you, done (CSS in studio.css). Each is inspired by a piece of classic hi-fi gear,
 *  named for its look rather than its maker; the ids are the original stored keys, so saved choices still load. Champagne is
 *  the default. */
export const PALETTES: { id: DisplayId; label: string; note: string; sw: [string, string, string, string] }[] = [
  { id: 'sonyes', label: 'Champagne', note: 'Warm champagne, amber working', sw: ['#f2d694', '#e69f4c', '#ff4d5e', '#84dca0'] },
  { id: 'hk730', label: 'Mint Receiver', note: 'Mint dial, amber pointer', sw: ['#7dfad0', '#ff9a3d', '#ff4d5e', '#a6e86f'] },
  { id: 'hk730m', label: 'Mint Receiver, all mint', note: 'Mint dial, mint working', sw: ['#cffbe9', '#62f2c4', '#ff4d5e', '#a6e86f'] },
  { id: 'marantz', label: 'Bluebird', note: 'Blue dial, gold pointer', sw: ['#8fd3ff', '#f2c46d', '#ff5a5a', '#9be3a8'] },
  { id: 'mcintosh', label: 'Blue Meter', note: 'Blue meters, green lettering', sw: ['#6fb8ff', '#4dff8a', '#ff5a5a', '#c4cedc'] },
  { id: 'pioneer', label: 'Silverface', note: 'Blue-white dial glass', sw: ['#cfeaff', '#6fd6ff', '#ff3b30', '#9be36b'] },
  { id: 'technics', label: 'Cassette VFD', note: 'Cyan fluorescent display', sw: ['#4de3ff', '#4de3ff', '#ff2a40', '#9bff6b'] },
  { id: 'nakamichi', label: 'Aqua Peak', note: 'Aqua with orange peaks', sw: ['#57ffd9', '#ff8a3d', '#ff4d6d', '#b6f07a'] },
  { id: 'akai', label: 'Reel Green', note: 'Phosphor green, amber working', sw: ['#8dff5a', '#ffb347', '#ff5a3d', '#d8ff9e'] },
  { id: 'braun', label: 'Bauhaus White', note: 'Off-white, one orange switch', sw: ['#f5f3ed', '#ff5a1f', '#ff3b30', '#42d484'] },
  { id: 'sansui', label: 'Orange Glow', note: 'Deep orange dial glow', sw: ['#ff964f', '#ffc857', '#ff4d5e', '#b5e48c'] },
  { id: 'yamaha', label: 'Copper Dial', note: 'Copper dial, teal working', sw: ['#f4a982', '#5fd6c6', '#ff4d5e', '#a8e08a'] },
  { id: 'kenwood', label: 'Deep Blue', note: 'Deep blue, violet working', sw: ['#7cb2ff', '#c49bff', '#ff4d5e', '#6be8c8'] },
  { id: 'beomaster', label: 'Danish Rose', note: 'Pale rose, sand pointer', sw: ['#ffb8c9', '#f5c278', '#ff4d5e', '#8ddbb2'] },
  { id: 'onkyo', label: 'Lilac Dial', note: 'Lilac dial, sky pointer', sw: ['#d6c7ff', '#7cd4ff', '#ff4d5e', '#8fe8b2'] },
  { id: 'studer', label: 'Swiss Tape', note: 'Red-orange tape counter', sw: ['#ff8a7a', '#ffb366', '#ff3b5c', '#96cfa0'] },
  { id: 'nagra', label: 'Field Recorder', note: 'Cool steel and white', sw: ['#eef1f5', '#bcc7d6', '#ff3b30', '#90a6bd'] },
  { id: 'luxman', label: 'Ivory & Gold', note: 'Ivory, gold and sage', sw: ['#f0ebe1', '#d6c096', '#ff4d5e', '#a8c7a3'] },
  { id: 'custom', label: 'Custom', note: 'Your own three colours', sw: ['var(--th-c-readout)', 'var(--th-c-work)', '#ff4d5e', 'var(--th-c-done)'] },
];
/** The cards in Settings > Appearance, grouped by the readout's light; Custom has its own rack under them. */
const DISPLAY_GROUPS: { label: string; ids: DisplayId[] }[] = [
  { label: 'Warm', ids: ['sonyes', 'sansui', 'yamaha', 'beomaster', 'studer', 'luxman'] },
  { label: 'Cool', ids: ['hk730', 'hk730m', 'marantz', 'mcintosh', 'pioneer', 'technics', 'nakamichi', 'akai', 'kenwood', 'onkyo'] },
  { label: 'Minimal', ids: ['braun', 'nagra'] },
];
export const CHASSIS: { id: ChassisId; label: string; note: string; sw: [string, string, string] }[] = [
  { id: 'black', label: 'Black', note: 'Near-black panels, neutral hairlines.', sw: ['#08090a', '#0e0f11', '#15171a'] },
  { id: 'gunmetal', label: 'Gunmetal', note: 'Blue-grey steel, a step lighter.', sw: ['#111418', '#171b21', '#1f242c'] },
  { id: 'obsidian', label: 'Warm Obsidian', note: 'Black with a little brown in it.', sw: ['#0e0c0a', '#151210', '#1e1a16'] },
  { id: 'avionics', label: 'Avionics Navy', note: 'Dark instrument-panel navy.', sw: ['#090e16', '#0f1623', '#162032'] },
];
export const GLOWS: { id: GlowId; label: string; note: string }[] = [
  { id: 'matte', label: 'Matte', note: 'No glow and no scanlines' },
  { id: 'studio', label: 'Studio', note: 'A light glow and faint scanlines' },
  { id: 'hifi', label: 'Hi-Fi', note: 'A strong glow and deeper glass' },
];

/** Stored and per-project choices are kept, not applied (ADR 0038). */
export const FIXED_LOOK = true;

const subs = new Set<() => void>();
const subscribe = (f: () => void) => {
  subs.add(f);
  return () => void subs.delete(f);
};
const asked = new URLSearchParams(location.search);
const readCustom = (): CustomDisplay => {
  try {
    return validCustom(JSON.parse(store.get(CUSTOM_KEY, '{}')));
  } catch {
    return DEFAULT_CUSTOM;
  }
};
let palette: DisplayId = validDisplay(asked.get('palette') ?? store.get(PKEY, DEFAULT_DISPLAY));
let chassis: ChassisId = validChassis(asked.get('chassis') ?? store.get(CKEY, 'black'));
let glow: GlowId = validGlow(asked.get('glow') ?? store.get(GKEY, 'studio'));
let custom: CustomDisplay = readCustom();

/** The Custom Display as inline variables, for a pane (React's style) or, below, for <html>. */
export const customDisplayStyle = (c: CustomDisplay) => customDisplayVars(c) as React.CSSProperties;

function apply() {
  const el = document.documentElement;
  const mark = (key: 'palette' | 'chassis' | 'glow', id: string, plain: string) => {
    if (id === plain) delete el.dataset[key];
    else el.dataset[key] = id;
  };
  mark('palette', FIXED_LOOK ? DEFAULT_DISPLAY : palette, DEFAULT_DISPLAY);
  mark('chassis', FIXED_LOOK ? 'black' : chassis, 'black');
  mark('glow', FIXED_LOOK ? 'matte' : glow, 'studio');
  for (const [k, v] of Object.entries(customDisplayVars(custom))) {
    if (palette === 'custom' && !FIXED_LOOK) el.style.setProperty(k, v);
    else el.style.removeProperty(k);
  }
}
/** Called once before the first render, so nothing flashes the defaults. */
export const applyStoredPalette = apply;
const changed = () => (apply(), subs.forEach((f) => f()));

export function setPalette(id: DisplayId) {
  palette = id;
  store.set(PKEY, id);
  changed();
}
export function setChassis(id: ChassisId) {
  chassis = id;
  store.set(CKEY, id);
  changed();
}
export function setGlow(id: GlowId) {
  glow = id;
  store.set(GKEY, id);
  changed();
}
export function setCustomDisplay(patch: Partial<CustomDisplay>) {
  custom = validCustom({ ...custom, ...patch });
  store.set(CUSTOM_KEY, JSON.stringify(custom));
  changed();
}
/** The current choices, for menus built on each render (MenuBar). */
export const paletteNow = () => palette;
export const chassisNow = () => chassis;
export const glowNow = () => glow;
export const customDisplayNow = () => custom;
export const usePalette = () => useSyncExternalStore(subscribe, paletteNow);
export const useChassis = () => useSyncExternalStore(subscribe, chassisNow);
export const useGlow = () => useSyncExternalStore(subscribe, glowNow);
export const useCustomDisplay = () => useSyncExternalStore(subscribe, customDisplayNow);

/** The project Display of the pane this is in; undefined: the app's. */
export const PaneDisplay = createContext<DisplayId | undefined>(undefined);
/** What a pane (or Details) with its own Display puts on its element; a pane without one never re-renders for it. */
export function useDisplayScope(display?: DisplayId): React.CSSProperties | undefined {
  const mine = useSyncExternalStore(subscribe, () => (display === 'custom' ? custom : undefined));
  return useMemo(() => mine && customDisplayStyle(mine), [mine]);
}
/** Changes when the colours around this component do: for what reads them into a canvas or a picture (Terminal, MermaidRack). */
export function useLookKey(): string {
  const scope = useContext(PaneDisplay);
  const app = useSyncExternalStore(subscribe, () => `${palette} ${chassis} ${custom.readout} ${custom.work} ${custom.done}`);
  return `${scope ?? ''} ${app}`;
}

/** xterm's colours, from the Studio variables where the terminal stands (its pane's Display); the 16 are the chat's. */
export function termTheme(el: Element) {
  const cs = getComputedStyle(el);
  const v = (name: string, or: string) => cs.getPropertyValue(name).trim() || or;
  const background = v('--st-win', '#040405');
  return {
    background,
    foreground: v('--ink-1', '#dcdcdc'),
    cursor: v('--hf-silver', '#f2d694'),
    cursorAccent: background,
    selectionBackground: `rgba(${v('--hf-silver-rgb', '242 214 148').split(/\s+/).join(', ')}, 0.28)`,
    black: SCHEME[0], red: SCHEME[1], green: SCHEME[2], yellow: SCHEME[3], blue: SCHEME[4], magenta: SCHEME[5], cyan: SCHEME[6], white: SCHEME[7],
    brightBlack: SCHEME[8], brightRed: SCHEME[9], brightGreen: SCHEME[10], brightYellow: SCHEME[11], brightBlue: SCHEME[12], brightMagenta: SCHEME[13], brightCyan: SCHEME[14], brightWhite: SCHEME[15],
  };
}

/** The live preview: the app's own readout and state colours behind the display's glass, so it shows what you picked. */
function PaletteDisplay({ display, chassis: ch, glow: gl }: { display: string; chassis: string; glow: string }) {
  const n = 40;
  const lit = Math.round(n * 0.71);
  return (
    <div className="th-disp" role="img" aria-label={`Preview: ${display}, ${ch}, ${gl}`}>
      <span className="th-disp-top">
        {([['Display', display], ['Chassis', ch], ['Glow', gl]] as const).map(([k, v]) => (
          <span key={k}>
            <span className="hf-label">{k}</span>
            <b>{v}</b>
          </span>
        ))}
      </span>
      <span className="th-disp-ro">
        <span>
          <span className="hf-label">ctx</span>
          <Vfd text="38%" />
        </span>
        <span>
          <span className="hf-label">5h</span>
          <Vfd text="71%" />
        </span>
      </span>
      <span className="sd-segs th-disp-segs">
        {Array.from({ length: n }, (_, i) => (
          <i key={i} className={`${i < lit ? 'on ' : ''}z${Math.floor((i * 3) / n)}`} />
        ))}
      </span>
      <span className="th-disp-st">
        <span><i className="working" />working</span>
        <span><i className="need" />needs you</span>
        <span><i className="done" />done</span>
      </span>
    </div>
  );
}

const Pips = ({ sw }: { sw: readonly string[] }) => (
  <span className="th-pal-sw" aria-hidden="true">
    {sw.map((c, i) => (
      <i key={i} style={{ background: c, color: c }} />
    ))}
  </span>
);

const TUNE: [keyof CustomDisplay, string][] = [['readout', 'Readout'], ['work', 'Working'], ['done', 'Done']];
/** The Custom Display: a click on its row, or a change to any of its three colours, puts it on. */
function CustomRack({ c, on }: { c: CustomDisplay; on: boolean }) {
  const p = PALETTES.find((x) => x.id === 'custom')!;
  return (
    <section className={`th-pal-rack th-custom${on ? ' on' : ''}`} data-label="Custom">
      <button className={`th-card${on ? ' on' : ''}`} aria-pressed={on} onClick={() => setPalette('custom')}>
        <span className="th-card-top">
          <span className="th-pal-lamp" />
          <span className="th-card-n">{p.label}</span>
          <Pips sw={p.sw} />
        </span>
        <span className="th-card-note">{p.note}</span>
      </button>
      <div className="th-tune">
        {TUNE.map(([k, label]) => (
          <label key={k} className="th-tune-sw">
            <input
              type="color"
              value={c[k]}
              onChange={(e) => {
                setCustomDisplay({ [k]: e.currentTarget.value });
                if (palette !== 'custom') setPalette('custom');
              }}
            />
            <span>{label}</span>
            <code>{c[k]}</code>
          </label>
        ))}
        <span className="th-tune-note">Needs you and error stay high-contrast red</span>
      </div>
    </section>
  );
}

/** Settings > Appearance: the live preview beside Chassis and Glow (they stay in view), every Display as a card, Custom. */
export const ThemeSettings = () => (FIXED_LOOK ? <p className="th-glow-note">There is one look, so there is nothing to choose here.</p> : <LookPickers />);
function LookPickers() {
  const pal = usePalette();
  const ch = useChassis();
  const gl = useGlow();
  const mine = useCustomDisplay();
  const cur = PALETTES.find((p) => p.id === pal) ?? PALETTES[0]!;
  const glowOn = GLOWS.find((g) => g.id === gl)!;
  return (
    <div className="th-a2" style={{ '--th-c-readout': mine.readout, '--th-c-work': mine.work, '--th-c-done': mine.done } as React.CSSProperties}>
      <div className="th-deck">
        <PaletteDisplay display={cur.label} chassis={CHASSIS.find((c) => c.id === ch)!.label} glow={glowOn.label} />
        <div className="th-side">
          <section className="th-pal-rack" data-label="Chassis">
            <div className="th-chs" role="radiogroup" aria-label="Chassis">
              {CHASSIS.map((c) => (
                <button key={c.id} role="radio" aria-checked={ch === c.id} className={`th-ch${ch === c.id ? ' on' : ''}`} onClick={() => setChassis(c.id)} title={c.note}>
                  <span className="th-ch-sw" aria-hidden="true">
                    {c.sw.map((x) => (
                      <i key={x} style={{ background: x }} />
                    ))}
                  </span>
                  <span className="th-ch-n">
                    <span className="th-pal-lamp" />
                    {c.label}
                  </span>
                </button>
              ))}
            </div>
          </section>
          <section className="th-pal-rack" data-label="Glow">
            <div className="rk-seg th-glow" role="radiogroup" aria-label="Glow">
              {GLOWS.map((g) => (
                <button key={g.id} role="radio" aria-checked={gl === g.id} onClick={() => setGlow(g.id)}>
                  {g.label}
                </button>
              ))}
            </div>
            <p className="th-glow-note">{glowOn.note}</p>
          </section>
        </div>
      </div>
      <section className="th-pal-rack" data-label="Display" role="radiogroup" aria-label="Display">
        {DISPLAY_GROUPS.map((g) => (
          <React.Fragment key={g.label}>
            <div className="th-grp" aria-hidden="true">{g.label}</div>
            <div className="th-grid">
              {g.ids.map((id) => {
                const p = PALETTES.find((x) => x.id === id)!;
                return (
                  <button key={id} role="radio" aria-checked={pal === id} className={`th-card${pal === id ? ' on' : ''}`} onClick={() => setPalette(id)}>
                    <span className="th-card-top">
                      <span className="th-pal-lamp" />
                      <span className="th-card-n">{p.label}</span>
                      <Pips sw={p.sw} />
                    </span>
                    <span className="th-card-note">{p.note}</span>
                  </button>
                );
              })}
            </div>
          </React.Fragment>
        ))}
      </section>
      <CustomRack c={mine} on={pal === 'custom'} />
    </div>
  );
}
