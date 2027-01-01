import { describe, it, expect } from 'vitest';
import type { Point, Vector } from '../packages/document/src';
import { bucketRegion } from '../packages/geometry/src/bucket-region';
import { mergeControlBounds, mergeVectors } from '../packages/geometry/src/merge';
import { planarBucket } from '../packages/geometry/src/planar-merge';

// The Bucket reads the shapes near the click instead of the whole layer. Whatever it answers
// from them must be what the whole layer answers.
const base = { rotation: 0, stroke: '#000000', width: 0, height: 0, x: 0, y: 0, drawingMode: 'merge' as const };
const ink = (id: string, points: Point[]): Vector =>
  ({ ...base, id, kind: 'path', fill: '#ffffff', fillEnabled: false, strokeWidth: 2, points });
const box = (id: string, x: number, y: number, size: number, open = 0) => ink(id, [
  { x, y }, { x: x + size, y }, { x: x + size, y: y + size }, { x, y: y + size }, { x, y: y + open }]);
const paint: Vector = { ...base, id: 'region', kind: 'polygon', fill: '#ff0000', strokeWidth: 0, points: [], fillEnabled: true };
/** 18 × 18 outlined boxes of 40, one every 50 stage units. */
const grid = (open = 0) => Array.from({ length: 324 }, (_, i) => box(`b${i}`, (i % 18) * 50, Math.floor(i / 18) * 50, 40, open));

function whole(shapes: Vector[], point: Point, gap = 0) {
  const region = planarBucket(shapes, paint, point);
  return region ? [region] : mergeVectors(shapes, { paint, point, gap });
}
const outline = (faces: Vector[]) => faces.map(face => {
  const b = mergeControlBounds(face);
  return [face.fill, face.contours?.length, ...[b.left, b.top, b.right, b.bottom].map(v => Math.round(v * 1000) / 1000)];
});
/** Everything about the faces but their ids: the enclosure search names each result anew. */
const text = (faces: Vector[]) => JSON.stringify(faces, (key, value) => (key === 'id' ? undefined : value));
function near(shapes: Vector[], point: Point, gap = 0) {
  const windows: number[] = [];
  return { faces: bucketRegion(shapes, { paint, point, gap }, windows), windows };
}

describe('Bucket area from the shapes near the click', () => {
  it('fills a small enclosed area after reading only its surroundings', () => {
    const shapes = grid(), point = { x: 420, y: 470 };
    const { faces, windows } = near(shapes, point);
    expect(faces).toHaveLength(1);
    expect(outline(faces)).toEqual(outline(whole(shapes, point)));
    expect(text(faces)).toBe(text(whole(shapes, point)));
    expect(windows).toHaveLength(1);
    expect(windows[0]).toBeLessThan(20);
  });

  it('closes a gap within the tolerance the same way', () => {
    const shapes = grid(5), point = { x: 420, y: 470 };
    expect(whole(shapes, point, 0)).toHaveLength(0);
    const { faces, windows } = near(shapes, point, 8);
    expect(faces).toHaveLength(1);
    expect(outline(faces)).toEqual(outline(whole(shapes, point, 8)));
    expect(windows[0]).toBeLessThan(20);
  });

  it('widens the window until an area larger than it fits', () => {
    // One room of 300 around the click, and the grid far to the right of it.
    const shapes = [box('room', -2000, 0, 300), ...grid()], point = { x: -1850, y: 150 };
    const { faces, windows } = near(shapes, point);
    expect(faces).toHaveLength(1);
    expect(outline(faces)).toEqual(outline(whole(shapes, point)));
    expect(windows).toEqual([1]);
  });

  it('reads the whole layer for an area that most of the layer bounds', () => {
    // A frame around the whole grid: the area between the boxes has every box as an island.
    const shapes = [...grid(), box('frame', -30, -30, 950)], point = { x: 445, y: 445 };
    const { faces, windows } = near(shapes, point);
    expect(faces).toHaveLength(1);
    expect(faces[0].contours).toHaveLength(325);
    expect(text(faces)).toBe(text(whole(shapes, point)));
    expect(windows.at(-1)).toBe(shapes.length);
  });

  it('finds no area where the whole layer finds none', () => {
    const shapes = grid(), point = { x: 445, y: 445 };
    expect(whole(shapes, point)).toHaveLength(0);
    const { faces, windows } = near(shapes, point);
    expect(faces).toHaveLength(0);
    expect(windows.at(-1)).toBe(shapes.length);
  });

  it('answers like the whole layer at points all over a drawing of lines and paint', () => {
    const blob = (id: string, x: number, y: number, fill: string): Vector => ({ ...base, id, kind: 'polygon', fill,
      strokeWidth: 0, closed: true, points: [], contours: [[{ x, y }, { x: x + 34, y: y + 3 }, { x: x + 30, y: y + 31 }, { x: x + 2, y: y + 28 }]] });
    const shapes = [
      ...grid().map((shape, i) => (i % 3 ? shape : box(shape.id, (i % 18) * 50 - 6, Math.floor(i / 18) * 50 + 4, 52))),
      ...Array.from({ length: 80 }, (_, i) => blob(`p${i}`, (i % 10) * 90 + 12, Math.floor(i / 10) * 110 + 9, i % 2 ? '#00aa00' : '#0000cc')),
      ink('long', [{ x: -20, y: 333 }, { x: 930, y: 367 }]),
    ];
    let seed = 11;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    let found = 0, local = 0;
    for (let n = 0; n < 60; n++) {
      const point = { x: random() * 900, y: random() * 900 }, gap = n % 3 ? 0 : 6;
      const expected = whole(shapes, point, gap);
      const { faces, windows } = near(shapes, point, gap);
      expect(text(faces), `at ${point.x}, ${point.y}, gap ${gap}`).toBe(text(expected));
      if (faces.length) found++;
      if (windows.at(-1)! < shapes.length) local++;
    }
    expect(found).toBeGreaterThan(20);
    expect(local).toBeGreaterThan(20);
  });

  it('reads a small layer whole', () => {
    const shapes = grid().slice(0, 40), point = { x: 70, y: 70 };
    const { faces, windows } = near(shapes, point);
    expect(windows).toEqual([40]);
    expect(text(faces)).toBe(text(whole(shapes, point)));
  });
});
