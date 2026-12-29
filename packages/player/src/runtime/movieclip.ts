import type { FilterData, ItemData, LayerData, PlacedItem, SymbolData } from '../movie';
import { art, drawing } from './art';
import type { Armature } from './armature';
import { core, guard } from './core';
import { DisplayObject, Drawing, IDENTITY, type View } from './display';
import { toRgb } from './geom';
import { Sprite } from './sprite';

/** What a layer shows now. */
type Shown = { id: number; kind: number; item: ItemData; node: DisplayObject };
type Track = { key: number; shown: Shown[] };
/** Orders children by layer, with room for this many objects on each. */
const LAYER = 65536;

/** Clips with a timeline that runs by itself, while on the stage. @internal */
export const playing = new Set<MovieClip>();
const queue: [MovieClip, () => void][] = [];
let running = false;
/** Run the frame scripts that became due. @internal */
export function runScripts(): void {
  if (running) return;
  running = true;
  try {
    for (let next = queue.shift(); next; next = queue.shift()) guard(next[1], next[0]);
  } finally {
    running = false;
  }
}
const linked = new Map<object, number>();
/** The symbol a class draws, through the classes it extends. */
function symbolOf(type: object | null): number | undefined {
  for (let t = type; t && t !== MovieClip; t = Object.getPrototypeOf(t)) {
    const index = linked.get(t);
    if (index !== undefined) return index;
  }
}
/** @internal */
export function linkClass(type: new () => object, symbol: number): void {
  linked.set(type, symbol);
  core.classes[symbol] = type;
}
const plainClasses: { button?: new () => MovieClip } = {};
/** Buttons register here, so movies without them don't need the code. @internal */
export const symbolClasses = plainClasses;

/** Where the timeline puts the clip being made, so that its constructor can already use its place and name. */
let coming: PlacedItem | undefined;
/** Make an instance of a symbol, with its class when it has one. @internal */
export function makeSymbol(index: number, item?: PlacedItem): MovieClip {
  const symbol = core.movie!.symbols[index], type = core.classes[index];
  if (type) {
    try {
      coming = item;
      return new type() as MovieClip;
    } catch (error) {
      core.report(error);
    } finally {
      coming = undefined;
    }
  }
  const clip = new ((symbol.button && plainClasses.button) || MovieClip)();
  clip._init(index);
  return clip;
}

/** A symbol with its own timeline. Frame numbers start at 1, as on the timeline. */
export class MovieClip extends Sprite {
  /** @internal */ _symbol: SymbolData | undefined;
  /** @internal */ _index = -1;
  /** Zero-based frame. @internal */
  _frame = 0;
  /** @internal */ _playing = false;
  /** A graphic follows its parent's frames until a script takes over. @internal */
  _graphic: PlacedItem['g'] | null = null;
  /** @internal */ _tracks: Track[] = [];
  /** Armatures scripts have asked for, by layer. @internal */
  _rigs: Map<number, Armature> | undefined;
  /** @internal */ _code: Record<number, () => void> | undefined;
  /** The current frame's script waits for the clip to come onto the stage. @internal */
  _due = false;

  constructor() {
    super();
    const index = new.target === MovieClip ? undefined : symbolOf(new.target);
    if (index === undefined) return;
    const item = coming;
    coming = undefined;
    if (item?.m) this._setMatrix(item.m);
    if (item?.n) this.name = item.n;
    this._init(index);
  }
  get currentFrame(): number { return this._frame + 1; }
  get totalFrames(): number { return this._symbol?.frames ?? 1; }
  /** The label of this frame or the nearest one before it. */
  get currentLabel(): string | null {
    let name: string | null = null;
    for (const [frame, label] of this._symbol?.labels ?? []) if (frame <= this._frame) name = label;
    return name;
  }
  /** The label on exactly this frame. */
  get currentFrameLabel(): string | null {
    return this._symbol?.labels?.find(([frame]) => frame === this._frame)?.[1] ?? null;
  }
  get currentLabels(): { name: string; frame: number }[] {
    return (this._symbol?.labels ?? []).map(([frame, name]) => ({ name, frame: frame + 1 }));
  }
  get isPlaying(): boolean { return this._playing && this.totalFrames > 1; }
  /** Name of the scene playing. */
  get currentScene(): string { return core.stage.currentScene; }

  play(): void {
    this._free();
    this._playing = true;
  }
  stop(): void {
    this._free();
    this._playing = false;
  }
  /** Go to a frame number or label and play from there. The main timeline also takes a scene name. */
  gotoAndPlay(frame: number | string, scene?: string): void {
    this._goto(frame, scene, true);
  }
  gotoAndStop(frame: number | string, scene?: string): void {
    this._goto(frame, scene, false);
  }
  nextFrame(): void {
    this._goto(Math.min(this._frame + 2, this.totalFrames), undefined, false);
  }
  prevFrame(): void {
    this._goto(Math.max(this._frame, 1), undefined, false);
  }
  nextScene(): void { core.stage.nextScene(); }
  prevScene(): void { core.stage.prevScene(); }
  /** Run a function every time the playhead enters a frame (a number or a label). */
  addFrameScript(frame: number | string, script: (() => void) | null): void {
    this._code = { ...this._code };
    if (script) this._code[this._find(frame)] = script;
    else delete this._code[this._find(frame)];
  }

  /** The bones of an armature layer of this timeline, by the armature's name. */
  getArmature(name: string): Armature {
    return core.armature(this, name);
  }

  /** @internal */
  _init(index: number): void {
    const symbol = core.movie!.symbols[index];
    this._index = index;
    this._symbol = symbol;
    this._playing = !symbol.button;
    this._tracks = symbol.layers.map(() => ({ key: -1, shown: [] }));
    this._code = core.scripts[index]?.(this);
    this._enter(0);
  }
  /** A script controls this clip now: its parent's frames no longer do. */
  private _free(): void {
    if (!this._graphic) return;
    this._graphic = null;
    if (this._onStage && this.totalFrames > 1) playing.add(this);
  }
  private _find(frame: number | string): number {
    if (typeof frame === 'string') {
      const found = this._symbol?.labels?.find(([, name]) => name === frame);
      if (found) return found[0];
      if (!/^\d+$/.test(frame)) throw Error(`There is no frame label "${frame}" in ${this._symbol?.name ?? this}.`);
    }
    return Math.max(0, Math.min(this.totalFrames, Math.floor(+frame) || 1) - 1);
  }
  private _goto(frame: number | string, scene: string | undefined, play: boolean): void {
    if (scene !== undefined && this._isRoot()) {
      core.stage.gotoScene(scene, frame);
      core.stage.scene._playing = play;
      return;
    }
    const at = this._find(frame);
    this._free();
    this._playing = play;
    if (at !== this._frame) this._enter(at);
  }
  private _isRoot(): boolean { return core.stage?.scene === this; }
  /** One timeline tick. @internal */
  _advance(): void {
    if (!this._playing || this._graphic) return;
    const next = this._frame + 1;
    if (next < this.totalFrames) this._enter(next);
    else if (this._isRoot() && core.movie!.scenes.length > 1) core.stage._endOfScene();
    else if (this.totalFrames > 1) this._enter(0);
  }
  /** Show a frame, play its sounds and queue its script. @internal */
  _enter(frame: number): void {
    const from = this._frame;
    this._frame = frame;
    this._show(frame);
    if (this._graphic) return;
    if (this._onStage) {
      this._due = false;
      this._run();
      core.clipSound?.(this, frame, from);
    } else this._due = true;
  }
  private _run(): void {
    const script = this._code?.[this._frame];
    if (script) queue.push([this, script]);
  }
  /** Frame of a graphic: its parent shows it for the `age`th frame since its keyframe. @internal */
  _follow(age: number): void {
    const [mode, first] = this._graphic!, total = this.totalFrames, start = Math.min(first, total - 1);
    const frame = mode === 'single' ? start : mode === 'once' ? Math.min(start + age, total - 1) : (start + age) % total;
    if (frame === this._frame) return;
    this._frame = frame;
    this._show(frame);
  }
  /** @internal */
  _show(frame: number): void {
    const layers = this._symbol!.layers;
    for (let i = 0; i < layers.length; i++) {
      const keys = layers[i].k, track = this._tracks[i];
      if (!keys.length) continue;
      const rig = this._rigs?.get(i);
      if (rig?._holds(frame)) {
        const { items, start } = layers[i].rig!;
        if (track.key !== -2) {
          track.key = -2;
          this._place(i, track, layers[i], items.map((item) => item[0]));
        }
        rig._pose(track.shown);
        for (const { node } of track.shown) if (node instanceof MovieClip && node._graphic && node.parent === this) node._follow(frame - start);
        continue;
      }
      let at = track.key;
      if (at < 0 || keys[at][0] > frame) at = 0;
      while (at + 1 < keys.length && keys[at + 1][0] <= frame) at++;
      if (at !== track.key) {
        track.key = at;
        this._place(i, track, layers[i], keys[at][1]);
      }
      for (const { node } of track.shown)
        if (node instanceof MovieClip && node._graphic && node.parent === this) node._follow(frame - keys[at][0]);
    }
  }
  /** Bring a layer's objects in line with a keyframe, keeping the instances that stay. */
  private _place(layer: number, track: Track, data: LayerData, items: ItemData[]): void {
    const old = track.shown, shown: Shown[] = [];
    let moved = false, last = -1;
    for (const item of items) {
      const placed = typeof item === 'number' ? undefined : item;
      const id = placed ? placed.i : -1, kind = placed?.s ?? (placed?.t ? -2 : -1);
      const was = old.findIndex((o) => o && o.id === id && o.kind === kind);
      if (was >= 0) {
        const entry = old[was];
        delete old[was];
        if (was < last) moved = true;
        last = was;
        // Scripts may have taken the object away; it stays away while its instance lasts.
        if (entry.node._layer >= 0) this._apply(entry.node, item, entry.item);
        entry.item = item;
        shown.push(entry);
      } else {
        const node = placed?.s !== undefined ? makeSymbol(placed.s, placed) : placed?.t ? (core.text?.(placed.t) as DisplayObject)
          : drawing(placed ? placed.a! : (item as number));
        if (!node) continue;
        if (placed?.g && node instanceof MovieClip) node._graphic = placed.g;
        else if (placed?.f && node instanceof MovieClip) node._enter(placed.f);
        node._track = id;
        this._apply(node, item, undefined);
        shown.push({ id, kind, item, node });
      }
    }
    for (const gone of old) {
      if (!gone || gone.node.parent !== this || gone.node._layer < 0) continue;
      this._release(gone.node);
      this._take(this._children.indexOf(gone.node));
    }
    track.shown = shown;
    if (moved) {
      const mine = new Set(shown.map((s) => s.node).filter((n) => n.parent === this && n._layer >= 0));
      this._children = this._children.filter((n) => !mine.has(n));
      for (const node of mine) node._layer = -2;
      this._touch();
    }
    for (let i = 0; i < shown.length; i++) {
      const { node } = shown[i], order = layer * LAYER + i;
      if (node.parent === this) {
        if (node._layer === -2) this._children.splice(this._slot(order), 0, node);
        else if (node._layer < 0) continue;
        node._layer = order;
      } else if (node._layer === -1 && !(shown[i] as { in?: true }).in) {
        (shown[i] as { in?: true }).in = true;
        const slot = this._slot(order);
        node._layer = order;
        this._insert(node, slot);
      }
    }
  }
  /** Where a timeline object goes among the children: above the layers below it. */
  private _slot(order: number): number {
    const children = this._children;
    for (let i = children.length - 1; i >= 0; i--) if (children[i]._layer >= 0 && children[i]._layer < order) return i + 1;
    const above = children.findIndex((c) => c._layer > order);
    return above < 0 ? 0 : above;
  }
  private _apply(node: DisplayObject, item: ItemData, was: ItemData | undefined): void {
    if (typeof item === 'number') {
      (node as Drawing)._show(art(item));
      return;
    }
    const before = typeof was === 'object' ? was : undefined, own = node._own;
    if (item.a !== undefined) (node as Drawing)._show(art(item.a));
    if (!(own & 1)) node._setMatrix(item.m ?? IDENTITY);
    if (!(own & 2) && node._alpha !== (item.o ?? 1)) { node._alpha = item.o ?? 1; node._move(); }
    if (!(own & 4) && (item.tint || before?.tint)) node._tint(item.tint ? toRgb(item.tint[0]) : 0, item.tint?.[1] ?? 0);
    if (!(own & 8) && item.blend !== before?.blend) node._setBlend(item.blend ?? '');
    if (!(own & 16) && item.fx !== before?.fx && JSON.stringify(item.fx) !== JSON.stringify(before?.fx)) {
      node._filterObjects = null;
      node._setFilters((item.fx as FilterData[]) ?? null);
    }
    if (node instanceof MovieClip && node._graphic && item.g) node._graphic = item.g;
    if (item.act || before?.act) core.act?.(node, this, item.act);
    if (item.n && !before) {
      node.name = item.n;
      // As in Flash, `this.hero` is the instance named hero.
      const self = this as unknown as Record<string, unknown>;
      if (self[item.n] === undefined || self[item.n] === null) self[item.n] = node;
    }
  }
  /** @internal */
  _release(child: DisplayObject): void {
    super._release(child);
    const self = this as unknown as Record<string, unknown>;
    if (child.name && self[child.name] === child && child.parent === this) queueMicrotask(() => {
      if (self[child.name] === child && child.parent !== this) self[child.name] = null;
    });
  }
  /** @internal */
  _setStage(on: boolean): void {
    if (on === this._onStage) return;
    if (on && !this._graphic) {
      if (this.totalFrames > 1) playing.add(this);
      if (this._due) {
        this._due = false;
        this._run();
      }
    } else if (!on) {
      playing.delete(this);
      core.clipSound?.(this, -1, this._frame);
    }
    super._setStage(on);
    if (on && !this._graphic) core.clipSound?.(this, this._frame, -1);
  }
  /** @internal */
  _shows(child: DisplayObject, x: number, y: number): boolean {
    const mask = child._layer >= 0 ? this._symbol?.layers[Math.floor(child._layer / LAYER)].mask : undefined;
    if (mask !== undefined && !this._children.some((c) => c._layer >= 0 && Math.floor(c._layer / LAYER) === mask && hitChild(c, x, y))) return false;
    if (this._isMask(child)) return false;
    return super._shows(child, x, y);
  }
  private _isMask(child: DisplayObject): boolean {
    const layers = this._symbol?.layers;
    if (!layers || child._layer < 0) return false;
    const at = Math.floor(child._layer / LAYER);
    return layers.some((l) => l.mask === at);
  }
  /** @internal */
  _render(view: View): void {
    const layers = this._symbol?.layers;
    if (!layers?.some((l) => l.mask !== undefined)) {
      if (core.lens && this._isRoot()) {
        this._graphics?._render(view);
        if (core.lens.render(view)) return;
      }
      super._render(view);
      return;
    }
    this._graphics?._render(view);
    // Under a camera the layers are drawn in the camera's order, each with its fog, blur and tilt.
    const lens = core.lens && this._isRoot() ? core.lens : undefined, seen = lens?.order();
    this._renderLayers(view, seen ?? this._children, undefined, seen ? lens : undefined);
  }
  /** Draw the children a mask shows (or those without one) together, then the mask's group as one. */
  private _renderLayers(view: View, children: DisplayObject[], mask: number | undefined, lens?: typeof core.lens): void {
    const layers = this._symbol!.layers, sources = new Set(layers.map((l) => l.mask));
    const layerOf = (c: DisplayObject) => (c._layer < 0 ? undefined : Math.floor(c._layer / LAYER));
    /** The outermost mask over a layer, inside the one being drawn. */
    const maskOver = (layer: number | undefined) => {
      let at = layer === undefined ? undefined : layers[layer].mask, found: number | undefined;
      while (at !== undefined && at !== mask) {
        found = at;
        at = layers[at].mask;
      }
      return found;
    };
    // Children that follow each other are drawn together, so the camera can treat a plane as one picture.
    let run: DisplayObject[] = [];
    const paint = (nodes: DisplayObject[]) => {
      if (lens) lens.paint(view, nodes);
      else for (const node of nodes) view.child(node);
    };
    const flush = () => {
      if (run.length) paint(run);
      run = [];
    };
    for (let i = 0; i < children.length; i++) {
      const layer = layerOf(children[i]), over = maskOver(layer);
      if (over === undefined) {
        // A mask's own artwork only shows through what it masks.
        if (layer === undefined || !sources.has(layer)) run.push(children[i]);
        continue;
      }
      flush();
      const group: DisplayObject[] = [];
      while (i < children.length && (layerOf(children[i]) === undefined || maskOver(layerOf(children[i])) === over)) group.push(children[i++]);
      i--;
      const shapes = children.filter((c) => layerOf(c) === over);
      if (shapes.length) view.masked(() => this._renderLayers(view, group, over, lens), shapes, lens?.soft(shapes) ? () => lens.paint(view, shapes) : undefined);
    }
    flush();
  }
}
function hitChild(child: DisplayObject, x: number, y: number): boolean {
  const m = child._seen(), det = m[0] * m[3] - m[1] * m[2], dx = x - m[4], dy = y - m[5];
  return !!det && child._hit((m[3] * dx - m[2] * dy) / det, (m[0] * dy - m[1] * dx) / det);
}
core.hooks.reset.push(() => {
  playing.clear();
  queue.length = 0;
  linked.clear();
});

