// Injected into the renderer (Runtime.evaluate). Measures input -> first painted frame showing a change.
//
// arm(spec) installs capture-phase listeners for the start event(s) and polls the predicate once per
// animation frame. The latency is event.timeStamp (when the browser received the input, so queueing
// behind a busy main thread counts) to the end of the first frame in which the predicate holds: a
// MessageChannel task posted from that rAF callback runs after the frame's style/layout/paint.
// Long animation frames (LoAF, with script attribution), long tasks and Event Timing entries in the
// window are attached to each result.

export const PAGE_HELPER = String.raw`(() => {
  if (window.__perf) return 'already';
  const loaf = [], lt = [], evs = [];
  const obs = (type, fn, extra) => { try { new PerformanceObserver((l) => fn(l.getEntries())).observe({ type, buffered: true, ...extra }); } catch {} };
  obs('long-animation-frame', (es) => { for (const e of es) loaf.push({ start: e.startTime, dur: e.duration, block: e.blockingDuration, renderStart: e.renderStart, styleStart: e.styleAndLayoutStart,
    scripts: (e.scripts || []).map((s) => ({ fn: s.sourceFunctionName, src: (s.sourceURL || '').split('/').pop(), pos: s.sourceCharPosition, inv: s.invoker, type: s.invokerType, dur: s.duration, forced: s.forcedStyleAndLayoutDuration, start: s.startTime })) }); if (loaf.length > 5000) loaf.splice(0, 1000); });
  obs('longtask', (es) => { for (const e of es) lt.push({ start: e.startTime, dur: e.duration }); if (lt.length > 5000) lt.splice(0, 1000); });
  obs('event', (es) => { for (const e of es) evs.push({ name: e.name, start: e.startTime, dur: e.duration, ps: e.processingStart, pe: e.processingEnd }); if (evs.length > 5000) evs.splice(0, 1000); }, { durationThreshold: 16 });
  let mutRecords = 0, mutBatches = 0;
  new MutationObserver((r) => { mutRecords += r.length; mutBatches++; }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  const fn = (src) => new Function('init', 'return (' + src + ')');
  const arms = new Map();
  let seq = 0;
  const within = (a, b) => (x) => x.start + x.dur >= a && x.start <= b;

  function arm(spec) {
    const id = ++seq;
    let init;
    try { init = spec.snap ? fn(spec.snap)() : undefined; } catch (e) { init = undefined; }
    const pred = fn(spec.pred);
    const marks = Object.entries(spec.marks || {}).map(([k, src]) => [k, fn(src)]);
    let pre = false;
    try { pre = !!pred(init); } catch {}
    const st = { armedAt: performance.now(), start: null, listener: null, marks: {}, mut0: mutRecords, batches0: mutBatches };
    const onEv = (e) => { if (st.start == null) { st.listener = performance.now(); const ts = e.timeStamp; st.start = ts > 0 && ts <= st.listener && st.listener - ts < 10000 ? ts : st.listener; } };
    const types = spec.start || [];
    for (const t of types) window.addEventListener(t, onEv, { capture: true });
    const cleanup = () => { for (const t of types) window.removeEventListener(t, onEv, { capture: true }); };
    st.promise = new Promise((res) => {
      const tick = () => {
        const now = performance.now();
        if (st.start != null) {
          for (const [k, f] of marks) if (st.marks[k] == null) { try { if (f(init)) st.marks[k] = now; } catch {} }
          let ok = false;
          try { ok = !!pred(init); } catch {}
          if (ok) {
            const frame = now;
            const mc = new MessageChannel();
            mc.port1.onmessage = () => { cleanup(); res({ ok: true, frame, painted: performance.now() }); };
            mc.port2.postMessage(0);
            return;
          }
        }
        if (now - st.armedAt > spec.timeout) { cleanup(); res({ ok: false, error: st.start == null ? 'start event never seen' : 'predicate never true' }); return; }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    st.pre = pre;
    arms.set(id, st);
    return id;
  }

  async function result(id) {
    const st = arms.get(id);
    arms.delete(id);
    const r = await st.promise;
    const start = st.start ?? st.armedAt;
    const end = r.painted ?? performance.now();
    const inWin = within(start - 1, end);
    const lo = loaf.filter(inWin);
    const longs = lt.filter(inWin);
    const ev = evs.filter((e) => e.start >= start - 2 && e.start <= end);
    const marks = {};
    for (const [k, t] of Object.entries(st.marks)) marks[k] = t - start;
    return {
      ok: r.ok, error: r.error, preSatisfied: st.pre,
      ms: r.ok ? r.painted - start : null,
      queueMs: st.listener != null ? st.listener - start : null,
      marks,
      longTasks: longs.length, longTaskMs: longs.reduce((a, x) => a + x.dur, 0), maxTaskMs: longs.reduce((a, x) => Math.max(a, x.dur), 0),
      loafs: lo.map((x) => ({ dur: Math.round(x.dur), block: Math.round(x.block), scripts: x.scripts.filter((s) => s.dur >= 5).sort((a, b) => b.dur - a.dur).slice(0, 5).map((s) => ({ fn: s.fn, src: s.src, inv: s.inv, type: s.type, dur: Math.round(s.dur), forced: Math.round(s.forced || 0) })) })),
      events: ev.map((e) => ({ name: e.name, dur: e.dur, handlerMs: Math.round(e.pe - e.ps) })),
      mutations: mutRecords - st.mut0, mutationBatches: mutBatches - st.batches0,
    };
  }

  /** rAF intervals for ms milliseconds (frame pacing while something animates or scrolls). */
  function frames(ms) {
    return new Promise((res) => {
      const out = [];
      let last = performance.now();
      const t0 = last;
      const f = (ts) => { const now = performance.now(); out.push(now - last); last = now; if (now - t0 < ms) requestAnimationFrame(f); else res(out); };
      requestAnimationFrame(f);
    });
  }

  /** Background activity over ms milliseconds with no input: DOM mutations, long frames, long tasks. */
  function idle(ms) {
    const m0 = mutRecords, b0 = mutBatches, t0 = performance.now();
    return new Promise((res) => setTimeout(() => {
      const t1 = performance.now();
      const w = within(t0, t1);
      const lo = loaf.filter(w), longs = lt.filter(w);
      res({ ms: t1 - t0, mutations: mutRecords - m0, mutationBatches: mutBatches - b0, loafs: lo.length, loafMs: lo.reduce((a, x) => a + x.dur, 0), longTasks: longs.length, longTaskMs: longs.reduce((a, x) => a + x.dur, 0) });
    }, ms));
  }

  window.__perf = { arm, result, frames, idle };
  return 'installed';
})()`;
