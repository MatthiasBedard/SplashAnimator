import { expect, test } from 'vitest';
import { defaultCamera } from '../packages/document/src/camera';
import { instance, layer, project, rectangle, symbol } from './player/build';
import { colors, play, useBrowser } from './player/browser';

useBrowser();
const box = () => symbol('Box', [rectangle(0, 0, 40, 40, '#3366ff')]);
const scene = (source: string, extra: Parameters<typeof project>[0] = {}) =>
  project({ symbols: [box()], layers: [layer('a', [0, [rectangle(0, 0, 400, 300, '#eeeeee')]])], frameScripts: [{ frame: 0, source }], ...extra });

test('mouse, keyboard and dragging', async () => {
  const { page, errors, logs } = await play(scene(`
const b = library.create('Box') as MovieClip; b.x = 100; b.y = 100; b.buttonMode = true; addChild(b);
b.addEventListener(MouseEvent.CLICK, (e) => trace('click', e.stageX, e.localX, e.currentTarget === b));
b.on('mouseOver', () => trace('over')); b.on('mouseOut', () => trace('out'));
b.on('mouseDown', () => b.startDrag()); stage.on('mouseUp', () => b.stopDrag());
stage.addEventListener(KeyboardEvent.KEY_DOWN, (e) => { if (!e.repeat) trace('key', e.keyCode, e.key, e.shiftKey); });
let jumps = 0;
stage.on('update', () => { if (Input.pressed('jump')) trace('jump', ++jumps); if (Keyboard.isDown(Keyboard.RIGHT)) b.y = 200; });
stage.on('mouseWheel', (e) => trace('wheel', Math.sign(e.delta)));
stage.on('rightClick', () => trace('right'));
b.doubleClickEnabled = true;
`));
  await page.waitForTimeout(150);
  await page.mouse.move(120, 120);
  await page.waitForTimeout(50);
  expect(await page.evaluate(() => getComputedStyle(document.querySelector('canvas')!).cursor)).toBe('pointer');
  await page.mouse.down();
  await page.mouse.move(220, 120, { steps: 5 });
  await page.waitForTimeout(50);
  await page.mouse.up();
  await page.waitForTimeout(50);
  expect((await colors(page, [110, 110], [210, 110]))).toEqual(['#eeeeee', '#3366ff']);
  await page.mouse.move(10, 10);
  await page.waitForTimeout(50);
  await page.keyboard.press('Space');
  await page.waitForTimeout(80);
  await page.keyboard.down('Shift');
  await page.keyboard.press('a');
  await page.keyboard.up('Shift');
  await page.keyboard.down('ArrowRight');
  await page.waitForTimeout(80);
  await page.keyboard.up('ArrowRight');
  await page.mouse.wheel(0, -100);
  await page.waitForTimeout(80);
  expect(errors).toEqual([]);
  expect(logs).toEqual(['over', 'click 220 20 true', 'out', 'key 32   false', 'jump 1', 'key 16 Shift true', 'key 65 a true', 'key 39 ArrowRight false', 'wheel 1']);
  expect((await colors(page, [210, 210]))).toEqual(['#3366ff']);
  await page.close();
});

test('gamepads by polling, events and actions', async () => {
  const p = scene(`
Input.map({ dash: ['pad:b', Keyboard.X] });
stage.on('gamepadConnected', () => trace('connected', Gamepads.count));
stage.on('update', () => { const pad = Gamepads.get(0); if (!pad) return; if (pad.pressed('a')) trace('a', pad.leftX.toFixed(1), Input.axis('left', 'right').toFixed(1)); if (Input.pressed('dash')) trace('dash'); });
`);
  const { page, errors, logs } = await play(p);
  await page.evaluate(() => {
    const button = (pressed: boolean) => ({ pressed, touched: pressed, value: +pressed });
    const pad = { index: 0, id: 'Test pad', mapping: 'standard', connected: true, timestamp: 1, axes: [0.8, 0, 0, 0], buttons: Array.from({ length: 17 }, () => button(false)), vibrationActuator: null };
    (window as unknown as { pad: typeof pad }).pad = pad;
    navigator.getGamepads = () => [pad as unknown as Gamepad, null, null, null];
    const e = new Event('gamepadconnected');
    Object.assign(e, { gamepad: pad });
    window.dispatchEvent(e);
  });
  await page.waitForTimeout(100);
  const press = (i: number, on: boolean) => page.evaluate(([i, on]) => {
    const { pad } = window as unknown as { pad: { buttons: object[]; timestamp: number } };
    pad.buttons[i as number] = { pressed: on, touched: on, value: +on };
    pad.timestamp++;
  }, [i, on]);
  await press(0, true);
  await page.waitForTimeout(100);
  await press(0, false);
  await press(1, true);
  await page.waitForTimeout(100);
  expect(errors).toEqual([]);
  expect(logs).toEqual(['connected 1', 'a 0.8 0.8', 'dash']);
  await page.close();
});

test('text input, saved data, scenes, timers and sound', async () => {
  const p = scene(`
const t = new TextField('', { size: 20, font: 'Arial' }); t.type = 'input'; t.x = 50; t.y = 50; t.width = 200; t.height = 30; t.border = true; addChild(t);
t.on('change', () => trace('text', t.text));
const so = SharedObject.getLocal('save'); so.data.runs = (so.data.runs ?? 0) + 1; trace('runs', so.data.runs, so.flush());
setTimeout(() => trace('timeout'), 50);
const timer = new Timer(30, 3); timer.on('timer', () => trace('tick', timer.currentCount)); timer.on('timerComplete', () => trace('done')); timer.start();
const s = new Sound('beep'); trace('sound', Math.round(s.length));
stage.on('keyDown', (e) => { if (e.key === 'Enter') nextScene(); });
(async () => { await delay(200); trace('waited'); })();
`, { assets: [{ id: 'beep', path: 'x', audio: { name: 'beep.wav', format: 'pcm16-wav', sampleRate: 8000, channels: 1, frames: 1600 } }] as never,
    scenes: { activeId: 'one', entries: [{ id: 'one', name: 'One' }, { id: 'two', name: 'Two', data: { duration: 1, layers: [layer('z', [0, [rectangle(0, 0, 400, 300, '#00ff00')]])], frameScripts: [{ frame: 0, source: `trace('scene', stage.currentScene); stop();` }] } as never }] } });
  const { page, errors, logs } = await play(p);
  await page.waitForTimeout(400);
  expect(errors).toEqual([]);
  expect(logs).toEqual(['runs 1 true', 'sound 200', 'tick 1', 'timeout', 'tick 2', 'tick 3', 'done', 'waited']);
  logs.length = 0;
  await page.mouse.click(100, 65);
  await page.waitForTimeout(100);
  await page.keyboard.type('Hi!');
  await page.waitForTimeout(100);
  expect(logs).toEqual(['text H', 'text Hi', 'text Hi!']);
  await page.mouse.click(300, 250);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(150);
  expect(logs.at(-1)).toBe('scene Two');
  expect(await colors(page, [60, 60])).toEqual(['#00ff00']);
  logs.length = 0;
  await page.reload();
  await page.waitForTimeout(200);
  expect(logs[0]).toBe('runs 2 true');
  expect(errors).toEqual([]);
  await page.close();
});

test('buttons with states and handlers', async () => {
  const button = symbol('Go', [rectangle(0, 0, 60, 30, '#ff0000')], { width: 60, height: 30, buttonStates: { up: 0, over: 1, down: 2, hit: 3 },
    timeline: { duration: 4, keys: [{ frame: 1, shapes: [rectangle(0, 0, 60, 30, '#00ff00')] }, { frame: 2, shapes: [rectangle(0, 0, 60, 30, '#0000ff')] }, { frame: 3, shapes: [rectangle(0, 0, 60, 30, '#000000')] }] } });
  const p = project({ symbols: [button], layers: [layer('a', [0, [instance(button, 100, 100, { instanceName: 'go', symbolPlayback: { mode: 'loop', firstFrame: 0 } })]])],
    frameScripts: [{ frame: 0, source: `go.onclick = null; go.addEventListener('click', () => trace('go')); trace(go instanceof Button, go.name);` }] });
  const { page, errors, logs } = await play(p);
  const at = () => colors(page, [130, 115]);
  await page.waitForTimeout(100);
  expect(await at()).toEqual(['#ff0000']);
  await page.mouse.move(130, 115);
  await page.waitForTimeout(60);
  expect(await at()).toEqual(['#00ff00']);
  await page.mouse.down();
  await page.waitForTimeout(60);
  expect(await at()).toEqual(['#0000ff']);
  await page.mouse.up();
  await page.waitForTimeout(60);
  expect(errors).toEqual([]);
  expect(logs).toEqual(['true go', 'go']);
  await page.close();
});

test('clicks under a camera layer land on what is seen', async () => {
  const hero = symbol('Hero', [rectangle(0, 0, 40, 40)]), shot = { ...layer('camera', [0, []]), cameraLayer: true as const };
  shot.keys[0].spatial = { camera: { ...defaultCamera, zoom: 200, orthographic: true, x: 50, y: 25 } };
  const { page, errors, logs } = await play(project({
    symbols: [hero], layers: [layer('a', [0, [instance(hero, 100, 100, { instanceName: 'hero' })]]), shot],
    frameScripts: [{ frame: 0, source: `stop();
hero.on('click', (e) => trace('hit', Math.round(e.localX), Math.round(e.localY)));
stage.on('keyDown', () => { hero.x = 300; });` }],
  }));
  // The middle of the stage shows (250, 175): the hero at (100, 100) is seen from (-100, 0).
  await page.mouse.click(5, 5);
  expect(logs).toEqual([]);
  await page.keyboard.press('a');
  await page.waitForTimeout(100);
  await page.mouse.click(310, 20);
  await page.waitForTimeout(100);
  expect(logs).toEqual(['hit 5 10']);
  expect(errors).toEqual([]);
});
test('a camera target is followed where scripts move it', async () => {
  const hero = symbol('Hero', [rectangle(0, 0, 40, 40, '#3366ff')]), shot = { ...layer('camera', [0, []]), cameraLayer: true as const };
  shot.keys[0].spatial = { camera: { ...defaultCamera, target: { kind: 'variable', name: 'player' } } };
  const { page, errors } = await play(project({
    symbols: [hero], layers: [layer('a', [0, [instance(hero, 180, 130, { instanceName: 'hero' })]]), shot],
    frameScripts: [{ frame: 0, source: `stop(); stage.cameraTargets.player = 'hero'; hero.x = 330; hero.y = 20;` }],
  }));
  await page.waitForTimeout(150);
  expect(await colors(page, [200, 150], [340, 30])).toEqual(['#3366ff', '#ffffff']);
  expect(errors).toEqual([]);
});

test('the Tab key walks through buttons and text fields, and Enter or Space presses', async () => {
  const pad = symbol('Pad', [rectangle(0, 0, 60, 30, '#3366ff')], { buttonStates: { up: 0, over: 0, down: 0, hit: 0 } });
  const p = project({ symbols: [pad], layers: [layer('a', [0, [rectangle(0, 0, 400, 300, '#eeeeee'),
    // Placed out of order: the keyboard reads them row by row, left to right.
    instance(pad, 250, 200, { id: 'third', instanceName: 'third' }), instance(pad, 250, 40, { id: 'second', instanceName: 'second' }), instance(pad, 40, 50, { id: 'first', instanceName: 'first' }),
    instance(pad, 40, 200, { id: 'dimmed', instanceName: 'dimmed' }), instance(pad, 140, 200, { id: 'last', instanceName: 'last' })]])],
    frameScripts: [{ frame: 0, source: `
for (const name of ['first', 'second', 'third', 'last']) (this[name] as Button).on('click', () => trace('click', name));
(this.dimmed as Button).enabled = false;
(this.last as Button).tabIndex = 0;
const field = new TextField(); field.type = 'input'; field.name = 'field'; field.x = 40; field.y = 260; field.width = 120; field.height = 24; addChild(field);
field.on('focusOut', () => trace('typed', field.text));
stage.on('focusIn', (e) => trace('focus', (e.target as Button).name));
` }] });
  const { page, errors, logs, made } = await play(p);
  expect(made.modules).toContain('focus');
  await page.waitForTimeout(150);
  const ring = () => page.evaluate(() => {
    const box = [...document.querySelectorAll('div')].find((d) => d.style.pointerEvents === 'none')?.getBoundingClientRect();
    return box ? [box.x, box.y, box.width, box.height].map(Math.round) : null;
  });
  expect(await ring()).toBeNull();
  // The numbered one comes first, then the rest as they read.
  await page.keyboard.press('Tab');
  expect(await ring()).toEqual([136, 196, 68, 38]);
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  expect(await ring()).toEqual([36, 46, 68, 38]);
  await page.keyboard.press('Space');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Enter');
  // A click with the mouse takes the ring away.
  await page.mouse.click(10, 10);
  await page.waitForTimeout(50);
  expect(await ring()).toBeNull();
  // Past the last stop the key is the page's again, and the movie holds no focus.
  for (let i = 0; i < 4; i++) await page.keyboard.press('Tab');
  expect(await ring()).toEqual([246, 196, 68, 38]);
  // A text field takes the typing, and Tab goes on from it.
  await page.keyboard.press('Tab');
  await page.keyboard.type('hi');
  await page.keyboard.press('Tab');
  expect(await ring()).toBeNull();
  await page.waitForTimeout(50);
  expect(errors).toEqual([]);
  expect(logs).toEqual(['focus last', 'click last', 'focus first', 'click first', 'focus second', 'focus third', 'click third', 'focus second', 'click second',
    'focus last', 'focus first', 'focus second', 'focus third', 'focus field', 'typed hi']);
  await page.close();
});
