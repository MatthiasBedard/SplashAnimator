import { describe, expect, it } from 'vitest';
import { clone, editableGeometry, isSealedGeometry, sealGeometry, SEAL_FROM, type Vector } from '../packages/document/src';
import { normalizeVector, scaleVector } from '../packages/geometry/src/drawing';
import { convertAnchors, deleteAnchors, insertAnchor, moveAnchors, moveTangent } from '../packages/geometry/src/nodes';

const ring = (count: number, at = 0) => Array.from({ length: count }, (_, i) => ({
  x: at + Math.cos(i / count * Math.PI * 2) * 50, y: Math.sin(i / count * Math.PI * 2) * 50,
  ...(i % 2 ? { in: { x: at + i, y: i }, out: { x: at - i, y: -i } } : {}),
}));
const paint = (id: string, count: number): Vector => ({
  id, kind: 'polygon', x: 0, y: 0, width: 100, height: 100, rotation: 0, fill: '#123456', stroke: '#000000', strokeWidth: 0,
  fillRule: 'evenodd', points: [], contours: [ring(count), ring(8, 200)],
});
const stroke = (id: string, count: number): Vector => ({
  id, kind: 'brush', x: 0, y: 0, width: 100, height: 100, rotation: 0, fill: '#123456', stroke: '#000000', strokeWidth: 4,
  points: Array.from({ length: count }, (_, i) => ({ x: i, y: i * 2, pressure: 0.5 })),
});

describe('sealed point lists', () => {
  it('seals the lists of large shapes wherever they are, and leaves small shapes and everything else alone', () => {
    const big = paint('big', 300), small = paint('small', 10), line = stroke('line', 500);
    const envelope = { id: 'audio', kind: 'envelope', points: Array.from({ length: 500 }, (_, i) => ({ x: i, y: 0 })) };
    const before = JSON.stringify([big, small, line, envelope]);
    const project = sealGeometry({ layers: [{ keys: [{ frame: 0, shapes: [big, small, line] }] }], ops: [{ p: ['shapes'], v: envelope }] });
    expect(isSealedGeometry(big.contours)).toBe(true);
    expect(isSealedGeometry(line.points)).toBe(true);
    expect(isSealedGeometry(small.contours)).toBe(false);
    expect(isSealedGeometry(big.points)).toBe(false);
    expect(isSealedGeometry(envelope.points)).toBe(false);
    expect(10 + 8).toBeLessThan(SEAL_FROM);
    // Sealing changes nothing that is read or saved.
    expect(JSON.stringify([big, small, line, envelope])).toBe(before);
    expect(Array.isArray(big.contours)).toBe(true);
    expect(big.contours!.flat().length).toBe(308);
    expect(big.contours!.map(nodes => nodes.length)).toEqual([300, 8]);
    expect(Object.isFrozen(project)).toBe(false);
    big.x = 5;
    small.contours![0][0].x = 9;
    // Sealing again, or sealing everything, is harmless.
    expect(sealGeometry(project)).toBe(project);
    sealGeometry(small, 0);
    expect(isSealedGeometry(small.contours)).toBe(true);
  });

  it('refuses a write into a sealed list, and copies of it are ordinary', () => {
    const big = sealGeometry(paint('big', 300));
    expect(() => { big.contours![0][0].x = 1; }).toThrow(TypeError);
    expect(() => { big.contours![0][1].in!.x = 1; }).toThrow(TypeError);
    expect(() => { big.contours![0].push({ x: 0, y: 0 }); }).toThrow(TypeError);
    expect(() => { big.contours!.length = 0; }).toThrow(TypeError);
    for (const copy of [clone(big), structuredClone(big)]) {
      expect(isSealedGeometry(copy.contours)).toBe(false);
      copy.contours![0][0].x = 1;
      copy.contours![0].push({ x: 0, y: 0 });
    }
    // A sealed list is ordinary data to everything that reads it.
    expect(Object.getPrototypeOf(big.contours)).toBe(Array.prototype);
    expect(big).toStrictEqual(paint('big', 300));
    const rings = [...big.contours!], mapped = big.contours!.map(nodes => nodes.slice());
    rings.pop();
    mapped[0].pop();
    expect(big.contours![0].length).toBe(300);
  });

  it('editableGeometry gives a sealed shape ordinary lists with the same values', () => {
    const big = sealGeometry(paint('big', 300)), text = JSON.stringify(big), sealed = big.contours;
    expect(editableGeometry(big)).toBe(big);
    expect(big.contours).not.toBe(sealed);
    expect(isSealedGeometry(big.contours)).toBe(false);
    expect(JSON.stringify(big)).toBe(text);
    big.contours![0][1].in!.x = 77;
    expect(sealed![0][1].in!.x).not.toBe(77);
    // A shape that is not sealed keeps the lists it has.
    const lists = big.contours;
    expect(editableGeometry(big).contours).toBe(lists);
  });

  it('the editors that change points in place work on a sealed shape as on an ordinary one', () => {
    const edits: [string, (shape: Vector, original: Vector) => unknown][] = [
      ['move anchors', (shape, original) => moveAnchors(shape, original, [0, 1, 301], 5, -3)],
      ['move a tangent', (shape, original) => moveTangent(shape, original, 1, 'out', { x: 9, y: 9 })],
      ['delete anchors', shape => deleteAnchors(shape, [2, 3])],
      ['convert anchors', shape => convertAnchors(shape, [1, 4], 'smooth')],
      ['insert an anchor', shape => insertAnchor(shape, 5, 0.25)],
      ['normalize', shape => normalizeVector(shape)],
      ['scale', shape => scaleVector(shape, 2, 0.5)],
    ];
    for (const [label, run] of edits) {
      const plain = paint('p', 300), sealed = sealGeometry(paint('p', 300)), original = paint('p', 300);
      const expected = run(plain, original), actual = run(sealed, original);
      expect(actual, label).toEqual(expected);
      expect(JSON.stringify(sealed), label).toBe(JSON.stringify(plain));
      expect(JSON.stringify(sealed), label).not.toBe(JSON.stringify(original));
    }
    const line = sealGeometry(stroke('line', 200)), same = stroke('line', 200);
    scaleVector(line, 3, 3);
    scaleVector(same, 3, 3);
    expect(JSON.stringify(line)).toBe(JSON.stringify(same));
  });
});
