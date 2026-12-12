/**
 * The tablet side of live sync, written to run in a background worker
 * (remote-sync-worker.ts). It keeps the project as the PC last shared it, works out
 * the edit to send from the editor's project text, and turns host updates into
 * small operations for the editor, so diffing and parsing whole projects never runs
 * on the editor's thread. Without worker support the same code runs in the page.
 */
import type { Project } from '../../../packages/document/src/index';
import { ClientDocument, diffProjects, type ClientMessage, type HostMessage, type SyncOp } from './remote-sync';

type Update = Extract<HostMessage, { t: 'update' }>;

/** Requests from the page. Project text is the editor's JSON of a document. */
export type CoreRequest =
  /** A welcome, snapshot or documents message from the PC, as text. */
  | { t: 'host'; text: string }
  /** blob: URLs of bitmaps in the editor's project text, with their data: URLs. */
  | { t: 'bitmaps'; entries: [string, string][] }
  /** The editor's current project; answers with the edit to send, if any. */
  | { t: 'local'; doc: string; json: string }
  /** A host update. `receive` applies it; `settle` takes it only if what the editor shows stays as it is. */
  | { t: 'update'; update: Update; json?: string; mode: 'receive' | 'settle' }
  | { t: 'resend'; doc: string; seq: number };

export type CoreReply = {
  /** An edit message to send to the PC, as text. */
  edit?: string;
  /** For `update`: operations that turn the editor's project into the one to show, as text. */
  ops?: string;
  /** For `settle`: whether the update was taken. */
  settled?: boolean;
};

export class ClientCore {
  private docs = new Map<string, { doc: ClientDocument; local: Project }>();
  private bitmaps = new Map<string, string>();
  private me = '';

  /** The editor's text names stored bitmaps by blob: URLs; the PC knows them by data: URLs. */
  private parseLocal(json: string): Project {
    if (!this.bitmaps.size || !json.includes('blob:')) return JSON.parse(json) as Project;
    return JSON.parse(json, (key, value) =>
      key === 'dataUrl' && typeof value === 'string' && value.startsWith('blob:') ? this.bitmaps.get(value) ?? value : value) as Project;
  }

  private edit(id: string): string | undefined {
    const entry = this.docs.get(id);
    const edit = entry?.doc.nextEdit(entry.local);
    return edit && JSON.stringify(edit satisfies ClientMessage);
  }

  handle(request: CoreRequest): CoreReply {
    switch (request.t) {
      case 'bitmaps':
        for (const [url, data] of request.entries) this.bitmaps.set(url, data);
        return {};
      case 'host': {
        const message = JSON.parse(request.text) as HostMessage;
        if (message.t === 'welcome') {
          this.me = message.you;
          this.docs.clear();
          for (const doc of message.documents)
            this.docs.set(doc.id, { doc: new ClientDocument(doc.id, doc.project, doc.rev), local: doc.project });
        } else if (message.t === 'snapshot') {
          const { doc } = message, known = this.docs.get(doc.id);
          if (known) { known.doc.reset(doc.project, doc.rev); known.local = doc.project; }
          else this.docs.set(doc.id, { doc: new ClientDocument(doc.id, doc.project, doc.rev), local: doc.project });
        } else if (message.t === 'documents') {
          for (const id of [...this.docs.keys()]) if (!message.documents.some(doc => doc.id === id)) this.docs.delete(id);
        }
        return {};
      }
      case 'local': {
        const entry = this.docs.get(request.doc);
        if (!entry) return {};
        entry.local = this.parseLocal(request.json);
        return { edit: this.edit(request.doc) };
      }
      case 'update': {
        const { update } = request, entry = this.docs.get(update.doc);
        if (!entry) return { settled: true };
        if (request.json !== undefined) entry.local = this.parseLocal(request.json);
        if (request.mode === 'settle') {
          const settled = entry.doc.settle(entry.local, update, this.me);
          return { settled, edit: settled ? this.edit(update.doc) : undefined };
        }
        const next = entry.doc.receive(entry.local, update, this.me);
        let ops: SyncOp[] | undefined;
        if (next !== entry.local) {
          ops = diffProjects(entry.local, next, true);
          entry.local = next;
        }
        // The answer to this tablet's own edit lets the next one go.
        return { ops: ops?.length ? JSON.stringify(ops) : undefined, edit: this.edit(update.doc) };
      }
      case 'resend': {
        const edit = this.docs.get(request.doc)?.doc.resend(request.seq);
        return { edit: edit && JSON.stringify(edit) };
      }
    }
  }
}
