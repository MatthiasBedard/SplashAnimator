/**
 * Opt-in timing readout for finding slowdowns on a device (open the editor with
 * `?perf` in the address). It shows, while you draw:
 * - per stroke: the slowest frame during the stroke and the pause after releasing it;
 * - while idle: how long the page was busy with nothing being drawn (background work);
 * - how many shapes the project holds, how large its saved text is, and the page's memory.
 * Earliest and latest strokes are shown side by side so growth over a session is visible.
 */
/** `text`: length of the project's saved text, in characters. */
export type PerfReadoutSize = { shapes: number; text: number };

type Stroke = { worst: number; slow: number; pause: number; at: number };

export function perfReadoutRequested() {
  return typeof location !== 'undefined' && new URLSearchParams(location.search).has('perf');
}

export function startPerfReadout(size: () => PerfReadoutSize | undefined) {
  const box = document.createElement('div');
  box.setAttribute('aria-hidden', 'true');
  box.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:2147483647;pointer-events:none;'
    + 'font:12px/1.35 ui-monospace,monospace;white-space:pre;color:#fff;background:rgba(0,0,0,.72);'
    + 'padding:6px 8px;border-radius:6px;max-width:96vw';
  document.body.append(box);

  const started = performance.now();
  const strokes: Stroke[] = [];
  let down = false;
  let current: { worst: number; slow: number } | undefined;
  let released: { stroke: Stroke; until: number } | undefined;
  let lastUp = -Infinity;
  let last = performance.now();
  // Busy time with no stroke in progress or just finished: [time, ms] per long task.
  const idleBusy: [number, number][] = [];
  const strokeBusy: [number, number][] = [];

  const frame = () => {
    const now = performance.now(), gap = now - last;
    last = now;
    if (current) {
      current.worst = Math.max(current.worst, gap);
      if (gap > 34) current.slow++;
    }
    if (released) {
      if (now <= released.until) released.stroke.pause = Math.max(released.stroke.pause, gap);
      else released = undefined;
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);

  const onDown = () => {
    down = true;
    current = { worst: 0, slow: 0 };
    released = undefined;
  };
  const onUp = () => {
    if (!down || !current) return;
    down = false;
    const stroke = { worst: current.worst, slow: current.slow, pause: 0, at: performance.now() };
    current = undefined;
    strokes.push(stroke);
    if (strokes.length > 400) strokes.splice(10, strokes.length - 400);
    // A pause after release shows in the first second.
    released = { stroke, until: performance.now() + 1000 };
    lastUp = performance.now();
  };
  window.addEventListener('pointerdown', onDown, true);
  window.addEventListener('pointerup', onUp, true);
  window.addEventListener('pointercancel', onUp, true);

  let observer: PerformanceObserver | undefined;
  try {
    observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const quiet = !down && entry.startTime - lastUp > 1500;
        (quiet ? idleBusy : strokeBusy).push([entry.startTime, entry.duration]);
      }
    });
    observer.observe({ type: 'longtask', buffered: false });
  } catch { /* Long tasks are not reported by this browser. */ }

  const recent = (list: [number, number][], window: number) => {
    const from = performance.now() - window;
    while (list.length && list[0][0] < from) list.shift();
    return list.reduce((sum, [, ms]) => sum + ms, 0);
  };
  const average = (list: Stroke[], key: keyof Stroke) =>
    list.length ? Math.round(list.reduce((sum, s) => sum + s[key], 0) / list.length) : 0;
  const memory = () => {
    const used = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize;
    return used === undefined ? 'n/a' : `${Math.round(used / 1e6)} MB`;
  };

  let sized: PerfReadoutSize | undefined;
  let sizedAt = 0;
  const timer = setInterval(() => {
    const now = performance.now();
    if (now - sizedAt > 2000 && !down) {
      sizedAt = now;
      try { sized = size(); } catch { sized = undefined; }
    }
    const first = strokes.slice(0, 10), latest = strokes.slice(-10);
    const lastStroke = strokes.at(-1);
    const minutes = ((now - started) / 60000).toFixed(1);
    box.textContent = [
      `perf  ${minutes} min · ${strokes.length} strokes`,
      lastStroke
        ? `last stroke: slowest frame ${Math.round(lastStroke.worst)} ms, ${lastStroke.slow} slow, pause after ${Math.round(lastStroke.pause)} ms`
        : 'last stroke: -',
      `first 10: slowest ${average(first, 'worst')} ms, pause ${average(first, 'pause')} ms`,
      `last 10:  slowest ${average(latest, 'worst')} ms, pause ${average(latest, 'pause')} ms`,
      `busy while idle (10 s): ${Math.round(recent(idleBusy, 10000))} ms` + (observer ? '' : ' (not measurable here)'),
      `busy while drawing (10 s): ${Math.round(recent(strokeBusy, 10000))} ms`,
      `project: ${sized ? `${sized.shapes} shapes, ${Math.round(sized.text / 1000)} KB` : '-'} · memory ${memory()}`,
    ].join('\n');
  }, 500);

  return () => {
    clearInterval(timer);
    observer?.disconnect();
    window.removeEventListener('pointerdown', onDown, true);
    window.removeEventListener('pointerup', onUp, true);
    window.removeEventListener('pointercancel', onUp, true);
    box.remove();
  };
}
