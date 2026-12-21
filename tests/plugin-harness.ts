import vm from 'node:vm';
import { vi } from 'vitest';
import { dispatch, type PluginEditor, type PluginSession } from '../apps/editor/src/plugins/api';
import { pluginRuntimeSource } from '../apps/editor/src/plugins/runtime';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Message = Record<string, any>;
export type Answer = (call: Message) => { value?: unknown; error?: string } | Promise<{ value?: unknown; error?: string }>;
const open: MessagePort[] = [];
/** Closes the channels of the plugins started so far. */
export function closePlugins() {
  for (const port of open.splice(0)) port.close();
}

/**
 * Runs a plugin's code with the runtime in a scope like the sandbox's worker, talking over a real
 * MessageChannel, as the editor's plugin host does.
 */
export function startPlugin(code: string, plugin = { id: 'example.test', name: 'Test', version: '1.2.3' }) {
  const blobs = new Map<string, string>();
  let serial = 0, ids = 0;
  const scope: Record<string, unknown> = {
    console: { log() {}, info() {}, warn() {}, error() {}, debug() {} },
    crypto: globalThis.crypto,
    Blob: class { constructor(readonly parts: string[]) {} },
    URL: {
      createObjectURL(blob: { parts: string[] }) {
        const url = `blob:plugin/${serial++}`;
        blobs.set(url, blob.parts.join(''));
        return url;
      },
      revokeObjectURL: (url: string) => void blobs.delete(url),
    },
    importScripts: (url: string) => vm.runInContext(blobs.get(url) ?? '', scope, { filename: 'main.js' }),
    addEventListener: () => {},
    setTimeout,
    clearTimeout,
  };
  scope.self = scope;
  vm.createContext(scope);
  vm.runInContext(pluginRuntimeSource, scope);
  const channel = new MessageChannel(), inbox: Message[] = [];
  open.push(channel.port1, channel.port2);
  channel.port1.onmessage = event => inbox.push(event.data as Message);
  (scope.onmessage as (event: unknown) => void)({ data: { splashPluginStart: 1, code, plugin, source: 'main.js' }, ports: [channel.port2] });
  const take = (where: (message: Message) => boolean) => vi.waitFor(() => {
    const at = inbox.findIndex(where);
    if (at < 0) throw Error('Not yet.');
    return inbox.splice(at, 1)[0];
  }, { timeout: 5000 });
  return {
    next: (kind: string) => take(message => message.kind === kind),
    send: (message: Message) => channel.port1.postMessage(message),
    /** Runs a command or an exporter, answering the calls it makes on the way. */
    async invoke(target: 'command' | 'exporter', name: string, input: unknown, answer: Answer = () => ({ value: null })) {
      const id = ++ids;
      channel.port1.postMessage({ kind: 'invoke', id, target, name, input });
      for (;;) {
        const message = await take(item => item.kind === 'call' || ((item.kind === 'reply' || item.kind === 'fail') && item.id === id));
        if (message.kind !== 'call') return message;
        const { value, error } = await answer(message);
        channel.port1.postMessage(error === undefined ? { kind: 'result', id: message.id, value } : { kind: 'error', id: message.id, message: error });
      }
    },
    /** Answers the calls the plugin makes on its own, after an event, until one that `until` accepts, which it returns. */
    async answerUntil(answer: Answer, until: (call: Message) => boolean) {
      for (;;) {
        const call = await take(item => item.kind === 'call');
        const { value, error } = await answer(call);
        channel.port1.postMessage(error === undefined ? { kind: 'result', id: call.id, value } : { kind: 'error', id: call.id, message: error });
        if (until(call)) return call;
      }
    },
  };
}

/** Answers a plugin's calls as the editor does: checked by the plugin API, carried out by `editor`. */
export const answerWith = (editor: PluginEditor, session: PluginSession): Answer => async call => {
  try {
    return { value: await dispatch(editor, session, call.method, call.args) };
  } catch (cause) {
    return { error: cause instanceof Error ? cause.message : String(cause) };
  }
};
