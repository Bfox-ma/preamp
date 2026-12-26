/**
 * The Fine wave (ADR 0024): the state in the window's title, which can only hold text. Everything drawn in the
 * window uses ActivityMark.tsx (ADR 0046). A braille wave of dotted bars that rolls while a session works:
 *   h(f, x) = clamp(round(2.5 + 1.7 * sin(2*PI*f/24 - x*0.9)), 1, 4), x = 0..5, f = 0..23, 60 ms a frame.
 * Two columns per braille cell, filled from the bottom. Precomputed; adjacent repeats are the approved motion.
 */
/** 24 frames, one per 60 ms (1.44 s loop), three cells; the title shows two. */
const WAVE_LONG = ['⣆⣠⣾', '⣆⣀⣾', '⣦⣀⣼', '⣧⣀⣴', '⣷⣀⣴', '⣷⣄⣰', '⣿⣄⣠', '⣿⣆⣠', '⣿⣦⣀', '⣿⣦⣀', '⣾⣧⣀', '⣾⣷⣀',
  '⣾⣷⣄', '⣼⣿⣄', '⣴⣿⣆', '⣰⣿⣦', '⣠⣿⣦', '⣠⣾⣧', '⣀⣾⣷', '⣀⣼⣷', '⣀⣴⣿', '⣀⣴⣿', '⣄⣰⣿', '⣄⣠⣿'];
const WAVE = WAVE_LONG.map((s) => s.slice(0, 2));
const WAVE_MS = 60;
const at = (now: number) => Math.floor(now / WAVE_MS) % WAVE.length;
export const waveFrame = (now = Date.now()) => WAVE[at(now)];

/** The still marks: the title has no colour, so every state has its own shape. */
export const WAVE_STILL: Record<'waiting' | 'done' | 'error' | 'idle', string> = {
  waiting: '⣿⣿',
  done: '⣠⣾',
  error: '⣷⣄',
  idle: '⣀⣀',
};
