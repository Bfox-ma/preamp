// ANSI SGR text (the user's status line output) as coloured spans, with the 16 colours of their Windows
// Terminal scheme "Arctic Slate", so it looks the same as under terminal Claude Code.
import React from 'react';

export const SCHEME = [
  '#3B4252', '#BF616A', '#79B061', '#EBCB8B', '#5E81AC', '#B48EAD', '#88C0D0', '#E5E9F0',
  '#5E6A82', '#D0707A', '#B5D19E', '#F0D8A0', '#81A1C1', '#C7A2C1', '#9FD2E0', '#ECEFF4',
];

/** xterm 256-colour index to a colour (0-15 from the scheme). */
function c256(n: number): string | undefined {
  if (n < 0 || n > 255) return undefined;
  if (n < 16) return SCHEME[n];
  if (n >= 232) {
    const v = 8 + (n - 232) * 10;
    return `rgb(${v},${v},${v})`;
  }
  const i = n - 16;
  const lv = (x: number) => (x ? 55 + x * 40 : 0);
  return `rgb(${lv(Math.floor(i / 36))},${lv(Math.floor(i / 6) % 6)},${lv(i % 6)})`;
}

type Style = { fg?: string; bg?: string; dim?: boolean; italic?: boolean; underline?: boolean; bright?: boolean; fgIdx?: number };

function apply(st: Style, codes: number[]): Style {
  const s = { ...st };
  for (let i = 0; i < codes.length; i++) {
    const c = codes[i];
    if (c === 0) Object.keys(s).forEach((k) => delete (s as Record<string, unknown>)[k]);
    else if (c === 1) s.bright = true;
    else if (c === 2) s.dim = true;
    else if (c === 3) s.italic = true;
    else if (c === 4) s.underline = true;
    else if (c === 22) (s.bright = false), (s.dim = false);
    else if (c === 23) s.italic = false;
    else if (c === 24) s.underline = false;
    else if (c >= 30 && c <= 37) (s.fgIdx = c - 30), (s.fg = undefined);
    else if (c >= 90 && c <= 97) (s.fgIdx = c - 90 + 8), (s.fg = undefined);
    else if (c === 39) (s.fg = undefined), (s.fgIdx = undefined);
    else if (c >= 40 && c <= 47) s.bg = SCHEME[c - 40];
    else if (c >= 100 && c <= 107) s.bg = SCHEME[c - 100 + 8];
    else if (c === 49) s.bg = undefined;
    else if ((c === 38 || c === 48) && codes[i + 1] === 2) {
      const col = `rgb(${codes[i + 2] ?? 0},${codes[i + 3] ?? 0},${codes[i + 4] ?? 0})`;
      if (c === 38) (s.fg = col), (s.fgIdx = undefined);
      else s.bg = col;
      i += 4;
    } else if ((c === 38 || c === 48) && codes[i + 1] === 5) {
      const col = c256(codes[i + 2] ?? -1);
      if (c === 38) (s.fg = col), (s.fgIdx = undefined);
      else s.bg = col;
      i += 2;
    }
  }
  return s;
}

function css(s: Style): React.CSSProperties | undefined {
  // Windows Terminal draws bold as the bright colour (intense text as bright), not heavier.
  const idx = s.fgIdx !== undefined ? (s.bright && s.fgIdx < 8 ? s.fgIdx + 8 : s.fgIdx) : undefined;
  const color = s.fg ?? (idx !== undefined ? SCHEME[idx] : s.bright ? SCHEME[15] : undefined);
  const out: React.CSSProperties = {};
  if (color) out.color = color;
  if (s.bg) out.background = s.bg;
  if (s.dim) out.opacity = 0.6;
  if (s.italic) out.fontStyle = 'italic';
  if (s.underline) out.textDecoration = 'underline';
  return Object.keys(out).length ? out : undefined;
}

/** One line of ANSI text. Non-SGR escapes (cursor moves, OSC titles and links) are dropped. */
function AnsiLine({ text }: { text: string }) {
  const parts: React.ReactNode[] = [];
  let st: Style = {};
  let k = 0;
  // OSC sequences (ESC ] ... BEL or ESC \), then CSI sequences.
  const clean = text.replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, '');
  const re = /\x1b\[([0-9;]*)([A-Za-z])/g;
  let at = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(clean))) {
    if (m.index > at) parts.push(<span key={k++} style={css(st)}>{clean.slice(at, m.index)}</span>);
    if (m[2] === 'm') st = apply(st, m[1] === '' ? [0] : m[1].split(';').map((x) => Number(x) || 0));
    at = re.lastIndex;
  }
  if (at < clean.length) parts.push(<span key={k++} style={css(st)}>{clean.slice(at)}</span>);
  return <div className="ansi-line">{parts.length ? parts : ' '}</div>;
}

export function Ansi({ text, className }: { text: string; className?: string }) {
  return (
    <div className={className}>
      {text.split('\n').map((l, i) => (
        <AnsiLine key={i} text={l} />
      ))}
    </div>
  );
}
