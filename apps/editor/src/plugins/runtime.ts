/**
 * The plugin side of the plugin API: the `splash` object a plugin's code uses, inside the worker of
 * the plugin sandbox. It turns each call into a message to the editor and answers the editor's
 * requests to run a command or an exporter.
 *
 * `pluginRuntime` is sent to the sandbox as its source text, so it must stay self-contained: no
 * imports, no values from this module, and no classes (a build for older browsers would move their
 * helpers outside the function).
 */
export function pluginRuntime(): void {
  'use strict';
  // The worker's global scope. The editor's types know only windows, so name what is used here.
  const scope = self as unknown as {
    console: Console;
    importScripts(...urls: string[]): void;
    addEventListener(type: 'error', listener: (event: ErrorEvent) => void): void;
    addEventListener(type: 'unhandledrejection', listener: (event: PromiseRejectionEvent) => void): void;
    onmessage: ((event: MessageEvent) => void) | null;
  };
  type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void };
  type Handler = (input: unknown) => unknown;
  let port: MessagePort | undefined, started = false, nextId = 1;
  const queue: unknown[] = [];
  const pending = new Map<number, Pending>();
  const commands = new Map<string, Handler>(), exporters = new Map<string, Handler>();
  const listeners = new Map<string, Set<(data: unknown) => unknown>>();
  const events = ['documentchange', 'selectionchange', 'panelmessage', 'panelclose'];

  const send = (message: unknown) => {
    if (port) port.postMessage(message);
    else if (queue.length < 200) queue.push(message);
  };
  const errorText = (error: unknown) => error instanceof Error ? (error.stack && error.stack.includes(error.message) ? error.stack : `${error.name}: ${error.message}`) : String(error);
  const format = (value: unknown): string => {
    if (typeof value === 'string') return value;
    if (value instanceof Error) return errorText(value);
    if (typeof value === 'function') return `[function ${value.name || 'anonymous'}]`;
    if (typeof value !== 'object' || value === null) return String(value);
    const seen = new WeakSet<object>();
    try {
      return JSON.stringify(value, (_key, item: unknown) => {
        if (typeof item === 'bigint') return `${item}n`;
        if (typeof item === 'function') return `[function ${item.name || 'anonymous'}]`;
        if (item instanceof Uint8Array || item instanceof ArrayBuffer) return `[${item.byteLength} bytes]`;
        if (typeof item === 'object' && item !== null) {
          if (seen.has(item)) return '[circular]';
          seen.add(item);
        }
        return item;
      }) ?? String(value);
    } catch {
      return Object.prototype.toString.call(value);
    }
  };
  const log = (level: string, items: unknown[]) => send({ kind: 'log', level, text: items.map(format).join(' ').slice(0, 4000) });
  const own = scope.console;
  const forwarded: Record<string, (...items: unknown[]) => void> = {};
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const)
    forwarded[level] = (...items: unknown[]) => {
      try { own[level](...items); } catch { /* The worker's own console may be gone. */ }
      log(level, items);
    };
  scope.console = Object.assign(Object.create(own) as Console, forwarded);
  scope.addEventListener('error', event => log('error', [event.message || 'Uncaught error']));
  scope.addEventListener('unhandledrejection', event => log('error', ['Unhandled rejection:', errorText(event.reason)]));

  const call = (method: string, ...args: unknown[]) => new Promise<unknown>((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    try {
      send({ kind: 'call', id, method, args });
    } catch (error) {
      pending.delete(id);
      reject(error instanceof Error ? error : Error(String(error)));
    }
  });
  const register = (registry: Map<string, Handler>, what: string) => (id: unknown, handler: unknown) => {
    if (typeof id !== 'string' || typeof handler !== 'function') throw TypeError(`Register a ${what} with its id and a function.`);
    if (registry.has(id)) throw Error(`The ${what} "${id}" is registered twice.`);
    registry.set(id, handler as Handler);
  };
  const listen = (event: unknown, handler: unknown) => {
    if (typeof event !== 'string' || !events.includes(event)) throw TypeError(`Unknown event ${String(event)}. Events: ${events.join(', ')}.`);
    if (typeof handler !== 'function') throw TypeError('Listen with a function.');
    let set = listeners.get(event);
    if (!set) {
      listeners.set(event, set = new Set());
      send({ kind: 'subscribe', event });
    }
    set.add(handler as (data: unknown) => unknown);
  };
  const unlisten = (event: unknown, handler: unknown) => {
    const set = typeof event === 'string' ? listeners.get(event) : undefined;
    if (!set || !set.delete(handler as (data: unknown) => unknown) || set.size) return;
    listeners.delete(event as string);
    send({ kind: 'unsubscribe', event });
  };
  const uuid = () => {
    if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  };
  const optional = (value: unknown) => (value === undefined ? {} : value);
  type Point = { x: number; y: number };
  type ShapeInput = Record<string, unknown> & { x?: number; y?: number; width?: number; height?: number };
  const number = (value: unknown, name: string, fallback?: number) => {
    if (value === undefined && fallback !== undefined) return fallback;
    if (typeof value !== 'number' || !Number.isFinite(value)) throw TypeError(`${name} must be a number.`);
    return value;
  };
  const color = (value: unknown, name: string, fallback: string) => {
    if (value === undefined) return fallback;
    if (typeof value !== 'string' || !/^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(value)) throw TypeError(`${name} must be a color such as #ff8800 or #ff880080.`);
    return value;
  };
  // New document parts with every field the document needs. x and y are the top-left corner of a shape's box.
  const box = (kind: string, input: ShapeInput, fill: string) => {
    const strokeWidth = number(input.strokeWidth, 'strokeWidth', 0);
    return {
      id: uuid(), kind, x: number(input.x, 'x', 0), y: number(input.y, 'y', 0),
      width: Math.abs(number(input.width, 'width')), height: Math.abs(number(input.height, 'height')), rotation: number(input.rotation, 'rotation', 0),
      fill: color(input.fill, 'fill', fill), stroke: color(input.stroke, 'stroke', '#000000'), strokeWidth, points: [] as Point[],
      ...(input.fillEnabled === false ? { fillEnabled: false } : {}),
    };
  };
  const create = Object.freeze({
    rectangle(input: ShapeInput) {
      const shape = box('rectangle', input, '#ffffff');
      const radius = input.cornerRadius === undefined ? undefined : Math.max(0, number(input.cornerRadius, 'cornerRadius'));
      return radius === undefined ? shape : { ...shape, cornerRadius: radius };
    },
    ellipse: (input: ShapeInput) => box('ellipse', input, '#ffffff'),
    line(input: { x1: number; y1: number; x2: number; y2: number; stroke?: string; strokeWidth?: number }) {
      const x1 = number(input.x1, 'x1'), y1 = number(input.y1, 'y1'), x2 = number(input.x2, 'x2'), y2 = number(input.y2, 'y2');
      const x = Math.min(x1, x2), y = Math.min(y1, y2);
      return {
        ...box('line', { x, y, width: Math.abs(x2 - x1), height: Math.abs(y2 - y1), stroke: input.stroke, strokeWidth: input.strokeWidth ?? 1 }, '#000000'),
        points: [{ x: x1 - x, y: y1 - y }, { x: x2 - x, y: y2 - y }],
      };
    },
    instance(symbol: { id?: unknown; width?: unknown; height?: unknown }, input: { x?: number; y?: number; instanceName?: string } = {}) {
      if (!symbol || typeof symbol.id !== 'string') throw TypeError('Pass a symbol from document.symbols.');
      const shape = { ...box('symbol', { x: input.x, y: input.y, width: number(symbol.width, 'symbol width'), height: number(symbol.height, 'symbol height') }, '#000000'), symbolId: symbol.id };
      return input.instanceName === undefined ? shape : { ...shape, instanceName: String(input.instanceName) };
    },
    layer(name: unknown, shapes: unknown[] = []) {
      if (typeof name !== 'string' || !name.trim()) throw TypeError('Name the layer.');
      if (!Array.isArray(shapes)) throw TypeError('Pass the shapes of its first frame as a list.');
      return { id: uuid(), name, visible: true, locked: false, keys: [{ frame: 0, shapes }] };
    },
  });
  /** The keyframe that shows on a layer at a frame: the last key at or before it. */
  const keyAt = (layer: { keys?: { frame: number }[] }, frame: number) => {
    let found: { frame: number } | undefined;
    for (const key of layer?.keys ?? []) if (key.frame <= frame && (!found || key.frame > found.frame)) found = key;
    return found;
  };

  const handle = async (message: Record<string, unknown>) => {
    if (message.kind === 'result' || message.kind === 'error') {
      const entry = pending.get(message.id as number);
      if (!entry) return;
      pending.delete(message.id as number);
      if (message.kind === 'result') entry.resolve(message.value);
      else entry.reject(Error(String(message.message)));
    } else if (message.kind === 'invoke') {
      const id = message.id;
      try {
        const registry = message.target === 'exporter' ? exporters : commands;
        const handler = registry.get(message.name as string);
        if (!handler) throw Error(`The plugin did not register the ${message.target === 'exporter' ? 'exporter' : 'command'} "${String(message.name)}".`);
        const value = await handler(message.input);
        send({ kind: 'reply', id, value: value === undefined ? null : value });
      } catch (error) {
        send({ kind: 'fail', id, message: errorText(error).slice(0, 4000) });
      }
    } else if (message.kind === 'event') {
      for (const handler of [...(listeners.get(message.name as string) ?? [])]) {
        try {
          const result = handler(message.data);
          if (result && typeof (result as Promise<unknown>).then === 'function')
            (result as Promise<unknown>).then(undefined, (error: unknown) => log('error', [errorText(error)]));
        } catch (error) {
          log('error', [errorText(error)]);
        }
      }
    }
  };

  scope.onmessage = (event: MessageEvent) => {
    const data = event.data as Record<string, unknown> | null;
    if (started || !data || data.splashPluginStart !== 1 || !event.ports[0]) return;
    started = true;
    port = event.ports[0];
    port.onmessage = (incoming: MessageEvent) => {
      if (incoming.data && typeof incoming.data === 'object') void handle(incoming.data as Record<string, unknown>);
    };
    for (const message of queue.splice(0)) port.postMessage(message);
    const info = (data.plugin ?? {}) as Record<string, unknown>;
    const splash = Object.freeze({
      apiVersion: 1,
      plugin: Object.freeze({ id: String(info.id), name: String(info.name), version: String(info.version) }),
      commands: Object.freeze({ register: register(commands, 'command') }),
      exporters: Object.freeze({ register: register(exporters, 'exporter') }),
      document: Object.freeze({
        get: () => call('document.get'),
        info: () => call('document.info'),
        update: (project: unknown, label?: unknown) => call('document.update', project, label),
        /** Reads the document, lets `change` edit it (or return a new one) and saves it as one Undo step. */
        async edit(label: unknown, change: unknown) {
          if (typeof change !== 'function') throw TypeError('Pass a label and a function that changes the document.');
          const project = await call('document.get');
          const changed = await (change as (project: unknown) => unknown)(project);
          await call('document.update', changed === undefined ? project : changed, label);
          return changed === undefined ? project : changed;
        },
      }),
      create,
      selection: Object.freeze({
        get: () => call('selection.get'),
        set: (selection: unknown) => call('selection.set', selection),
      }),
      render: Object.freeze({ frame: (options?: unknown) => call('render.frame', optional(options)) }),
      export: Object.freeze({ player: (options?: unknown) => call('export.player', optional(options)) }),
      ui: Object.freeze({
        notify: (message: unknown, options?: unknown) => call('ui.notify', message, optional(options)),
        form: (form: unknown) => call('ui.form', form),
        openPanel: (panel: unknown) => call('ui.openPanel', panel),
        postMessage: (panel: unknown, data: unknown) => call('ui.postMessage', panel, data),
      }),
      storage: Object.freeze({
        get: (key: unknown) => call('storage.get', key),
        set: (key: unknown, value: unknown) => call('storage.set', key, value),
        delete: (key: unknown) => call('storage.delete', key),
        keys: () => call('storage.keys'),
      }),
      scripts: Object.freeze({
        list: () => call('scripts.list'),
        read: (path: unknown) => call('scripts.read', path),
        write: (path: unknown, text: unknown) => call('scripts.write', path, text),
      }),
      on: listen,
      off: unlisten,
      util: Object.freeze({ id: uuid, keyAt }),
    });
    Object.defineProperty(scope, 'splash', { value: splash, enumerable: true });
    let problem: string | undefined;
    if (typeof data.code === 'string' && data.code) {
      const name = typeof data.source === 'string' ? data.source.replace(/[^\w./ -]/g, '_') : 'plugin.js';
      const url = URL.createObjectURL(new Blob([`${data.code}\n//# sourceURL=${name}`], { type: 'text/javascript' }));
      try {
        scope.importScripts(url);
      } catch (error) {
        problem = errorText(error).slice(0, 4000);
      } finally {
        URL.revokeObjectURL(url);
      }
    }
    send({ kind: 'ready', commands: [...commands.keys()], exporters: [...exporters.keys()], ...(problem ? { problem } : {}) });
  };
}

/** The runtime as the sandbox's worker runs it. */
export const pluginRuntimeSource = `(${pluginRuntime.toString()})();`;
