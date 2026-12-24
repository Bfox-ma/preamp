// Snip's arithmetic, no DOM: a drag over a picture drawn to fit, as a rectangle in the picture's own pixels.
export type Box = { w: number; h: number };
export type Drag = { x0: number; y0: number; x1: number; y1: number };

/** The size a picture is drawn at to fit a box: never enlarged. */
export function fitIn(img: Box, box: Box): Box {
  const k = Math.min(1, box.w / img.w, box.h / img.h);
  return { w: img.w * k, h: img.h * k };
}
/** The dragged part (any direction, clamped to the picture) in image pixels; undefined for a click or a sliver. */
export function cropOf(d: Drag, shown: Box, img: Box): { x: number; y: number; w: number; h: number } | undefined {
  const clamp = (v: number, max: number) => Math.min(max, Math.max(0, v));
  const [l, r] = [d.x0, d.x1].map((v) => clamp(v, shown.w)).sort((a, b) => a - b);
  const [t, b] = [d.y0, d.y1].map((v) => clamp(v, shown.h)).sort((a, b) => a - b);
  if (r - l < 5 || b - t < 5) return undefined;
  const k = img.w / shown.w;
  const x = Math.round(l * k);
  const y = Math.round(t * k);
  return { x, y, w: Math.max(1, Math.min(img.w - x, Math.round((r - l) * k))), h: Math.max(1, Math.min(img.h - y, Math.round((b - t) * k))) };
}
