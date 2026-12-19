import { describe, it, expect } from 'vitest';
import { id, clone, type Vector } from '../packages/document/src';
import { eraseVectors, prepareEraseDrawing, prepareVectorErase } from '../packages/geometry/src/erase';
import { hit, transformVectors, around, worldPoint } from '../packages/geometry/src';
const box = (x = 0): Vector => ({
  id: id(),
  kind: 'rectangle',
  x,
  y: 0,
  width: 100,
  height: 100,
  rotation: 0,
  fill: '#ff0000',
  stroke: '#000000',
  strokeWidth: 2,
  points: [],
});
describe('inside erasure', () => {
  it('anchors to the topmost starting fill and protects adjacent fills and outlines', () => {
    const a = box(),
      b = box(100),
      before = clone([a, b]);
    const out = eraseVectors(
      [a, b],
      [
        { x: 50, y: 50 },
        { x: 150, y: 50 },
      ],
      8,
      'inside',
    );
    expect(out.find((s) => s.id === b.id)).toBe(b);
    expect(out.some((s) => hit(s, { x: 50, y: 50 }, 0))).toBe(false);
    expect(out.some((s) => s.strokeWidth === 2 && s.fillEnabled === false)).toBe(true);
    expect([a, b]).toEqual(before);
  });
  it('does nothing when starting outside paint or in a hole', () => {
    const a = box();
    const shapes = [a];
    expect(
      eraseVectors(
        shapes,
        [
          { x: -10, y: 50 },
          { x: 50, y: 50 },
        ],
        8,
        'inside',
      ),
    ).toBe(shapes);
    const ring = eraseVectors([a], [{ x: 50, y: 50 }], 10, 'fills');
    expect(
      eraseVectors(
        ring,
        [
          { x: 50, y: 50 },
          { x: 80, y: 50 },
        ],
        5,
        'inside',
      ),
    ).toBe(ring);
  });
  it('honors eligibility and anchors the topmost overlapping affine fill', () => {
    const a = box(),
      b = box();
    transformVectors([b], around({ x: 0, y: 0 }, 1, 0, 0.5, 1));
    const p = worldPoint(b, { x: 50, y: 50 });
    const out = eraseVectors([a, b], [p], 5, 'inside');
    expect(out[0]).toBe(a);
    expect(out.filter((s) => s.id !== a.id).some((s) => hit(s, p, 0))).toBe(false);
    expect(eraseVectors([a, b], [p], 5, 'inside', [])).toEqual([a, b]);
  });
});

it('retains the opposite cubic anchor across repeated curved boundary cuts', () => {
  const ellipse: Vector = { ...box(), kind: 'ellipse', x: 40, y: 40,
    width: 160, height: 160, strokeWidth: 0, pivot: { x: 20, y: 30 } };
  const before = structuredClone(ellipse);
  let paint = [ellipse];
  for (const trail of [[{ x: 190, y: 100 }, { x: 190, y: 140 }], [{ x: 160, y: 57 }, { x: 169, y: 57 }]]) {
    paint = eraseVectors(paint, trail, 14, 'fills');
    expect(paint).toHaveLength(1);
    const shape = paint[0];
    const far = shape.contours!.flat().find(node => {
      const p = worldPoint(shape, node);
      return Math.hypot(p.x - 40, p.y - 120) < 1e-7;
    });
    expect(far?.in).toBeDefined();
    expect(far?.out).toBeDefined();
    for (const handle of [far!.in!, far!.out!]) {
      const p = worldPoint(shape, handle);
      expect(p.x).toBeCloseTo(40, 8);
      expect(Math.abs(p.y - 120)).toBeCloseTo(80 * 0.5522847498307936, 8);
    }
    expect(hit(shape, { x: 186, y: 120 }, 0)).toBe(false);
    expect(hit(shape, { x: 45, y: 120 }, 0)).toBe(true);
    expect(hit(shape, { x: 120, y: 120 }, 0)).toBe(true);
    expect(hit(shape, { x: 200, y: 160 }, 0)).toBe(false);
    expect(worldPoint(shape, shape.pivot!)).toEqual(worldPoint(ellipse, ellipse.pivot!));
  }
  expect(hit(paint[0], { x: 164, y: 62 }, 0)).toBe(false);
  expect(ellipse).toEqual(before);
});

it('keeps an unresolved contour exact while independently erasing Brush fill and Pencil ink',()=>{
  const thin:Vector={...box(80),id:'thin',kind:'polygon',y:90,width:100,height:60,
    strokeWidth:0,fillRule:'nonzero',contours:[
      [{x:0,y:0},{x:100,y:0},{x:100,y:60},{x:0,y:60}],
      [{x:30,y:-1},{x:30,y:50},{x:30.00000003,y:50}],
    ]};
  const pencil:Vector={...box(42),id:'pencil',kind:'path',y:125,width:110,height:0,
    fillEnabled:false,stroke:'#0000ff',strokeWidth:8,points:[{x:0,y:0},{x:110,y:0}]};
  const brush:Vector={...pencil,id:'brush',kind:'brush',y:255,strokeWidth:16,
    fill:'#008800',fillEnabled:true,brush:{pressure:false,minimum:1,aspect:1,tilt:false,angle:0}};
  const trail=[{x:115,y:95},{x:115,y:270}];
  const art=[thin,pencil,brush], snapshot=structuredClone(art);
  const all=prepareVectorErase(art,trail,10,'all');
  expect(all.preserved).toBe(1);
  expect(all.artwork[0]).toBe(thin);
  const ink=all.artwork.filter(s=>s.kind==='path');
  const paint=all.artwork.filter(s=>s.fill==='#008800');
  expect(ink).toHaveLength(2);
  expect(paint).toHaveLength(2);
  expect(ink.every(s=>s.strokeWidth===8&&s.fillEnabled===false)).toBe(true);
  expect(ink.some(s=>hit(s,{x:70,y:125},0))).toBe(true);
  expect(ink.some(s=>hit(s,{x:115,y:125},0))).toBe(false);
  expect(paint.some(s=>hit(s,{x:70,y:255},0))).toBe(true);
  expect(paint.some(s=>hit(s,{x:115,y:255},0))).toBe(false);
  const scoped=prepareVectorErase(art,trail,10,'all',[pencil.id]);
  expect(scoped.preserved).toBe(0);
  expect(scoped.artwork.at(-1)).toBe(brush);
  const strokeOnly=prepareVectorErase(art,trail,10,'strokes');
  expect(strokeOnly.preserved).toBe(0);
  expect(strokeOnly.artwork[0]).toBe(thin);
  const inside=prepareVectorErase(art,trail,10,'inside');
  expect(inside).toEqual({artwork:art,preserved:1});
  expect(inside.artwork).toBe(art);
  expect(()=>prepareVectorErase(art,trail,Infinity,'all')).toThrow('Invalid eraser geometry');
  const reopened = JSON.parse(JSON.stringify(all.artwork)) as Vector[];
  const secondTrail = [{x:60,y:110},{x:60,y:275}];
  const partial = prepareVectorErase(reopened,secondTrail,12,'all');
  expect(partial.preserved).toBe(0);
  // The planar map settles the erased pieces even beside the contour the older cutter could not
  // resolve; the ink lying over that paint now divides it, and its paint stays where it was.
  const settled = prepareEraseDrawing(reopened,{trail:secondTrail,radius:12,mode:'all',merge:true});
  expect(settled.retainedBoundaries).toBeUndefined();
  for (const p of [{x:150,y:100},{x:150,y:140},{x:170,y:110}])
    expect(settled.artwork.filter(s=>s.fill===thin.fill&&s.fillEnabled!==false&&hit(s,p,0))).toHaveLength(1);
  expect(settled.artwork.filter(s=>s.kind==='path'&&s.fillEnabled===false)).toHaveLength(3);
  expect(settled.artwork.some(s=>hit(s,{x:60,y:125},0))).toBe(false);
  expect(settled.artwork.some(s=>hit(s,{x:60,y:255},0))).toBe(false);
  expect(art).toEqual(snapshot);
});

describe('erasing leaves the rest of a curved fill alone', () => {
  const oval = (): Vector => ({ id: 'oval', kind: 'ellipse', x: 0, y: 0, width: 200, height: 120, rotation: 0,
    fill: '#ff0000', stroke: '#000000', strokeWidth: 0, points: [], drawingMode: 'merge' }) as Vector;
  const curved = (shape: Vector) => (shape.contours ?? []).map(ring => ring.filter(node => node.in || node.out).length);

  it('keeps every outline curve when a hole is erased inside the fill', () => {
    const notched = prepareEraseDrawing([oval()], { trail: [{ x: 100, y: 0 }], radius: 6, mode: 'all', merge: true }).artwork;
    const holed = prepareEraseDrawing(notched, { trail: [{ x: 30, y: 90 }, { x: 60, y: 100 }], radius: 5, mode: 'all', merge: true }).artwork;
    expect(holed).toHaveLength(1);
    expect(holed[0].contours).toHaveLength(2);
    // The notched outline comes back node for node; only the new hole is added.
    // The ring may start at another node, so compare the nodes as sets in world space.
    const world = (shape: Vector, ring: number) => shape.contours![ring]
      .map(node => `${(node.x + shape.x).toFixed(6)},${(node.y + shape.y).toFixed(6)},${!!(node.in || node.out)}`).sort();
    expect(world(holed[0], 0)).toEqual(world(notched[0], 0));
  });

  it('keeps a cut curve as a curve when the cut ends next to one of its samples', () => {
    const notched = prepareEraseDrawing([oval()], { trail: [{ x: 100, y: 0 }], radius: 6, mode: 'all', merge: true }).artwork;
    const cut = prepareEraseDrawing(notched, { trail: [{ x: 0, y: 60 }], radius: 6, mode: 'all', merge: true }).artwork;
    const ring = cut[0].contours![0];
    // The lower left quarter keeps one curve from the bottom to near the cut, not a run of points.
    // Points below the cut's own edge (y 54 to 66) belong to that curve, not to a run of points.
    const lower = ring.filter(node => node.y + cut[0].y > 67 && node.y + cut[0].y < 119 && node.x + cut[0].x < 99);
    expect(lower.length).toBeLessThanOrEqual(1);
    const end = ring.find(node => Math.abs(node.x + cut[0].x) < 2 && node.y + cut[0].y > 64 && node.y + cut[0].y < 67);
    expect(end?.in || end?.out).toBeTruthy();
  });

  it('Optimize cuts with a few fitted curves and Simplify steadies the path', () => {
    const trail = Array.from({ length: 30 }, (_, i) => ({ x: 30 + i * 4, y: 50 + Math.sin(i / 4) * 12 }));
    const plain = prepareEraseDrawing([oval()], { trail, radius: 6, mode: 'all', merge: true }).artwork;
    const optimized = prepareEraseDrawing([oval()], { trail, radius: 6, mode: 'all', merge: true, smoothing: 0.5, optimize: true }).artwork;
    const hole = (shapes: Vector[]) => shapes[0].contours![1];
    expect(hole(optimized).length).toBeLessThan(hole(plain).length / 4);
    expect(curved(optimized[0])[1]).toBeGreaterThan(0);
    expect(curved(optimized[0])[0]).toBe(4);
    expect(() => prepareEraseDrawing([oval()], { trail, radius: 6, mode: 'all', merge: true, smoothing: 3 })).toThrow('Invalid eraser smoothing');
  });
});

describe('erasing across curved paint', () => {
  it('keeps the fill outline curves and keeps a cut stroke as a curved stroke', () => {
    const shape: Vector = { ...box(), kind: 'ellipse', width: 200, height: 120, strokeWidth: 4 };
    const { artwork } = prepareEraseDrawing([shape], {
      trail: [{ x: 190, y: 50 }, { x: 210, y: 70 }], radius: 6, mode: 'all', merge: true, smoothing: 0.5, optimize: true,
    });
    const fill = artwork.find(s => s.fillEnabled !== false)!;
    const fillNodes = fill.contours!.flat();
    // The outline away from the cut stays four quarter curves; only the cut adds a few nodes.
    expect(fillNodes.length).toBeLessThan(20);
    expect(fillNodes.filter(node => node.in || node.out).length).toBeGreaterThan(fillNodes.length / 2);
    const strokes = artwork.filter(s => s.fillEnabled === false);
    expect(strokes).toHaveLength(1);
    expect(strokes[0]).toMatchObject({ kind: 'bezier', strokeWidth: 4, stroke: '#000000' });
    expect(strokes[0].closed).toBeFalsy();
    expect(strokes[0].nodes!.length).toBeLessThan(8);
    expect(strokes[0].nodes!.every(node => node.in || node.out)).toBe(true);
    // Nothing of the stroke is left under the eraser.
    expect(strokes.some(s => hit(s, { x: 200, y: 60 }, 0))).toBe(false);
  });
});

describe('optimized eraser outline', () => {
  it('keeps a small, wobbly erase inside a fill to a few curves on every side', () => {
    let seed = 28;
    const rand = () => {
      seed = (seed + 0x6D2B79F5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const trail = [];
    let x = 80, y = 100, angle = 0.3;
    for (let i = 0; i < 300; i++) {
      angle += (rand() - 0.5) * 0.3;
      x += Math.cos(angle) * 0.8;
      y += Math.sin(angle) * 0.8;
      trail.push({ x: x + (rand() - 0.5) * 0.8, y: y + (rand() - 0.5) * 0.8 });
    }
    const fill: Vector = { ...box(), width: 400, height: 250, strokeWidth: 0 };
    for (const radius of [2.5, 4, 12]) for (const smoothing of [0, 0.5, 2]) {
      const { artwork } = prepareEraseDrawing([fill], { trail, radius, mode: 'all', merge: true, smoothing, optimize: true });
      const rings = artwork.flatMap(s => s.contours ?? []);
      const hole = rings.find(ring => ring.length > 4)!;
      expect(hole.length).toBeLessThan(40);
      expect(hole.filter(node => node.in || node.out).length).toBeGreaterThan(hole.length * 0.7);
    }
  });
});

describe('erasing across touching colors in Merge Drawing', () => {
  it('cuts like a Brush stroke: shared curves stay joined and the cut edges stay curves', () => {
    const face = (fill: string, ring: NonNullable<Vector['contours']>[number]): Vector => ({
      id: id(), kind: 'polygon', x: 0, y: 0, width: 300, height: 200, rotation: 0, fill, stroke: '#000000', strokeWidth: 0,
      points: [], closed: true, fillRule: 'evenodd', drawingMode: 'merge', contours: [ring],
    });
    const left = face('#ff0000', [{ x: 0, y: 0 }, { x: 150, y: 0, out: { x: 220, y: 70 } },
      { x: 150, y: 200, in: { x: 80, y: 130 } }, { x: 0, y: 200 }]);
    const right = face('#0000ff', [{ x: 150, y: 0, in: { x: 220, y: 70 } }, { x: 300, y: 0 }, { x: 300, y: 200 },
      { x: 150, y: 200, out: { x: 80, y: 130 } }]);
    const trail = Array.from({ length: 200 }, (_, i) => ({ x: 60 + i, y: 100 + Math.sin(i / 20) * 10 + Math.cos(i * 1.3) * 0.4 }));
    for (const smoothing of [0, 0.5]) for (const radius of [3, 8]) {
      const { artwork } = prepareEraseDrawing([left, right], { trail, radius, mode: 'all', merge: true, smoothing, optimize: true });
      expect(artwork.map(s => s.fill).sort()).toEqual(['#0000ff', '#ff0000']);
      for (const shape of artwork) {
        const ring = shape.contours![0];
        expect(ring.length).toBeLessThan(20);
        expect(ring.filter(node => node.in || node.out).length).toBeGreaterThan(ring.length / 2);
      }
      // The S-curve both colors share still ends at the same places on each side.
      const ends = (shape: Vector) => shape.contours![0].filter(node => Math.abs(node.x + shape.x - 150) < 0.01).map(node => node.y + shape.y);
      expect(ends(artwork.find(s => s.fill === '#ff0000')!).sort()).toEqual(ends(artwork.find(s => s.fill === '#0000ff')!).sort());
    }
  });
});

describe('erasing objects keeps their curves', () => {
  const ellipse = (fill: string, x: number, extra: Partial<Vector> = {}): Vector => ({
    id: id(), kind: 'ellipse', x, y: 0, width: 200, height: 120, rotation: 0, fill, stroke: '#000000', strokeWidth: 3,
    points: [], ...extra,
  });
  const trail = Array.from({ length: 200 }, (_, i) => ({ x: 20 + i * 1.6, y: 60 + Math.sin(i / 20) * 15 + Math.cos(i * 1.3) * 0.4 }));
  const cases: [string, Vector[], boolean][] = [
    ['an Object Drawing layer', [ellipse('#ff0000', 0), ellipse('#0000ff', 120)], false],
    ['object shapes on a Merge Drawing layer', [ellipse('#ff0000', 0, { drawingMode: 'object' }), ellipse('#0000ff', 120, { drawingMode: 'object' })], true],
    ['a group', [ellipse('#ff0000', 0, { groups: ['g'] }), ellipse('#0000ff', 120)], false],
  ];
  for (const [name, shapes, merge] of cases)
    it(`in ${name}`, () => {
      const { artwork } = prepareEraseDrawing(shapes, { trail, radius: 8, mode: 'all', merge, smoothing: 0.5, optimize: true,
        eligible: merge ? undefined : shapes.map(s => s.id) });
      const fills = artwork.filter(s => s.fillEnabled !== false);
      // Both ellipses are cut through: red into one piece around the cut, blue into two.
      expect(fills.length).toBe(3);
      for (const fill of fills) {
        const ring = fill.contours![0];
        expect(ring.length).toBeLessThan(20);
        expect(ring.every(node => node.in || node.out)).toBe(true);
        for (const field of ['drawingMode', 'groups'] as const)
          expect(fill[field]).toEqual(shapes.find(s => s.fill === fill.fill)![field]);
      }
    });
});

describe('a long eraser drag', () => {
  it('still cuts with curves (its outline is fitted in windows)', () => {
    const fill: Vector = { ...box(), width: 900, height: 500, strokeWidth: 0, drawingMode: 'merge' } as Vector;
    const rows = [[850, 115], [600, 105], [400, 105], [320, 125], [270, 165], [275, 215], [320, 240], [500, 245], [830, 262], [800, 300],
      [400, 307], [200, 315], [185, 340], [220, 355], [500, 352], [760, 355], [775, 380], [760, 395], [400, 405], [350, 410]];
    const trail: { x: number; y: number }[] = [];
    for (let i = 1; i < rows.length; i++) {
      const [a, b] = [rows[i - 1], rows[i]], n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 2);
      for (let k = 0; k < n; k++) trail.push({ x: a[0] + (b[0] - a[0]) * k / n + Math.sin(trail.length) * 0.3, y: a[1] + (b[1] - a[1]) * k / n + Math.cos(trail.length * 1.7) * 0.3 });
    }
    const { artwork } = prepareEraseDrawing([fill], { trail, radius: 12, mode: 'all', merge: true, smoothing: 0.5, optimize: true });
    const nodes = artwork.flatMap(s => (s.contours ?? []).flat());
    expect(nodes.length).toBeLessThan(400);
    expect(nodes.filter(node => !node.in && !node.out).length).toBeLessThan(10);
  });
  it('still cuts with curves when the scribble runs back along its own edge', () => {
    // Fitting this outline makes it cross itself where the drag returns along the band it
    // just erased; Merge Drawing then declined it and rebuilt the paint as points.
    const fill: Vector = { ...box(), width: 900, height: 500, strokeWidth: 0, drawingMode: 'merge' } as Vector;
    const rows = [[780, 65], [810, 95], [740, 120], [560, 145], [545, 160], [560, 175], [740, 185], [750, 205], [720, 215], [840, 220],
      [865, 245], [820, 270], [320, 262], [600, 280], [440, 330], [445, 360], [700, 345], [710, 370], [450, 410], [470, 430]];
    const trail: { x: number; y: number }[] = [];
    for (let i = 1; i < rows.length; i++) {
      const [a, b] = [rows[i - 1], rows[i]], n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 3);
      for (let k = 0; k < n; k++) trail.push({ x: a[0] + (b[0] - a[0]) * k / n + Math.sin(trail.length * 0.05) * 0.3, y: a[1] + (b[1] - a[1]) * k / n + Math.cos(trail.length * 0.07) * 0.3 });
    }
    const { artwork } = prepareEraseDrawing([fill], { trail, radius: 12, mode: 'all', merge: true, smoothing: 0.5, optimize: true });
    const nodes = artwork.flatMap(s => (s.contours ?? []).flat());
    expect(nodes.filter(node => !node.in && !node.out).length).toBeLessThan(10);
    // No paint is left anywhere along the drag.
    for (const p of trail.filter((_, i) => i % 10 === 0))
      expect(artwork.some(s => hit(s, p, 0))).toBe(false);
  });
});
describe('eraser pen pressure', () => {
  const fill = (): Vector => ({ ...box(), width: 400, height: 200, strokeWidth: 0 });
  // A straight drag through the middle: pressed lightly on the left half and firmly on the right.
  const trail = Array.from({ length: 81 }, (_, i) => ({ x: 40 + i * 4, y: 100, pressure: i < 40 ? 0 : 1 }));
  const painted = (artwork: Vector[], x: number, y: number) => artwork.some(s => hit(s, { x, y }, 0));
  it('cuts as wide as the pen presses, down to the minimum size', () => {
    for (const merge of [false, true]) {
      const shape = merge ? { ...fill(), drawingMode: 'merge' } as Vector : fill();
      const { artwork } = prepareEraseDrawing([shape], { trail, radius: 20, mode: 'all', merge, pressure: { minimum: 0.25, response: 1 } });
      // Lightly: a quarter of the size, 5 either side.
      expect([painted(artwork, 100, 100), painted(artwork, 100, 103), painted(artwork, 100, 108), painted(artwork, 100, 115)]).toEqual([false, false, true, true]);
      // Firmly: the whole size, 20 either side.
      expect([painted(artwork, 300, 100), painted(artwork, 300, 115), painted(artwork, 300, 118), painted(artwork, 300, 124)]).toEqual([false, false, false, true]);
    }
  });
  it('keeps its size without the setting, and for a mouse or a finger', () => {
    const off = prepareEraseDrawing([fill()], { trail, radius: 20, mode: 'all', merge: false }).artwork;
    expect([painted(off, 100, 115), painted(off, 100, 124)]).toEqual([false, true]);
    // A mouse reports no pressure at all.
    const mouse = prepareEraseDrawing([fill()], { trail: trail.map(({ x, y }) => ({ x, y })), radius: 20, mode: 'all', merge: false, pressure: { minimum: 0.25, response: 1 } }).artwork;
    expect([painted(mouse, 100, 115), painted(mouse, 100, 124)]).toEqual([false, true]);
  });
  it('follows the response curve and refuses settings out of range', () => {
    const half = trail.map(p => ({ ...p, pressure: 0.5 }));
    const cut = (response: number) => prepareEraseDrawing([fill()], { trail: half, radius: 20, mode: 'all', merge: false, pressure: { minimum: 0.1, response } }).artwork;
    // Half pressure: 11 either side when linear, 5.6 when firm (response 2), 14.7 when soft (0.5).
    expect([painted(cut(1), 200, 109), painted(cut(1), 200, 113)]).toEqual([false, true]);
    expect([painted(cut(2), 200, 104), painted(cut(2), 200, 108)]).toEqual([false, true]);
    expect([painted(cut(0.5), 200, 113), painted(cut(0.5), 200, 117)]).toEqual([false, true]);
    expect(() => cut(9)).toThrow('Invalid eraser pressure');
    expect(() => prepareEraseDrawing([fill()], { trail, radius: 20, mode: 'all', merge: false, pressure: { minimum: 0, response: 1 } })).toThrow('Invalid eraser pressure');
  });
});
