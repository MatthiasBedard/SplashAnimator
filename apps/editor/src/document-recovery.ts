import { validateProject } from '../../../packages/document/src';
import { inlineBitmapUrls, internProjectBitmaps } from '../../../packages/document/src/bitmap-format';
import type { EditorRecovery } from './editor-state-types';

export const DOCUMENT_RECOVERY_KEY = 'splash-recovery-v1';
const DISCARDED_AUTOSAVES_KEY = 'splash-discarded-autosaves-v1';
const RECOVERY_OVERFLOW = 'indexeddb:v1';
const RECOVERY_STORE = 'snapshots';

type OverflowWrite = { value: string | null; revision: number; onError?: () => void };
let overflowWrite: OverflowWrite | undefined;
let flushingOverflow = false;
let recoveryRevision = 0;

function openRecoveryDatabase() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('splash-document-recovery', 1);
    request.onupgradeneeded = () => request.result.createObjectStore(RECOVERY_STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function withRecoveryStore<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const database = await openRecoveryDatabase();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction(RECOVERY_STORE, mode);
      const request = run(transaction.objectStore(RECOVERY_STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

async function flushRecoveryOverflow() {
  if (flushingOverflow) return;
  flushingOverflow = true;
  try {
    // Keep at most one pending snapshot while the current transaction commits.
    while (overflowWrite) {
      const { value, revision, onError } = overflowWrite;
      overflowWrite = undefined;
      try {
        if (value === null) {
          await withRecoveryStore('readwrite', store => store.delete(DOCUMENT_RECOVERY_KEY));
        } else {
          await withRecoveryStore('readwrite', store => store.put(value, DOCUMENT_RECOVERY_KEY));
          if (recoveryRevision === revision) localStorage.setItem(DOCUMENT_RECOVERY_KEY, RECOVERY_OVERFLOW);
        }
      } catch {
        if (recoveryRevision === revision) onError?.();
      }
    }
  } finally {
    flushingOverflow = false;
  }
}

/** Use the existing synchronous cache when it fits and IndexedDB for larger projects. */
export function cacheDocumentRecovery(snapshot: string | null, onError: () => void) {
  // Recovery outlives the session that holds the images, so it keeps them inline.
  const value = snapshot === null ? null : inlineBitmapUrls(snapshot);
  const revision = ++recoveryRevision;
  const hadOverflow = localStorage.getItem(DOCUMENT_RECOVERY_KEY) === RECOVERY_OVERFLOW;
  try {
    if (value === null) localStorage.removeItem(DOCUMENT_RECOVERY_KEY);
    else localStorage.setItem(DOCUMENT_RECOVERY_KEY, value);
  } catch (cause) {
    if (value === null || !(cause instanceof DOMException) || cause.name !== 'QuotaExceededError') throw cause;
    overflowWrite = { value, revision, onError };
    void flushRecoveryOverflow();
    return;
  }
  if (hadOverflow || flushingOverflow) {
    overflowWrite = { value: null, revision };
    void flushRecoveryOverflow();
  }
}

export async function readCachedDocumentRecovery(): Promise<EditorRecovery[]> {
  const cached = localStorage.getItem(DOCUMENT_RECOVERY_KEY);
  if (!cached) return [];
  if (cached !== RECOVERY_OVERFLOW) return readDocumentRecovery(cached);
  const overflow: unknown = await withRecoveryStore('readonly', store => store.get(DOCUMENT_RECOVERY_KEY));
  if (typeof overflow !== 'string') throw Error('Missing document recovery snapshot.');
  return readDocumentRecovery(overflow);
}

function discardedAutosaves(storage: Pick<Storage, 'getItem'>) {
  let saved: unknown;
  try { saved = JSON.parse(storage.getItem(DISCARDED_AUTOSAVES_KEY) ?? '[]'); }
  catch { saved = []; }
  return new Map<string, string>(Array.isArray(saved)
    ? saved.filter(entry => Array.isArray(entry) && entry.length === 2 &&
        entry.every(value => typeof value === 'string')) : []);
}

function autosaveRevision(manifest: string) {
  const revision: unknown = JSON.parse(manifest).revision;
  if (typeof revision !== 'string') throw Error('Invalid autosave revision.');
  return revision;
}

export function rememberDiscardedAutosave(storage: Pick<Storage, 'getItem' | 'setItem'>, folder: string, manifest: string) {
  const discarded = discardedAutosaves(storage);
  discarded.set(folder, autosaveRevision(manifest));
  storage.setItem(DISCARDED_AUTOSAVES_KEY, JSON.stringify([...discarded]));
}

export function isDiscardedAutosave(storage: Pick<Storage, 'getItem'>, folder: string, manifest: string) {
  return discardedAutosaves(storage).get(folder) === autosaveRevision(manifest);
}

/** Add recovery metadata to the editor's already serialized project. */
export function encodeDocumentRecovery(projectJson: string, folder: string | null, manifest: string | null) {
  return `{"project":${projectJson},"folder":${JSON.stringify(folder)},"manifest":${JSON.stringify(manifest)}}`;
}

/** Keep the old single-document cache readable by the first recovery action. */
export function packDocumentRecovery(active: string | null, pending: readonly EditorRecovery[]) {
  const primary = active ?? (pending[0] ? JSON.stringify(pending[0]) : null);
  const rest = active ? pending : pending.slice(1);
  if (!primary || rest.length === 0) return primary;
  if (!primary.endsWith('}')) throw Error('Invalid document recovery record.');
  return primary.slice(0, -1) + ',"documents":' + JSON.stringify(rest) + '}';
}

export function readDocumentRecovery(raw: string): EditorRecovery[] {
  const data = JSON.parse(raw);
  const read = (entry: unknown): EditorRecovery => {
    if (!entry || typeof entry !== 'object') throw Error('Invalid document recovery record.');
    const { project, folder, manifest } = entry as EditorRecovery;
    if ((folder !== null && typeof folder !== 'string') || (manifest !== null && typeof manifest !== 'string'))
      throw Error('Invalid document recovery location.');
    return { project: internProjectBitmaps(validateProject(project)), folder, manifest };
  };
  if (data?.documents !== undefined && !Array.isArray(data.documents)) throw Error('Invalid document recovery list.');
  return [read(data), ...(data.documents ?? []).map(read)];
}
