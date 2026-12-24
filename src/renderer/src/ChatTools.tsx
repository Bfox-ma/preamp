// Small tools over the transcript (docs/systems/chat-transcript.md): the find bar (Ctrl+F) and the Quote pill above a
// selection. Both hang in .transcript-wrap over the scroller. The search itself is Pane's (transcript mode's / shares it).
import { useEffect, useRef, useState } from 'react';
import { Ico } from './icons';
import { useUserScroll } from './TurnBar';

/** focus: goes up each time Ctrl+F is pressed; the field takes the keyboard with its text selected. */
export function FindBar({ q, at, n, low, focus, onQuery, onStep, onClose }: { q: string; at: number; n: number; low: boolean; focus: number; onQuery: (q: string) => void; onStep: (d: 1 | -1) => void; onClose: () => void }) {
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => {
    box.current?.focus();
    box.current?.select();
  }, [focus]);
  return (
    <div className={`tx-find${low ? ' low' : ''}`} role="search">
      <input
        ref={box}
        value={q}
        placeholder="Find in this chat"
        aria-label="Find in this chat"
        spellCheck={false}
        onChange={(e) => onQuery(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') (e.preventDefault(), onStep(e.shiftKey ? -1 : 1));
          else if (e.key === 'Escape') (e.preventDefault(), onClose());
          else if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f') (e.preventDefault(), e.currentTarget.select());
        }}
      />
      <span className="tx-find-n" role="status">{n ? at + 1 : 0} / {n}</span>
      <button className="icon-btn" aria-label="Previous match" title="Previous (Shift+Enter)" disabled={!n} onClick={() => onStep(-1)}><Ico n="chevron-up" /></button>
      <button className="icon-btn" aria-label="Next match" title="Next (Enter)" disabled={!n} onClick={() => onStep(1)}><Ico n="chevron-down" /></button>
      <button className="icon-btn" aria-label="Close find" title="Close (Esc)" onClick={onClose}><Ico n="close" /></button>
    </div>
  );
}

/** Quote, above what you selected in the transcript: the passage goes into the prompt as a quote to answer. */
export function QuotePill({ scroll, onQuote }: { scroll: HTMLElement | null; onQuote: (text: string) => void }) {
  const [at, setAt] = useState<{ x: number; y: number; text: string }>();
  /** The selection when it is text of this transcript, and where the pill goes. */
  const read = () => {
    const sel = window.getSelection();
    const wrap = scroll?.parentElement;
    if (!scroll || !wrap || !sel || sel.isCollapsed || !scroll.contains(sel.anchorNode) || !scroll.contains(sel.focusNode)) return undefined;
    const from = sel.anchorNode instanceof Element ? sel.anchorNode : sel.anchorNode?.parentElement;
    const text = sel.toString();
    if (!text.trim() || from?.closest('input, textarea, .pcard')) return undefined;
    const r = sel.getRangeAt(0).getBoundingClientRect();
    const w = wrap.getBoundingClientRect();
    if (r.bottom < w.top || r.top > w.bottom) return undefined;
    return { x: Math.max(8, Math.min(w.width - 72, r.left - w.left)), y: Math.max(6, r.top - w.top - 30), text };
  };
  const readRef = useRef(read);
  readRef.current = read;
  useEffect(() => {
    // Shown once the drag ends; gone as soon as nothing is selected.
    let t: ReturnType<typeof setTimeout> | undefined;
    const up = () => (clearTimeout(t), (t = setTimeout(() => setAt(readRef.current()), 0)));
    const change = () => window.getSelection()?.isCollapsed !== false && setAt(undefined);
    document.addEventListener('mouseup', up);
    document.addEventListener('selectionchange', change);
    return () => {
      clearTimeout(t);
      document.removeEventListener('mouseup', up);
      document.removeEventListener('selectionchange', change);
    };
  }, []);
  useUserScroll(scroll, !!at, () => setAt(undefined), () => setAt(readRef.current()));
  if (!at) return null;
  return (
    <button
      className="tx-quote"
      style={{ left: at.x, top: at.y }}
      title="Quote this in the prompt"
      onMouseDown={(e) => e.preventDefault()}
      onMouseUp={(e) => e.stopPropagation()}
      onClick={() => {
        onQuote(at.text);
        window.getSelection()?.removeAllRanges();
        setAt(undefined);
      }}
    >
      Quote
    </button>
  );
}
