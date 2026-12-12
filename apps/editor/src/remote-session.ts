/**
 * Transport and event handling for LAN web access. The desktop editor runs a
 * `RemoteHost`; a browser opened from the Web Server link runs a `RemoteClient`.
 * Edits travel as timestamped change messages (see remote-sync.ts) only while the
 * server is deployed. The host applies them in timestamp order, each on top of the
 * last, and broadcasts the result, so every device ends with the same project.
 */
import type { Project } from '../../../packages/document/src/index';
import {
  ClientDocument, HostDocument, ResendNeeded,
  type ClientMessage, type HostMessage, type RemoteDocument,
} from './remote-sync';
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

export type SharedDocument = { id: string; name: string; project: Project };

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
  private queue: Edit[] = [];
  private unlisten: (() => void) | undefined;
  status: WebServerStatus = { running: false, port: 0, urls: [], qrSvg: null, clients: 0 };

  constructor(private editor: HostEditor) {}

  private async invoke<T>(command: string, args: Record<string, unknown> = {}) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<T>(command, args);
  }
  private send(message: HostMessage, client?: number) {
    void this.invoke('web_server_send', { client: client ?? null, message: inlineBitmapUrls(JSON.stringify(message)) }).catch(console.warn);
  }
  private setStatus(status: WebServerStatus) {
    this.status = status;
    this.editor.changed(status);
  }

  async refresh() {
    this.setStatus(await this.invoke<WebServerStatus>('web_server_status'));
    if (this.status.running) await this.listen();
  }

  async start(port: number, https = false) {
    await this.listen();
    this.setStatus(await this.invoke<WebServerStatus>('web_server_start', { port, https }));
  }

  async stop() {
    this.setStatus(await this.invoke<WebServerStatus>('web_server_stop'));
    this.unlisten?.();
    this.unlisten = undefined;
    this.docs.clear();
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
      const ops = shared.publishLocal(doc.project);
      if (ops) this.send({ t: 'update', doc: doc.id, rev: shared.rev, ops, origin: 'host' });
    }
    for (const id of [...this.docs.keys()]) if (!documents.some(doc => doc.id === id)) this.docs.delete(id);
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
        const merged = shared.merge(current.project, edit.ops, project => this.editor.validate(project), edit.base);
        this.editor.adopt(edit.doc, merged.project, 'Edit from tablet');
        this.send({ t: 'update', doc: edit.doc, rev: merged.rev, ops: merged.ops, origin: String(edit.client), seq: edit.seq });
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

export class RemoteClient {
  private socket: WebSocket | undefined;
  private docs = new Map<string, ClientDocument>();
  private updates: Extract<HostMessage, { t: 'update' | 'snapshot' }>[] = [];
  private audio = new Map<number, { resolve: (bytes: Uint8Array) => void; reject: (cause: Error) => void }>();
  private nextAudio = 0;
  private retry = 500;
  /** Messages from this browser come back from the host with this origin. */
  private id = '';

  constructor(private editor: ClientEditor, private key: string) {}

  connect() {
    this.editor.connection('connecting');
    const socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/remote/ws?k=${encodeURIComponent(this.key)}`);
    this.socket = socket;
    socket.onopen = () => { this.retry = 500; socket.send(JSON.stringify({ t: 'hello', client: '' } satisfies ClientMessage)); };
    socket.onmessage = event => {
      try { this.receive(JSON.parse(String(event.data), internBitmapReviver) as HostMessage); } catch (cause) { console.warn(cause); }
    };
    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.socket = undefined;
      for (const pending of this.audio.values()) pending.reject(Error('The PC disconnected.'));
      this.audio.clear();
      this.editor.connection('offline', 'Reconnecting to the PC…');
      setTimeout(() => this.connect(), this.retry);
      this.retry = Math.min(this.retry * 2, 8000);
    };
  }

  get connected() { return this.socket?.readyState === WebSocket.OPEN; }

  private send(message: ClientMessage) {
    if (this.connected) this.socket!.send(inlineBitmapUrls(JSON.stringify(message)));
  }

  private receive(message: HostMessage) {
    if (message.t === 'welcome') {
      this.id = message.you;
      this.docs.clear();
      this.updates = [];
      message.documents.forEach((doc, i) => {
        this.docs.set(doc.id, new ClientDocument(doc.id, doc.project, doc.rev));
        this.editor.open(doc, i === 0);
      });
      this.editor.connection('connected');
    } else if (message.t === 'documents') {
      for (const id of [...this.docs.keys()]) if (!message.documents.some(doc => doc.id === id)) {
        this.docs.delete(id);
        this.editor.close(id);
      }
      for (const doc of message.documents) if (!this.docs.has(doc.id)) this.send({ t: 'resync', doc: doc.id });
    } else if (message.t === 'update' || message.t === 'snapshot') {
      this.updates.push(message);
      if (!this.sync()) this.editor.retry();
    } else if (message.t === 'resend') {
      const edit = this.docs.get(message.doc)?.resend(message.seq);
      if (edit) this.send(edit);
    } else if (message.t === 'saved') this.editor.saved(message.doc, message.error);
    else if (message.t === 'audio') {
      const pending = this.audio.get(message.req);
      this.audio.delete(message.req);
      if (message.data !== undefined) pending?.resolve(fromBase64(message.data));
      else pending?.reject(Error(message.error ?? 'Audio is unavailable.'));
    }
  }

  /** Send local edits and show waiting host updates. Call after every editor change. */
  sync(): boolean {
    if (!this.connected) return true;
    if (this.updates.length && !this.editor.canAdopt()) {
      // Busy here: still take confirmations that leave the shown project as it is.
      for (let update = this.updates[0]; update?.t === 'update'; update = this.updates[0]) {
        const local = this.editor.documents()?.find(doc => doc.id === update.doc);
        if (!local || !this.docs.get(update.doc)?.settle(local.project, update, this.id)) break;
        this.updates.shift();
      }
    }
    if (this.updates.length && this.editor.canAdopt()) {
      const updates = this.updates;
      this.updates = [];
      for (const update of updates) {
        if (update.t === 'snapshot') {
          const { doc } = update;
          const known = this.docs.get(doc.id);
          if (known) known.reset(doc.project, doc.rev);
          else this.docs.set(doc.id, new ClientDocument(doc.id, doc.project, doc.rev));
          if (known) this.editor.adopt(doc.id, doc.project, 'Update from PC');
          else this.editor.open(doc, false);
          if (update.reason) this.editor.connection('connected', update.reason);
          continue;
        }
        const shared = this.docs.get(update.doc);
        const local = this.editor.documents()?.find(doc => doc.id === update.doc);
        if (!shared || !local) continue;
        const next = shared.receive(local.project, update, this.id);
        // The same object back means the update left what this browser shows as it is.
        if (next !== local.project) this.editor.adopt(update.doc, next, 'Update from PC');
      }
    }
    const documents = this.editor.documents();
    for (const doc of documents ?? []) {
      const edit = this.docs.get(doc.id)?.nextEdit(doc.project);
      if (edit) this.send(edit);
    }
    return !!documents && !this.updates.length;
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
