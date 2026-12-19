import type { Box, Mat } from '../movie';
import { core } from './core';
import { DisplayObject, DisplayObjectContainer, type View } from './display';
import type { Graphics } from './graphics';
import { clamp, type Rectangle } from './geom';

/** A container you can draw into and drag. */
export class Sprite extends DisplayObjectContainer {
  /** Show the hand cursor over this object, as over a button. */
  buttonMode = false;
  useHandCursor = true;
  /** Another object whose artwork takes this object's clicks. */
  hitArea: DisplayObject | null = null;
  /** @internal */ _graphics: Graphics | undefined;

  /** Draw lines and shapes with code. They appear behind the children. */
  get graphics(): Graphics {
    return (this._graphics ??= core.graphics(this));
  }
  /**
   * Let the object follow the pointer until `stopDrag()`.
   * `lockCenter` puts its registration point under the pointer; `bounds` keeps it inside an area of its parent.
   */
  startDrag(lockCenter = false, bounds?: Rectangle | null): void {
    const start = this.parent._toLocal(core.stage.pointerX, core.stage.pointerY);
    const dx = lockCenter ? 0 : this.x - start.x, dy = lockCenter ? 0 : this.y - start.y;
    core.stage.dragged?.stopDrag();
    core.stage.dragged = this;
    this._drag = (x, y) => {
      if (!this.parent) return;
      const p = this.parent._toLocal(x, y);
      this.x = bounds ? clamp(p.x + dx, bounds.x, bounds.x + bounds.width) : p.x + dx;
      this.y = bounds ? clamp(p.y + dy, bounds.y, bounds.y + bounds.height) : p.y + dy;
    };
    this._drag(core.stage.pointerX, core.stage.pointerY);
  }
  stopDrag(): void {
    if (core.stage.dragged === this) core.stage.dragged = null;
    this._drag = null;
  }
  /** @internal */
  _grow(into: Box, m: Readonly<Mat>): void {
    this._graphics?._grow(into, m);
    super._grow(into, m);
  }
  /** @internal */
  _hit(x: number, y: number): boolean {
    return super._hit(x, y) || !!this._graphics?._hit(x, y);
  }
  /** @internal */
  _pick(x: number, y: number): DisplayObject | null {
    if (this.hitArea) {
      const m = this._world(), at = { x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] };
      return this.mouseEnabled && this.hitArea.hitTestPoint(at.x, at.y, true) ? this : null;
    }
    return super._pick(x, y) ?? (this.mouseEnabled && this._graphics?._hit(x, y) ? this : null);
  }
  /** @internal */
  _render(view: View): void {
    this._graphics?._render(view);
    super._render(view);
  }
}
