import { symbolAuthoredLayers, type Project, type SymbolDefinition, type Vector } from '../../../packages/document/src';

/** Which frames the Frame Picker lists. */
export type FramePickerFilter = 'all' | 'keyframes' | 'labels';
export type FramePickerCell = { frame: number; label?: string; keyframe: boolean };

/** Frames of a symbol's timeline, as the Frame Picker lists them (zero-based). */
export function framePickerCells(definition: SymbolDefinition, filter: FramePickerFilter): FramePickerCell[] {
  const duration = Math.max(1, definition.timeline?.duration ?? 1);
  const labels = new Map<number, string>();
  for (const label of definition.timeline?.frameLabels ?? [])
    if (label.frame >= 0 && label.frame < duration && !labels.has(label.frame)) labels.set(label.frame, label.name);
  const keys = new Set<number>([0]);
  // Live tweens bake their in-betweens as keys; the authored view leaves those out.
  for (const layer of symbolAuthoredLayers(definition))
    for (const key of layer.keys) if (key.frame >= 0 && key.frame < duration) keys.add(key.frame);
  const cells: FramePickerCell[] = [];
  for (let frame = 0; frame < duration; frame++) {
    const keyframe = keys.has(frame), label = labels.get(frame);
    if (filter === 'keyframes' && !keyframe) continue;
    if (filter === 'labels' && label === undefined) continue;
    cells.push({ frame, keyframe, ...(label !== undefined ? { label } : {}) });
  }
  return cells;
}

/** Symbols drawn by a symbol's artwork, itself included, nested ones in any depth. */
export function symbolDependencies(project: Pick<Project, 'symbols'>, symbolId: string): string[] {
  const byId = new Map((project.symbols ?? []).map((symbol) => [symbol.id, symbol]));
  const seen = new Set<string>();
  const visit = (id: string) => {
    if (seen.has(id)) return;
    const definition = byId.get(id);
    if (!definition) return;
    seen.add(id);
    const scan = (shapes: readonly Vector[]) => {
      for (const shape of shapes) if (shape.kind === 'symbol' && shape.symbolId) visit(shape.symbolId);
    };
    scan(definition.shapes);
    for (const key of definition.timeline?.keys ?? []) scan(key.shapes);
    for (const layer of definition.timeline?.layers ?? []) for (const key of layer.keys) scan(key.shapes);
  };
  visit(symbolId);
  return [...seen];
}

function fnv(text: string, hash = 0x811c9dc5) {
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  return hash >>> 0;
}

/** Bitmap data can be megabytes: hash its length and a spread of samples instead of all of it. */
function sampled(text: string) {
  if (text.length <= 4096) return fnv(text);
  let picks = '';
  for (let i = 0; i < 64; i++) picks += text.slice(Math.floor((text.length - 64) * i / 63), Math.floor((text.length - 64) * i / 63) + 64);
  return fnv(picks, text.length);
}

/**
 * A version string that changes when anything a symbol's thumbnails show changes:
 * its own timeline, the symbols nested in it, and the bitmaps they use.
 */
export function symbolContentVersion(project: Pick<Project, 'symbols' | 'assets'>, symbolId: string): string {
  const ids = symbolDependencies(project, symbolId);
  if (!ids.length) return 'missing';
  const byId = new Map((project.symbols ?? []).map((symbol) => [symbol.id, symbol]));
  let hash = 0x811c9dc5;
  const bitmaps = new Set<string>();
  for (const id of ids) {
    const text = JSON.stringify(byId.get(id));
    hash = fnv(text, hash);
    for (const match of text.matchAll(/"assetId":"([^"]+)"/g)) bitmaps.add(match[1]);
  }
  for (const asset of project.assets)
    if (bitmaps.has(asset.id) && asset.bitmap) hash = fnv(asset.id + ':' + sampled(asset.bitmap.dataUrl ?? ''), hash);
  return ids.length + '-' + hash.toString(36);
}

/** Thumbnails are rendered at a few fixed sizes and scaled down for the sizes between them. */
export const FRAME_PICKER_SIZES = [64, 128, 256] as const;
export function framePickerRenderSize(displaySize: number, pixelRatio = 1) {
  const wanted = displaySize * Math.max(1, pixelRatio);
  return FRAME_PICKER_SIZES.find((size) => size >= wanted) ?? FRAME_PICKER_SIZES[FRAME_PICKER_SIZES.length - 1];
}

export type CachedThumbnail = { bytes: number; dispose?: () => void };
type Group<T extends CachedThumbnail> = { version: string; frames: Map<string, T>; bytes: number; used: number };
export type FramePickerCacheOptions = {
  /** Total memory the thumbnails may use. */
  maxBytes?: number;
  /** Symbols kept at once. */
  maxSymbols?: number;
  /** A symbol not shown for this long is dropped on the next sweep. */
  idleMs?: number;
  now?: () => number;
};

/**
 * Thumbnails grouped by symbol, least recently shown symbol evicted first.
 * A symbol's thumbnails belong to one content version: asking with another version
 * drops them all, so an edited symbol never shows stale frames. Pinned symbols are kept.
 */
export class FramePickerCache<T extends CachedThumbnail> {
  #groups = new Map<string, Group<T>>();
  #pinned = new Set<string>();
  #bytes = 0;
  readonly maxBytes: number;
  readonly maxSymbols: number;
  readonly idleMs: number;
  #now: () => number;
  constructor(options: FramePickerCacheOptions = {}) {
    this.maxBytes = options.maxBytes ?? 192 * 1024 * 1024;
    this.maxSymbols = options.maxSymbols ?? 16;
    this.idleMs = options.idleMs ?? 10 * 60_000;
    this.#now = options.now ?? (() => Date.now());
  }
  get bytes() { return this.#bytes; }
  get symbols() { return [...this.#groups.keys()]; }
  static key(frame: number, size: number) { return size + ':' + frame; }

  /** The symbol's group at `version`, created empty (and the old version dropped) when it differs. */
  #group(symbolId: string, version: string) {
    let group = this.#groups.get(symbolId);
    if (group && group.version !== version) {
      this.invalidate(symbolId);
      group = undefined;
    }
    if (!group) {
      group = { version, frames: new Map(), bytes: 0, used: this.#now() };
      this.#groups.set(symbolId, group);
    } else {
      group.used = this.#now();
      this.#groups.delete(symbolId);
      this.#groups.set(symbolId, group);
    }
    return group;
  }

  get(symbolId: string, version: string, frame: number, size: number): T | undefined {
    const group = this.#groups.get(symbolId);
    if (!group || group.version !== version) return;
    return this.#group(symbolId, version).frames.get(FramePickerCache.key(frame, size));
  }

  /** The smallest cached thumbnail at least `size`, to show while the right one renders. */
  nearest(symbolId: string, version: string, frame: number, size: number): T | undefined {
    const group = this.#groups.get(symbolId);
    if (!group || group.version !== version) return;
    let best: T | undefined, bestSize = Infinity, fallback: T | undefined, fallbackSize = 0;
    for (const candidate of FRAME_PICKER_SIZES) {
      const hit = group.frames.get(FramePickerCache.key(frame, candidate));
      if (!hit) continue;
      if (candidate >= size && candidate < bestSize) { best = hit; bestSize = candidate; }
      if (candidate < size && candidate > fallbackSize) { fallback = hit; fallbackSize = candidate; }
    }
    return best ?? fallback;
  }

  set(symbolId: string, version: string, frame: number, size: number, value: T) {
    const group = this.#group(symbolId, version);
    const key = FramePickerCache.key(frame, size);
    const old = group.frames.get(key);
    if (old) {
      group.bytes -= old.bytes;
      this.#bytes -= old.bytes;
      if (old !== value) old.dispose?.();
    }
    group.frames.set(key, value);
    group.bytes += value.bytes;
    this.#bytes += value.bytes;
    this.#trim(symbolId);
  }

  /** Drop a symbol's thumbnails (the Refresh button, or a change the picker noticed). */
  invalidate(symbolId: string) {
    const group = this.#groups.get(symbolId);
    if (!group) return;
    for (const value of group.frames.values()) value.dispose?.();
    this.#bytes -= group.bytes;
    this.#groups.delete(symbolId);
  }

  /** Drop symbols that were deleted from the project. */
  retain(symbolIds: Iterable<string>) {
    const keep = new Set(symbolIds);
    for (const id of [...this.#groups.keys()]) if (!keep.has(id)) this.invalidate(id);
  }

  pin(symbolId: string | undefined) {
    this.#pinned.clear();
    if (symbolId) this.#pinned.add(symbolId);
  }

  /** Drop symbols not shown for `idleMs`, except pinned ones. */
  sweep() {
    const cutoff = this.#now() - this.idleMs;
    for (const [id, group] of [...this.#groups]) if (group.used < cutoff && !this.#pinned.has(id)) this.invalidate(id);
  }

  clear() {
    for (const id of [...this.#groups.keys()]) this.invalidate(id);
  }

  /** Evict least recently shown symbols until within budget; never the one being filled or a pinned one. */
  #trim(active: string) {
    for (const [id] of [...this.#groups]) {
      if (this.#bytes <= this.maxBytes && this.#groups.size <= this.maxSymbols) return;
      if (id !== active && !this.#pinned.has(id)) this.invalidate(id);
    }
    // One symbol alone over budget: drop its larger thumbnails first, oldest first.
    const group = this.#groups.get(active);
    if (!group) return;
    for (const [key, value] of [...group.frames]) {
      if (this.#bytes <= this.maxBytes) return;
      group.frames.delete(key);
      group.bytes -= value.bytes;
      this.#bytes -= value.bytes;
      value.dispose?.();
    }
  }
}
