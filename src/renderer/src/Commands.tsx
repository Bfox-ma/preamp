import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { WireState } from '../../main/index';
import type { SlashCommand } from '../../core/session';
import { APP_NAME } from '../../core/app';
import { codeBlocks, copiedText, type SettingsTab } from './Dialogs';
import { Ico } from './icons';
import { byGroup, groupHeads } from './commandGroups';
import { sourceOf } from '../../core/commandsource';
import { modalOpen } from './common';
import { leave } from './instant';

/*
 * Slash commands like terminal Claude Code: the '/' menu under the prompt (Claude Code's own list from
 * supportedCommands, merged with the commands Preamp runs itself), the terminal-only commands Preamp
 * handles locally (never sent to the model) and the /model picker (also Alt+P). The other dialogs commands
 * open (/status, /help, /permissions, /resume...) are in Dialogs.tsx.
 */

export type Cmd = {
  name: string;
  description: string;
  argumentHint?: string;
  aliases?: string[];
  local?: boolean;
  builtin?: boolean;
  /** Where it comes from, for the '/' sheet's label: built-in, user, project, plugin, MCP, skill, workflow, managed or APP_NAME. */
  source?: string;
  /** The description without the source Claude Code appends to it (' (project)', '(Plugin) ...'), which the label shows. */
  blurb?: string;
};

/** Commands Preamp runs itself (the CLI's terminal dialogs), in the CLI's words. */
const LOCAL: Cmd[] = [
  { name: 'add-dir', description: 'Add a new working directory', argumentHint: '<path>' },
  { name: 'btw', description: 'Ask a quick side question without interrupting the main conversation', argumentHint: '[question]' },
  { name: 'race', description: 'Give two agents the same prompt, each in its own worktree, side by side; merge the one you like', argumentHint: '<claude|codex|agy> <claude|codex|agy> <prompt>' },
  { name: 'ask', description: 'Ask Codex, Antigravity or Claude a question about this folder: it reads the code (read-only) and answers over the prompt', argumentHint: '<codex|agy|claude> <question>' },
  { name: 'second-opinion', description: 'Another agent (Codex, Antigravity or Claude) reviews the uncommitted changes, read-only', argumentHint: '[codex|antigravity|claude] [base <branch>|commit <sha>|what to look for]' },
  { name: 'codex-review', description: 'Get a second opinion: Codex (GPT) reviews the uncommitted changes, read-only', argumentHint: '[base <branch>|commit <sha>|what to look for]' },
  { name: 'clear', description: 'Start a new session with empty context; previous session stays on disk (resumable with /resume)', argumentHint: '[name]', aliases: ['reset', 'new'] },
  { name: 'config', description: 'Open settings', argumentHint: '[key=value]' },
  { name: 'context', description: 'Visualize current context usage as a colored grid', argumentHint: '[all]' },
  { name: 'copy', description: "Copy Claude's last response to clipboard (or /copy N for the Nth-latest)", argumentHint: '[N]' },
  { name: 'diff', description: 'View uncommitted changes and per-turn diffs' },
  { name: 'effort', description: 'Set effort level for model usage', argumentHint: '[low|medium|high|xhigh|max|auto]' },
  { name: 'exit', description: 'Exit the REPL', aliases: ['quit'] },
  { name: 'export', description: 'Export the current conversation to a file or clipboard', argumentHint: '[filename]' },
  { name: 'fast', description: 'Toggle fast mode', argumentHint: '[on|off]' },
  { name: 'help', description: 'Show help and available commands' },
  { name: 'login', description: 'Sign in with your Anthropic account' },
  { name: 'logout', description: 'Sign out from your Anthropic account' },
  { name: 'mcp', description: 'Manage MCP servers', argumentHint: '[reconnect|enable|disable [<server>|all]]' },
  { name: 'hooks', description: 'View hook configurations for tool events' },
  { name: 'memory', description: 'Edit CLAUDE.md files and memory settings' },
  { name: 'model', description: 'Set the AI model for Claude Code', argumentHint: '[model]' },
  { name: 'permissions', description: 'Manage allow and deny tool permission rules', aliases: ['allowed-tools'] },
  { name: 'plan', description: 'Enable plan mode or view the current session plan', argumentHint: '[open|<description>]' },
  { name: 'rename', description: 'Rename the current conversation', argumentHint: '[name]', aliases: ['name'] },
  { name: 'resume', description: 'Resume a previous conversation', argumentHint: '[conversation id or search term]', aliases: ['continue'] },
  { name: 'rewind', description: 'Restore the code and/or conversation to a previous point', aliases: ['checkpoint', 'undo'] },
  { name: 'status', description: 'Show Claude Code status including version, model, account, API connectivity, and tool statuses' },
  { name: 'tasks', description: 'View and manage everything running in the background', aliases: ['bashes'] },
  { name: 'usage', description: 'Show session cost, plan usage, and activity stats', aliases: ['cost', 'stats'] },
  { name: 'vim', description: 'Toggle between Vim and Normal editing modes' },
  { name: 'council', description: 'Have the Council (Claude, Codex, Antigravity) debate a plan read-only; Claude turns the verdict into a plan', argumentHint: '[what to plan]' },
  { name: 'walkthrough', description: 'Walk through the changes Claude made in this session in the code panel (review: the current diff as a code review)', argumentHint: '[review]' },
].map((c) => {
  const own = c.name === 'walkthrough' || c.name === 'council' || c.name === 'codex-review' || c.name === 'second-opinion' || c.name === 'ask' || c.name === 'race'; // the app's, not the CLI's
  return { ...c, local: true, builtin: !own, source: own ? APP_NAME : 'built-in' };
});

type Other = 'codex' | 'antigravity';
/** The app's commands that work on Claude Code only: other sessions leave them out of the / menu and say so when typed. */
const CLAUDE_ONLY = new Set(['permissions', 'fast', 'login', 'logout', 'codex-review']);
/** Antigravity cannot be given more folders; Codex can. */
const notOn = (engine: Other, name: string) => CLAUDE_ONLY.has(name) || (name === 'add-dir' && engine === 'antigravity');
/** What a command does there, where it differs from Claude Code. */
const wordsOn = (engine: Other, c: Cmd): Cmd =>
  c.name === 'memory'
    ? { ...c, description: `Edit the instruction files ${engine === 'codex' ? 'Codex reads (AGENTS.md)' : 'Antigravity reads (GEMINI.md, AGENTS.md)'}` }
    : c.name === 'mcp'
      ? { ...c, description: 'List the MCP servers in its config files', argumentHint: undefined }
      : c.name === 'model' || c.name === 'status'
        ? { ...c, description: c.description.replace('Claude Code', engine === 'codex' ? 'Codex' : 'Antigravity') }
        : c;

/** In a Codex or Antigravity session the agent's own command wins a name both have (Antigravity's /plan and /usage),
 *  except these, which are how the app itself works. */
const APP_FIRST = new Set(['model', 'clear', 'resume', 'rename', 'exit', 'help', 'copy', 'export', 'diff', 'config', 'walkthrough', 'council', 'btw', 'rewind', 'effort', 'fast', 'context', 'status', 'vim', 'add-dir', 'mcp', 'memory', 'login', 'logout', 'codex-review', 'second-opinion', 'ask', 'race']);
/** Claude Code's skills and commands the app runs on another agent (src/core/playbooks.ts) do not count as its own. */
const agentHas = (sdk: SlashCommand[] | undefined, name: string) => !!sdk?.some((c) => c.name.replace(/^\//, '') === name && !/ \(shared\)$/.test(c.description));

/** Claude Code built-ins that need a terminal; Preamp has no version of them yet. */
const TERMINAL_ONLY = new Set([
  'theme', 'terminal-setup', 'statusline', 'ide', 'doctor', 'bug', 'feedback', 'upgrade', 'install-github-app', 'install-slack-app',
  'keybindings', 'privacy-settings', 'release-notes', 'agents', 'plugin', 'plugins', 'sandbox',
  'output-style', 'remote-control', 'mobile', 'chrome', 'stickers', 'rate-limit-options', 'extra-usage', 'cd', 'auto-mode-setup',
]);

/** The '/' menu's list: Preamp's own commands win over Claude Code's of the same name. */
export function mergeCommands(sdk: SlashCommand[], engine?: Other): Cmd[] {
  const out = new Map<string, Cmd>();
  for (const c of LOCAL) if (!(engine && (notOn(engine, c.name) || (!APP_FIRST.has(c.name) && agentHas(sdk, c.name))))) out.set(c.name, engine ? wordsOn(engine, c) : c);
  for (const c of sdk) {
    const name = c.name.replace(/^\//, '');
    if (!name || out.has(name) || LOCAL.some((l) => l.aliases?.includes(name))) continue;
    out.set(name, { name, description: c.description, argumentHint: c.argumentHint || undefined, aliases: c.aliases, builtin: c.builtin, ...sourceOf(c, engine) });
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------- recent commands, per session

const RECENT_KEY = 'quill.recentCommands';
const RECENT_MAX = 3;
let recentStore: Record<string, string[]> | undefined;
const recentAll = (): Record<string, string[]> => {
  if (recentStore) return recentStore;
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '{}') as unknown;
    recentStore = v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, string[]>) : {};
  } catch {
    recentStore = {};
  }
  return recentStore;
};
/** The commands run in this session, newest first (at most 3). */
export const recentCommands = (laneId: string): string[] => (Array.isArray(recentAll()[laneId]) ? recentAll()[laneId] : []);
/** A command was run in this session: it goes to the top of the sheet's Recent group. */
export function noteCommand(laneId: string, name: string) {
  const all = recentAll();
  all[laneId] = [name, ...recentCommands(laneId).filter((n) => n !== name)].slice(0, RECENT_MAX);
  // Keep the last 40 sessions' lists (insertion order: a session that ran a command moves to the end).
  const keep = Object.keys(all).filter((k) => k !== laneId).slice(-39);
  recentStore = Object.fromEntries([...keep.map((k) => [k, all[k]] as const), [laneId, all[laneId]] as const]);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(recentStore));
  } catch {
    /* per-machine convenience only */
  }
}
// ---------------------------------------------------------------- pinned commands, per machine (app state the CLI lacks)

const PIN_KEY = 'quill.pinnedCommands';
let pinStore: string[] | undefined;
/** Pinned command names, in the order they were pinned (every session; a per-machine convenience). */
export const pinnedCommands = (): string[] => {
  if (pinStore) return pinStore;
  try {
    const v = JSON.parse(localStorage.getItem(PIN_KEY) ?? '[]') as unknown;
    pinStore = Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    pinStore = [];
  }
  return pinStore;
};
/** Pin or unpin a command (Ctrl+Shift+P on the sheet's picked row, or its pin button). True when it is now pinned. */
export function togglePin(name: string): boolean {
  const had = pinnedCommands().includes(name);
  pinStore = had ? pinnedCommands().filter((n) => n !== name) : [...pinnedCommands(), name];
  try {
    localStorage.setItem(PIN_KEY, JSON.stringify(pinStore));
  } catch {
    /* per-machine convenience only */
  }
  return !had;
}

/** The command a typed '/name' runs (by name or alias), if any. */
export const findCommand = (list: Cmd[], name: string): Cmd | undefined => list.find((c) => c.name === name) ?? list.find((c) => c.aliases?.includes(name));

/**
 * The '/' sheet's rows: pinned commands that match what is typed, then this session's recent ones, then every
 * other match in the CLI's order, or by group with nothing typed. The first row is picked, unless a name or alias was typed in full
 * (`exact`). With nothing typed only a pinned or recent one is (else -1): '/' and Enter must not run whatever a group opens with.
 */
export function slashRows(list: Cmd[], typed: string, recent: string[], pinned: string[] = []): { items: Cmd[]; pinned: number; recent: number; at: number; exact: boolean } {
  const matches = matchCommands(list, typed);
  const pick = (names: string[], skip: Cmd[]) => names.map((n) => findCommand(list, n)).filter((c, i, a): c is Cmd => !!c && a.indexOf(c) === i && matches.includes(c) && !skip.includes(c));
  const pins = pick(pinned, []);
  const top = pick(recent, pins);
  const q = squash(typed);
  const rest = matches.filter((c) => !pins.includes(c) && !top.includes(c));
  const items = [...pins, ...top, ...(q ? rest : byGroup(rest))];
  const exact = q ? items.findIndex((c) => squash(c.name) === q || (c.aliases ?? []).some((a) => squash(a) === q)) : -1;
  return { items, pinned: pins.length, recent: top.length, at: q || pins.length + top.length ? Math.max(0, exact) : -1, exact: exact >= 0 };
}

/** How the CLI matches: ':' '-' '_' don't count, names before aliases before words in the description. */
const squash = (t: string) => t.toLowerCase().replace(/[:\-_\s]/g, '');
export function matchCommands(list: Cmd[], typed: string): Cmd[] {
  const q = squash(typed);
  if (!q) return list;
  const ranked: [number, Cmd][] = [];
  for (const c of list) {
    const n = squash(c.name);
    const tail = squash(c.name.split(':').pop() ?? '');
    const al = (c.aliases ?? []).map(squash);
    let r = -1;
    if (n === q || al.includes(q)) r = 0;
    else if (n.startsWith(q)) r = 1;
    else if (tail.startsWith(q) || al.some((a) => a.startsWith(q))) r = 2;
    else if (n.includes(q)) r = 3;
    else if (q.length >= 3 && c.description.toLowerCase().includes(typed.toLowerCase())) r = 4;
    if (r >= 0) ranked.push([r * 1000 + c.name.length, c]);
  }
  return ranked.sort((a, b) => a[0] - b[0] || a[1].name.localeCompare(b[1].name)).map((x) => x[1]);
}

/** The typed letters inside a command name, bold (in order, as the CLI marks a match). */
function marked(name: string, q: string): React.ReactNode {
  if (!q) return name;
  const out: React.ReactNode[] = [];
  let j = 0;
  const lq = q.toLowerCase();
  for (let i = 0; i < name.length; i++) {
    if (j < lq.length && name[i].toLowerCase() === lq[j]) {
      out.push(<b key={i}>{name[i]}</b>);
      j++;
    } else out.push(name[i]);
  }
  return j === lq.length ? out : name;
}

/** The pin mark on a sheet row (design 2-A): always shown on pinned rows, on hover for the rest. */
const PinIcon = () => <Ico n="pin" />;

/** Kept free above: Windows draws its caption buttons over the page. */
const SHEET_TOP = 40;
const SHEET_EDGE = 12;
const SHEET_GAP = 8;
/** Above the prompt, unless less than this fits there and more fits below. */
const SHEET_ROOM = 240;
/** A narrower prompt card leaves no room for the descriptions: the menu then reaches over the next window. */
const SHEET_WIDE = 480;

/**
 * Keeps the sheet inside the app window: the menu beside its prompt card, browsing in the middle of the windows over a
 * scrim. In the top layer (popover): `.pane` clips, and a short window has no room for it.
 */
function useSheetPlace(box: React.RefObject<HTMLDivElement | null>, scrim: React.RefObject<HTMLDivElement | null>, browse: boolean) {
  useLayoutEffect(() => {
    const el = box.current!;
    const card = el.parentElement!;
    const space = card.closest('.pnx-grid') ?? document.body;
    const put = (x: HTMLElement, left: number, width: number, top: string, bottom: string, height: string, most = 'none') =>
      Object.assign(x.style, { left: `${left}px`, width: `${width}px`, top, bottom, height, maxHeight: most });
    const place = () => {
      const { innerWidth: vw, innerHeight: vh } = window;
      if (browse) {
        const s = space.getBoundingClientRect();
        const width = Math.min(760, s.width - 2 * SHEET_EDGE);
        const height = Math.min(600, vh * 0.75);
        put(scrim.current!, s.left, s.width, `${s.top}px`, 'auto', `${s.height}px`);
        put(el, s.left + (s.width - width) / 2, width, `${Math.max(SHEET_TOP, s.top + (s.height - height) / 2)}px`, 'auto', `${height}px`);
      } else {
        const r = card.getBoundingClientRect();
        const width = Math.min(vw - 2 * SHEET_EDGE, Math.max(SHEET_WIDE, r.width));
        const above = r.top - SHEET_GAP - SHEET_TOP;
        const below = vh - SHEET_EDGE - r.bottom - SHEET_GAP;
        const up = above >= SHEET_ROOM || above >= below;
        const most = Math.min(up ? above : below, Math.max(SHEET_ROOM, vh * 0.55));
        put(el, Math.max(SHEET_EDGE, Math.min(r.left, vw - SHEET_EDGE - width)), width, up ? 'auto' : `${r.bottom + SHEET_GAP}px`, up ? `${vh - r.top + SHEET_GAP}px` : 'auto', 'auto', `${most}px`);
      }
    };
    scrim.current?.showPopover(); // first: the later one is on top
    el.showPopover();
    place();
    let raf = 0;
    const later = () => {
      raf ||= requestAnimationFrame(() => {
        raf = 0;
        place();
        el.querySelector('.sc-sel')?.scrollIntoView({ block: 'nearest' });
      });
    };
    const scrolled = (e: Event) => (e.target as Node).contains(card) && later();
    // The dock rises when its window gets the focus, and the card grows with the draft and the queue.
    const ro = new ResizeObserver(later);
    for (const x of [card, card.closest('.dock-fold'), card.closest('.pane'), space]) if (x) ro.observe(x);
    window.addEventListener('resize', later);
    document.addEventListener('scroll', scrolled, true);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener('resize', later);
      document.removeEventListener('scroll', scrolled, true);
    };
  }, [browse]);
}

/** A modal opens under the top layer: the sheet has to go before the next press or key. */
function useNoModal(onClose: () => void) {
  const close = useRef(onClose);
  close.current = onClose;
  useLayoutEffect(() => {
    const seen = new MutationObserver(() => modalOpen() && flushSync(() => close.current())); // unflushed, the sheet stays for a frame or more
    seen.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-modal'] });
    return () => seen.disconnect();
  }, []);
}

/** What browsing adds to the sheet: its own search field, which has the keyboard. */
export type Browse = { query: string; onQuery: (q: string) => void; onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => void; onLeave: () => void; onScrim: () => void };

/** The row `aria-activedescendant` names; one sheet is open at a time. */
export const slashRowId = (n: number) => `sc-row-${n}`;

/**
 * The '/' menu as a sheet floating by the prompt (design D, with 2-A's Pinned group): pinned commands, then this
 * session's recent ones, then the rest by where they come from (`commandGroups.ts`), or the matches ranked once
 * something is typed. Keys stay the CLI's (Up / Down, Tab completes, Enter runs, Esc closes) plus Ctrl+Shift+P to pin,
 * and live in Composer. at -1: no row is picked. `browse`: the Skills key's form (ADR 0050).
 */
export function SlashMenu({ items, at, onPick, onPin, onClose, query = '', pinned = 0, recent = 0, browse }: { items: Cmd[]; at: number; onPick: (c: Cmd) => void; onPin?: (c: Cmd) => void; onClose: () => void; query?: string; pinned?: number; recent?: number; browse?: Browse }) {
  const box = useRef<HTMLDivElement>(null);
  const scrim = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const find = useRef<HTMLInputElement>(null);
  useSheetPlace(box, scrim, !!browse);
  useNoModal(onClose);
  useLayoutEffect(() => {
    if (!browse) return;
    const [dim, el] = [scrim.current!, box.current!];
    // Not for a dialog: the copies would be over it, in the top layer.
    return () => void (modalOpen() || (leave(dim, '--quick-t'), leave(el, '--quick-t', 0.98)));
  }, [!!browse]);
  useLayoutEffect(() => {
    // The first row brings its heading along.
    if (at <= 0) list.current!.scrollTop = 0;
    else list.current!.querySelector('.sc-sel')?.scrollIntoView({ block: 'nearest' });
  }, [items, at]);
  useLayoutEffect(() => find.current?.focus({ preventScroll: true }), [!!browse]);
  const groups = useMemo(() => {
    const top = pinned + recent;
    const heads = query ? [] : groupHeads(items.slice(top));
    const out: { head?: string; rows: number[] }[] = [];
    items.forEach((_, n) => {
      const head = n < top ? (n === pinned ? 'Recent' : n === 0 ? 'Pinned' : undefined) : heads[n - top];
      if (head || n === 0 || n === top) out.push({ head, rows: [] });
      out[out.length - 1].rows.push(n);
    });
    return out;
  }, [items, query, pinned, recent]);
  const width = Math.min(34, Math.max(0, ...items.map((c) => c.name.length + 1 + (c.argumentHint ? c.argumentHint.length + 1 : 0))));
  const row = (n: number) => {
    const c = items[n];
    const says = c.blurb ?? c.description;
    const name = (
      <span className="sc-name" style={browse ? undefined : { width: `${width + 2}ch` }}>
        /{marked(c.name, query)}
        {c.argumentHint && <span className="sc-arg"> {c.argumentHint}</span>}
      </span>
    );
    return (
      <button
        key={c.name}
        id={slashRowId(n)}
        role="option"
        aria-selected={n === at}
        tabIndex={-1}
        className={`sc-row${n === at ? ' sc-sel' : ''}${n < pinned ? ' sc-pinned' : ''}`}
        onMouseDown={(e) => {
          e.preventDefault();
          if (e.button === 0) onPick(c);
        }}
      >
        {browse ? (
          <span className="sc-lines">
            {says && <span className="sc-says" title={c.description}>{says}</span>}
            {name}
          </span>
        ) : (
          <>
            <span className="sc-ptr" aria-hidden="true">{n === at ? '\u276f' : ' '}</span>
            {name}
            <span className="sc-desc" title={c.description}>{says}</span>
          </>
        )}
        {c.source && (n < pinned + recent || query) && <span className="sc-src">{c.source}</span>}
        {!browse && n === at && <span className="sc-kbd" aria-hidden="true">enter</span>}
        {onPin && (
          <span
            className="sc-pin"
            role="button"
            title={n < pinned ? 'Unpin (ctrl+shift+p)' : 'Pin to the top of the menu (ctrl+shift+p)'}
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onPin(c);
            }}
          >
            <PinIcon />
          </span>
        )}
      </button>
    );
  };
  return (
    <>
      {browse && (
        <div
          ref={scrim}
          popover="manual"
          className="sc-scrim"
          onMouseDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
            browse.onScrim();
          }}
        />
      )}
      <div
        ref={box}
        popover="manual"
        className={`sc-menu sc-sheet${browse ? ' sc-browse' : ''}`}
        role={browse ? 'dialog' : undefined}
        aria-label={browse ? 'Skills and commands' : undefined}
        // A press on a heading or the scroll bar leaves the keyboard where it is: losing it closes the sheet.
        onMouseDown={(e) => (e.target as Element).tagName !== 'INPUT' && e.preventDefault()}
      >
        {browse && (
          <div className="sc-find">
            <Ico n="search" />
            <input
              ref={find}
              value={browse.query}
              placeholder="Search skills and commands"
              aria-label="Search skills and commands"
              role="combobox"
              aria-expanded
              aria-controls="sc-list"
              aria-activedescendant={items[at] && slashRowId(at)}
              spellCheck={false}
              onChange={(e) => browse.onQuery(e.target.value)}
              onKeyDown={browse.onKeyDown}
              onBlur={browse.onLeave}
            />
            <kbd className="sc-esc" aria-hidden="true">Esc</kbd>
          </div>
        )}
        <div ref={list} id="sc-list" className="sc-list" role="listbox" aria-label="Commands">
          {groups.map((g, i) => (
            <div key={g.head ?? ''} role={g.head ? 'group' : 'presentation'} aria-label={g.head} className={`sc-group${i && !g.head ? ' sc-rest' : ''}`}>
              {g.head && <div className="sc-head" aria-hidden="true">{g.head}</div>}
              {g.rows.map(row)}
            </div>
          ))}
          {!items.length && <div className="sc-none">Nothing matches "{query}".</div>}
        </div>
        <div className="sc-foot">{browse ? '\u2191\u2193 Navigate · Enter Insert · Esc Close' : '\u2191\u2193 to move · tab to complete · enter to run · ctrl+shift+p to pin · esc to close'}</div>
      </div>
    </>
  );
}

// ---------------------------------------------------------------- /model picker (Alt+P)

const MODEL_ROWS: { value: string; label: string; note: string }[] = [
  { value: 'default', label: 'Default (recommended)', note: 'Use the default model from your settings' },
  { value: 'opus', label: 'Opus', note: 'opus' },
  { value: 'opus[1m]', label: 'Opus (1M context)', note: 'opus[1m]' },
  { value: 'sonnet', label: 'Sonnet', note: 'sonnet' },
  { value: 'haiku', label: 'Haiku', note: 'haiku' },
  { value: 'fable', label: 'Fable', note: 'fable' },
];
const EFFORT_STEPS = ['auto', 'low', 'medium', 'high', 'xhigh', 'max'];
const EFFORT_GLYPH: Record<string, string> = { auto: '◌', low: '○', medium: '◐', high: '●', xhigh: '◉', max: '◉' };

/** The effort the status line shows: the session's pick, else what the user's settings give the model. */
export const effectiveEffort = (s: Pick<WireState, 'effort' | 'settingsEffort'>) => (s.effort !== 'default' ? s.effort : s.settingsEffort);

/** What /model and Alt+P hand back: the model, its effort, and whether it is saved as the default. */
export type ModelPick = { model: string; effort: string; label: string; save: boolean };

/**
 * The CLI's model picker (2.1.x), in place of the prompt under a mauve rule: 'Select model', the list
 * Claude Code offers (supportedModels), typing searches it, Down goes into the list, Left/Right the
 * effort, Enter sets it as the default for new sessions, s uses it for this session only, Esc cancels.
 */
export function ModelPicker({ s, onDone }: { s: WireState; onDone: (r?: ModelPick) => void }) {
  const box = useRef<HTMLElement>(null);
  const rows = useMemo(
    () =>
      s.models?.length
        ? s.models.map((m) => ({ value: m.value, label: m.label, note: m.description, effort: m.effort, levels: m.levels, fast: m.fast }))
        : MODEL_ROWS.map((r) => ({ ...r, effort: true, levels: undefined as string[] | undefined, fast: undefined as boolean | undefined })),
    [s.models],
  );
  const [query, setQuery] = useState('');
  // Search mode until Down (or Enter on an empty query) moves into the list, as the CLI starts.
  const [searching, setSearching] = useState(true);
  const shown = useMemo(() => {
    const q = query.toLowerCase();
    return q ? rows.filter((r) => r.label.toLowerCase().includes(q) || r.note.toLowerCase().includes(q)) : rows;
  }, [rows, query]);
  const cur = shown.findIndex((r) => r.value === s.modelChoice || (s.modelChoice === 'default' && r.value === 'default'));
  const [at, setAt] = useState(Math.max(0, cur));
  useEffect(() => setAt((a) => Math.min(Math.max(0, a), Math.max(0, shown.length - 1))), [shown.length]);
  const startEffort = effectiveEffort(s) ?? 'auto';
  const [effort, setEffort] = useState(EFFORT_STEPS.includes(startEffort) ? startEffort : 'auto');
  useEffect(() => box.current?.focus(), []);
  const row = shown[at];
  const steps = row?.levels?.length ? ['auto', ...row.levels] : EFFORT_STEPS;
  const pick = (i: number, save: boolean) => {
    const r = shown[i];
    if (!r) return;
    onDone({ model: r.value, effort: r.effort ? effort : 'auto', label: r.label, save });
  };
  const onKey = (ev: React.KeyboardEvent) => {
    const k = ev.key;
    const plain = !ev.ctrlKey && !ev.altKey && !ev.metaKey;
    let used = true;
    if (k === 'Escape') {
      if (searching && query) setQuery('');
      else onDone();
    } else if (searching && plain && k.length === 1) setQuery((q) => q + k);
    else if (searching && k === 'Backspace') setQuery((q) => q.slice(0, -1));
    else if (searching && (k === 'ArrowDown' || k === 'Enter' || (ev.ctrlKey && k === 'n'))) {
      if (k === 'Enter' && !query) pick(at, true);
      else if (shown.length) setSearching(false);
    } else if (k === 'ArrowUp' || (ev.ctrlKey && k === 'p')) {
      if (!searching && at === 0) setSearching(true);
      else setAt((a) => Math.max(0, a - 1));
    } else if (k === 'ArrowDown' || (ev.ctrlKey && k === 'n')) setAt((a) => Math.min(shown.length - 1, a + 1));
    else if (k === 'ArrowLeft' && row?.effort && !(searching && query)) setEffort((e) => steps[Math.max(0, steps.indexOf(e) - 1)] ?? e);
    else if (k === 'ArrowRight' && row?.effort && !(searching && query)) setEffort((e) => steps[Math.min(steps.length - 1, steps.indexOf(e) + 1)] ?? e);
    else if (k === 'Enter') pick(at, true);
    else if (!searching && plain && k === 's') pick(at, false);
    else if (!searching && plain && /^[1-9]$/.test(k)) setAt(Math.min(shown.length - 1, Number(k) - 1));
    else used = false;
    if (used) {
      ev.preventDefault();
      ev.stopPropagation();
    }
  };
  const word = (e: string) => (e === 'xhigh' ? 'xHigh' : `${e.charAt(0).toUpperCase()}${e.slice(1)}`);
  const isDefault = effort === (s.settingsEffort ?? 'auto');
  const base = s.baseModel ? (rows.find((r) => r.value === s.baseModel)?.label ?? s.baseModel) : 'Default';
  const session = s.modelChoice !== 'default' && s.modelChoice !== (s.baseModel ?? 'default') ? (rows.find((r) => r.value === s.modelChoice)?.label ?? s.modelChoice) : undefined;
  const K = ({ k, a }: { k: string; a: string }) => (
    <>
      <b className="sc-key">{k}</b> to {a}
    </>
  );
  const sep = ' · ';
  return (
    <section ref={box} className="cbox sc-picker" tabIndex={-1} aria-label="Select model" onKeyDown={onKey} onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && onDone()}>
      <div>
        <div className="sc-title">Select model</div>
        <div className="dim">Switch between Claude models. Your pick becomes the default for new sessions. For other/previous model names, specify with --model.</div>
        {session && (
          <div className="dim">
            Currently using {session} for this session only (base model: {base}). Selecting a model here replaces both.
          </div>
        )}
      </div>
      <div className="sc-models" role="listbox" aria-label="Models">
        {searching && query && <div className="sc-query">{'⌕'} {query}</div>}
        {shown.map((r, i) => (
          <div
            key={r.value}
            role="option"
            aria-selected={i === at}
            className={`sc-model${i === at && !searching ? ' sc-sel' : ''}`}
            onMouseMove={() => (setAt(i), setSearching(false))}
            onMouseDown={(e) => {
              e.preventDefault();
              pick(i, true);
            }}
          >
            <span className="sc-ptr">{i === at && !searching ? '❯' : ' '}</span>
            <span className="sc-num">{i + 1}.</span>
            <span className="sc-label">
              {r.label}
              {r.value === s.modelChoice && <span className="sc-check"> {'✔'}</span>}
            </span>
            <span className="dim">{r.note}</span>
          </div>
        ))}
        {query && shown.length === 0 && <div className="dim">No models match &quot;{query}&quot;</div>}
      </div>
      {row &&
        (row.effort ? (
          <div className="dim sc-effort">
            <span className="sc-glyph">{EFFORT_GLYPH[effort] ?? '◌'}</span> {effort === 'auto' ? 'Auto' : word(effort)} effort{isDefault ? ' (default)' : ''}
            {!(searching && query) && (
              <>
                {' '}
                <b className="sc-key">{'←→'}</b> to adjust
              </>
            )}
          </div>
        ) : (
          <div className="dim sc-effort">
            <span className="sc-glyph sc-glyph-off">{EFFORT_GLYPH.low}</span> Effort not supported for {row.label}
          </div>
        ))}
      {row?.fast && (
        <div className="dim">
          {s.fast ? (
            <>
              Fast mode is <b>ON</b> (/fast). Switching models can turn it off.
            </>
          ) : (
            <>
              Use <b>/fast</b> to turn on Fast mode.
            </>
          )}
        </div>
      )}
      <div className="dim sc-foot">
        {searching && !query ? (
          <>
            Type to search{sep}
            <K k="Enter" a="set as default" />
            {sep}
            <K k={'↓'} a="list" />
            {sep}
            <K k="Esc" a="cancel" />
          </>
        ) : searching ? (
          <>
            Type to filter
            {shown.length > 0 && (
              <>
                {sep}
                <K k={'Enter/↓'} a="list" />
              </>
            )}
            {sep}
            <K k="Esc" a="clear" />
          </>
        ) : (
          <>
            <K k="Enter" a="set as default" />
            {sep}
            <K k="s" a="use this session only" />
            {sep}
            <K k="Esc" a="cancel" />
          </>
        )}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- /resume

/** The PowerShell line that resumes a conversation in terminal Claude Code. */
export const resumeCommand = (cwd: string, id: string) => `cd '${cwd.replace(/'/g, "''")}'; claude --resume ${id}`;

// ---------------------------------------------------------------- running a command

/** A dialog a command opens in place of the prompt (Dialogs.tsx). */
export type DialogReq =
  | { kind: 'settings'; tab: SettingsTab }
  | { kind: 'help' }
  | { kind: 'permissions' }
  | { kind: 'mcp' }
  | { kind: 'tasks' }
  | { kind: 'resume'; query: string }
  | { kind: 'memory'; files: { path: string; label: string }[] }
  | { kind: 'effort' }
  | { kind: 'export' }
  | { kind: 'copy'; text: string }
  | { kind: 'add-dir'; path?: string }
  | { kind: 'thinking' }
  | { kind: 'hooks' };

/** What a local command can reach in the pane and the app. */
export type CommandCtx = {
  laneId: string;
  s: WireState;
  commands: Cmd[];
  /** The CLI prints '> /cmd' then the output under it. */
  note: (cmd: string, text: string) => void;
  say: (t: string) => void;
  send: (text: string) => void;
  /** Accounts (/login, /logout). */
  openSettings: () => void;
  /** A dialog in place of the prompt; cmd is what was typed (its result prints under it). */
  openDialog: (d: DialogReq, cmd: string) => void;
  /** /btw: a side question in a dismissible note; never enters the conversation. */
  btw: (question: string) => void;
  /** /codex-review: Codex's review in the same note, with Send to Claude; never enters the conversation by itself. */
  codexReview: (args: string) => void;
  /** /second-opinion: another agent reviews the changes in the same note, with Send to the session's agent. */
  secondOpinion: (args: string) => void;
  /** /ask <agent> <question>: another agent answers from the code in the same note, with Send to the session. */
  ask: (args: string) => void;
  /** /race: two agents on the same prompt in two worktrees. */
  race: (args: string) => void;
  openModelPicker: () => void;
  rewind: () => void;
  startRename: () => void;
  showChanges: () => void;
  exit: () => void;
};

/** The typed '/name args' split, or undefined when it isn't a command (e.g. a path like /c/dev/x). */
export function parseCommand(text: string): { name: string; args: string } | undefined {
  const m = text.trim().match(/^\/([\w:.-]+)(?:\s+([\s\S]*))?$/);
  return m ? { name: m[1].toLowerCase(), args: (m[2] ?? '').trim() } : undefined;
}

/**
 * Run a command Preamp handles itself. True when it was handled here (never reaches the model); false to
 * send it on to Claude Code (its own commands, skills, plugins and MCP prompts).
 */
export function runLocalCommand(text: string, c: CommandCtx): boolean {
  const p = parseCommand(text);
  if (!p) return false;
  const typed = text.trim();
  const { s } = c;
  const local = LOCAL.find((x) => x.name === p.name || x.aliases?.includes(p.name));
  if (local && s.engine && !APP_FIRST.has(local.name) && agentHas(s.commands, p.name)) return false; // the agent's own
  if (local && s.engine && notOn(s.engine, local.name)) {
    c.note(typed, `/${local.name} is not available in ${s.engine === 'codex' ? 'a Codex' : 'an Antigravity'} session.`);
    return true;
  }
  switch (local?.name) {
    case 'clear':
    case 'fast':
      return false; // the session's own handling (keeps model, effort and mode)
    case 'effort':
      if (p.args) return false; // /effort <level>: the session sets it
      c.openDialog({ kind: 'effort' }, typed);
      return true;
    case 'model':
      if (p.args) return false;
      c.openModelPicker();
      return true;
    case 'vim':
      return false; // the prompt box handles it
    case 'council':
      // Claude gets councilPrompt() (walkthroughPrompt() in the session): it frames the question, calls the council tool,
      // and turns the verdict into a plan.
      return false;
    case 'walkthrough':
      // Claude gets the expanded prompt (walkthroughPrompt() in the session); the transcript shows the command.
      if (p.args && p.args.toLowerCase() !== 'review') {
        c.note(typed, 'Usage: /walkthrough [review]');
        return true;
      }
      return false;
    case 'resume':
      if (s.busy) c.say('Wait for the turn to finish (or interrupt it) first');
      else c.openDialog({ kind: 'resume', query: p.args }, typed);
      return true;
    case 'btw':
      if (!p.args) c.note(typed, 'Usage: /btw <your question>');
      else c.btw(p.args);
      return true;
    case 'codex-review':
      c.codexReview(p.args);
      return true;
    case 'second-opinion':
      c.secondOpinion(p.args);
      return true;
    case 'race':
      c.race(p.args);
      return true;
    case 'ask':
      c.ask(p.args);
      return true;
    case 'login':
    case 'logout':
      c.openSettings();
      return true;
    case 'config':
      c.openDialog({ kind: 'settings', tab: 'Config' }, typed);
      return true;
    case 'status':
      c.openDialog({ kind: 'settings', tab: 'Status' }, typed);
      return true;
    case 'usage':
      c.openDialog({ kind: 'settings', tab: p.name === 'stats' ? 'Stats' : 'Usage' }, typed);
      return true;
    case 'context':
      // /context all: Claude Code's full breakdown, as typed. Otherwise the CLI's grid, asked of Claude Code here.
      if (p.args) return false;
      void window.quill.showContext(c.laneId, typed).then(
        (ok) => !ok && window.quill.send(c.laneId, typed),
        () => window.quill.send(c.laneId, typed),
      );
      return true;
    case 'rewind':
      c.rewind();
      return true;
    case 'exit':
      c.exit();
      return true;
    case 'diff':
      c.showChanges();
      return true;
    case 'memory':
      void window.quill.sessionInfo(c.laneId).then((i) => c.openDialog({ kind: 'memory', files: i?.memory ?? [] }, typed));
      return true;
    case 'rename':
      if (!p.args) c.startRename();
      else {
        window.quill.renameLane(c.laneId, p.args);
        c.note(typed, `Session renamed to: ${p.args}`);
      }
      return true;
    case 'plan': {
      // As the CLI: switch to plan mode; a description is sent; otherwise the session's plan file ('Current Plan'), or
      // '/plan open' opens it in the editor. Without a plan file: 'Enabled plan mode' / 'Already in plan mode. ...'.
      const enabling = s.mode !== 'plan';
      if (enabling) window.quill.setMode(c.laneId, 'plan');
      const arg = p.args.trim();
      if (arg && arg.split(/\s+/)[0] !== 'open') {
        if (enabling) c.note(typed, 'Enabled plan mode');
        c.send(arg);
        return true;
      }
      const none = enabling ? 'Enabled plan mode' : 'Already in plan mode. No plan written yet.';
      void window.quill.planInfo(c.laneId).then(async (plan) => {
        if (!plan) return c.note(typed, none);
        if (arg) {
          const f = await window.quill.openPlan(c.laneId);
          return c.note(typed, f ? `Opened plan in editor: ${f}` : "Couldn't open the plan in the editor");
        }
        const editor = await window.quill.editorName();
        const tail = editor ? `\n\n"/plan open" to edit this plan in **${editor}**` : '';
        c.note(typed, `**Current Plan**\n${plan.path.replace(/\\/g, '/')}\n\n${plan.content.trim()}${tail}`);
      });
      return true;
    }
    case 'hooks':
      if (s.engine) return false; // Codex's engine lists its hooks, read-only; Antigravity's go to agy
      c.openDialog({ kind: 'hooks' }, typed);
      return true;
    case 'copy': {
      const replies = s.entries.filter((e): e is Extract<typeof e, { kind: 'assistant' }> => e?.kind === 'assistant' && !e.streaming);
      if (!replies.length) {
        c.note(typed, 'No assistant message to copy');
        return true;
      }
      const n = p.args ? Number(p.args) : 1;
      if (!Number.isInteger(n) || n < 1) {
        c.note(typed, `Usage: /copy [N] where N is 1 (latest), 2, 3, … Got: ${p.args}`);
        return true;
      }
      const r = replies[replies.length - n];
      if (!r) {
        c.note(typed, `Only ${replies.length} assistant ${replies.length === 1 ? 'message' : 'messages'} available to copy`);
        return true;
      }
      // No code blocks, or 'Always copy full response' was picked once (copyFullResponse): copy it all.
      void window.quill.copyFullResponse(c.laneId).then((full) => {
        if (codeBlocks(r.text).length && !full) return c.openDialog({ kind: 'copy', text: r.text }, typed);
        navigator.clipboard.writeText(r.text).then(
          () => c.note(typed, copiedText(r.text)),
          () => c.note(typed, 'Could not copy to the clipboard'),
        );
      });
      return true;
    }
    case 'export':
      if (!p.args) {
        c.openDialog({ kind: 'export' }, typed);
        return true;
      }
      window.quill.exportTranscript(c.laneId, p.args).then(
        (r) => {
          if (r.ok && r.path) c.note(typed, `Conversation exported to: ${r.path}`);
          else if (r.error) c.note(typed, `Failed to export conversation: ${r.error}`);
        },
        () => {},
      );
      return true;
    case 'add-dir':
      c.openDialog({ kind: 'add-dir', path: p.args || undefined }, typed);
      return true;
    case 'help':
      c.openDialog({ kind: 'help' }, typed);
      return true;
    case 'tasks':
      c.openDialog({ kind: 'tasks' }, typed);
      return true;
    case 'mcp': {
      const [verb, ...rest] = p.args.split(/\s+/).filter(Boolean);
      const name = rest.join(' ');
      if (verb && s.engine) {
        c.note(typed, `${s.engine === 'codex' ? 'Codex' : 'Antigravity'}'s MCP servers are read-only here: change them in its config file (/mcp names it).`);
        return true;
      }
      if (verb && /^(reconnect|enable|disable)$/i.test(verb)) {
        if (!name) {
          c.note(typed, `Usage: /mcp ${verb.toLowerCase()} <server-name>`);
          return true;
        }
        const server = s.mcp.find((m) => m.name.toLowerCase() === name.toLowerCase())?.name ?? name;
        const action = verb.toLowerCase() as 'reconnect' | 'enable' | 'disable';
        window.quill.mcpAction(c.laneId, server, action).then(
          (err) => c.note(typed, err ? `Failed to ${action} ${server}: ${err}` : action === 'reconnect' ? `Reconnected to ${server}.` : `MCP server "${server}" ${action}d`),
          () => {},
        );
        return true;
      }
      c.openDialog({ kind: 'mcp' }, typed);
      return true;
    }
    case 'permissions':
      c.openDialog({ kind: 'permissions' }, typed);
      return true;
  }
  // Not Preamp's: Claude Code runs it when it knows it. With its list in hand, an unknown name never
  // reaches the model as a prompt.
  if (s.commands.length) {
    const known = s.commands.some((x) => x.name.replace(/^\//, '').toLowerCase() === p.name || x.aliases?.some((a) => a.toLowerCase() === p.name));
    if (known) return false;
    c.note(typed, TERMINAL_ONLY.has(p.name) ? `/${p.name} is not in ${APP_NAME} yet, use the CLI` : `Unknown skill: ${p.name}`);
    return true;
  }
  return false;
}
