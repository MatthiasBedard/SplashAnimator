import type { Project } from '../../../packages/document/src';
import { encodeProjectRevision, type EncodedRevision } from '../../../packages/document/src/storage';

let worker: Worker | null = null;
let next = 0;
const waiting = new Map<number, { resolve: (value: EncodedRevision) => void; reject: (error: Error) => void }>();

function fail(error: Error) {
  for (const job of waiting.values()) job.reject(error);
  waiting.clear();
  worker?.terminate();
  worker = null;
}

function start(): Worker {
  const created = new Worker(new URL('./autosave-worker.ts', import.meta.url), { type: 'module', name: 'Splash autosave' });
  created.onmessage = (event: MessageEvent<{ id: number; ok: boolean; encoded?: EncodedRevision; error?: string }>) => {
    const { id, ok, encoded, error } = event.data;
    const job = waiting.get(id);
    if (!job) return;
    waiting.delete(id);
    if (ok && encoded) job.resolve(encoded);
    else job.reject(new Error(error ?? 'Autosave could not prepare the project.'));
  };
  created.onerror = event => { event.preventDefault(); fail(new Error('Autosave worker failed.')); };
  created.onmessageerror = () => fail(new Error('Autosave worker response could not be read.'));
  return created;
}

/** Builds an autosave revision from the project's JSON text in a background worker.
 * Without worker support it builds it here instead. */
export function encodeAutosave(snapshot: string): Promise<EncodedRevision> {
  if (typeof Worker === 'undefined')
    return Promise.resolve().then(() => encodeProjectRevision(JSON.parse(snapshot) as Project, true));
  worker ??= start();
  const id = ++next;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    worker!.postMessage({ id, snapshot });
  });
}
