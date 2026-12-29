import type { Box, FilterData, Mat } from '../movie';
import { core, guard } from './core';
import { broadcasts, Event, EventDispatcher } from './events';
import { clamp, ColorTransform, Matrix, Point, RAD, Rectangle, toRgb, type Color } from './geom';

/**
 * Something a renderer draws from paint commands: it asks for a picture at the size it needs
 * and keeps it until `version` changes.
 * @internal
 */
export interface Picture {
  /** The painted area in local pixels. */
  box: Box;
  version: number;
  /** Paint in local coordinates; the context is already scaled. */
  paint(ctx: CanvasRenderingContext2D, scale: number): void;
  /** Set when the picture is one opaque rectangle of one color: it needs no texture. */
  solid?: number;
  /** Renderer's own data. */
  cache?: any;
}
/** Pixels that keep their size, such as a bitmap. @internal */
export interface ImageSource {
  width: number;
  height: number;
  version: number;
  source: TexImageSource | Uint8ClampedArray;
  smoothing?: boolean;
  cache?: any;
}
/** What display objects draw themselves with. The transform and colors are already set. @internal */
export interface View {
  picture(picture: Picture): void;
  image(image: ImageSource, sx: number, sy: number, sw: number, sh: number, x: number, y: number, w: number, h: number): void;
  rect(x: number, y: number, w: number, h: number, rgb: number, alpha: number): void;
  child(node: DisplayObject): void;
  /** Draw something only where the mask objects are. `paint` draws the masks when they are not drawn plainly. */
  masked(content: () => void, mask: DisplayObject[], paint?: () => void): void;
  /** Move the drawing origin, for particles and tiles: call `restore` after. */
  save(a: number, b: number, c: number, d: number, x: number, y: number, alpha: number, tint?: number): void;
  restore(): void;
}

/** Objects whose class has `onUpdate` and the like, while they are on the stage. @internal */
export const live = {
  onUpdate: new Set<DisplayObject>(),
  onEnterFrame: new Set<DisplayObject>(),
  onExitFrame: new Set<DisplayObject>(),
};
const liveHooks = Object.keys(live) as (keyof typeof live)[];

const IDENTITY: Mat = [1, 0, 0, 1, 0, 0];
/** a then b applied outside: out = a * b. @internal */
export function mul(a: Readonly<Mat>, b: Readonly<Mat>): Mat {
  return [
    a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}
/** @internal */
export function invert(m: Readonly<Mat>): Mat {
  const [a, b, c, d, x, y] = m, det = a * d - b * c;
  if (!det) return [0, 0, 0, 0, NaN, NaN];
  return [d / det, -b / det, -c / det, a / det, (c * y - d * x) / det, (b * x - a * y) / det];
}
/** Grow a box by the corners of another one seen through a matrix. @internal */
export function growBox(into: Box, box: Readonly<Box>, m: Readonly<Mat>): void {
  for (let i = 0; i < 4; i++) {
    const x = box[i & 1 ? 2 : 0], y = box[i & 2 ? 3 : 1];
    const px = m[0] * x + m[2] * y + m[4], py = m[1] * x + m[3] * y + m[5];
    if (px < into[0]) into[0] = px;
    if (py < into[1]) into[1] = py;
    if (px > into[2]) into[2] = px;
    if (py > into[3]) into[3] = py;
  }
}
/** @internal */
export const emptyBox = (): Box => [Infinity, Infinity, -Infinity, -Infinity];

let names = 0;

/** How an object's colors mix with what is behind it. */
export type BlendMode =
  | 'normal' | 'layer' | 'multiply' | 'screen' | 'add' | 'lighten' | 'darken' | 'difference' | 'subtract' | 'invert' | 'alpha'
  | 'erase' | 'overlay' | 'hard-light' | 'soft-light' | 'color-burn' | 'linear-burn' | 'darker-color' | 'color-dodge' | 'linear-dodge'
  | 'lighter-color' | 'vivid-light' | 'linear-light' | 'pin-light' | 'hard-mix' | 'exclusion' | 'divide' | 'hue' | 'saturation' | 'color' | 'luminosity';
export const BlendMode = {
  NORMAL: 'normal', LAYER: 'layer', MULTIPLY: 'multiply', SCREEN: 'screen', ADD: 'add', LIGHTEN: 'lighten', DARKEN: 'darken',
  DIFFERENCE: 'difference', SUBTRACT: 'subtract', INVERT: 'invert', ALPHA: 'alpha', ERASE: 'erase', OVERLAY: 'overlay',
  HARDLIGHT: 'hard-light', SOFTLIGHT: 'soft-light',
} as const;

/** Base of every filter. */
export interface BitmapFilter {
  /** @internal */
  _data(): FilterData;
  clone(): BitmapFilter;
}

/** Everything that can be shown on the stage. */
export class DisplayObject extends EventDispatcher {
  /** Instance name. */
  name = '';
  /** The container this object is in. */
  parent: any = null;
  /** @internal */ _x = 0;
  /** @internal */ _y = 0;
  /** @internal */ _sx = 1;
  /** @internal */ _sy = 1;
  /** Angles of the two axes in radians; they differ when the object is skewed. @internal */
  _rx = 0;
  /** @internal */ _ry = 0;
  /** @internal */ _m: Mat = [1, 0, 0, 1, 0, 0];
  /** @internal */ _stale = false;
  /** @internal */ _alpha = 1;
  /** @internal */ _visible = true;
  /** Color multipliers and offsets (0–1), or nothing. @internal */
  _ct: number[] | null = null;
  /** @internal */ _blend = '';
  /** @internal */ _fx: FilterData[] | null = null;
  /** @internal */ _filterObjects: BitmapFilter[] | null = null;
  /** @internal */ _mask: DisplayObject | null = null;
  /** The object this one masks; a mask isn't drawn itself. @internal */
  _masks: DisplayObject | null = null;
  /** @internal */ _cached = false;
  /** Picture number of the last change to what this object shows. @internal */
  _changed = 0;
  /** @internal */ _onStage = false;
  /** What the scene's camera does to this child of the scene. @internal */
  _lens: Mat | null = null;
  /** Timeline layer and place on it; -1 for objects added by scripts. @internal */
  _layer = -1;
  /** Which of the layer's instances this is. @internal */
  _track = -1;
  /** Set by scripts: 1 transform, 2 alpha, 4 color, 8 blend, 16 filters. The timeline leaves those alone. @internal */
  _own = 0;
  /** @internal */ _drag: ((x: number, y: number) => void) | null = null;
  /** Renderer's own data. @internal */
  _gpu: any;

  /** Called when the object comes onto the stage. Define it in your class. */
  onAdded?(): void;
  /** Called when the object leaves the stage. */
  onRemoved?(): void;
  /** Called once per screen refresh while on the stage. `delta` is in seconds. */
  onUpdate?(delta: number): void;
  /** Called once per timeline frame while on the stage, before the frame's scripts. */
  onEnterFrame?(): void;
  /** Called once per timeline frame, after the frame's scripts. */
  onExitFrame?(): void;

  get x(): number { return this._x; }
  set x(v: number) {
    this._own |= 1;
    if (v === this._x) return;
    this._x = v;
    this._m[4] = v;
    this._move();
  }
  get y(): number { return this._y; }
  set y(v: number) {
    this._own |= 1;
    if (v === this._y) return;
    this._y = v;
    this._m[5] = v;
    this._move();
  }
  /** Horizontal size: 1 is 100%, negative mirrors. */
  get scaleX(): number { return this._sx; }
  set scaleX(v: number) { this._sx = v; this._bend(); }
  get scaleY(): number { return this._sy; }
  set scaleY(v: number) { this._sy = v; this._bend(); }
  /** Degrees, clockwise, from -180 to 180. */
  get rotation(): number { return this._rx / RAD; }
  set rotation(v: number) {
    const turn = ((((v + 180) % 360) + 360) % 360 - 180) * RAD;
    this._ry += turn - this._rx;
    this._rx = turn;
    this._bend();
  }
  /** Slant of the vertical axis in degrees. */
  get skewX(): number { return (this._rx - this._ry) / RAD; }
  set skewX(v: number) { this._ry = this._rx - v * RAD; this._bend(); }
  /** 0 is invisible, 1 is solid. */
  get alpha(): number { return this._alpha; }
  set alpha(v: number) {
    this._own |= 2;
    v = clamp(+v || 0, 0, 1);
    if (v === this._alpha) return;
    this._alpha = v;
    this._move();
  }
  get visible(): boolean { return this._visible; }
  set visible(v: boolean) {
    if (v === this._visible) return;
    this._visible = !!v;
    this._move();
  }
  /** Width on its parent, in pixels. Setting it scales the object. */
  get width(): number { const b = this._boxIn(this._matrix()); return b ? b[2] - b[0] : 0; }
  set width(v: number) {
    const w = this.width;
    if (w) this.scaleX = (this._sx * v) / w;
    else if (v) { this._sx = 1; this._bend(); const now = this.width; if (now) this.scaleX = v / now; }
  }
  get height(): number { const b = this._boxIn(this._matrix()); return b ? b[3] - b[1] : 0; }
  set height(v: number) {
    const h = this.height;
    if (h) this.scaleY = (this._sy * v) / h;
    else if (v) { this._sy = 1; this._bend(); const now = this.height; if (now) this.scaleY = v / now; }
  }
  /** Set both scales at once. */
  setScale(x: number, y = x): this {
    this._sx = x;
    this._sy = y;
    this._bend();
    return this;
  }
  /** Set the position at once. */
  moveTo(x: number, y: number): this {
    this.x = x;
    this.y = y;
    return this;
  }
  /** The stage while this object is on it, otherwise null. */
  get stage(): any { return this._onStage ? core.stage : null; }
  /** The main timeline of the scene. */
  get root(): any { return core.stage?.scene ?? null; }
  /** Mouse position in this object's coordinates. */
  get mouseX(): number { return this._toLocal(core.stage.pointerX, core.stage.pointerY).x; }
  get mouseY(): number { return this._toLocal(core.stage.pointerX, core.stage.pointerY).y; }

  /** The object's transform as a matrix. */
  get matrix(): Matrix { return new Matrix(...this._matrix()); }
  set matrix(m: Matrix) {
    this._own |= 1;
    this._setMatrix([m.a, m.b, m.c, m.d, m.tx, m.ty]);
  }
  get colorTransform(): ColorTransform {
    const c = this._ct;
    return c ? new ColorTransform(c[0], c[1], c[2], this._alpha, c[4] * 255, c[5] * 255, c[6] * 255)
      : new ColorTransform(1, 1, 1, this._alpha);
  }
  set colorTransform(c: ColorTransform) {
    this._own |= 4 | 2;
    this._alpha = clamp(c.alphaMultiplier + c.alphaOffset / 255, 0, 1);
    this._setColor([c.redMultiplier, c.greenMultiplier, c.blueMultiplier, 1, c.redOffset / 255, c.greenOffset / 255, c.blueOffset / 255, 0]);
  }
  /** ActionScript's way to the matrix and color transform. */
  get transform(): { matrix: Matrix; colorTransform: ColorTransform } {
    const self = this;
    return {
      get matrix() { return self.matrix; },
      set matrix(m) { self.matrix = m; },
      get colorTransform() { return self.colorTransform; },
      set colorTransform(c) { self.colorTransform = c; },
    };
  }
  /** Mix the object's colors toward one color. Amount 0 removes the tint. */
  setTint(color: Color, amount = 1): this {
    this._own |= 4;
    this._tint(toRgb(color), clamp(amount, 0, 1));
    return this;
  }
  get blendMode(): BlendMode { return (this._blend || 'normal') as BlendMode; }
  set blendMode(v: BlendMode) {
    this._own |= 8;
    this._setBlend(v === 'normal' ? '' : v);
  }
  /** Filters, first to last. Assign a new list to change them. */
  get filters(): BitmapFilter[] {
    return this._filterObjects ?? (this._fx && core.filters ? (this._filterObjects = this._fx.map(core.filters)) : []);
  }
  set filters(list: BitmapFilter[] | null) {
    this._own |= 16;
    this._filterObjects = list?.length ? list.slice() : null;
    this._setFilters(list?.length ? list.map((f) => f._data()) : null);
  }
  /** Show this object only where another one is. The mask itself disappears. */
  get mask(): DisplayObject | null { return this._mask; }
  set mask(v: DisplayObject | null) {
    if (v === this._mask) return;
    if (this._mask) { this._mask._masks = null; this._mask._move(); }
    if (v) {
      if (v._masks) v._masks._mask = null;
      v._masks = this;
      v._move();
    }
    this._mask = v;
    this._move();
  }
  /** Keep the drawn object as one picture: faster for complex artwork that only moves. */
  get cacheAsBitmap(): boolean { return this._cached; }
  set cacheAsBitmap(v: boolean) { this._cached = !!v; this._move(); }

  /** Take the object off its parent. */
  remove(): void {
    this.parent?.removeChild(this);
  }
  /** Bring the object in front of its siblings. */
  bringToFront(): void {
    this.parent?.addChild(this);
  }
  sendToBack(): void {
    this.parent?.setChildIndex(this, 0);
  }
  /** Turn the object to face a point on its parent. */
  lookAt(x: number, y: number): void {
    this.rotation = Math.atan2(y - this._y, x - this._x) / RAD;
  }
  localToGlobal(p: { x: number; y: number }): Point {
    const m = this._world();
    return new Point(m[0] * p.x + m[2] * p.y + m[4], m[1] * p.x + m[3] * p.y + m[5]);
  }
  globalToLocal(p: { x: number; y: number }): Point {
    return this._toLocal(p.x, p.y);
  }
  /** The area the object covers in another object's coordinates (the stage's by default). */
  getBounds(target?: DisplayObject | null): Rectangle {
    let m: Mat = this._world();
    if (target && !target._isStage()) m = mul(invert(target._world()), m);
    const b = this._boxIn(m);
    return b ? new Rectangle(b[0], b[1], b[2] - b[0], b[3] - b[1]) : new Rectangle(m[4], m[5], 0, 0);
  }
  getRect(target?: DisplayObject | null): Rectangle {
    return this.getBounds(target);
  }
  /** Is a stage point inside the object? `shape` checks the artwork itself instead of its box. */
  hitTestPoint(x: number, y: number, shape = false): boolean {
    const b = this._boxIn(this._world());
    if (!b || x < b[0] || y < b[1] || x > b[2] || y > b[3]) return false;
    if (!shape) return true;
    const p = this._toLocal(x, y);
    return this._hit(p.x, p.y);
  }
  /**
   * Do two objects touch? Compares their boxes on the stage. With `shape`, compares their
   * collision layers (or the outlines of their drawings).
   */
  hitTestObject(other: DisplayObject, shape = false): boolean {
    const a = this._boxIn(this._world()), b = other._boxIn(other._world());
    if (!a || !b || a[0] > b[2] || b[0] > a[2] || a[1] > b[3] || b[1] > a[3]) return false;
    return !shape || !core.hooks.shapes || core.hooks.shapes(this, other);
  }
  toString(): string {
    return `[${this.constructor.name}${this.name ? ' ' + this.name : ''}]`;
  }

  /** @internal */ _isStage(): boolean { return false; }
  /** The local matrix, up to date. @internal */
  _matrix(): Mat {
    if (this._stale) {
      const m = this._m;
      this._stale = false;
      m[0] = Math.cos(this._rx) * this._sx;
      m[1] = Math.sin(this._rx) * this._sx;
      m[2] = -Math.sin(this._ry) * this._sy;
      m[3] = Math.cos(this._ry) * this._sy;
    }
    return this._m;
  }
  /** The local matrix as the camera sees it. @internal */
  _seen(): Mat {
    const m = this._matrix();
    return this._lens ? mul(this._lens, m) : m;
  }
  /** @internal */
  _setMatrix(m: Readonly<Mat>): void {
    const [a, b, c, d] = m, flip = a * d - b * c < 0, flipX = flip && a < 0;
    this._m = [a, b, c, d, m[4], m[5]];
    this._stale = false;
    this._x = m[4];
    this._y = m[5];
    this._sx = (flipX ? -1 : 1) * Math.hypot(a, b);
    this._sy = (flip && !flipX ? -1 : 1) * Math.hypot(c, d);
    this._rx = flipX ? Math.atan2(-b, -a) : Math.atan2(b, a);
    this._ry = flip && !flipX ? Math.atan2(c, -d) : Math.atan2(-c, d);
    this._move();
  }
  /** @internal */
  _world(): Mat {
    let m: Mat = this._seen().slice() as Mat;
    for (let p = this.parent; p && !p._isStage(); p = p.parent) m = mul(p._seen(), m);
    return m;
  }
  /** @internal */
  _toLocal(x: number, y: number): Point {
    const m = invert(this._world());
    return new Point(m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]);
  }
  /** @internal */
  _tint(rgb: number, amount: number): void {
    const keep = 1 - amount;
    this._setColor(amount ? [keep, keep, keep, 1, ((rgb >> 16) / 255) * amount, (((rgb >> 8) & 255) / 255) * amount, ((rgb & 255) / 255) * amount, 0] : null);
  }
  /** @internal */ _setColor(ct: number[] | null): void { this._ct = ct; this._move(); }
  /** @internal */ _setBlend(blend: string): void { this._blend = blend === 'add' ? 'linear-dodge' : blend; this._move(); }
  /** @internal */ _setFilters(fx: FilterData[] | null): void { this._fx = fx; this._gpu = undefined; this._move(); }
  /** The scale or angle changed. @internal */
  _bend(): void {
    this._own |= 1;
    this._stale = true;
    this._move();
  }
  /** This object looks the same but sits differently in its parent. @internal */
  _move(): void {
    if (this.parent) this.parent._touch();
  }
  /** What this object shows changed. @internal */
  _touch(): void {
    for (let n: DisplayObject | null = this; n && n._changed !== core.paint; n = n.parent) n._changed = core.paint;
  }
  /** The area covered, seen through a matrix, or undefined when there is nothing. @internal */
  _boxIn(m: Readonly<Mat>): Box | undefined {
    const box = emptyBox();
    this._grow(box, m);
    return box[0] <= box[2] ? box : undefined;
  }
  /** @internal */ _grow(_into: Box, _m: Readonly<Mat>): void {}
  /** Is a local point on the artwork? @internal */
  _hit(_x: number, _y: number): boolean { return false; }
  /** @internal */ _render(_view: View): void {}
  /** The object that receives the mouse at a local point. @internal */
  _pick(x: number, y: number): DisplayObject | null { return this._hit(x, y) ? this : null; }
  /** @internal */
  _dispatch(event: Event): void {
    const path: EventDispatcher[] = [];
    for (let p = this.parent; p; p = p.parent) path.push(p);
    for (let i = path.length - 1; i >= 0 && !event._stop; i--) path[i]._call(event, 1);
    if (!event._stop) this._call(event, 2);
    if (event.bubbles) for (let i = 0; i < path.length && !event._stop; i++) path[i]._call(event, 3);
  }
  /** @internal */ _hears(): boolean { return this._onStage; }
  /** @internal */
  _setStage(on: boolean): void {
    if (on === this._onStage) return;
    this._onStage = on;
    for (const type in broadcasts) if (this._events?.has(type)) broadcasts[type][on ? 'add' : 'delete'](this);
    for (const hook of liveHooks) if (this[hook]) live[hook][on ? 'add' : 'delete'](this);
    if (on) {
      if (this.onAdded) guard(this.onAdded, this);
    } else {
      if (this.onRemoved) guard(this.onRemoved, this);
    }
    if (this._events) this.dispatchEvent(new Event(on ? 'addedToStage' : 'removedFromStage'));
  }
}

/** A display object that takes mouse, touch and keyboard input. */
export class InteractiveObject extends DisplayObject {
  /** Receives mouse events. */
  mouseEnabled = true;
  /** Does the Tab key stop here? Left unset, buttons, objects in button mode and input text do. */
  tabEnabled: boolean | undefined = undefined;
  /** Place in the Tab order: numbered objects come first, lowest first. The others follow as they read, row by row. */
  tabIndex = -1;
  /** Set false to hide the ring the Tab key draws around this object. */
  focusRect: boolean | undefined = undefined;
  /** @internal */
  _pick(x: number, y: number): DisplayObject | null { return this.mouseEnabled && this._hit(x, y) ? this : null; }
}

/** Holds other display objects. Later children are drawn in front. */
export class DisplayObjectContainer extends InteractiveObject {
  /** When false, events go to this container instead of its children. */
  mouseChildren = true;
  /** When false, the Tab key skips everything inside. */
  tabChildren = true;
  /** @internal */ _children: DisplayObject[] = [];

  get numChildren(): number { return this._children.length; }
  /** The children, back to front. A copy: safe to loop over while adding and removing. */
  get children(): DisplayObject[] { return this._children.slice(); }
  /** Add a child in front, taking it from its old parent. Returns the child. */
  addChild<T extends DisplayObject>(child: T): T {
    return this.addChildAt(child, this._children.length - (child.parent === this ? 1 : 0));
  }
  addChildAt<T extends DisplayObject>(child: T, index: number): T {
    if (!(child instanceof DisplayObject)) throw TypeError('Only display objects can be added to the stage.');
    for (let p: DisplayObject | null = this; p; p = p.parent)
      if ((p as DisplayObject) === child) throw Error('An object cannot be added to itself or to one of its children.');
    if (index < 0 || index > this._children.length) throw RangeError(`There is no child position ${index}.`);
    if (child.parent === this) {
      this._children.splice(this._children.indexOf(child), 1);
      this._children.splice(index, 0, child);
      this._release(child);
      this._touch();
      return child;
    }
    child.parent?.removeChild(child);
    this._insert(child, index);
    return child;
  }
  removeChild<T extends DisplayObject>(child: T): T {
    const at = this._children.indexOf(child);
    if (at < 0) throw Error('The object to remove is not a child of this container.');
    this._release(child);
    this._take(at);
    return child;
  }
  removeChildAt(index: number): DisplayObject {
    return this.removeChild(this.getChildAt(index));
  }
  removeChildren(from = 0, to = Infinity): void {
    for (const child of this._children.slice(from, to)) this.removeChild(child);
  }
  getChildAt<T extends DisplayObject = any>(index: number): T {
    const child = this._children[index];
    if (!child) throw RangeError(`There is no child at position ${index}.`);
    return child as T;
  }
  /** Find a child by instance name. */
  getChildByName<T extends DisplayObject = any>(name: string): T | null {
    return (this._children.find((c) => c.name === name) as T) ?? null;
  }
  getChildIndex(child: DisplayObject): number {
    const at = this._children.indexOf(child);
    if (at < 0) throw Error('The object is not a child of this container.');
    return at;
  }
  setChildIndex(child: DisplayObject, index: number): void {
    this.getChildIndex(child);
    this.addChildAt(child, clamp(index, 0, this._children.length - 1));
  }
  swapChildren(a: DisplayObject, b: DisplayObject): void {
    const i = this.getChildIndex(a), j = this.getChildIndex(b);
    this._children[i] = b;
    this._children[j] = a;
    this._touch();
  }
  /** Draw children in order of a number, such as their y position for a top-down game. */
  sortChildren(by: (child: any) => number): void {
    const keys = new Map(this._children.map((c) => [c, by(c)]));
    this._children.sort((a, b) => keys.get(a)! - keys.get(b)!);
    this._touch();
  }
  /** Is the object this container or anywhere inside it? */
  contains(object: DisplayObject): boolean {
    for (let n: DisplayObject | null = object; n; n = n.parent) if ((n as DisplayObject) === this) return true;
    return false;
  }
  /** Every child, at any depth, of one class or one library symbol: `world.findAll(Enemy)`, `world.findAll('Coin')`. */
  findAll<K extends keyof LibraryItems>(name: K): LibraryItems[K][];
  findAll<T extends DisplayObject>(type: abstract new (...args: any[]) => T): T[];
  findAll<T = any>(name: string): T[];
  findAll(type: any): any[] {
    const found: any[] = [];
    let symbol: unknown;
    if (typeof type === 'string') {
      const link = core.movie!.links[type];
      if (link?.[0] !== 'symbol') throw Error(`The library has no symbol with the link name "${type}".`);
      symbol = core.movie!.symbols[link[1]];
    }
    for (const child of this._children) {
      if (symbol ? (child as { _symbol?: unknown })._symbol === symbol : child instanceof type) found.push(child);
      if (child instanceof DisplayObjectContainer) found.push(...child.findAll(type));
    }
    return found;
  }

  /** The timeline no longer looks after this child. @internal */
  _release(child: DisplayObject): void {
    child._layer = -1;
  }
  /** @internal */
  _insert(child: DisplayObject, index: number): void {
    child.parent = this;
    this._children.splice(index, 0, child);
    this._touch();
    if (child._events) child.dispatchEvent(new Event('added', true));
    if (this._onStage) child._setStage(true);
  }
  /** @internal */
  _take(index: number): void {
    const child = this._children[index];
    this._children.splice(index, 1);
    this._touch();
    if (child._events) child.dispatchEvent(new Event('removed', true));
    child.parent = null;
    child._lens = null;
    if (child._onStage) child._setStage(false);
  }
  /** @internal */
  _setStage(on: boolean): void {
    if (on === this._onStage) return;
    super._setStage(on);
    for (const child of this._children.slice()) if (child.parent === this) child._setStage(on);
  }
  /** @internal */
  _grow(into: Box, m: Readonly<Mat>): void {
    for (const child of this._children) if (!child._masks) child._grow(into, mul(m, child._seen()));
  }
  /** @internal */
  _hit(x: number, y: number): boolean {
    for (let i = this._children.length - 1; i >= 0; i--) {
      const child = this._children[i];
      if (!child._visible || child._masks) continue;
      const m = invert(child._seen());
      if (child._hit(m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5])) return true;
    }
    return false;
  }
  /** @internal */
  _pick(x: number, y: number): DisplayObject | null {
    for (let i = this._children.length - 1; i >= 0; i--) {
      const child = this._children[i];
      if (!child._visible || child._masks || !this._shows(child, x, y)) continue;
      const m = invert(child._seen());
      const found = child._pick(m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]);
      if (!found) continue;
      if (!(found instanceof InteractiveObject)) {
        if (this.mouseEnabled) return this;
        continue;
      }
      if (!this.mouseChildren) return this.mouseEnabled ? this : null;
      return found;
    }
    return null;
  }
  /** Is a point of this container inside the child's mask? @internal */
  _shows(child: DisplayObject, x: number, y: number): boolean {
    const mask = child._mask;
    if (!mask) return true;
    const p = this._world();
    return mask.hitTestPoint(p[0] * x + p[2] * y + p[4], p[1] * x + p[3] * y + p[5], true);
  }
  /** @internal */
  _render(view: View): void {
    const children = this._children;
    for (let i = 0; i < children.length; i++) view.child(children[i]);
  }
}

/** One drawing of the movie, shared by everything that shows it. @internal */
export class Drawing extends DisplayObject {
  constructor(public _art: Picture & { hit(x: number, y: number): boolean }) {
    super();
  }
  /** @internal */
  _show(art: Picture & { hit(x: number, y: number): boolean }): void {
    if (art === this._art) return;
    this._art = art;
    this._touch();
  }
  _grow(into: Box, m: Readonly<Mat>): void { growBox(into, this._art.box, m); }
  _hit(x: number, y: number): boolean { return this._art.hit(x, y); }
  _render(view: View): void { view.picture(this._art); }
}
/** @internal */
export { IDENTITY };
/** A name for objects made without one. @internal */
export const autoName = () => 'instance' + ++names;
core.hooks.reset.push(() => {
  for (const hook of liveHooks) live[hook].clear();
});
