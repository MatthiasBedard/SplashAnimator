import type { Point, Project, Vector } from '@splash/document';
import type { MultiPolygon } from 'polygon-clipping';
import { maskAncestors } from '../../document/src/layer-masks';
import { hit } from './index';
import { lassoContainsBoundaries } from './lasso';
import { authoringCorners } from './layout';
import { vectorPolygons } from './merge';
import clipping, { intersectPaint } from './paint-clipping';
import { worldStrokePolygons } from './strokes';
import { expandSymbols, type SymbolPaintItem } from './symbols';

function placementArtwork(project: Pick<Project, 'symbols'>, symbol: Vector, layer: string, age: number,
    clocks?: Record<string, number>, items?: SymbolPaintItem[]) {
  return expandSymbols(project, [symbol], age, child => clocks?.[`${layer}/${child.id}/${child.symbolId}`] ?? 0,
    undefined, undefined, items);
}

export function hitSymbolArtwork(project: Pick<Project, 'symbols'>, symbol: Vector, layer: string, age: number,
    point: Point, tolerance: number, clocks?: Record<string, number>) {
  return placementArtwork(project, symbol, layer, age, clocks)
    .some(shape => shape.opacity !== 0 && hit(shape, point, tolerance));
}

function paintRegions(items: SymbolPaintItem[]): MultiPolygon {
  const regions: MultiPolygon = [];
  for (const item of items) {
    if (item.opacity === 0) continue;
    if (item.kind !== 'masked-symbol') {
      if (item.kind === 'text') {
        const ring = authoringCorners(item).map(({ x, y }): [number, number] => [x, y]);
        regions.push([[...ring, ring[0]]]);
      } else {
        for (const region of vectorPolygons(item)) regions.push(region);
        if (item.strokeWidth && item.kind !== 'brush')
          for (const region of worldStrokePolygons(item)) regions.push(region);
      }
      continue;
    }
    const masks = new Set(item.masks.map(mask => mask.maskLayerId));
    const byLayer = new Map(item.layers.map(layer => [layer.id, layer]));
    const maskPaint = new Map<string, MultiPolygon>();
    for (const layer of item.layers) {
      if (!layer.visible || masks.has(layer.id)) continue;
      let artwork = paintRegions(layer.items);
      for (const id of maskAncestors(item.masks, layer.id)) {
        if (!artwork.length) break;
        const mask = byLayer.get(id);
        if (!mask?.visible) { artwork = []; break; }
        let clip = maskPaint.get(id);
        if (!clip) {
          const parts = paintRegions(mask.items);
          clip = parts.length ? clipping.union(parts) : [];
          maskPaint.set(id, clip);
        }
        artwork = clip.length ? intersectPaint(artwork, clip) : [];
      }
      for (const region of artwork) regions.push(region);
    }
  }
  return regions;
}

/** A symbol is enclosed only when the outline encloses all of its displayed artwork. */
export function symbolArtworkEnclosed(project: Pick<Project, 'symbols'>, symbol: Vector, layer: string, age: number,
    ring: Point[], clocks?: Record<string, number>) {
  const items: SymbolPaintItem[] = [];
  placementArtwork(project, symbol, layer, age, clocks, items);
  const artwork = paintRegions(items);
  return artwork.length > 0 && lassoContainsBoundaries(artwork.flatMap(polygon =>
    polygon.map(path => path.map(([x, y]) => ({ x, y })))), ring);
}
