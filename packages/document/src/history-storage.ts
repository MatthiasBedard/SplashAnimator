/** Retained snapshot payload, shared by Undo and Redo for each editing history. */
export const HISTORY_BYTE_LIMIT = 16 * 1024 * 1024;
/** Undo steps a document keeps by default; the preferences can change it. */
export const HISTORY_STEP_LIMIT = 100;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * Editor-owned JSON captured before an edit. Undo keeps the text as it is; the detached
 * copy for preparing an edit is decoded only when something asks for it.
 */
export class HistoryCapture<T> {
  readonly #json: string;
  #decoded: { value: T } | undefined;

  constructor(json: string) {
    this.#json = json;
  }

  get json() { return this.#json; }
  get snapshot(): T { return (this.#decoded ??= { value: JSON.parse(this.#json) as T }).value; }
}

/** Any character outside Latin-1 makes the browser keep a string at two bytes per character. */
const WIDE_CHARACTER = /[^\u0000-\u00ff]/;

/**
 * One Undo step. Text that is all Latin-1 is kept as the very string it was captured from: the
 * editor already holds that string, the browser stores it at one byte per character, and it is
 * charged one byte per character. Text with any wider character is kept as UTF-8 bytes (as small as
 * before, and charged per byte), because the string itself would take two bytes per character.
 */
export class HistoryEntry<T> {
  readonly #payload: string | Uint8Array;
  readonly bytes: number;

  constructor(snapshot: T | HistoryCapture<T>, readonly label = '') {
    const text = snapshot instanceof HistoryCapture ? snapshot.json : JSON.stringify(snapshot);
    if (text === undefined) throw Error('Invalid history snapshot.');
    this.#payload = WIDE_CHARACTER.test(text) ? encoder.encode(text) : text;
    this.bytes = (typeof this.#payload === 'string' ? this.#payload.length : this.#payload.byteLength) + label.length * 2;
  }
  readJson(): string {
    return typeof this.#payload === 'string' ? this.#payload : decoder.decode(this.#payload);
  }
  read(): T {
    return JSON.parse(this.readJson()) as T;
  }
}

export function historyBytes<T>(entries: readonly HistoryEntry<T>[]) {
  return entries.reduce((total, entry) => total + entry.bytes, 0);
}

/** Keep a contiguous, newest suffix. An unaffordable nearest entry cannot be skipped. */
function recentHistory<T>(entries: HistoryEntry<T>[], bytes: number, count: number) {
  let first = entries.length;
  while (first > 0 && entries.length - first < count && entries[first - 1].bytes <= bytes) {
    bytes -= entries[--first].bytes;
  }
  return first === 0 ? entries : entries.slice(first);
}

export function appendHistory<T>(
  stack: HistoryEntry<T>[],
  entry: HistoryEntry<T>,
  byteLimit = HISTORY_BYTE_LIMIT,
  countLimit = 30,
) {
  return recentHistory([...stack, entry], byteLimit, countLimit);
}

/** Reserve the new inverse step first, then bound the combined retained payload. */
export function moveHistory<T>(
  source: HistoryEntry<T>[],
  destination: HistoryEntry<T>[],
  inverse: HistoryEntry<T>,
  byteLimit = HISTORY_BYTE_LIMIT,
  countLimit = 30,
) {
  const nextDestination = appendHistory(destination, inverse, byteLimit, countLimit);
  const nextSource = recentHistory(source.slice(0, -1), byteLimit - historyBytes(nextDestination), countLimit);
  return { source: nextSource, destination: nextDestination };
}
