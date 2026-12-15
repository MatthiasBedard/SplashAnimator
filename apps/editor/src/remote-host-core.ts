/**
 * The PC side of live sync, written to run in a background worker
 * (remote-host-worker.ts). It keeps each project as browsers last heard it, works out
 * what to tell them from the editor's project text, and merges and checks their edits,
 * so comparing, copying and validating whole projects never runs on the editor's
 * thread. The editor gets a browser edit back as the few operations that change what it
 * shows. Without worker support the same code runs in the page.
 */
import { validateProject, type Project } from '../../../packages/document/src/index';
import { diffProjects, HostDocument, ResendNeeded, type ClientMessage, type HostMessage, type SyncOp } from './remote-sync';

type Edit = Extract<ClientMessage, { t: 'edit' }>;

/** Requests from the page. Project text is the editor's JSON of a document. */
export type HostRequest =
  /** blob: URLs of bitmaps in the editor's project text, with their data: URLs. */
  | { t: 'bitmaps'; entries: [string, string][] }
  /** The editor's current project. Answers with what browsers need to hear, if anything. */
  | { t: 'local'; doc: string; name: string; json: string }
  | { t: 'close'; doc: string }
  /** The first message for a browser that just connected. */
  | { t: 'welcome'; you: string; documents: { id: string; name: string }[]; active: string }
  | { t: 'snapshot'; doc: string; name: string; reason?: string }
  /**
   * A browser's edit message, as text. `json`: the editor's project when it changed since
   * the last request. Answers with the operations the editor has to show before `commit`,
   * or with the messages to send when the editor shows the result already.
   */
  | { t: 'edit'; client: number; doc: string; name: string; text: string; json?: string; confirm: 'note' | 'full' }
  /** The editor shows the edit: browsers can hear it. */
  | { t: 'commit'; doc: string }
  /** The editor could not show the edit; it is asked again later. */
  | { t: 'abort'; doc: string };

/** Messages are text, ready to send. */
export type HostReply = {
  /** The document is not shared (yet). */
  unknown?: boolean;
  /** The editor's own changes, for every browser. */
  update?: string;
  /** For `local`: the document is new to browsers; for `snapshot` and `welcome`: the answer. */
  message?: string;
  /** For `edit`: operations that turn the editor's project into the merged one, as text. */
  ops?: string;
  /** The taken edit for the other browsers, and for the browser that made it. */
  others?: string;
  origin?: string;
  /** For the browser that made the edit: send it again in full, or start over from this snapshot. */
  resend?: string;
  failed?: string;
};

type Pending = { prepared: { project: Project; ops: SyncOp[] }; edit: Edit; client: number; before: number; confirm: 'note' | 'full' };
type Entry = { doc: HostDocument; local: Project; name: string; pending?: Pending };

export class HostCore {
  private docs = new Map<string, Entry>();
  private bitmaps = new Map<string, string>();

  /** The editor's text names stored bitmaps by blob: URLs; browsers get them as data: URLs. */
  private parseLocal(json: string): Project {
    if (!this.bitmaps.size || !json.includes('blob:')) return JSON.parse(json) as Project;
    return JSON.parse(json, (key, value) =>
      key === 'dataUrl' && typeof value === 'string' && value.startsWith('blob:') ? this.bitmaps.get(value) ?? value : value) as Project;
  }

  private snapshot(id: string, entry: Entry, reason?: string) {
    return JSON.stringify({ t: 'snapshot', doc: { id, name: entry.name, rev: entry.doc.rev, project: entry.doc.shared }, reason } satisfies HostMessage);
  }

  /** Take the editor's project: the update for browsers, when they would see a change. */
  private share(id: string, entry: Entry, json: string): string | undefined {
    entry.local = this.parseLocal(json);
    entry.pending = undefined;
    const ops = entry.doc.publishLocal(entry.local);
    return ops && JSON.stringify({ t: 'update', doc: id, rev: entry.doc.rev, ops, origin: 'host' } satisfies HostMessage);
  }

  private finish(id: string, entry: Entry, pending: Pending): HostReply {
    const { prepared, edit, client } = pending;
    const rev = entry.doc.commit(prepared);
    entry.local = prepared.project;
    entry.pending = undefined;
    const update = { t: 'update', doc: id, rev, ops: prepared.ops, origin: String(client), seq: edit.seq } as const;
    // The edit landed as sent: its device needs only a note, the others the changes.
    if (pending.confirm === 'note' && edit.base === pending.before && JSON.stringify(prepared.ops) === JSON.stringify(edit.ops))
      return { others: JSON.stringify(update satisfies HostMessage), origin: JSON.stringify({ ...update, ops: [], same: 1 } satisfies HostMessage) };
    const text = JSON.stringify(update satisfies HostMessage);
    return { others: text, origin: text };
  }

  handle(request: HostRequest): HostReply {
    switch (request.t) {
      case 'bitmaps':
        for (const [url, data] of request.entries) this.bitmaps.set(url, data);
        return {};
      case 'local': {
        const entry = this.docs.get(request.doc);
        if (entry) {
          entry.name = request.name;
          return { update: this.share(request.doc, entry, request.json) };
        }
        const local = this.parseLocal(request.json);
        const made: Entry = { doc: new HostDocument(request.doc, local), local, name: request.name };
        this.docs.set(request.doc, made);
        return { message: this.snapshot(request.doc, made) };
      }
      case 'close':
        this.docs.delete(request.doc);
        return {};
      case 'welcome': {
        const documents = request.documents.flatMap(({ id, name }) => {
          const entry = this.docs.get(id);
          return entry ? [{ id, name, rev: entry.doc.rev, project: entry.doc.shared }] : [];
        });
        return { message: JSON.stringify({ t: 'welcome', you: request.you, documents, active: request.active } satisfies HostMessage) };
      }
      case 'snapshot': {
        const entry = this.docs.get(request.doc);
        if (!entry) return { unknown: true };
        entry.name = request.name;
        return { message: this.snapshot(request.doc, entry, request.reason) };
      }
      case 'edit': {
        const entry = this.docs.get(request.doc);
        if (!entry) return { unknown: true };
        entry.name = request.name;
        entry.pending = undefined;
        const reply: HostReply = {};
        if (request.json !== undefined) reply.update = this.share(request.doc, entry, request.json);
        const edit = JSON.parse(request.text) as Edit;
        try {
          const before = entry.doc.rev;
          const prepared = entry.doc.prepare(entry.local, edit.ops, validateProject, edit.base);
          const pending: Pending = { prepared, edit, client: request.client, before, confirm: request.confirm };
          // Shape-level changes inside a keyframe: the editor keeps every object the edit left alone.
          const ops = diffProjects(entry.local, prepared.project, true);
          if (!ops.length) return { ...reply, ...this.finish(request.doc, entry, pending) };
          entry.pending = pending;
          return { ...reply, ops: JSON.stringify(ops) };
        } catch (cause) {
          // A keyframe the PC changed since: the browser sends its edit again with whole keyframes.
          if (cause instanceof ResendNeeded && !edit.full)
            return { ...reply, resend: JSON.stringify({ t: 'resend', doc: request.doc, seq: edit.seq } satisfies HostMessage) };
          return { ...reply, failed: this.snapshot(request.doc, entry, `The PC could not apply an edit: ${String(cause)}`) };
        }
      }
      case 'commit': {
        const entry = this.docs.get(request.doc);
        return entry?.pending ? this.finish(request.doc, entry, entry.pending) : { unknown: true };
      }
      case 'abort': {
        const entry = this.docs.get(request.doc);
        if (entry) entry.pending = undefined;
        return {};
      }
    }
  }
}
