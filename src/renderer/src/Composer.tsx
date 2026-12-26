import { leftOf, meterTone } from './common';
import { SNIP_ASK_EVENT } from './Snip';
import { browseCommands, modalOpen } from './common';
import { withCommand } from './commandGroups';
import { FIXED_LOOK } from './Themes';
import { TuningDial, type Pulse } from './TuningDial';
import React, { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { PromptImage } from '../../core/session';
import { findCommand, noteCommand, pinnedCommands, recentCommands, slashRowId, slashRows, SlashMenu, togglePin, type Cmd } from './Commands';
import { arrive, TickPause } from './instant';
import { Ladder, Ro, Vfd } from './ui';
import { AccountMark, Ico, type AccountMarkKind } from './icons';
import { colorCss, colorSolid, colorStops } from '../../core/app';
import { LaterTier } from './Later';
import type { LaterItem } from '../../main/index';
const NO_LATER: LaterItem[] = [];

/*
 * The prompt box, with terminal Claude Code's input keys: images ([Image #N]), big pastes
 * ([Pasted text #N +L lines], click to expand), '!' shell mode, '@' file completion, the grey
 * next-prompt suggestion, readline keys, Esc / Esc Esc, vim mode, and the Chat /
 * Autocomplete bindings from ~/.claude/keybindings.json.
 */

// ---------------------------------------------------------------- per-session store

/** What a session's draft refers to, kept across switching sessions (the draft text itself lives in App). */
type Slot = {
  images: Map<number, PromptImage>;
  pastes: Map<number, string>;
  nextImage: number;
  nextPaste: number;
  /** Drafts cleared with Esc Esc / Ctrl C / Ctrl L: Up brings them back (the CLI keeps 10). */
  cleared: { text: string; at: number }[];
};
const slots = new Map<string, Slot>();
const slotOf = (id: string): Slot => {
  let s = slots.get(id);
  if (!s) {
    s = { images: new Map(), pastes: new Map(), nextImage: 1, nextPaste: 1, cleared: [] };
    slots.set(id, s);
  }
  return s;
};

/** Sessions whose '/' menu already asked Claude Code for its command list (later changes arrive by themselves). */
const askedCommands = new Set<string>();

/** The kill ring (one item, shared like a terminal's): Ctrl U / K / W / Alt D fill it, Ctrl Y yanks. */
let killed = '';

// ---------------------------------------------------------------- vim mode

const VIM_KEY = 'quill.vim';
const VIM_EVENT = 'quill-vim';
let vimOn = (() => {
  try {
    return localStorage.getItem(VIM_KEY) === '1';
  } catch {
    return false;
  }
})();
export const getVim = () => vimOn;
/** /vim: flip between vim and normal (readline) editing, like the CLI. Returns the new state. */
export function toggleVim(): boolean {
  vimOn = !vimOn;
  try {
    localStorage.setItem(VIM_KEY, vimOn ? '1' : '0');
  } catch {
    /* per-viewer convenience only */
  }
  window.dispatchEvent(new CustomEvent(VIM_EVENT));
  return vimOn;
}
function useVim(): boolean {
  const [on, setOn] = useState(vimOn);
  useEffect(() => {
    const fn = () => setOn(vimOn);
    window.addEventListener(VIM_EVENT, fn);
    return () => window.removeEventListener(VIM_EVENT, fn);
  }, []);
  return on;
}

// ---------------------------------------------------------------- keybindings.json

type Ctx = 'Chat' | 'Autocomplete';
/** Claude Code's default keys for the actions this prompt has (single keystrokes; chords aren't read). */
const DEFAULT_KEYS: Record<Ctx, Record<string, string>> = {
  Chat: {
    enter: 'chat:submit',
    'ctrl+j': 'chat:newline',
    'shift+enter': 'chat:newline',
    escape: 'chat:cancel',
    'ctrl+l': 'chat:clearInput',
    'alt+v': 'chat:imagePaste',
    'ctrl+g': 'chat:externalEditor',
    'ctrl+y': 'chat:defaultToNewerModel',
    up: 'history:previous',
    down: 'history:next',
  },
  Autocomplete: {
    tab: 'autocomplete:accept',
    enter: 'autocomplete:accept',
    escape: 'autocomplete:dismiss',
    up: 'autocomplete:previous',
    down: 'autocomplete:next',
  },
};
const copyKeys = () => ({ Chat: { ...DEFAULT_KEYS.Chat }, Autocomplete: { ...DEFAULT_KEYS.Autocomplete } });
let keymap: Record<Ctx, Record<string, string>> = copyKeys();
const MOD: Record<string, string> = { ctrl: 'ctrl', control: 'ctrl', alt: 'alt', opt: 'alt', option: 'alt', meta: 'alt', shift: 'shift', cmd: 'meta', command: 'meta', super: 'meta', win: 'meta' };
const KEY_ALIAS: Record<string, string> = { esc: 'escape', return: 'enter' };
/** 'Ctrl+Shift+P' -> 'ctrl+shift+p'; undefined for chords or a bad modifier (the CLI ignores those too). */
function normKey(k: string): string | undefined {
  if (/\s/.test(k.trim())) return undefined;
  const parts = k.toLowerCase().split('+');
  const key = parts.pop();
  if (!key) return undefined;
  const mods = new Set<string>();
  for (const p of parts) {
    const m = MOD[p];
    if (!m) return undefined;
    mods.add(m);
  }
  return [...['ctrl', 'alt', 'shift', 'meta'].filter((m) => mods.has(m)), KEY_ALIAS[key] ?? key].join('+');
}
async function loadKeybindings() {
  const raw = (await window.quill.keybindings().catch(() => undefined)) as { bindings?: { context?: string; bindings?: Record<string, string | null> }[] } | undefined;
  const next = copyKeys();
  if (Array.isArray(raw?.bindings)) {
    for (const block of raw.bindings) {
      const ctx = block?.context;
      if ((ctx !== 'Chat' && ctx !== 'Autocomplete') || !block.bindings || typeof block.bindings !== 'object') continue;
      for (const [k, v] of Object.entries(block.bindings)) {
        const nk = normKey(k);
        if (!nk) continue;
        if (v === null) delete next[ctx][nk];
        else if (typeof v === 'string') next[ctx][nk] = v;
      }
    }
  }
  keymap = next;
}
void loadKeybindings();
window.addEventListener('focus', () => void loadKeybindings());

const NAMED: Record<string, string> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  Escape: 'escape',
  Enter: 'enter',
  Tab: 'tab',
  Backspace: 'backspace',
  Delete: 'delete',
  ' ': 'space',
  PageUp: 'pageup',
  PageDown: 'pagedown',
  Home: 'home',
  End: 'end',
};
/** The event as a keybindings.json keystroke. */
function keyOf(ev: React.KeyboardEvent): string {
  let k = NAMED[ev.key];
  if (!k) k = (ev.ctrlKey || ev.altKey) && /^Key[A-Z]$/.test(ev.code) ? ev.code.slice(3).toLowerCase() : ev.key.toLowerCase();
  return [ev.ctrlKey && 'ctrl', ev.altKey && 'alt', ev.shiftKey && 'shift', ev.metaKey && 'meta', k].filter(Boolean).join('+');
}
const actionOf = (ev: React.KeyboardEvent, ctx: Ctx) => keymap[ctx][keyOf(ev)];

// ---------------------------------------------------------------- text helpers

const IMG_RE = /\[Image #(\d+)\]/g;
/** Text tokens: '[Pasted text #N +L lines]' and the long-draft cut '[...Truncated text #N +L lines...]'. */
const PASTE_RE = /\[(?:Pasted text|\.\.\.Truncated text) #(\d+)(?: \+\d+ lines)?(?:\.\.\.)?\]/g;
const TOKEN_BEFORE = /\[(?:Image #\d+|(?:Pasted text|\.\.\.Truncated text) #\d+(?: \+\d+ lines)?(?:\.\.\.)?)\]$/;
const TOKEN_ANY = /\[(?:Image #\d+|(?:Pasted text|\.\.\.Truncated text) #\d+(?: \+\d+ lines)?(?:\.\.\.)?)\]/g;
/** The CLI collapses a paste over 800 characters or more than 2 line breaks. */
/** An @-mention in the draft ('@src/a.ts', '@"C:/a b/c.png"'), marked like the other tokens. */
const MENTION_RE = /(^|\s)@(?:"[^"\n]+"|[^\s@"]+)/;
/** A ref: runs when the element mounts or becomes the selected one. Module-level, or every render would scroll. */
const intoView = (el: HTMLElement | null) => el?.scrollIntoView({ block: 'nearest' });
const BIG_PASTE = (t: string) => t.length > 800 || (t.match(/\n/g)?.length ?? 0) > 2;
/** A draft longer than this is cut to its first and last TRUNCATE_KEEP / 2 characters around a token. */
const TRUNCATE_AT = 10_000;
const TRUNCATE_KEEP = 1_000;
/** The draft grows into the composer (design 2-F) at this many lines. */
const GROW_LINES = 5;

const lineStart = (v: string, i: number) => v.lastIndexOf('\n', i - 1) + 1;
const lineEnd = (v: string, i: number) => {
  const j = v.indexOf('\n', i);
  return j < 0 ? v.length : j;
};
const isWord = (c?: string) => !!c && /\w/.test(c);
const isSpace = (c?: string) => !!c && /\s/.test(c);
const wordBack = (v: string, i: number) => {
  let j = i;
  while (j > 0 && !isWord(v[j - 1])) j--;
  while (j > 0 && isWord(v[j - 1])) j--;
  return j;
};
const wordFwd = (v: string, i: number) => {
  let j = i;
  while (j < v.length && !isWord(v[j])) j++;
  while (j < v.length && isWord(v[j])) j++;
  return j;
};
/** Ctrl W: back to the previous whitespace (a word or a whole path), like unix-word-rubout. */
const spaceBack = (v: string, i: number) => {
  let j = i;
  while (j > 0 && isSpace(v[j - 1])) j--;
  while (j > 0 && !isSpace(v[j - 1])) j--;
  return j;
};
/** vim w: the start of the next word. */
const nextWordStart = (v: string, i: number) => {
  let j = i;
  if (isWord(v[j])) while (j < v.length && isWord(v[j])) j++;
  else if (!isSpace(v[j])) while (j < v.length && !isWord(v[j]) && !isSpace(v[j])) j++;
  while (j < v.length && isSpace(v[j]) && v[j] !== '\n') j++;
  return j;
};
/** vim e: the end of this / the next word (the caret sits on its last character). */
const wordEnd = (v: string, i: number) => {
  let j = i + 1;
  while (j < v.length && isSpace(v[j])) j++;
  if (isWord(v[j])) while (j + 1 < v.length && isWord(v[j + 1])) j++;
  else while (j + 1 < v.length && !isWord(v[j + 1]) && !isSpace(v[j + 1])) j++;
  return Math.min(j, v.length);
};
const firstNonSpace = (v: string, i: number) => {
  let j = lineStart(v, i);
  while (j < v.length && (v[j] === ' ' || v[j] === '\t')) j++;
  return j;
};

/** '@' completion: prefix matches first, then name matches, then anywhere, then in-order letters. */
function fuzzy(list: string[], q: string, n = 8): string[] {
  const ql = q.toLowerCase().replace(/\\/g, '/');
  if (!ql) return list.filter((p) => !p.replace(/\/$/, '').includes('/')).slice(0, n);
  const scored: [number, string][] = [];
  for (const p of list) {
    const pl = p.toLowerCase();
    const name = pl.replace(/\/$/, '').split('/').pop() ?? pl;
    let rank: number;
    if (pl.startsWith(ql)) rank = 0;
    else if (name.startsWith(ql)) rank = 1;
    else if (pl.includes(ql)) rank = 2;
    else {
      let k = 0;
      for (let i = 0; i < pl.length && k < ql.length; i++) if (pl[i] === ql[k]) k++;
      if (k < ql.length) continue;
      rank = 3;
    }
    scored.push([rank * 10_000 + p.length, p]);
  }
  return scored.sort((a, b) => a[0] - b[0]).slice(0, n).map((x) => x[1]);
}
const fileCache = new Map<string, { at: number; list: Promise<string[]> }>();
function filesOf(laneId: string): Promise<string[]> {
  const hit = fileCache.get(laneId);
  if (hit && Date.now() - hit.at < 20_000) return hit.list;
  const list = window.quill.listFiles(laneId).catch(() => [] as string[]);
  fileCache.set(laneId, { at: Date.now(), list });
  return list;
}

// ---------------------------------------------------------------- images

const readDataUrl = (b: Blob) =>
  new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(r.error);
    r.readAsDataURL(b);
  });
/** API limits: about 5 MB per image and 8000px; the CLI shrinks big screenshots, so do we (2000px, < 3.7 MB). */
export async function toPromptImage(blob: Blob): Promise<PromptImage | undefined> {
  const bmp = await createImageBitmap(blob).catch(() => undefined);
  if (!bmp) return undefined;
  const scale = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
  const canvas = (w: number, h: number) => {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w));
    c.height = Math.max(1, Math.round(h));
    c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
    return c;
  };
  let url: string;
  if (scale === 1 && /^image\/(png|jpeg|gif|webp)$/.test(blob.type) && blob.size < 3_700_000) url = await readDataUrl(blob);
  else {
    const c = canvas(bmp.width * scale, bmp.height * scale);
    url = c.toDataURL('image/png');
    if (url.length * 0.75 > 3_700_000) url = c.toDataURL('image/jpeg', 0.85);
  }
  const t = Math.min(1, 160 / Math.max(bmp.width, bmp.height));
  const thumb = canvas(bmp.width * t, bmp.height * t).toDataURL('image/jpeg', 0.75);
  bmp.close();
  const comma = url.indexOf(',');
  return { data: url.slice(comma + 1), mediaType: url.slice(5, url.indexOf(';')), thumb };
}

/**
 * A dropped or pasted file as an @-mention, as the prompt's '@' completion writes it: relative to the session root
 * with forward slashes when it is inside it, else the full path; quoted when it has a space.
 */
export function mentionFor(path: string, root?: string): string {
  let p = path;
  if (root) {
    const r = root.replace(/[\\/]+$/, '');
    if (p.toLowerCase().startsWith(`${r.toLowerCase()}\\`) || p.toLowerCase().startsWith(`${r.toLowerCase()}/`)) p = p.slice(r.length + 1).replace(/\\/g, '/');
  }
  return /\s/.test(p) ? `@"${p}"` : `@${p}`;
}

/** What a file drag over the pane holds, as far as a drag tells (names come only with the drop). */
type DragInfo = { images: number; files: number; rect: DOMRect };

/**
 * Design F's drop target: while files are dragged over the session's pane, a dashed overlay says what a drop does
 * (images become [Image #n], files become @path). The drop itself is handled where it was (Pane / Composer onDrop).
 */
function DropOverlay({ info, name, root }: { info: DragInfo; name?: string; root?: string }) {
  const { rect } = info;
  const n = info.images + info.files;
  const parts = [info.images ? `${info.images} ${info.images === 1 ? 'image' : 'images'}` : '', info.files ? `${info.files} ${info.files === 1 ? 'file' : 'files'}` : ''].filter(Boolean);
  const folder = root?.split(/[\\/]/).filter(Boolean).pop();
  return createPortal(
    <div className="qd-drop" style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height }} aria-hidden="true">
      <div className="qd-card">
        <Ico n="upload" size={26} />
        <div className="qd-title">{name ? `Drop to attach to ${name}` : 'Drop to attach'}</div>
        <div className="qd-rules">
          <div>Images become [Image #n]</div>
          <div>Files become @path{folder ? ` (relative to ${folder})` : ''}</div>
        </div>
        {n > 0 && <div className="qd-count">{`${n} ${n === 1 ? 'item' : 'items'}: ${parts.join(', ')}`}</div>}
      </div>
    </div>,
    document.body,
  );
}

const DEMO_VIEW = new URLSearchParams(location.search).get('view') ?? '';

// ---------------------------------------------------------------- the prompt

export type HistoryItem = { text: string; at: number };

/**
 * A pane's draft: the prompt text outside React state, so a keystroke re-renders only the Composer (not the
 * pane and its transcript). The pane reads and sets it (mention, queued messages back, rewind's text); the
 * Composer subscribes and mirrors it into its own state. Every change is also written to `onSet` (the app's
 * per-session drafts).
 */
export type Draft = {
  get: () => string;
  set: React.Dispatch<React.SetStateAction<string>>;
  /** Called with each new value; returns the unsubscribe. */
  sub: (fn: (v: string) => void) => () => void;
};
export function makeDraft(initial: string, onSet: (v: string) => void): Draft {
  let cur = initial;
  const subs = new Set<(v: string) => void>();
  return {
    get: () => cur,
    set: (v) => {
      const next = typeof v === 'function' ? v(cur) : v;
      if (next === cur) return;
      cur = next;
      onSet(next);
      for (const fn of subs) fn(next);
    },
    sub: (fn) => {
      subs.add(fn);
      return () => void subs.delete(fn);
    },
  };
}

/** A name with the query's letters lit in order (case-insensitive), for Studio's @ picker. */
function litMatch(name: string, q: string): React.ReactNode {
  if (!q) return name;
  const out: React.ReactNode[] = [];
  let qi = 0;
  for (let i = 0; i < name.length; i++) {
    const ch = name[i]!;
    if (qi < q.length && ch.toLowerCase() === q[qi]!.toLowerCase()) {
      out.push(<b key={i}>{ch}</b>);
      qi++;
    } else out.push(ch);
  }
  return out;
}

/** The prompt card's mode chip: Claude Code's permission modes, short. */
const PC_MODE: Record<string, string> = { default: 'Default', acceptEdits: 'Accept edits', plan: 'Plan', auto: 'Auto', dontAsk: "Don't ask", bypassPermissions: 'Bypass' };
/** A Codex session's modes in what they do there (its sandbox decides what asks; ADR 0028). */
export const PC_MODE_CODEX: Record<string, [string, string]> = {
  default: ['Sandbox', 'Codex works freely inside the project folder and asks before going outside it'],
  acceptEdits: ['Accept edits', 'As Sandbox, and file changes outside it are approved without asking'],
  plan: ['Read-only', 'Codex can read but not change anything; it asks to go further'],
  bypassPermissions: ['Full access', 'No sandbox and no approvals'],
};
/** An Antigravity session's modes in agy's own words and order (its session/new modes; Shift+Tab cycles them so). */
export const PC_MODE_AGY: Record<string, [string, string]> = {
  default: ['Default', 'Ask before edits and commands, per your permission settings'],
  acceptEdits: ['Accept edits', 'Approve file edits in the workspace without asking'],
  auto: ['Auto', 'Approve edits and safe commands; ask before irreversible actions'],
  plan: ['Plan', 'Plan carefully before executing a task'],
};
/** The mode words of a session's agent; undefined for Claude (PC_MODE). */
export const engineModes = (engine?: 'codex' | 'antigravity') => (engine === 'codex' ? PC_MODE_CODEX : engine === 'antigravity' ? PC_MODE_AGY : undefined);

/** A session's permission mode in its agent's words, short. */
export const modeWord = (mode: string, engine?: 'codex' | 'antigravity') => engineModes(engine)?.[mode]?.[0] ?? PC_MODE[mode] ?? mode;

/** Memoised: its props are stable while you type (the pane passes stable callbacks), so the pane's pushes skip it. */
export const Composer = React.memo(function Composer({
  laneId,
  sessions,
  draft,
  inputRef,
  busy,
  pulse,
  suggestion,
  history,
  agentOpen,
  dropRef,
  attachRef,
  browseRef,
  onSubmit,
  onShell,
  onInterrupt,
  onRewindMenu,
  onDownEmpty,
  onHint,
  say,
  commands,
  onModelPicker,
  onThinking,
  onExit,
  onEsc,
  queued = 0,
  onEditQueued,
  onShortcuts,
  shortcutsOpen,
  placeholder,
  onEffortStep,
  onFast,
  onKillAgents,
  onNewerModel,
  agentTarget,
  root,
  sessionName,
  queue,
  onQueueEdit,
  onQueueRemove,
  wrapupAt,
  onWrapupCancel,
  mode = 'default',
  engine,
  noSteer,
  onCycleMode,
  modelText,
  effortText,
  fast,
  ctxPct = 0,
  ctxTip,
  onContext,
  account,
  accountColor,
  accountKind,
  five,
  agents = 0,
  onAgents,
  later = NO_LATER,
}: {
  /** The prompt card's queued rows: your 'After turn' messages (`State.queue`); Edit pulls one back, Remove drops it. */
  queue?: string[];
  onQueueEdit?: (i: number) => void;
  onQueueRemove?: (i: number) => void;
  /** The row that is the wrap-up's prompt, not yours: it cannot be edited (ADR 0049). */
  wrapupAt?: number;
  onWrapupCancel?: () => void;
  /** The tool row: permission mode (click cycles, as Shift+Tab), model and effort (click opens the picker), context. */
  mode?: string;
  /** A Codex or Antigravity session: the mode cell uses that agent's words (engineModes()). */
  engine?: 'codex' | 'antigravity';
  /** The agent cannot take a message mid-turn (Antigravity: ACP has no steering): Enter queues it for the turn's end. */
  noSteer?: boolean;
  onCycleMode?: () => void;
  modelText?: string;
  effortText?: string;
  fast?: boolean;
  ctxPct?: number;
  ctxTip?: string;
  onContext?: (el: HTMLElement) => void;
  /** The strip's account cell (the session's account picker), memoised by the pane. */
  account?: React.ReactNode;
  /** The session's account's colour: its cell leads the strip lit in it, with that account's 5-hour meter. */
  accountColor?: string;
  /** The session's provider mark (Claude starburst, Codex knot, Antigravity arch). */
  accountKind?: AccountMarkKind;
  /** The session's account's 5-hour window, shown in the strip beside the context. */
  five?: { pct: number; resetsAt?: number };
  /** Prompts saved for later in this session (the Later tier on top of the card, Alt+L). */
  later?: LaterItem[];
  /** Running sub-agents ('← N agents'); click moves into the agents list. */
  agents?: number;
  onAgents?: () => void;
  /** The session's folder: dropped files inside it become @relative/path. */
  root?: string;
  /** The session's name, for the drop overlay ('Drop to attach to <name>'). */
  sessionName?: string;
  /** Ctrl+Y on an empty prompt: take the 'newer model' offer on screen; false when there is none. */
  onNewerModel?: () => boolean;
  /** An agent view is open: the prompt sends to that agent ('Message @<name>…'). */
  agentTarget?: string;
  /** '?' on an empty prompt: the shortcuts grid on / off (Esc closes it too). */
  onShortcuts?: () => void;
  shortcutsOpen?: boolean;
  /** The resting placeholder when there is no suggestion ('Try "fix lint errors"'). */
  placeholder?: string;
  /** Shift+Up / Shift+Down, Ctrl+X Ctrl+= / Ctrl+X Ctrl+-: effort up / down. */
  onEffortStep?: (dir: 1 | -1) => void;
  /** Alt+O: fast mode on / off. */
  onFast?: () => void;
  /** Ctrl+X Ctrl+K: stop the background agents; false when none ran. */
  onKillAgents?: () => boolean;
  /** Your messages waiting for the turn to end: Up in an empty prompt takes them back to edit. */
  queued?: number;
  onEditQueued?: () => void;
  laneId: string;
  /** The other open sessions' names: '@' offers them too (@session, ask_session). */
  sessions?: string[];
  /** The pane's draft (makeDraft): the Composer owns the text's state, the pane can read and set it. */
  draft: Draft;
  inputRef: React.RefObject<HTMLTextAreaElement | null>;
  /** Claude is working, or a '!' command runs: one Esc stops it. */
  busy: boolean;
  /** The live turn (tokens, thinking, tool calls, retry) for the tuning dial; a ref, so streaming does not re-render the box. */
  pulse: React.RefObject<Pulse | null>;
  suggestion?: string;
  /** Your sent prompts, oldest first. */
  history: HistoryItem[];
  /** An agent view is open: Esc belongs to it (back to the chat). */
  agentOpen: boolean;
  /** Files dropped anywhere on the session come here. */
  dropRef: React.MutableRefObject<((dt: DataTransfer) => void) | undefined>;
  /** A snip comes here: the image, then what to say about it. Unset while no prompt is on screen. */
  attachRef: React.MutableRefObject<((blob: Blob) => void) | undefined>;
  /** toggle: the '/' sheet to browse, or away again (the Skills key). close: either form of it. Unset while no prompt is on screen. */
  browseRef: React.MutableRefObject<{ toggle: () => void; close: () => void } | undefined>;
  /** Send the draft. `queue`: 'After turn' (Ctrl+Shift+Enter) waits for the running turn to end instead of steering it. */
  onSubmit: (text: string, images: PromptImage[], opts?: { queue?: boolean }) => void;
  onShell: (cmd: string) => void;
  onInterrupt: () => void;
  /** Esc Esc on an empty prompt. */
  onRewindMenu: () => void;
  /** Down from an empty prompt that isn't recalling: into the agents list / start screen. True when it moved. */
  onDownEmpty: () => boolean;
  /** The line under the prompt: a passing hint ('Esc again to clear') and vim's '-- INSERT --'. */
  onHint: (hint?: string) => void;
  say: (t: string) => void;
  /** The '/' menu's commands (Preamp's own and Claude Code's). */
  commands: Cmd[];
  /** Alt+P: the model picker (the draft stays). */
  onModelPicker: () => void;
  /** Alt+T: the 'Toggle thinking mode' dialog. */
  onThinking?: () => void;
  /** Ctrl+D twice on an empty prompt: close the session, like the CLI's exit. */
  onExit: () => void;
  /** Esc before anything else (dismiss a /btw note, cancel an automatic continue). True when it took the key. */
  onEsc?: () => boolean;
}) {
  const [input, setLocal] = useState(draft.get);
  const setInput = draft.set;
  useLayoutEffect(() => {
    setLocal(draft.get());
    return draft.sub(setLocal);
  }, [draft]);
  const slot = slotOf(laneId);
  const [shellMode, setShellMode] = useState(false);
  /** Ctrl+G: the draft is open in the external editor. */
  const [editingExternal, setEditingExternal] = useState(false);
  const vim = useVim();
  const [vimMode, setVimMode] = useState<'insert' | 'normal' | 'visual' | 'visualLine'>('insert');
  /** VISUAL / VISUAL LINE: where the selection started and where the cursor is now (offsets in the draft). */
  const vis = useRef({ anchor: 0, head: 0 });
  const pendingOp = useRef<string>('');
  const [, bump] = useState(0);
  /** Up / Down position in history (-1 = not recalling). */
  const recallAt = useRef(-1);
  const escAt = useRef(0);
  const hintTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const backdrop = useRef<HTMLDivElement>(null);
  /** '@' completion: the matches, the highlighted row, and where the '@word' sits. */
  const [pop, setPop] = useState<{ items: string[]; at: number; start: number; end: number; q: string }>();
  /** The '/' menu: matching commands and the highlighted row (-1: none). browse: opened by the Skills key, what its own search field holds. */
  const [slash, setSlash] = useState<{ items: Cmd[]; at: number; pinned: number; recent: number; browse?: string }>();
  // The keyboard went to another window: nothing stays open over a prompt that is not drawn.
  const paused = useContext(TickPause);
  useLayoutEffect(() => {
    if (!paused) return;
    setPop(undefined);
    setSlash(undefined);
  }, [paused]);
  const ctrlDAt = useRef(0);
  const ctrlCAt = useRef(0);
  /** Ctrl+X pressed: the next key finishes a chord (the CLI's ctrl+x ctrl+k, ctrl+x ctrl+s, ...). */
  const chordAt = useRef(0);
  const caretAfter = useRef<number | undefined>(undefined);
  /**
   * Composer v1 (design 2-F): the prompt itself grows into a taller editing area with a send bar at GROW_LINES
   * lines or on Alt+E. 'auto' grows by line count, 'open' was asked for, 'folded' is Esc's one-line fold (draft kept).
   */
  const [grow, setGrow] = useState<'auto' | 'open' | 'folded'>('auto');
  const lineCount = input ? input.split('\n').length : 0;
  const grown = !shellMode && (grow === 'open' || (grow === 'auto' && lineCount >= GROW_LINES));
  const folded = grow === 'folded' && lineCount > 1;
  useEffect(() => {
    if (!input) setGrow('auto');
  }, [input === '']);
  useEffect(() => setGrow('auto'), [laneId]);
  /** Esc / Alt+E: fold to the first line (the caret goes there so the field shows it), or back to one line when empty. */
  const fold = () => {
    if (!input.trim()) return setGrow('auto');
    setGrow('folded');
    const t = el();
    const end = input.indexOf('\n');
    t.setSelectionRange(end < 0 ? input.length : end, end < 0 ? input.length : end);
    t.scrollTop = 0;
  };

  /** The resting hint: the CLI's 'shell mode' in '!' mode, vim's '-- INSERT --' / '-- VISUAL --' / '-- VISUAL LINE --', or nothing. */
  const VIM_HINT = { insert: '-- INSERT --', visual: '-- VISUAL --', visualLine: '-- VISUAL LINE --', normal: undefined };
  const baseHint = shellMode ? 'shell mode' : vim ? VIM_HINT[vimMode] : undefined;
  const baseRef = useRef(baseHint);
  baseRef.current = baseHint;
  const flash = (h: string, ms = 1200) => {
    clearTimeout(hintTimer.current);
    onHint(h);
    hintTimer.current = setTimeout(() => onHint(baseRef.current), ms);
  };
  useEffect(() => {
    clearTimeout(hintTimer.current);
    onHint(baseHint);
  }, [baseHint]);
  useEffect(() => {
    if (!vim) setVimMode('insert');
  }, [vim]);
  useEffect(() => () => clearTimeout(hintTimer.current), []);

  useLayoutEffect(() => {
    const el = inputRef.current;
    if (el && caretAfter.current !== undefined) {
      el.setSelectionRange(caretAfter.current, caretAfter.current);
      caretAfter.current = undefined;
    }
    if (backdrop.current && el) backdrop.current.scrollTop = el.scrollTop;
  }, [input]);

  // ---- editing (execCommand keeps the textarea's own undo working)
  const el = () => inputRef.current!;
  const splice = (start: number, end: number, text: string) => {
    const t = el();
    t.focus();
    t.setSelectionRange(start, end);
    // Not in a window without the keyboard (inert): execCommand would type into the prompt that has it.
    const ok = document.activeElement !== t ? false : text ? document.execCommand('insertText', false, text) : start === end || document.execCommand('delete');
    if (!ok) {
      setInput(t.value.slice(0, start) + text + t.value.slice(end));
      caretAfter.current = start + text.length;
    }
  };
  const insert = (text: string) => {
    const t = el();
    splice(t.selectionStart, t.selectionEnd, text);
  };
  const move = (i: number) => el().setSelectionRange(i, i);
  const kill = (a: number, b: number) => {
    if (b <= a) return;
    killed = el().value.slice(a, b);
    splice(a, b, '');
  };
  /** Set the whole draft (recall, clear), caret at the end. */
  const replaceAll = (v: string) => {
    recallAt.current = -1;
    setInput(v);
    caretAfter.current = v.length;
  };
  const clearDraft = () => {
    if (!input.trim()) return;
    slot.cleared.push({ text: input, at: Date.now() });
    if (slot.cleared.length > 10) slot.cleared.shift();
    replaceAll('');
  };

  // ---- history (sent prompts and cleared drafts, oldest first)
  const items = useMemo(
    () => [...history, ...slot.cleared].sort((a, b) => a.at - b.at).map((x) => x.text).filter((t, i, a) => t && t !== a[i - 1]),
    [history, slot.cleared.length, input === ''],
  );
  // ---- Ctrl+R: the CLI's reverse search over the same history ('search prompts:' under the prompt)
  const [search, setSearch] = useState<{ q: string; at: number; draft: string; failed: boolean }>();
  const searchRef = useRef<HTMLInputElement>(null);
  /** The newest match at or before index `from`, or -1. */
  const findMatch = (q: string, from: number) => {
    const needle = q.toLowerCase();
    for (let i = Math.min(from, items.length - 1); i >= 0; i--) if (items[i].toLowerCase().includes(needle)) return i;
    return -1;
  };
  const showMatch = (s: { q: string; at: number; draft: string; failed: boolean }) => {
    setSearch(s);
    const text = s.at >= 0 ? items[s.at] : s.draft;
    setInput(text);
    caretAfter.current = text.length;
  };
  const startSearch = () => {
    setPop(undefined);
    setSlash(undefined);
    setSearch({ q: '', at: -1, draft: input, failed: false });
    requestAnimationFrame(() => searchRef.current?.focus());
  };
  /** Keep what the search shows and go back to editing it. */
  const endSearch = (restore = false) => {
    if (!search) return;
    if (restore) replaceAll(search.draft);
    else if (search.at >= 0) {
      recallAt.current = search.at;
      draftBefore.current = search.draft;
    }
    setSearch(undefined);
    requestAnimationFrame(() => el()?.focus());
  };
  const onSearchKey = (ev: React.KeyboardEvent<HTMLInputElement>) => {
    if (!search) return;
    const k = keyOf(ev);
    if (k === 'ctrl+r') {
      ev.preventDefault();
      if (!search.q) return;
      const at = findMatch(search.q, search.at - 1);
      return at >= 0 ? showMatch({ ...search, at, failed: false }) : setSearch({ ...search, failed: true });
    }
    if (k === 'escape' || k === 'tab') {
      ev.preventDefault();
      ev.stopPropagation();
      return endSearch();
    }
    if (k === 'enter') {
      ev.preventDefault();
      const text = search.at >= 0 ? items[search.at] : search.draft;
      setSearch(undefined);
      requestAnimationFrame(() => el()?.focus());
      return submit(text);
    }
    if (k === 'ctrl+c' || k === 'ctrl+g') {
      ev.preventDefault();
      ev.stopPropagation();
      return endSearch(true);
    }
  };
  const onSearchChange = (q: string) => {
    if (!search) return;
    if (!q) return showMatch({ q, at: -1, draft: search.draft, failed: false });
    // Typing more keeps the current match while it still matches, as a reverse-i-search does.
    const from = search.at >= 0 && items[search.at].toLowerCase().includes(q.toLowerCase()) ? search.at : items.length - 1;
    const at = findMatch(q, from);
    if (at >= 0) showMatch({ q, at, draft: search.draft, failed: false });
    else setSearch({ ...search, q, failed: true });
  };

  /** What was typed when Up started walking history from the first line; Down past the newest brings it back. */
  const draftBefore = useRef('');
  const recall = (dir: -1 | 1, fromDraft = false): boolean => {
    const at = recallAt.current;
    const recalling = at >= 0 && input === items[at];
    if (input && !recalling && !(fromDraft && dir < 0)) return false;
    if (!recalling) {
      if (dir > 0 || !items.length) return false;
      draftBefore.current = input;
      recallAt.current = items.length - 1;
      setInput(items[items.length - 1]);
      caretAfter.current = items[items.length - 1].length;
      return true;
    }
    const next = at + dir;
    if (next < 0) return true;
    if (next >= items.length) {
      replaceAll(draftBefore.current);
      draftBefore.current = '';
      return true;
    }
    recallAt.current = next;
    setInput(items[next]);
    caretAfter.current = items[next].length;
    return true;
  };

  // ---- the drop overlay (design F): files dragged over this session's pane
  const shell = useRef<HTMLDivElement>(null);
  /** The tool row's attach button opens this file picker; picked files go through addFiles like a drop. */
  const fileIn = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState<DragInfo>();
  useEffect(() => {
    const pane = shell.current?.closest<HTMLElement>('.pane');
    if (!pane) return;
    let depth = 0;
    const files = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
    const enter = (e: DragEvent) => {
      if (!files(e)) return;
      depth++;
      const items = [...(e.dataTransfer?.items ?? [])].filter((x) => x.kind === 'file');
      const images = items.filter((x) => x.type.startsWith('image/')).length;
      setDrag({ images, files: items.length - images, rect: pane.getBoundingClientRect() });
    };
    const leave = (e: DragEvent) => {
      if (!files(e)) return;
      depth = Math.max(0, depth - 1);
      if (!depth) setDrag(undefined);
    };
    const end = () => {
      depth = 0;
      setDrag(undefined);
    };
    pane.addEventListener('dragenter', enter);
    pane.addEventListener('dragleave', leave);
    pane.addEventListener('drop', end, true);
    window.addEventListener('dragend', end);
    window.addEventListener('drop', end);
    return () => {
      pane.removeEventListener('dragenter', enter);
      pane.removeEventListener('dragleave', leave);
      pane.removeEventListener('drop', end, true);
      window.removeEventListener('dragend', end);
      window.removeEventListener('drop', end);
    };
  }, []);
  // Screenshot views: ?view=slash opens the sheet with '/co' typed, at the @ picker with 'her', drop shows the overlay,
  // paste the tokens a drop and a big paste leave in the prompt.
  useEffect(() => {
    const pane = shell.current?.closest<HTMLElement>('.pane');
    if (DEMO_VIEW.endsWith('-grid') && /^(slash|skills)/.test(DEMO_VIEW)) {
      if (!sessionName?.includes('phase 2')) return;
      // Each deal of the windows closes the sheet, and a busy machine deals late: again until it has stayed open among all four.
      let stood = 0;
      const h = setInterval(() => {
        if (!shell.current?.closest('.pnx-grid.n4 > .pane.active')) return;
        if (document.querySelector('.sc-sheet')) return void (++stood > 3 && clearInterval(h));
        stood = 0;
        if (DEMO_VIEW === 'skills-grid') return browseCommands(laneId);
        setInput('/');
        el().focus();
        refreshSlash('/', 1);
      }, 100);
      return () => clearInterval(h);
    }
    if (!DEMO_VIEW || !pane?.classList.contains('active')) return;
    // acct-menu: the strip's account menu open.
    if (DEMO_VIEW === 'acct-menu') setTimeout(() => pane.querySelector<HTMLButtonElement>('.pc-acct-lit .chip-select')?.click(), 400);
    if (DEMO_VIEW === 'slash') {
      noteCommand(laneId, 'context');
      noteCommand(laneId, 'compact');
      setInput('/co');
      setTimeout(() => refreshSlash('/co', 3), 300);
    } else if (DEMO_VIEW === 'slash-pinned') {
      noteCommand(laneId, 'context');
      for (const n of ['compact', 'commit-local', 'code-review']) if (!pinnedCommands().includes(n)) togglePin(n);
      setInput('/');
      setTimeout(() => refreshSlash('/', 1), 300);
    } else if (DEMO_VIEW === 'skills') {
      noteCommand(laneId, 'context');
      if (!pinnedCommands().includes('release-check')) togglePin('release-check');
      setTimeout(() => browseCommands(laneId), 300);
    } else if (DEMO_VIEW === 'at') {
      // The @ file picker with 'her' typed (demo files; the real list comes from filesOf).
      setInput('look at @her');
      setTimeout(() => setPop({ items: ['src/reach/hero.copy.ts', 'src/reach/components/HeroBanner.tsx', 'src/reach/hero.test.ts', 'src/hooks/useHero.ts', 'docs/hero-onboarding.md', 'src/assets/heroes/'], at: 0, start: 8, end: 12, q: 'her' }), 300);
    } else if (DEMO_VIEW === 'slash-hint') {
      setInput('/code-review ');
    } else if (DEMO_VIEW === 'composer') {
      setInput(["Stop touching the settings page, that's", 'a separate PR. Revert hero.copy.ts line 9', 'and keep the old subtitle.', 'Then carry on with the onboarding strings.', '@src/reach/hero.copy.ts'].join('\n'));
    } else if (DEMO_VIEW === 'composer-folded') {
      setInput(['Phase 2 copy pass for Summit. Rules:', '  - No "blast", "campaign" or "audience".', '  - Hero stays "Your crew, on one screen."', '  - Before/after table of every string.', '  - Keep the old subtitle.'].join('\n'));
      setTimeout(() => setGrow('folded'), 300);
    } else if (DEMO_VIEW === 'drop') {
      setTimeout(() => setDrag({ images: 1, files: 1, rect: pane.getBoundingClientRect() }), 300);
    } else if (DEMO_VIEW === 'paste') {
      const body = Array.from({ length: 85 }, (_, i) => `  at reach.test.ts:${i + 1}`).join('\n');
      slot.pastes.set(1, body);
      slot.nextPaste = 2;
      const c = document.createElement('canvas');
      c.width = 160;
      c.height = 100;
      const g = c.getContext('2d')!;
      g.fillStyle = '#2e3440';
      g.fillRect(0, 0, 160, 100);
      g.fillStyle = '#88c0d0';
      g.fillRect(16, 18, 90, 10);
      g.fillStyle = '#4c566a';
      g.fillRect(16, 38, 128, 6);
      g.fillRect(16, 52, 110, 6);
      g.fillStyle = '#eceff4';
      g.fillRect(16, 72, 60, 14);
      const url = c.toDataURL('image/png');
      slot.images.set(1, { data: url.slice(url.indexOf(',') + 1), mediaType: 'image/png', thumb: url });
      slot.nextImage = 2;
      setInput('[Image #1] @src/reach/hero.copy.ts match this layout and keep the copy. why does this fail? [Pasted text #1 +84 lines]');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [commands.length > 0]);

  // ---- images and pastes
  const attach = async (blob: Blob) => {
    const img = await toPromptImage(blob);
    if (!img) return say('Could not read that image');
    if (!slot.images.size && !/\[Image #\d+\]/.test(el().value)) slot.nextImage = 1;
    const n = slot.nextImage++;
    slot.images.set(n, img);
    insert(`[Image #${n}] `);
    bump((x) => x + 1);
  };
  const pasteImageFromClipboard = async () => {
    const got = await window.quill.clipboardImage();
    if (!got) return flash('No image found in clipboard');
    const bytes = Uint8Array.from(atob(got.data), (c) => c.charCodeAt(0));
    await attach(new Blob([bytes], { type: got.mediaType }));
  };
  const addFiles = (files: File[]) => {
    const paths: string[] = [];
    for (const f of files) {
      if (f.type.startsWith('image/')) void attach(f);
      else {
        const p = window.quill.pathForFile(f);
        if (p) paths.push(mentionFor(p, root));
      }
    }
    if (paths.length) {
      const t = el();
      const before = t.value.slice(0, t.selectionStart);
      insert(`${before && !/\s$/.test(before) ? ' ' : ''}${paths.join(' ')} `);
    }
  };
  dropRef.current = (dt) => {
    const files = [...dt.files];
    if (files.length) addFiles(files);
    el().focus();
  };
  attachRef.current = (blob) => void attach(blob).then(() => el().focus());
  useEffect(() => () => void ((attachRef.current = undefined), (dropRef.current = undefined)), []);
  const onPaste = (ev: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const cd = ev.clipboardData;
    const text = cd.getData('text/plain');
    const files = [...cd.files];
    if (!text && files.length) {
      ev.preventDefault();
      addFiles(files);
      return;
    }
    if (text && BIG_PASTE(text)) {
      ev.preventDefault();
      const n = slot.nextPaste++;
      const body = text.replace(/\r\n/g, '\n');
      slot.pastes.set(n, body);
      const lines = body.match(/\n/g)?.length ?? 0;
      insert(lines ? `[Pasted text #${n} +${lines} lines]` : `[Pasted text #${n}]`);
    }
  };
  /** Clicking a '[Pasted text #N ...]' token puts the text in its place. */
  const expandAtCaret = () => {
    const t = el();
    if (t.selectionStart !== t.selectionEnd) return;
    const i = t.selectionStart;
    for (const m of t.value.matchAll(PASTE_RE)) {
      const a = m.index!;
      const b = a + m[0].length;
      if (i > a && i < b) {
        const body = slot.pastes.get(Number(m[1]));
        if (body !== undefined) splice(a, b, body);
        return;
      }
    }
  };
  /** The full text: paste tokens expanded (image tokens stay, as the CLI sends them). */
  const expand = (t: string) => t.replace(PASTE_RE, (m, n) => slot.pastes.get(Number(n)) ?? m);
  /**
   * A draft past 10,000 characters is cut once, as the CLI does: the first and last 500 stay and the middle
   * becomes '[...Truncated text #N +L lines...]' (sent in full). Pasted-text tokens in the middle are folded
   * into it; image tokens there move to just after the first 500. Armed again once the draft is empty.
   */
  const truncated = useRef(false);
  useEffect(() => {
    if (!input) {
      truncated.current = false;
      return;
    }
    if (truncated.current || input.length <= TRUNCATE_AT) return;
    truncated.current = true;
    const half = TRUNCATE_KEEP / 2;
    const cutA = half;
    const cutB = input.length - half;
    let v = input;
    const moved: string[] = [];
    for (const m of [...input.matchAll(TOKEN_ANY)].reverse()) {
      const a = m.index!;
      const b = a + m[0].length;
      if (!(b > cutA && a < cutB)) continue;
      if (m[0].startsWith('[Image')) {
        moved.unshift(m[0]);
        v = v.slice(0, a) + v.slice(b);
        continue;
      }
      const id = Number(/#(\d+)/.exec(m[0])?.[1]);
      const body = slot.pastes.get(id);
      if (body === undefined) continue;
      v = v.slice(0, a) + body + v.slice(b);
      slot.pastes.delete(id);
    }
    if (v.length <= TRUNCATE_KEEP) return;
    const n = slot.nextPaste++;
    const mid = v.slice(half, v.length - half);
    slot.pastes.set(n, mid);
    const lines = mid.match(/\r\n|\r|\n/g)?.length ?? 0;
    replaceAll(`${v.slice(0, half)}${moved.join('')}[...Truncated text #${n} +${lines} lines...]${v.slice(v.length - half)}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [input]);

  // ---- '@' completion
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  const refreshPop = (v: string, caret: number) => {
    const m = v.slice(0, caret).match(/(^|\s)@([^\s@]*)$/);
    if (!m || shellMode) return setPop(undefined);
    const start = caret - m[2].length - 1;
    let end = caret;
    while (end < v.length && !isSpace(v[end])) end++;
    void filesOf(laneId).then((list) => {
      const t = inputRef.current;
      if (!t || t.value !== v) return;
      // Other sessions first (as 'session:<name>'), then files.
      const q = m[2].toLowerCase();
      const ss = (sessionsRef.current ?? []).filter((n) => !q || n.toLowerCase().includes(q)).slice(0, 5).map((n) => `session:${n}`);
      const found = [...ss, ...fuzzy(list, m[2], 15 - ss.length)];
      setPop(found.length ? { items: found, at: 0, start, end, q: m[2] } : undefined);
    });
  };
  const accept = (path: string) => {
    if (!pop) return;
    if (path.startsWith('session:')) {
      // @session(<name>): Claude asks that session with ask_session.
      splice(pop.start, pop.end, `@session(${path.slice(8)}) `);
      setPop(undefined);
      return;
    }
    const dir = path.endsWith('/');
    const text = `@${path}${dir ? '' : ' '}`;
    splice(pop.start, pop.end, text);
    setPop(undefined);
    if (dir) setTimeout(() => refreshPop(el().value, pop.start + text.length), 0);
  };

  // ---- '/' menu
  const refreshSlash = (v: string, caret: number, loaded = false) => {
    if (shellMode || !/^\/\S*$/.test(v.slice(0, caret))) return setSlash(undefined);
    showRows(v.slice(1).split(/\s/)[0], undefined, loaded);
  };
  /** loaded: the list itself changed under a row that may have been moved to. */
  const showRows = (q: string, browse?: string, loaded = false) => {
    if (!askedCommands.has(laneId)) {
      askedCommands.add(laneId);
      window.quill.loadCommands(laneId);
    }
    const rows = slashRows(commands, q, recentCommands(laneId), pinnedCommands());
    setSlash((cur) => {
      if (!rows.items.length && browse === undefined) return undefined;
      // Keep the picked row while typing narrows the list, unless a name was typed in full.
      const keep = cur?.items[cur.at] && !rows.exact && (cur.browse === undefined) === (browse === undefined) ? rows.items.findIndex((c) => c.name === cur.items[cur.at].name) : -1;
      return { items: rows.items, pinned: rows.pinned, recent: rows.recent, browse, at: keep >= 0 && (q || loaded) ? keep : rows.at };
    });
  };
  const browsing = slash?.browse !== undefined;
  const closeBrowse = () => {
    setSlash(undefined);
    el().focus();
  };
  browseRef.current = {
    toggle: () => {
      if (browsing) return closeBrowse();
      setPop(undefined);
      setSearch(undefined); // left open, its blur would take the keyboard back to the prompt
      showRows('', '');
    },
    close: () => setSlash(undefined),
  };
  /** Its session may have lost the keyboard since the sheet was drawn. */
  const mayPick = () => !modalOpen() && !!shell.current?.closest('.pane.active:not([inert])');
  useEffect(() => () => void (browseRef.current = undefined), []);
  /** Ctrl+Shift+P or a row's pin button: pin / unpin that command; it stays the picked row in its new place. */
  const pinRow = (c: Cmd) => {
    const on = togglePin(c.name);
    const token = slash?.browse ?? el().value.slice(1).split(/\s/)[0];
    const rows = slashRows(commands, token, recentCommands(laneId), pinnedCommands());
    setSlash(rows.items.length ? { items: rows.items, pinned: rows.pinned, recent: rows.recent, browse: slash?.browse, at: Math.max(0, rows.items.indexOf(c)) } : undefined);
    flash(on ? `Pinned /${c.name}` : `Unpinned /${c.name}`, 1500);
  };
  useEffect(() => {
    const t = inputRef.current;
    if (slash?.browse !== undefined) showRows(slash.browse, slash.browse, true);
    else if (slash && t) refreshSlash(t.value, t.selectionStart, true);
  }, [commands]);
  /** Tab puts '/name ' in the prompt; Enter runs it (with whatever was typed after it). */
  const takeSlash = (c: Cmd, run: boolean) => {
    if (!mayPick()) return setSlash(undefined);
    const v = el().value;
    const cut = v.search(/\s/);
    const rest = cut < 0 ? '' : v.slice(cut).trimStart();
    setSlash(undefined);
    if (run) return submit(`/${c.name}${rest ? ` ${rest}` : ''}`);
    const next = `/${c.name} ${rest}`;
    replaceAll(next);
    caretAfter.current = c.name.length + 2;
  };
  /** Browsing never sends: '/name ' goes in front of the draft, in place of a command already there. */
  const takeBrowsed = (c: Cmd) => {
    if (!mayPick()) return setSlash(undefined);
    const v = el().value;
    const next = withCommand(v, c.name, (w) => !!findCommand(commands, w));
    closeBrowse();
    setShellMode(false);
    if (vim) setVimMode('insert');
    if (grow === 'folded') setGrow('auto');
    const caret = c.name.length + 2;
    if (next === v) return el().setSelectionRange(caret, caret);
    replaceAll(next);
    caretAfter.current = caret;
  };
  /** The '/' menu's keys, from the prompt or from the search field. True when it took the key. */
  const slashKey = (ev: React.KeyboardEvent<HTMLTextAreaElement | HTMLInputElement>): boolean => {
    if (!slash) return false;
    const a = actionOf(ev, 'Autocomplete');
    const row = slash.items[slash.at];
    const done = () => (ev.preventDefault(), true);
    if (a === 'autocomplete:accept') {
      done();
      if (row) browsing ? takeBrowsed(row) : takeSlash(row, ev.key === 'Enter');
      return true;
    }
    if (a === 'autocomplete:dismiss') {
      done();
      if (browsing) return closeBrowse(), true;
      return setSlash(undefined), true;
    }
    if (a === 'autocomplete:previous' || a === 'autocomplete:next') {
      const n = slash.items.length;
      if (n) setSlash({ ...slash, at: a === 'autocomplete:next' ? (slash.at + 1) % n : slash.at > 0 ? slash.at - 1 : n - 1 });
      return done();
    }
    // Pin / unpin the picked row (not Ctrl+P: that is the rail filter; not Alt+P: the model picker).
    if (keyOf(ev) === 'ctrl+shift+p' && row) {
      ev.stopPropagation();
      pinRow(row);
      return done();
    }
    return false;
  };

  // ---- submit
  const submit = (override?: string, opts?: { queue?: boolean }) => {
    const raw = (override ?? input).trim();
    if (!raw) return;
    if (!shellMode && raw === '/vim') {
      const on = toggleVim();
      say(on ? 'Editor mode set to vim. Use Escape key to toggle between INSERT and NORMAL modes.' : 'Editor mode set to normal. Using standard (readline) keyboard bindings.');
      replaceAll('');
      return;
    }
    if (!shellMode && raw.startsWith('/')) {
      const ran = findCommand(commands, raw.slice(1).split(/\s/)[0]);
      if (ran) noteCommand(laneId, ran.name);
    }
    const text = expand(raw);
    const usedImages = new Set([...raw.matchAll(IMG_RE)].map((m) => Number(m[1])));
    if (shellMode) {
      onShell(text);
      setShellMode(false);
    } else {
      const images = [...usedImages].map((n) => slot.images.get(n)).filter((x): x is PromptImage => !!x);
      onSubmit(text, images, opts);
    }
    // Drop only what this send used; cleared drafts (Up) may still hold other tokens.
    const kept = slot.cleared.map((c) => c.text).join('\n');
    const keptPastes = new Set([...kept.matchAll(PASTE_RE)].map((m) => Number(m[1])));
    const keptImages = new Set([...kept.matchAll(IMG_RE)].map((m) => Number(m[1])));
    for (const m of raw.matchAll(PASTE_RE)) if (!keptPastes.has(Number(m[1]))) slot.pastes.delete(Number(m[1]));
    for (const n of usedImages) if (!keptImages.has(n)) slot.images.delete(n);
    if (!slot.pastes.size && !keptPastes.size) slot.nextPaste = 1;
    if (!slot.images.size && !keptImages.size) slot.nextImage = 1;
    setPop(undefined);
    setSlash(undefined);
    replaceAll('');
    if (vim) setVimMode('insert');
  };

  // ---- Esc, like the CLI
  const cancel = (ev: React.KeyboardEvent): boolean => {
    // A /btw note or a waiting automatic continue takes the first Esc, as the CLI's.
    if (onEsc?.()) {
      escAt.current = 0;
      ev.stopPropagation();
      return true;
    }
    if (shortcutsOpen && onShortcuts) {
      onShortcuts();
      ev.stopPropagation();
      return true;
    }
    if (vim && (vimMode === 'visual' || vimMode === 'visualLine')) {
      setVimMode('normal');
      move(vis.current.head);
      return true;
    }
    if (vim && vimMode === 'insert') {
      setVimMode('normal');
      const t = el();
      if (t.selectionStart > lineStart(t.value, t.selectionStart)) move(t.selectionStart - 1);
      return true;
    }
    // The grown composer (design 2-F) folds to one line first, keeping the draft; the next Esc keeps the CLI's
    // meanings (interrupt while busy, Esc Esc clear / rewind).
    if (grown) {
      escAt.current = 0;
      fold();
      ev.stopPropagation();
      return true;
    }
    if (agentOpen) return false; // the agent view's Esc (back to the chat), handled app-wide
    if (shellMode && !input) {
      setShellMode(false);
      return true;
    }
    if (busy) {
      escAt.current = 0;
      onInterrupt();
      ev.stopPropagation();
      return true;
    }
    const now = Date.now();
    if (now - escAt.current > 800) {
      escAt.current = now;
      if (!input.trim()) return false; // armed, and App's Esc still runs (it leaves focus mode)
      flash('Esc again to clear', 800);
      return true;
    }
    escAt.current = 0;
    clearTimeout(hintTimer.current);
    onHint(baseRef.current);
    if (input.trim()) clearDraft();
    else onRewindMenu();
    return true;
  };

  // ---- vim normal mode
  const vimNormal = (ev: React.KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (ev.ctrlKey || ev.altKey || ev.metaKey) return false;
    const t = el();
    const v = t.value;
    const i = t.selectionStart;
    const ls = lineStart(v, i);
    const le = lineEnd(v, i);
    const op = pendingOp.current;
    pendingOp.current = '';
    const k = ev.key;
    const toInsert = () => setVimMode('insert');
    if (op === 'd' || op === 'c') {
      let a = i;
      let b = i;
      if (k === op) {
        a = ls;
        b = le;
        if (op === 'd') {
          if (b < v.length) b++;
          else if (a > 0) a--;
        }
      } else if (k === 'w') b = op === 'c' ? Math.max(i + 1, wordEnd(v, i) + 1) : nextWordStart(v, i);
      else if (k === 'e') b = wordEnd(v, i) + 1;
      else if (k === 'b') a = wordBack(v, i);
      else if (k === '$') b = le;
      else if (k === '0') a = ls;
      else return true;
      kill(a, Math.min(b, v.length));
      if (op === 'c') toInsert();
      return true;
    }
    if (op === 'g') {
      if (k === 'g') move(0);
      return true;
    }
    switch (k) {
      case 'h':
      case 'ArrowLeft':
        move(Math.max(ls, i - 1));
        return true;
      case 'l':
      case 'ArrowRight':
        move(Math.min(Math.max(ls, le - 1), i + 1));
        return true;
      case 'j':
      case 'ArrowDown':
      case 'k':
      case 'ArrowUp': {
        const down = k === 'j' || k === 'ArrowDown';
        if (down ? le >= v.length : ls === 0) {
          if (!recall(down ? 1 : -1, !down) && down && !input) onDownEmpty();
          return true;
        }
        const col = i - ls;
        if (down) {
          const ns = le + 1;
          move(Math.min(ns + col, lineEnd(v, ns)));
        } else {
          const ps = lineStart(v, ls - 1);
          move(Math.min(ps + col, ls - 1));
        }
        return true;
      }
      case '0':
      case 'Home':
        move(ls);
        return true;
      case '^':
        move(firstNonSpace(v, i));
        return true;
      case '$':
      case 'End':
        move(Math.max(ls, le - 1));
        return true;
      case 'w':
        move(nextWordStart(v, i));
        return true;
      case 'b':
        move(wordBack(v, i));
        return true;
      case 'e':
        move(wordEnd(v, i));
        return true;
      case 'G':
        move(v.length);
        return true;
      case 'x':
        kill(i, Math.min(i + 1, le));
        return true;
      case 'X':
        kill(Math.max(ls, i - 1), i);
        return true;
      case 'D':
        kill(i, le);
        return true;
      case 'C':
        kill(i, le);
        toInsert();
        return true;
      case 'i':
        toInsert();
        return true;
      case 'a':
        move(Math.min(i + 1, le));
        toInsert();
        return true;
      case 'I':
        move(firstNonSpace(v, i));
        toInsert();
        return true;
      case 'A':
        move(le);
        toInsert();
        return true;
      case 'o':
        splice(le, le, '\n');
        toInsert();
        return true;
      case 'O':
        splice(ls, ls, '\n');
        move(ls);
        toInsert();
        return true;
      case 'p':
        if (killed) splice(Math.min(i + 1, le), Math.min(i + 1, le), killed);
        return true;
      case 'P':
        if (killed) splice(i, i, killed);
        return true;
      case 'u':
        document.execCommand('undo');
        return true;
      case 'd':
      case 'c':
      case 'g':
        pendingOp.current = k;
        return true;
      case 'v':
      case 'V':
        vis.current = { anchor: i, head: i };
        setVimMode(k === 'v' ? 'visual' : 'visualLine');
        showVisual(k === 'V', i, i);
        return true;
      case 'Enter':
        submit();
        return true;
    }
    // Normal mode types nothing.
    return k.length === 1;
  };

  // ---- vim VISUAL / VISUAL LINE (the CLI's 'v' / 'V'): motions move the cursor end, operators act on the selection
  /** The selected range: characters from anchor to cursor inclusive, or whole lines (with their newline when there is one). */
  const visualRange = (line: boolean, a: number, h: number): [number, number] => {
    const v = el().value;
    const lo = Math.min(a, h);
    const hi = Math.max(a, h);
    if (!line) return [lo, Math.min(v.length, hi + 1)];
    return [lineStart(v, lo), lineEnd(v, hi)];
  };
  const showVisual = (line: boolean, a: number, h: number) => {
    const [x, y] = visualRange(line, a, h);
    el().setSelectionRange(x, Math.max(y, x + (el().value.length > x ? 1 : 0)), h < a ? 'backward' : 'forward');
  };
  const vimVisual = (ev: React.KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (ev.ctrlKey || ev.altKey || ev.metaKey) return false;
    const t = el();
    const v = t.value;
    const line = vimMode === 'visualLine';
    const { anchor, head: i } = vis.current;
    const ls = lineStart(v, i);
    const le = lineEnd(v, i);
    const k = ev.key;
    const op = pendingOp.current;
    pendingOp.current = '';
    const toNormal = (at: number) => {
      setVimMode('normal');
      move(Math.max(0, Math.min(at, v.length)));
    };
    const to = (h: number) => {
      vis.current = { anchor, head: Math.max(0, Math.min(h, v.length)) };
      showVisual(line, anchor, vis.current.head);
    };
    if (op === 'g') {
      if (k === 'g') to(0);
      return true;
    }
    const [a, b] = visualRange(line, anchor, i);
    // Linewise deletes take the line break too (the one after, or before on the last line).
    const lineSpan = (): [number, number] => (b < v.length ? [a, b + 1] : [Math.max(0, a - (a > 0 ? 1 : 0)), b]);
    switch (k) {
      case 'h':
      case 'ArrowLeft':
        to(Math.max(ls, i - 1));
        return true;
      case 'l':
      case 'ArrowRight':
        to(Math.min(Math.max(ls, le - 1), i + 1));
        return true;
      case 'j':
      case 'ArrowDown':
      case 'k':
      case 'ArrowUp': {
        const down = k === 'j' || k === 'ArrowDown';
        if (down ? le >= v.length : ls === 0) return true;
        const col = i - ls;
        if (down) {
          const ns = le + 1;
          to(Math.min(ns + col, lineEnd(v, ns)));
        } else {
          const ps = lineStart(v, ls - 1);
          to(Math.min(ps + col, ls - 1));
        }
        return true;
      }
      case '0':
      case 'Home':
        to(ls);
        return true;
      case '^':
        to(firstNonSpace(v, i));
        return true;
      case '$':
      case 'End':
        to(Math.max(ls, le - 1));
        return true;
      case 'w':
        to(nextWordStart(v, i));
        return true;
      case 'b':
        to(wordBack(v, i));
        return true;
      case 'e':
        to(wordEnd(v, i));
        return true;
      case 'G':
        to(Math.max(0, v.length - 1));
        return true;
      case 'g':
        pendingOp.current = 'g';
        return true;
      case 'o':
        vis.current = { anchor: i, head: anchor };
        showVisual(line, i, anchor);
        return true;
      case 'v':
      case 'V':
        if ((k === 'V') === line) toNormal(i);
        else {
          setVimMode(k === 'V' ? 'visualLine' : 'visual');
          showVisual(k === 'V', anchor, i);
        }
        return true;
      case 'd':
      case 'x':
      case 'X':
      case 'D': {
        const [x, y] = line || k === 'X' || k === 'D' ? (line ? lineSpan() : [lineStart(v, a), lineEnd(v, b - 1)]) : [a, b];
        kill(x, y);
        toNormal(x);
        return true;
      }
      case 'y':
      case 'Y':
        killed = line ? v.slice(a, b) + '\n' : v.slice(a, b);
        toNormal(a);
        return true;
      case 'c':
      case 's':
        kill(a, b);
        setVimMode('insert');
        move(a);
        return true;
      case '~':
      case 'u':
      case 'U': {
        const part = v.slice(a, b);
        const next = k === 'u' ? part.toLowerCase() : k === 'U' ? part.toUpperCase() : [...part].map((c) => (c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase())).join('');
        splice(a, b, next);
        toNormal(a);
        return true;
      }
      case 'p':
      case 'P': {
        const put = killed;
        if (!put) return true;
        killed = v.slice(a, b);
        splice(a, b, line ? put.replace(/\n$/, '') : put);
        toNormal(a);
        return true;
      }
      case 'J': {
        const end = line || lineEnd(v, b - 1) > lineEnd(v, a) ? lineEnd(v, b - 1) : lineEnd(v, lineEnd(v, a) + 1);
        const s0 = lineStart(v, a);
        splice(s0, end, v.slice(s0, end).replace(/\n\s*/g, ' '));
        toNormal(s0);
        return true;
      }
    }
    // Visual mode types nothing.
    return k.length === 1;
  };

  // ---- keys
  const onKeyDown = (ev: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (ev.nativeEvent.isComposing) return;
    // Held Enter: it may have gone down on something else (WaitingMark), whose press brought the keyboard here.
    if (ev.repeat && ev.key === 'Enter' && !ev.shiftKey && !ev.ctrlKey && !ev.altKey && !ev.metaKey && actionOf(ev, 'Chat') !== 'chat:newline') return ev.preventDefault();
    const t = ev.currentTarget;
    const v = t.value;
    const i = t.selectionStart;
    const collapsed = t.selectionStart === t.selectionEnd;
    const done = () => ev.preventDefault();

    // Alt+L: save what is typed for later (the box clears), or on an empty prompt open / fold the Later list.
    if (ev.altKey && !ev.ctrlKey && !ev.shiftKey && ev.key.toLowerCase() === 'l') {
      done();
      return v.trim() ? saveLater() : setLaterOpen((o) => !o);
    }
    if (slashKey(ev)) return;
    if (pop) {
      const a = actionOf(ev, 'Autocomplete');
      if (a === 'autocomplete:accept') return done(), accept(pop.items[pop.at]);
      if (a === 'autocomplete:dismiss') return done(), setPop(undefined);
      if (a === 'autocomplete:previous' || a === 'autocomplete:next') {
        done();
        const n = pop.items.length;
        return setPop({ ...pop, at: (pop.at + (a === 'autocomplete:next' ? 1 : n - 1)) % n });
      }
    }

    // Ctrl+X chords (with a selection Ctrl+X still cuts), ahead of the Chat bindings.
    if (chordAt.current && Date.now() - chordAt.current < 1500 && ev.ctrlKey && !ev.altKey && !['Control', 'Shift'].includes(ev.key)) {
      chordAt.current = 0;
      const k2 = keyOf(ev);
      if (k2 === 'ctrl+k') {
        ev.preventDefault();
        if (onKillAgents?.()) flash('All background agents stopped', 2000);
        return;
      }
      if (k2 === 'ctrl+s') return ev.preventDefault(), submit();
      if (k2 === 'ctrl+=' || k2 === 'ctrl+shift++' || k2 === 'ctrl+shift+=') return ev.preventDefault(), onEffortStep?.(1);
      if (k2 === 'ctrl+-') return ev.preventDefault(), onEffortStep?.(-1);
    }
    if (ev.ctrlKey && !ev.altKey && !ev.shiftKey && keyOf(ev) === 'ctrl+x' && collapsed) {
      ev.preventDefault();
      chordAt.current = Date.now();
      return;
    }
    const action = actionOf(ev, 'Chat');
    if (action === 'chat:cancel') {
      if (cancel(ev)) done();
      return;
    }
    if (vim && vimMode === 'normal' && vimNormal(ev)) return done();
    if (vim && (vimMode === 'visual' || vimMode === 'visualLine') && vimVisual(ev)) return done();

    switch (action) {
      case 'chat:submit':
        done();
        // A trailing backslash then Enter is a newline, as in the CLI.
        if (collapsed && v[i - 1] === '\\') return splice(i - 1, i, '\n');
        return submit();
      case 'chat:newline':
        // Ctrl J in an empty prompt keeps its app meaning (open the next waiting session).
        if (ev.ctrlKey && !v) return;
        done();
        ev.stopPropagation();
        return insert('\n');
      case 'chat:clearInput':
        done();
        return clearDraft();
      case 'chat:imagePaste':
        done();
        return void pasteImageFromClipboard();
      case 'chat:defaultToNewerModel':
        // As the CLI: only on an empty prompt, and only while its offer is drawn; otherwise the key does nothing here.
        if (input || !onNewerModel?.()) return;
        return done();
      case 'chat:externalEditor': {
        // The CLI hands the draft to $VISUAL / $EDITOR / notepad and takes it back when the editor closes.
        done();
        if (editingExternal) return;
        setEditingExternal(true);
        const draft = input;
        void window.quill.editInEditor(laneId, draft).then(
          (t) => {
            setEditingExternal(false);
            if (t !== null && t !== undefined) setInput(t.replace(/\r\n/g, '\n').replace(/\n$/, ''));
            setTimeout(() => inputRef.current?.focus(), 0);
          },
          () => setEditingExternal(false),
        );
        return;
      }
      case 'history:previous':
      case 'history:next': {
        const up = action === 'history:previous';
        if (up && !input && queued > 0 && onEditQueued) {
          onEditQueued();
          return done();
        }
        // Inside a multi-line draft the arrows move between lines first.
        if (up ? v.lastIndexOf('\n', i - 1) >= 0 : v.indexOf('\n', i) >= 0) {
          if (input && recallAt.current < 0) return;
        }
        // Up from the first line walks history even with a draft (kept: Down past the newest restores it).
        if (recall(up ? -1 : 1, up)) return done();
        if (!up && !input && onDownEmpty()) return done();
        return;
      }
    }

    const key = ev.key;
    const ctrl = ev.ctrlKey && !ev.altKey && !ev.metaKey && !ev.shiftKey;
    const alt = ev.altKey && !ev.ctrlKey && !ev.metaKey;

    // '!' at the start of an empty prompt: shell mode (the mark and border change).
    if (key === '!' && !v && !shellMode && !ev.ctrlKey && !ev.altKey) {
      done();
      setShellMode(true);
      return;
    }
    // '?' on an empty prompt: the shortcuts grid on / off (the CLI's '? for shortcuts').
    if (key === '?' && !v && !shellMode && !ev.ctrlKey && !ev.altKey) {
      done();
      onShortcuts?.();
      return;
    }
    if (key === 'Backspace' && !ev.ctrlKey && !ev.altKey && collapsed) {
      if (!v && shellMode) return done(), setShellMode(false);
      // A token goes in one press; an image's goes with its image.
      const m = v.slice(0, i).match(TOKEN_BEFORE);
      if (m) {
        done();
        const img = m[0].match(/^\[Image #(\d+)\]$/);
        if (img) slot.images.delete(Number(img[1]));
        splice(i - m[0].length, i, '');
        bump((x) => x + 1);
        return;
      }
    }
    // The grey suggestion: Tab (or Right) takes it.
    if (suggestion && !v && !shellMode && !ev.ctrlKey && !ev.altKey && !ev.shiftKey && (key === 'Tab' || key === 'ArrowRight')) {
      done();
      return replaceAll(suggestion);
    }
    // Ctrl C, like the CLI: one press clears a draft (Up brings it back), else interrupts what runs (a turn
    // or a '!' command). With a selection it copies.
    if (ctrl && keyOf(ev) === 'ctrl+c' && collapsed && (v || busy)) {
      done();
      ev.stopPropagation();
      return v ? clearDraft() : onInterrupt();
    }
    // On an empty prompt with nothing running, Ctrl+C twice closes the session, as the CLI exits.
    if (ctrl && keyOf(ev) === 'ctrl+c' && collapsed && !v && !busy && !window.getSelection()?.toString()) {
      done();
      ev.stopPropagation();
      const now = Date.now();
      if (now - ctrlCAt.current < 800) {
        ctrlCAt.current = 0;
        return onExit();
      }
      ctrlCAt.current = now;
      return flash('ctrl+c again to exit', 800);
    }
    // Ctrl+_ (or Ctrl+-): undo, as the CLI's.
    if (ev.ctrlKey && !ev.altKey && (key === '_' || (key === '-' && !ev.shiftKey))) {
      done();
      document.execCommand('undo');
      return;
    }
    // Ctrl+Enter sends now (Enter already steers a running turn).
    if (ctrl && key === 'Enter') return done(), submit();
    // Ctrl+Shift+Enter: 'After turn' (design 2-F): queued behind the running turn instead of steering it.
    if (ev.ctrlKey && ev.shiftKey && !ev.altKey && !ev.metaKey && key === 'Enter') {
      done();
      ev.stopPropagation();
      return submit(undefined, busy && !agentTarget ? { queue: true } : undefined);
    }
    // Shift+Up / Shift+Down: effort up / down.
    if (ev.shiftKey && !ev.ctrlKey && !ev.altKey && !ev.metaKey && (key === 'ArrowUp' || key === 'ArrowDown') && onEffortStep) {
      done();
      return onEffortStep(key === 'ArrowUp' ? 1 : -1);
    }

    // Readline keys.
    if (ctrl) {
      const ls = lineStart(v, i);
      const le = lineEnd(v, i);
      switch (keyOf(ev)) {
        case 'ctrl+r':
          if (shellMode) break;
          return done(), startSearch();
        case 'ctrl+a':
          return done(), move(ls);
        case 'ctrl+e':
          return done(), move(le);
        case 'ctrl+u':
          return done(), kill(i === ls && i > 0 ? i - 1 : ls, i);
        case 'ctrl+k':
          // Nothing after the caret to kill: the key goes on to App, which opens the command palette.
          if (i >= v.length) return;
          return done(), kill(i, i === le && le < v.length ? le + 1 : le);
        case 'ctrl+w':
          return done(), kill(spaceBack(v, i), i);
        case 'ctrl+y':
          done();
          if (killed) insert(killed);
          return;
        case 'ctrl+d': {
          done();
          // With text it deletes forward (readline); on an empty prompt twice closes the session, as the CLI exits.
          if (v) return void (collapsed && i < v.length && splice(i, i + 1, ''));
          const now = Date.now();
          if (now - ctrlDAt.current < 800) {
            ctrlDAt.current = 0;
            return onExit();
          }
          ctrlDAt.current = now;
          return flash('ctrl+d again to exit', 800);
        }
      }
    }
    if (alt) {
      switch (keyOf(ev)) {
        case 'alt+b':
          return done(), move(wordBack(v, i));
        case 'alt+f':
          return done(), move(wordFwd(v, i));
        case 'alt+d':
          return done(), kill(i, wordFwd(v, i));
        case 'alt+p':
          return done(), onModelPicker();
        case 'alt+e':
          // Grow the prompt into the composer, or fold it back (not Ctrl+E: that is readline's end of line).
          if (shellMode) break;
          done();
          return grown ? fold() : setGrow('open');
        case 'alt+t':
          if (!onThinking) break;
          return done(), onThinking();
        case 'alt+o':
          if (!onFast) break;
          return done(), onFast();
      }
    }
  };

  /** A chosen command's argument hint as grey text after the caret ('/review ' then '[pr-number]'), until you type one. */
  const ghost = useMemo(() => {
    const m = shellMode || slash ? null : /^\/(\S+) $/.exec(input);
    return m ? findCommand(commands, m[1])?.argumentHint : undefined;
  }, [input, shellMode, !!slash, commands]);
  // Tokens drawn behind the text (the textarea can't style parts of itself).
  const marked = useMemo(() => {
    if (ghost) return [input, <span key="ghost" className="qc-ghost">{ghost}</span>];
    if (!/\[(Image|Pasted text|\.\.\.Truncated text) #/.test(input) && !MENTION_RE.test(input)) return null;
    const out: React.ReactNode[] = [];
    let last = 0;
    const found = [...input.matchAll(TOKEN_ANY)].map((m) => ({ at: m.index!, text: m[0], cls: m[0].startsWith('[Image') ? 'qc-token qc-img' : 'qc-token qc-paste' }));
    for (const m of input.matchAll(new RegExp(MENTION_RE.source, 'g'))) {
      const at = m.index! + m[1].length;
      found.push({ at, text: m[0].slice(m[1].length), cls: 'qc-token qc-mention' });
    }
    for (const m of found.sort((a, b) => a.at - b.at)) {
      if (m.at < last) continue;
      out.push(input.slice(last, m.at));
      out.push(<mark key={m.at} className={m.cls}>{m.text}</mark>);
      last = m.at + m.text.length;
    }
    out.push(input.slice(last) + '​');
    return out;
  }, [input, ghost]);
  const thumbs = [...slot.images.entries()].filter(([n]) => input.includes(`[Image #${n}]`));

  const empty = !input.trim();
  // ---- Later: save the prompt without sending (Alt+L or the Later key); the tier above the card lists them.
  /** The text just saved, so its row flashes SAVED for a moment. */
  const saveLater = () => {
    const text = input.trim();
    if (!text) return;
    window.quill.laterAdd(laneId, text);
    setLaterFresh(text);
    setLaterOpen(true);
    setInput('');
    el().focus();
  };
  const [laterOpen, setLaterOpen] = useState(false);
  const [laterFresh, setLaterFresh] = useState<string>();
  useEffect(() => {
    if (!laterFresh) return;
    const h = setTimeout(() => setLaterFresh(undefined), 2500);
    return () => clearTimeout(h);
  }, [laterFresh]);
  const laterRef = useRef(later);
  laterRef.current = later;
  const onSubmitRef = useRef(onSubmit);
  onSubmitRef.current = onSubmit;
  const toggleLater = useCallback(() => setLaterOpen((o) => !o), []);
  /** Load: back into the box to edit (it stays saved until sent or removed). */
  const loadLater = useCallback((text: string) => {
    setInput(text);
    requestAnimationFrame(() => {
      const t = inputRef.current;
      if (t) (t.focus(), t.setSelectionRange(text.length, text.length));
    });
  }, []);
  /** Send: now, as Enter would (steering a running turn); a sent prompt leaves the list. */
  const sendLater = useCallback(
    (text: string) => {
      const it = laterRef.current.find((x) => x.text === text);
      onSubmitRef.current(text, []);
      if (it) window.quill.laterRemove(laneId, it.id);
    },
    [laneId],
  );
  /** Buttons keep the keyboard in the prompt. */
  const keep = (e: React.MouseEvent) => e.preventDefault();
  const steerable = busy && !agentTarget && !shellMode && !noSteer;
  const queues = useRef<HTMLDivElement>(null);
  const inQueue = queue?.length ?? 0;
  const wasInQueue = useRef(inQueue);
  useLayoutEffect(() => {
    if (inQueue > wasInQueue.current) arrive(queues.current!.lastElementChild!);
    wasInQueue.current = inQueue;
  }, [inQueue]);
  const queueNext = busy && !agentTarget && !shellMode && !!noSteer;
  const freshId = laterFresh && later[0]?.text === laterFresh ? later[0].id : undefined;
  const agentMode = engineModes(engine)?.[mode];
  const modeName = agentMode?.[0] ?? PC_MODE[mode] ?? mode;
  // Studio (theme id night): its working animation is the tuning dial on the top rule; the others keep the wave ring.

  // The active account's 5-hour reading always shows on the strip (2026-12-21); the rail head and hover cards only near the limit.
  const fiveLive = !!five && !(five.resetsAt && five.resetsAt * 1000 <= Date.now());
  return (
    <>
      <LaterTier laneId={laneId} items={later} open={laterOpen} fresh={freshId} onToggle={toggleLater} onLoad={loadLater} onSend={sendLater} />
      <div
        ref={shell}
        className={`composer pc-card${later.length ? ' pc-tiered' : ''}${shellMode ? ' qc-shell' : ''}${busy ? ' qc-busy pc-work' : ''}${vim && vimMode === 'normal' ? ' qc-vim-normal' : ''}${vim && (vimMode === 'visual' || vimMode === 'visualLine') ? ' qc-vim-visual' : ''}${grown ? ' qc-grown' : ''}${folded ? ' qc-folded' : ''}`}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) e.preventDefault();
        }}
        onDrop={(e) => {
          if (!e.dataTransfer.files.length) return;
          e.preventDefault();
          e.stopPropagation();
          dropRef.current?.(e.dataTransfer);
        }}
      >
        {!FIXED_LOOK && <TuningDial card={shell} on={busy && !shellMode} pulse={pulse} />}
        {!!queue?.length && <div className="pc-queues" ref={queues}>{queue.map((q, i) => i === wrapupAt ? (
          <div key={i} ref={i === queue.length - 1 ? intoView : undefined} className="pc-queue" title="First a handoff note, then the compaction">
            <Ico n="return" />
            <span className="pc-queue-text">Compact after this turn</span>
            <button className="pc-queue-btn" tabIndex={-1} title="Takes back the compaction only: the work goes on" onMouseDown={keep} onClick={onWrapupCancel}>Cancel</button>
          </div>
        ) : (
          <div key={i} ref={i === queue.length - 1 ? intoView : undefined} className="pc-queue" title="Up in an empty prompt takes every queued message back">
            <Ico n="return" />
            <span className="pc-queue-tag">Queued · after turn</span>
            <span className="pc-queue-text">{q}</span>
            <button className="pc-queue-btn" tabIndex={-1} onMouseDown={keep} onClick={() => onQueueEdit?.(i)}>Edit</button>
            <button className="pc-queue-btn" tabIndex={-1} onMouseDown={keep} onClick={() => onQueueRemove?.(i)}>Remove</button>
          </div>
        ))}</div>}
        {thumbs.length > 0 && (
          <div className="qc-thumbs">
            {thumbs.map(([n, img]) => (
              <span key={n} className="qc-thumb" title={`[Image #${n}] · Backspace after its token removes it`}>
                {img.thumb && <img src={img.thumb} alt="" />}
                <span>[Image #{n}]</span>
              </span>
            ))}
          </div>
        )}
        {slash && !paused && (
          <SlashMenu
            onClose={() => setSlash(undefined)}
            items={slash.items}
            at={slash.at}
            pinned={slash.pinned}
            recent={slash.recent}
            query={slash.browse?.trim() ?? input.slice(1).split(/\s/)[0]}
            onPick={(c) => (browsing ? takeBrowsed(c) : takeSlash(c, !c.argumentHint))}
            onPin={pinRow}
            browse={
              slash.browse === undefined
                ? undefined
                : {
                    query: slash.browse,
                    onQuery: (q) => showRows(q.trim(), q),
                    onKeyDown: (ev) => {
                      if (ev.nativeEvent.isComposing) return;
                      // Held Enter opened this from the Skills key: its repeats must not pick.
                      if (ev.repeat && ev.key === 'Enter') return ev.preventDefault();
                      slashKey(ev);
                    },
                    // Not at once: when the whole app loses the focus, the field keeps it.
                    onLeave: () => setTimeout(() => !document.activeElement?.closest('.sc-browse') && setSlash((cur) => (cur?.browse === undefined ? cur : undefined))),
                    onScrim: closeBrowse,
                  }
            }
          />
        )}
        {drag && <DropOverlay info={drag} name={sessionName} root={root} />}
        <div className="composer-row">
          {shellMode && <span className="prompt-mark" aria-hidden="true">!</span>}
          <div className="qc-field">
            {marked && (
              <div className="qc-backdrop" ref={backdrop} aria-hidden="true">
                {marked}
              </div>
            )}
            <textarea
              ref={inputRef}
              rows={1}
              value={input}
              aria-label={shellMode ? 'Shell command' : 'Prompt'}
              role={slash && !browsing ? 'combobox' : undefined}
              aria-expanded={slash && !browsing ? true : undefined}
              aria-controls={slash && !browsing ? 'sc-list' : undefined}
              aria-activedescendant={slash && !browsing && slash.items[slash.at] ? slashRowId(slash.at) : undefined}
              placeholder={editingExternal ? 'Save and close editor to continue...' : !input && agentTarget ? `Message @${[...agentTarget].length > 20 ? `${[...agentTarget].slice(0, 19).join('')}\u2026` : agentTarget}\u2026` : !input && !shellMode && (!busy || queued > 0 || suggestion === 'Press up to edit queued messages') ? suggestion ?? placeholder : undefined}
              spellCheck={false}
              onChange={(ev) => {
                recallAt.current = -1;
                if (grow === 'folded') setGrow('auto');
                setInput(ev.target.value);
                refreshPop(ev.target.value, ev.target.selectionStart);
                refreshSlash(ev.target.value, ev.target.selectionStart);
              }}
              onScroll={(ev) => {
                if (backdrop.current) backdrop.current.scrollTop = ev.currentTarget.scrollTop;
              }}
              onClick={() => {
                if (folded) return setGrow('auto');
                expandAtCaret();
              }}
              onBlur={() =>
                setTimeout(() => {
                  if (document.activeElement === inputRef.current) return;
                  setPop(undefined);
                  setSlash((cur) => (cur?.browse === undefined ? undefined : cur));
                }, 120)
              }
              onPaste={onPaste}
              onKeyDown={onKeyDown}
            />
          </div>
          {folded && (
            <button className="qc-more" tabIndex={-1} title="Click or Alt+E to open the draft" onMouseDown={(e) => e.preventDefault()} onClick={() => (setGrow('auto'), el().focus())}>
              +{lineCount - 1} lines
            </button>
          )}
          {/* Prompt keys, design A1: an instrument panel of dark engraved keys, all shown (no hover slide-out): LATER
              (Alt+L, dim until there is text), AFTER (after the turn, Ctrl+Shift+Enter) and STOP (Esc) while Claude
              works, then a dark labelled Send / Steer key that brightens once there is something to send. */}
          <span className="pc-act pk">
            <span className="pk-more">
              {!shellMode && !agentTarget && (
                <button className="pk-k" tabIndex={-1} disabled={empty} title="Save for later in this session, without sending (Alt+L)" onMouseDown={keep} onClick={saveLater}>
                  <Ico n="stash" />
                  <span className="pk-g">Later</span>
                </button>
              )}
              {steerable && (
                <button className="pk-k" tabIndex={-1} disabled={empty} title="Send when the turn ends (Ctrl+Shift+Enter)" onMouseDown={keep} onClick={() => submit(undefined, { queue: true })}>
                  <Ico n="return" />
                  <span className="pk-g">After</span>
                </button>
              )}
              {busy && (
                <button className="pk-k pk-stop" tabIndex={-1} aria-label="Interrupt (Esc)" title="Interrupt (Esc)" onMouseDown={keep} onClick={onInterrupt}>
                  <Ico n="stop" />
                  <span className="pk-g">Stop</span>
                </button>
              )}
            </span>
            {steerable ? (
              <button className={`pk-lit${empty ? '' : ' on'}`} tabIndex={-1} disabled={empty} title="Steer: reaches Claude at its next tool step (Enter, Ctrl+Enter)" onMouseDown={keep} onClick={() => submit()}>
                Steer
              </button>
            ) : queueNext ? (
              <button className={`pk-lit${empty ? '' : ' on'}`} tabIndex={-1} disabled={empty} title="Goes when this turn ends: this agent cannot take a message mid-turn (Enter)" onMouseDown={keep} onClick={() => submit(undefined, { queue: true })}>
                Queue next
              </button>
            ) : (
              <button className={`pk-lit pk-send${empty ? '' : ' on'}`} tabIndex={-1} disabled={empty} aria-label="Send (Enter)" title="Send (Enter)" onMouseDown={keep} onClick={() => submit()}>
                <Ico n="send" /> Send
              </button>
            )}
          </span>
        </div>
      </div>
      {/* The instrument strip (prompt design B): docked under the card, a labelled readout cell each for mode,
          model, account, agents and context, then attach. The card itself holds only the text and its keys. */}
      <div className={`pc-strip${busy ? ' pc-work' : ''}${shellMode ? ' qc-shell' : ''}`}>
        {account && (
          // The account cell (design F11, 2026-11-27): first in the strip, its LED and name lit in the account's colour,
          // then that account's 5-hour meter and %, so the limit plainly belongs to it (ADR 0002 amendment).
          <span
            className={`pc-cell pc-acct pc-acct-lit${colorStops(accountColor).length > 1 ? ' acct-grad' : ''}`}
            style={
              accountColor
                ? ({
                    '--acct': colorSolid(accountColor),
                    ...(colorStops(accountColor).length > 1 ? { '--acct-grad': colorCss(accountColor, 90) } : {}),
                  } as React.CSSProperties)
                : undefined
            }
            title={fiveLive && five!.resetsAt ? `5-hour limit ${Math.round(five!.pct)}%, resets ${new Date(five!.resetsAt * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : undefined}
            onMouseDown={keep}
            onClick={(e) => {
              // The whole cell opens the account menu (its button is the name).
              const b = e.currentTarget.querySelector<HTMLButtonElement>('.chip-select');
              if (b && !b.contains(e.target as Node)) b.click();
            }}
          >
            <AccountMark kind={accountKind} color={accountColor} size={11} />
            {account}
            {fiveLive && (
              <>
                <Ladder pct={five!.pct} n={10} />
                <span className={`pc-acct-pct${meterTone(five!.pct)}`}>{Math.round(five!.pct)}%</span>
                {five!.resetsAt ? <span className="pc-acct-left">{leftOf(five!.resetsAt)}</span> : null}
              </>
            )}
            <span className="pc-acct-caret" aria-hidden="true">{'▾'}</span>
          </span>
        )}
        <button className={`pc-cell pc-mode mode-${mode}`} tabIndex={-1} aria-label={`Permission mode: ${modeName}. Shift+Tab cycles`} title={agentMode ? `${agentMode[1]} (Shift+Tab in the prompt cycles)` : 'Permission mode (Shift+Tab in the prompt cycles)'} onMouseDown={keep} onClick={onCycleMode}>
          <span className="pc-lamp" aria-hidden="true" />
          <span className="hf-label">Mode</span>
          <span className="pc-v">{modeName}</span>
        </button>
        {modelText && (
          <button className="pc-cell pc-model" tabIndex={-1} title="Model and effort (Alt+P; Shift+Up / Down steps effort)" onMouseDown={keep} onClick={onModelPicker}>
            <span className="hf-label">Model</span>
            <span className="pc-v pc-model-text">{modelText}</span>
            {effortText && <span className="pc-eff">{effortText}</span>}
            {fast && <span className="pc-eff">fast</span>}
          </button>
        )}
        {agents > 0 && (
          <button className="pc-cell pc-agents" tabIndex={-1} title="Running agents (Down from an empty prompt)" onMouseDown={keep} onClick={onAgents}>
            <span className="hf-label">Agents</span>
            <span className="pc-v">{agents}</span>
          </button>
        )}
        <span className="pc-grow" />
        {fiveLive && !account && (
          <span className={`pc-cell pc-five${meterTone(five.pct)}`} title={five.resetsAt ? `5-hour limit ${Math.round(five.pct)}%, resets ${new Date(five.resetsAt * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : `5-hour limit ${Math.round(five.pct)}%`}>
            <span className="hf-label">5h</span>
            <Ladder pct={five.pct} n={6} />
            <Vfd className="pc-num" text={`${Math.round(five.pct)}%`} />
            {five.resetsAt ? <Ro className="pc-left" text={leftOf(five.resetsAt)} /> : null}
          </span>
        )}
        {ctxPct > 0 && (
          <button className={`pc-cell pc-ctx${meterTone(ctxPct, 'context')}`} tabIndex={-1} aria-label={`Context ${ctxPct}% used`} title={ctxTip ? `${ctxTip} · what fills it` : 'What fills the context'} onMouseDown={keep} onClick={(e) => onContext?.(e.currentTarget)}>
            <span className="hf-label">Ctx</span>
            <Ladder pct={ctxPct} n={10} />
            <Vfd className="pc-num" text={`${ctxPct}%`} />
          </button>
        )}
        <button className="pc-cell pc-ib" tabIndex={-1} aria-label="Attach file or image" title="Attach a file or image (or drop / paste one)" onMouseDown={keep} onClick={() => fileIn.current?.click()}>
          <Ico n="attach" />
        </button>
        <button className="pc-cell pc-ib" tabIndex={-1} aria-label="Snip screen (Ctrl+Shift+X)" title="Capture a screen snip (Ctrl+Shift+X)" onMouseDown={keep} onClick={() => window.dispatchEvent(new CustomEvent<string>(SNIP_ASK_EVENT, { detail: laneId }))}>
          <Ico n="snip" />
        </button>
        <input
          ref={fileIn}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = '';
            if (files.length) addFiles(files);
            el().focus();
          }}
        />
      </div>
      {search && (
        <div className="qc-search">
          <span className="dim">{search.failed ? 'no matching prompt:' : 'search prompts:'}</span>
          <input
            ref={searchRef}
            value={search.q}
            aria-label="Search prompt history"
            spellCheck={false}
            onChange={(e) => onSearchChange(e.target.value)}
            onKeyDown={onSearchKey}
            onBlur={() => setTimeout(() => searchRef.current && document.activeElement !== searchRef.current && endSearch(), 0)}
          />
        </div>
      )}
      {pop && (
        // Studio (design F1, 2026-11-27): the / menu's ruled list. The typed query lit at the top with the count,
        // FILES and FOLDERS as printed labels, each row an icon, the name with the matched letters lit, its folder dim.
        <div className="qc-pop st-at" role="listbox" aria-label="Files">
          <div className="st-at-q" aria-hidden="true">
            <span className="st-at-sym">@</span>
            <span className="st-at-typed">{pop.q}</span>
            <span className="st-at-n">{pop.items.length} {pop.items.length === 1 ? 'match' : 'matches'}</span>
          </div>
          {(['sessions', 'files', 'folders'] as const).map((g) => {
            const rows = pop.items
              .map((p, n) => ({ p, n }))
              .filter(({ p }) => (g === 'sessions' ? p.startsWith('session:') : !p.startsWith('session:') && (g === 'folders') === /[\\/]$/.test(p)));
            if (!rows.length) return null;
            return (
              <React.Fragment key={g}>
                <div className="st-at-g" aria-hidden="true">{g}</div>
                {rows.map(({ p, n }) => {
                  if (g === 'sessions')
                    return (
                      <button
                        key={p}
                        ref={n === pop.at ? intoView : undefined}
                        role="option"
                        aria-selected={n === pop.at}
                        tabIndex={-1}
                        className={`qc-pop-row st-at-row${n === pop.at ? ' qc-sel' : ''}`}
                        onMouseDown={(e) => {
                          e.preventDefault();
                          accept(p);
                        }}
                      >
                        <Ico n="chat" />
                        <span className="st-at-name">{litMatch(p.slice(8), pop.q)}</span>
                        <span className="st-at-dir">ask it</span>
                      </button>
                    );
                  const clean = p.replace(/[\\/]+$/, '');
                  const cut = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'));
                  const base = clean.slice(cut + 1) + (g === 'folders' ? '/' : '');
                  const dir = cut >= 0 ? clean.slice(0, cut) : '';
                  return (
                    <button
                      key={p}
                      ref={n === pop.at ? intoView : undefined}
                      role="option"
                      aria-selected={n === pop.at}
                      tabIndex={-1}
                      className={`qc-pop-row st-at-row${n === pop.at ? ' qc-sel' : ''}`}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        accept(p);
                      }}
                    >
                      <Ico n={g === 'folders' ? 'folder' : 'file'} />
                      <span className="st-at-name">{litMatch(base, pop.q)}</span>
                      <span className="st-at-dir">{dir}</span>
                    </button>
                  );
                })}
              </React.Fragment>
            );
          })}
          <div className="st-at-foot" aria-hidden="true">
            <kbd>↑↓</kbd> move <kbd>Tab</kbd> insert <kbd>Enter</kbd> insert <kbd>Esc</kbd> close
          </div>
        </div>
      )}
    </>
  );
});
