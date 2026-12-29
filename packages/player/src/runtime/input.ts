import { core } from './core';
import { Gamepads, order, type PadButton } from './gamepad';
import { Point } from './geom';
import { Keyboard, type Key } from './keyboard';
import { Mouse } from './pointer';

/**
 * What an action listens to: a key ('ArrowLeft', 'KeyA', 'a', 'Space' or Keyboard.SPACE), 'mouse' or 'mouseRight',
 * a controller button ('pad:a', 'pad:left') or a stick direction ('pad:stickLeft', 'pad:rightStickUp').
 */
export type Binding =
  | `pad:${PadButton}` | `pad:${'stick' | 'rightStick'}${'Left' | 'Right' | 'Up' | 'Down'}` | 'mouse' | 'mouseRight' | Key;

type Action = { bindings: Binding[]; value: number; virtual: number; edges: [number, number] };
const actions = new Map<string, Action>();
const DOWN = 1, UP = 2, sticks = /^(stick|rightStick)(Left|Right|Up|Down)$/;

function read(binding: Binding, player: number): number {
  if (binding === 'mouse') return Mouse.isDown || Mouse.pressed ? 1 : 0;
  if (binding === 'mouseRight') return Mouse.rightDown ? 1 : 0;
  if (typeof binding === 'number' || !binding.startsWith('pad:')) return player < 1 && (Keyboard.isDown(binding) || Keyboard.pressed(binding)) ? 1 : 0;
  const name = binding.slice(4), direction = sticks.exec(name);
  let most = 0;
  for (const pad of player < 0 ? Gamepads.all : [Gamepads.get(player)]) {
    if (!pad) continue;
    let value: number;
    if (direction) {
      const right = direction[1] === 'rightStick', x = right ? pad.rightX : pad.leftX, y = right ? pad.rightY : pad.leftY;
      value = { Left: -x, Right: x, Up: -y, Down: y }[direction[2] as 'Left'];
    } else value = pad.value(name as PadButton);
    most = Math.max(most, value);
  }
  return most;
}

/**
 * Controls by name instead of by key, so the keyboard, mouse, touch buttons and controllers all
 * work at once. `left`, `right`, `up`, `down`, `jump`, `fire` and `pause` are ready to use.
 */
export const Input = {
  /**
   * Say what each action listens to.
   * `Input.map({ left: ['ArrowLeft', 'KeyA', 'pad:stickLeft'], jump: ['Space', 'pad:a'] });`
   */
  map(bindings: Record<string, Binding | Binding[]>): void {
    for (const [name, list] of Object.entries(bindings)) {
      const all = Array.isArray(list) ? list : [list];
      for (const b of all)
        if (typeof b === 'string' && b.startsWith('pad:') && !sticks.test(b.slice(4)) && !order.includes(b.slice(4) as PadButton))
          throw Error(`A controller has no '${b}'. Its buttons are ${order.map((o) => 'pad:' + o).join(', ')}, and its sticks 'pad:stickLeft' and 'pad:rightStickLeft' (or Right, Up, Down).`);
      actions.set(name, { bindings: all, value: 0, virtual: 0, edges: [0, 0] });
    }
  },
  /** What an action listens to, for a settings screen. */
  bindings: (action: string): Binding[] => find(action).bindings.slice(),
  get actions(): string[] { return [...actions.keys()]; },
  isDown: (action: string): boolean => find(action).value > 0.3,
  /** Went down since the last update (or the last frame, inside frame events and scripts). */
  pressed: (action: string): boolean => !!(find(action).edges[core.inTick ? 1 : 0] & DOWN),
  released: (action: string): boolean => !!(find(action).edges[core.inTick ? 1 : 0] & UP),
  /** How far an action is pressed, 0 to 1: sticks and triggers give values in between. */
  value: (action: string): number => find(action).value,
  /** -1 to 1 from two actions: `this.x += Input.axis('left', 'right') * speed * delta;` */
  axis: (negative: string, positive: string): number => find(positive).value - find(negative).value,
  /** A direction from four actions, never longer than 1, so diagonals aren't faster. */
  vector(left = 'left', right = 'right', up = 'up', down = 'down'): Point {
    const p = new Point(Input.axis(left, right), Input.axis(up, down));
    return p.length > 1 ? p.normalize() : p;
  },
  /** Press an action from code, such as an on-screen button. Let go with `release`. */
  press(action: string, value = 1): void { find(action).virtual = value; },
  release(action: string): void { find(action).virtual = 0; },
  /** One player's controls: 0 has the keyboard and the first controller, 1 the second controller, and so on. */
  player: (index: number) => ({
    value: (action: string): number => Math.max(...find(action).bindings.map((b) => read(b, index)), 0),
    isDown: (action: string): boolean => find(action).bindings.some((b) => read(b, index) > 0.3),
    axis: (negative: string, positive: string): number =>
      Math.max(...find(positive).bindings.map((b) => read(b, index)), 0) - Math.max(...find(negative).bindings.map((b) => read(b, index)), 0),
  }),
};
function find(name: string): Action {
  const action = actions.get(name);
  if (!action) throw Error(`There is no input action "${name}". Add it with Input.map({ ${name}: ['Space'] }).`);
  return action;
}
core.hooks.poll.push(() => {
  for (const action of actions.values()) {
    const was = action.value > 0.3;
    action.value = action.virtual;
    for (const binding of action.bindings) action.value = Math.max(action.value, read(binding, -1));
    if (action.value > 0.3 !== was) for (const i of [0, 1]) action.edges[i] |= was ? UP : DOWN;
  }
});
core.hooks.settle.push((inTick) => {
  for (const action of actions.values()) action.edges[inTick ? 1 : 0] = 0;
});
const defaults = () => Input.map({
  left: ['ArrowLeft', 'KeyA', 'pad:left', 'pad:stickLeft'],
  right: ['ArrowRight', 'KeyD', 'pad:right', 'pad:stickRight'],
  up: ['ArrowUp', 'KeyW', 'pad:up', 'pad:stickUp'],
  down: ['ArrowDown', 'KeyS', 'pad:down', 'pad:stickDown'],
  jump: ['Space', 'pad:a'],
  fire: ['KeyX', 'ControlLeft', 'pad:x', 'pad:rt'],
  pause: ['Escape', 'KeyP', 'pad:start'],
});
defaults();
core.hooks.reset.push(() => {
  actions.clear();
  defaults();
});
