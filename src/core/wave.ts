/**
 * The Fine wave: the app's status mark (ADR 0024). A braille wave of dotted bars that rolls while a session
 * works. One formula on one wall clock, so the rail, the window title and the working line roll in step:
 *   h(f, x) = clamp(round(2.5 + 1.7 * sin(2*PI*f/24 - x*0.9)), 1, 4), x = 0..5, f = 0..23, 60 ms a frame.
 * Two columns per braille cell, filled from the bottom. Precomputed; adjacent repeats are the approved motion.
 */
/** 24 frames, one per 60 ms (1.44 s loop). Long wave (the working line): three cells. */
export const WAVE_LONG = ['⣆⣠⣾', '⣆⣀⣾', '⣦⣀⣼', '⣧⣀⣴', '⣷⣀⣴', '⣷⣄⣰', '⣿⣄⣠', '⣿⣆⣠', '⣿⣦⣀', '⣿⣦⣀', '⣾⣧⣀', '⣾⣷⣀',
  '⣾⣷⣄', '⣼⣿⣄', '⣴⣿⣆', '⣰⣿⣦', '⣠⣿⣦', '⣠⣾⣧', '⣀⣾⣷', '⣀⣼⣷', '⣀⣴⣿', '⣀⣴⣿', '⣄⣰⣿', '⣄⣠⣿'];
/** Short wave (the rail and the title): the first two cells of each long frame. */
export const WAVE = WAVE_LONG.map((s) => s.slice(0, 2));
export const WAVE_MS = 60;
export const WAVE_LOOP_MS = WAVE_MS * WAVE.length;
const at = (now: number) => Math.floor(now / WAVE_MS) % WAVE.length;
export const waveFrame = (now = Date.now()) => WAVE[at(now)];
export const waveLongFrame = (now = Date.now()) => WAVE_LONG[at(now)];

/** The still marks: the title has no colour, so every state has its own shape. */
export const WAVE_STILL: Record<'waiting' | 'done' | 'error' | 'idle', string> = {
  waiting: '⣿⣿',
  done: '⣠⣾',
  error: '⣷⣄',
  idle: '⣀⣀',
};
/** A retry row's mark in the working line: a flatline. */
export const WAVE_FLAT = '⣀⣀⣀';

/** Column heights (0..4) of a frame, decoded from its braille cells: two bottom-filled columns per cell. */
export function waveColumns(frame: string): number[] {
  const out: number[] = [];
  for (const ch of frame) {
    const b = ch.codePointAt(0)! - 0x2800;
    const count = (bits: number[]) => bits.filter((x) => b & x).length;
    out.push(count([0x40, 0x04, 0x02, 0x01]), count([0x80, 0x20, 0x10, 0x08]));
  }
  return out;
}

/** The same wave at any length (the collapsed rail's five cells, design W5): the formula above, frame by frame.
 *  waveFrames(3) is WAVE_LONG. */
export function waveFrames(cells: number): string[] {
  const left = [0x40, 0x04, 0x02, 0x01];
  const right = [0x80, 0x20, 0x10, 0x08];
  const h = (f: number, x: number) => Math.max(1, Math.min(4, Math.round(2.5 + 1.7 * Math.sin((2 * Math.PI * f) / 24 - x * 0.9))));
  const sum = (bits: number[], n: number) => bits.slice(0, n).reduce((a, b) => a + b, 0);
  return Array.from({ length: 24 }, (_, f) =>
    Array.from({ length: cells }, (_, c) => String.fromCharCode(0x2800 + sum(left, h(f, 2 * c)) + sum(right, h(f, 2 * c + 1)))).join(''),
  );
}
/** Still shapes at any length: needs you full, done settling at the end, error broken at the end, idle flat. */
export const waveStill = (cells: number): Record<'waiting' | 'done' | 'error' | 'idle', string> => ({
  waiting: '\u28ff'.repeat(cells),
  done: '\u28c0'.repeat(Math.max(0, cells - 2)) + WAVE_STILL.done,
  error: '\u28c0'.repeat(Math.max(0, cells - 2)) + WAVE_STILL.error,
  idle: '\u28c0'.repeat(cells),
});


/** The rails' wave by state (design round 4, 2026-12-09): each state its own drawing, every frame 120 ms (the rail
 *  steps on the even frames of the working wave). working: the Fine wave; background (the turn is over, agents or
 *  shells still run): a lower roll, dimmed by the class; compacting: every bar up, pressed in from both ends until
 *  it is nearly flat, then back; waiting (needs you): two taps of every bar, then a pause; limit (waiting for a
 *  reset or a switch): a dot walking the flat line, dimmed; error: a jagged line that dims once a loop (CSS);
 *  done (unread): a staircase up to full; seen: the staircase dimmed (CSS); idle: a dotted line. */
export type RailKind = 'working' | 'background' | 'compacting' | 'waiting' | 'limit' | 'error' | 'done' | 'seen' | 'idle';
const JAGGED = [1, 4, 1, 1, 3, 1, 4, 2, 1, 1, 4, 1, 2, 1];
export function railFrames(kind: RailKind, cells: number): string[] {
  const left = [0x40, 0x04, 0x02, 0x01];
  const right = [0x80, 0x20, 0x10, 0x08];
  const cols = cells * 2;
  const sum = (bits: number[], n: number) => bits.slice(0, Math.max(0, Math.min(4, n))).reduce((a, b) => a + b, 0);
  const draw = (h: (x: number) => number) => Array.from({ length: cells }, (_, c) => String.fromCharCode(0x2800 + sum(left, h(2 * c)) + sum(right, h(2 * c + 1)))).join('');
  const clamp = (v: number, lo = 1) => Math.max(lo, Math.min(4, Math.round(v)));
  const frames = (n: number, h: (f: number, x: number) => number) => Array.from({ length: n }, (_, f) => draw((x) => h(f, x)));
  switch (kind) {
    case 'working':
      return waveFrames(cells).filter((_, i) => i % 2 === 0);
    case 'background':
      return frames(24, (f, x) => clamp(2 + 1.25 * Math.sin((2 * Math.PI * f) / 24 - x * 0.9)));
    case 'compacting': {
      const mid = (cols - 1) / 2;
      return frames(24, (f, x) => {
        const k = 0.5 - 0.5 * Math.cos(Math.PI * (1 - Math.abs(f / 12 - 1)));
        return clamp(4 - k * (3 + Math.abs(x - mid) / mid), 0);
      });
    }
    case 'waiting':
      return frames(24, (f) => (f === 0 || f === 3 ? 4 : 1));
    case 'limit':
      return frames(cols, (f, x) => (x === f ? 2 : 1));
    case 'error':
      return [draw((x) => JAGGED[x % JAGGED.length])];
    case 'done':
    case 'seen':
      return [draw((x) => clamp(1 + (3 * x) / (cols - 1)))];
    case 'idle':
      return [draw((x) => x % 2)];
  }
}
