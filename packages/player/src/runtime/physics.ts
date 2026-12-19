import { core, guard } from './core';
import type { DisplayObject } from './display';
import { clamp } from './geom';
import type { Tilemap } from './tilemap';

export interface BodyOptions {
  /** Falls, moves and is stopped by solid bodies. A 'static' body is the ground; a 'moving' one is a lift: it moves others and nothing stops it. */
  type?: 'dynamic' | 'static' | 'moving';
  /** Collision box from the object's registration point. The object's present bounds by default. */
  box?: { x: number; y: number; width: number; height: number };
  /** 0 stops on impact, 1 bounces back at full speed. */
  bounce?: number;
  /** Speed lost per second when sliding on the ground, in pixels per second. */
  friction?: number;
  /** Multiplies the world's gravity: 0 floats. */
  gravity?: number;
  maxSpeedX?: number;
  maxSpeedY?: number;
  /** Solid only from above: platforms to jump through. */
  oneWay?: boolean;
  /** Reports touches but stops nothing: coins, doors, triggers. A static one doesn't report static bodies. */
  sensor?: boolean;
  /** Only bodies of these groups meet this one. */
  group?: string;
  hits?: string[];
}
/** What moves an object in a `Physics` world. Speeds are in pixels per second. */
export class Body {
  vx = 0;
  vy = 0;
  ax = 0;
  ay = 0;
  type: 'dynamic' | 'static' | 'moving';
  bounce: number;
  friction: number;
  gravity: number;
  maxSpeedX: number;
  maxSpeedY: number;
  oneWay: boolean;
  sensor: boolean;
  group: string;
  hits: string[] | null;
  /** Standing on something. */
  onGround = false;
  onCeiling = false;
  onWallLeft = false;
  onWallRight = false;
  /** Yours to use. */
  data: any;
  /** The collision box from the object's registration point. */
  box: { x: number; y: number; width: number; height: number };
  /** Called for every body this one touches, once when it begins. */
  onHit: ((other: Body) => void) | null = null;
  /** Its object has been in a container, so being out of one means it is gone. @internal */
  _placed = false;
  /** @internal */ _touching = new Set<Body>();
  /** @internal */ _ground: Body | null = null;
  /** @internal */ _dx = 0;
  /** @internal */ _dy = 0;
  /** @internal */
  constructor(readonly target: DisplayObject, options: BodyOptions) {
    const b = options.box ? null : target.getBounds(target.parent ?? undefined);
    this.box = options.box ?? { x: b!.x - target.x, y: b!.y - target.y, width: b!.width, height: b!.height };
    this.type = options.type ?? 'dynamic';
    this.bounce = options.bounce ?? 0;
    this.friction = options.friction ?? 0;
    this.gravity = options.gravity ?? 1;
    this.maxSpeedX = options.maxSpeedX ?? Infinity;
    this.maxSpeedY = options.maxSpeedY ?? Infinity;
    this.oneWay = !!options.oneWay;
    this.sensor = !!options.sensor;
    this.group = options.group ?? '';
    this.hits = options.hits ?? null;
  }
  get left(): number { return this.target.x + this.box.x; }
  get top(): number { return this.target.y + this.box.y; }
  get right(): number { return this.left + this.box.width; }
  get bottom(): number { return this.top + this.box.height; }
  get touching(): Body[] { return [...this._touching]; }
}
type Solid = { left: number; top: number; right: number; bottom: number; oneWay: boolean; bounce: number; friction: number; body: Body | null };
const CELL = 128;

/**
 * Simple game physics with upright boxes: gravity, jumping, walls, platforms and triggers.
 * All objects must be in the same container.
 * `const physics = new Physics({ gravity: 1200 }); const body = physics.add(hero); body.vy = -500;`
 */
export class Physics {
  gravityX: number;
  gravityY: number;
  /** Freeze the world. */
  paused = false;
  readonly bodies: Set<Body> = new Set();
  private maps = new Set<Tilemap>();
  private of = new Map<DisplayObject, Body>();
  private grid = new Map<number, Body[]>();
  private left = 0;
  constructor(options: { gravity?: number; gravityX?: number } = {}) {
    this.gravityY = options.gravity ?? 0;
    this.gravityX = options.gravityX ?? 0;
    worlds.add(this);
  }
  /** Give an object a body. The body leaves the world when the object is removed from its container. */
  add(target: DisplayObject, options: BodyOptions = {}): Body {
    const body = new Body(target, options);
    this.bodies.add(body);
    this.of.set(target, body);
    return body;
  }
  /** Ground, walls and platforms. */
  addStatic(target: DisplayObject, options: BodyOptions = {}): Body {
    return this.add(target, { ...options, type: 'static' });
  }
  /** The solid tiles of a map. */
  addTilemap(map: Tilemap): void { this.maps.add(map); }
  bodyOf(target: DisplayObject): Body | null { return this.of.get(target) ?? null; }
  remove(target: DisplayObject | Body): void {
    const body = target instanceof Body ? target : this.of.get(target);
    if (!body) return;
    this.bodies.delete(body);
    this.of.delete(body.target);
    for (const other of body._touching) other._touching.delete(body);
  }
  destroy(): void {
    worlds.delete(this);
    this.bodies.clear();
    this.of.clear();
  }
  /** Bodies whose box covers a point. */
  at(x: number, y: number): Body[] {
    return [...this.bodies].filter((b) => x >= b.left && x <= b.right && y >= b.top && y <= b.bottom);
  }
  /** Move on by some seconds. Runs by itself after every update. */
  step(delta: number): void {
    if (this.paused) return;
    // Always in steps of the same length, so a jump is equally high on every screen.
    this.left = Math.min(this.left + delta, 0.1);
    for (const body of this.bodies) {
      if (body.target.parent) body._placed = true;
      else if (body._placed) this.remove(body);
    }
    const slice = 1 / 120;
    if (this.left < slice - 1e-9) return;
    this.sort();
    // Anything hit on the way counts for the whole step, or scripts would miss it.
    for (const b of this.bodies) b.onCeiling = b.onWallLeft = b.onWallRight = false;
    for (; this.left >= slice - 1e-9; this.left -= slice) this.move(slice);
    this.meet();
  }
  private sort(): void {
    this.grid.clear();
    for (const body of this.bodies)
      this.cells(body.left - 8, body.top - 8, body.right + 8, body.bottom + 8, (key) => {
        const cell = this.grid.get(key);
        if (cell) cell.push(body);
        else this.grid.set(key, [body]);
      });
  }
  private cells(left: number, top: number, right: number, bottom: number, visit: (key: number) => void): void {
    for (let y = Math.floor(top / CELL); y <= Math.floor(bottom / CELL); y++)
      for (let x = Math.floor(left / CELL); x <= Math.floor(right / CELL); x++) visit(y * 65536 + x);
  }
  private near(left: number, top: number, right: number, bottom: number): Set<Body> {
    const found = new Set<Body>();
    this.cells(left, top, right, bottom, (key) => this.grid.get(key)?.forEach((b) => found.add(b)));
    return found;
  }
  private meets(a: Body, b: Body): boolean {
    return a !== b && (!a.hits || a.hits.includes(b.group)) && (!b.hits || b.hits.includes(a.group));
  }
  private move(t: number): void {
    for (const b of this.bodies) if (b.type === 'moving') {
      b._dx = b.vx * t;
      b._dy = b.vy * t;
      b.target.x += b._dx;
      b.target.y += b._dy;
    }
    for (const b of this.bodies) {
      if (b.type !== 'dynamic') continue;
      // Friction before this step's own push.
      if (b.friction && b.onGround && !b.ax) b.vx -= clamp(b.vx, -b.friction * t, b.friction * t);
      b.vx = clamp(b.vx + (this.gravityX * b.gravity + b.ax) * t, -b.maxSpeedX, b.maxSpeedX);
      b.vy = clamp(b.vy + (this.gravityY * b.gravity + b.ay) * t, -b.maxSpeedY, b.maxSpeedY);
      const lift = b._ground?.type === 'moving' ? b._ground : null;
      b.onGround = false;
      b._ground = null;
      this.slide(b, b.vx * t + (lift?._dx ?? 0), true);
      this.slide(b, b.vy * t + (lift ? Math.max(0, lift._dy) : 0), false);
    }
  }
  /** Move along one axis up to the first solid edge. */
  private slide(b: Body, distance: number, across: boolean): void {
    const { target } = b;
    const l = b.left + (across ? Math.min(0, distance) : 0), r = b.right + (across ? Math.max(0, distance) : 0);
    const u = b.top + (across ? 0 : Math.min(0, distance)), d = b.bottom + (across ? 0 : Math.max(0, distance));
    const skin = 0.01;
    let solid: Solid | undefined, to = across ? target.x + distance : target.y + distance;
    if (!b.sensor) for (const s of this.solids(b, l, u, r, d)) {
      // A lift that moved into this body along the other axis is dealt with along that axis.
      const px = skin + (across ? 0 : Math.abs(s.body?._dx ?? 0)), py = skin + (across ? Math.abs(s.body?._dy ?? 0) : 0);
      if (s.right <= l + px || s.left >= r - px || s.bottom <= u + py || s.top >= d - py) continue;
      if (s.oneWay && (across || distance <= 0 || b.bottom > s.top + skin + Math.max(0, s.body?._dy ?? 0) + 1)) continue;
      // Pushed into something already: leave by the nearer side.
      const forward = distance > 0 || (distance === 0 && (across ? b.left + b.right < s.left + s.right : b.top + b.bottom < s.top + s.bottom));
      const edge = across ? (forward ? s.left - b.box.width - b.box.x : s.right - b.box.x) : forward ? s.top - b.box.height - b.box.y : s.bottom - b.box.y;
      if (!solid || (forward ? edge < to : edge > to)) {
        to = edge;
        solid = s;
      }
    }
    if (across) {
      if (to !== target.x) target.x = to;
    } else if (to !== target.y) target.y = to;
    if (!solid) return;
    const bounce = Math.max(b.bounce, solid.bounce);
    if (across) {
      if (distance > 0) b.onWallRight = true;
      else b.onWallLeft = true;
      b.vx = Math.abs(b.vx * bounce) < 5 ? 0 : -b.vx * bounce;
    } else {
      if (distance >= 0) {
        b.onGround = true;
        b._ground = solid.body;
      } else b.onCeiling = true;
      // Slow bounces end, or things would tremble on the ground.
      b.vy = Math.abs(b.vy * bounce) < 30 ? 0 : -b.vy * bounce;
    }
  }
  private *solids(b: Body, l: number, t: number, r: number, d: number): Generator<Solid> {
    for (const o of this.near(l, t, r, d))
      if (o.type !== 'dynamic' && !o.sensor && this.meets(b, o))
        yield { left: o.left, top: o.top, right: o.right, bottom: o.bottom, oneWay: o.oneWay, bounce: o.bounce, friction: o.friction, body: o };
    for (const map of this.maps) for (const s of map._solids(l, t, r, d)) yield { ...s, bounce: 0, friction: 0, body: null };
  }
  /** Tell bodies what they touch now. */
  private meet(): void {
    this.sort();
    const began: [Body, Body][] = [];
    for (const a of this.bodies) {
      if (a.type !== 'dynamic' && !a.sensor) continue;
      const now = new Set<Body>(), e = 0.6;
      for (const b of this.near(a.left - e, a.top - e, a.right + e, a.bottom + e)) {
        // Things that stay where they are don't meet: a coin may touch the ground it lies on.
        if ((a.type === 'static' && b.type === 'static') || !this.meets(a, b) || a.left - e > b.right || b.left > a.right + e || a.top - e > b.bottom || b.top > a.bottom + e) continue;
        now.add(b);
        if (!a._touching.has(b)) began.push([a, b]);
      }
      for (const b of a._touching) if (!now.has(b) && b.type === 'static' && !b.sensor) b._touching.delete(a);
      a._touching = now;
    }
    const told = new Set<string>(), ids = new Map([...this.bodies].map((b, i) => [b, i]));
    for (const [a, b] of began) {
      const i = ids.get(a)!, j = ids.get(b)!, key = i < j ? `${i},${j}` : `${j},${i}`;
      if (told.has(key)) continue;
      told.add(key);
      // Either may have left because of an earlier touch.
      if (a.onHit && this.bodies.has(a) && this.bodies.has(b)) guard(a.onHit, a, b);
      if (b.onHit && this.bodies.has(a) && this.bodies.has(b)) guard(b.onHit, b, a);
      if (b.type === 'static' && !b.sensor) b._touching.add(a);
    }
  }
}
const worlds = new Set<Physics>();
core.hooks.update.push((delta) => {
  for (const world of worlds) world.step(delta);
});
core.hooks.reset.push(() => worlds.clear());
