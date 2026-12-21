import { type BezierNode, type Point, type Vector } from '@splash/document';
import { validateLiveGraphicData } from '../../document/src/live-motion';
import { mapPoint, matrix } from './affine';
import { overlaps, type Bounds } from './bounds-index';
import { CURVE_FIT_WORK_LIMIT, fitPolyline, splitCubic, type Cubic } from './curve-fit';
import { crossesHorizontalRay } from './drawing';
import { preparePathSimplification } from './path-edit';
import { certifyRoundBrushFootprint } from './round-brush-fit';

const bounds = (points: Point[]): Bounds => ({
  left: Math.min(...points.map(point=>point.x)), right: Math.max(...points.map(point=>point.x)),
  top: Math.min(...points.map(point=>point.y)), bottom: Math.max(...points.map(point=>point.y)),
});

/** Prepare a detached fit for a straight sweep with exact triangular lobes.
 * Keep each lobe and all edges near its attachment at their original coordinates.
 * A long pen stroke drawn zoomed out can come back from the sweep with more than one. */
export function prepareBrushContactFit(source: Vector, tolerance: number): Vector | undefined {
  if (!Number.isFinite(tolerance) || tolerance <= .025 || tolerance > 100) return;
  try {
    validateLiveGraphicData(source);
    if (source.kind !== 'polygon' || !source.closed || source.fillRule !== 'evenodd' ||
        source.fillEnabled === false || source.strokeWidth || source.rotation || source.transform ||
        source.contours?.length !== 1) return;
    const ring = source.contours[0];
    if (ring.length < 7 || ring.length > CURVE_FIT_WORK_LIMIT || ring.some(point=>point.in || point.out)) return;
    // Each contact is one vertex visited twice, three points apart: the walk leaves
    // it around a triangle and comes back. Anything else is not this shape.
    const seen = new Map<string, number>();
    const contacts: number[] = [];
    for (const [index, point] of ring.entries()) {
      const key = `${point.x},${point.y}`, previous = seen.get(key);
      if (previous === undefined) seen.set(key,index);
      else {
        if (index - previous !== 3 || (contacts.length && previous <= contacts.at(-1)! + 3)) return;
        contacts.push(previous);
      }
    }
    if (!contacts.length) return;
    const lobes = contacts.map(contact => ring.slice(contact,contact+3));
    // The outer walk starts where the first lobe returns, as with a single lobe,
    // and passes each later contact vertex once.
    const dropped = new Set(contacts.flatMap((contact,k) => k ? [contact+1,contact+2,contact+3] : [contact,contact+1,contact+2]));
    const main = [...ring.slice(contacts[0]+3),...ring.slice(0,contacts[0]+3)]
      .filter((_,i) => !dropped.has((contacts[0]+3+i) % ring.length));
    const basis = matrix(source), world = (point:Point)=>mapPoint(basis,point);
    const corners = lobes.map(lobe => lobe.map(world));
    if (corners.some(([a,b,c]) => {
      const area = (b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
      return !Number.isFinite(area) || area === 0;
    })) return;
    const protectedBoxes = corners.map(points => bounds(points));
    const margin = Math.max(1,...corners.flat().flatMap(({x,y}) => [Math.abs(x),Math.abs(y)]))*Number.EPSILON*64;
    const original = main.map(world);
    // Keep every difference product in the ray test finite.
    const safeRayPoint = ({x,y}:Point) => Number.isFinite(16*x*x+16*y*y);
    if (!corners.flat().every(safeRayPoint) || !original.every(safeRayPoint)) return;
    const near = (box: Bounds, room: number) => protectedBoxes.some(other => overlaps(box,other,room));
    // Every run of edges clear of all lobes is fitted on its own; edges near a lobe stay exact.
    const runs: { start: number; end: number }[] = [];
    let run = 0;
    for (let i=0;i<original.length;i++) {
      if (near(bounds([original[i],original[(i+1)%original.length]]),margin+tolerance)) run=0;
      else run++;
      const last = i === original.length-1 || near(bounds([original[i+1],original[(i+2)%original.length]]),margin+tolerance);
      if (run >= 2 && last) runs.push({ start: i-run+1, end: i+1 });
    }
    // A cubic and a chord inside the same convex hull have equal ray parity
    // at any point outside that hull. Compare the original and fitted spans
    // at one witness per lobe since both spans avoid every lobe box.
    const witnesses = corners.map(([a,b,c]) => ({x:a.x+((b.x-a.x)+(c.x-a.x))/3,y:a.y+((b.y-a.y)+(c.y-a.y))/3}));
    let hullWork = 0;
    const fitted: { start: number; end: number; nodes: BezierNode[] }[] = [];
    for (const { start, end } of runs) {
      if (start === 0 || end >= main.length) continue;
      const span = main.slice(start,end+1);
      const reduced = preparePathSimplification(span,basis)(tolerance/2);
      const fit = fitPolyline(reduced,tolerance/2,false,tolerance/2,{workLimit:CURVE_FIT_WORK_LIMIT});
      if (fit.nodes.length >= span.length) continue;
      const parity = witnesses.map(() => false);
      const clear = (curve: Cubic, depth: number): boolean => {
        if (++hullWork > CURVE_FIT_WORK_LIMIT || !curve.every(safeRayPoint)) return false;
        if (near(bounds(curve),margin)) {
          return depth < 12 && splitCubic(curve,.5).every(half=>clear(half,depth+1));
        }
        witnesses.forEach((witness,k) => { parity[k] = parity[k] !== crossesHorizontalRay(curve[0],curve[3],witness); });
        return true;
      };
      if (fit.curves.some(([a,b,c,d])=>!clear([world(a),world(b),world(c),world(d)],0))) return;
      for (let i=start;i<end;i++)
        witnesses.forEach((witness,k) => { parity[k] = parity[k] !== crossesHorizontalRay(original[i],original[i+1],witness); });
      if (parity.some(Boolean)) return;
      fitted.push({ start, end, nodes: fit.nodes });
    }
    if (!fitted.length) return;

    const adjusted: BezierNode[] = [];
    let next = 0;
    for (const { start, end, nodes } of fitted) {
      adjusted.push(...main.slice(next,start), ...nodes);
      next = end+1;
    }
    adjusted.push(...main.slice(next));
    if (!certifyRoundBrushFootprint({...source,contours:[main]},
      {...source,contours:[adjusted]},tolerance)) return;
    // Separate the closed walks at their exact shared vertices. Their
    // even-odd coverage is the same as the original walk. Downstream cutters
    // can certify touching rings through their existing distinct-ring proof.
    const result = structuredClone({...source,contours:[adjusted,...lobes]});
    validateLiveGraphicData(result);
    return result;
  } catch {
    return;
  }
}
