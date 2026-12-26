// Right-click menus as rack units (design P1, 2026-12-09; docs/systems/sessions-and-panes.md, Rail rules): one look for
// every menu the app draws itself. A gutter on the left carries the lamp of what the menu acts on and its name reading
// down; groups sit under small mono rules; rows are 30px with a line icon, the label and a key cap; a toggle is a small
// square that lights. The menu is a portal (it never sits under the panes), kept inside the window, closed by Escape or
// a press outside, and moved through with the arrow keys.
import React, { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Ico, type IconName } from './icons';
import { TickPause } from './instant';

export function RackMenu({ at, name, lamp, label, row, onClose, children }: {
  at: { x: number; y: number };
  /** Down the gutter: what the menu acts on. */
  name: string;
  /** The gutter lamp's colour (the thing's state or colour); unlit when absent. */
  lamp?: string;
  /** For screen readers. */
  label?: string;
  /** Items side by side: Left / Right move too. */
  row?: boolean;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState(at);
  const close = useRef(onClose);
  close.current = onClose;
  // A portal: it would stay on screen, and keep Esc, when its pane is switched away.
  const paused = useContext(TickPause);
  useEffect(() => {
    if (paused) close.current();
  }, [paused]);
  useLayoutEffect(() => {
    const r = box.current; // offsetWidth, not its rectangle: it opens scaled
    if (r) setPos({ x: Math.max(4, Math.min(at.x, window.innerWidth - r.offsetWidth - 8)), y: Math.max(4, Math.min(at.y, window.innerHeight - r.offsetHeight - 8)) });
    // A text field takes focus (ready to type over); otherwise the menu itself, so a mouse-opened menu shows no
    // focused row and the arrow keys still start at the first.
    const field = box.current?.querySelector<HTMLInputElement>('input');
    if (field) (field.focus({ preventScroll: true }), field.select());
    else box.current?.focus({ preventScroll: true });
  }, [at.x, at.y]);
  useEffect(() => {
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) close.current();
    };
    const keys = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close.current();
        return;
      }
      const fwd = e.key === 'ArrowDown' || (row && e.key === 'ArrowRight');
      if (!fwd && e.key !== 'ArrowUp' && !(row && e.key === 'ArrowLeft')) return;
      const items = [...(box.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not(:disabled)') ?? [])];
      if (!items.length || !box.current?.contains(document.activeElement)) return;
      e.preventDefault();
      const i = items.indexOf(document.activeElement as HTMLElement);
      const next = i < 0 ? (fwd ? 0 : items.length - 1) : (i + (fwd ? 1 : -1) + items.length) % items.length;
      items[next]?.focus();
    };
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('keydown', keys, true);
    return () => {
      document.removeEventListener('pointerdown', away, true);
      document.removeEventListener('keydown', keys, true);
    };
  }, []);
  return createPortal(
    <div ref={box} className="rk-menu" role="menu" tabIndex={-1} aria-label={label ?? name} style={{ left: pos.x, top: pos.y }} onContextMenu={(e) => e.preventDefault()}>
      <div className="rk-gut" aria-hidden="true">
        <span className="rk-lamp" style={lamp ? { background: lamp, boxShadow: `0 0 6px ${lamp}` } : undefined} />
        <span className="rk-name">{name}</span>
      </div>
      <div className="rk-body">{children}</div>
    </div>,
    document.body,
  );
}

/** A group's small mono rule; no text for a plain divider. */
export const MenuGroup = ({ label }: { label?: string }) => (
  <div className="rk-grp" role="separator">
    {label}
    <i />
  </div>
);

/** A row: a line icon (or a lamp square for a toggle), the label, a key cap or a sub-menu mark. */
export function MenuItem({ icon, label, keys, checked, onClick, title, tone, sub }: {
  icon?: IconName;
  label: React.ReactNode;
  keys?: string;
  /** A toggle: its square lights when on. */
  checked?: boolean;
  onClick: () => void;
  title?: string;
  tone?: 'bad';
  /** Opens more (a flyout). */
  sub?: boolean;
}) {
  const toggle = checked !== undefined;
  return (
    <button
      className={`rk-it${tone ? ` ${tone}` : ''}`}
      role={toggle ? 'menuitemcheckbox' : 'menuitem'}
      aria-checked={toggle ? checked : undefined}
      aria-haspopup={sub || undefined}
      title={title}
      onClick={onClick}
    >
      {toggle ? <span className={`rk-sq${checked ? ' on' : ''}`} aria-hidden="true" /> : icon ? <Ico n={icon} /> : <span className="rk-sp" />}
      <span className="rk-lb">{label}</span>
      {keys && <span className="rk-key">{keys}</span>}
      {sub && <span className="rk-key">{'>'}</span>}
    </button>
  );
}

/** One choice of a few, as keys side by side (the display's size, a preset). */
export function MenuPick<T extends string>({ label, of, at, onPick }: { label: string; of: [T, string][]; at?: T; onPick: (v: T) => void }) {
  return (
    <div className="rk-seg" role="group" aria-label={label}>
      {of.map(([v, word]) => (
        <button key={v} role="menuitemradio" aria-checked={at === v} onClick={() => onPick(v)}>
          {word}
        </button>
      ))}
    </div>
  );
}
