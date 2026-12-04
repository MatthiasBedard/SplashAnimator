export type Vertex = [number, number];
export type CollisionShape = Vertex[][];
export type CollisionLibrary = {
  id: string;
  keys: { frame: number; shapes: CollisionShape[] }[];
}[];
export interface CollisionBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}
interface Region {
  shapes: CollisionShape[];
  bounds: CollisionBounds;
}

// Embedded in the isolated script engine. Vertices are in stage coordinates after projection.
export function createCollisionQueries(library: CollisionLibrary) {
  const definitions = new Map(library.map((entry) => [entry.id, entry.keys]));
  function project(
    id: string,
    frame: number,
    fallback: CollisionShape,
    transform: (p: Vertex) => Vertex,
  ): Region {
    const keys = definitions.get(id);
    let shapes = [fallback];
    if (keys) {
      let lo = 0,
        hi = keys.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (keys[mid].frame <= frame) lo = mid + 1;
        else hi = mid;
      }
      shapes = keys[lo - 1]?.shapes ?? [];
    }
    let left = Infinity,
      top = Infinity,
      right = -Infinity,
      bottom = -Infinity;
    const placed = shapes.map((shape) =>
      shape.map((ring) =>
        ring.map((point) => {
          const p = transform(point);
          left = Math.min(left, p[0]);
          top = Math.min(top, p[1]);
          right = Math.max(right, p[0]);
          bottom = Math.max(bottom, p[1]);
          return p;
        }),
      ),
    );
    const bounds =
      right >= left
        ? { x: left, y: top, width: right - left, height: bottom - top }
        : { x: 0, y: 0, width: 0, height: 0 };
    return { shapes: placed, bounds };
  }
  const cross = (a: Vertex, b: Vertex, p: Vertex) =>
    (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
  const on = (a: Vertex, b: Vertex, p: Vertex) =>
    Math.abs(cross(a, b, p)) < 1e-9 &&
    p[0] >= Math.min(a[0], b[0]) &&
    p[0] <= Math.max(a[0], b[0]) &&
    p[1] >= Math.min(a[1], b[1]) &&
    p[1] <= Math.max(a[1], b[1]);
  function inside(shape: CollisionShape, p: Vertex) {
    let inside = false;
    for (const ring of shape)
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const a = ring[j],
          b = ring[i];
        if (on(a, b, p)) return true;
        if (
          a[1] > p[1] !== b[1] > p[1] &&
          p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]
        )
          inside = !inside;
      }
    return inside;
  }
  function crosses(a: Vertex, b: Vertex, c: Vertex, d: Vertex) {
    return (
      (cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0) ||
      on(a, b, c) ||
      on(a, b, d) ||
      on(c, d, a) ||
      on(c, d, b)
    );
  }
  function intersect(a: CollisionShape, b: CollisionShape) {
    if (inside(a, b[0][0]) || inside(b, a[0][0])) return true;
    for (const r of a)
      for (const s of b)
        for (let i = 0, j = r.length - 1; i < r.length; j = i++)
          for (let k = 0, l = s.length - 1; k < s.length; l = k++)
            if (crosses(r[j], r[i], s[l], s[k])) return true;
    return false;
  }
  return {
    project,
    point(region: Region, x: number, y: number) {
      const b = region.bounds;
      return (
        b.width > 0 &&
        b.height > 0 &&
        x >= b.x &&
        x <= b.x + b.width &&
        y >= b.y &&
        y <= b.y + b.height &&
        region.shapes.some((s) => inside(s, [x, y]))
      );
    },
    overlap(a: Region, b: Region) {
      const p = a.bounds,
        q = b.bounds;
      return (
        p.width > 0 &&
        p.height > 0 &&
        q.width > 0 &&
        q.height > 0 &&
        p.x <= q.x + q.width &&
        q.x <= p.x + p.width &&
        p.y <= q.y + q.height &&
        q.y <= p.y + p.height &&
        a.shapes.some((s) => b.shapes.some((t) => intersect(s, t)))
      );
    },
  };
}
