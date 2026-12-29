import { core } from './core';
import type { DisplayObject, DisplayObjectContainer } from './display';
import { clamp, RAD, type PointLike } from './geom';

export interface FollowOptions {
  /** How quickly the camera catches up: 1 is glued to the target, 0.1 is lazy. */
  smoothing?: number;
  /** The target moves freely inside this area around the middle before the camera follows. */
  deadZone?: { width: number; height: number };
  /** Look this much to the side of the target. */
  offsetX?: number;
  offsetY?: number;
}
/**
 * Looks at part of a bigger world by moving the container that holds it.
 * `const camera = new Camera(world); camera.follow(hero); camera.setBounds(0, 0, 4000, 600);`
 */
export class Camera {
  /** The point of the world in the middle of the stage. */
  x: number;
  y: number;
  zoom = 1;
  /** Degrees. */
  rotation = 0;
  private target: PointLike | null = null;
  private options: FollowOptions = {};
  private bounds: { x: number; y: number; width: number; height: number } | null = null;
  private shaking = { power: 0, left: 0, total: 1 };
  constructor(readonly world: DisplayObjectContainer) {
    this.x = core.stage.stageWidth / 2;
    this.y = core.stage.stageHeight / 2;
    cameras.add(this);
  }
  /** Keep an object of the world in view. */
  follow(target: DisplayObject | PointLike | null, options: FollowOptions = {}): void {
    this.target = target;
    this.options = { smoothing: 0.15, ...options };
  }
  /** Never show anything outside this part of the world. */
  setBounds(x: number, y: number, width: number, height: number): void {
    this.bounds = { x, y, width, height };
  }
  /** Go somewhere at once. */
  lookAt(x: number, y: number): void {
    this.x = x;
    this.y = y;
    this._update(0);
  }
  /** Shake by up to `power` pixels, fading out. */
  shake(power = 10, milliseconds = 300): void {
    this.shaking = { power, left: milliseconds, total: milliseconds };
  }
  /** Stop moving the world. */
  remove(): void { cameras.delete(this); }
  /** @internal */
  _update(delta: number): void {
    const { target, options, bounds, shaking, world } = this;
    const w = core.stage.stageWidth, h = core.stage.stageHeight;
    if (target) {
      const { deadZone, smoothing = 1 } = options;
      let dx = target.x + (options.offsetX ?? 0) - this.x, dy = target.y + (options.offsetY ?? 0) - this.y;
      if (deadZone) {
        dx -= clamp(dx, -deadZone.width / 2, deadZone.width / 2);
        dy -= clamp(dy, -deadZone.height / 2, deadZone.height / 2);
      }
      // The same speed at any refresh rate: `smoothing` is per sixtieth of a second.
      const part = delta ? 1 - (1 - clamp(smoothing, 0, 1)) ** (delta * 60) : 1;
      this.x += dx * part;
      this.y += dy * part;
    }
    if (bounds) {
      const hw = w / 2 / this.zoom, hh = h / 2 / this.zoom;
      this.x = bounds.width < hw * 2 ? bounds.x + bounds.width / 2 : clamp(this.x, bounds.x + hw, bounds.x + bounds.width - hw);
      this.y = bounds.height < hh * 2 ? bounds.y + bounds.height / 2 : clamp(this.y, bounds.y + hh, bounds.y + bounds.height - hh);
    }
    let sx = 0, sy = 0;
    if (shaking.left > 0) {
      const power = (shaking.power * shaking.left) / shaking.total;
      shaking.left -= delta * 1000;
      sx = Math.sin(shaking.left * 0.083) * power;
      sy = Math.cos(shaking.left * 0.107) * power;
    }
    const a = -this.rotation * RAD, z = this.zoom, cos = Math.cos(a) * z, sin = Math.sin(a) * z;
    world._own |= 1;
    const m = [cos, sin, -sin, cos, w / 2 - cos * this.x + sin * this.y + sx, h / 2 - sin * this.x - cos * this.y + sy] as const;
    const old = world._matrix();
    if (m.some((v, i) => v !== old[i])) world._setMatrix([...m]);
  }
}
const cameras = new Set<Camera>();
// After the scripts of the frame have moved everything.
core.hooks.settle.push((inTick) => {
  if (!inTick) for (const camera of cameras) camera._update(core.delta);
});
core.hooks.reset.push(() => cameras.clear());
