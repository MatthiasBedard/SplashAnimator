import type { Project, SymbolDefinition, Vector } from '../../../packages/document/src';
import { objectBounds } from '../../../packages/geometry/src';
import { expandSymbols, symbolInstance } from '../../../packages/geometry/src/symbols';
import { drawShape } from '../../../packages/stage/src';

export type FrameBox = { left: number; top: number; right: number; bottom: number };

/**
 * The symbol on its own at one of its frames, as the Library preview draws it:
 * no instance effects, color or transform from the timeline that holds it.
 */
export function symbolFrameArtwork(project: Pick<Project, 'symbols'>, definition: SymbolDefinition, frame: number): Vector[] {
  const placed: Vector = { ...symbolInstance(definition, 0, 0), symbolPlayback: { mode: 'loop', firstFrame: 0 } };
  return expandSymbols(project, [placed], frame);
}

/** A box that holds the symbol's stage and the artwork of every frame given, so thumbnails share one scale. */
export function symbolFramesBox(project: Pick<Project, 'symbols'>, definition: SymbolDefinition, frames: Iterable<number>): FrameBox {
  const box = { left: 0, top: 0, right: Math.max(1, definition.width), bottom: Math.max(1, definition.height) };
  for (const frame of frames) {
    let art: Vector[];
    try { art = symbolFrameArtwork(project, definition, frame); } catch { continue; }
    for (const shape of art) {
      const bounds = objectBounds(shape);
      if (![bounds.left, bounds.top, bounds.right, bounds.bottom].every(Number.isFinite)) continue;
      box.left = Math.min(box.left, bounds.left);
      box.top = Math.min(box.top, bounds.top);
      box.right = Math.max(box.right, bounds.right);
      box.bottom = Math.max(box.bottom, bounds.bottom);
    }
  }
  return box;
}

/**
 * Draws one frame into a square canvas of `size` pixels. `onAsset` runs when a bitmap
 * the frame uses finishes loading, so the caller can draw it again.
 */
export function drawSymbolFrame(
  canvas: HTMLCanvasElement,
  project: Pick<Project, 'symbols' | 'assets'>,
  definition: SymbolDefinition,
  frame: number,
  size: number,
  box: FrameBox,
  onAsset?: () => void,
) {
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw Error('Could not draw the frame.');
  ctx.resetTransform();
  ctx.clearRect(0, 0, size, size);
  const art = symbolFrameArtwork(project, definition, frame);
  const margin = Math.max(2, Math.round(size / 24));
  const width = Math.max(1, box.right - box.left), height = Math.max(1, box.bottom - box.top);
  const scale = Math.min((size - margin * 2) / width, (size - margin * 2) / height);
  ctx.translate((size - width * scale) / 2 - box.left * scale, (size - height * scale) / 2 - box.top * scale);
  ctx.scale(scale, scale);
  for (const shape of art) drawShape(ctx, shape, project.assets, onAsset);
}

export function canvasBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(Error('Could not encode the frame.'))), 'image/png'),
  );
}
