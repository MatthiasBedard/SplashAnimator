import { core } from './core';
import { drawing } from './art';
import { DisplayObjectContainer, type DisplayObject } from './display';
import { IDENTITY } from './display';
import { makeSymbol, MovieClip, symbolClasses } from './movieclip';

/** A button symbol: shows its Up, Over and Down frames by itself. */
export class Button extends MovieClip {
  /** A disabled button stays on Up and sends no mouse events. */
  get enabled(): boolean { return this.mouseEnabled; }
  set enabled(v: boolean) {
    this.mouseEnabled = v;
    this.buttonMode = v;
    if (!v) this._state(0);
  }
  /** The state showing: 'up', 'over' or 'down'. */
  get state(): 'up' | 'over' | 'down' { return (['up', 'over', 'down'] as const)[this._now]; }
  /** @internal */ _now = 0;
  /** The Hit frame's artwork, which only takes the mouse. @internal */
  _area: DisplayObjectContainer | undefined;

  constructor() {
    super();
    this.buttonMode = true;
    this.mouseChildren = false;
  }
  /** Called by the player as the pointer comes, presses and goes. @internal */
  _state(state: number): void {
    const button = this._symbol?.button;
    if (!button || state === this._now) return;
    this._now = state;
    this._playing = false;
    if (button[state] !== this._frame) this._enter(button[state]);
    const sound = this._symbol!.bsounds?.[state];
    if (sound !== undefined && sound !== null && this._onStage) core.playIndex?.(sound);
  }
  /** @internal */
  _hit(x: number, y: number): boolean {
    const button = this._symbol?.button;
    if (!button) return super._hit(x, y);
    if (!this._area) {
      this._area = new DisplayObjectContainer();
      for (const layer of this._symbol!.layers) {
        let key = layer.k[0];
        for (const next of layer.k) if (next[0] <= button[3]) key = next;
        for (const item of key?.[1] ?? []) {
          const placed = typeof item === 'number' ? undefined : item;
          const node: DisplayObject | undefined = placed?.s !== undefined ? makeSymbol(placed.s) : placed?.t ? core.text?.(placed.t)
            : drawing(placed ? placed.a! : (item as number));
          if (!node) continue;
          node._setMatrix(placed?.m ?? IDENTITY);
          this._area.addChild(node);
        }
      }
    }
    return this._area._hit(x, y);
  }
  /** @internal */
  _pick(x: number, y: number): DisplayObject | null {
    if (this.hitArea || this.mouseChildren) return super._pick(x, y);
    return this.mouseEnabled && this._hit(x, y) ? this : null;
  }
}
/** ActionScript's name for `Button`. */
export const SimpleButton = Button;
export type SimpleButton = Button;
symbolClasses.button = Button;
