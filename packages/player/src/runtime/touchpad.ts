import { InteractiveObject, growBox, type View } from './display';
import type { TouchEvent } from './events';
import type { Box, Mat } from '../movie';
import { Shape } from './graphics';
import { Input } from './input';
import { stage } from './stage';
import { TextField } from './text';

/**
 * An on-screen stick for touch screens that works the same actions as the keyboard.
 * `stage.addChild(new Joystick()).moveTo(110, 420);`
 */
export class Joystick extends InteractiveObject {
  /** Where the stick is: -1 to 1. */
  valueX = 0;
  valueY = 0;
  private base = new Shape();
  private knob = new Shape();
  private finger = -1;
  /** `actions` are pressed by moving left, right, up and down. */
  constructor(readonly radius = 60, readonly actions: [string, string, string, string] = ['left', 'right', 'up', 'down']) {
    super();
    this.alpha = 0.55;
    this.base.graphics.lineStyle(3, 0xffffff, 0.9).beginFill(0x000000, 0.35).drawCircle(0, 0, radius);
    this.knob.graphics.beginFill(0xffffff, 0.9).drawCircle(0, 0, radius * 0.42);
    this.on('touchBegin', (e: TouchEvent) => { this.finger = e.touchPointID; this.drag(e); });
    this.on('touchMove', (e: TouchEvent) => { if (e.touchPointID === this.finger) this.drag(e); });
    this.on('touchEnd', (e: TouchEvent) => { if (e.touchPointID === this.finger) this.set(0, 0); });
    this.on('removedFromStage', () => this.set(0, 0));
  }
  private drag(e: TouchEvent): void {
    const p = this._toLocal(e.stageX, e.stageY), far = Math.max(1, Math.hypot(p.x, p.y) / this.radius);
    this.set(p.x / this.radius / far, p.y / this.radius / far);
  }
  private set(x: number, y: number): void {
    this.valueX = x;
    this.valueY = y;
    this.knob.moveTo(x * this.radius, y * this.radius);
    const [left, right, up, down] = this.actions, part = (v: number) => (v > 0.2 ? v : 0);
    Input.press(left, part(-x));
    Input.press(right, part(x));
    Input.press(up, part(-y));
    Input.press(down, part(y));
    this._touch();
  }
  /** @internal */ _grow(into: Box, m: Readonly<Mat>): void { growBox(into, [-this.radius, -this.radius, this.radius, this.radius], m); }
  // A little larger than it looks, for thumbs.
  /** @internal */ _hit(x: number, y: number): boolean { return Math.hypot(x, y) < this.radius * 1.4; }
  /** @internal */ _render(view: View): void { view.child(this.base); view.child(this.knob); }
}
/** An on-screen button that presses an action: `new TouchButton('jump', 'A')`. */
export class TouchButton extends InteractiveObject {
  private face = new Shape();
  private label: TextField;
  constructor(readonly action: string, label = '', readonly radius = 38) {
    super();
    this.alpha = 0.55;
    this.face.graphics.lineStyle(3, 0xffffff, 0.9).beginFill(0x000000, 0.35).drawCircle(0, 0, radius);
    this.label = new TextField(label, { size: radius * 0.8, color: 0xffffff, bold: true });
    this.label.moveTo(-this.label.width / 2, -this.label.height / 2);
    const press = (on: boolean) => () => {
      this.alpha = on ? 0.95 : 0.55;
      if (on) Input.press(action);
      else Input.release(action);
    };
    this.on('touchBegin', press(true));
    this.on('touchEnd', press(false));
    this.on('removedFromStage', press(false));
  }
  /** @internal */ _grow(into: Box, m: Readonly<Mat>): void { growBox(into, [-this.radius, -this.radius, this.radius, this.radius], m); }
  /** @internal */ _hit(x: number, y: number): boolean { return Math.hypot(x, y) < this.radius * 1.25; }
  /** @internal */ _render(view: View): void { view.child(this.face); view.child(this.label); }
}
/** Put a stick and buttons on the stage when the device has a touch screen. */
export function addTouchControls(buttons: Record<string, string> = { jump: 'A', fire: 'B' }): void {
  if (!navigator.maxTouchPoints || !matchMedia('(pointer: coarse)').matches) return;
  const b = stage.visibleBounds;
  stage.addChild(new Joystick()).moveTo(b.x + 90, b.bottom - 90);
  Object.entries(buttons).forEach(([action, label], i) =>
    stage.addChild(new TouchButton(action, label)).moveTo(b.right - 60 - i * 88, b.bottom - 70 - (i % 2) * 34));
}
