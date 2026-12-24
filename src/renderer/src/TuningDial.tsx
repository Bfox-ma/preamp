import React, { useContext, useEffect, useRef } from 'react';
import { TickPause } from './instant';

/*
 * Studio's working animation (design M1, 2026-11-25): the prompt card's top rule becomes an FM tuning dial. A
 * printed scale (ticks every 1%, taller every 5% and 10%, 88-108 above them) and a pointer that is a lit LED head
 * with a fading tail, seeking along it in steps at 12 frames a second. It reads the turn (Pulse): while text
 * streams the pointer walks right, faster with the token rate; while Claude thinks, or the request is out, it
 * drifts a step either way; each new tool call jumps it to a new station with a white flash; a pending retry turns
 * it the error colour. It wraps at the right end. Only while working and on screen; with reduced motion the dial
 * and pointer show without moving.
 */

export type Pulse = {
  /** The turn's tokens so far; the walk speed comes from their growth. */
  tokens: number;
  /** A thinking block is open, or the request is out with nothing back yet. */
  idle: boolean;
  /** A retry is pending: the error colour. */
  error: boolean;
  /** Changes whenever a tool call starts: one jump. */
  calls: number;
};

const H = 24; // canvas height; the rule is its bottom pixel row
const RULE = H - 1;
const PAD = 10; // scale inset at each end
const STEP_MS = 83; // 12 frames a second
const TAIL = 8;
const FLASH = 6; // steps the white flash lasts
const FULL_RATE = 70; // tokens a second for the fastest walk

export const TuningDial = React.memo(function TuningDial({ card, on, pulse }: { card: React.RefObject<HTMLDivElement | null>; on: boolean; pulse: React.RefObject<Pulse | null> }) {
  const cv = useRef<HTMLCanvasElement>(null);
  const paused = useContext(TickPause);
  useEffect(() => {
    const c = cv.current;
    const el = card.current;
    if (!on || paused || !c || !el) return;
    const g = c.getContext('2d');
    if (!g) return;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let w = 0;
    let work = '#e69f4c';
    let err = '#ff4d5e';
    let label = '#7d828a';
    let flash = '#ffffff';
    /** A palette's own pointer colour (else the working colour). */
    let pointer = '';
    /** The head's glow, by Glow (Themes.tsx). */
    let blur = 8;
    const measure = () => {
      w = Math.round(el.getBoundingClientRect().width);
      const dpr = window.devicePixelRatio || 1;
      c.width = w * dpr;
      c.height = H * dpr;
      c.style.width = `${w}px`;
      c.style.height = `${H}px`;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      // With the Later tier open on top of the card, stand on the tier's top rule instead.
      const tier = el.previousElementSibling;
      c.style.marginBottom = tier?.classList.contains('lt-tier') ? `${Math.round(el.getBoundingClientRect().top - tier.getBoundingClientRect().top)}px` : '';
      const cs = getComputedStyle(el);
      work = cs.getPropertyValue('--work').trim() || work;
      err = cs.getPropertyValue('--need').trim() || err;
      label = cs.getPropertyValue('--dial-scale').trim() || cs.getPropertyValue('--hf-label').trim() || label;
      pointer = cs.getPropertyValue('--dial-pointer').trim() || '';
      blur = { matte: 0, hifi: 13 }[document.documentElement.dataset.glow ?? ''] ?? 8;
      flash = cs.getPropertyValue('--ink-0').trim() || flash;
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    let pos = 0.08; // 0-1 along the scale
    const tail: number[] = [];
    let lastTokens = pulse.current?.tokens ?? 0;
    let lastCalls = pulse.current?.calls ?? 0;
    let rate = 0;
    let flashing = 0;
    let t = 0;
    const draw = () => {
      const p = pulse.current;
      if (p) {
        const d = Math.max(0, p.tokens - lastTokens);
        lastTokens = p.tokens;
        rate = rate * 0.8 + ((d * 1000) / STEP_MS) * 0.2;
        if (p.calls !== lastCalls) {
          lastCalls = p.calls;
          pos = 0.05 + Math.random() * 0.9;
          tail.length = 0;
          flashing = FLASH;
        }
      }
      if (!still && !flashing) {
        if (p?.idle || rate < 2) pos += (Math.random() - 0.5) * 0.012;
        else pos += 0.003 + Math.min(1, rate / FULL_RATE) * 0.007;
        if (pos > 1) {
          pos = 0;
          tail.length = 0;
        }
        pos = Math.max(0, pos);
      }
      const span = w - PAD * 2;
      const px = Math.round(PAD + pos * span);
      tail.unshift(px);
      if (tail.length > TAIL) tail.length = TAIL;
      g.clearRect(0, 0, w, H);
      // the printed scale
      g.fillStyle = label;
      for (let i = 0; i <= 100; i++) {
        const x = Math.round(PAD + (i / 100) * span);
        const h = i % 10 === 0 ? 6 : i % 5 === 0 ? 4 : 2;
        g.globalAlpha = i % 10 === 0 ? 0.55 : 0.32;
        g.fillRect(x, RULE - h, 1, h);
      }
      g.globalAlpha = 0.8;
      g.font = '600 7px "Geist Mono", ui-monospace, monospace';
      g.textBaseline = 'alphabetic';
      [88, 92, 96, 100, 104, 108].forEach((f, i) => {
        const x = PAD + (i / 5) * span;
        const s = String(f);
        const tw = g.measureText(s).width;
        g.fillText(s, Math.round(Math.min(w - tw, Math.max(0, x - tw / 2))), 8);
      });
      // the pointer: a lit head, then its fading tail along the rule
      const col = p?.error ? err : flashing ? flash : pointer || work;
      g.fillStyle = col;
      g.shadowColor = col;
      for (let k = tail.length - 1; k >= 0; k--) {
        const x = tail[k]!;
        g.globalAlpha = k === 0 ? 1 : (1 - k / TAIL) * 0.7;
        g.shadowBlur = k === 0 ? blur : 0;
        if (k === 0) g.fillRect(x - 1, 9, 3, RULE - 9 + 1);
        else g.fillRect(x - 1, RULE - 3, 3, 4);
      }
      g.globalAlpha = 1;
      g.shadowBlur = 0;
      if (flashing) flashing--;
    };
    let last = 0;
    let raf = 0;
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      if (now - last < STEP_MS || document.hidden) return;
      last = now;
      t += 1;
      if (t % 12 === 0) measure(); // a theme switch or the Later tier opening
      draw();
    };
    draw();
    if (!still) raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      g.clearRect(0, 0, c.width, c.height);
    };
  }, [on, paused, card, pulse]);
  return on ? <canvas ref={cv} className="pc-dial" aria-hidden="true" /> : null;
});
