// Small shared pieces: pixel sigils, meters, chip-style selects, key caps, icons.
import React, { useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AccountMark, Ico, type AccountMarkKind } from './icons';
import { colorSolid } from '../../core/app';
import { meterTone } from './common';
import { leave, TickPause } from './instant';

// ---- soft line wrapping for code everywhere (editor, previews, diffs, code blocks); Alt+Z toggles it.
// Deliberate: see docs/decisions/0017-wrap-on-by-default.md
// On by default; off adds .wrap-off to <html> so the read-only views scroll sideways again.
const WRAP_KEY = 'quill.wrap';
let wrapOn = (() => {
  try {
    return localStorage.getItem(WRAP_KEY) !== '0';
  } catch {
    return true;
  }
})();
const wrapSubs = new Set<() => void>();
document.documentElement.classList.toggle('wrap-off', !wrapOn);
export const getWrap = () => wrapOn;
export function onWrap(fn: () => void) {
  wrapSubs.add(fn);
  return () => void wrapSubs.delete(fn);
}
export function setWrap(on: boolean) {
  wrapOn = on;
  try {
    localStorage.setItem(WRAP_KEY, on ? '1' : '0');
  } catch {
    /* per-viewer convenience only */
  }
  document.documentElement.classList.toggle('wrap-off', !on);
  wrapSubs.forEach((f) => f());
}

/** A 5x5 mirrored pixel mark generated from a seed: each lane's identity (never coloured by state). */
export function sigilCells(seed: string): [number, number][] {
  let h = 2166136261;
  for (const c of seed) {
    h ^= c.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  const cells: [number, number][] = [];
  for (let y = 0; y < 5; y++) {
    for (let x = 0; x < 3; x++) {
      if ((h >>> (y * 3 + x)) & 1) {
        cells.push([x, y]);
        if (x < 2) cells.push([4 - x, y]);
      }
    }
  }
  // Too sparse to read as a mark: thicken the spine.
  if (cells.length < 7) for (let y = 0; y < 5; y += 2) if (!cells.some(([cx, cy]) => cx === 2 && cy === y)) cells.push([2, y]);
  return cells;
}

export function Sigil({ seed, size = 14, color = 'var(--ink-2)', title }: { seed: string; size?: number; color?: string; title?: string }) {
  return (
    <svg className="sigil" width={size} height={size} viewBox="0 0 5 5" shapeRendering="crispEdges" aria-hidden={title ? undefined : true} role={title ? 'img' : undefined} aria-label={title}>
      {sigilCells(seed).map(([x, y]) => (
        <rect key={`${x}${y}`} x={x} y={y} width={1} height={1} fill={color} />
      ))}
    </svg>
  );
}

// ---- HiFi Round 5 instrument pieces (docs/decisions/0023-hifi-round-5-instrument-language.md). The label, rule,
// key and lamp are CSS classes (.hf-label, .hf-rule, .hf-key / .hf-keybtn, .hf-lamp); these two need markup.

/**
 * A usage limit's meter (ADR 0039: custom.css closes the segments into one bar). Lengths: 16
 * preview card, 12 Details tiles, 10 prompt-card context, 8 hint row.
 */
export const Ladder = React.memo(function Ladder({ pct, n }: { pct?: number; n: number }) {
  const p = Math.max(0, Math.min(100, pct ?? 0));
  const lit = Math.round((p / 100) * n);
  const segs: React.ReactNode[] = [];
  // z0-z2: the segment's zone, bottom third to top (Studio lights each zone its own colour; other themes ignore it).
  for (let i = 0; i < n; i++) segs.push(<i key={i} className={`${i < lit ? 'on ' : ''}z${Math.min(2, Math.floor((i * 3) / n))}`} />);
  return (
    <span className={`hf-ladder${meterTone(pct)}`} aria-hidden="true">
      {segs}
    </span>
  );
});

/**
 * A readout: tabular figures, each unit right after a number ('m', 's', '%', 'k') smaller and in the label grey.
 * '2m 19s', '42%', '3.2k', '5d'. The colour comes from the parent (silver for headline numbers, secondary ink in lists).
 */
export function Ro({ text, className }: { text: string; className?: string }) {
  const parts: React.ReactNode[] = [];
  const re = /(\d[\d.,:]*)([a-zA-Z%]+)?/g;
  let at = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > at) parts.push(text.slice(at, m.index));
    parts.push(m[1]);
    if (m[2]) parts.push(<span key={m.index} className="hf-u">{m[2]}</span>);
    at = m.index + m[0].length;
  }
  if (at < text.length) parts.push(text.slice(at));
  return <span className={`hf-ro${className ? ` ${className}` : ''}`}>{parts}</span>;
}

/** The 7-segment digit polygons on a 12 x 20 cell: a top, b top right, c bottom right, d bottom, e bottom left, f top left, g middle. */
const SEG_PTS: Record<string, string> = {
  a: '2,0.5 10,0.5 11,1.5 10,2.5 2,2.5 1,1.5',
  b: '11,2 12,3 12,8.5 11,9.5 10,8.5 10,3',
  c: '11,10.5 12,11.5 12,17 11,18 10,17 10,11.5',
  d: '2,17.5 10,17.5 11,18.5 10,19.5 2,19.5 1,18.5',
  e: '1,10.5 2,11.5 2,17 1,18 0,17 0,11.5',
  f: '1,2 2,3 2,8.5 1,9.5 0,8.5 0,3',
  g: '2,9 10,9 11,10 10,11 2,11 1,10',
};
const DIGIT: Record<string, string> = { '0': 'abcdef', '1': 'bc', '2': 'abged', '3': 'abgcd', '4': 'fgbc', '5': 'afgcd', '6': 'afgedc', '7': 'abc', '8': 'abcdefg', '9': 'abcfgd', '-': 'g' };

/**
 * A VFD readout (Studio's big numbers, design K2): each digit drawn as a lit 7-segment glyph with its unlit
 * segments faintly showing (the display's ghost 8), slightly slanted; anything else ('%', 'k', '.') stays text in
 * the unit style. Colour from the parent (currentColor); the glow is CSS (.vfd-on). The text is kept for readers.
 */
export function Vfd({ text, className }: { text: string; className?: string }) {
  return (
    <span className={`vfd${className ? ` ${className}` : ''}`} aria-label={text} role="img">
      {[...text].map((ch, i) =>
        DIGIT[ch] !== undefined ? (
          <svg key={i} className="vfd-d" viewBox="0 0 12 20" aria-hidden="true">
            <g transform="skewX(-6) translate(1 0)">
              {Object.entries(SEG_PTS).map(([k, pts]) => (
                <polygon key={k} points={pts} className={DIGIT[ch]!.includes(k) ? 'vfd-on' : 'vfd-off'} />
              ))}
            </g>
          </svg>
        ) : (
          <span key={i} className="hf-u" aria-hidden="true">
            {ch}
          </span>
        ),
      )}
    </span>
  );
}

/** A native select dressed as a chip (keeps keyboard + screen-reader behaviour). */
/**
 * A chip that opens a list, drawn like the app's menus (no native select, so it matches the app): the
 * current choice ticked, a divider before action items (values starting '__', e.g. 'Manage accounts...'), an
 * optional dim hint per row. Opens upward when there is no room below. Keys: Enter / Space / Down open; Up / Down /
 * Home / End move; Enter picks; Esc closes; typing a letter jumps to the next row starting with it.
 */
export function ChipSelect({
  label,
  value,
  options,
  onChange,
  title,
  gutter,
}: {
  label: string;
  value: string;
  /** [value, text, hint?, colour?, kind?]: a colour draws a lamp (or provider mark when kind is set) before the text. */
  options: [string, string, string?, string?, AccountMarkKind?][];
  /** Studio: the menu's gutter label (it draws as a rack unit). */
  gutter?: string;
  onChange: (v: string) => void;
  title?: string;
}) {
  const btn = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [hl, setHl] = useState(0);
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number; minWidth: number }>({ left: 0, minWidth: 0 });
  const current = options.find(([v]) => v === value);
  const place = () => {
    const r = btn.current?.getBoundingClientRect();
    if (!r) return;
    const rowsH = options.length * 28 + 16 + (options.some(([v]) => v.startsWith('__')) ? 9 : 0);
    const below = window.innerHeight - r.bottom;
    const left = Math.max(8, Math.min(r.left, window.innerWidth - Math.max(200, r.width) - 8));
    setPos(below < rowsH + 12 && r.top > below ? { left, bottom: window.innerHeight - r.top + 6, minWidth: Math.max(180, r.width) } : { left, top: r.bottom + 6, minWidth: Math.max(180, r.width) });
  };
  const show = () => {
    place();
    setHl(Math.max(0, options.findIndex(([v]) => v === value)));
    setOpen(true);
  };
  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) btn.current?.focus();
  };
  const pick = (i: number) => {
    const o = options[i];
    if (!o) return;
    close();
    if (o[0] !== value) onChange(o[0]);
  };
  // A portal: it would stay on screen when its pane is switched away.
  const paused = useContext(TickPause);
  useEffect(() => {
    if (paused) setOpen(false);
  }, [paused]);
  useEffect(() => {
    if (!open) return;
    list.current?.focus();
    const down = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!list.current?.contains(t) && !btn.current?.contains(t)) close(false);
    };
    const blur = () => close(false);
    const resize = () => place();
    window.addEventListener('mousedown', down, true);
    window.addEventListener('blur', blur);
    window.addEventListener('resize', resize);
    return () => {
      window.removeEventListener('mousedown', down, true);
      window.removeEventListener('blur', blur);
      window.removeEventListener('resize', resize);
    };
  }, [open]);
  const onListKey = (e: React.KeyboardEvent) => {
    const n = options.length;
    let used = true;
    if (e.key === 'ArrowDown') setHl((h) => (h + 1) % n);
    else if (e.key === 'ArrowUp') setHl((h) => (h + n - 1) % n);
    else if (e.key === 'Home') setHl(0);
    else if (e.key === 'End') setHl(n - 1);
    else if (e.key === 'Enter' || e.key === ' ') pick(hl);
    else if (e.key === 'Escape' || e.key === 'Tab') close(e.key === 'Escape');
    else if (e.key.length === 1 && /\S/.test(e.key) && !e.ctrlKey && !e.altKey) {
      const k = e.key.toLowerCase();
      const at = options.findIndex(([, t], i) => i > hl && t.toLowerCase().startsWith(k));
      const wrap = options.findIndex(([, t]) => t.toLowerCase().startsWith(k));
      if (at >= 0 || wrap >= 0) setHl(at >= 0 ? at : wrap);
    } else used = false;
    if (used) {
      e.preventDefault();
      e.stopPropagation();
    }
  };
  return (
    <>
      <button
        ref={btn}
        type="button"
        className={`chip chip-select${open ? ' open' : ''}`}
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={title ?? label}
        onClick={() => (open ? close() : show())}
        onKeyDown={(e) => {
          if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            e.stopPropagation();
            show();
          }
        }}
      >
        <span className="ellipsis">{current?.[1] ?? value}</span>
        <Ico n="caret-down" className="chip-select-caret" />
      </button>
      {open &&
        createPortal(
          <div
            ref={list}
            className="mbar-menu chip-menu"
            data-gutter={gutter}
            role="listbox"
            aria-label={label}
            tabIndex={-1}
            style={{ left: pos.left, top: pos.top, bottom: pos.bottom, minWidth: pos.minWidth }}
            onKeyDown={onListKey}
            // Ctrl+1-9 to another window: the keyboard is in its pane now.
            onBlur={(e) => e.relatedTarget?.closest('[data-pane]') && close(false)}
          >
            {options.map(([v, t, hint, color, kind], i) => (
              <React.Fragment key={v}>
                {v.startsWith('__') && i > 0 && !options[i - 1][0].startsWith('__') && <div className="mbar-sep hf-rule" role="separator" />}
                <button
                  type="button"
                  role="option"
                  aria-selected={v === value}
                  tabIndex={-1}
                  className={`mbar-item${hl === i ? ' hl' : ''}`}
                  onMouseMove={() => hl !== i && setHl(i)}
                  onClick={() => pick(i)}
                >
                  <span className="mbar-check" aria-hidden="true">
                    {color ? (
                      kind ? (
                        <AccountMark kind={kind} color={color} size={11} className="mbar-acct-mark" />
                      ) : (
                        <span className="mbar-led" style={{ '--acct': colorSolid(color) } as React.CSSProperties} />
                      )
                    ) : v === value ? (
                      '\u2713'
                    ) : (
                      ''
                    )}
                  </span>
                  <span className="mbar-label ellipsis" style={color && v === value ? ({ '--acct': colorSolid(color) } as React.CSSProperties) : undefined}>{t}</span>
                  <span className="mbar-keys">{hint ?? ''}</span>
                </button>
              </React.Fragment>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}

/** Tool names as Claude Code prints them: built-ins unchanged, MCP tools as 'slack - send_message (MCP)'. */
export const toolName = (t: string) => {
  const m = /^mcp__(.+?)__(.+)$/.exec(t);
  return m ? `${m[1].replace(/^claude_ai_/i, '').toLowerCase()} - ${m[2]} (MCP)` : t;
};

/** A tool call's duration as a readout (ADR 0026): '0.4s', '11.8s', '42s', '2m 5s'. */
export function callTime(ms?: number): string {
  if (!ms) return '';
  if (ms < 10_000) return `${(ms / 1000).toFixed(1)}s`;
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}

/** A call's state as a lamp class (HiFi lamp, ADR 0023). */
export const callLamp = (status: 'running' | 'ok' | 'error' | 'waiting', rejected?: boolean) =>
  rejected || status === 'error' ? 'error' : status === 'running' ? 'working' : status === 'waiting' ? 'waiting' : 'done';

/** Tools whose argument is a file: one line that loses its start, never the file's name (.cli-path). */
const FILE_TOOLS = /^(Read|Update|Write|Edit Notebook|Walkthrough)$/;

/**
 * The head of a tool row as an instrument row (ADR 0026): lamp, the CLI's tool name as a silkscreen kind label,
 * the argument in small mono, an optional readout on the right. An MCP tool's server is the kind; the rest of
 * Claude Code's name ('send_message (MCP)') leads the argument.
 */
export function CallHead({ label, arg, lamp, right, children }: { label: string; arg?: string; lamp: string; right?: React.ReactNode; children?: React.ReactNode }) {
  const mcp = /^(.+) - (.+) \(MCP\)$/.exec(label);
  const kind = mcp ? mcp[1] : label;
  const text = mcp ? `${mcp[2]} (MCP)${arg ? ` ${arg}` : ''}` : arg;
  const file = FILE_TOOLS.test(kind);
  return (
    <div className="cli-head cli-ihead">
      <span className="bullet" aria-hidden="true"><span className={`hf-lamp ${lamp}`} /></span>
      <span className="cli-kind">{kind}</span>
      <span className={`cli-call${file ? ' cli-path' : ''}`} title={file ? text : undefined}>
        {file ? <bdi dir="ltr">{text}</bdi> : text}
        {children}
      </span>
      {right && <span className="cli-right">{right}</span>}
    </div>
  );
}

/** A key cap; `off` dims it (e.g. a card's keys before they arm). */
export const Kbd = ({ children, off }: { children: React.ReactNode; off?: boolean }) => <span className={`kbd${off ? ' off' : ''}`}>{children}</span>;

/**
 * Chrome icons, from the shared set in icons.tsx. Always 13px: the set is drawn on a 13px pixel grid
 * (the size argument is kept so call sites read the same, but ignored).
 */
export const Icon = {
  plus: (_s?: number) => <Ico n="plus" />,
  chevron: (open: boolean, _s?: number) => <Ico n={open ? 'chevron-down' : 'chevron-right'} />,
  warn: (_s?: number) => <Ico n="warn" />,
  close: (_s?: number) => <Ico n="close" />,
  folder: (_s?: number) => <Ico n="folder" />,
  /** The left sidebar: expand (session list opens) or collapse. */
  sidebar: (expand: boolean, _s?: number) => <Ico n={expand ? 'panel-left-expand' : 'panel-left-collapse'} />,
  split: (_s?: number) => <Ico n="split" />,
  /** The 2x2 pane grid. */
  grid: (_s?: number) => <Ico n="grid" />,
};

/**
 * A dialog that owns the keyboard while open: focus moves in (and back on close), Tab stays inside,
 * Esc closes it and nothing else (the lane behind never sees the key). A click on the backdrop closes
 * it only while nothing has been typed. While `busy` (an action is running) neither Esc nor the
 * backdrop closes it, so the action never finishes out of sight. A field marked `data-own-esc`
 * handles Esc itself (e.g. cancelling an inline rename).
 */
export function Modal({ label, onClose, children, wide, busy, className }: { label: string; onClose: () => void; children: React.ReactNode; wide?: boolean; busy?: boolean; className?: string }) {
  const box = React.useRef<HTMLDivElement>(null);
  const close = React.useRef(onClose);
  close.current = onClose;
  const busyRef = React.useRef(busy);
  busyRef.current = busy;
  const typed = React.useRef(false);
  // Read while rendering: by the effect, React's autoFocus has moved the keyboard into the dialog.
  const [before] = React.useState(() => document.activeElement as HTMLElement | null);
  React.useEffect(() => {
    const focusables = () =>
      [...(box.current?.querySelectorAll<HTMLElement>('input, textarea, select, button, [tabindex]:not([tabindex="-1"])') ?? [])].filter((x) => !x.hasAttribute('disabled'));
    (focusables().find((x) => x.matches('[data-autofocus], input, textarea, select')) ?? focusables()[0])?.focus();
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        if ((document.activeElement as HTMLElement | null)?.dataset?.ownEsc !== undefined) return;
        ev.preventDefault();
        ev.stopPropagation();
        if (!busyRef.current) close.current();
      } else if (ev.key === 'Tab') {
        const f = focusables();
        if (!f.length) return;
        const i = f.indexOf(document.activeElement as HTMLElement);
        if (ev.shiftKey && (i <= 0)) {
          ev.preventDefault();
          f[f.length - 1].focus();
        } else if (!ev.shiftKey && i === f.length - 1) {
          ev.preventDefault();
          f[0].focus();
        }
        ev.stopPropagation();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      if (before?.isConnected) return before.focus?.();
      // Gone when it was in what closed for this dialog (the '/' sheet's search field).
      const now = document.activeElement;
      if (!now || now === document.body) document.querySelector<HTMLElement>('.pane.active .composer textarea')?.focus();
    };
  }, []);
  const all = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    const el = all.current!;
    return () => leave(el, '--quick-t');
  }, []);
  return (
    <div ref={all} className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && !typed.current && !busyRef.current && onClose()}>
      <div ref={box} className={`modal${wide ? ' wide' : ''}${className ? ` ${className}` : ''}`} role="dialog" aria-modal="true" aria-label={label} onInput={() => (typed.current = true)}>
        {children}
      </div>
    </div>
  );
}

/** The dialog's X: same look and tooltip everywhere. */
export function ModalClose({ onClose, disabled }: { onClose: () => void; disabled?: boolean }) {
  return (
    <button className="icon-btn" aria-label="Close (Esc)" title="Close (Esc)" disabled={disabled} onClick={onClose}>
      {Icon.close(12)}
    </button>
  );
}

/** A 'Copy' text button that says 'Copied' for 1.5s. */
export function CopyButton({ text, className = 'chip', title = 'Copy', label = 'Copy' }: { text: () => string; className?: string; title?: string; label?: string }) {
  const [done, setDone] = React.useState(false);
  React.useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(false), 1500);
    return () => clearTimeout(t);
  }, [done]);
  return (
    <button
      className={className}
      title={title}
      onClick={(e) => {
        e.stopPropagation();
        navigator.clipboard.writeText(text()).then(() => setDone(true), () => {});
      }}
    >
      {done ? 'Copied' : label}
    </button>
  );
}

/** A secondary screen (Servers, Usage, Council) asks App to go back to the sessions. */
export const TO_SESSIONS = 'quill:to-sessions';
/** The way back from a secondary screen, first in its header beside the screen's name; Esc does the same. */
export function BackToSessions() {
  return (
    <button className="view-back" onClick={() => window.dispatchEvent(new Event(TO_SESSIONS))} title="Back to your sessions (Esc)">
      <span aria-hidden="true">{'\u2039'}</span> Sessions <kbd>Esc</kbd>
    </button>
  );
}
