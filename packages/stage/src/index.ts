// Symbol paint items retain per-instance compositing during expansion.
import { createCameraGPU } from './camera-gpu';
import { cameraRig, cameraRenderer, type DepthDraft } from './camera-render';
import { hasCamera, sampleSpatial, type Camera } from '../../document/src/camera';
import { paintBoxBlur } from './box-blur';
import { compositeLayerMasks } from './layer-mask-compositor';
import { paintSymbolItems, selectionSymbolRasterBounds } from './symbol-mask-painter';
import { hasInstanceBlur, type SymbolPaintItem } from '../../geometry/src/symbols';
import { outlineAlpha } from './onion-outline';
import { paintStyledText } from './rich-text';
import { bitmapImage } from './bitmap-cache';
import type { Vector, Project } from '@splash/document';
import { evaluate, evaluateLayers } from '@splash/animation';
import { renderData, paintCommands, canvasPath } from './render-data';
import { wrapText } from '../../geometry/src/text-layout';
export interface StageRenderer {
  render(project: Project, frame: number, movieFrames?: Record<string, number>, tracks?: ReadonlyMap<string, { items: SymbolPaintItem[] }>): void;
  destroy(): void;
}
export function drawShape(
  ctx: CanvasRenderingContext2D,
  s: Vector,
  assets: Project['assets'] = [],
  onReady?: () => void,
  images?: ReadonlyMap<string, HTMLImageElement | ImageBitmap>,
): void {
  const data = renderData(s);
  paintCommands(
    ctx,
    data,
    wrapText,
    s.bitmap ? (images ? images.get(s.bitmap.assetId) : bitmapImage(assets, s.bitmap.assetId, onReady)) : undefined,
    paintStyledText,
    canvasPath(data), undefined, undefined,
    s.blurRadius || s.blendMode || s.tint?.amount ? assets.reduce((n,a)=>n+(a.bitmap ? a.bitmap.width*a.bitmap.height : 0),0) : 0,
  );
}
export class CanvasStage implements StageRenderer {
  private readonly textures=createCameraTextures();
  constructor(private canvas: HTMLCanvasElement, private capture?: {
    transparent: boolean;
    images: ReadonlyMap<string, HTMLImageElement>;
  }) {}
  render(project: Project, frame: number, movieFrames?: Record<string, number>, tracks?: ReadonlyMap<string, { items: SymbolPaintItem[] }>) {
    const ctx = this.canvas.getContext('2d')!;
    ctx.save();
    ctx.resetTransform();
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.restore();
    if (!this.capture?.transparent) {
      ctx.fillStyle = project.background;
      ctx.fillRect(0, 0, project.width, project.height);
    }
    const paint = (target: CanvasRenderingContext2D, shape: Vector) =>
      drawShape(target, shape, project.assets, undefined, this.capture?.images);
    if(hasCamera(project,frame)){
      paintCameraFrame(ctx,project,frame,movieFrames,tracks,paint,undefined,
        this.capture && !tracks ? this.textures : undefined);
    } else if (project.symbols?.length || hasInstanceBlur(project)) {
      paintMaskedSymbols(ctx, project, frame, movieFrames, tracks, paint);
    } else if (project.layerMasks?.length) {
      const posed = evaluateLayers(project, frame, movieFrames);
      compositeLayerMasks(
        ctx,
        project.layers,
        project.layerMasks,
        (target, id) =>
          posed
            .find((l) => l.layerId === id)
            ?.shapes.forEach((s) => paint(target, s)),
        project.assets.reduce((n, a) => n + (a.bitmap ? a.bitmap.width * a.bitmap.height : 0), 0),
      );
    } else evaluate(project, frame, movieFrames).forEach((s) => paint(ctx, s));
  }
  destroy() {
    this.textures.dispose();
    this.canvas.getContext('2d')?.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }
}

let cameraGPU: ReturnType<typeof createCameraGPU> | null;
export function cameraGPUAvailable() {
  if (cameraGPU === undefined) cameraGPU = createCameraGPU() ?? null;
  return !!cameraGPU;
}
// The owner changes this cache when artwork can change in place. Adjacent
// frames of a camera tween often hold exactly the same artwork references.
export function createCameraTextures() {
  const ranges = new WeakMap<SymbolPaintItem, { items: SymbolPaintItem[]; key: object }>();
  let active = new Set<object>();
  let used = new Set<object>();
  function token(items: SymbolPaintItem[]) {
    const old = ranges.get(items[0]);
    if (
      old &&
      old.items.length === items.length &&
      items.every((item, i) => item === old.items[i])
    ) {
      used.add(old.key);
      return old.key;
    }
    const key = {};
    ranges.set(items[0], { items, key });
    used.add(key);
    return key;
  }
  function finish() {
    for (const key of active) if (!used.has(key)) cameraGPU?.release(key);
    active = used;
    used = new Set();
  }
  function dispose() {
    for (const key of [...active, ...used]) cameraGPU?.release(key);
    active.clear();
    used.clear();
  }
  return { token, finish, dispose };
}
type CameraTextures = ReturnType<typeof createCameraTextures>;
export function paintCameraFrame(
  ctx: CanvasRenderingContext2D,
  project: Project,
  frame: number,
  movieFrames?: Record<string, number>,
  tracks?: ReadonlyMap<string, { items: SymbolPaintItem[] }>,
  paint = (target: CanvasRenderingContext2D, shape: Vector) =>
    drawShape(target, shape, project.assets),
  override?: Camera,
  textures?: CameraTextures,
) {
  return prepareCameraFrame(project, frame, movieFrames, tracks, paint, textures).render(
    ctx,
    override,
  );
}

// One immutable artwork exposure can be projected many times while navigating
// or scrubbing. Animated movie children get fresh artwork references.
export function prepareCameraFrame(
  project: Project,
  frame: number,
  movieFrames?: Record<string, number>,
  tracks?: ReadonlyMap<string, { items: SymbolPaintItem[] }>,
  paint = (target: CanvasRenderingContext2D, shape: Vector) =>
    drawShape(target, shape, project.assets),
  textures?: CameraTextures,
) {
  const rig = cameraRig(project, undefined, frame);
  const poses = project.layers
    .filter((l) => l.visible && !l.cameraLayer)
    .map((layer) => {
      const prepared = tracks?.get(layer.id);
      const shapes: SymbolPaintItem[] = prepared?.items ?? [];
      if (!prepared) evaluate({ ...project, layers: [layer] }, frame, movieFrames, shapes);
      return { id: layer.id, shapes };
    });
  const decoded = project.assets.reduce(
    (n, a) => n + (a.bitmap ? a.bitmap.width * a.bitmap.height : 0),
    0,
  );
  const masked = !!project.layerMasks?.length;
  return {
    render(ctx: CanvasRenderingContext2D, override?: Camera, draft?: DepthDraft, observer = false) {
      const renderer = cameraRenderer(rig, frame, sampleSpatial, paintBoxBlur, override, draft, undefined, observer);
      const reserved = decoded + (masked ? 3 * ctx.canvas.width * ctx.canvas.height : 0);
      const batches = renderer.batches(poses, masked);
      cameraGPUAvailable();
      const render = (target: CanvasRenderingContext2D, id?: string) => {
        renderer.composite(
          target,
          id === undefined ? batches : batches.filter((b) => b.id === id),
          reserved,
          cameraGPU ?? undefined,
          (tile, batch) => paintSymbolItems(tile, batch.items, paint, reserved),
          (items) => selectionSymbolRasterBounds(items, 3),
          textures?.token ?? (() => undefined),
        );
      };
      try {
        if (masked)
          compositeLayerMasks(
            ctx,
            renderer.layerOrder(project.layers),
            project.layerMasks!,
            render,
            decoded,
          );
        else render(ctx);
        return renderer;
      } finally {
        textures?.finish();
      }
    },
  };
}

function paintMaskedSymbols(ctx: CanvasRenderingContext2D, project: Project, frame: number, movieFrames?: Record<string, number>, tracks?: ReadonlyMap<string, { items: SymbolPaintItem[] }>, paint = (target: CanvasRenderingContext2D, shape: Vector) => drawShape(target, shape, project.assets)) {
  const decoded = project.assets.reduce((n, a) => n + (a.bitmap ? a.bitmap.width * a.bitmap.height : 0), 0);
  const masks = project.layerMasks ?? [];
  const reserved = decoded + (masks.length ? 3 * ctx.canvas.width * ctx.canvas.height : 0);
  const original = new Map(project.layers.map(layer => [layer.id, layer]));
  compositeLayerMasks(ctx, project.layers, masks, (target, id) => {
    const prepared = tracks?.get(id);
    const items: SymbolPaintItem[] = prepared?.items ?? [];
    if (!prepared) evaluate({ ...project, layers: [original.get(id)!] }, frame, movieFrames, items);
    paintSymbolItems(target, items, paint, reserved);
  }, decoded);
}

/** Sample final artwork only, excluding selection, guides and onion overlays. */
export function samplePaint(project: Project, frame: number, x: number, y: number): string | null {
  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    x < 0 ||
    y < 0 ||
    x >= project.width ||
    y >= project.height
  )
    return null;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = project.background;
  ctx.fillRect(0, 0, 1, 1);
  ctx.translate(-Math.floor(x), -Math.floor(y));
  if (project.symbols?.length || hasInstanceBlur(project)) {
    paintMaskedSymbols(ctx, project, frame);
  } else if (project.layerMasks?.length) {
    const layers = evaluateLayers(project, frame);
    compositeLayerMasks(ctx, project.layers, project.layerMasks, (target, id) =>
      layers
        .find((l) => l.layerId === id)
        ?.shapes.forEach((s) => drawShape(target, s, project.assets)),
    );
  } else evaluate(project, frame).forEach((s) => drawShape(ctx, s, project.assets));
  return (
    '#' +
    Array.from(ctx.getImageData(0, 0, 1, 1).data)
      .slice(0, 3)
      .map((n) => n.toString(16).padStart(2, '0'))
      .join('')
  );
}

/** Session-only onion rendering. Outlines follow rendered alpha, including glyph/bitmap holes. */
export function createOnionPainter(
  ctx: CanvasRenderingContext2D,
  assets: Project['assets'],
  onReady?: () => void,
) {
  let scratch: HTMLCanvasElement | undefined;
  return (shapes: Vector[], opacity: number, tint?: string, outline = false) => {
    if (!shapes.length || !opacity || !ctx.canvas.width || !ctx.canvas.height) return;
    scratch ??= document.createElement('canvas');
    if (scratch.width !== ctx.canvas.width) scratch.width = ctx.canvas.width;
    if (scratch.height !== ctx.canvas.height) scratch.height = ctx.canvas.height;
    const target = scratch.getContext('2d', { willReadFrequently: outline })!;
    target.clearRect(0, 0, scratch.width, scratch.height);
    target.setTransform(ctx.getTransform());
    shapes.forEach((s) => drawShape(target, s, assets, onReady));
    target.setTransform(1, 0, 0, 1, 0, 0);
    target.globalAlpha = 1;
    if (outline) {
      const pixels = target.getImageData(0, 0, scratch.width, scratch.height);
      outlineAlpha(pixels.data, scratch.width, scratch.height);
      target.putImageData(pixels, 0, 0);
    }
    if (tint) {
      target.globalCompositeOperation = 'source-in';
      target.fillStyle = tint;
      target.fillRect(0, 0, scratch.width, scratch.height);
      target.globalCompositeOperation = 'source-over';
    }
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha *= opacity;
    ctx.drawImage(scratch, 0, 0);
    ctx.restore();
  };
}
