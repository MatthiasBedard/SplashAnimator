/**
 * A text written as pieces of an older text that both sides hold, plus what is new.
 * Live sync uses it for artwork: after a stroke merges into a large paint shape, the new
 * outline is mostly the old outline, so the stroke travels as a few copies and its own points
 * instead of the whole shape again.
 *
 * A delta is a list: a number pair `offset, length` copies that part of the old text, a
 * string is new text. Pieces may be copied in any order and more than once, so an outline
 * that now starts at another point, or was cut in two, still matches.
 */
export type TextDelta = (number | string)[];

const BLOCK = 32;
const MULTIPLIER = 0x01000193;
/** MULTIPLIER to the power BLOCK - 1, for taking the oldest character out of the rolling hash. */
const LEAD = (() => { let power = 1; for (let i = 1; i < BLOCK; i++) power = Math.imul(power, MULTIPLIER); return power; })();

function blockHash(text: string, at: number) {
  let hash = 0;
  for (let i = 0; i < BLOCK; i++) hash = (Math.imul(hash, MULTIPLIER) + text.charCodeAt(at + i)) | 0;
  return hash;
}

/** An older text prepared for `textDelta`: build it once for every value compared with it. */
export class DeltaSource {
  private blocks: Map<number, number> | undefined;
  constructor(readonly text: string) {}
  /** Where a block of the old text with this hash starts, if any. */
  find(hash: number) {
    if (!this.blocks) {
      this.blocks = new Map();
      const { text } = this;
      // The first block with a hash stays: later equal ones add nothing a copy cannot reach.
      for (let at = 0; at + BLOCK <= text.length; at += BLOCK) {
        const hash = blockHash(text, at);
        if (!this.blocks.has(hash)) this.blocks.set(hash, at);
      }
    }
    return this.blocks.get(hash);
  }
}

/**
 * `after` as pieces of the source text, or undefined when that would not be clearly
 * shorter than `after` itself.
 */
export function textDelta(source: DeltaSource, after: string): TextDelta | undefined {
  const before = source.text;
  if (before.length < BLOCK || after.length < BLOCK * 4) return;
  const delta: TextDelta = [];
  let size = 2, literal = 0, at = 0;
  const limit = after.length * 0.6;
  const flush = (until: number) => {
    if (until <= literal) return;
    const text = after.slice(literal, until);
    delta.push(text);
    size += text.length + 3;
  };
  let hash = blockHash(after, 0);
  while (at + BLOCK <= after.length) {
    const found = source.find(hash);
    let length = 0;
    if (found !== undefined) {
      while (found + length < before.length && at + length < after.length &&
        before.charCodeAt(found + length) === after.charCodeAt(at + length)) length++;
    }
    if (found === undefined || length < BLOCK) {
      // Slide the window one character on.
      if (at + BLOCK >= after.length) break;
      hash = (Math.imul(hash - Math.imul(after.charCodeAt(at), LEAD), MULTIPLIER) + after.charCodeAt(at + BLOCK)) | 0;
      at++;
      continue;
    }
    // The match may begin before the block that found it.
    let back = 0;
    while (back < found && at - back > literal && before.charCodeAt(found - back - 1) === after.charCodeAt(at - back - 1)) back++;
    flush(at - back);
    delta.push(found - back, length + back);
    size += 14;
    if (size > limit) return;
    at += length;
    literal = at;
    if (at + BLOCK <= after.length) hash = blockHash(after, at);
  }
  flush(after.length);
  return size <= limit ? delta : undefined;
}

/** A delta from another device may not ask for more text than this. */
const LONGEST = 256 * 1024 * 1024;

/** The text a delta stands for. Throws when the delta does not fit the old text. */
export function applyTextDelta(before: string, delta: TextDelta): string {
  const parts: string[] = [];
  let size = 0;
  for (let i = 0; i < delta.length; i++) {
    const piece = delta[i];
    if (typeof piece === 'string') parts.push(piece);
    else {
      const length = delta[++i];
      if (typeof length !== 'number' || !Number.isInteger(piece) || !Number.isInteger(length) ||
        piece < 0 || length < 0 || piece + length > before.length) throw Error('A change does not fit the shared version.');
      parts.push(before.slice(piece, piece + length));
    }
    size += parts[parts.length - 1].length;
    // The same piece may be copied many times: a few numbers must not become gigabytes.
    if (size > LONGEST) throw Error('A change does not fit the shared version.');
  }
  return parts.join('');
}

/** A 32-bit hash of a text, to tell whether both sides mean the same old text. */
export function textHash(text: string) {
  let hash = 0x811c9dc5 | 0;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), MULTIPLIER);
  return hash | 0;
}
