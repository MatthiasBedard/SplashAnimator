/**
 * Transport and event handling for LAN web access. The desktop editor runs a
 * `RemoteHost`; a browser opened from the Web Server link runs a `RemoteClient`.
 * Edits travel as timestamped change messages (see remote-sync.ts) only while the
 * server is deployed. The host applies them in timestamp order, each on top of the
 * last, and broadcasts the result, so every device ends with the same project.
 */
import type { Project } from '../../../packages/document/src/index';
import {
  applyShared, HostDocument, ResendNeeded,
  type ClientMessage, type HostMessage, type RemoteDocument, type SyncOp,
} from './remote-sync';
import { ClientCore, type CoreReply, type CoreRequest } from './remote-client-core';
import { inlineBitmapUrls, internBitmapReviver } from '../../../packages/document/src/bitmap-format';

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

/** What the desktop editor gives the host. */
export type HostEditor = {
  /** Call sync again soon: it had to wait for the editor to settle. */
  retry(): void;
  /** Open documents with their main-timeline projects, or undefined while that is not settled (a drag, a symbol draft). */
  documents(): SharedDocument[] | undefined;
  /** Whether a browser edit can be applied now. */
  canAdopt(): boolean;
  adopt(doc: string, project: Project, label: string): void;
  validate(project: Project): void;
  save(doc: string): Promise<string | undefined>;
  readAudio(doc: string, path: string): Promise<Uint8Array>;
  changed(status: WebServerStatus): void;
};

type Edit = Extract<ClientMessage, { t: 'edit' }> & { client: number };

export class RemoteHost {
  private docs = new Map<string, HostDocument>();
  /** The editor's project text when its changes were last shared, by document. */
  private published = new Map<string, string>();
  private queue: Edit[] = [];
  private unlisten: (() => void) | undefined;
  status: WebServerStatus = { running: false, port: 0, urls: [], qrSvg: null, clients: 0 };

  constructor(private editor: HostEditor) {}

  private async invoke<T>(command: string, args: Record<string, unknown> = {}) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<T>(command, args);
  }
  /** To one device, or to every device (but `except`) when `client` is omitted. */
  private send(message: HostMessage, client?: number, except?: number) {
    void this.invoke('web_server_send', { client: client ?? null, except: except ?? null, message: inlineBitmapUrls(JSON.stringify(message)) }).catch(console.warn);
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
    this.setStatus(await this.invoke<WebServerStatus>('web_server_status'));
    if (this.status.running) await this.listen();
  }

  async start(port: number, https = false, confirm: 'note' | 'full' = 'note') {
    this.confirm = confirm;
    await this.listen();
    this.setStatus(await this.invoke<WebServerStatus>('web_server_start', { port, https }));
  }

  async stop() {
    this.setStatus(await this.invoke<WebServerStatus>('web_server_stop'));
    this.unlisten?.();
    this.unlisten = undefined;
    this.docs.clear();
    this.published.clear();
    this.queue = [];
  }

  private async listen() {
    if (this.unlisten) return;
    const { listen } = await import('@tauri-apps/api/event');
    type Event = { kind: 'connect' | 'disconnect'; client: number } | { kind: 'message'; client: number; message: string };
    this.unlisten = await listen<Event>('web-server', ({ payload }) => {
      if (payload.kind === 'message') {
        try { this.receive(payload.client, JSON.parse(payload.message, internBitmapReviver) as ClientMessage); } catch (cause) { console.warn(cause); }
      } else {
        this.status = { ...this.status, clients: Math.max(0, this.status.clients + (payload.kind === 'connect' ? 1 : -1)) };
        this.editor.changed(this.status);
      }
    });
  }

  private remoteDocument(doc: SharedDocument): RemoteDocument {
    let shared = this.docs.get(doc.id);
    if (!shared) this.docs.set(doc.id, shared = new HostDocument(doc.id, doc.project));
    shared.publishLocal(doc.project);
    return { id: doc.id, name: doc.name, rev: shared.rev, project: shared.shared };
  }

  private receive(client: number, message: ClientMessage) {
    if (message.t === 'hello') {
      const documents = this.editor.documents();
      if (!documents) { setTimeout(() => this.receive(client, message), 250); return; }
      this.send({ t: 'welcome', you: String(client), documents: documents.map(doc => this.remoteDocument(doc)), active: documents[0]?.id ?? '' }, client);
    } else if (message.t === 'resync') {
      const doc = this.editor.documents()?.find(entry => entry.id === message.doc);
      if (doc) this.send({ t: 'snapshot', doc: this.remoteDocument(doc) }, client);
    } else if (message.t === 'edit') {
      this.queue.push({ ...message, client });
      this.queue.sort((a, b) => a.ts - b.ts);
      if (!this.sync()) this.editor.retry();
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

  /**
   * Share local edits and apply waiting browser edits. Call after every editor change.
   * Returns false when something had to wait for the editor to settle: call again soon.
   */
  sync(): boolean {
    if (!this.status.running) return true;
    const documents = this.editor.documents();
    if (!documents) return false;
    const before = [...this.docs.keys()].join('\u0000');
    for (const doc of documents) {
      const shared = this.docs.get(doc.id);
      if (!shared) {
        this.send({ t: 'snapshot', doc: this.remoteDocument(doc) });
        continue;
      }
      // Unchanged project text: nothing to share, and no walk over the whole project.
      if (doc.json !== undefined && this.published.get(doc.id) === doc.json) continue;
      const ops = shared.publishLocal(doc.project);
      if (doc.json !== undefined) this.published.set(doc.id, doc.json);
      if (ops) this.send({ t: 'update', doc: doc.id, rev: shared.rev, ops, origin: 'host' });
    }
    for (const id of [...this.docs.keys()]) if (!documents.some(doc => doc.id === id)) { this.docs.delete(id); this.published.delete(id); }
    if ([...this.docs.keys()].join('\u0000') !== before)
      this.send({ t: 'documents', documents: documents.map(({ id, name }) => ({ id, name })) });
    if (!this.queue.length) return true;
    if (!this.editor.canAdopt()) return false;
    // Earliest first; each edit lands on top of everything before it.
    const queue = this.queue;
    this.queue = [];
    for (const edit of queue) {
      const current = this.editor.documents()?.find(doc => doc.id === edit.doc);
      const shared = this.docs.get(edit.doc);
      if (!current || !shared) {
        this.send({ t: 'documents', documents: documents.map(({ id, name }) => ({ id, name })) }, edit.client);
        continue;
      }
      try {
        const before = shared.rev;
        const merged = shared.merge(current.project, edit.ops, project => this.editor.validate(project), edit.base);
        this.editor.adopt(edit.doc, merged.project, 'Edit from tablet');
        const update = { t: 'update', doc: edit.doc, rev: merged.rev, ops: merged.ops, origin: String(edit.client), seq: edit.seq } as const;
        // The edit landed as sent: its device needs only a note, the others the changes.
        if (this.confirm === 'note' && edit.base === before && JSON.stringify(merged.ops) === JSON.stringify(edit.ops)) {
          this.send(update, undefined, edit.client);
          this.send({ ...update, ops: [], same: 1 }, edit.client);
        } else this.send(update);
      } catch (cause) {
        // A keyframe the PC changed since: the browser sends its edit again with whole keyframes.
        if (cause instanceof ResendNeeded && !edit.full) { this.send({ t: 'resend', doc: edit.doc, seq: edit.seq }, edit.client); continue; }
        this.send({ t: 'snapshot', doc: this.remoteDocument(current), reason: `The PC could not apply an edit: ${String(cause)}` }, edit.client);
      }
    }
    return true;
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
type RemoteSocket = {
  readonly open: boolean;
  send(text: string): void;
  close(): void;
};
type SocketEvents = { open(): void; message(text: string): void; close(reason?: string): void };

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

/** Runs ClientCore in a background worker, or here where workers are unavailable. */
function syncEngine() {
  let worker: Worker | undefined, core: ClientCore | undefined, next = 0, failed = false;
  const waiting = new Map<number, { resolve: (reply: CoreReply) => void; reject: (cause: Error) => void }>();
  const start = () => {
    if (failed || typeof Worker === 'undefined') { core ??= new ClientCore(); return; }
    try {
      worker = new Worker(new URL('./remote-sync-worker.ts', import.meta.url), { type: 'module', name: 'Splash live sync' });
    } catch { failed = true; core ??= new ClientCore(); return; }
    worker.onmessage = (event: MessageEvent<{ id: number; ok: boolean; reply?: CoreReply; error?: string }>) => {
      const job = waiting.get(event.data.id);
      waiting.delete(event.data.id);
      if (event.data.ok) job?.resolve(event.data.reply ?? {});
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
    call(request: CoreRequest): Promise<CoreReply> {
      if (!worker && !core) start();
      if (core) { const local = core; return Promise.resolve().then(() => local.handle(request)); }
      const id = ++next;
      return new Promise((resolve, reject) => {
        waiting.set(id, { resolve, reject });
        worker!.postMessage({ id, request });
      });
    },
    stop() {
      worker?.terminate();
      worker = undefined;
      for (const job of waiting.values()) job.reject(Error('Disconnected from the PC.'));
      waiting.clear();
    },
  };
}

export class RemoteClient {
  private socket: RemoteSocket | undefined;
  private stopped = false;
  private engine = syncEngine();
  /** Documents the PC shares. */
  private known = new Set<string>();
  /** The editor's project text the worker last saw, by document. */
  private sent = new Map<string, string>();
  private texts = new WeakMap<object, string>();
  private bitmapsShared = new Set<string>();
  private running = false;
  private again = false;
  /** PC changes the worker took that the editor could not show yet. */
  private adopting: { doc: string; ops: SyncOp[] }[] = [];
  private updates: { message: Extract<HostMessage, { t: 'update' | 'snapshot' }>; text: string }[] = [];
  private audio = new Map<number, { resolve: (bytes: Uint8Array) => void; reject: (cause: Error) => void }>();
  private nextAudio = 0;
  private retry = 500;

  /**
   * `key`: the access key of the page's own link (a browser opened from it).
   * `link`: a whole Web Server link, for the app connecting through its native socket.
   */
  constructor(private editor: ClientEditor, private target: { key: string } | { link: string }) {}


  connect() {
    if (this.stopped) return;
    this.editor.connection('connecting');
    let socket: RemoteSocket | undefined = undefined;
    const events: SocketEvents = {
      open: () => { this.retry = 500; socket?.send(JSON.stringify({ t: 'hello', client: '' } satisfies ClientMessage)); },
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
    socket = 'link' in this.target ? nativeSocket(this.target.link, events) : browserSocket(this.target.key, events);
    this.socket = socket;
  }

  /** Close the connection for good. */
  disconnect() {
    this.stopped = true;
    this.engine.stop();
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
    if (message.t === 'welcome') {
      this.known.clear();
      this.sent.clear();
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
        this.sent.delete(id);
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

  /** The editor's JSON of a document: given by the editor, or made once per project object. */
  private json(doc: SharedDocument) {
    if (doc.json !== undefined) return doc.json;
    let text = this.texts.get(doc.project);
    if (text === undefined) this.texts.set(doc.project, text = JSON.stringify(doc.project));
    return text;
  }

  /** Text to send with a request when the editor's project changed since the worker last saw it. */
  private changedJson(doc: SharedDocument) {
    const json = this.json(doc);
    if (this.sent.get(doc.id) === json) return undefined;
    this.sent.set(doc.id, json);
    this.shareBitmaps(json);
    return json;
  }

  /** The worker reads bitmaps by data: URL; tell it the ones the editor names by blob: URL. */
  private shareBitmaps(json: string) {
    if (!json.includes('blob:')) return;
    const entries: [string, string][] = [];
    for (const url of json.match(/blob:[^"'\s)\\]+/g) ?? []) {
      if (this.bitmapsShared.has(url)) continue;
      const data = inlineBitmapUrls(url);
      if (data === url) continue;
      this.bitmapsShared.add(url);
      entries.push([url, data]);
    }
    if (entries.length) void this.engine.call({ t: 'bitmaps', entries });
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
        this.sent.delete(doc.id);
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
      const reply = await this.engine.call({ t: 'update', update: message, json: this.changedJson(local), mode });
      if (mode === 'settle' && !reply.settled) break;
      this.updates.shift();
      if (reply.ops) {
        // Small changes on top of what the editor shows now; the next sync shares anything newer.
        // The editor may have started a stroke while the worker ran: then they wait.
        const ops = JSON.parse(reply.ops, internBitmapReviver) as SyncOp[];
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
      const json = this.changedJson(doc);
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
