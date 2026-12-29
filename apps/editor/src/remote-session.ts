/**
 * Transport and event handling for LAN web access. The desktop editor runs a
 * `RemoteHost`; a browser opened from the Web Server link runs a `RemoteClient`.
 * Edits travel as timestamped change messages (see remote-sync.ts) only while the
 * server is deployed. The host applies them in timestamp order, each on top of the
 * last, and broadcasts the result, so every device ends with the same project.
 */
import type { Project } from '../../../packages/document/src/index';
import { applyShared, type ClientMessage, type HostMessage, type RemoteDocument, type SyncOp } from './remote-sync';
import { ClientCore, type CoreReply, type CoreRequest } from './remote-client-core';
import { HostCore, type HostReply, type HostRequest } from './remote-host-core';
import { inlineBitmapUrls, internBitmapReviver } from '../../../packages/document/src/bitmap-format';
import { sealGeometry } from '../../../packages/document/src/sealed-geometry';

export const REMOTE_FOLDER_PREFIX = 'remote:';
export const remoteFolder = (doc: string) => REMOTE_FOLDER_PREFIX + doc;
export const remoteDocumentOf = (folder: string | null | undefined) =>
  folder?.startsWith(REMOTE_FOLDER_PREFIX) ? folder.slice(REMOTE_FOLDER_PREFIX.length) : undefined;
/** The access key in a Web Server link, when this page was opened from one. */
export function remoteAccessKey(): string | undefined {
  if (typeof location === 'undefined' || typeof window === 'undefined' || '__TAURI_INTERNALS__' in window) return;
  return new URLSearchParams(location.search).get('k') ?? undefined;
}

export type WebServerStatus = { running: boolean; port: number; https?: boolean; urls: string[]; qrSvg: string | null; clients: number };

function toBase64(bytes: Uint8Array) {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}
function fromBase64(text: string) {
  const raw = atob(text), bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

/** `json`: the project's JSON text when the editor already has it (saves making it again). */
export type SharedDocument = { id: string; name: string; project: Project; json?: string };

/**
 * Runs a sync core (ClientCore, HostCore) in a background worker, or here where workers
 * are unavailable.
 */
function backgroundCore<Request, Reply extends object>(spawn: () => Worker, inPage: () => { handle(request: Request): Reply }) {
  let worker: Worker | undefined, core: { handle(request: Request): Reply } | undefined, next = 0, failed = false;
  const waiting = new Map<number, { resolve: (reply: Reply) => void; reject: (cause: Error) => void }>();
  const start = () => {
    if (failed || typeof Worker === 'undefined') { core ??= inPage(); return; }
    try {
      worker = spawn();
    } catch { failed = true; core ??= inPage(); return; }
    worker.onmessage = (event: MessageEvent<{ id: number; ok: boolean; reply?: Reply; error?: string }>) => {
      const job = waiting.get(event.data.id);
      waiting.delete(event.data.id);
      if (event.data.ok) job?.resolve(event.data.reply ?? ({} as Reply));
      else job?.reject(Error(event.data.error ?? 'Live sync failed.'));
    };
    worker.onerror = event => {
      event.preventDefault();
      for (const job of waiting.values()) job.reject(Error('Live sync worker failed.'));
      waiting.clear();
      worker?.terminate();
      worker = undefined;
    };
  };
  return {
    call(request: Request): Promise<Reply> {
      if (!worker && !core) start();
      if (core) { const local = core; return Promise.resolve().then(() => local.handle(request)); }
      const id = ++next;
      return new Promise((resolve, reject) => {
        waiting.set(id, { resolve, reject });
        worker!.postMessage({ id, request });
      });
    },
    /** Ends the worker; the next call starts over with an empty core. */
    stop(reason: string) {
      worker?.terminate();
      worker = undefined;
      core = undefined;
      for (const job of waiting.values()) job.reject(Error(reason));
      waiting.clear();
    },
  };
}

/** Hands the editor's project text to a background core, once per change. */
class ProjectTexts {
  /** The editor's project text the core last saw, by document. */
  private sent = new Map<string, string>();
  private made = new WeakMap<object, string>();
  private bitmaps = new Set<string>();
  /** `share`: tell the core the data: URLs of bitmaps the editor names by blob: URL. */
  constructor(private share: (entries: [string, string][]) => void) {}

  /** The editor's JSON of a document: given by the editor, or made once per project object. */
  private json(doc: SharedDocument) {
    if (doc.json !== undefined) return doc.json;
    let text = this.made.get(doc.project);
    if (text === undefined) this.made.set(doc.project, text = JSON.stringify(doc.project));
    return text;
  }
  /** Whether the core has the document as the editor shows it now. */
  current(doc: SharedDocument) { return this.sent.get(doc.id) === this.json(doc); }
  /** Text to send with a request when the editor's project changed since the core last saw it. */
  changed(doc: SharedDocument) {
    const json = this.json(doc);
    if (this.sent.get(doc.id) === json) return undefined;
    this.sent.set(doc.id, json);
    if (json.includes('blob:')) {
      // The core reads bitmaps by data: URL.
      const entries: [string, string][] = [];
      for (const url of json.match(/blob:[^"'\s)\\]+/g) ?? []) {
        if (this.bitmaps.has(url)) continue;
        const data = inlineBitmapUrls(url);
        if (data === url) continue;
        this.bitmaps.add(url);
        entries.push([url, data]);
      }
      if (entries.length) this.share(entries);
    }
    return json;
  }
  /** The core has to hear this document (or every document) again. */
  forget(doc?: string) {
    if (doc === undefined) { this.sent.clear(); this.bitmaps.clear(); }
    else this.sent.delete(doc);
  }
}

/** What the desktop editor gives the host. */
export type HostEditor = {
  /** Call sync again soon: it had to wait for the editor to settle. */
  retry(): void;
  /** Open documents with their main-timeline projects, or undefined while that is not settled (a drag, a symbol draft). */
  documents(): SharedDocument[] | undefined;
  /** Whether a browser edit can be applied now. */
  canAdopt(): boolean;
  adopt(doc: string, project: Project, label: string): void;
  save(doc: string): Promise<string | undefined>;
  readAudio(doc: string, path: string): Promise<Uint8Array>;
  changed(status: WebServerStatus): void;
};

type HostEvent = { kind: 'connect' | 'disconnect'; client: number } | { kind: 'message'; client: number; message: string };
/** How the host reaches the web server in the native layer. */
export type HostTransport = {
  invoke<T>(command: string, args?: Record<string, unknown>): Promise<T>;
  listen(handler: (event: HostEvent) => void): Promise<() => void>;
};
const nativeTransport: HostTransport = {
  async invoke<T>(command: string, args: Record<string, unknown> = {}) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<T>(command, args);
  },
  async listen(handler) {
    const { listen } = await import('@tauri-apps/api/event');
    return listen<HostEvent>('web-server', ({ payload }) => handler(payload));
  },
};

/** A browser's edit waiting for its turn: the message as it arrived, and what orders it. */
type Edit = { client: number; doc: string; seq: number; ts: number; text: string };

export class RemoteHost {
  /** Comparing, merging and checking projects runs here, off the editor's thread (remote-host-core.ts). */
  private engine = backgroundCore<HostRequest, HostReply>(
    () => new Worker(new URL('./remote-host-worker.ts', import.meta.url), { type: 'module', name: 'Splash live sync host' }),
    () => new HostCore());
  /** Documents browsers know about. */
  private known = new Set<string>();
  private texts = new ProjectTexts(entries => void this.engine.call({ t: 'bitmaps', entries }));
  private queue: Edit[] = [];
  /** Browsers waiting for their first message, and for a document again. */
  private greetings: number[] = [];
  private resyncs: { client: number; doc: string }[] = [];
  /** Browsers that got their first message from this window. */
  private welcomed = new Set<number>();
  /** Browsers were connected before this window loaded: they follow along from snapshots. */
  private strangers = false;
  /** Browsers of a build that does not read packed operations. */
  private plain = new Set<number>();
  /** Whether what goes to browsers can be packed (`packOps`): every one of them reads it. */
  private get pack() { return !this.strangers && !this.plain.size; }
  private running = false;
  private again = false;
  private unlisten: (() => void) | undefined;
  status: WebServerStatus = { running: false, port: 0, urls: [], qrSvg: null, clients: 0 };

  constructor(private editor: HostEditor, private transport: HostTransport = nativeTransport) {}

  /** Whether a browser is following the documents. */
  private get audience() { return this.strangers || this.welcomed.size > 0; }
  /** To one device, or to every device (but `except`) when `client` is omitted. */
  private sendText(message: string | undefined, client?: number, except?: number) {
    if (message !== undefined && (client !== undefined || this.audience))
      void this.transport.invoke('web_server_send', { client: client ?? null, except: except ?? null, message }).catch(console.warn);
  }
  private send(message: HostMessage, client?: number, except?: number) {
    this.sendText(inlineBitmapUrls(JSON.stringify(message)), client, except);
  }
  /**
   * How the device that made an edit hears it was taken: 'note' sends a short
   * confirmation when the result is exactly its edit; 'full' sends the changes back.
   */
  confirm: 'note' | 'full' = 'note';
  private setStatus(status: WebServerStatus) {
    // Keep the last good status when the desktop side answers with anything else, so the
    // Window menu and the Web Server window always have one to show.
    if (!status || typeof status.running !== 'boolean' || !Array.isArray(status.urls))
      throw Error('The web server sent an invalid status.');
    this.status = status;
    this.editor.changed(status);
  }

  async refresh() {
    this.setStatus(await this.transport.invoke<WebServerStatus>('web_server_status'));
    if (!this.status.running) return;
    this.strangers = this.status.clients > 0;
    await this.listen();
  }

  async start(port: number, https = false, confirm: 'note' | 'full' = 'note') {
    this.confirm = confirm;
    await this.listen();
    this.setStatus(await this.transport.invoke<WebServerStatus>('web_server_start', { port, https }));
  }

  async stop() {
    this.setStatus(await this.transport.invoke<WebServerStatus>('web_server_stop'));
    this.unlisten?.();
    this.unlisten = undefined;
    this.engine.stop('The Web Server stopped.');
    this.known.clear();
    this.texts.forget();
    this.queue = [];
    this.greetings = [];
    this.resyncs = [];
    this.welcomed.clear();
    this.plain.clear();
    this.strangers = false;
  }

  private async listen() {
    if (this.unlisten) return;
    this.unlisten = await this.transport.listen(payload => {
      if (payload.kind === 'message') {
        try { this.receive(payload.client, payload.message); } catch (cause) { console.warn(cause); }
      } else {
        this.status = { ...this.status, clients: Math.max(0, this.status.clients + (payload.kind === 'connect' ? 1 : -1)) };
        if (payload.kind === 'disconnect') {
          this.welcomed.delete(payload.client);
          this.plain.delete(payload.client);
          this.greetings = this.greetings.filter(client => client !== payload.client);
          this.resyncs = this.resyncs.filter(entry => entry.client !== payload.client);
          if (!this.status.clients) this.strangers = false;
        }
        this.editor.changed(this.status);
      }
    });
  }

  private receive(client: number, text: string) {
    // An edit is merged off the editor's thread, from its text; here only what orders it is used.
    const message = JSON.parse(text) as ClientMessage;
    if (message.t === 'hello') {
      if (message.delta === 1) this.plain.delete(client);
      else this.plain.add(client);
      this.greetings.push(client);
      this.kick();
    } else if (message.t === 'resync') {
      this.resyncs.push({ client, doc: message.doc });
      this.kick();
    } else if (message.t === 'edit') {
      this.queue.push({ client, doc: message.doc, seq: message.seq, ts: message.ts, text });
      this.queue.sort((a, b) => a.ts - b.ts);
      this.kick();
    } else if (message.t === 'save') {
      void this.editor.save(message.doc).then(
        error => this.send({ t: 'saved', doc: message.doc, error }, client),
        cause => this.send({ t: 'saved', doc: message.doc, error: String(cause) }, client));
    } else if (message.t === 'audio') {
      void this.editor.readAudio(message.doc, message.path).then(
        bytes => this.send({ t: 'audio', req: message.req, data: toBase64(bytes) }, client),
        cause => this.send({ t: 'audio', req: message.req, error: String(cause) }, client));
    }
  }

  private kick() {
    if (!this.sync()) this.editor.retry();
  }

  /**
   * Share local edits and apply waiting browser edits. Call after every editor change.
   * The work runs in the background; returns false when the editor was busy and something
   * has to wait for it to settle: call again soon.
   */
  sync(): boolean {
    if (!this.status.running) return true;
    // With no browser connected there is nobody to tell: the first one to arrive hears everything.
    if (!this.audience && !this.greetings.length && !this.resyncs.length && !this.queue.length) return true;
    if (this.running) { this.again = true; return true; }
    this.running = true;
    void this.pump().catch(console.warn).finally(() => {
      this.running = false;
      if (this.again) { this.again = false; this.kick(); }
    });
    return !!this.editor.documents() && (!this.queue.length || this.editor.canAdopt());
  }

  private async pump() {
    const documents = this.editor.documents();
    // Mid-stroke the editor shares nothing; everything waits for the next sync.
    if (!documents) return;
    const list = () => this.send({ t: 'documents', documents: documents.map(({ id, name }) => ({ id, name })) });
    // The editor's own changes first: browser edits land on top of them.
    let listed = false;
    for (const doc of documents) {
      const json = this.texts.changed(doc);
      // Unchanged project text: nothing to share, and no work over the whole project.
      if (json === undefined) continue;
      const reply = await this.engine.call({ t: 'local', doc: doc.id, name: doc.name, json, pack: this.pack });
      if (!this.known.has(doc.id)) { this.known.add(doc.id); listed = true; }
      this.sendText(reply.message ?? reply.update);
    }
    for (const id of [...this.known]) if (!documents.some(doc => doc.id === id)) {
      this.known.delete(id);
      this.texts.forget(id);
      void this.engine.call({ t: 'close', doc: id });
      listed = true;
    }
    if (listed) list();
    while (this.greetings.length) {
      const client = this.greetings.shift()!;
      const reply = await this.engine.call({ t: 'welcome', you: String(client),
        documents: documents.map(({ id, name }) => ({ id, name })), active: documents[0]?.id ?? '' });
      this.sendText(reply.message, client);
      this.welcomed.add(client);
    }
    while (this.resyncs.length) {
      const { client, doc } = this.resyncs.shift()!;
      const name = documents.find(entry => entry.id === doc)?.name;
      if (name !== undefined) this.sendText((await this.engine.call({ t: 'snapshot', doc, name })).message, client);
    }
    // Earliest first; each edit lands on top of everything before it.
    while (this.queue.length && this.editor.canAdopt()) {
      const edit = this.queue[0];
      const taken = () => { this.queue.splice(this.queue.indexOf(edit), 1); };
      const current = this.editor.documents()?.find(doc => doc.id === edit.doc);
      if (!current || !this.known.has(edit.doc)) {
        taken();
        list();
        continue;
      }
      const reply = await this.engine.call({ t: 'edit', client: edit.client, doc: edit.doc, name: current.name, text: edit.text,
        json: this.texts.changed(current), confirm: this.confirm, pack: this.pack });
      this.sendText(reply.update);
      if (reply.ops !== undefined) {
        // The merge was worked out on the project the worker last saw. The editor may have
        // moved on while it ran (a stroke began or landed): then the edit is merged again.
        const shown = this.editor.canAdopt() ? this.editor.documents()?.find(doc => doc.id === edit.doc) : undefined;
        if (!shown || !this.texts.current(shown)) {
          await this.engine.call({ t: 'abort', doc: edit.doc });
          break;
        }
        taken();
        try {
          // Only what the edit changed is new: every other object the editor shows stays as it is.
          this.editor.adopt(edit.doc, applyShared(shown.project, sealGeometry(JSON.parse(reply.ops, internBitmapReviver) as SyncOp[])), 'Edit from tablet');
        } catch (cause) {
          await this.engine.call({ t: 'abort', doc: edit.doc });
          this.sendText((await this.engine.call({ t: 'snapshot', doc: edit.doc, name: current.name,
            reason: `The PC could not apply an edit: ${String(cause)}` })).message, edit.client);
          continue;
        }
        const done = await this.engine.call({ t: 'commit', doc: edit.doc });
        this.sendText(done.others, undefined, edit.client);
        this.sendText(done.origin, edit.client);
        continue;
      }
      taken();
      // The worker lost the document (it was restarted): share it again from scratch.
      if (reply.unknown) { this.known.delete(edit.doc); this.texts.forget(edit.doc); this.again = true; }
      this.sendText(reply.resend ?? reply.failed, edit.client);
      this.sendText(reply.others, undefined, edit.client);
      this.sendText(reply.origin, edit.client);
    }
    if (this.queue.length) this.editor.retry();
  }
}

/** What the browser editor gives the client. */
export type ClientEditor = {
  /** Call sync again soon: it had to wait for the editor to settle. */
  retry(): void;
  /** Documents the client shows, or undefined while edits are not settled. */
  documents(): SharedDocument[] | undefined;
  canAdopt(): boolean;
  open(doc: RemoteDocument, first: boolean): void;
  close(doc: string): void;
  adopt(doc: string, project: Project, label: string): void;
  connection(state: 'connecting' | 'connected' | 'offline', detail?: string): void;
  saved(doc: string, error?: string): void;
};

/** A connection to the PC: the browser's WebSocket, or the app's native one. */
export type RemoteSocket = {
  readonly open: boolean;
  send(text: string): void;
  close(): void;
};
export type SocketEvents = { open(): void; message(text: string): void; close(reason?: string): void };

function browserSocket(key: string, events: SocketEvents): RemoteSocket {
  const socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/remote/ws?k=${encodeURIComponent(key)}`);
  socket.onopen = () => events.open();
  socket.onmessage = event => events.message(String(event.data));
  socket.onclose = () => events.close();
  return {
    get open() { return socket.readyState === WebSocket.OPEN; },
    send: text => socket.send(text),
    close: () => socket.close(),
  };
}

/**
 * The app's connection (Window > Connect to Web Server): the WebSocket runs in the
 * native layer, which checks an HTTPS server's certificate against the link.
 */
function nativeSocket(link: string, events: SocketEvents): RemoteSocket {
  let id: number | undefined, open = false, closed = false;
  let unlisten: (() => void) | undefined;
  const finish = (reason?: string) => {
    if (closed) return;
    closed = true;
    open = false;
    unlisten?.();
    events.close(reason);
  };
  void (async () => {
    const [{ invoke }, { listen }] = await Promise.all([import('@tauri-apps/api/core'), import('@tauri-apps/api/event')]);
    type Event = { id: number } & ({ kind: 'open' } | { kind: 'message'; message: string } | { kind: 'close'; reason?: string | null });
    // Events can arrive before invoke returns the id, so keep the early ones.
    const early: Event[] = [];
    const handle = (event: Event) => {
      if (event.id !== id || closed) return;
      if (event.kind === 'open') { open = true; events.open(); }
      else if (event.kind === 'message') events.message(event.message);
      else finish(event.reason ?? undefined);
    };
    unlisten = await listen<Event>('remote-client', ({ payload }) => { if (id === undefined) early.push(payload); else handle(payload); });
    if (closed) { unlisten(); return; }
    id = await invoke<number>('remote_client_connect', { link });
    early.splice(0).forEach(handle);
  })().catch(cause => finish(cause instanceof Error ? cause.message : String(cause)));
  return {
    get open() { return open; },
    send: text => { if (id !== undefined) void import('@tauri-apps/api/core').then(({ invoke }) => invoke('remote_client_send', { id, message: text })).catch(console.warn); },
    close: () => {
      if (id !== undefined) void import('@tauri-apps/api/core').then(({ invoke }) => invoke('remote_client_close', { id })).catch(console.warn);
      finish();
    },
  };
}

export class RemoteClient {
  private socket: RemoteSocket | undefined;
  private stopped = false;
  /** Comparing and parsing projects runs here, off the editor's thread (remote-client-core.ts). */
  private engine = backgroundCore<CoreRequest, CoreReply>(
    () => new Worker(new URL('./remote-sync-worker.ts', import.meta.url), { type: 'module', name: 'Splash live sync' }),
    () => new ClientCore());
  /** Documents the PC shares. */
  private known = new Set<string>();
  private texts = new ProjectTexts(entries => void this.engine.call({ t: 'bitmaps', entries }));
  private running = false;
  private again = false;
  /** PC changes the worker took that the editor could not show yet. */
  private adopting: { doc: string; ops: SyncOp[] }[] = [];
  /** The PC's first message arrived: what it sends now builds on it. */
  private welcomed = false;
  private updates: { message: Extract<HostMessage, { t: 'update' | 'snapshot' }>; text: string }[] = [];
  private audio = new Map<number, { resolve: (bytes: Uint8Array) => void; reject: (cause: Error) => void }>();
  private nextAudio = 0;
  private retry = 500;

  /**
   * `key`: the access key of the page's own link (a browser opened from it).
   * `link`: a whole Web Server link, for the app connecting through its native socket.
   * `socket`: another way to reach the PC.
   */
  constructor(private editor: ClientEditor,
    private target: { key: string } | { link: string } | { socket(events: SocketEvents): RemoteSocket }) {}


  connect() {
    if (this.stopped) return;
    this.welcomed = false;
    this.editor.connection('connecting');
    let socket: RemoteSocket | undefined = undefined;
    const events: SocketEvents = {
      open: () => { this.retry = 500; socket?.send(JSON.stringify({ t: 'hello', client: '', delta: 1 } satisfies ClientMessage)); },
      message: text => {
        try { this.receive(text); } catch (cause) { console.warn(cause); }
      },
      close: reason => {
        if (this.socket !== socket) return;
        this.socket = undefined;
        for (const pending of this.audio.values()) pending.reject(Error('The PC disconnected.'));
        this.audio.clear();
        if (this.stopped) return;
        this.editor.connection('offline', reason ? `${reason} Trying again…` : 'Reconnecting to the PC…');
        setTimeout(() => this.connect(), this.retry);
        this.retry = Math.min(this.retry * 2, 8000);
      },
    };
    socket = 'socket' in this.target ? this.target.socket(events)
      : 'link' in this.target ? nativeSocket(this.target.link, events) : browserSocket(this.target.key, events);
    this.socket = socket;
  }

  /** Close the connection for good. */
  disconnect() {
    this.stopped = true;
    this.engine.stop('Disconnected from the PC.');
    const socket = this.socket;
    this.socket = undefined;
    socket?.close();
    for (const pending of this.audio.values()) pending.reject(Error('Disconnected from the PC.'));
    this.audio.clear();
  }

  get connected() { return !!this.socket?.open; }

  private send(message: ClientMessage) {
    if (this.connected) this.socket!.send(inlineBitmapUrls(JSON.stringify(message)));
  }

  private receive(text: string) {
    const message = JSON.parse(text, internBitmapReviver) as HostMessage;
    // Changes the PC sent to everyone before it greeted this device are in its welcome.
    if (!this.welcomed && (message.t === 'update' || message.t === 'snapshot' || message.t === 'documents' || message.t === 'resend')) return;
    if (message.t === 'welcome') {
      this.welcomed = true;
      this.known.clear();
      this.texts.forget();
      this.updates = [];
      void this.engine.call({ t: 'host', text });
      message.documents.forEach((doc, i) => {
        this.known.add(doc.id);
        this.editor.open(doc, i === 0);
      });
      this.editor.connection('connected');
    } else if (message.t === 'documents') {
      void this.engine.call({ t: 'host', text });
      for (const id of [...this.known]) if (!message.documents.some(doc => doc.id === id)) {
        this.known.delete(id);
        this.texts.forget(id);
        this.editor.close(id);
      }
      for (const doc of message.documents) if (!this.known.has(doc.id)) this.send({ t: 'resync', doc: doc.id });
    } else if (message.t === 'update' || message.t === 'snapshot') {
      this.updates.push({ message, text });
      this.kick();
    } else if (message.t === 'resend') {
      void this.engine.call({ t: 'resend', doc: message.doc, seq: message.seq }).then(reply => this.sendText(reply.edit));
    } else if (message.t === 'saved') this.editor.saved(message.doc, message.error);
    else if (message.t === 'audio') {
      const pending = this.audio.get(message.req);
      this.audio.delete(message.req);
      if (message.data !== undefined) pending?.resolve(fromBase64(message.data));
      else pending?.reject(Error(message.error ?? 'Audio is unavailable.'));
    }
  }

  private sendText(text: string | undefined) {
    if (text && this.connected) this.socket!.send(text);
  }

  private kick() {
    if (this.running) { this.again = true; return; }
    if (!this.sync()) this.editor.retry();
  }

  /**
   * Send local edits and show waiting host updates. Call after every editor change.
   * The work runs in the background; returns false when the editor was busy and an
   * update has to wait: call again soon.
   */
  sync(): boolean {
    if (!this.connected) return true;
    if (this.running) { this.again = true; return true; }
    this.running = true;
    void this.pump().catch(console.warn).finally(() => {
      this.running = false;
      if (this.again) { this.again = false; this.kick(); }
    });
    return !!this.editor.documents() && (!(this.updates.length || this.adopting.length) || this.editor.canAdopt());
  }

  private async pump() {
    const find = (id: string) => this.editor.documents()?.find(doc => doc.id === id);
    // PC changes the worker already took wait here until the editor can show them.
    while (this.adopting.length && this.editor.canAdopt()) {
      const { doc, ops } = this.adopting.shift()!;
      const current = find(doc);
      if (current) this.editor.adopt(doc, applyShared(current.project, ops), 'Update from PC');
    }
    while (this.updates.length && !this.adopting.length) {
      const { message, text } = this.updates[0];
      if (message.t === 'snapshot') {
        if (!this.editor.canAdopt()) break;
        this.updates.shift();
        await this.engine.call({ t: 'host', text });
        const { doc } = message;
        this.texts.forget(doc.id);
        if (this.known.has(doc.id)) this.editor.adopt(doc.id, doc.project, 'Update from PC');
        else { this.known.add(doc.id); this.editor.open(doc, false); }
        if (message.reason) this.editor.connection('connected', message.reason);
        continue;
      }
      const documents = this.editor.documents();
      // Mid-stroke the editor shares nothing: keep the update (often the answer to
      // this tablet's last edit) for the next sync instead of dropping it.
      if (!documents) break;
      const local = documents.find(doc => doc.id === message.doc);
      if (!local) { this.updates.shift(); continue; }
      const mode = this.editor.canAdopt() ? 'receive' : 'settle';
      const reply = await this.engine.call({ t: 'update', update: message, json: this.texts.changed(local), mode });
      if (mode === 'settle' && !reply.settled) break;
      this.updates.shift();
      // The update did not fit what this device holds: the PC's snapshot puts it right.
      if (reply.resync) this.send({ t: 'resync', doc: message.doc });
      if (reply.ops) {
        // Small changes on top of what the editor shows now; the next sync shares anything newer.
        // The editor may have started a stroke while the worker ran: then they wait.
        const ops = sealGeometry(JSON.parse(reply.ops, internBitmapReviver) as SyncOp[]);
        const current = this.editor.canAdopt() ? find(message.doc) : undefined;
        if (current) this.editor.adopt(message.doc, applyShared(current.project, ops), 'Update from PC');
        else this.adopting.push({ doc: message.doc, ops });
      }
      this.sendText(reply.edit);
    }
    // Until the PC's changes are shown, the editor's text would undo them.
    if (this.adopting.length) return;
    for (const doc of this.editor.documents() ?? []) {
      if (!this.known.has(doc.id)) continue;
      const json = this.texts.changed(doc);
      if (json === undefined) continue;
      this.sendText((await this.engine.call({ t: 'local', doc: doc.id, json })).edit);
    }
  }

  save(doc: string) { this.send({ t: 'save', doc }); }

  readAudio(doc: string, path: string, signal?: AbortSignal) {
    return new Promise<Uint8Array>((resolve, reject) => {
      if (!this.connected) { reject(Error('The PC is not connected.')); return; }
      const req = ++this.nextAudio;
      this.audio.set(req, { resolve, reject });
      signal?.addEventListener('abort', () => { this.audio.delete(req); reject(signal.reason); }, { once: true });
      this.send({ t: 'audio', req, doc, path });
    });
  }
}
