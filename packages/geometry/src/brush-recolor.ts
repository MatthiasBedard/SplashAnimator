import type { MultiPolygon } from 'polygon-clipping';
import clipping, { UnresolvedPaintContour } from './paint-clipping';
import { canonicalPaint, id, isPaintColor, paintDifference, shadePaint, type Vector } from '@splash/document';
import { hasVectorFill, mergeControlBounds, vectorPolygons } from './merge';
import { polygonVectors, worldStrokePolygons } from './strokes';
import { overlaps, type Bounds } from './bounds-index';
import { planarMergeLayer } from './planar-merge';

/** What a recoloring brush stroke paints over, and with what. */
export type BrushRecolor = {
  /** Paint only over solid fills of this color. Absent: over every solid fill. */
  target?: string;
  /** How far a fill may differ from `target` and still count, 0 (only that color) to 100 (any). */
  tolerance?: number;
  /** Instead of the brush color, blend each fill painted over toward white (positive) or black
   * (negative) by this share, from -1 to 1. */
  shade?: number;
};

export function validateBrushRecolor(recolor: BrushRecolor) {
  if (recolor.target !== undefined && !isPaintColor(recolor.target)) throw new Error('Invalid recolor target');
  const { tolerance = 0, shade } = recolor;
  if (!Number.isFinite(tolerance) || tolerance < 0 || tolerance > 100) throw new Error('Invalid recolor tolerance');
  if (shade !== undefined && (!Number.isFinite(shade) || shade < -1 || shade > 1))
    throw new Error('Invalid recolor shade');
}

/** The color a solid fill shows, or `undefined` for gradient and bitmap fills. */
export function solidFillColor(s: Vector): string | undefined {
  if (s.gradient || s.bitmap || !isPaintColor(s.fill)) return;
  return canonicalPaint(s.paintBrightness ? shadePaint(s.fill, s.paintBrightness) : s.fill);
}

function polygonBounds(polygons: MultiPolygon): Bounds {
  const bounds = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
  for (const polygon of polygons) for (const [x, y] of polygon[0]) {
    bounds.left = Math.min(bounds.left, x); bounds.right = Math.max(bounds.right, x);
    bounds.top = Math.min(bounds.top, y); bounds.bottom = Math.max(bounds.bottom, y);
  }
  return bounds;
}

/**
 * The paint of a recoloring brush stroke: the footprint clipped to the fills it may change, as
 * seen from above (a fill hidden under another is left alone), one piece per resulting color.
 * Lines keep their place over the new paint.
 */
export function recolorPaint(shapes: Vector[], brush: Vector, footprint: Vector[], recolor: BrushRecolor): Vector[] {
  validateBrushRecolor(recolor);
  const { tolerance = 0, shade } = recolor;
  const target = recolor.target === undefined ? undefined : canonicalPaint(recolor.target);
  const paint = footprint.reduce<MultiPolygon>((paint, s) => clipping.union(paint, vectorPolygons(s)), []);
  if (!paint.length) return [];
  const bounds = polygonBounds(paint);
  const flat = shade === undefined ? canonicalPaint(brush.fill) : undefined;
  const groups = new Map<string, { fill: string; opacity: number | undefined; mask: MultiPolygon }>();
  let covered: MultiPolygon = [];
  for (let i = shapes.length - 1; i >= 0; i--) {
    const s = shapes[i];
    if (!hasVectorFill(s)) continue;
    const box = mergeControlBounds(s);
    if (Number.isFinite(box.left + box.right + box.top + box.bottom) && !overlaps(box, bounds, 1)) continue;
    const under = clipping.intersection(vectorPolygons(s), paint);
    if (!under.length) continue;
    const visible = covered.length ? clipping.difference(under, covered) : under;
    covered = covered.length ? clipping.union(covered, under) : under;
    if (!visible.length) continue;
    const color = solidFillColor(s);
    if (color === undefined || (target !== undefined && paintDifference(color, target) > tolerance)) continue;
    const fill = flat ?? shadePaint(color, shade!);
    // A flat color takes the brush's own opacity; a shade keeps the fill's.
    const opacity = flat === undefined ? s.opacity : brush.opacity;
    if (fill === color && (opacity ?? 1) === (s.opacity ?? 1)) continue;
    const key = `${fill}:${opacity ?? 1}`;
    const group = groups.get(key);
    if (group) group.mask = clipping.union(group.mask, visible);
    else groups.set(key, { fill, opacity, mask: visible });
  }
  if (!groups.size) return [];
  let outlines: MultiPolygon = [];
  for (const s of shapes) {
    const outline = worldStrokePolygons(s);
    if (outline.length) outlines = clipping.union(outlines, outline);
  }
  const pieces: Vector[] = [];
  for (const { fill, opacity, mask } of groups.values()) {
    const region = outlines.length ? clipping.difference(mask, outlines) : mask;
    if (!region.length) continue;
    const source: Vector = { ...brush, id: pieces.length ? id() : brush.id, fill };
    if (opacity === undefined) delete source.opacity;
    else source.opacity = opacity;
    pieces.push(...polygonVectors(source, region, true));
  }
  return pieces;
}

/** New paint for one fill: `pieces` go right above the shape at `above`, so whatever covers that
 * shape covers them too. */
export type RecolorPlacement = { above: number; pieces: Vector[] };

const FINE = 0.05;
const polygonArea = (polygons: MultiPolygon) => polygons.reduce((sum, polygon) =>
  sum + polygon.reduce((area, ring, hole) => {
    let twice = 0;
    for (let i = 0; i + 1 < ring.length; i++) twice += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
    return area + (hole ? -1 : 1) * Math.abs(twice) / 2;
  }, 0), 0);

/** Geometry only, as plain Merge Drawing paint the planar map takes. */
export function outlineOnly(s: Vector, fill: string): Vector {
  const copy: Vector = { ...s, id: id(), fill, strokeWidth: 0, drawingMode: 'merge' };
  for (const key of ['opacity', 'groups', 'blendMode', 'tint', 'blurRadius', 'groupBlur', 'bone', 'boneAttachment',
    'gradient', 'bitmap', 'paintBrightness', 'strokeGradient', 'instanceBlur', 'instanceTint'] as const)
    delete (copy as Partial<Vector>)[key];
  return copy;
}

/** The part of `footprint` inside the fill of `shape`, along the shape's own curves. `undefined`
 * when the planar map declines or the answer is not where the flattened outlines meet. */
function exactOverlap(footprint: Vector[], shape: Vector, expected: Bounds | undefined): Vector[] | undefined {
  try {
    const stroke = footprint.map((s) => outlineOnly(s, '#000000'));
    const seeds = new Set(stroke.map((_, i) => i));
    const cut = (over: Vector[]) => {
      const merged = planarMergeLayer([...stroke, ...over], seeds, { copy: true });
      return merged && merged.pieces.filter((piece, k) => seeds.has(merged.sources[k]) && hasVectorFill(piece));
    };
    // What the fill leaves of the stroke, and then what that leaves of it: the part in the fill.
    const outside = cut([outlineOnly(shape, '#ffffff')]);
    if (!outside) return;
    const inside = outside.length ? cut(outside.map((s) => outlineOnly(s, '#ffffff'))) : stroke;
    if (!inside?.length) return;
    if (!expected) return inside;
    // The outline's own extent: control handles reach past it.
    const bounds = polygonBounds(inside.flatMap((piece) => vectorPolygons(piece, FINE)));
    const near = (a: number, b: number) => Math.abs(a - b) <= 1;
    return near(bounds.left, expected.left) && near(bounds.right, expected.right) &&
      near(bounds.top, expected.top) && near(bounds.bottom, expected.bottom) ? inside : undefined;
  } catch {
    return;
  }
}

/** The paint a fill takes under a recoloring stroke of `brush`; `undefined` when it stays as it is. */
export function recolorRule(brush: Vector, recolor: BrushRecolor) {
  validateBrushRecolor(recolor);
  const { tolerance = 0, shade } = recolor;
  const target = recolor.target === undefined ? undefined : canonicalPaint(recolor.target);
  const flat = shade === undefined ? canonicalPaint(brush.fill) : undefined;
  return (s: Vector): { fill: string; opacity?: number } | undefined => {
    if (!hasVectorFill(s)) return;
    const color = solidFillColor(s);
    if (color === undefined || (target !== undefined && paintDifference(color, target) > tolerance)) return;
    const fill = flat ?? shadePaint(color, shade!);
    // A flat color takes the brush's own opacity; a shade keeps the fill's.
    const opacity = flat === undefined ? s.opacity : brush.opacity;
    if (fill === color && (opacity ?? 1) === (s.opacity ?? 1)) return;
    return { fill, opacity };
  };
}

const indexPaint = (i: number) => '#' + i.toString(16).padStart(6, '0');

/** For each shape of `usable` that takes new paint, the part of the footprint over where it
 * shows, cut in one planar map along the shapes' own curves. `undefined` when the map declines. */
function visibleOverlaps(shapes: Vector[], usable: boolean[], changes: (s: Vector) => boolean,
  footprint: Vector[]): Map<number, Vector[]> | undefined {
  // An unfinished stroke has no outline of its own to cut along.
  if (footprint.some((s) => s.kind === 'brush')) return;
  try {
    const list: Vector[] = [], changing = new Set<Vector>();
    shapes.forEach((s, i) => {
      if (!usable[i]) return;
      const copy = outlineOnly(s, indexPaint(i));
      if (changes(s)) changing.add(copy);
      list.push(copy);
    });
    if (!changing.size || shapes.length > 0xffffff) return new Map();
    const seeds = new Set(footprint.map((_, k) => list.length + k));
    list.push(...footprint.map((s) => outlineOnly(s, '#000000')));
    const merged = planarMergeLayer(list, seeds, {
      recolor: (s) => (changing.has(s) ? { fill: s.fill, opacity: 0.5 } : undefined),
    });
    if (!merged) return;
    const found = new Map<number, Vector[]>();
    for (const piece of merged.recolored ?? []) {
      const i = parseInt(piece.fill.slice(1), 16), pieces = found.get(i);
      if (pieces) pieces.push(piece);
      else found.set(i, [piece]);
    }
    return found;
  } catch {
    return;
  }
}

/**
 * A recoloring brush stroke as new paint over each fill it changes, cut along that fill's own
 * curves so the two meet edge to edge. Fills the planar map cannot take (brush objects, outlined
 * objects outside Merge Drawing) are cut as finely flattened outlines instead, inside their line.
 * Flattened outlines can meet in a contour too thin to keep; the curves then decide alone, and a
 * fill neither can cut is left as it is instead of failing the stroke.
 */
export function recolorPlacements(
  shapes: Vector[], eligible: ReadonlySet<string> | undefined, brush: Vector, footprint: Vector[],
  recolor: BrushRecolor, merge: boolean,
): RecolorPlacement[] {
  validateBrushRecolor(recolor);
  const rule = recolorRule(brush, recolor);
  const flattened = <T>(build: () => T): T | undefined => {
    try {
      return build();
    } catch (cause) {
      if (!(cause instanceof UnresolvedPaintContour)) throw cause;
    }
  };
  const paint = flattened(() =>
    footprint.reduce<MultiPolygon>((paint, s) => clipping.union(paint, vectorPolygons(s, FINE)), []));
  if (paint && !paint.length) return [];
  const bounds = paint ? polygonBounds(paint) : footprint.reduce((bounds, s) => {
    const box = mergeControlBounds(s);
    return { left: Math.min(bounds.left, box.left), right: Math.max(bounds.right, box.right),
      top: Math.min(bounds.top, box.top), bottom: Math.max(bounds.bottom, box.bottom) };
  }, { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity });
  const placements: RecolorPlacement[] = [];
  let named = false;
  const near = (s: Vector) => {
    const box = mergeControlBounds(s);
    return !Number.isFinite(box.left + box.right + box.top + box.bottom) || overlaps(box, bounds, 1);
  };
  const outlined = (s: Vector) => s.kind !== 'brush' && s.strokeWidth > 0;
  // Objects the planar map can take are cut together, each where it shows under the stroke.
  const usable = shapes.map((s) => !merge && hasVectorFill(s) && (!eligible || eligible.has(s.id)) &&
    s.kind !== 'brush' && !outlined(s) && near(s));
  const together = merge ? undefined : visibleOverlaps(shapes, usable, (s) => !!rule(s), footprint);
  shapes.forEach((s, above) => {
    if (!hasVectorFill(s) || (eligible && !eligible.has(s.id))) return;
    const to = rule(s);
    if (!to) return;
    const { fill, opacity } = to;
    if (!near(s)) return;
    let pieces = together && usable[above] ? together.get(above) ?? [] : undefined;
    if (pieces && !pieces.length) return;
    const under = pieces ? undefined : paint && flattened(() => clipping.intersection(vectorPolygons(s, FINE), paint));
    if (under && polygonArea(under) < 0.01) return;
    if (!pieces && s.kind !== 'brush' && !(outlined(s) && !merge))
      pieces = exactOverlap(footprint, s, under && polygonBounds(under));
    if (!pieces) {
      const inside = under && flattened(() => {
        const outline = outlined(s) ? worldStrokePolygons(s) : [];
        return outline.length ? clipping.difference(under, outline) : under;
      });
      if (!inside?.length) return;
      pieces = polygonVectors({ ...brush, id: id() }, inside, true);
    }
    for (const piece of pieces) {
      piece.id = named ? id() : brush.id;
      named = true;
      piece.fill = fill;
      piece.stroke = brush.stroke;
      if (opacity === undefined) delete piece.opacity; else piece.opacity = opacity;
      if (brush.groups?.length) piece.groups = [...brush.groups]; else delete piece.groups;
      if (merge) piece.drawingMode = 'merge';
      else if (brush.drawingMode) piece.drawingMode = brush.drawingMode;
      else delete piece.drawingMode;
    }
    placements.push({ above, pieces });
  });
  return placements;
}

/**
 * A recoloring stroke that reads the layers under its own. `under` is the artwork of those
 * layers, bottom to top, and `shapes` the stroke's own layer over it. Wherever a fill of either
 * shows under the stroke and takes new paint, that paint comes back as new shapes for the
 * stroke's layer, cut along the fills' own curves: `bottom` for fills of the layers under it
 * (they go under everything on the layer), and placements above the layer's own fills. Lines of
 * the layers under it stay clear, and so do the outlines of the layer's own objects outside
 * Merge Drawing. `undefined` when the planar map declines.
 */
export function sampledRecolor(
  under: readonly Vector[], shapes: readonly Vector[], eligible: ReadonlySet<string> | undefined, brush: Vector,
  footprint: Vector[], recolor: BrushRecolor, merge: boolean,
): { bottom: Vector[]; placements: RecolorPlacement[] } | undefined {
  if (footprint.some((s) => s.kind === 'brush')) return;
  const rule = recolorRule(brush, recolor);
  const bounds = footprint.reduce((bounds, s) => {
    const box = mergeControlBounds(s);
    return { left: Math.min(bounds.left, box.left), right: Math.max(bounds.right, box.right),
      top: Math.min(bounds.top, box.top), bottom: Math.max(bounds.bottom, box.bottom) };
  }, { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity });
  type Entry = { above: number; to?: { fill: string; opacity?: number } };
  const entries: Entry[] = [], list: Vector[] = [];
  const add = (copy: Vector, entry: Entry) => {
    copy.fill = indexPaint(entries.length);
    entries.push(entry);
    list.push(copy);
  };
  try {
    const take = (s: Vector, above: number) => {
      if (s.kind === 'text' || s.kind === 'symbol') return;
      const box = mergeControlBounds(s);
      const pad = 1 + (s.kind !== 'brush' && s.strokeWidth > 0 ? 2 * s.strokeWidth : 0);
      if (Number.isFinite(box.left + box.right + box.top + box.bottom) && !overlaps(box, bounds, pad)) return;
      const plain = outlineOnly(s, '#000000');
      if (hasVectorFill(s)) {
        const to = rule(s);
        // An unfinished brush object has no outline of its own: its flattened one stands in.
        if (s.kind === 'brush') for (const piece of polygonVectors({ ...plain, id: id() }, vectorPolygons(s, FINE), true))
          add({ ...piece, id: id() }, { above, to });
        else add(plain, { above, to });
      }
      // A line covers what is under it for its whole width.
      if (s.kind !== 'brush' && s.strokeWidth > 0 && (above < 0 || !merge))
        for (const piece of polygonVectors({ ...plain, id: id(), kind: 'polygon' }, worldStrokePolygons(s), true))
          add({ ...piece, id: id() }, { above });
    };
    for (const s of under) take(s, -1);
    shapes.forEach((s, i) => { if (!eligible || eligible.has(s.id)) take(s, i); });
    if (!entries.some((entry) => entry.to)) return { bottom: [], placements: [] };
    if (entries.length > 0xffffff) return;
    const changing = new Map(list.map((copy, k) => [copy, entries[k]]));
    const seeds = new Set(footprint.map((_, k) => list.length + k));
    const merged = planarMergeLayer([...list, ...footprint.map((s) => outlineOnly(s, '#000000'))], seeds, {
      recolor: (s) => (changing.get(s)?.to ? { fill: s.fill, opacity: 0.5 } : undefined),
    });
    if (!merged) return;
    const bottom: Vector[] = [], over = new Map<number, Vector[]>();
    let named = false;
    for (const piece of merged.recolored ?? []) {
      const { above, to } = entries[parseInt(piece.fill.slice(1), 16)];
      if (!to) continue;
      piece.id = named ? id() : brush.id;
      named = true;
      piece.fill = to.fill;
      piece.stroke = brush.stroke;
      if (to.opacity === undefined) delete piece.opacity; else piece.opacity = to.opacity;
      if (brush.groups?.length) piece.groups = [...brush.groups]; else delete piece.groups;
      if (merge) piece.drawingMode = 'merge';
      else if (brush.drawingMode) piece.drawingMode = brush.drawingMode;
      else delete piece.drawingMode;
      if (above < 0) bottom.push(piece);
      else if (over.has(above)) over.get(above)!.push(piece);
      else over.set(above, [piece]);
    }
    return { bottom, placements: [...over].sort((a, b) => a[0] - b[0]).map(([above, pieces]) => ({ above, pieces })) };
  } catch {
    return;
  }
}
