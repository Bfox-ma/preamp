/** The hover card of Details' meters and of its strip (docs/systems/sessions-and-panes.md). The session rail's: SessionRail.tsx. */
import { createPortal } from 'react-dom';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { INITIAL_VIEW } from './common';

/** Which card a screenshot view opens: 'thin-hover' the needs-you key's. */
const SHOT_HOVER = INITIAL_VIEW === 'thin-hover' ? ['needs'] : [];

/**
 * A card beside its anchor after a short hover (or on keyboard focus); never interactive, so moving
 * off the anchor closes it. Rendered in a portal so no rail clips it.
 */
export function Hover({ card, side, children, shot }: { card: () => React.ReactNode; side: 'left' | 'right'; children: React.ReactElement<React.HTMLAttributes<HTMLElement>>; shot?: string }) {
  const [rect, setRect] = useState<DOMRect>();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // Screenshots (view '*-hover'): the named card opens once the layout settles.
  useEffect(() => {
    if (!shot || !SHOT_HOVER.includes(shot)) return;
    const t = setTimeout(() => {
      const el = document.querySelector<HTMLElement>(`[data-hover="${shot}"]`);
      if (el) setRect(el.getBoundingClientRect());
    }, 900);
    return () => clearTimeout(t);
  }, [shot]);
  const show = (el: HTMLElement, wait: number) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setRect(el.getBoundingClientRect()), wait);
  };
  const hide = () => {
    clearTimeout(timer.current);
    setRect(undefined);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  const p = children.props;
  const child = React.cloneElement(children, {
    ...(shot ? { 'data-hover': shot } : {}),
    onMouseEnter: (e: React.MouseEvent<HTMLElement>) => {
      p.onMouseEnter?.(e);
      show(e.currentTarget, 220);
    },
    onMouseLeave: (e: React.MouseEvent<HTMLElement>) => {
      p.onMouseLeave?.(e);
      hide();
    },
    onFocus: (e: React.FocusEvent<HTMLElement>) => {
      p.onFocus?.(e);
      if (e.currentTarget.matches(':focus-visible')) show(e.currentTarget, 0);
    },
    onBlur: (e: React.FocusEvent<HTMLElement>) => {
      p.onBlur?.(e);
      hide();
    },
    onMouseDown: (e: React.MouseEvent<HTMLElement>) => {
      p.onMouseDown?.(e);
      hide();
    },
  });
  return (
    <>
      {child}
      {rect && createPortal(<HoverBox rect={rect} side={side}>{card()}</HoverBox>, document.body)}
    </>
  );
}

function HoverBox({ rect, side, children }: { rect: DOMRect; side: 'left' | 'right'; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(rect.top - 6);
  // Keep the card on screen: slide it up when it would run past the bottom.
  useLayoutEffect(() => {
    const h = box.current?.offsetHeight ?? 0;
    setTop(Math.max(8, Math.min(rect.top - 6, window.innerHeight - h - 8)));
  }, [rect]);
  const style: React.CSSProperties = side === 'right' ? { top, left: rect.right + 8 } : { top, right: window.innerWidth - rect.left + 8 };
  return (
    <div ref={box} className={`hv-card hv-${side}`} style={style} role="tooltip">
      {children}
    </div>
  );
}
