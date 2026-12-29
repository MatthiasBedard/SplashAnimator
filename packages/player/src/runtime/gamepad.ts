import { core } from './core';
import { Event } from './events';
import { stage } from './stage';

/** Buttons by their place on an Xbox-style controller; PlayStation and others map to the same places. */
export type PadButton =
  | 'a' | 'b' | 'x' | 'y' | 'lb' | 'rb' | 'lt' | 'rt' | 'back' | 'start' | 'ls' | 'rs' | 'up' | 'down' | 'left' | 'right' | 'home';
/** @internal */
export const order: PadButton[] = ['a', 'b', 'x', 'y', 'lb', 'rb', 'lt', 'rt', 'back', 'start', 'ls', 'rs', 'up', 'down', 'left', 'right', 'home'];

/** One connected controller. */
export class Gamepad {
  /** The sticks, -1 to 1. Small movements around the middle count as 0. */
  leftX = 0;
  leftY = 0;
  rightX = 0;
  rightY = 0;
  connected = true;
  /** @internal */ _now: number[] = [];
  /** @internal */ _edges = [{ down: new Set<number>(), up: new Set<number>() }, { down: new Set<number>(), up: new Set<number>() }];
  /** @internal */
  constructor(readonly index: number, readonly name: string) {}
  isDown(button: PadButton): boolean { return this.value(button) > 0.3; }
  /** Went down since the last update (or the last frame, inside frame events and scripts). */
  pressed(button: PadButton): boolean { return this._edges[core.inTick ? 1 : 0].down.has(order.indexOf(button)); }
  released(button: PadButton): boolean { return this._edges[core.inTick ? 1 : 0].up.has(order.indexOf(button)); }
  /** How far a button or trigger is pressed, 0 to 1. */
  value(button: PadButton): number { return this._now[order.indexOf(button)] ?? 0; }
  /** Shake the controller, where it can. Strengths run from 0 to 1. */
  vibrate(strong = 0.5, weak = 0.5, milliseconds = 200): void {
    const pad = navigator.getGamepads?.()[this.index];
    void pad?.vibrationActuator?.playEffect('dual-rumble', { duration: milliseconds, strongMagnitude: strong, weakMagnitude: weak }).catch(() => {});
  }
}
const pads: (Gamepad | undefined)[] = [];
/** The connected controllers. The stage sends 'gamepadConnected' and 'gamepadDisconnected'. */
export const Gamepads = {
  get all(): Gamepad[] { return pads.filter((p): p is Gamepad => !!p); },
  get count(): number { return Gamepads.all.length; },
  /** The first controller, or null. */
  get first(): Gamepad | null { return Gamepads.all[0] ?? null; },
  /** The controller of a player: 0 is the first. */
  get: (player: number): Gamepad | null => Gamepads.all[player] ?? null,
  /** Stick movement below this counts as 0. */
  deadZone: 0.18,
};
/** A round dead zone, then the full range over what is left. */
function stick(x = 0, y = 0): [number, number] {
  const size = Math.hypot(x, y), zone = Gamepads.deadZone;
  if (size < zone) return [0, 0];
  const scale = Math.min(1, (size - zone) / (1 - zone)) / size;
  return [x * scale, y * scale];
}
core.hooks.poll.push(() => {
  const found = navigator.getGamepads?.() ?? [];
  for (let i = 0; i < Math.max(found.length, pads.length); i++) {
    const raw = found[i], known = pads[i];
    if (!raw?.connected) {
      if (known) {
        pads[i] = undefined;
        known.connected = false;
        stage.dispatchEvent(new Event('gamepadDisconnected', false, false, known));
      }
      continue;
    }
    const pad = known ?? (pads[i] = new Gamepad(i, raw.id));
    raw.buttons.forEach((button, b) => {
      const was = (pad._now[b] ?? 0) > 0.3, value = Math.max(button.value, button.pressed ? 1 : 0);
      pad._now[b] = value;
      if (value > 0.3 !== was) for (const edge of pad._edges) (was ? edge.up : edge.down).add(b);
    });
    [pad.leftX, pad.leftY] = stick(raw.axes[0], raw.axes[1]);
    [pad.rightX, pad.rightY] = stick(raw.axes[2], raw.axes[3]);
    if (!known) stage.dispatchEvent(new Event('gamepadConnected', false, false, pad));
  }
});
core.hooks.settle.push((inTick) => {
  for (const pad of pads) {
    const edge = pad?._edges[inTick ? 1 : 0];
    edge?.down.clear();
    edge?.up.clear();
  }
});
core.hooks.reset.push(() => {
  pads.length = 0;
});
