import { afterEach, expect, test } from 'vitest';
import * as splash from '../packages/player/src/runtime/index';
import { play, type Player } from '../packages/player/src/runtime/player';
import type { Project } from '../packages/document/src';
import { build, instance, layer, project, rectangle, symbol } from './player/build';

// Without a page: the timeline, scripts and classes behave the same, step by step.
let player: Player | undefined;
afterEach(() => { player?.destroy(); player = undefined; });
const logs: string[] = [], errors: unknown[] = [];
async function run(p: Project, files: Record<string, string> = {}) {
  logs.length = errors.length = 0;
  const made = await build(p, files);
  expect(made.scripts.problems).toEqual([]);
  const code = new Function('$s', made.code || 'return {}') as (s: object) => object;
  player = await play(made.movie, () => code({ ...splash, trace: (...v: unknown[]) => logs.push(v.join(' ')) }), { manual: true, onError: (e) => errors.push(e) });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- clips hold whatever the scripts put on them
  return { step: (frames = 1) => { for (let i = 0; i < frames; i++) player!.step(1 / p.fps); }, root: player.stage.scene as any, said: () => logs.splice(0), made };
}
const dot = symbol('Dot', [rectangle(0, 0, 10, 10)]);

test('scripts run in order and variables live as long as the clip', async () => {
  const inner = symbol('Inner', [rectangle(0, 0, 10, 10)], { timeline: { duration: 3, keys: [], frameScripts: [
    { frame: 0, source: `trace('inner 1', parent === root);` }, { frame: 2, source: `trace('inner 3'); stop();` }] } });
  const { step, root, said } = await run(project({ symbols: [inner], duration: 4, layers: [layer('a', [0, [instance(inner, 0, 0, { instanceName: 'clip' })]])],
    frameLabels: [{ frame: 2, name: 'late' }] as never, frameScripts: [
      { frame: 0, source: `let n = 0;\nfunction hit() { n++; trace('hit', n); }\ntrace('root 1', clip.name);` },
      { frame: 1, source: `hit();` }, { frame: 2, source: `hit(); trace(currentLabel, clip.currentFrame);` }, { frame: 3, source: `gotoAndPlay('late');` }] }));
  expect(said()).toEqual(['root 1 clip', 'inner 1 true']);
  step(2);
  expect(said()).toEqual(['hit 1', 'hit 2', 'late 3', 'inner 3']);
  expect(root.n).toBe(2);
  root.n = 10;
  step(1);
  expect(said()).toEqual(['hit 11', 'late 3']);
  expect(errors).toEqual([]);
});
test('a looping timeline keeps its clips, and removed ones tell', async () => {
  const { step, root, said } = await run(project({ symbols: [dot], duration: 4,
    layers: [layer('a', [0, [instance(dot, 0, 0, { id: 'one', instanceName: 'one' })]], [2, []])],
    frameScripts: [{ frame: 0, source: `trace('start'); one.on('removed', () => trace('gone')); one.tag = 'mine';` }] }));
  const first = root.one;
  step(1);
  expect(root.one).toBe(first);
  step(1);
  await null;
  expect(root.one).toBeNull();
  expect(said()).toEqual(['start', 'gone']);
  step(2);
  expect(root.one).toBeTruthy();
  expect(root.one).not.toBe(first);
  expect(said()).toEqual(['start']);
});
test('an object moved by a script leaves its tween, as in Flash', async () => {
  const at = (x: number) => instance(dot, x, 0, { id: 'same', instanceName: 'ball' });
  const { step, root } = await run(project({ symbols: [dot], duration: 4, layers: [layer('a', [0, [at(0)]], [1, [at(10)]], [2, [at(20)]], [3, [at(30)]])] }));
  const { ball } = root;
  step();
  expect([root.ball, ball.x]).toEqual([ball, 10]);
  ball.x = 100;
  step();
  expect([root.ball === ball, ball.x]).toEqual([true, 100]);
});
test('graphics follow their parent, movie clips play by themselves', async () => {
  const anim = symbol('Anim', [rectangle(0, 0, 10, 10)], { timeline: { duration: 5, keys: [], frameScripts: [] } });
  const { step, root } = await run(project({ symbols: [anim], duration: 10, layers: [layer('a', [0, [
    instance(anim, 0, 0, { instanceName: 'movie' }), instance(anim, 0, 0, { instanceName: 'loop', symbolPlayback: { mode: 'loop', firstFrame: 2 } }),
    instance(anim, 0, 0, { instanceName: 'single3', symbolPlayback: { mode: 'once', firstFrame: 3 } }), instance(anim, 0, 0, { instanceName: 'single', symbolPlayback: { mode: 'single', firstFrame: 1 } })]])] }));
  const frames = () => ['movie', 'loop', 'single3', 'single'].map((n) => root[n].currentFrame);
  expect(frames()).toEqual([1, 3, 4, 2]);
  step(3);
  expect(frames()).toEqual([4, 1, 5, 2]);
  root.stop();
  step(3);
  expect(frames()).toEqual([2, 1, 5, 2]);
  root.gotoAndStop(1);
  expect(frames().slice(1)).toEqual([3, 4, 2]);
});
test('classes extend clips, make clips and can be found in the library', async () => {
  const ship = symbol('Ship', [rectangle(0, 0, 10, 10)], { scriptClass: 'game.Ship' }), shot = symbol('Shot', [rectangle(0, 0, 4, 4)], { scriptClass: 'Shot' });
  const { step, root, said } = await run(project({ symbols: [ship, shot], layers: [layer('a', [0, [instance(ship, 5, 5, { instanceName: 'ship' })]])] }), {
    'game/Ship.ts': `import { Shot } from '../Shot';\nexport class Ship extends MovieClip {\n  static made = 0;\n  lives = 3;\n  constructor() { super(); Ship.made++; trace('ship', this.totalFrames, this.x); }\n  onEnterFrame() { if (Ship.made === 1) { const s = new Shot(7); s.x = this.x; this.parent.addChild(s); Ship.made++; } }\n}`,
    'Shot.ts': `export default class Shot extends MovieClip { constructor(public power = 1) { super(); } onAdded() { trace('shot', this.power, this.width, library.create('Shot') instanceof Shot); } }\nexport { Shot };`,
    'Main.ts': `trace('main', stage.frameRate);`,
  });
  expect(said()).toEqual(['ship 1 5', 'main 24']);
  step();
  expect(said()).toEqual(['shot 7 4 true']);
  expect(root.numChildren).toBe(2);
  expect(root.ship.lives).toBe(3);
  expect(errors).toEqual([]);
});
test('the same steps and seed give the same game', async () => {
  const p = project({ symbols: [dot], layers: [layer('a', [0, [instance(dot, 0, 0, { instanceName: 'd' })]])], frameScripts: [{ frame: 0, source: `random.seed = 7; stage.on('update', (e) => { d.x += random.range(0, 10) * e.delta; });` }] });
  const ends: number[] = [];
  for (let i = 0; i < 2; i++) {
    const { step, root } = await run(p);
    step(50);
    ends.push(root.d.x);
    player!.destroy();
  }
  expect(ends[0]).toBeGreaterThan(0);
  expect(ends[1]).toBe(ends[0]);
});
