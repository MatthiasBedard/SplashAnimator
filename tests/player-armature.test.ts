import { afterEach, expect, test } from 'vitest';
import * as splash from '../packages/player/src/runtime/index';
import { play, type Player } from '../packages/player/src/runtime/player';
import type { Armature, Layer, Vector } from '../packages/document/src';
import { bakeArmatureLayer, createArmaturePoser, restPose, solveReach } from '../packages/geometry/src/armature';
import { matrix } from '../packages/geometry/src/affine';
import { renderData } from '../packages/stage/src/render-data';
import { difference, play as open, useBrowser } from './player/browser';
import { build, instance, project, rectangle, symbol } from './player/build';

useBrowser();
let player: Player | undefined;
afterEach(() => { player?.destroy(); player = undefined; });
const hand = symbol('Hand', [rectangle(0, 0, 40, 40)]);
const sleeve = { ...rectangle(0, 0, 100, 20), id: 'sleeve', kind: 'polygon', x: 50, y: 40,
  points: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 60, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 20 }, { x: 60, y: 20 }, { x: 40, y: 20 }, { x: 0, y: 20 }] } as Vector;
const arm: Armature = {
  id: 'arm', name: 'Arm',
  bones: [{ id: 'a', name: 'Upper', x: 50, y: 50, angle: 0, length: 50 }, { id: 'b', name: 'Lower', parentId: 'a', x: 100, y: 50, angle: 0, length: 50 }],
  artwork: [sleeve, { ...rectangle(60, 30, 20, 10), id: 'badge' }, instance(hand, 140, 40, { id: 'hand', instanceName: 'hand' })],
  bindings: [{ shapeId: 'badge', boneId: 'a' }, { shapeId: 'hand', boneId: 'b' }], skins: [{ shapeId: 'sleeve', boneIds: ['a', 'b'] }],
  poses: [{ frame: 0, x: 50, y: 50, angles: [0, 0] }, { frame: 4, x: 50, y: 50, angles: [40, 20] }], end: 6,
};
const rigged = (duration: number): Layer => bakeArmatureLayer({ id: 'rig', name: 'rig', visible: true, locked: false, drawingMode: 'object', keys: [], armature: arm }, duration);
async function run(source: string) {
  const errors: unknown[] = [], p = project({ symbols: [hand], duration: 8, layers: [rigged(8)], frameScripts: [{ frame: 0, source }] });
  const made = await build(p);
  expect(made.scripts.problems).toEqual([]);
  player = await play(made.movie, () => new Function('$s', made.code || 'return {}')({ ...splash }), { manual: true, onError: (e) => errors.push(e) });
  return { step: () => player!.step(1 / p.fps), root: player.stage.scene as unknown as Scene, errors, made };
}
type Scene = InstanceType<typeof splash.MovieClip> & { hand: InstanceType<typeof splash.MovieClip> };
const near = (a: readonly number[], b: readonly number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 2));

test('a script poses an armature with the same result as the editor', async () => {
  const { step, root, errors, made } = await run(`const arm = getArmature('Arm'); arm.reach('Lower', { x: 90, y: 110 });`);
  expect(errors).toEqual([]);
  expect(made.modules).toContain('armature');
  const pose = solveReach(arm, restPose(arm), 1, { x: 90, y: 110 }), [bent, badge, held] = createArmaturePoser(arm)(pose);
  const look = () => {
    expect(root.numChildren).toBe(3);
    near([root.hand.x, root.hand.y, root.hand.rotation], [held.x, held.y, held.rotation]);
    near(root.getChildAt(1)!._matrix(), matrix(badge));
    // Every corner of the bent drawing is where the editor puts it.
    const m = matrix(sleeve), points = (d: string) => [...d.matchAll(/(-?[\d.e-]+) (-?[\d.e-]+)/g)].map((n) => [+n[1], +n[2]]);
    const mine = points((root.getChildAt(0) as unknown as { _art: { data: { s: { d: string }[] } } })._art.data.s[0].d).map(([x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]), b = matrix(bent);
    const theirs = renderData(bent).commands.filter((c) => c.length > 1).map((c) => c.slice(-2) as number[]).map(([x, y]) => [b[0] * x + b[2] * y + b[4], b[1] * x + b[3] * y + b[5]]);
    theirs.forEach((p, i) => near(mine[i], p));
  };
  look();
  const { hand: kept } = root, rig = root.getArmature('Arm');
  near([rig.tail('Lower').x, rig.tail('Lower').y], [90, 110]);
  step();
  look();
  // The same instance follows the timeline again, at the timeline's pose.
  rig.reset();
  expect(root.hand).toBe(kept);
  expect(rig.angle('Upper')).toBeCloseTo(10);
  near([kept.x, kept.y], [createArmaturePoser(arm)({ x: 50, y: 50, angles: [10, 5] })[2].x, createArmaturePoser(arm)({ x: 50, y: 50, angles: [10, 5] })[2].y]);
  rig.rotate('Lower', 30);
  for (let i = 0; i < 5; i++) step();
  // The armature's frames are over.
  expect(root.numChildren).toBe(0);
  expect(() => root.getArmature('Leg')).toThrow('There is no armature "Leg" on this timeline. It has Arm.');
  expect(() => rig.angle('Foot')).toThrow('No bone named "Foot"');
});
test('movies whose scripts pose nothing carry no bones', async () => {
  const { made } = await run(`stop();`);
  expect(made.modules).not.toContain('armature');
  expect(JSON.stringify(made.movie)).not.toContain('Upper');
});
test('artwork bent by a script looks like the editor drew it', async () => {
  const look = async (poses: Armature['poses'], source: string) => {
    const bent = bakeArmatureLayer({ id: 'rig', name: 'rig', visible: true, locked: false, drawingMode: 'object', keys: [], armature: { ...arm, poses } }, 1);
    const { page, errors } = await open(project({ symbols: [hand], duration: 1, layers: [bent], frameScripts: [{ frame: 0, source }] }));
    await page.waitForTimeout(300);
    const shot = (await page.screenshot()).toString('base64');
    expect(errors).toEqual([]);
    await page.close();
    return shot;
  };
  const rest = [{ frame: 0, x: 50, y: 50, angles: [0, 0] }], posed = [{ frame: 0, x: 60, y: 55, angles: [35, 50] }];
  const drawn = await look(posed, 'stop();'), scripted = await look(rest, `getArmature('Arm').moveTo(60, 55).setAngle('Upper', 35).setAngle('Lower', 50);`);
  expect((await difference(drawn, await look(rest, 'stop();'))).far).toBeGreaterThan(500);
  expect((await difference(drawn, scripted)).far).toBeLessThan(30);
}, 30_000);
