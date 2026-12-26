/**
 * Right-click on a session (sidebar row or strip tile): the Windows Terminal tab menu. Change tab color,
 * Rename tab, Duplicate tab; the colour flyout with WT's 16 colours, Reset and Custom; Custom widens the
 * flyout into a spectrum picker (hue x saturation, brightness slider, More for hex and R/G/B, OK).
 * Wording and colours copy Windows Terminal on purpose (ADR 0002 amendment).
 */
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { LaneSummary } from '../../main/index';
import { Ico } from './icons';
import { noProject } from './common';
import { openBeside, PairList, useOpenLanes } from './Team';

/** Windows Terminal's tab colours, in its order (4 x 4). The names are its tooltips. */
/** Close a session the way Ctrl W does (App asks first when it works or has unsaved edits). */
export const CLOSE_SESSION_EVENT = 'quill:close-session';

export const TAB_COLORS: { name: string; hex: string }[] = [
  { name: 'Crimson', hex: '#dc143c' },
  { name: 'Steel Blue', hex: '#4682b4' },
  { name: 'Medium Sea Green', hex: '#3cb371' },
  { name: 'Dark Orange', hex: '#ff8c00' },
  { name: 'Medium Violet Red', hex: '#c71585' },
  { name: 'Dodger Blue', hex: '#1e90ff' },
  { name: 'Lime Green', hex: '#32cd32' },
  { name: 'Yellow', hex: '#ffff00' },
  { name: 'Blue Violet', hex: '#8a2be2' },
  { name: 'Slate Blue', hex: '#6a5acd' },
  { name: 'Lime', hex: '#00ff00' },
  { name: 'Tan', hex: '#d2b48c' },
  { name: 'Magenta', hex: '#ff00ff' },
  { name: 'Cyan', hex: '#00ffff' },
  { name: 'Sky Blue', hex: '#87ceeb' },
  { name: 'Dark Gray', hex: '#a9a9a9' },
];

export type SessionMenuStage = 'menu' | 'colors' | 'custom';

// ---------------------------------------------------------------- colour math

type Hsv = { h: number; s: number; v: number };
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const hex2 = (n: number) => Math.round(clamp(n, 0, 255)).toString(16).padStart(2, '0');
const rgbHex = (r: number, g: number, b: number) => `#${hex2(r)}${hex2(g)}${hex2(b)}`;
function hexRgb(hex: string): [number, number, number] | undefined {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return undefined;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function hsvRgb({ h, s, v }: Hsv): [number, number, number] {
  const f = (k: number) => {
    const x = (k + h / 60) % 6;
    return v - v * s * Math.max(0, Math.min(x, 4 - x, 1));
  };
  return [f(5) * 255, f(3) * 255, f(1) * 255];
}
function rgbHsv(r: number, g: number, b: number): Hsv {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  let h = 0;
  if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: (h * 60 + 360) % 360, s: max ? d / max : 0, v: max };
}
const hsvHex = (c: Hsv) => rgbHex(...hsvRgb(c));

// ---------------------------------------------------------------- icons (the shared set, icons.tsx)

const PaletteIcon = () => <Ico n="palette" className="smenu-ico" />;
const RenameIcon = () => <Ico n="rename" className="smenu-ico" />;
const DuplicateIcon = () => <Ico n="copy" className="smenu-ico" />;
const BranchIcon = () => <Ico n="branch" className="smenu-ico" />;
const MergeIcon = () => <Ico n="check" className="smenu-ico" />;
const DiscardIcon = () => <Ico n="close" className="smenu-ico" />;
const PokeIcon = () => <Ico n="run" className="smenu-ico" />;
/** What Poke sends: picks a session back up after the app closed under it (its turn was cut off). */
export const POKE_TEXT =
  'Pick up where you left off. The app was closed while you were working, so your last turn may have been cut off: check what was finished, then carry on with what is left.';

// ---------------------------------------------------------------- the menu

/** Arrow keys move focus through the given items (wrapping); Home / End jump. Returns true if handled. */
function moveFocus(e: React.KeyboardEvent, items: HTMLElement[], cols = 1): boolean {
  const i = items.indexOf(document.activeElement as HTMLElement);
  const n = items.length;
  let to = -1;
  if (e.key === 'ArrowDown') to = i < 0 ? 0 : cols > 1 ? Math.min(n - 1, i + cols) : (i + 1) % n;
  else if (e.key === 'ArrowUp') to = i < 0 ? n - 1 : cols > 1 ? Math.max(0, i - cols) : (i - 1 + n) % n;
  else if (cols > 1 && e.key === 'ArrowRight') to = Math.min(n - 1, i + 1);
  else if (cols > 1 && e.key === 'ArrowLeft') to = Math.max(0, i - 1);
  else if (e.key === 'Home') to = 0;
  else if (e.key === 'End') to = n - 1;
  if (to < 0) return false;
  e.preventDefault();
  items[to]?.focus();
  return true;
}

export function SessionMenu({
  l,
  at,
  stage: firstStage = 'menu',
  onScreen,
  onClose,
  onRename,
}: {
  l: LaneSummary;
  /** Where the right-click landed (client px). */
  at: { x: number; y: number };
  stage?: SessionMenuStage;
  /** A window shows it already: nothing to open beside. */
  onScreen?: boolean;
  /** refocus: Esc or a pick (focus goes back to the row); false for a click outside or a rename. */
  onClose: (refocus: boolean) => void;
  onRename: () => void;
}) {
  const [stage, setStage] = useState<SessionMenuStage>(firstStage);
  const wrap = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  /** Left / top glide only once the first measured position has painted (no slide in from the click point). */
  const [placed, setPlaced] = useState(false);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const stageRef = useRef(stage);
  stageRef.current = stage;
  const flyout = stage !== 'menu';

  // The panel follows its content's size (so Custom's widening and More's growth animate) and stays in the window.
  // Re-observed whenever the panel is swapped (menu -> flyout): the old node is detached and would report 0 x 0.
  useLayoutEffect(() => {
    const el = inner.current;
    if (!el) return;
    const measure = () => {
      if (!el.isConnected || !el.offsetWidth) return;
      setSize({ w: el.offsetWidth, h: el.offsetHeight });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [flyout]);

  useEffect(() => {
    if (!size || placed) return;
    const r = requestAnimationFrame(() => setPlaced(true));
    return () => cancelAnimationFrame(r);
  }, [size, placed]);

  // Esc from Custom goes back to the colours; anything else closes (focus back on the row).
  const escape = () => {
    if (stageRef.current === 'custom') setStage('colors');
    else closeRef.current(true);
  };
  const escRef = useRef(escape);
  escRef.current = escape;
  // Backstop: an Esc whose focus slipped out of the menu (to the body) must never reach the app's
  // 'Esc interrupts a busy session' handler while the menu is open.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || wrap.current?.contains(e.target as Node)) return;
      e.preventDefault();
      e.stopPropagation();
      escRef.current();
    };
    document.addEventListener('keydown', key, true);
    return () => document.removeEventListener('keydown', key, true);
  }, []);

  // A click anywhere else closes it (and leaves focus where that click put it).
  useEffect(() => {
    const away = (e: PointerEvent) => !wrap.current?.contains(e.target as Node) && closeRef.current(false);
    const blur = () => closeRef.current(false);
    document.addEventListener('pointerdown', away, true);
    window.addEventListener('blur', blur);
    return () => {
      document.removeEventListener('pointerdown', away, true);
      window.removeEventListener('blur', blur);
    };
  }, []);

  const pad = 8;
  const w = size?.w ?? 0;
  const h = size?.h ?? 0;
  const left = clamp(at.x, pad, Math.max(pad, window.innerWidth - w - pad));
  const top = clamp(at.y, pad, Math.max(pad, window.innerHeight - h - pad));

  return (
    <div
      className={`smenu-wrap${placed ? ' placed' : ''}`}
      ref={wrap}
      style={{ left, top, visibility: size ? undefined : 'hidden' }}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onMouseDown={(e) => {
        e.stopPropagation();
        // A press on a non-focusable part of the panel keeps focus where it is (never drops it to the body).
        if (!(e.target as HTMLElement).closest('button, input, [tabindex="0"]')) e.preventDefault();
      }}
      // Portalled inside the session row in React's tree: a middle-click here must not close the session.
      onAuxClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onKeyDown={(e) => {
        e.stopPropagation(); // the app-wide keys never see what the menu handles
        if (e.key === 'Escape') {
          e.preventDefault();
          escape();
        } else if (e.key === 'Tab') {
          // Tab and Shift+Tab cycle inside the menu, whatever the stage.
          e.preventDefault();
          const all = [...(wrap.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), [tabindex="0"]') ?? [])];
          if (!all.length) return;
          const i = all.indexOf(document.activeElement as HTMLElement);
          const to = i < 0 ? (e.shiftKey ? all.length - 1 : 0) : (i + (e.shiftKey ? -1 : 1) + all.length) % all.length;
          all[to].focus({ preventScroll: true });
        }
      }}
    >
      <div key={flyout ? 'flyout' : 'menu'} tabIndex={-1} className={`smenu-panel${flyout ? ' flyout' : ''}`} style={size ? { width: w, height: h } : undefined} data-gutter={stage === 'menu' ? l.name : 'Tab color'} data-state={l.status}>
        <div className="smenu-in" ref={inner}>
          {stage === 'menu' ? (
            <MenuItems l={l} onScreen={onScreen} onColors={() => setStage('colors')} onRename={onRename} onClose={onClose} />
          ) : (
            <ColorFlyout l={l} custom={stage === 'custom'} setCustom={(on) => setStage(on ? 'custom' : 'colors')} onClose={onClose} />
          )}
        </div>
      </div>
    </div>
  );
}

function MenuItems({ l, onScreen, onColors, onRename, onClose }: { l: LaneSummary; onScreen?: boolean; onColors: () => void; onRename: () => void; onClose: (refocus: boolean) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [pairing, setPairing] = useState(false);
  const lanes = useOpenLanes();
  const overlap = l.conflicts[0] && lanes.find((x) => x.id === l.conflicts[0].id);
  useEffect(() => {
    box.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true });
  }, []);
  return (
    <div
      className="smenu-list"
      ref={box}
      role="menu"
      aria-label={`${l.name} session`}
      onKeyDown={(e) => {
        const items = [...(box.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
        if (moveFocus(e, items)) return;
        if (e.key === 'ArrowRight' && document.activeElement === items[0]) {
          e.preventDefault();
          onColors();
        }
      }}
    >
      {/* Design P1 (RackMenu.tsx): groups under small mono rules, key caps at the right. */}
      <div className="smenu-grp" role="separator">Tab<i /></div>
      <button className="smenu-item" role="menuitem" aria-haspopup="true" onClick={onColors}>
        <PaletteIcon />
        <span>Change tab color</span>
        <span className="rk-key">{'>'}</span>
      </button>
      <button className="smenu-item" role="menuitem" onClick={onRename}>
        <RenameIcon />
        <span>Rename tab</span>
        <span className="rk-key">F2</span>
      </button>
      <button
        className="smenu-item"
        role="menuitem"
        title={l.pinned ? 'Back among the others' : 'Keep it above the others'}
        onClick={() => {
          window.quill.lanePin(l.id, !l.pinned);
          onClose(true);
        }}
      >
        <Ico n="pin" className="smenu-ico" />
        <span>{l.pinned ? 'Unpin' : 'Pin to top'}</span>
      </button>
      <div className="smenu-grp" role="separator">Work<i /></div>
      {!onScreen && (
        <button className="smenu-item" role="menuitem" title="In another window than the one you are in (Alt click its row)" onClick={() => (onClose(false), openBeside(l.id))}>
          <Ico n="split" className="smenu-ico" />
          <span>Open in another window</span>
        </button>
      )}
      {l.status === 'error' && !l.following && (
        <button className="smenu-item" role="menuitem" title={l.error} onClick={() => (window.quill.retryLane(l.id), onClose(true))}>
          <Ico n="sync" className="smenu-ico" />
          <span>Retry</span>
        </button>
      )}
      {overlap && (
        <button className="smenu-item" role="menuitem" title={`Both edited ${l.conflicts.length === 1 ? 'the same file' : `${l.conflicts.length} of the same files`}`} onClick={() => (onClose(false), openBeside(overlap.id))}>
          <Ico n="warn" className="smenu-ico" />
          <span>Overlaps {overlap.name}: open it</span>
        </button>
      )}
      {/* Poke: a stopped session (the app closed under it) picks its work back up. Not while it works or asks. */}
      {!l.blank && l.status !== 'working' && l.status !== 'waiting' && !l.following && (
        <button
          className="smenu-item"
          role="menuitem"
          title="Sends: “Pick up where you left off…”"
          onClick={() => {
            window.quill.send(l.id, POKE_TEXT);
            onClose(false);
          }}
        >
          <PokeIcon />
          <span>Poke: carry on</span>
        </button>
      )}
      <button
        className="smenu-item"
        role="menuitem"
        onClick={() => {
          window.quill.duplicateLane(l.id);
          onClose(false); // the copy takes focus
        }}
      >
        <DuplicateIcon />
        <span>Duplicate tab</span>
      </button>
      {/* Teams (Team.tsx): link this session with another as peers, or end a link. */}
      {!l.following && lanes.some((x) => x.id !== l.id && !x.following) && (
        <button className="smenu-item" role="menuitem" aria-expanded={pairing} title="Let this session and another work together" onClick={() => setPairing((v) => !v)}>
          <Ico n="chat" className="smenu-ico" />
          <span>Pair with…</span>
          <span className="rk-key">{pairing ? '-' : '+'}</span>
        </button>
      )}
      {pairing && <PairList l={l} onDone={() => onClose(true)} />}
      {/* Worktree sessions (src/main/worktrees.ts): a new one beside this, or this one's Merge / Discard. */}
      {!noProject(l.root) && (
        <button
          className="smenu-item"
          role="menuitem"
          title="A new session on its own branch, in its own folder, so it never edits the same files as this one"
          onClick={() => {
            window.quill.newWorktreeSession(l.id);
            onClose(false);
          }}
        >
          <BranchIcon />
          <span>New session in a worktree</span>
        </button>
      )}
      {l.worktree && (l.worktree.ahead > 0 || l.worktree.merged) && l.status !== 'working' && l.status !== 'waiting' && (
        <button
          className="smenu-item"
          role="menuitem"
          title={l.worktree.merged ? `${l.worktree.branch} is in ${l.worktree.into}: closes the session and removes the worktree` : `Merges ${l.worktree.branch} into ${l.worktree.into}, then closes the session and removes the worktree`}
          onClick={() => {
            void window.quill.mergeWorktree(l.id);
            onClose(false);
          }}
        >
          <MergeIcon />
          <span>{l.worktree.merged ? 'Merged: remove worktree' : `Merge into ${l.worktree.into}`}</span>
        </button>
      )}
      {l.worktree && (
        <button
          className="smenu-item"
          role="menuitem"
          title={`Deletes ${l.worktree.branch}, its folder and this session`}
          onClick={() => {
            void window.quill.discardWorktree(l.id);
            onClose(false);
          }}
        >
          <DiscardIcon />
          <span>Discard worktree…</span>
        </button>
      )}
      <div className="smenu-grp" role="separator"><i /></div>
      <button
        className="smenu-item"
        role="menuitem"
        onClick={() => {
          onClose(false);
          window.dispatchEvent(new CustomEvent(CLOSE_SESSION_EVENT, { detail: l.id }));
        }}
      >
        <Ico n="close" className="smenu-ico" />
        <span>Close tab</span>
        <span className="rk-key">Ctrl W</span>
      </button>
    </div>
  );
}

function ColorFlyout({ l, custom, setCustom, onClose }: { l: LaneSummary; custom: boolean; setCustom: (on: boolean) => void; onClose: (refocus: boolean) => void }) {
  const grid = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const customBtn = useRef<HTMLButtonElement>(null);
  const [tip, setTip] = useState<{ name: string; x: number; y: number } | null>(null);
  const pick = (hex: string | null) => {
    window.quill.setLaneColor(l.id, hex);
    onClose(true);
  };
  useEffect(() => {
    if (custom) return;
    const sw = grid.current?.querySelector<HTMLElement>('.scol-swatch.on') ?? grid.current?.querySelector<HTMLElement>('.scol-swatch');
    sw?.focus({ preventScroll: true });
  }, []);
  // Closing Custom unmounts the focused picker: focus goes to the Custom button, not the body.
  const wasCustom = useRef(custom);
  useEffect(() => {
    if (wasCustom.current && !custom) customBtn.current?.focus({ preventScroll: true });
    wasCustom.current = custom;
  }, [custom]);
  // Outside the panel (which clips for its width animation): fixed, in the body.
  const showTip = (el: HTMLElement, name: string) => {
    const r = el.getBoundingClientRect();
    setTip({ name, x: r.left + r.width / 2, y: r.top });
  };
  return (
    <div className="scol" ref={panel}>
      <div className="scol-main">
        <div
          className="scol-grid"
          ref={grid}
          role="menu"
          aria-label="Tab color"
          onKeyDown={(e) => moveFocus(e, [...(grid.current?.querySelectorAll<HTMLElement>('.scol-swatch') ?? [])], 4)}
          onMouseLeave={() => setTip(null)}
        >
          {TAB_COLORS.map((c) => (
            <button
              key={c.hex}
              className={`scol-swatch${l.color === c.hex ? ' on' : ''}`}
              role="menuitemradio"
              aria-checked={l.color === c.hex}
              aria-label={c.name}
              style={{ background: c.hex }}
              onClick={() => pick(c.hex)}
              onMouseEnter={(e) => showTip(e.currentTarget, c.name)}
              onFocus={(e) => e.currentTarget.matches(':focus-visible') && showTip(e.currentTarget, c.name)}
              onBlur={() => setTip(null)}
            />
          ))}
        </div>
        <div className="scol-btns">
          <button className="scol-btn" onClick={() => pick(null)}>Reset</button>
          <button ref={customBtn} className={`scol-btn${custom ? ' on' : ''}`} aria-expanded={custom} onClick={() => setCustom(!custom)}>Custom</button>
        </div>
      </div>
      {custom && <CustomPicker start={l.color ?? '#ffffff'} name={l.name} onOk={(hex) => pick(hex)} />}
      {tip &&
        createPortal(
          <div className="scol-tip" role="tooltip" style={{ left: tip.x, top: tip.y }}>
            {tip.name}
          </div>,
          document.body,
        )}
    </div>
  );
}

/** A pointer drag over `el` that reports the position as 0..1 on each axis. */
function useDrag(onMove: (x: number, y: number) => void) {
  const move = useRef(onMove);
  move.current = onMove;
  return useCallback((e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    (el.querySelector<HTMLElement>('[tabindex]') ?? el).focus({ preventScroll: true });
    const at = (ev: PointerEvent | React.PointerEvent) => {
      const r = el.getBoundingClientRect();
      move.current(clamp((ev.clientX - r.left) / r.width, 0, 1), clamp((ev.clientY - r.top) / r.height, 0, 1));
    };
    at(e);
    const mv = (ev: PointerEvent) => at(ev);
    const up = () => {
      el.removeEventListener('pointermove', mv);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
    };
    el.addEventListener('pointermove', mv);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  }, []);
}

function CustomPicker({ start, name, onOk }: { start: string; name?: string; onOk: (hex: string) => void }) {
  const [hsv, setHsv] = useState<Hsv>(() => rgbHsv(...(hexRgb(start) ?? [255, 255, 255])));
  const hex = hsvHex(hsv);
  const pure = hsvHex({ h: hsv.h, s: hsv.s, v: 1 });
  const dragValue = useDrag((x) => setHsv((c) => ({ ...c, v: x })));
  // Studio's hue rail: a grey or dark start gets colour as soon as you drag.
  const dragHue = useDrag((x) => setHsv((c) => ({ h: x * 360, s: c.s < 0.25 ? 0.65 : c.s, v: c.v < 0.25 ? 0.95 : c.v })));
  return (
      <div className="scus st-scus">
        <div className="st-scus-row">
          <span className="hf-label">Hex</span>
          <span className="st-scus-hex">
            <HexInput hex={hex} onHex={(v) => setHsv(rgbHsv(...v))} />
          </span>
          <span className="st-scus-swatch" style={{ background: hex }} aria-hidden="true" />
        </div>
        <div className="st-scus-row">
          <span className="hf-label">Hue</span>
          <div className="st-scus-hue" onPointerDown={dragHue}>
            <div className="st-scus-mark" tabIndex={0} role="slider" aria-label="Hue" aria-valuemin={0} aria-valuemax={360} aria-valuenow={Math.round(hsv.h)} style={{ left: `${(hsv.h / 360) * 100}%` }}
              onKeyDown={(e) => {
                const d = { ArrowLeft: -2, ArrowDown: -2, ArrowRight: 2, ArrowUp: 2 }[e.key];
                if (d === undefined) return;
                e.preventDefault();
                setHsv((c) => ({ ...c, h: clamp(c.h + d * (e.shiftKey ? 5 : 1), 0, 360) }));
              }}
            />
          </div>
        </div>
        <div className="st-scus-row">
          <span className="hf-label">Light</span>
          <div className="st-scus-hue st-scus-val" onPointerDown={dragValue} style={{ background: `linear-gradient(to right, #000, ${pure})` }}>
            <div className="st-scus-mark" tabIndex={0} role="slider" aria-label="Brightness" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(hsv.v * 100)} style={{ left: `${hsv.v * 100}%` }}
              onKeyDown={(e) => {
                const d = { ArrowLeft: -0.02, ArrowDown: -0.02, ArrowRight: 0.02, ArrowUp: 0.02 }[e.key];
                if (d === undefined) return;
                e.preventDefault();
                setHsv((c) => ({ ...c, v: clamp(c.v + d * (e.shiftKey ? 5 : 1), 0, 1) }));
              }}
            />
          </div>
        </div>
        <div className="st-scus-prev" aria-hidden="true">
          <span className="st-scus-stripe" style={{ background: hex }} />
          <span className="st-scus-name">{name ?? 'This session'}</span>
          <span className="hf-label">Preview</span>
        </div>
        <div className="st-scus-foot">
          <button className="scus-ok" onClick={() => onOk(hex)}>Set</button>
        </div>
      </div>
    );
}

/** Hex field: typing is free; a full #rrggbb applies, and leaving the field shows the current colour again. */
function HexInput({ hex, onHex }: { hex: string; onHex: (rgb: [number, number, number]) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      value={draft ?? hex.toUpperCase()}
      spellCheck={false}
      maxLength={7}
      onChange={(e) => {
        const v = e.currentTarget.value;
        setDraft(v);
        const rgb = hexRgb(v);
        if (rgb) onHex(rgb);
      }}
      onBlur={() => setDraft(null)}
    />
  );
}
