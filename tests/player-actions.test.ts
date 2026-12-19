import { afterEach, expect, test } from 'vitest';
import * as splash from '../packages/player/src/runtime/index';
import '../packages/player/src/runtime/actions';
import { browser } from '../packages/player/src/runtime/open';
import { play, type Player } from '../packages/player/src/runtime/player';
import { newProject, validateProject, type ClickAction, type Project } from '../packages/document/src';
import { changedClickAction, clickActionProblem } from '../packages/document/src/click-action';
import { difference, play as open, useBrowser } from './player/browser';
import { scriptInfo } from '../packages/player/src/language/info';
import { scriptBrief } from '../apps/editor/src/script-brief';
import { build, instance, layer, project, rectangle, symbol } from './player/build';

// Clicks that do something without a script: set in Properties, run by the player.
useBrowser();
let player: Player | undefined;
afterEach(() => { player?.destroy(); player = undefined; });
type Clip = InstanceType<typeof splash.MovieClip>;
const dot = symbol('Dot', [rectangle(0, 0, 10, 10)]);
const pad = symbol('Pad', [rectangle(0, 0, 10, 10)], { buttonStates: { up: 0, over: 0, down: 0, hit: 0 } });
async function run(p: Project) {
  const errors: unknown[] = [], made = await build(p);
  expect(made.scripts.problems).toEqual([]);
  player = await play(made.movie, () => new Function('$s', made.code || 'return {}')({ ...splash }), { manual: true, onError: (e) => errors.push(e) });
  const root = () => player!.stage.scene as Clip;
  return { made, errors, root, step: () => player!.step(1 / p.fps), click: (name: string) => root().getChildByName(name)!.dispatchEvent(new splash.MouseEvent('click', true)) };
}
const acting = (name: string, clickAction: ClickAction, x = 0, of = pad) => instance(of, x, 0, { id: name, instanceName: name, clickAction });

test('a click goes to a frame, a label or another scene without any script', async () => {
  const buttons = [acting('toThree', { kind: 'gotoAndStop', target: '3' }), acting('toEnd', { kind: 'gotoAndPlay', target: 'end' }, 20), acting('back', { kind: 'prevFrame' }, 40),
    acting('on', { kind: 'play' }, 60, dot), acting('off', { kind: 'stop' }, 80, dot), acting('next', { kind: 'nextScene' }, 100), acting('menu', { kind: 'gotoAndStop', target: '2', scene: 'Menu' }, 120)];
  const scenes = { activeId: 'main', entries: [{ id: 'main', name: 'Scene 1' }, { id: 'menu', name: 'Menu', data: { duration: 3, layers: [layer('m', [0, [instance(dot, 0, 0)]])] } }] };
  const { made, errors, root, step, click } = await run(project({ symbols: [dot, pad], duration: 6, layers: [layer('a', [0, buttons])],
    frameLabels: [{ frame: 4, name: 'end' }], scenes } as unknown as Partial<Project>));
  // No scripts: only the parts for clicks come along.
  expect(made.code).toBe('');
  expect(made.modules).toEqual(expect.arrayContaining(['actions', 'pointer', 'button']));
  expect(made.modules).not.toContain('net');
  expect((root().getChildByName('on') as InstanceType<typeof splash.Sprite>).buttonMode).toBe(true);
  click('toThree');
  expect([root().currentFrame, root().isPlaying]).toEqual([3, false]);
  step();
  expect(root().currentFrame).toBe(3);
  click('back');
  expect(root().currentFrame).toBe(2);
  click('toEnd');
  expect([root().currentFrame, root().isPlaying]).toEqual([5, true]);
  click('off');
  step();
  expect(root().currentFrame).toBe(5);
  click('on');
  step();
  expect(root().currentFrame).toBe(6);
  click('menu');
  expect([player!.stage.currentScene, root().currentFrame, root().isPlaying]).toEqual(['Menu', 2, false]);
  player!.stage.gotoScene('Scene 1');
  click('next');
  expect(player!.stage.currentScene).toBe('Menu');
  expect(errors).toEqual([]);
});
test('a click opens a web page, and a missing label is reported', async () => {
  const opened: string[] = [], open = browser.open;
  browser.open = (url) => void opened.push(url);
  try {
    const { errors, click } = await run(project({ symbols: [pad], duration: 2, layers: [layer('a', [0, [acting('site', { kind: 'url', target: 'https://example.com/play' }), acting('lost', { kind: 'gotoAndPlay', target: 'nowhere' }, 20)]])] }));
    click('site');
    expect(opened).toEqual(['https://example.com/play']);
    click('lost');
    expect(String(errors[0])).toContain('There is no frame label "nowhere"');
  } finally {
    browser.open = open;
  }
});
test('projects only hold click actions that can be run', () => {
  const made = (clickAction: unknown): Project => ({ ...newProject(), symbols: [pad], layers: [{ ...layer('a', [0, [instance(pad, 0, 0, { clickAction } as never)]]), drawingMode: 'object' }] });
  expect(() => validateProject(made({ kind: 'gotoAndPlay', target: 'intro', scene: 'Menu' }))).not.toThrow();
  for (const wrong of [{ kind: 'run' }, { kind: 'gotoAndPlay' }, { kind: 'gotoAndStop', target: '0' }, { kind: 'play', target: '2' }, { kind: 'stop', scene: 'Menu' },
    { kind: 'url', target: 'javascript:alert(1)' }, { kind: 'url', target: 'https://' }, { kind: 'fullscreen', code: 'x' }])
    expect([wrong, !!clickActionProblem(wrong), (() => { try { validateProject(made(wrong)); return 'kept'; } catch { return 'refused'; } })()]).toEqual([wrong, true, 'refused']);
  // Changing the kind in Properties keeps what still fits.
  const go = changedClickAction(undefined, { kind: 'gotoAndStop' });
  expect(go).toEqual({ kind: 'gotoAndStop', target: '1' });
  expect(changedClickAction({ ...go, target: 'menu', scene: 'Menu' }, { kind: 'gotoAndPlay' })).toEqual({ kind: 'gotoAndPlay', target: 'menu', scene: 'Menu' });
  expect(changedClickAction({ ...go, scene: 'Menu' }, { scene: undefined })).toEqual(go);
  expect(changedClickAction(go, { kind: 'url' })).toEqual({ kind: 'url', target: 'https://example.com' });
  expect(changedClickAction(go, { kind: 'fullscreen' })).toEqual({ kind: 'fullscreen' });
  // Copy for AI tells what clicks already do.
  const movie = made({ kind: 'gotoAndStop', target: 'menu', scene: 'Menu' });
  expect(scriptInfo(movie, {}).timelines[0].clicks).toEqual([[pad.id, 'go to frame "menu" of scene "Menu" and stop']]);
  expect(scriptBrief({}, scriptInfo(movie, {}))).toContain('"On click" actions set in the editor, without code: Pad: go to frame "menu" of scene "Menu" and stop');
});
test('a published page without scripts takes the click', async () => {
  // Red and blue frames take turns until the button stops the timeline.
  const back = (fill: string) => rectangle(0, 100, 400, 200, fill, { id: 'back' });
  const { page, errors, made } = await open(project({ symbols: [pad], duration: 2, fps: 5, layers: [
    layer('back', [0, [back('#ff0000')]], [1, [back('#0000ff')]]), layer('top', [0, [acting('halt', { kind: 'stop' }, 20)]])] }));
  expect(made.code).toBe('');
  const shots = async (count: number) => {
    const all: string[] = [];
    for (let i = 0; i < count; i++) {
      all.push((await page.screenshot()).toString('base64'));
      await page.waitForTimeout(90);
    }
    return Promise.all(all.slice(1).map(async (shot) => (await difference(all[0], shot)).far > 1000));
  };
  expect(await shots(8)).toContain(true);
  await page.mouse.click(25, 5);
  await page.waitForTimeout(250);
  expect(await shots(6)).not.toContain(true);
  expect(errors).toEqual([]);
  await page.close();
}, 30_000);
