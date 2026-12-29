import { afterEach, expect, test } from 'vitest';
import * as splash from '../packages/player/src/runtime/index';
import { play, type Player } from '../packages/player/src/runtime/player';
import { build, project } from './player/build';

const { Physics, Sprite, stage, Pool, Tween, Ease, Timer } = splash;
let player: Player | undefined;
afterEach(() => { player?.destroy(); player = undefined; });
const start = async () => { player = await play((await build(project({ fps: 60 }))).movie, () => ({}), { manual: true, onError: (e) => { throw e; } }); };
const step = (seconds: number, rate = 60) => { for (let i = 0; i < Math.round(seconds * rate); i++) player!.step(1 / rate); };
const box = (x: number, y: number, width: number, height: number) => {
  const s = new Sprite();
  s.graphics.beginFill(0).drawRect(0, 0, width, height);
  return stage.addChild(s).moveTo(x, y);
};

test('a body falls, lands, jumps equally high at any refresh rate and stops at walls', async () => {
  const heights: number[] = [];
  for (const rate of [30, 60, 144]) {
    await start();
    const world = new Physics({ gravity: 1000 }), hero = box(50, 0, 20, 40), b = world.add(hero);
    world.addStatic(box(0, 200, 400, 20));
    world.addStatic(box(200, 0, 20, 200));
    step(1, rate);
    expect([hero.y, b.onGround, b.vy]).toEqual([160, true, 0]);
    b.vy = -400;
    let top = hero.y;
    for (let i = 0; i < rate; i++) { player!.step(1 / rate); top = Math.min(top, hero.y); }
    heights.push(top);
    b.vx = 600;
    step(1, rate);
    expect([hero.x, b.vx]).toEqual([180, 0]);
    // As a game does while the key is held.
    for (let i = 0; i < 4; i++) { b.vx = 600; player!.step(1 / rate); }
    expect([hero.x, b.onWallRight]).toEqual([180, true]);
    player!.destroy();
  }
  for (const h of heights) expect(Math.abs(h - 80)).toBeLessThan(4);
});
test('platforms from below, lifts, and a fast body does not pass through a thin wall', async () => {
  await start();
  const world = new Physics({ gravity: 1000 });
  const hero = box(50, 160, 20, 40), b = world.add(hero);
  world.addStatic(box(0, 200, 400, 20));
  world.addStatic(box(40, 130, 60, 5), { oneWay: true });
  b.vy = -500;
  step(1.5);
  expect([hero.y, b.onGround]).toEqual([90, true]);
  const lift = world.add(box(300, 100, 60, 10), { type: 'moving' });
  const rider = box(320, 60, 10, 40), r = world.add(rider);
  step(0.1);
  lift.vx = 50;
  lift.vy = -20;
  step(1);
  expect(rider.x).toBeCloseTo(370, 0);
  expect(rider.y + 40).toBeCloseTo(80, 0);
  expect(r.onGround).toBe(true);
  const shot = world.add(box(0, 20, 4, 4), { gravity: 0 });
  world.addStatic(box(250, 0, 2, 60));
  shot.vx = 20_000;
  step(0.2);
  expect(shot.right).toBeCloseTo(250, 3);
});
test('coins are touched once, groups keep bodies apart and removed objects leave', async () => {
  await start();
  const world = new Physics(), hits: string[] = [];
  const hero = box(0, 0, 10, 10), b = world.add(hero, { group: 'hero', hits: ['coin'] });
  const coin = box(50, 0, 10, 10), ghost = box(80, 0, 10, 10);
  world.add(coin, { sensor: true, type: 'static', group: 'coin' }).onHit = (o) => { hits.push('coin ' + o.group); coin.remove(); };
  world.add(ghost, { type: 'static', group: 'wall' }).onHit = () => hits.push('wall');
  b.vx = 200;
  step(1);
  expect(hits).toEqual(['coin hero']);
  expect(hero.x).toBeCloseTo(200, 0);
  expect(world.bodyOf(coin)).toBeNull();
});
test('tweens, timers and pools', async () => {
  await start();
  const b = box(0, 0, 10, 10), said: string[] = [];
  const done = Tween.to(b, { x: 100, alpha: 0 }, 1000, { ease: Ease.linear });
  step(0.5);
  expect(b.x).toBeCloseTo(50, 0);
  expect(b.alpha).toBeCloseTo(0.5, 1);
  step(0.6);
  await done;
  expect([b.x, b.alpha]).toEqual([100, 0]);
  const t = new Timer(100, 3);
  t.on('timer', () => said.push('tick ' + t.currentCount));
  t.on('timerComplete', () => said.push('done'));
  t.start();
  step(1);
  expect(said).toEqual(['tick 1', 'tick 2', 'tick 3', 'done']);
  const pool = new Pool(() => new Sprite());
  const a = pool.get();
  pool.release(a);
  expect(pool.get()).toBe(a);
});
