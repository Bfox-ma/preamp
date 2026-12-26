// What a click asked for, shown before main's push agrees: focus, opening a saved conversation, and the
// last answer of slow reads (shown at once, refreshed behind). docs/architecture.md, The renderer side of the wire.
import type React from 'react';
import { useContext, useEffect, useRef, useState, useSyncExternalStore, createContext } from 'react';

// ---- focus: App registers its optimistic setter; every "show this session" goes through focusSession().
let focusHook: ((id: string) => void) | undefined;
export function setFocusHook(fn: ((id: string) => void) | undefined) {
  focusHook = fn;
}
/** Whose pane may take the keyboard from a list or a button outside the panes, once. */
let keysTo: string | undefined;
export const takesKeys = (id: string) => keysTo === id && ((keysTo = undefined), true);
/**
 * Focus a session: the window shows it now (App's focus intent), main hears it on the same tick. keys: a key or a pick
 * that means "go there", so the caret goes too, wherever it was but in a field.
 */
export function focusSession(id: string, keys = false) {
  if (keys) keysTo = id;
  focusHook?.(id);
  window.quill.focusLane(id);
}

// ---- opening a saved conversation in a session (resume): the pane shows its loading line from the pick.
export type Opening = { sessionId: string; title?: string; size?: number; at: number; seen?: boolean };
const openings = new Map<string, Opening>();
const openSubs = new Set<() => void>();
const notifyOpen = () => openSubs.forEach((f) => f());
const subscribeOpen = (fn: () => void) => {
  openSubs.add(fn);
  return () => void openSubs.delete(fn);
};
/** Drop a lane's opening (the transcript landed, the load ended, or main refused it). */
export function clearOpening(laneId: string, sessionId?: string) {
  const o = openings.get(laneId);
  if (!o || (sessionId && o.sessionId !== sessionId)) return;
  openings.delete(laneId);
  notifyOpen();
}
/**
 * Open a saved conversation in this session. The pane shows 'Resuming …' in the same frame; main's
 * State.loading takes over when it arrives, and the transcript replaces both.
 */
export function openConversation(laneId: string, x: { id: string; title?: string; size?: number; modified?: number }) {
  const o: Opening = { sessionId: x.id, title: x.title, size: x.size, at: Date.now() };
  openings.set(laneId, o);
  notifyOpen();
  window.quill.loadSession(laneId, x.id, x.modified).then(
    (started) => !started && clearOpening(laneId, x.id),
    () => clearOpening(laneId, x.id),
  );
}
export function useOpening(laneId: string): Opening | undefined {
  return useSyncExternalStore(subscribeOpen, () => openings.get(laneId));
}

// ---- slow reads: the last answer per key, shown at once while a fresh read runs behind it.
const cache = new Map<string, unknown>();
export const cached = <T,>(key: string): T | undefined => cache.get(key) as T | undefined;
export const remember = <T,>(key: string, v: T): T => (cache.set(key, v), v);
/**
 * The last value read for `key` at once (undefined the first time), then the fresh one. `read` runs whenever
 * the key changes; a failed read keeps what was shown (or `fallback` if nothing was).
 */
export function useCached<T>(key: string, read: () => Promise<T>, fallback: T, deps: unknown[] = []): T | undefined {
  const [v, setV] = useState<{ key: string; v: T | undefined }>(() => ({ key, v: cached<T>(key) }));
  useEffect(() => {
    let on = true;
    read().then(
      (x) => on && setV({ key, v: remember(key, x) }),
      () => on && setV((cur) => ({ key, v: cur.key === key && cur.v !== undefined ? cur.v : fallback })),
    );
    return () => void (on = false);
  }, [key, ...deps]);
  return v.key === key ? v.v : cached<T>(key);
}

// ---- motion run from code, on the tokens of custom.css.
type Time = '--spring-t' | '--spring-small-t' | '--fade-t' | '--shut-t' | '--quick-t' | '--clear-t';
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
/** For Element.animate(). Nothing under reduced motion: then nothing may run. */
export function motion(time: Time, curve: '--spring' | '--spring-small' | '--ease-out'): KeyframeAnimationOptions | undefined {
  if (calm()) return undefined;
  const css = getComputedStyle(document.documentElement);
  return { duration: parseFloat(css.getPropertyValue(time)), easing: css.getPropertyValue(curve).trim() };
}
/** For scrollTo() and scrollIntoView(): no CSS rule stops a scroll that asks to be smooth. */
export const glide = (): ScrollBehavior => (calm() ? 'instant' : 'smooth');
/** From code, not a CSS class: a kept pane shown again would run that once more. ask: opacity only, its keys stand still. */
export function arrive(el: Element, as: 'fade' | 'pop' | 'slide' | 'ask' = 'fade') {
  const from = (frame: Keyframe, time: Time, curve: '--spring-small' | '--ease-out' = '--ease-out') => {
    const how = motion(time, curve);
    if (how) el.animate([{ ...frame, offset: 0 }], how);
  };
  from({ opacity: 0 }, as === 'pop' ? '--clear-t' : as === 'ask' ? '--quick-t' : '--fade-t');
  if (as === 'pop') from({ scale: 0.96 }, '--spring-small-t', '--spring-small');
  if (as === 'slide') from({ translate: '0 -4px' }, '--fade-t');
}
/** In the cleanup of a layout effect: React takes el away at once, and an inert copy fades in its place. */
export function leave(el: HTMLElement, time: '--shut-t' | '--quick-t', scale = 1) {
  const how = motion(time, '--ease-out');
  // Still on its way in: a copy would start at full opacity and size, a flash.
  if (!how || el.getAnimations({ subtree: true }).some((a) => a instanceof CSSAnimation && /^cl-(pop|fade)$/.test(a.animationName) && a.playState === 'running')) return;
  const copy = el.cloneNode(true) as HTMLElement;
  copy.inert = true;
  const [was, now] = [el, copy].map((x) => [x, ...x.querySelectorAll<HTMLElement>('*')]);
  for (const x of now) for (const a of ['id', 'aria-modal']) x.removeAttribute(a); // modalOpen() and getElementById must not find it
  el.before(copy);
  if (el.popover) copy.showPopover();
  was.forEach((x, i) => x.scrollTop && (now[i].scrollTop = x.scrollTop));
  for (const a of copy.getAnimations({ subtree: true })) a.cancel(); // its entrance would run again
  // The sheet's is in the top layer: over any dialog. Seen before the next frame.
  const over = new MutationObserver(() => document.querySelector('[aria-modal="true"], .sc-sheet:not([inert])') && done());
  const done = () => (over.disconnect(), copy.remove());
  over.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-modal'] });
  copy.animate({ opacity: [1, 0], scale: [1, scale] }, how).onfinish = done;
}

// ---- one clock per interval for every ticking label ('2m 14s', '4m ago', spinners).
/** True inside a hidden (kept) pane: its clocks, window-level keys and portal menus stop until it is shown again. */
export const TickPause = createContext(false);
const clocks = new Map<number, { subs: Set<() => void>; timer: ReturnType<typeof setInterval> }>();
function joinClock(ms: number, fn: () => void) {
  let c = clocks.get(ms);
  if (!c) {
    const subs = new Set<() => void>();
    c = { subs, timer: setInterval(() => subs.forEach((f) => f()), ms) };
    clocks.set(ms, c);
  }
  c.subs.add(fn);
  const mine = c;
  return () => {
    mine.subs.delete(fn);
    if (!mine.subs.size) {
      clearInterval(mine.timer);
      clocks.delete(ms);
    }
  };
}
/** Re-render every `ms` (default 1 s) while `on`, on the shared clock, so every label ticks in one render. */
export function useTick(on: boolean, ms = 1000) {
  const [, tick] = useState(0);
  const paused = useContext(TickPause);
  useEffect(() => {
    if (!on || paused) return;
    return joinClock(ms, () => tick((x) => x + 1));
  }, [on, paused, ms]);
}
/** A value that changes at most once a second, so a quick run of tool calls does not flicker. */
export function useSteady<T>(v: T, ms = 1000): T {
  const [shown, setShown] = useState(v);
  const at = useRef(0);
  useEffect(() => {
    if (v === shown) return;
    const show = () => {
      at.current = Date.now();
      setShown(v);
    };
    const wait = at.current + ms - Date.now();
    if (wait <= 0) return void show();
    const t = setTimeout(show, wait);
    return () => clearTimeout(t);
  }, [v, shown]);
  return shown;
}

/** An ask is answerable once it, and the windows, have stood still for this long. */
const ANSWER_MS = 450;
let moves = 0;
const moveSubs = new Set<() => void>();
/** The windows start to move (PaneGrid): what stands under the pointer is about to be something else. */
export const stampMove = () => (moves++, moveSubs.forEach((f) => f()));
export const subscribeMoves = (fn: () => void) => (moveSubs.add(fn), () => void moveSubs.delete(fn));
export type AnswerGuard = { armed: boolean; ready: () => boolean; may: (e: React.MouseEvent) => boolean };
/**
 * what: all the answer would cover (request id, a batch's ids and ticks, a question's page); any change arms it anew.
 * may(): the press began while armed for this very `what`, and is no second click of a double-click.
 */
export function useAnswerGuard(what: string, on = true): AnswerGuard {
  const now = `${on}#${what}#${useSyncExternalStore(subscribeMoves, () => moves)}`;
  const gen = useRef({ now, n: 0 });
  if (gen.current.now !== now) gen.current = { now, n: gen.current.n + 1 };
  const key = gen.current.n + 1;
  const [armedFor, setArmedFor] = useState<number>();
  useEffect(() => {
    if (!on) return setArmedFor(undefined);
    const t = setTimeout(() => setArmedFor(key), ANSWER_MS);
    return () => clearTimeout(t);
  }, [key, on]);
  const armed = on && armedFor === key;
  /** What an answer is good for now; 0 while it is good for nothing. */
  const live = useRef(0);
  live.current = armed ? key : 0;
  const pressed = useRef(0);
  /** Enter and Space while down, by key. None at a click: it came from no key (a screen reader's). */
  const held = useRef(new Map<string, { at: number }>());
  useEffect(() => {
    const press = () => void (pressed.current = live.current);
    const down = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      if (!e.repeat) held.current.set(e.code, { at: live.current });
      else if (!held.current.has(e.code)) held.current.set(e.code, { at: 0 }); // down since before this was here
    };
    // Its own keyup alone, and after the click that a Space makes on it.
    const up = (e: KeyboardEvent) => {
      const h = held.current.get(e.code);
      if (h) setTimeout(() => held.current.get(e.code) === h && held.current.delete(e.code));
    };
    const blur = () => held.current.clear(); // the keyup goes to another window
    window.addEventListener('pointerdown', press, true);
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('pointerdown', press, true);
      window.removeEventListener('keydown', down, true);
      window.removeEventListener('keyup', up, true);
      window.removeEventListener('blur', blur);
    };
  }, []);
  const [fns] = useState(() => ({
    ready: () => !!live.current,
    may: (e: React.MouseEvent) => {
      const from = pressed.current;
      pressed.current = 0;
      if (!live.current || e.detail > 1) return false;
      if (e.detail) return from === live.current;
      const ok = [...held.current.values()].every((h) => h.at === live.current);
      for (const h of held.current.values()) h.at = 0; // a held Enter clicks again and again
      return ok;
    },
  }));
  return { armed, ...fns };
}
