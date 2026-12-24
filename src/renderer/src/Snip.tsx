// Snip (docs/systems/composer-and-keys.md): a picture of the screen (Ctrl+Shift+X) over the whole window;
// drag a rectangle and that part goes to the prompt as [Image #N]. Enter takes all of it, Esc closes. Nothing
// is saved anywhere.
import React, { useEffect, useRef, useState } from 'react';
import { cropOf, fitIn, type Drag } from './snipRect';

export type SnipShot = { name: string; png: Uint8Array };
/** What to snip and for whom. */
export type SnipAsk = { laneId: string; shots: SnipShot[] };
/** The prompt's Snip key: the screen, for this session (detail: its id), as Ctrl+Shift+X does. */
export const SNIP_ASK_EVENT = 'quill:snip-ask';

export function Snip({ ask, onDone, onClose }: { ask: SnipAsk; onDone: (blob: Blob) => void; onClose: () => void }) {
  const [at, setAt] = useState(0);
  const [img, setImg] = useState<ImageBitmap>();
  const [drag, setDrag] = useState<Drag>();
  const [box, setBox] = useState({ w: window.innerWidth, h: window.innerHeight });
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const was = document.activeElement as HTMLElement | null;
    root.current?.focus();
    const size = () => setBox({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', size);
    return () => {
      window.removeEventListener('resize', size);
      was?.focus?.();
    };
  }, []);
  useEffect(() => {
    let live = true;
    let made: ImageBitmap | undefined;
    createImageBitmap(new Blob([ask.shots[at].png as BlobPart], { type: 'image/png' })).then(
      (b) => (live ? setImg((made = b)) : b.close()),
      () => live && onClose(),
    );
    return () => {
      live = false;
      setImg(undefined);
      made?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ask, at]);
  const shown = img ? fitIn({ w: img.width, h: img.height }, box) : { w: 0, h: 0 };
  useEffect(() => {
    if (img && canvas.current) canvas.current.getContext('2d')?.drawImage(img, 0, 0);
  }, [img]);
  const take = (r: { x: number; y: number; w: number; h: number }) => {
    if (!img) return;
    const c = document.createElement('canvas');
    c.width = r.w;
    c.height = r.h;
    c.getContext('2d')!.drawImage(img, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
    c.toBlob((b) => (b ? onDone(b) : onClose()), 'image/png');
  };
  const pos = (e: React.PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  return (
    <div
      ref={root}
      className="snip"
      role="dialog"
      aria-modal="true"
      aria-label="Snip: drag a rectangle"
      tabIndex={-1}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Tab') return e.preventDefault();
        if (e.key === 'Escape') onClose();
        else if (e.key === 'Enter' && img) take({ x: 0, y: 0, w: img.width, h: img.height });
        else if (/^[1-9]$/.test(e.key) && ask.shots[+e.key - 1]) setAt(+e.key - 1);
        else return;
        e.preventDefault();
      }}
      onPointerDown={(e) => {
        if (e.button !== 0) return onClose();
        if (!img || (e.target as HTMLElement).closest('button')) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        const [x, y] = pos(e);
        setDrag({ x0: x, y0: y, x1: x, y1: y });
      }}
      onPointerMove={(e) => {
        if (!drag) return;
        const [x1, y1] = pos(e);
        setDrag({ ...drag, x1, y1 });
      }}
      onPointerUp={() => {
        const r = drag && img && cropOf(drag, shown, { w: img.width, h: img.height });
        setDrag(undefined);
        if (r) take(r);
      }}
      onPointerCancel={() => setDrag(undefined)}
    >
      <div className="snip-pic" style={{ width: shown.w, height: shown.h }}>
        {img && <canvas ref={canvas} width={img.width} height={img.height} />}
        {drag && <i className="snip-sel" style={{ left: Math.min(drag.x0, drag.x1), top: Math.min(drag.y0, drag.y1), width: Math.abs(drag.x1 - drag.x0), height: Math.abs(drag.y1 - drag.y0) }} />}
      </div>
      {!drag && (
        <div className="snip-bar">
          {ask.shots.length > 1 &&
            ask.shots.map((s, i) => (
              <button key={i} className={i === at ? 'on' : ''} aria-pressed={i === at} onClick={() => setAt(i)}>
                {s.name}
              </button>
            ))}
          <span>Drag to snip · Enter takes it all · Esc cancels</span>
        </div>
      )}
    </div>
  );
}
