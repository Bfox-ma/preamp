import React, { useMemo, useRef, useState } from 'react';
import { Modal } from './ui';
import { paletteRank } from './paletteMatch';
import type { LaneStatus } from '../../main/index';

/**
 * The command palette (Ctrl+K, or Ctrl+Shift+P; docs/systems/composer-and-keys.md): one box that finds and runs
 * anything in the title bar's menus, and jumps to an open session. It grew out of Help > All features, which only
 * listed things; the palette runs them. `MenuBar` builds the entries from the same `buildMenus()` the menus draw, so
 * every action is the one its menu row and shortcut run.
 */
export const OPEN_PALETTE = 'quill:palette';

export type PaletteEntry = { label: string; group: string; keys?: string; title?: string; disabled?: boolean; dot?: LaneStatus; run: () => void };

/** How many rows show at once; the list scrolls past it. */
const PAL_MAX = 60;

export function Palette({ entries, onClose, onRun }: { entries: PaletteEntry[]; onClose: () => void; onRun: (e: PaletteEntry) => void }) {
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const shown = useMemo(() => paletteRank(entries, q).slice(0, PAL_MAX), [entries, q]);
  const at = Math.min(sel, Math.max(0, shown.length - 1));
  const move = (d: number) => {
    if (!shown.length) return;
    const n = (at + d + shown.length) % shown.length;
    setSel(n);
    list.current?.querySelector<HTMLElement>(`[data-i="${n}"]`)?.scrollIntoView({ block: 'nearest' });
  };
  const pick = (e?: PaletteEntry) => e && !e.disabled && onRun(e);
  return (
    <Modal label="Command palette" onClose={onClose} className="pal">
      <input
        className="pal-q"
        placeholder="Run a command or go to a session…"
        value={q}
        data-autofocus
        aria-label="Search commands and sessions"
        onChange={(e) => (setQ(e.target.value), setSel(0))}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || (e.ctrlKey && e.key.toLowerCase() === 'n')) (e.preventDefault(), move(1));
          else if (e.key === 'ArrowUp' || (e.ctrlKey && e.key.toLowerCase() === 'p')) (e.preventDefault(), move(-1));
          else if (e.key === 'Enter') (e.preventDefault(), pick(shown[at]));
        }}
      />
      <div className="pal-list" ref={list} role="listbox" aria-label="Commands">
        {shown.map((e, i) => (
          <div
            key={`${e.group}/${e.label}`}
            data-i={i}
            role="option"
            aria-selected={i === at}
            aria-disabled={e.disabled || undefined}
            className={`pal-row${i === at ? ' on' : ''}${e.disabled ? ' off' : ''}`}
            title={e.title}
            onMouseMove={() => i !== at && setSel(i)}
            onClick={() => pick(e)}
          >
            {e.dot && <span className={`hf-lamp pal-lamp ${e.dot}`} aria-hidden="true" />}
            <span className="pal-label">{e.label}</span>
            <span className="pal-group">{e.group}</span>
            {e.keys && <span className="pal-keys">{e.keys}</span>}
          </div>
        ))}
        {!shown.length && <div className="pal-none">Nothing matches "{q}".</div>}
      </div>
    </Modal>
  );
}
