// The windows' <main>, and the motion from one layout to the next (ADR 0047). A class because only
// getSnapshotBeforeUpdate sees the windows where they stand, mid-flight included, before React moves them.
import React from 'react';
import { find, type Panes } from '../../core/panes';

type Box = { x: number; y: number; w: number; h: number };
/** A character and how far under the scroller's top it stands. */
type Line = { node: Node; at: number; dy: number };
type Snap = Map<string, Box>;

/** Where each transcript that is not at its end was being read. Kept while a card stands over it. */
const lines = new WeakMap<Element, Line>();
const scrollerOf = (pane: Element) => pane.querySelector<HTMLElement>('.transcript.tx-rows');

const topOf = ({ node, at }: Line): number | undefined => {
  if (!node.isConnected) return undefined;
  const r = document.createRange();
  const end = node.nodeValue?.length ?? 0;
  r.setStart(node, Math.min(at, Math.max(0, end - 1)));
  if (end) r.setEnd(node, Math.min(at, end - 1) + 1);
  return r.getClientRects()[0]?.top;
};

function keepLine(pane: Element) {
  const el = scrollerOf(pane);
  if (!el?.clientHeight) return; // behind a card: what was kept stands
  lines.delete(el);
  if (el.scrollHeight - el.scrollTop - el.clientHeight < 40) return; // Pane keeps the end in view itself
  const r = el.getBoundingClientRect();
  const pin = el.parentElement?.querySelector('.sticky-prompt')?.getBoundingClientRect().bottom ?? 0;
  // Down from the top until there is text: a point in a gap, a picture or a button has none.
  for (let y = Math.max(r.top, pin) + 6; y < r.bottom; y += 12) {
    const c = document.caretPositionFromPoint(r.left + 60, y);
    if (c?.offsetNode.nodeType !== Node.TEXT_NODE || !el.contains(c.offsetNode)) continue;
    const line = { node: c.offsetNode, at: c.offset, dy: 0 };
    const top = topOf(line);
    if (top === undefined) continue;
    lines.set(el, { ...line, dy: top - r.top });
    return;
  }
}

function backToLine(pane: Element) {
  const el = scrollerOf(pane);
  const line = el?.clientHeight ? lines.get(el) : undefined;
  if (!el || !line) return;
  lines.delete(el);
  // Pane put it at its end: something came that has to be seen (a permission box).
  if (el.scrollHeight - el.scrollTop - el.clientHeight < 2) return;
  const go = () => {
    const top = topOf(line);
    if (top !== undefined) el.scrollTop += top - el.getBoundingClientRect().top - line.dy;
  };
  go();
  // Rows above that were skipped (content-visibility) take their real height once drawn.
  requestAnimationFrame(() => el.clientHeight && go());
}

const token = (name: string, fallback: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;

/** wins and large: a change of either moves the windows. The dividers' ratios do not: those follow the pointer. */
export class PaneGrid extends React.Component<React.ComponentProps<'main'> & { wins: Panes; large: string | null }> {
  private el = React.createRef<HTMLElement>();
  private moving = new Map<HTMLElement, Animation>();

  private shown = () => [...(this.el.current?.querySelectorAll<HTMLElement>(':scope > .pane[data-pane]:not([inert])') ?? [])];
  private boxes(): Snap {
    const g = this.el.current!.getBoundingClientRect();
    return new Map(this.shown().map((p) => {
      const r = p.getBoundingClientRect();
      return [p.dataset.pane!, { x: r.left - g.left, y: r.top - g.top, w: r.width, h: r.height }];
    }));
  }

  getSnapshotBeforeUpdate(prev: this['props']): Snap | null {
    if (prev.wins === this.props.wins && prev.large === this.props.large) return null;
    for (const p of this.shown()) keepLine(p);
    return this.boxes();
  }

  componentDidUpdate(prev: this['props'], _state: unknown, from: Snap | null) {
    if (!from || !this.el.current) return;
    for (const a of this.moving.values()) a.cancel();
    for (const p of this.shown()) backToLine(p);
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    // Another tab of the same window: it starts where the one before it stood.
    const before = (id: string) => {
      const was = find(prev.wins, id);
      return from.get(id) ?? from.get(prev.wins.slots[was >= 0 ? was : find(this.props.wins, id)] ?? '');
    };
    const to = this.boxes();
    this.el.current.dataset.live = '';
    const time = { duration: parseFloat(token('--spring-t', '262')), easing: token('--spring', 'ease-out') };
    const out = { duration: 180, easing: token('--ease-out', 'ease-out') };
    for (const p of this.shown()) {
      // From a card to its session again. The card's own fade is CSS (.pcd-body).
      if (prev.large && prev.large !== p.dataset.pane && from.has(p.dataset.pane!) && !p.classList.contains('carded')) p.querySelector(':scope > .plate')?.animate([{ opacity: 0 }, { opacity: 1 }], { ...out, duration: 120 });
      const b = to.get(p.dataset.pane!)!;
      const a = before(p.dataset.pane!);
      if (!a) {
        p.animate([{ opacity: 0 }, { opacity: 1 }], out);
        continue;
      }
      if (Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.w - b.w) + Math.abs(a.h - b.h) < 1) continue;
      this.move(p, a, b, time);
    }
  }

  componentWillUnmount() {
    for (const a of this.moving.values()) a.cancel();
  }

  /** The real width and height, never a scale: text must not stretch. --hold keeps what is inside at its final width, so it wraps once. */
  private move(p: HTMLElement, a: Box, b: Box, time: KeyframeAnimationOptions) {
    p.style.setProperty('--hold', `${b.w}px`);
    p.dataset.moving = '';
    const anim = p.animate(
      [
        { width: `${a.w}px`, height: `${a.h}px`, translate: `${a.x - b.x}px ${a.y - b.y}px` },
        { width: `${b.w}px`, height: `${b.h}px`, translate: '0px 0px' },
      ],
      time,
    );
    this.moving.set(p, anim);
    const done = () => {
      if (this.moving.get(p) !== anim) return;
      this.moving.delete(p);
      delete p.dataset.moving;
      p.style.removeProperty('--hold');
    };
    anim.onfinish = done;
    anim.oncancel = done;
  }

  render() {
    const { wins: _w, large: _l, ...main } = this.props;
    return <main ref={this.el} {...main} />;
  }
}
