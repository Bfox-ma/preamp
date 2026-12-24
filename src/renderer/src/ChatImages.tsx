// Images a reply names (mockups, screenshots) shown in the chat under it: one is a card (design M1: the picture,
// then Open / Show in folder / Copy path), several are a gallery (design M2: a card each with a Pick key that
// sends "I pick <name>"). Only paths written as inline code count; main reads them (images only, 12 MB at most).
import React, { useContext, useEffect, useRef, useState } from 'react';
import { DraftLane } from './Draft';

type Img = { url: string; w?: number; h?: number; path: string };
/** Read once per path for the window's life; a reply re-rendering does not read its images again. */
const cache = new Map<string, Promise<Img | undefined>>();
const IMG_CODE = /`([^`\n]+?\.(?:png|jpe?g|gif|webp|svg))`/gi;
const MAX = 6;

/** A pane listens for this and sends the text as your message (the gallery's Pick). detail = { laneId, text }. */
export const SEND_EVENT = 'quill:send-text';

/** Opens the in-app image viewer: detail = { laneId, path }. Clicking an image card or Ctrl+clicking an image path. */
export const VIEW_EVENT = 'quill:view-image';
export const viewImage = (laneId: string, path: string, pair?: string) => window.dispatchEvent(new CustomEvent(VIEW_EVENT, { detail: { laneId, path, pair } }));
export const IMAGE_PATH = /\.(png|jpe?g|gif|webp|svg)(?::\d+)?$/i;

/**
 * The in-app image viewer (App mounts one): the picture over the window, fitted; click it (or 1) for actual size and
 * scroll around, again (or 0) to fit. Esc or a click outside closes. Open in Photos, Show in folder, Copy path.
 */
export function ImageViewerHost() {
  const [at, setAt] = useState<{ laneId: string; path: string; pair?: string }>();
  const [actual, setActual] = useState(false);
  useEffect(() => {
    const fn = (e: Event) => {
      setActual(false);
      setAt((e as CustomEvent<{ laneId: string; path: string; pair?: string }>).detail);
    };
    window.addEventListener(VIEW_EVENT, fn);
    return () => window.removeEventListener(VIEW_EVENT, fn);
  }, []);
  useEffect(() => {
    if (!at) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAt(undefined);
      else if (e.key === '1') setActual(true);
      else if (e.key === '0') setActual(false);
      // A before / after pair (design 10B): Tab flips to the other.
      else if (e.key === 'Tab' && at.pair) setAt({ laneId: at.laneId, path: at.pair, pair: at.path });
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [at]);
  if (!at) return null;
  return <ImageViewer key={`${at.laneId}|${at.path}`} at={at} actual={actual} setActual={setActual} onClose={() => setAt(undefined)} />;
}

function ImageViewer({ at, actual, setActual, onClose }: { at: { laneId: string; path: string }; actual: boolean; setActual: (v: boolean) => void; onClose: () => void }) {
  const img = useImage(at.laneId, at.path.replace(/:\d+$/, ''));
  const name = baseName(at.path);
  return (
    <div className="iv" role="dialog" aria-modal="true" aria-label={name} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="iv-bar">
        <span className="iv-name" title={img?.path ?? at.path}>{name}</span>
        {img?.w ? <span className="iv-dim">{img.w} × {img.h}</span> : null}
        <span className="iv-grow" />
        <button className={`ci-btn${actual ? '' : ' ci-pri'}`} title="Fit to the window (0)" onClick={() => setActual(false)}>Fit</button>
        <button className={`ci-btn${actual ? ' ci-pri' : ''}`} title="Actual size (1)" onClick={() => setActual(true)}>100%</button>
        <span className="iv-sep" />
        <button className="ci-btn" onClick={() => void window.quill.openPathFromChat(at.laneId, at.path)}>Open in Photos</button>
        <button className="ci-btn" onClick={() => void navigator.clipboard.writeText(img?.path ?? at.path)}>Copy path</button>
        <button className="ci-btn" aria-label="Close (Esc)" title="Close (Esc)" onClick={onClose}>✕</button>
      </div>
      <div className={`iv-stage${actual ? ' iv-actual' : ''}`} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
        {img === null ? <span className="iv-note">Loading…</span> : img === undefined ? <span className="iv-note">Can't show this file</span> : <img src={img.url} alt={name} onClick={() => setActual(!actual)} />}
      </div>
    </div>
  );
}

export function imagePaths(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(IMG_CODE)) {
    const p = m[1].trim();
    if (!out.includes(p)) out.push(p);
    if (out.length >= MAX) break;
  }
  return out;
}

const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;

export function useImage(lane: string, path: string): Img | undefined | null {
  const [img, setImg] = useState<Img | undefined | null>(null);
  useEffect(() => {
    let live = true;
    const key = `${lane}|${path}`;
    let p = cache.get(key);
    if (!p) cache.set(key, (p = window.quill.readImageFromChat(lane, path).catch(() => undefined)));
    void p.then((x) => live && setImg(x));
    return () => {
      live = false;
    };
  }, [lane, path]);
  return img;
}

function ImageCard({ lane, path, pick }: { lane: string; path: string; pick?: boolean }) {
  const img = useImage(lane, path);
  if (img === undefined) return null; // not there, or not an image: the path in the text is enough
  const name = baseName(path);
  return (
    <figure className={`ci-card${pick ? ' ci-pick' : ''}`}>
      <button className="ci-shot" title="View it" onClick={() => viewImage(lane, path)}>
        {img ? <img src={img.url} alt={name} /> : <span className="ci-wait" />}
      </button>
      <figcaption className="ci-bar">
        <span className="ci-name" title={img?.path ?? path}>
          {pick ? name.replace(/\.\w+$/, '') : name}
          {!pick && img?.w ? <span className="ci-dim"> · {img.w} × {img.h}</span> : null}
        </span>
        {pick ? (
          <button className="ci-btn ci-pri" title={`Send "I pick ${name.replace(/\.\w+$/, '')}"`} onClick={() => window.dispatchEvent(new CustomEvent(SEND_EVENT, { detail: { laneId: lane, text: `I pick ${name.replace(/\.\w+$/, '')}` } }))}>
            Pick
          </button>
        ) : (
          <>
            <button className="ci-btn" onClick={() => viewImage(lane, path)}>View</button>
            <button className="ci-btn" onClick={() => void navigator.clipboard.writeText(img?.path ?? path)}>Copy path</button>
          </>
        )}
      </figcaption>
    </figure>
  );
}

/** Before / after pairs among a reply's images (x-before.png beside x-after.png), and the images left over. */
function pairsOf(paths: string[]): { pairs: [string, string][]; rest: string[] } {
  const pairs: [string, string][] = [];
  const used = new Set<string>();
  const stem = (p: string, word: string) => {
    const m = new RegExp(`^(.*?)[-_. ]${word}\\.\\w+$`, 'i').exec(p);
    return m ? m[1].toLowerCase() : undefined;
  };
  for (const p of paths) {
    const s = stem(p, 'before');
    if (s === undefined) continue;
    const after = paths.find((q) => stem(q, 'after') === s);
    if (after) {
      pairs.push([p, after]);
      used.add(p).add(after);
    }
  }
  return { pairs, rest: paths.filter((p) => !used.has(p)) };
}

/** A before / after pair (ADR 0027, design 10B): two tiles side by side with their labels, or one on the other behind a
 *  line you drag (Slider); a click opens the viewer on that one, Tab there flips to the other. */
function BeforeAfter({ lane, pair }: { lane: string; pair: [string, string] }) {
  const a = useImage(lane, pair[0]);
  const b = useImage(lane, pair[1]);
  const [slider, setSlider] = useState(false);
  if (a === undefined || b === undefined) return null;
  const tile = (img: Img | null, path: string, other: string, label: string, cls: string) => (
    <button className={`ba-tile ${cls}`} title="View it (Tab flips to the other)" onClick={() => viewImage(lane, path, other)}>
      <span className="ba-lab">{label}</span>
      {img ? <img src={img.url} alt={`${label}: ${baseName(path)}`} /> : <span className="ci-wait" />}
    </button>
  );
  return (
    <div className="ba-card">
      <div className="ba-bar" role="group" aria-label="Before and after">
        <button className={`rr-btn${slider ? '' : ' on'}`} aria-pressed={!slider} onClick={() => setSlider(false)}>Side by side</button>
        <button className={`rr-btn${slider ? ' on' : ''}`} aria-pressed={slider} disabled={!a || !b} onClick={() => setSlider(true)}>Slider</button>
      </div>
      {slider && a && b ? (
        <Wipe a={a} b={b} onView={(after) => viewImage(lane, pair[after ? 1 : 0], pair[after ? 0 : 1])} />
      ) : (
        <div className="ba-pair">
          {tile(a, pair[0], pair[1], 'BEFORE', 'before')}
          {tile(b, pair[1], pair[0], 'AFTER', 'after')}
        </div>
      )}
    </div>
  );
}

/** Before left of the line, after right of it. Drag anywhere to move the line (arrow keys on its handle); a press that
 *  does not move opens the side it was on. */
function Wipe({ a, b, onView }: { a: Img; b: Img; onView: (after: boolean) => void }) {
  const [at, setAt] = useState(50);
  const box = useRef<HTMLDivElement>(null);
  const press = useRef<{ x: number; moved: boolean } | undefined>(undefined);
  const pctOf = (x: number) => {
    const r = box.current!.getBoundingClientRect();
    return Math.max(0, Math.min(100, ((x - r.left) / Math.max(1, r.width)) * 100));
  };
  return (
    <div
      ref={box}
      className="ba-wipe"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        press.current = { x: e.clientX, moved: false };
      }}
      onPointerMove={(e) => {
        const p = press.current;
        if (!p) return;
        if (Math.abs(e.clientX - p.x) > 3) p.moved = true;
        if (p.moved) setAt(pctOf(e.clientX));
      }}
      onPointerUp={(e) => {
        const p = press.current;
        press.current = undefined;
        if (p && !p.moved && !(e.target as HTMLElement).closest('.ba-handle')) onView(pctOf(e.clientX) > at);
      }}
      onPointerCancel={() => (press.current = undefined)}
    >
      <img src={b.url} alt="After" draggable={false} />
      <img className="ba-over" src={a.url} alt="Before" draggable={false} style={{ clipPath: `inset(0 ${100 - at}% 0 0)` }} />
      <span className="ba-lab before">BEFORE</span>
      <span className="ba-lab after">AFTER</span>
      <span
        className="ba-handle"
        style={{ left: `${at}%` }}
        role="slider"
        tabIndex={0}
        aria-label="Before and after"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(at)}
        onKeyDown={(e) => {
          const d = e.key === 'ArrowLeft' ? -5 : e.key === 'ArrowRight' ? 5 : 0;
          if (!d) return;
          e.preventDefault();
          e.stopPropagation();
          setAt((v) => Math.max(0, Math.min(100, v + d)));
        }}
      />
    </div>
  );
}

/** Under a reply: its images as one card, or a gallery when it names several; before / after pairs side by side.
 *  Nothing while it is still streaming. */
export const ChatImages = React.memo(function ChatImages({ text }: { text: string }) {
  const lane = useContext(DraftLane);
  const all = imagePaths(text);
  if (!lane || !all.length) return null;
  const { pairs, rest: paths } = pairsOf(all);
  return (
    <>
      {pairs.map((pr) => (
        <BeforeAfter key={pr[0]} lane={lane} pair={pr} />
      ))}
      {paths.length === 1 ? (
        <div className="ci-one">
          <ImageCard lane={lane} path={paths[0]} />
        </div>
      ) : paths.length > 1 ? (
        <div className="ci-gallery">
          {paths.map((p) => (
            <ImageCard key={p} lane={lane} path={p} pick />
          ))}
        </div>
      ) : null}
    </>
  );
});
