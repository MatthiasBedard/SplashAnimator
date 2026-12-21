import type { PluginManifest } from './manifest';
import { pluginRuntimeSource } from './runtime';
import { sandboxFrame } from './sandbox';

export type PluginLogLevel = 'log' | 'info' | 'warn' | 'error' | 'debug' | 'host';
export interface PluginLog { at: number; level: PluginLogLevel; text: string }
export interface Registered { commands: string[]; exporters: string[] }

export interface HostOptions {
  manifest: PluginManifest;
  /** The plugin's code. Empty for a plugin that only has panels. */
  code: string;
  /** The file the code came from, as errors name it. */
  source: string;
  desktop: boolean;
  /** Network places the user accepted. */
  network: readonly string[];
  /** Carries out one call of the plugin API. Everything in `args` comes from the plugin. */
  api(method: string, args: unknown[]): Promise<unknown>;
  log(entry: PluginLog): void;
  /** The plugin stopped, by itself or because it was stopped. */
  stopped(reason: string): void;
  startTimeout?: number;
}

/** Events a plugin may listen to. */
export const pluginEvents = ['documentchange', 'selectionchange', 'panelmessage', 'panelclose'] as const;
export type PluginEvent = (typeof pluginEvents)[number];
const levels = new Set(['log', 'info', 'warn', 'error', 'debug']);
const MAX_CALLS = 32;

/**
 * One running plugin: its sandbox frame, the worker in it and the port between them and the editor.
 * Every message from the plugin is checked here; the plugin can only ask, through `api`.
 */
export class PluginHost {
  readonly subscriptions = new Set<PluginEvent>();
  registered: Registered = { commands: [], exporters: [] };
  private frame?: HTMLIFrameElement;
  private port?: MessagePort;
  private readonly invokes = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void; timer?: ReturnType<typeof setTimeout> }>();
  private readonly cleanup: (() => void)[] = [];
  private nextInvoke = 1;
  private calls = 0;
  private closed = false;
  private started?: Promise<Registered>;

  constructor(private readonly options: HostOptions) {}

  get running() { return !!this.started && !this.closed; }

  /** Starts the sandbox and runs the plugin's code once. Resolves with what the code registered. */
  start(): Promise<Registered> {
    this.started ??= this.boot();
    return this.started;
  }

  private async boot(): Promise<Registered> {
    const { manifest, desktop, network } = this.options;
    const frame = await sandboxFrame('worker', network, desktop);
    if (this.closed) throw Error('The plugin was stopped.');
    frame.title = `Plugin ${manifest.name}`;
    frame.tabIndex = -1;
    frame.setAttribute('aria-hidden', 'true');
    frame.style.display = 'none';
    frame.dataset.plugin = manifest.id;
    this.frame = frame;
    const channel = new MessageChannel();
    this.port = channel.port1;
    return new Promise<Registered>((resolve, reject) => {
      let booted = false;
      const timer = setTimeout(() => this.stop('The plugin did not start in time.'), this.options.startTimeout ?? 15_000);
      this.cleanup.push(() => clearTimeout(timer));
      this.readyWaiter = { resolve: registered => { clearTimeout(timer); resolve(registered); }, reject };
      const fromSandbox = (event: MessageEvent) => {
        if (event.source !== frame.contentWindow || !event.data || typeof event.data !== 'object') return;
        const data = event.data as Record<string, unknown>;
        if (data.splashPluginSandbox === 1 && !booted) {
          booted = true;
          frame.contentWindow!.postMessage({
            splashPluginBoot: 1, runtime: pluginRuntimeSource, code: this.options.code, source: this.options.source,
            plugin: { id: manifest.id, name: manifest.name, version: manifest.version }, name: `Plugin ${manifest.name}`,
          }, '*', [channel.port2]);
        } else if (typeof data.splashPluginFailed === 'string') this.stop(`The plugin stopped: ${data.splashPluginFailed}`);
      };
      window.addEventListener('message', fromSandbox);
      this.cleanup.push(() => window.removeEventListener('message', fromSandbox));
      this.port!.onmessage = event => this.receive(event.data);
      document.body.append(frame);
    });
  }
  private readyWaiter?: { resolve: (registered: Registered) => void; reject: (error: Error) => void };

  private receive(data: unknown) {
    if (this.closed || !data || typeof data !== 'object') return;
    const message = data as Record<string, unknown>;
    switch (message.kind) {
      case 'ready': {
        const names = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string').slice(0, 256) : [];
        this.registered = { commands: names(message.commands), exporters: names(message.exporters) };
        if (typeof message.problem === 'string') {
          this.stop(`The plugin's code failed: ${message.problem.slice(0, 2000)}`);
          return;
        }
        this.readyWaiter?.resolve(this.registered);
        this.readyWaiter = undefined;
        return;
      }
      case 'call': {
        const id = message.id;
        if (typeof id !== 'number' || typeof message.method !== 'string') return;
        if (this.calls >= MAX_CALLS) {
          this.reply({ kind: 'error', id, message: 'Too many requests at once. Wait for the earlier ones.' });
          return;
        }
        this.calls++;
        const args = Array.isArray(message.args) ? message.args : [];
        void this.options.api(message.method, args).then(
          value => this.reply({ kind: 'result', id, value }),
          (error: unknown) => this.reply({ kind: 'error', id, message: error instanceof Error ? error.message : String(error) }),
        ).finally(() => { this.calls--; });
        return;
      }
      case 'reply':
      case 'fail': {
        const entry = typeof message.id === 'number' ? this.invokes.get(message.id) : undefined;
        if (!entry) return;
        this.invokes.delete(message.id as number);
        clearTimeout(entry.timer);
        if (message.kind === 'reply') entry.resolve(message.value);
        else {
          // The user sees the message; its stack goes to the plugin's Output.
          const text = String(message.message).slice(0, 4000);
          this.options.log({ at: Date.now(), level: 'error', text });
          entry.reject(Error(text.split('\n')[0].replace(/^Error: /, '')));
        }
        return;
      }
      case 'log':
        if (typeof message.text === 'string')
          this.options.log({ at: Date.now(), level: levels.has(message.level as string) ? message.level as PluginLogLevel : 'log', text: message.text.slice(0, 4000) });
        return;
      case 'subscribe':
      case 'unsubscribe':
        if (pluginEvents.includes(message.event as PluginEvent)) {
          if (message.kind === 'subscribe') this.subscriptions.add(message.event as PluginEvent);
          else this.subscriptions.delete(message.event as PluginEvent);
        }
        return;
    }
  }

  private reply(message: Record<string, unknown>) {
    if (this.closed) return;
    try {
      this.port?.postMessage(message);
    } catch (error) {
      this.port?.postMessage({ kind: 'error', id: message.id, message: `The answer could not be sent: ${String(error)}` });
    }
  }

  /**
   * Runs a registered command or exporter. A plugin that does not answer in time, or whose run is
   * cancelled, is stopped: a worker cannot be interrupted any other way.
   */
  async invoke(target: 'command' | 'exporter', name: string, input: unknown, timeout: number, signal?: AbortSignal): Promise<unknown> {
    await this.start();
    if (this.closed) throw Error('The plugin was stopped.');
    signal?.throwIfAborted();
    const id = this.nextInvoke++;
    return new Promise<unknown>((resolve, reject) => {
      const abort = () => this.stop('Cancelled.', true);
      signal?.addEventListener('abort', abort, { once: true });
      const settle = <T>(finish: (value: T) => void) => (value: T) => {
        signal?.removeEventListener('abort', abort);
        finish(value);
      };
      // A timer longer than about 24 days would fire at once.
      const timer = Number.isFinite(timeout) && timeout < 2 ** 31
        ? setTimeout(() => this.stop(`The plugin did not finish within ${Math.round(timeout / 1000)} seconds and was stopped.`), timeout)
        : undefined;
      this.invokes.set(id, { resolve: settle(resolve), reject: settle(reject), timer });
      try {
        this.port!.postMessage({ kind: 'invoke', id, target, name, input });
      } catch (error) {
        this.invokes.delete(id);
        clearTimeout(timer);
        settle(reject)(error instanceof Error ? error : Error(String(error)));
      }
    });
  }

  /** Tells the plugin about a change, if it listens for it. */
  emit(event: PluginEvent, data: unknown) {
    if (this.closed || !this.subscriptions.has(event) || !this.port) return;
    try { this.port.postMessage({ kind: 'event', name: event, data }); } catch { /* Not cloneable: nothing to tell. */ }
  }

  /** Ends the plugin. Its open calls fail with `reason`, as an AbortError when the user cancelled them. */
  stop(reason = 'Stopped.', cancelled = false) {
    if (this.closed) return;
    this.closed = true;
    const error: Error = cancelled ? new DOMException(reason, 'AbortError') : Error(reason);
    this.readyWaiter?.reject(error);
    this.readyWaiter = undefined;
    for (const [, entry] of this.invokes) {
      clearTimeout(entry.timer);
      entry.reject(error);
    }
    this.invokes.clear();
    for (const step of this.cleanup.splice(0)) step();
    this.port?.close();
    // Removing the frame ends its worker.
    this.frame?.remove();
    this.options.stopped(reason);
  }
}
