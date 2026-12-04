import type { FrameScript } from '../../document/src';

/** Compile unconditional transport statements to data. Other JavaScript belongs to the script runtime. */
export function publishedFrameTransport(source: string): 'stop' | 'play' | undefined {
  const tokens = /\s+|\/\/[^\r\n\u2028\u2029]*|\/\*[\s\S]*?\*\/|[a-zA-Z_$][\w$]*|[.();]/gy;
  const call = ['timeline', '.', '', '(', ')'];
  let position = 0, separator = true;
  let action: 'stop' | 'play' | undefined;
  for (let offset = 0; offset < source.length;) {
    const match = tokens.exec(source);
    if (!match) return;
    offset = tokens.lastIndex;
    const token = match[0];
    if (token.startsWith('/') || /^\s/.test(token)) {
      if (/[\r\n\u2028\u2029]/.test(token)) separator = true;
      continue;
    }
    if (position === 0 && token === ';') { separator = true; continue; }
    if (position === 2) {
      if (token !== 'stop' && token !== 'play') return;
      action = token;
    } else if (token !== call[position] || (position === 0 && !separator)) {
      return;
    }
    position = (position + 1) % call.length;
    separator = false;
  }
  return position === 0 ? action : undefined;
}

export function publishedStopFrames(scripts: readonly FrameScript[] = []) {
  return scripts.filter(script => publishedFrameTransport(script.source) === 'stop').map(script => script.frame).sort((a, b) => a - b);
}

/** Consume the first stop crossed, even when rendering skips frames or crosses a loop. */
export function createFrameStopCursor(frames: readonly number[], duration: number) {
  let next = 0, cycleStart = 0;
  return {
    reset() { next = 0; cycleStart = 0; },
    visit(target: number) {
      const frame = frames[next];
      if (frame === undefined || cycleStart + frame > target) return;
      const stop = cycleStart + frame;
      if (++next === frames.length) {
        next = 0;
        cycleStart += duration;
      }
      return stop;
    },
  };
}

/** The silent web player starts immediately. A stopped root can resume from its own frame. */
export function playWithFrameStops(canvas: HTMLCanvasElement, button: HTMLButtonElement, fps: number, duration: number,
  stops: ReturnType<typeof createFrameStopCursor>, draw: (time: number, frame: number, tick: number) => void) {
  let origin = performance.now(), held: number | undefined;
  const started = origin;
  function paint(now: number) {
    const target = held ?? Math.max(0, Math.floor((now - origin) * fps / 1000));
    if (held === undefined) held = stops.visit(target);
    const position = held ?? target;
    draw(0, position % duration, Math.floor((now - started) * fps / 1000));
    canvas.dataset.frame = String(position % duration);
    button.hidden = held === undefined;
    requestAnimationFrame(paint);
  }
  button.onclick = () => {
    if (held === undefined) return;
    origin = performance.now() - held * 1000 / fps;
    held = undefined;
  };
  button.disabled = false;
  requestAnimationFrame(paint);
}
