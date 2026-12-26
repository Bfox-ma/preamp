// A window's tabs in its header (ADR 0043). App owns the windows; these read them through WindowTabsCtx, not through
// Pane's props, so another session's push never re-renders a pane.
import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { LaneSummary } from '../../main/index';
import { find, MAX_PANES, visible, type Panes } from '../../core/panes';
import { rowText, stripLabel } from '../../core/rowname';
import { Ico } from './icons';
import { TickPause } from './instant';
import { MenuGroup, RackMenu } from './RackMenu';
import { markKind, sessionDrag, STATE_WORD, StripWave, Swatch } from './SessionList';
import { INITIAL_VIEW } from './common';

export type TabActions = {
  pick: (id: string) => void;
  close: (id: string) => void;
  /** `id` as a tab in the window that shows `beside`. */
  add: (beside: string, id: string) => void;
  /** Another window beside the one that shows `id`. */
  split: (id: string) => void;
  closeWindow: (id: string) => void;
};
export const WindowTabsCtx = createContext<{ wins: Panes; lanes: LaneSummary[]; act: TabActions } | undefined>(undefined);

const Tab = React.memo(function Tab({ l, on, focusable, closable, renaming, act, onRename }: {
  l: LaneSummary;
  on: boolean;
  focusable: boolean;
  closable: boolean;
  renaming: boolean;
  act: TabActions;
  onRename?: (on: boolean) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const cancelled = useRef(false);
  const mark = markKind(l);
  const text = rowText(l.name, l.swatch);
  useEffect(() => {
    if (on) box.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [on]);
  return (
    <div
      ref={box}
      className={`wt-tab${on ? ' on' : ''}${mark ? ` wt-is-${mark}` : ''}${renaming ? ' renaming' : ''}`}
      style={l.color ? ({ '--tab': l.color } as React.CSSProperties) : undefined}
      role="presentation"
      draggable={!renaming}
      {...sessionDrag(l.id)}
      onMouseDown={(e) => e.button === 1 && e.preventDefault()}
      onAuxClick={(e) => e.button === 1 && closable && act.close(l.id)}
    >
      {renaming ? (
        <input
          className="head-rename"
          autoFocus
          defaultValue={l.name}
          aria-label="Session name"
          onBlur={(e) => {
            const v = e.currentTarget.value.trim();
            if (!cancelled.current && v && v !== l.name) window.quill.renameLane(l.id, v);
            cancelled.current = false;
            onRename?.(false);
          }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Escape') cancelled.current = true;
            if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur();
          }}
        />
      ) : (
        <button
          className="wt-name"
          role="tab"
          aria-selected={on}
          tabIndex={focusable ? 0 : -1}
          aria-label={`${l.name}, ${STATE_WORD[l.status]}`}
          title={`${l.name}\n${STATE_WORD[l.status]}${l.now ? `: ${l.now}` : ''}\n${l.root}${l.branch ? `\n${l.branch}` : ''}\n${on ? 'Double-click renames (F2). ' : ''}Drag moves it to another window${closable ? ', a middle click takes it out of this one' : ''}.`}
          onClick={() => act.pick(l.id)}
          onDoubleClick={() => onRename?.(true)}
          onKeyDown={(e) => {
            if (e.key !== 'Delete' || !closable) return;
            e.preventDefault();
            act.close(l.id);
          }}
        >
          <Swatch l={l} />
          <span className={`wt-code${l.swatch || l.color ? '' : ' bare'}`} aria-hidden="true">{stripLabel(text)}</span>
          {mark === 'waiting' ? <Ico n="ask" className="wt-ask" /> : mark && <StripWave kind={mark} cells={3} />}
          {mark === 'waiting' && <span className="rl-swarn hf-lamp warn" aria-hidden="true" />}
          <span className="wt-text">{text}</span>
        </button>
      )}
      {closable && !renaming && (
        <button className="wt-x" tabIndex={-1} aria-label={`Take ${l.name} out of this window`} title="Close tab: the session keeps running (Delete)" onClick={() => act.close(l.id)}>
          <Ico n="close" size={11} />
        </button>
      )}
    </div>
  );
});

function AddMenu({ id, at, onClose }: { id: string; at: { x: number; y: number }; onClose: (refocus: boolean) => void }) {
  const { wins, lanes, act } = useContext(WindowTabsCtx)!;
  const here = wins.stacks[find(wins, id)] ?? [];
  const away = lanes.filter((l) => !here.includes(l.id) && find(wins, l.id) >= 0);
  const free = lanes.filter((l) => find(wins, l.id) < 0);
  const windows = visible(wins).length;
  const run = (fn: () => void) => () => {
    onClose(false);
    fn();
  };
  const group = (label: string, list: LaneSummary[]) =>
    list.length > 0 && (
      <div role="group" aria-label={label}>
        <MenuGroup label={label} />
        {list.map((l) => (
          <button key={l.id} className="rk-it" role="menuitem" style={l.color ? ({ '--tab': l.color } as React.CSSProperties) : undefined} onClick={run(() => act.add(id, l.id))}>
            <Swatch l={l} />
            <span className="rk-lb">{rowText(l.name, l.swatch)}</span>
          </button>
        ))}
      </div>
    );
  return (
    <RackMenu at={at} name="Tabs" label="Add a tab" onClose={() => onClose(true)}>
      <button className="rk-it" role="menuitem" onClick={run(() => window.quill.newLane())}>
        <Ico n="plus" />
        <span className="rk-lb">New session</span>
        <span className="rk-key">Ctrl Shift N</span>
      </button>
      <div className="wt-menu">
        {group('Open', free)}
        {group('Move here', away)}
      </div>
      <div className="wt-foot">
        <button className="rk-it" role="menuitem" disabled={windows >= MAX_PANES} onClick={run(() => act.split(id))}>
          <Ico n="split" />
          <span className="rk-lb">Split</span>
          {windows === 1 && <span className="rk-key">Ctrl \</span>}
        </button>
        <button className="rk-it" role="menuitem" disabled={windows === 1} onClick={run(() => act.closeWindow(id))}>
          <Ico n="close" />
          <span className="rk-lb">Close window</span>
        </button>
      </div>
    </RackMenu>
  );
}

let initialMenuShown = false;

/** The strip of the window that shows `id`; nothing for a pane that is only kept mounted. */
export const WindowTabs = React.memo(function WindowTabs({ id, active, renaming = false, onRename }: { id: string; active: boolean; renaming?: boolean; onRename?: (on: boolean) => void }) {
  const ctx = useContext(WindowTabsCtx);
  const [menu, setMenu] = useState<{ x: number; y: number }>();
  const [cursor, setCursor] = useState<string>();
  const plus = useRef<HTMLButtonElement>(null);
  // RackMenu closes on this same press, before the button hears it: without the time, the click would open it again.
  const closedAt = useRef(0);
  const wasOpen = useRef(false);
  const lanes = ctx?.lanes;
  const byId = useMemo(() => new Map(lanes?.map((l) => [l.id, l])), [lanes]);
  const openMenu = () => {
    const r = plus.current?.getBoundingClientRect();
    if (r) setMenu({ x: r.left, y: r.bottom + 6 });
  };
  // Back in view later, the strip must not come back with its menu open.
  const paused = useContext(TickPause);
  useEffect(() => {
    if (paused) setMenu(undefined);
  }, [paused]);
  useEffect(() => {
    if (INITIAL_VIEW !== 'tabs-menu' || !active || initialMenuShown || (ctx?.wins.stacks.flat().length ?? 0) < 4) return;
    initialMenuShown = true;
    openMenu();
  });
  if (!ctx) return null;
  const { wins, act } = ctx;
  const q = find(wins, id);
  if (q < 0 || wins.slots[q] !== id) return null;
  const stack = wins.stacks[q].filter((x) => byId.has(x));
  const closable = stack.length > 1 || wins.stacks.some((st, i) => i !== q && st.length > 0);
  const stop = cursor && stack.includes(cursor) ? cursor : id;
  return (
    <div className="wt">
      <div
        className="wt-list"
        style={{ '--n': stack.length } as React.CSSProperties}
        role="tablist"
        aria-label="Sessions in this window"
        onWheel={(e) => (e.currentTarget.scrollLeft += e.deltaY)}
        onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setCursor(undefined)}
        onKeyDown={(e) => {
          if ((e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') || e.altKey || e.ctrlKey) return;
          e.preventDefault();
          e.stopPropagation();
          // Moves the focus only: picking a tab swaps the pane, and this strip with it.
          const at = (stack.indexOf(stop) + (e.key === 'ArrowRight' ? 1 : stack.length - 1)) % stack.length;
          setCursor(stack[at]);
          e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[at]?.focus();
        }}
      >
        {stack.map((x) => (
          <Tab key={x} l={byId.get(x)!} on={x === id} focusable={x === stop} closable={closable} renaming={renaming && x === id} act={act} onRename={x === id ? onRename : undefined} />
        ))}
      </div>
      <button
        ref={plus}
        className="icon-btn wt-add"
        aria-label="Add a tab"
        aria-haspopup="menu"
        aria-expanded={!!menu}
        title="Add a tab: another session in this window"
        onPointerDown={() => (wasOpen.current = performance.now() - closedAt.current < 50)}
        onClick={() => {
          if (!wasOpen.current) openMenu();
          wasOpen.current = false;
        }}
      >
        <Ico n="plus" size={12} />
      </button>
      {menu && (
        <AddMenu
          id={id}
          at={menu}
          onClose={(refocus) => {
            closedAt.current = performance.now();
            setMenu(undefined);
            if (refocus) plus.current?.focus({ preventScroll: true });
          }}
        />
      )}
    </div>
  );
});
