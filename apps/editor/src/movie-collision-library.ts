import type { Project, Vector } from '@splash/document';
import { expandSymbols } from '../../../packages/geometry/src/symbols';
import { matrix, mapPoint } from '../../../packages/geometry/src/affine';
import { vectorPolygons } from '../../../packages/geometry/src/merge';
import { worldStrokePolygons } from '../../../packages/geometry/src/strokes';
import type {
  CollisionLibrary,
  CollisionShape,
  Vertex,
} from '../../../packages/scripting/src/movie-collision';

function collisionShapes(shape: Vector): CollisionShape[] {
  if (shape.kind === 'symbol' || shape.kind === 'text') {
    const basis = matrix(shape);
    const rect: Vertex[] = [
      [0, 0],
      [shape.width, 0],
      [shape.width, shape.height],
      [0, shape.height],
    ];
    return [
      [
        rect.map(([x, y]) => {
          const p = mapPoint(basis, { x, y });
          return [p.x, p.y];
        }),
      ],
    ];
  }
  return [...vectorPolygons(shape), ...(shape.strokeWidth ? worldStrokePolygons(shape) : [])];
}
export function compileMovieCollisions(project: Project): CollisionLibrary {
  const library: CollisionLibrary = [];
  let vertices = 0;
  for (const symbol of project.symbols ?? []) {
    const layer = symbol.timeline?.layers?.find((l) => l.collisionLayer);
    if (!layer || symbol.defaultPlayback !== 'movie') continue;
    const keys: CollisionLibrary[number]['keys'] = [];
    for (let i = 0; i < layer.keys.length; i++) {
      const key = layer.keys[i],
        nested = key.shapes.some((shape) => shape.kind === 'symbol');
      const end = nested ? (layer.keys[i + 1]?.frame ?? symbol.timeline!.duration) : key.frame + 1;
      let previous: string | undefined;
      for (let frame = key.frame; frame < end; frame++) {
        const age = frame - key.frame;
        const artwork = nested ? expandSymbols(project, key.shapes, age, () => age) : key.shapes;
        const shapes = artwork.flatMap(collisionShapes);
        const signature = nested ? JSON.stringify(shapes) : undefined;
        if (nested && signature === previous) continue;
        for (const shape of shapes) for (const ring of shape) vertices += ring.length;
        if (vertices > 100000)
          throw Error(
            'Movie Clip collision geometry exceeds 100,000 vertices. Simplify the collision artwork.',
          );
        keys.push({ frame, shapes });
        previous = signature;
      }
    }
    library.push({ id: symbol.id, keys });
  }
  return library;
}
