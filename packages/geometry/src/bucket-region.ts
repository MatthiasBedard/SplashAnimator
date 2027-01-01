// The Bucket's search for the area to fill, limited to the artwork near the click.
//
// The area a click fills is enclosed by the lines and paint around it, so the answer can be
// read from the shapes near the click alone, as long as it ends up clear of everything that was
// left out: a shape that lies wholly outside a window cannot touch, divide or cover an area that
// lies wholly inside it. The search therefore starts with the shapes that reach into a small
// window around the click and widens the window until the area fits in it, or takes the whole
// layer as before. A layer of a thousand shapes then costs what the few dozen around the click
// cost, which is what makes the Bucket quick on a tablet.
import type { Point, Vector } from '@splash/document';
import type { Bounds } from './bounds-index';
import { mergeControlBounds, mergeVectors } from './merge';
import { planarBucket, planarBucketAnswer, planarMergeable } from './planar-merge';

export type BucketRequest = { paint: Vector; point: Point; gap: number };

/** Layers smaller than this are searched whole: there is little to save. */
const WINDOW_MIN_SHAPES = 64;
/** Half the side of the first window, in stage units, and how much each next one grows. */
const FIRST_HALF = 64;
const GROWTH = 3;
/** A window that takes more than this share of the shapes is not worth a try of its own. */
const WORTHWHILE = 0.5;
/** An accepted area keeps this far from the window's edge, beyond the gap tolerance. */
const CLEARANCE = 2;

/** The whole layer: the exact area the planar map encloses at the point, or the older enclosure
 * search (which also closes gaps) when the map finds none. */
function wholeLayer(shapes: Vector[], bucket: BucketRequest): Vector[] {
  const region = planarBucket(shapes, bucket.paint, bucket.point);
  return region ? [region] : mergeVectors(shapes, bucket);
}

function finiteBounds(shape: Vector): Bounds | undefined {
  try {
    const b = mergeControlBounds(shape);
    return [b.left, b.right, b.top, b.bottom].every(Number.isFinite) ? b : undefined;
  } catch {
    return;
  }
}

/**
 * What the Bucket fills at `bucket.point`: the same answer as searching the whole layer, found
 * from the shapes near the point when the area is clear of all the others. `windows` reports
 * how many shapes each try read (for tests and measurements).
 */
export function bucketRegion(shapes: Vector[], bucket: BucketRequest, windows?: number[]): Vector[] {
  const whole = () => {
    windows?.push(shapes.length);
    return wholeLayer(shapes, bucket);
  };
  const { point, gap } = bucket;
  if (shapes.length < WINDOW_MIN_SHAPES || ![point.x, point.y, gap].every(Number.isFinite) || gap < 0) return whole();
  const bounds: Bounds[] = [];
  for (const shape of shapes) {
    const b = finiteBounds(shape);
    if (!b) return whole();
    bounds.push(b);
  }
  // Left-out shapes stay this far outside the window, so not even a closed gap reaches them.
  const reach = gap + CLEARANCE;
  // The whole layer asks the planar map only when it takes every shape; so does a window.
  const planar = shapes.every(planarMergeable);
  let read = 0, faces: Vector[] | undefined;
  for (let half = FIRST_HALF; ; half *= GROWTH) {
    const left = point.x - half, right = point.x + half, top = point.y - half, bottom = point.y + half;
    const near = shapes.filter((_, i) => {
      const b = bounds[i];
      return b.right + reach >= left && b.left - reach <= right && b.bottom + reach >= top && b.top - reach <= bottom;
    });
    if (near.length > shapes.length * WORTHWHILE) return whole();
    // A wider window that reads no more shapes has the same answer, with more room around it.
    if (near.length !== read) {
      read = near.length;
      windows?.push(read);
      faces = undefined;
      try {
        const answer = planar ? planarBucketAnswer(near, bucket.paint, point) : 'covered';
        if (typeof answer === 'object') faces = [answer.region];
        // Paint of these shapes lies at the point, which no other shape can undo: the whole
        // layer would go on to the enclosure search, and so does the window. An open area, or
        // no answer, may still be closed or answered by shapes further out.
        else if (answer === 'covered') faces = mergeVectors(near, bucket);
      } catch {
        return whole();
      }
    }
    if (faces?.length && faces.every(face => {
      const b = finiteBounds(face);
      return !!b && b.left >= left + reach && b.right <= right - reach && b.top >= top + reach && b.bottom <= bottom - reach;
    })) return faces;
  }
}
