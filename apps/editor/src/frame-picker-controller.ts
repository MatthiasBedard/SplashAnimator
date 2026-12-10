import type { Project, SymbolDefinition } from '../../../packages/document/src';
import {
  FramePickerCache,
  framePickerCells,
  symbolContentVersion,
  type FramePickerCell,
} from './frame-picker-cache';
import { canvasBlob, drawSymbolFrame, symbolFramesBox, type FrameBox } from './frame-picker-render';

export type FramePickerThumbnail = { blob: Blob; url: string; bytes: number; dispose: () => void };
export type FramePickerTarget = {
  symbolId: string;
  name: string;
  version: string;
  /** Every frame; the view filters them. */
  cells: FramePickerCell[];
};
export type FramePickerEvent =
  | { type: 'target'; target: FramePickerTarget | undefined }
  | { type: 'thumbnail'; symbolId: string; version: string; frame: number; size: number; thumbnail: FramePickerThumbnail };

/** Time one drawing turn may take before giving the editor back the main thread. */
const SLICE_MS = 12;

/**
 * Draws and caches the Frame Picker's screenshots in the editor window. Views (the
 * in-app panel or the detached window) ask for the frames they can see; this draws
 * those first, a few per turn, and keeps them per symbol in an LRU cache.
 */
export class FramePickerController {
  readonly cache: FramePickerCache<FramePickerThumbnail>;
  #project: Pick<Project, 'symbols' | 'assets'> | undefined;
  #target: FramePickerTarget | undefined;
  #boxes = new Map<string, FrameBox>();
  #queue: { frame: number; size: number }[] = [];
  #running = false;
  #listeners = new Set<(event: FramePickerEvent) => void>();
  #sweep: ReturnType<typeof setInterval> | undefined;
  #canvas: HTMLCanvasElement | undefined;
  #pinned: string | undefined;

  constructor(cache = new FramePickerCache<FramePickerThumbnail>()) {
    this.cache = cache;
    this.#sweep = setInterval(() => this.cache.sweep(), 60_000);
  }

  get target() { return this.#target; }
  get pinned() { return this.#pinned; }

  subscribe(listener: (event: FramePickerEvent) => void) {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
  #emit(event: FramePickerEvent) {
    for (const listener of this.#listeners) listener(event);
  }

  /** Pin keeps the picker on this symbol (and its screenshots in the cache) while the selection changes. */
  pin(symbolId: string | undefined) {
    this.#pinned = symbolId;
    this.cache.pin(symbolId);
  }

  /**
   * The project changed or the selection did. `selected` is the graphic symbol to show
   * unless one is pinned. Screenshots of a symbol whose content changed are dropped.
   */
  update(project: Pick<Project, 'symbols' | 'assets'>, selected: string | undefined) {
    this.#project = project;
    const symbols = project.symbols ?? [];
    this.cache.retain(symbols.map((symbol) => symbol.id));
    if (this.#pinned && !symbols.some((symbol) => symbol.id === this.#pinned)) this.pin(undefined);
    const id = this.#pinned ?? selected;
    const definition = id ? symbols.find((symbol) => symbol.id === id) : undefined;
    if (!definition) return this.#retarget(undefined);
    const version = symbolContentVersion(project, definition.id);
    const current = this.#target;
    if (current?.symbolId === definition.id && current.version === version && current.name === definition.name) return;
    this.#retarget({ symbolId: definition.id, name: definition.name, version, cells: framePickerCells(definition, 'all') });
  }

  #retarget(target: FramePickerTarget | undefined) {
    if (!target && !this.#target) return;
    this.#target = target;
    this.#queue = [];
    this.#emit({ type: 'target', target });
  }

  /** Drop the shown symbol's screenshots and draw them again. */
  refresh() {
    const target = this.#target;
    if (!target) return;
    this.cache.invalidate(target.symbolId);
    this.#boxes.delete(target.symbolId + '|' + target.version);
    this.#queue = [];
    this.#emit({ type: 'target', target: { ...target, cells: [...target.cells] } });
  }

  thumbnail(frame: number, size: number) {
    const target = this.#target;
    return target && this.cache.nearest(target.symbolId, target.version, frame, size);
  }

  /** Frames a view can see now, nearest first. Replaces the previous request. */
  request(frames: number[], size: number) {
    const target = this.#target;
    if (!target) return;
    this.#queue = frames
      .filter((frame) => !this.cache.get(target.symbolId, target.version, frame, size))
      .map((frame) => ({ frame, size }));
    if (!this.#running && this.#queue.length) void this.#drain();
  }

  #box(definition: SymbolDefinition, version: string) {
    const key = definition.id + '|' + version;
    let box = this.#boxes.get(key);
    if (!box) {
      if (this.#boxes.size > 32) this.#boxes.clear();
      const frames = Array.from({ length: Math.max(1, definition.timeline?.duration ?? 1) }, (_, i) => i);
      box = symbolFramesBox(this.#project!, definition, frames);
      this.#boxes.set(key, box);
    }
    return box;
  }

  async #drain() {
    this.#running = true;
    try {
      while (this.#queue.length) {
        const started = performance.now();
        while (this.#queue.length && performance.now() - started < SLICE_MS) {
          const job = this.#queue.shift()!;
          await this.#draw(job.frame, job.size);
        }
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    } finally {
      this.#running = false;
    }
  }

  async #draw(frame: number, size: number) {
    const target = this.#target, project = this.#project;
    if (!target || !project) return;
    if (this.cache.get(target.symbolId, target.version, frame, size)) return;
    const definition = project.symbols?.find((symbol) => symbol.id === target.symbolId);
    if (!definition) return;
    this.#canvas ??= document.createElement('canvas');
    let blob: Blob;
    try {
      drawSymbolFrame(this.#canvas, project, definition, frame, size, this.#box(definition, target.version), () => {
        // A bitmap finished loading after the frame was drawn: draw it again.
        this.cache.invalidate(target.symbolId);
        this.#emit({ type: 'target', target: { ...target, cells: [...target.cells] } });
      });
      blob = await canvasBlob(this.#canvas);
    } catch {
      return;
    }
    // The symbol changed while encoding: these pixels are stale.
    if (this.#target?.symbolId !== target.symbolId || this.#target.version !== target.version) return;
    const url = URL.createObjectURL(blob);
    const thumbnail: FramePickerThumbnail = { blob, url, bytes: size * size * 4, dispose: () => URL.revokeObjectURL(url) };
    this.cache.set(target.symbolId, target.version, frame, size, thumbnail);
    this.#emit({ type: 'thumbnail', symbolId: target.symbolId, version: target.version, frame, size, thumbnail });
  }

  dispose() {
    clearInterval(this.#sweep);
    this.#queue = [];
    this.#listeners.clear();
    this.cache.clear();
  }
}
