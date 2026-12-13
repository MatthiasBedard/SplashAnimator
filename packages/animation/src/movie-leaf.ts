import type { Vector } from '../../document/src';
import { matrix, multiply, type Matrix } from '../../geometry/src/affine';

/** Where a movie clip's local artwork sits on its parent: the instance matrix scaled from the
 * definition's size, the instance id prefix, its opacity and groups. */
export type MovieLeafPlacement = { basis: Matrix; prefix: string; opacity: number; groups?: string[] };

/** Place one artwork shape of a movie clip's frame into the clip's parent. */
export function placeMovieLeaf(source: Vector, placement: MovieLeafPlacement): Vector {
  const { prefix } = placement;
  const m = multiply(placement.basis, matrix(source));
  return {
    ...source,
    id: prefix + '/' + source.id,
    x: m[4],
    y: m[5],
    rotation: 0,
    transform: [m[0], m[1], m[2], m[3]],
    opacity: placement.opacity * (source.opacity ?? 1),
    groups: [
      ...(placement.groups ?? []),
      ...(source.groups ?? []).map((g) => prefix + '/' + g),
    ],
  };
}
