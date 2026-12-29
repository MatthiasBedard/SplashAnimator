import type { Layer, Project, Vector } from '../../../document/src';
import { mapPoint, matrix } from '../../../geometry/src/affine';
import { vectorPolygons } from '../../../geometry/src/merge';
import { worldStrokePolygons } from '../../../geometry/src/strokes';
import { expandSymbols } from '../../../geometry/src/symbols';
import type { SymbolData } from '../movie';

type Polygon = number[][];
function outline(shape: Vector): Polygon[] {
  if (shape.kind === 'symbol' || shape.kind === 'text') {
    const m = matrix(shape);
    const corners = [[0, 0], [shape.width, 0], [shape.width, shape.height], [0, shape.height]];
    return [[corners.flatMap(([x, y]) => {
      const p = mapPoint(m, { x, y });
      return [p.x, p.y];
    })]];
  }
  return [...vectorPolygons(shape), ...(shape.strokeWidth ? worldStrokePolygons(shape) : [])]
    .map((polygon) => polygon.map((ring) => ring.flat()));
}
/** The outlines of a collision layer, by frame, in the symbol's coordinates. */
export function collisionOutline(project: Project, layer: Layer, frames: number): NonNullable<SymbolData['hit']> {
  const keys: NonNullable<SymbolData['hit']> = [];
  let numbers = 0, previous = '';
  layer.keys.forEach((key, i) => {
    // Symbols on the collision layer play, so each frame can differ.
    const nested = key.shapes.some((s) => s.kind === 'symbol');
    const end = nested ? (layer.keys[i + 1]?.frame ?? frames) : key.frame + 1;
    for (let frame = key.frame; frame < end; frame++) {
      const age = frame - key.frame, shapes = nested ? expandSymbols(project, key.shapes, age, () => age) : key.shapes;
      const polygons = shapes.flatMap(outline).map((p) => p.map((ring) => ring.map((v) => Math.round(v * 100) / 100)));
      const text = JSON.stringify(polygons);
      if (text === previous) continue;
      previous = text;
      numbers += polygons.flat(2).length;
      if (numbers > 200_000) throw Error('A collision layer has more than 100,000 points. Simplify its artwork.');
      keys.push([frame, polygons]);
    }
  });
  return keys;
}
