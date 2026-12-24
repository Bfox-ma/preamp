// What the chat renderers (ADR 0027, docs/systems/chat-transcript.md) recognise in a reply's text: colours and times,
// command placeholders, page paths, folder trees, local HTTP requests, SVG and JSON. Pure; the racks that draw them
// are in the renderer (Renderers.tsx, VisualRenderers.tsx).

/** A reply without the blocks drawn as something themselves: an SVG's colours and a request's address are not things
 *  the reply names. */
export const namedText = (text: string): string => text.replace(/^ {0,3}```(?:svg|http|json|mermaid)\b[^\n]*\n[\s\S]*?^ {0,3}```\s*$/gim, '');

/** Only plain http on this machine: http://localhost:<port> and http://127.0.0.1:<port>, with no name or password in it. */
export function isLocalUrl(url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1') && !u.username && !u.password;
}

// ---- colours and times

/** Colours a reply names (#rgb, #rrggbb), each once. Three letters that spell a word (#add, #bad, #fee) count only in
 *  backticks or after a CSS property; #123 is a pull request. */
export function colorsIn(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/(?<![\w&/])#([0-9a-f]{6}|[0-9a-f]{3})\b/gi)) {
    const hex = m[1].toLowerCase();
    if (/^\d+$/.test(hex)) continue;
    if (hex.length === 3 && !/\d/.test(hex)) {
      const quoted = text[m.index - 1] === '`' && text[m.index + m[0].length] === '`';
      const css = /(?:color|background|fill|stroke|border|outline|shadow)[\w-]*["']?\s*[:=][^;\n#]{0,40}$/i.test(text.slice(Math.max(0, m.index - 80), m.index));
      if (!quoted && !css) continue;
    }
    out.add(`#${hex}`);
  }
  return [...out];
}

/** Times of day a reply names, each once: 2:30 pm, or a 24-hour time the sentence introduces (resets at 13:06). A bare
 *  1:30 or 0:45 is as likely a duration, a ratio or a line number. */
export function timesIn(text: string): { label: string; h: number; min: number }[] {
  const out = new Map<string, { label: string; h: number; min: number }>();
  const re = /(?<![\d:.])(1[0-2]|0?[1-9]):([0-5]\d)\s?(am|pm)\b|(?<=\b(?:at|until|till|by|before|after|since|from|around)\s)([01]\d|2[0-3]):([0-5]\d)(?![\d:]|\s?(?:am|pm)\b)/gi;
  for (const m of text.matchAll(re)) {
    const h = m[3] ? (Number(m[1]) % 12) + (m[3].toLowerCase() === 'pm' ? 12 : 0) : Number(m[4]);
    if (!out.has(m[0])) out.set(m[0], { label: m[0], h, min: Number(m[2] ?? m[5]) });
  }
  return [...out.values()];
}

// ---- commands and pages

/** A command with a blank to fill in (`git switch <branch>`): not something to run as it stands. Redirects (<in >out)
 *  and heredocs (<<EOF) are not blanks. */
export const hasPlaceholder = (src: string): boolean => /(?<!<)<[A-Za-z][\w.|:/-]*(?: [\w.|:/-]+)*>/.test(src);

/** Local .html pages a reply names, each once, two at most: a full path, or one inside the project (docs/mock.html). */
export function htmlPagesIn(text: string): string[] {
  const out = new Set<string>();
  const re = /(?<![\w/\\:.%@-])(?:[A-Za-z]:[\\/][^\s`'"<>|*?]+?\.html?|(?:\.{1,2}[\\/])?(?:[\w.@-]+[\\/])+[\w.@-]+\.html?|(?<=`)[\w.@-]+\.html?(?=`))(?![\w/\\-])/gi;
  for (const m of text.matchAll(re)) out.add(m[0]);
  return [...out].slice(0, 2);
}

// ---- table bars

const UNIT: Record<string, [string, number]> = {
  ms: ['time', 1], s: ['time', 1e3], sec: ['time', 1e3], min: ['time', 6e4], h: ['time', 36e5],
  b: ['size', 1], kb: ['size', 1024], mb: ['size', 1024 ** 2], gb: ['size', 1024 ** 3], lines: ['lines', 1], line: ['lines', 1],
};
const MEASURED = /\$|\b(?:ms|secs?|seconds|time|duration|size|bytes|kb|mb|gb|lines?|loc|rows|files|count|calls|tokens|cost|price|total)\b/i;
/** A column of measures (ms, KB, lines, $) as numbers in one unit, for bars; undefined when it isn't one. */
export function measures(head: string, cells: string[]): (number | undefined)[] | undefined {
  if (cells.length < 3) return undefined;
  const kinds = new Set<string>();
  let n = 0;
  const out = cells.map((c) => {
    const m = /^[~<>≈+]?\s*(\$)?\s*([\d,]*\.?\d+)\s*([A-Za-z]+)?$/.exec(c.trim());
    if (!m) return undefined;
    let mult = 1;
    let kind = m[1] ? '$' : '';
    const u = m[3];
    if (u === 'k' || u === 'K') mult = 1e3;
    else if (u === 'M') mult = 1e6;
    else if (u) {
      const hit = UNIT[u.toLowerCase()];
      if (!hit) return undefined;
      [kind, mult] = hit;
    }
    const v = Number(m[2].replace(/,/g, '')) * mult;
    if (!Number.isFinite(v)) return undefined;
    kinds.add(kind);
    n++;
    return v;
  });
  if (n < Math.max(3, Math.ceil(cells.length * 0.6)) || kinds.size !== 1) return undefined;
  return kinds.has('') && !MEASURED.test(head) ? undefined : out;
}

// ---- folder trees

export type TreeRow = { depth: number; name: string; /** Relative path, from the tree's own root line. */ path: string; dir: boolean; note?: string };
const BRANCH = /^([│|\s]*)(?:├|└)[─-]+\s*(.*)$/;
/** A drawn folder tree (├── └── │) as rows with their paths; undefined when the text is anything else. */
export function parseTree(src: string): TreeRow[] | undefined {
  const lines = src.replace(/\u00a0/g, ' ').replace(/\s+$/, '').split('\n').map((l) => l.trimEnd());
  if (lines.length < 3) return undefined;
  const rows: TreeRow[] = [];
  /** The folders above the line being read, by the column their branch starts at (the root line is at -1). */
  let up: { col: number; row: TreeRow }[] = [];
  let branches = 0;
  for (const l of lines) {
    if (/^[│|\s]*$/.test(l) || /^\d+ director(?:y|ies)\b/.test(l)) continue;
    const m = BRANCH.exec(l);
    if (!m && /[│├└┌┐┘┤┬┴┼─]/.test(l)) return undefined;
    const text = (m ? m[2] : l).trim();
    // The name ends where two spaces, a # or an arrow start a remark.
    const cut = /^(.*?\S)(?:\s{2,}|\s+(?=#|<-|->|←|→|—|–|- |\/\/|\())(.+)$/.exec(text);
    const raw = cut ? cut[1] : text;
    const note = cut?.[2].replace(/^(?:#|<-|←|—|–|-(?!>)|\/\/)\s*/, '').trim() || undefined;
    if (!raw || /[│├└┌┐┘┤┬┴┼─]/.test(raw)) return undefined;
    const col = m ? m[1].length : -1;
    if (m) branches++;
    else if (/\s/.test(raw) && !/[\\/]$/.test(raw)) return undefined; // a sentence, not a root folder
    up = up.filter((x) => x.col < col);
    const parent = up[up.length - 1]?.row;
    if (parent) parent.dir = true;
    const name = raw.replace(/[\\/]+$/, '') || raw;
    const base = !parent || parent.path === '.' ? '' : `${parent.path}/`;
    const row: TreeRow = { depth: up.length, name, path: `${base}${name.replace(/\\/g, '/').replace(/^\.\/(?=.)/, '')}`, dir: name !== raw || name === '.', note };
    rows.push(row);
    up.push({ col, row });
  }
  return branches >= 2 ? rows : undefined;
}
/** The path without the tree's root line: a tree headed by the project's own folder (quill/ > src) lists src. */
export const underRoot = (path: string): string | undefined => (path.includes('/') ? path.slice(path.indexOf('/') + 1) : undefined);

// ---- HTTP requests

export type HttpAsk = { method: string; url: string; headers: Record<string, string>; body?: string };
export const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
/** A short ```http block (`GET http://localhost:8000/api/health`, headers, a blank line, a body) that asks this
 *  machine; undefined for any other address or anything longer. */
export function parseHttp(src: string): HttpAsk | undefined {
  const lines = src.trim().split(/\r?\n/);
  if (lines.length > 40) return undefined;
  const m = /^([A-Z]+)\s+(\S+)(?:\s+HTTP\/[\d.]+)?$/.exec(lines[0].trim());
  if (!m || !HTTP_METHODS.includes(m[1]) || !isLocalUrl(m[2])) return undefined;
  const headers: Record<string, string> = {};
  let i = 1;
  for (; i < lines.length && lines[i].trim(); i++) {
    const h = /^([\w-]+):\s*(.*)$/.exec(lines[i].trim());
    if (!h) return undefined;
    headers[h[1]] = h[2];
  }
  const body = lines.slice(i + 1).join('\n').trim();
  return { method: m[1], url: m[2], headers, ...(body ? { body } : {}) };
}

// ---- SVG and JSON

/** A complete SVG picture's markup, ready for an <img> (with the namespace an image needs); undefined otherwise. */
export function svgOf(src: string): string | undefined {
  const s = src.trim().replace(/^<\?xml[^>]*\?>\s*/, '').replace(/^<!DOCTYPE[^>]*>\s*/i, '');
  if (!/^<svg[\s>][\s\S]*<\/svg>$/i.test(s) || s.length > 500_000) return undefined;
  const open = /^<svg[^>]*>/i.exec(s)?.[0] ?? '';
  return /\sxmlns\s*=/.test(open) ? s : s.replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
}
/** An SVG's own size: its width and height, else its viewBox. */
export function svgSize(svg: string): { w: number; h: number } | undefined {
  const open = /^<svg[^>]*>/i.exec(svg)?.[0] ?? '';
  const len = (k: string) => Number(new RegExp(`\\s${k}\\s*=\\s*["']\\s*([\\d.]+)(?:px)?\\s*["']`, 'i').exec(open)?.[1]) || 0;
  const box = /\sviewBox\s*=\s*["']([^"']+)["']/i.exec(open)?.[1].trim().split(/[\s,]+/).map(Number);
  const [bw, bh] = box?.length === 4 && box[2] > 0 && box[3] > 0 ? [box[2], box[3]] : [0, 0];
  let w = len('width');
  let h = len('height');
  if (w && !h && bw) h = (w * bh) / bw;
  else if (h && !w && bh) w = (h * bw) / bh;
  else if (!w || !h) [w, h] = [bw, bh];
  return w && h ? { w: Math.round(w), h: Math.round(h) } : undefined;
}
export const svgUrl = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

/** A JSON block worth a tree: an object or a list, over 10 lines, under 200 KB. */
export function jsonBlock(src: string): object | undefined {
  if (src.length > 200_000 || src.trim().split('\n').length <= 10) return undefined;
  return parseJson(src);
}
export function parseJson(src: string): object | undefined {
  try {
    const v: unknown = JSON.parse(src);
    return v && typeof v === 'object' ? v : undefined;
  } catch {
    return undefined;
  }
}
/** The path of a value inside a JSON tree, as code would write it: data.items[0].id, headers["x-id"]. */
export const jsonPath = (parent: string, key: string | number): string =>
  typeof key === 'number' ? `${parent}[${key}]` : /^[A-Za-z_$][\w$]*$/.test(key) ? (parent ? `${parent}.${key}` : key) : `${parent}[${JSON.stringify(key)}]`;

// ---- a unified diff in a reply
export type DiffRow = {
  /** file: a file's header (text = its path); hunk: '@@ ... @@'; meta: git's own lines (index, new file mode). */
  kind: 'file' | 'hunk' | 'meta' | 'add' | 'del' | 'ctx';
  text: string;
  /** The line number in the new file (the old one for a removed line), when a hunk header says where it is. */
  n?: number;
};
const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
const META = /^(index [0-9a-f]|(new|deleted) file mode|old mode|new mode|similarity index|dissimilarity index|rename (from|to)|copy (from|to)|Binary files |GIT binary patch|\\ No newline)/;
const diffPath = (s: string) => s.replace(/\t.*$/, '').replace(/^"(.*)"$/, '$1').replace(/^[ab]\//, '');

/** A ```diff block as rows; undefined when it changes nothing (not a diff). Loose ones with no headers work too. */
export function parseDiffBlock(src: string): DiffRow[] | undefined {
  const rows: DiffRow[] = [];
  const lines = src.replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n');
  /** Lines the open hunk still owes; inside one, '--- x' is a removed '-- x'. */
  let oldLeft = 0;
  let newLeft = 0;
  let at: { old: number; now: number } | undefined;
  let named = '';
  const file = (path: string) => {
    if (path !== named) rows.push({ kind: 'file', text: path });
    named = path;
    at = undefined;
  };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const inside = oldLeft > 0 || newLeft > 0;
    if (!inside) {
      const git = /^diff --git (?:"?a\/.*?"?) "?b\/(.*?)"?$/.exec(l);
      if (git) {
        file(git[1]);
        continue;
      }
      if (/^--- /.test(l) && /^\+\+\+ /.test(lines[i + 1] ?? '')) {
        const to = diffPath(lines[i + 1].slice(4));
        file(to === '/dev/null' ? diffPath(l.slice(4)) : to);
        i++;
        continue;
      }
    }
    const h = HUNK.exec(l);
    if (h) {
      at = { old: Number(h[1]), now: Number(h[3]) };
      oldLeft = Number(h[2] ?? 1);
      newLeft = Number(h[4] ?? 1);
      rows.push({ kind: 'hunk', text: l });
      continue;
    }
    if (/^@@/.test(l)) {
      at = undefined;
      oldLeft = newLeft = 0;
      rows.push({ kind: 'hunk', text: l });
      continue;
    }
    if (META.test(l)) {
      rows.push({ kind: 'meta', text: l });
      continue;
    }
    if (l.startsWith('+')) {
      rows.push({ kind: 'add', text: l.slice(1), n: at?.now });
      if (at) at.now++;
      newLeft--;
    } else if (l.startsWith('-')) {
      rows.push({ kind: 'del', text: l.slice(1), n: at?.old });
      if (at) at.old++;
      oldLeft--;
    } else {
      rows.push({ kind: 'ctx', text: l.startsWith(' ') ? l.slice(1) : l, n: at?.now });
      if (at) at.old++, at.now++;
      oldLeft--;
      newLeft--;
    }
  }
  return rows.some((r) => r.kind === 'add' || r.kind === 'del') ? rows : undefined;
}
