import type { MovieData } from '../movie';
import { core } from './core';
import { DisplayObject, DisplayObjectContainer, Drawing } from './display';
import { MovieClip } from './movieclip';
import { browser } from './open';
import type { play, PlayerOptions } from './player';
import { stage } from './stage';
import { store } from './storage';

/** What a movie being tested tells the editor. Program lines count from 1. */
export type TestMessage =
  | { type: 'ready' }
  | { type: 'log'; level: 'log' | 'warn' | 'error'; text: string }
  | { type: 'error'; message: string; frames: { line: number; column: number; name: string }[] }
  | { type: 'break'; id: number; self: InspectedValue[]; variables: InspectedValue[]; frames: { line: number; column: number; name: string }[] }
  | { type: 'state'; fps: number; work: number; draws: number; objects: number; textures: number; frame: number; frames: number; scene: string; paused: boolean; memory: number }
  | { type: 'tree'; nodes: InspectedNode[] }
  | { type: 'details'; id: number; values: InspectedValue[] }
  | { type: 'save'; key: string; text: string | null }
  | { type: 'open'; url: string; target: string }
  | { type: 'answer'; text: string; failed: boolean }
  | { type: 'restart' };
/** What the editor can ask. */
export type TestCommand =
  | { type: 'pause' } | { type: 'resume' } | { type: 'step' }
  | { type: 'speed'; value: number }
  | { type: 'breaks'; off: number[] }
  | { type: 'inspect'; on: boolean; select?: number }
  | { type: 'set'; id: number; name: string; value: unknown }
  | { type: 'run'; text: string };
export interface InspectedNode { id: number; depth: number; name: string; kind: string; visible: boolean }
export interface InspectedValue { name: string; value: string; edit?: 'number' | 'text' | 'boolean' }

const numbers = new WeakMap<object, number>(), objects = new Map<number, WeakRef<DisplayObject>>();
let serial = 0;
const numberOf = (o: DisplayObject): number => {
  let n = numbers.get(o);
  if (!n) {
    numbers.set(o, (n = ++serial));
    objects.set(n, new WeakRef(o));
  }
  return n;
};
/** A value as text, as deep as is useful to read. */
function show(value: unknown, depth = 2, bare = false): string {
  if (typeof value === 'string') return bare ? value : JSON.stringify(value.length > 500 ? value.slice(0, 500) + '…' : value);
  if (typeof value === 'number' && !Number.isInteger(value)) return String(Math.round(value * 1e6) / 1e6);
  if (typeof value === 'function') return value.name ? `function ${value.name}` : 'function';
  if (typeof value !== 'object' || value === null) return String(value);
  if (value instanceof DisplayObject) return value.toString();
  if (value instanceof Error) return String(value);
  if (Array.isArray(value)) return depth ? `[${value.slice(0, 30).map((v) => show(v, depth - 1)).join(', ')}${value.length > 30 ? `, … ${value.length} items` : ''}]` : `Array(${value.length})`;
  const kind = value.constructor?.name ?? 'Object';
  if (value instanceof Map || value instanceof Set) return `${kind}(${value.size})`;
  if (bare && Object.hasOwn(value.constructor?.prototype ?? {}, 'toString') && kind !== 'Object') return String(value);
  if (!depth) return kind === 'Object' ? '{…}' : kind;
  const entries = Object.entries(value).filter(([k]) => k[0] !== '$');
  return `${kind === 'Object' ? '' : kind + ' '}{${entries.slice(0, 20).map(([k, v]) => `${k}: ${show(v, depth - 1)}`).join(', ')}${entries.length > 20 ? ', …' : ''}}`;
}
const read = (get: () => unknown): string => {
  try {
    return show(get());
  } catch {
    return '(not set yet)';
  }
};
function details(o: DisplayObject): InspectedValue[] {
  const out: InspectedValue[] = [], any = o as unknown as Record<string, unknown>;
  const add = (name: string, edit = true) => {
    const value = any[name], kind = typeof value;
    out.push({ name, value: kind === 'string' ? String(value) : show(value), ...(edit && (kind === 'number' || kind === 'boolean' || kind === 'string') ? { edit: kind === 'string' ? 'text' : (kind as 'number') } : {}) });
  };
  for (const name of ['name', 'x', 'y', 'width', 'height', 'scaleX', 'scaleY', 'rotation', 'alpha', 'visible']) add(name);
  if (o instanceof MovieClip) for (const name of ['currentFrame', 'totalFrames', 'currentLabel', 'isPlaying']) add(name, false);
  if ('text' in o) add('text');
  // Variables of the timeline and fields of the class.
  for (const name of Object.keys(o)) if (!/^[$_]/.test(name) && !out.some((v) => v.name === name)) add(name);
  return out;
}

/** Play a movie in the test window. @internal */
export function test(player: { play: typeof play }, api: object, movie: MovieData, source: string, options: PlayerOptions & { saved: Record<string, string>; stopOnError?: boolean }): void {
  const send = (message: TestMessage): void => parent.postMessage({ splash: message }, '*');
  // Built-in classes lost their names when the player was made small.
  for (const [name, value] of Object.entries(api)) if (typeof value === 'function' && value.prototype) Object.defineProperty(value, 'name', { value: name });
  // ---- Output
  let written = 0;
  const log = (level: 'log' | 'warn' | 'error', values: unknown[]): void => {
    if (++written < 500) send({ type: 'log', level, text: values.map((v) => show(v, 2, true)).join(' ').slice(0, 10_000) });
    else if (written === 500) send({ type: 'log', level: 'warn', text: 'Too much output: some of it is left out.' });
  };
  setInterval(() => (written = 0), 1000);
  core.log = (...values) => log('log', values);
  const line = (stack: string | undefined): { line: number; column: number; name: string }[] =>
    (stack ?? '').split('\n').flatMap((text) => {
      const m = /splash-scripts\.js:(\d+):(\d+)/.exec(text);
      return m ? [{ line: +m[1] - first, column: +m[2], name: (/at (?:new |async )?([^\s(]+) \(/.exec(text) ?? /^([^@/]+)@/.exec(text))?.[1] ?? '' }] : [];
    });
  const seen = new Map<string, number>();
  let trying = false;
  const fail = (error: unknown): void => {
    const e = error as Error, message = e?.message ? `${e.name}: ${e.message}` : show(error), frames = line(e?.stack);
    // An error in every frame is told a few times, not sixty times a second.
    const key = message + frames[0]?.line, times = (seen.get(key) ?? 0) + 1;
    seen.set(key, times);
    if (times <= 3) send({ type: 'error', message: times === 3 ? `${message} (more of these are left out)` : message, frames });
    if (options.stopOnError) stage.pause();
  };
  addEventListener('error', (e) => {
    if (trying) e.preventDefault();
    else fail(e.error ?? e.message);
  });
  addEventListener('unhandledrejection', (e) => fail(e.reason));
  Object.assign(console, { log: core.log, info: core.log, warn: (...v: unknown[]) => log('warn', v), error: (...v: unknown[]) => log('error', v) });
  // ---- What a sandboxed page can't do itself
  const saved = new Map(Object.entries(options.saved));
  store.read = (key) => saved.get(key) ?? null;
  store.write = (key, text) => {
    if (text === null) saved.delete(key);
    else saved.set(key, text);
    send({ type: 'save', key, text });
    return true;
  };
  browser.open = (url, target) => send({ type: 'open', url, target });
  // ---- The scripts, as a program of their own so that errors tell their lines
  const script = document.createElement('script');
  script.text = source;
  document.head.append(script);
  const page = window as unknown as { $at?: string; $code?: (s: object, loop: () => void, stop: (id: number, self: () => unknown, variables: Record<string, () => unknown>) => void) => ReturnType<Parameters<typeof play>[1]> };
  const first = +(/splash-scripts\.js:(\d+)/.exec(page.$at ?? '')?.[1] ?? 1);
  let turns = 0, since = 0;
  const loop = (): void => {
    if (++turns < 50_000) return;
    turns = 0;
    if (!since) {
      since = performance.now();
      setTimeout(() => (since = 0));
    } else if (performance.now() - since > 3000) {
      since = 0;
      throw Error('This loop ran for more than 3 seconds without an end, so it was stopped.');
    }
  };
  /** A line typed into the console as a function. A script element, as the page allows no `eval`. */
  const understand = (text: string): ((this: unknown, scope: object) => unknown) | undefined => {
    const made = window as unknown as { $line?: (scope: object) => unknown }, script = document.createElement('script');
    made.$line = undefined;
    script.text = `window.$line=function($){with($){${text}\n}}`;
    trying = true;
    document.head.append(script);
    trying = false;
    script.remove();
    return made.$line;
  };
  const off = new Set<number>();
  let skip = -1;
  const stop = (id: number, self: () => unknown, variables: Record<string, () => unknown>): void => {
    if (off.has(id) || stage.paused || core.tick === skip) return;
    stage.pause();
    let own: InspectedValue[] = [];
    try {
      const o = self();
      if (o instanceof DisplayObject) own = details(o);
      else if (o && typeof o === 'object') own = Object.keys(o).filter((k) => !/^[$_]/.test(k)).map((name) => ({ name, value: read(() => (o as Record<string, unknown>)[name]) }));
    } catch {
      // `this` isn't there yet in a constructor.
    }
    send({ type: 'break', id, self: own, variables: Object.entries(variables).map(([name, get]) => ({ name, value: read(get) })), frames: line(Error().stack).slice(0, 20) });
    report();
  };

  // ---- State, and what the editor asks
  let work = 0, steps = 0, looking = false, selected = 0, ready = false;
  const frame = document.createElement('div');
  frame.style.cssText = 'position:fixed;pointer-events:none;border:1px solid #f0f;box-shadow:0 0 0 1px #fff;display:none';
  const step = stage._step.bind(stage);
  stage._step = (delta: number): void => {
    const began = performance.now();
    step(delta);
    work += performance.now() - began;
    steps++;
    if (looking) outline();
  };
  function outline(): void {
    const o = objects.get(selected)?.deref(), canvas = stage._canvas;
    if (!o?.stage || !canvas) return void (frame.style.display = 'none');
    const b = o.getBounds(), v = stage._view, at = canvas.getBoundingClientRect(), k = at.width / canvas.width;
    frame.style.display = 'block';
    frame.style.left = at.left + (b.x * v[0] + v[4]) * k + 'px';
    frame.style.top = at.top + (b.y * v[3] + v[5]) * k + 'px';
    frame.style.width = b.width * v[0] * k + 'px';
    frame.style.height = b.height * v[3] * k + 'px';
  }
  function tree(): void {
    const nodes: InspectedNode[] = [];
    const visit = (o: DisplayObject, depth: number): void => {
      if (nodes.length >= 1000 || depth > 30) return;
      nodes.push({ id: numberOf(o), depth, name: o.name, kind: (o instanceof MovieClip && o._symbol?.name) || (o instanceof Drawing ? 'Artwork' : o.constructor.name), visible: o.visible });
      if (o instanceof DisplayObjectContainer) for (const child of o._children) visit(child, depth + 1);
    };
    visit(stage, 0);
    send({ type: 'tree', nodes });
    const o = objects.get(selected)?.deref();
    if (o) send({ type: 'details', id: selected, values: details(o) });
  }
  function report(): void {
    const stats = stage._renderer?.stats, scene = stage.scene;
    send({ type: 'state', fps: stage.fps, work: steps ? work / steps : 0, draws: stats?.draws ?? 0, objects: stats?.objects ?? 0, textures: stats?.textures ?? 0,
      frame: scene?.currentFrame ?? 1, frames: scene?.totalFrames ?? 1, scene: stage.currentScene, paused: stage.paused,
      memory: (performance as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0 });
    work = steps = 0;
    if (looking) {
      outline();
      tree();
    }
  }
  setInterval(() => ready && report(), 500);
  // The test window's keys work while the movie has the keyboard.
  addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send({ type: 'restart' });
    else if (e.key === 'F8') act({ type: stage.paused ? 'resume' : 'pause' });
    else if (e.key === 'F10') act({ type: 'step' });
    else return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);
  addEventListener('message', (event) => {
    if (event.source === parent && event.data?.splash) act(event.data.splash);
  });
  function act(command: TestCommand): void {
    if (command.type === 'pause') stage.pause();
    else if (command.type === 'resume') {
      skip = core.tick;
      stage.resume();
    } else if (command.type === 'step') {
      stage.pause();
      skip = core.tick;
      // One frame of the timeline, however fast the screen is.
      stage._step(1 / stage.frameRate / (stage.timeScale || 1));
    } else if (command.type === 'speed') stage.timeScale = command.value;
    else if (command.type === 'breaks') {
      off.clear();
      command.off.forEach((id) => off.add(id));
    } else if (command.type === 'inspect') {
      looking = command.on;
      if (command.select !== undefined) selected = command.select;
      if (!looking) frame.style.display = 'none';
    } else if (command.type === 'set') {
      const o = objects.get(command.id)?.deref() as unknown as Record<string, unknown> | undefined;
      try {
        if (o) o[command.name] = command.value;
      } catch (error) {
        fail(error);
      }
      stage._redraw();
      stage._draw();
    } else if (command.type === 'run') {
      const scope = new Proxy({}, {
        has: (_, name) => typeof name === 'string' && (name in api || (!!stage.scene && name in stage.scene) || !(name in globalThis)),
        get: (_, name) => (typeof name !== 'string' ? undefined : name in api ? (api as Record<string, unknown>)[name] : (stage.scene as unknown as Record<string, unknown>)[name]),
        set: (_, name, value) => ((stage.scene as unknown as Record<string, unknown>)[name as string] = value, true),
      });
      try {
        const run = understand(`return (${command.text}\n)`) ?? understand(command.text);
        if (!run) throw SyntaxError('This is not a complete line of code.');
        send({ type: 'answer', text: show(run.call(stage.scene, scope)), failed: false });
      } catch (error) {
        send({ type: 'answer', text: String(error), failed: true });
      }
      stage._draw();
    }
    report();
  }
  document.body.append(frame);
  player.play(movie, () => page.$code?.(api, loop, stop) ?? {}, { ...options, container: document.getElementById('movie')!, onError: fail })
    .then(() => {
      ready = true;
      send({ type: 'ready' });
      report();
    }, fail);
}
