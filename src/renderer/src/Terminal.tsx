// The Terminal tab (docs/systems/sessions-and-panes.md, Terminal tab), like VS Code's terminal: several terminals per
// session (a strip of them with New, a shell picker and Kill), each a real shell (src/main/terminals.ts) drawn with
// xterm.js in the chat's colour scheme. VS Code's keys: Ctrl+C copies when text is selected (else it interrupts),
// Ctrl+V and Ctrl+Shift+C / V paste and copy, right-click copies a selection or pastes, Ctrl+F finds, links open in
// the browser, Ctrl+Shift+` opens a new terminal; Ctrl+` and Alt 1-3 go back to the app. Terminals keep running
// across tab and session switches; their list lives for the window's life.
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { WebLinksAddon } from '@xterm/addon-web-links';
import '@xterm/xterm/css/xterm.css';
import { MenuItem, RackMenu } from './RackMenu';
import { termTheme, useLookKey } from './Themes';

/** Ctrl+Shift+` (anywhere in the app): a new terminal in the session named by `detail`. Kept panes hear it too. */
export const NEW_TERMINAL_EVENT = 'quill:new-terminal';

type TermInfo = { key: string; n: number; shell?: string; name: string; ended?: boolean; /** Its shell is up. */ started?: boolean; /** Typed once it is. */ run?: string };
type LaneTerms = { list: TermInfo[]; active?: string; next: number };
const store = new Map<string, LaneTerms>();
const listeners = new Set<() => void>();
const bump = () => listeners.forEach((f) => f());
let shellCache: { id: string; name: string }[] | undefined;

function lane(laneId: string): LaneTerms {
  let t = store.get(laneId);
  if (!t) store.set(laneId, (t = { list: [], next: 1 }));
  return t;
}
function addTerm(laneId: string, shell?: { id: string; name: string }, run?: string) {
  const t = lane(laneId);
  const n = t.next++;
  const info: TermInfo = { key: `${laneId}#${n}`, n, shell: shell?.id, name: shell?.name ?? shellCache?.[0]?.name ?? 'PowerShell', run };
  store.set(laneId, { ...t, list: [...t.list, info], active: info.key });
  bump();
}
/** Type a command into the session's terminal (Details' Scripts). One that is busy (a dev server) or has ended is left
 *  alone and the command gets a new terminal, as it does when there is none. */
export function runInTerminal(laneId: string, cmd: string, busy: boolean) {
  const t = lane(laneId);
  const at = t.list.find((x) => x.key === t.active);
  if (at && at.started && !busy && !at.ended) window.quill.termInput(at.key, `${cmd}\r`);
  else addTerm(laneId, undefined, cmd);
}
function killTerm(laneId: string, key: string) {
  window.quill.termKill(key);
  const t = lane(laneId);
  const list = t.list.filter((x) => x.key !== key);
  store.set(laneId, { ...t, list, active: t.active === key ? list[list.length - 1]?.key : t.active });
  bump();
}
function useLaneTerms(laneId: string): LaneTerms {
  return useSyncExternalStore(
    (f) => (listeners.add(f), () => listeners.delete(f)),
    () => lane(laneId),
  );
}

/** The keys the app keeps while a terminal has focus: the views (Alt 1-3, Ctrl+`), the window's tabs (Ctrl+PageUp / PageDown) and focus mode (Ctrl+Shift+M, else it types an Enter). */
const appKey = (e: Pick<KeyboardEvent, 'key' | 'altKey' | 'ctrlKey' | 'shiftKey'>) =>
  (e.altKey && /^[1-3]$/.test(e.key)) || (e.ctrlKey && (e.key === '`' || (e.shiftKey && !e.altKey && e.key.toLowerCase() === 'm') || (!e.shiftKey && !e.altKey && /^Page(Up|Down)$/.test(e.key))));

/** One terminal: its xterm, made once and kept while the tab shows; hidden ones keep their state. */
function TermPane({ info, laneId, shown }: { info: TermInfo; laneId: string; shown: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const api = useRef<{ term: Terminal; fit: FitAddon; search: SearchAddon } | undefined>(undefined);
  const [finding, setFinding] = useState(false);
  const [q, setQ] = useState('');
  const [gen, setGen] = useState(0);
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const mono = getComputedStyle(el).getPropertyValue('--mono').trim() || 'Consolas, monospace';
    const term = new Terminal({ fontFamily: mono, fontSize: 13, lineHeight: 1.15, cursorBlink: true, scrollback: 10000, theme: termTheme(el), allowProposedApi: true });
    const fit = new FitAddon();
    const search = new SearchAddon();
    term.loadAddon(fit);
    term.loadAddon(search);
    term.loadAddon(new WebLinksAddon((_e, uri) => window.open(uri)));
    term.open(el);
    api.current = { term, fit, search };
    try {
      fit.fit();
    } catch {
      /* not laid out yet */
    }
    const copy = () => {
      const s = term.getSelection();
      if (s) void navigator.clipboard.writeText(s);
      term.clearSelection();
    };
    term.attachCustomKeyEventHandler((e) => {
      if (e.type !== 'keydown') return true;
      const k = e.key.toLowerCase();
      if (e.ctrlKey && !e.altKey && k === 'c' && (e.shiftKey || term.hasSelection())) return copy(), false;
      if (e.ctrlKey && !e.altKey && k === 'v') return false; // the browser's paste event pastes
      if (e.ctrlKey && !e.shiftKey && k === 'f') return setFinding(true), false;
      if (appKey(e)) return false;
      return true;
    });
    el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (term.hasSelection()) copy();
      else void navigator.clipboard.readText().then((t) => t && window.quill.termInput(info.key, t));
    });
    let live = true;
    void window.quill.termStart(info.key, info.shell, term.cols, term.rows).then((buf) => {
      if (!live) return;
      if (buf) term.write(buf);
      info.started = true;
      if (info.run) window.quill.termInput(info.key, `${info.run}\r`);
      info.run = undefined;
      term.focus();
    });
    const offData = window.quill.onTermData((key, d) => key === info.key && term.write(d));
    const offExit = window.quill.onTermExit((key, code) => {
      if (key !== info.key) return;
      term.write(`\r\n\x1b[2m[${info.name} exited${code ? ` with code ${code}` : ''} · Enter starts it again]\x1b[0m\r\n`);
      info.ended = true;
    });
    const input = term.onData((d) => {
      if (info.ended && d === '\r') {
        info.ended = false;
        setGen((n) => n + 1);
        return;
      }
      if (!info.ended) window.quill.termInput(info.key, d);
    });
    const ro = new ResizeObserver(() => {
      if (!el.offsetWidth) return;
      try {
        fit.fit();
        window.quill.termResize(info.key, term.cols, term.rows);
      } catch {
        /* hidden */
      }
    });
    ro.observe(el);
    return () => {
      live = false;
      ro.disconnect();
      input.dispose();
      offData();
      offExit();
      term.dispose();
      api.current = undefined;
    };
  }, [info.key, gen]);
  // Another Display or Chassis (the app's or this pane's project's): the same terminal, new colours.
  const look = useLookKey();
  useEffect(() => {
    if (api.current && host.current) api.current.term.options.theme = termTheme(host.current);
  }, [look]);
  useEffect(() => {
    if (shown) requestAnimationFrame(() => api.current?.term.focus());
  }, [shown]);
  const find = (back = false) => {
    const s = api.current?.search;
    if (!s || !q) return;
    if (back) s.findPrevious(q);
    else s.findNext(q);
  };
  return (
    <div className="term-pane" style={shown ? undefined : { display: 'none' }}>
      {finding && (
        <div className="term-find">
          <input
            autoFocus
            value={q}
            placeholder="Find"
            aria-label="Find in the terminal"
            onChange={(e) => setQ(e.currentTarget.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') find(e.shiftKey);
              if (e.key === 'Escape') {
                setFinding(false);
                api.current?.search.clearDecorations();
                api.current?.term.focus();
              }
            }}
          />
          <button className="rr-btn" onClick={() => find(true)} title="Previous (Shift Enter)">
            ↑
          </button>
          <button className="rr-btn" onClick={() => find()} title="Next (Enter)">
            ↓
          </button>
        </div>
      )}
      <div ref={host} className="term-host" />
    </div>
  );
}

export function TerminalView({ laneId }: { laneId: string }) {
  const t = useLaneTerms(laneId);
  const [shells, setShells] = useState(shellCache ?? []);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => {
    if (!shellCache)
      void window.quill.termShells().then((s) => {
        shellCache = s;
        setShells(s);
      });
  }, []);
  useEffect(() => {
    if (!lane(laneId).list.length) addTerm(laneId);
  }, [laneId]);
  useEffect(() => {
    const on = (e: Event) => (e as CustomEvent<string>).detail === laneId && addTerm(laneId);
    window.addEventListener(NEW_TERMINAL_EVENT, on);
    return () => window.removeEventListener(NEW_TERMINAL_EVENT, on);
  }, [laneId]);
  const set = (key: string) => (store.set(laneId, { ...lane(laneId), active: key }), bump());
  return (
    <div
      className="term-view"
      onKeyDown={(e) => {
        if (!appKey(e)) e.stopPropagation();
      }}
    >
      <div className="term-bar">
        {t.list.map((x) => (
          <span key={x.key} className={`term-tab${x.key === t.active ? ' on' : ''}`}>
            <button onClick={() => set(x.key)} title={`${x.name} ${x.n}`}>
              <span className="term-n">{x.n}</span>
              {x.name}
            </button>
            <button className="term-x" aria-label={`Kill ${x.name} ${x.n}`} title="Kill this terminal" onClick={() => killTerm(laneId, x.key)}>
              ×
            </button>
          </span>
        ))}
        <span className="term-grow" />
        <button className="term-act" title="New terminal (Ctrl Shift `)" aria-label="New terminal" onClick={() => addTerm(laneId)}>
          +
        </button>
        <button className="term-act" title="Pick a shell" aria-label="Pick a shell" onClick={(e) => setMenu({ x: e.clientX, y: e.clientY + 8 })}>
          ⌄
        </button>
      </div>
      <div className="term-panes">
        {t.list.map((x) => (
          <TermPane key={x.key} info={x} laneId={laneId} shown={x.key === t.active} />
        ))}
        {!t.list.length && (
          <div className="term-empty">
            No terminal. <button className="rr-btn" onClick={() => addTerm(laneId)}>New terminal</button>
          </div>
        )}
      </div>
      {menu && (
        <RackMenu at={menu} name="Shell" label="Pick a shell for a new terminal" onClose={() => setMenu(null)}>
          {shells.map((s) => (
            <MenuItem key={s.id} label={s.name} onClick={() => (addTerm(laneId, s), setMenu(null))} />
          ))}
        </RackMenu>
      )}
    </div>
  );
}
