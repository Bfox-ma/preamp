// A ```mermaid block as its diagram (ADR 0027, docs/systems/chat-transcript.md). The library loads with the first
// diagram a window shows, never before. It draws in the colours around it (the Display of its pane, the Chassis), and its picture is shown as an <img>,
// so nothing in a diagram can run or load anything. Text it cannot read stays a code block with a quiet note.
import React, { useEffect, useRef, useState } from 'react';
import { svgSize, svgUrl } from '../../core/renderers';
import { Rack } from './Renderers';
import { CodeBlock } from './Rich';
import { useLookKey } from './Themes';
import { CopyButton, Modal, ModalClose } from './ui';
import { Views } from './VisualRenderers';

/** A Studio token, as it is inside `host`, as a plain rgb() colour, which is what the library can mix. */
function token(name: string, host: Element): string {
  const el = document.createElement('span');
  el.style.color = `var(${name})`;
  host.append(el);
  const c = getComputedStyle(el).color;
  el.remove();
  return c;
}
const colours = (host: Element) => {
  const [ink, dim, line, silver, win, box, low] = ['--ink-0', '--ink-3', '--ink-4', '--hf-silver', '--st-win', '--line-3', '--line-1'].map((n) => token(n, host));
  return {
    darkMode: true, background: win, textColor: ink, titleColor: ink, lineColor: dim, edgeLabelBackground: win,
    primaryColor: box, primaryTextColor: ink, primaryBorderColor: silver,
    secondaryColor: low, secondaryTextColor: ink, secondaryBorderColor: line,
    tertiaryColor: win, tertiaryTextColor: ink, tertiaryBorderColor: line,
    noteBkgColor: low, noteTextColor: ink, noteBorderColor: line, clusterBkg: win, clusterBorder: line,
  };
};

let seq = 0;
/** Drawn diagrams by colours and source, so a reply that ends or scrolls back does not draw again. */
const drawn = new Map<string, Promise<string>>();
/** The library has one configuration for the window, so diagrams draw one at a time, each with its own colours. */
let queue: Promise<unknown> = Promise.resolve();
function draw(src: string, themeVariables: ReturnType<typeof colours>): Promise<string> {
  const key = `${JSON.stringify(themeVariables)}\n${src}`;
  let p = drawn.get(key);
  if (!p) {
    p = queue.then(async () => {
      const { default: mermaid } = await import('mermaid');
      mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: 'base', suppressErrorRendering: true, fontFamily: '"Segoe UI", system-ui, sans-serif', themeVariables });
      return (await mermaid.render(`mm-${++seq}`, src)).svg;
    });
    queue = p.catch(() => {});
    drawn.set(key, p);
    if (drawn.size > 60) drawn.delete(drawn.keys().next().value!);
  }
  return p;
}

export function MermaidRack({ src }: { src: string }) {
  const look = useLookKey();
  const host = useRef<HTMLDivElement>(null);
  const [got, setGot] = useState<{ svg?: string; error?: string }>({});
  const [view, setView] = useState<'Diagram' | 'Source'>('Diagram');
  const [wide, setWide] = useState(false);
  useEffect(() => {
    if (!host.current) return;
    let live = true;
    draw(src, colours(host.current)).then((svg) => live && setGot({ svg }), (e: Error) => live && setGot({ error: String(e.message).split('\n')[0] }));
    return () => {
      live = false;
    };
  }, [src, look]);
  const { svg, error } = got;
  const size = svg ? svgSize(svg) : undefined;
  const body = !svg ? (
    <>
      <CodeBlock code={src} lang="mermaid" />
      {error && <div className="vr-quiet">Not drawn: {error}</div>}
    </>
  ) : (
    <Rack name="Diagram" lamp="var(--hf-silver)" className="vr-svg">
      {view === 'Diagram' ? (
        <button className="vr-pic" title="Open wide" onClick={() => setWide(true)}>
          <img src={svgUrl(svg)} alt="Diagram" width={size?.w} />
        </button>
      ) : (
        <CodeBlock code={src} lang="mermaid" />
      )}
      <div className="rr-row rr-tfoot">
        <Views label="Show" of={['Diagram', 'Source']} at={view} onPick={setView} />
        <span className="rr-grow" />
        <CopyButton className="rr-btn" label="Copy SVG" title="Copy the diagram as SVG" text={() => svg} />
        <button className="rr-btn" onClick={() => setWide(true)}>
          Open wide
        </button>
      </div>
      {wide && <WideDiagram svg={svg} size={size ?? { w: 800, h: 600 }} onClose={() => setWide(false)} />}
    </Rack>
  );
  // Always the same element around it: the colours are read from here.
  return (
    <div ref={host} className="vr-host">
      {body}
    </div>
  );
}

/** The diagram in a window: fitted, or zoomed (the keys, or Ctrl + wheel) and scrolled. */
function WideDiagram({ svg, size, onClose }: { svg: string; size: { w: number; h: number }; onClose: () => void }) {
  const stage = useRef<HTMLDivElement>(null);
  /** undefined: fitted to the window. */
  const [zoom, setZoom] = useState<number>();
  const [fit, setFit] = useState(1);
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const measure = () => setFit(Math.max(0.05, Math.min((el.clientWidth - 24) / size.w, (el.clientHeight - 24) / size.h, 3)));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [size.w, size.h]);
  const at = zoom ?? fit;
  const by = (f: number) => setZoom((z) => Math.max(0.1, Math.min(6, (z ?? fit) * f)));
  const byRef = useRef(by);
  byRef.current = by;
  useEffect(() => {
    const el = stage.current;
    // Not React's onWheel: that one cannot stop the window's own Ctrl + wheel zoom.
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      e.stopPropagation();
      byRef.current(e.deltaY < 0 ? 1.15 : 1 / 1.15);
    };
    el?.addEventListener('wheel', wheel, { passive: false });
    return () => el?.removeEventListener('wheel', wheel);
  }, []);
  return (
    <Modal label="Diagram" wide className="vr-wide" onClose={onClose}>
      <div className="vr-wbar">
        <span className="rr-lab rr-grow">Diagram</span>
        <span className="rr-dim">{Math.round(at * 100)}%</span>
        <button className="rr-btn" aria-label="Zoom out" onClick={() => by(1 / 1.25)}>-</button>
        <button className="rr-btn" aria-label="Zoom in" onClick={() => by(1.25)}>+</button>
        <button data-autofocus className={`rr-btn${zoom === undefined ? ' on' : ''}`} onClick={() => setZoom(undefined)}>Fit</button>
        <ModalClose onClose={onClose} />
      </div>
      <div ref={stage} className="vr-stage">
        <img src={svgUrl(svg)} alt="Diagram" style={{ width: size.w * at, height: size.h * at }} />
      </div>
    </Modal>
  );
}
