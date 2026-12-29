import { newProject, type FrameScript, type Layer, type Project, type SymbolDefinition, type Vector } from '../../packages/document/src';

/**
 * Three whole movies that put the player through its paces: a platform game, an arcade shooter and an interactive card.
 * They began as the sample projects, which now live as project folders in a repository of their own
 * (File > Sample projects… in the editor). These copies only serve the tests.
 */
export const samples: readonly { name: string; make: () => Project }[] = [
  { name: 'Lantern Valley', make: lanternValley },
  { name: 'Planet Keeper', make: planetKeeper },
  { name: 'Sticker Card', make: stickerCard },
];

let serial = 0;
const id = (what: string) => `${what}-${++serial}`;
const art = (kind: Vector['kind'], x: number, y: number, width: number, height: number, fill: string, extra: Partial<Vector> = {}): Vector =>
  ({ id: id(kind), kind, x, y, width, height, rotation: 0, fill, stroke: '#000000', strokeWidth: 0, points: [], ...extra });
const box = (x: number, y: number, width: number, height: number, fill: string, radius = 0, extra: Partial<Vector> = {}) =>
  art('rectangle', x, y, width, height, fill, radius ? { cornerRadius: radius, ...extra } : extra);
const oval = (x: number, y: number, rx: number, ry: number, fill: string, extra: Partial<Vector> = {}) => art('ellipse', x - rx, y - ry, rx * 2, ry * 2, fill, extra);
/** A closed outline. Points are x, y pairs; `round` bends the corners into curves. */
function outline(points: [number, number][], fill: string, round = 0): Vector {
  const left = Math.min(...points.map((p) => p[0])), top = Math.min(...points.map((p) => p[1]));
  const at = (i: number) => points[(i + points.length) % points.length];
  return art('bezier', left, top, Math.max(...points.map((p) => p[0])) - left, Math.max(...points.map((p) => p[1])) - top, fill, {
    closed: true,
    nodes: points.map(([x, y], i) => {
      if (!round) return { x: x - left, y: y - top };
      const dx = (at(i + 1)[0] - at(i - 1)[0]) * round, dy = (at(i + 1)[1] - at(i - 1)[1]) * round;
      return { x: x - left, y: y - top, in: { x: x - left - dx, y: y - top - dy }, out: { x: x - left + dx, y: y - top + dy } };
    }),
  });
}
const star = (x: number, y: number, size: number, fill: string, points = 5, inner = 0.45) =>
  outline(Array.from({ length: points * 2 }, (_, i): [number, number] => {
    const r = i % 2 ? size * inner : size, a = (i / points / 2) * Math.PI * 2 - Math.PI / 2;
    return [x + Math.cos(a) * r, y + Math.sin(a) * r];
  }), fill);
/** Numbers from 0 to 1 that look random but are always the same. */
const scatter = (i: number) => (Math.abs(Math.sin(i * 127.1 + 11.7)) * 43758.55) % 1;
const fade = (width: number, height: number, ...colors: string[]): Partial<Vector> =>
  ({ gradient: { kind: 'linear', from: { x: width / 2, y: 0 }, to: { x: width / 2, y: height }, stops: colors.map((color, i) => ({ offset: i / (colors.length - 1), color })) } });
/** Text with its top left corner at x, y. With a name, scripts can read and change it. */
const words = (content: string, x: number, y: number, size: number, fill: string, extra: { name?: string; width?: number; align?: 'left' | 'center' | 'right'; input?: true; bold?: boolean } = {}): Vector =>
  art('text', x, y, extra.width ?? 400, Math.round(size * 1.25), fill, {
    text: { content, font: 'Arial', size, bold: extra.bold ?? true, italic: false, align: extra.align ?? 'left', wrapWidth: extra.width ?? 400,
      ...(extra.name ? { dynamicBinding: extra.name } : {}), ...(extra.input ? { input: true } : {}) },
  });
/** A library symbol whose registration point is at 0, 0 of its drawing. `area` is its box: left, top, width, height. */
function symbol(name: string, [left, top, width, height]: [number, number, number, number], shapes: Vector[], extra: Partial<SymbolDefinition> = {}): SymbolDefinition {
  return { id: id('symbol'), name, width, height, shapes, defaultPlayback: 'movie', ...(left || top ? { registrationOffset: { x: -left, y: -top } } : {}), ...extra };
}
/** A movie clip with a drawing for each frame. */
function clip(name: string, area: [number, number, number, number], frames: Vector[][], extra: Partial<NonNullable<SymbolDefinition['timeline']>> = {}): SymbolDefinition {
  return symbol(name, area, frames[0], { timeline: { duration: frames.length, keys: frames.slice(1).map((shapes, i) => ({ frame: i + 1, shapes })), ...extra } });
}
function button(name: string, width: number, height: number, label: string, color: string, over: string): SymbolDefinition {
  const face = (fill: string, down = 0) => [box(-width / 2, -height / 2 + 4, width, height, '#00000040', height / 2), box(-width / 2, -height / 2 + down, width, height, fill, height / 2),
    words(label, -width / 2, -height * 0.23 + down, height * 0.44, '#ffffff', { width, align: 'center' })];
  const definition = symbol(name, [-width / 2, -height / 2, width, height], face(color));
  delete definition.defaultPlayback;
  return { ...definition, buttonStates: { up: 0, over: 1, down: 2, hit: 3 },
    timeline: { duration: 4, keys: [face(over), face(color, 3), [box(-width / 2, -height / 2, width, height, '#000000', height / 2)]].map((shapes, i) => ({ frame: i + 1, shapes })),
      frameLabels: ['Up', 'Over', 'Down', 'Hit'].map((state, frame) => ({ frame, name: state })) } };
}
/** Put a symbol somewhere. */
const put = (s: SymbolDefinition, x: number, y: number, name = '', extra: Partial<Vector> = {}): Vector =>
  art('symbol', x, y, s.width, s.height, '#000000', { symbolId: s.id, symbolPlayback: { mode: s.buttonStates ? 'loop' : 'movie', firstFrame: 0 }, ...(name ? { instanceName: name } : {}), ...extra });
const layer = (name: string, ...keys: [frame: number, shapes: Vector[]][]): Layer =>
  ({ id: id('layer'), name, visible: true, locked: false, keys: keys.map(([frame, shapes]) => ({ frame, shapes })) });
const script = (frame: number, source: string): FrameScript => ({ frame, source: source.replace(/^\n/, '') });
/** One frame for each page. Layers are listed from front to back. */
function movie(name: string, background: string, pages: string[], symbols: SymbolDefinition[], layers: Layer[], frameScripts: FrameScript[]): Project {
  return { ...newProject(name), fps: 30, background, duration: pages.length, symbols, layers: layers.reverse(), frameScripts, frameLabels: pages.map((label, frame) => ({ frame, name: label })) };
}

function lanternValley(): Project {
  const pip = (left: number, right: number, squash = 0) => [
    oval(-8 + left, -4, 7, 5, '#3b2a4f'), oval(8 + right, -4, 7, 5, '#3b2a4f'),
    outline([[-16 - squash, -10], [-15 - squash, -32 + squash], [0, -46 + squash], [15 + squash, -32 + squash], [16 + squash, -10], [0, -5]], '#f2a541', 0.16),
    oval(0, -22 + squash / 2, 11, 12, '#ffe9a8'), oval(-4, -25 + squash / 2, 2.4, 3.4, '#3b2a4f'), oval(6, -25 + squash / 2, 2.4, 3.4, '#3b2a4f'), box(-3, -51 + squash, 6, 7, '#3b2a4f', 2),
  ];
  const hero = clip('Hero', [-20, -52, 40, 52], [
    ...[0, 0, 0, 1, 1, 1, 2, 2, 2, 1, 1, 1].map((squash) => pip(0, 0, squash)),
    ...[[-6, 6, 0], [-6, 6, 0], [-2, 2, 1], [-2, 2, 1], [5, -5, 0], [5, -5, 0], [2, -2, 1], [2, -2, 1], [-5, 7, 0]].map(([left, right, squash]) => pip(left, right, squash)),
  ], {
    frameLabels: [{ frame: 0, name: 'idle' }, { frame: 12, name: 'run' }, { frame: 20, name: 'jump' }],
    frameScripts: [script(11, `gotoAndPlay('idle');`), script(19, `gotoAndPlay('run');`), script(20, 'stop();')],
  });
  const light = symbol('Light', [-26, -26, 52, 52], [oval(0, 0, 26, 26, '#ffe27a', { opacity: 0.18 }), oval(0, 0, 16, 16, '#ffe27a', { opacity: 0.35 }), star(0, 0, 11, '#fff6cf', 4, 0.4)]);
  const ground = symbol('Ground', [0, 0, 200, 120], [box(0, 0, 200, 120, '#33415c', 0, fade(200, 120, '#3f5276', '#232d45')), box(0, 0, 200, 14, '#4fa36b'), box(0, 14, 200, 5, '#3a7f53')]);
  const platform = symbol('Platform', [0, 0, 140, 18], [box(0, 0, 140, 18, '#7a5a43', 8), box(0, 0, 140, 8, '#5cb87a', 4)]);
  const lift = symbol('Lift', [0, 0, 120, 18], [box(0, 0, 120, 18, '#8d7bc9', 9), box(14, 5, 92, 4, '#b7a8ea', 2)]);
  const thorns = symbol('Thorns', [0, -26, 90, 26], [0, 1, 2, 3, 4].map((i) => outline([[i * 18, 0], [i * 18 + 9, -26 + (i % 2) * 6], [i * 18 + 18, 0]], '#b0436e')));
  const door = clip('Door', [-34, -96, 68, 96], [
    [box(-34, -96, 68, 96, '#5b4636', 24), box(-27, -89, 54, 89, '#2c2238', 20), oval(16, -40, 4, 4, '#e0b060')],
    [oval(0, -50, 62, 66, '#ffe27a', { opacity: 0.2 }), box(-34, -96, 68, 96, '#5b4636', 24), box(-27, -89, 54, 89, '#ffe9a8', 20)],
  ], { frameLabels: [{ frame: 0, name: 'closed' }, { frame: 1, name: 'open' }], frameScripts: [script(0, 'stop();')] });
  const tree = symbol('Tree', [-50, -150, 100, 150], [box(-7, -60, 14, 60, '#4a3a4f', 4), oval(0, -95, 48, 52, '#2f6f5e'), oval(-16, -108, 24, 24, '#3b8a70')]);

  const grounds: [number, number, number][] = [[-100, 440, 5], [1060, 440, 3], [1900, 440, 2], [2460, 440, 3.5]];
  const platforms: [number, number][] = [[330, 350], [540, 270], [760, 350], [1180, 340], [1380, 260], [2040, 340], [2640, 340], [2820, 260]];
  const lights: [number, number][] = [[400, 310], [610, 230], [830, 310], [980, 250], [1250, 300], [1450, 215], [1560, 400], [1780, 250], [2110, 300], [2250, 400], [2400, 270], [2890, 220]];
  const world = symbol('World', [0, 0, 3160, 560], [], { timeline: {
    duration: 1, keys: [], frameScripts: [script(0, `
// The whole level is this movie clip. It starts over when it comes back on the stage.
const speed = 290;
const physics = new Physics({ gravity: 1900 });
const body = physics.add(hero, { box: { x: -14, y: -44, width: 28, height: 44 } });
const grounds = findAll('Ground');
for (const ground of grounds) physics.addStatic(ground);
for (const platform of findAll('Platform')) physics.addStatic(platform, { oneWay: true });

const camera = new Camera(this);
camera.setBounds(0, 0, 3160, 540);
camera.follow(hero, { smoothing: 0.12, offsetX: 60 });

const jumpSound = Sound.tone({ from: 260, to: 560, length: 130, volume: 0.15 });
const lightSound = Sound.tone({ wave: 'sine', from: 780, to: 1240, length: 220 });
const hurtSound = Sound.tone({ wave: 'sawtooth', from: 300, to: 70, length: 300, volume: 0.2 });
const sparks = addChild(new ParticleEmitter({ speed: [40, 220], life: [0.3, 0.8], gravityY: 300, colors: [0xffe27a, 0xfff6cf], scale: [0.4, 1], scaleEnd: 0, alphaEnd: 0 }));

// ---- Lights to collect
const lights = findAll('Light');
let found = 0;
for (const light of lights) {
  // Each one floats at its own pace.
  Tween.to(light, { y: light.y - 10 }, 900 + random.int(0, 300), { ease: Ease.sine.inOut, yoyo: true, repeat: -1 });
  physics.add(light, { type: 'static', sensor: true, box: { x: -18, y: -18, width: 36, height: 36 } }).onHit = () => {
    sparks.burst(24, light.x, light.y);
    light.remove();
    lightSound.play();
    found++;
    root.lightsText.text = found + ' / ' + lights.length;
    if (found === lights.length) door.gotoAndStop('open');
  };
}
root.lightsText.text = '0 / ' + lights.length;

// ---- Lifts carry the hero
for (const lift of findAll('Lift')) {
  const left = lift.x, moving = physics.add(lift, { type: 'moving' });
  moving.vx = 90;
  lift.on('update', () => {
    if (lift.x > left + 190) moving.vx = -90;
    if (lift.x < left) moving.vx = 90;
  });
}

// ---- Danger
const thorns = findAll('Thorns');
let safe = { x: hero.x, y: hero.y };
function hurt() {
  hurtSound.play();
  sparks.burst(40, hero.x, hero.y - 20);
  camera.shake(12, 350);
  Gamepads.get(0)?.vibrate(0.6, 0.4, 200);
  hero.moveTo(safe.x, safe.y);
  body.vx = body.vy = 0;
}
for (const thorn of thorns)
  physics.add(thorn, { type: 'static', sensor: true, box: { x: 8, y: -16, width: 74, height: 16 } }).onHit = hurt;

// ---- Every frame
const started = getTimer();
let airTime = 0;
on('update', (event) => {
  body.vx = Input.axis('left', 'right') * speed;
  airTime = body.onGround ? 0 : airTime + event.delta;
  // A moment after leaving the edge you can still jump.
  if (Input.pressed('jump') && airTime < 0.1) {
    body.vy = -740;
    airTime = 1;
    jumpSound.play();
  }
  // Let go early for a small jump.
  if (Input.released('jump') && body.vy < -250) body.vy = -250;

  if (body.vx) hero.scaleX = body.vx > 0 ? 1 : -1;
  const pose = !body.onGround ? 'jump' : body.vx ? 'run' : 'idle';
  if (hero.currentLabel !== pose) hero.gotoAndPlay(pose);

  // Where to come back after a fall: the last place on solid ground, away from thorns.
  const steady = body.onGround && Math.abs(hero.y - 440) < 1 && grounds.some((g) => hero.x > g.x + 30 && hero.x < g.x + g.width - 30);
  if (steady && !thorns.some((t) => Math.abs(t.x + 45 - hero.x) < 110)) safe = { x: hero.x, y: hero.y };
  if (hero.y > 640) hurt();

  if (found === lights.length && Math.abs(hero.x - door.x) < 24 && hero.y > door.y - 60) {
    root.seconds = Math.round((getTimer() - started) / 1000);
    root.gotoAndStop('win');
    return;
  }
  // Far hills move slower than the valley.
  root.hills.x = 480 - (camera.x - 480) * 0.25;
});
`)],
    layers: [
      layer('Scenery', [0, [put(tree, 120, 440), put(tree, 800, 440), put(tree, 1130, 440), put(tree, 2270, 440), put(tree, 2560, 440)]]),
      layer('Ground', [0, [...grounds.map(([x, y, size]) => put(ground, x, y, '', { width: size * 200 })), ...platforms.map(([x, y]) => put(platform, x, y)), put(lift, 1680, 330), put(lift, 2310, 350)]]),
      layer('Things', [0, [put(thorns, 620, 440), put(thorns, 1330, 440), put(door, 3040, 440, 'door'), ...lights.map(([x, y]) => put(light, x, y))]]),
      layer('Hero', [0, [put(hero, 80, 440, 'hero')]]),
    ],
  } });
  const hills = symbol('Hills', [-700, -260, 2600, 560], [
    outline([[-700, 300], [-700, 40], [-420, -120], [-120, 20], [200, -170], [520, 10], [860, -140], [1200, 20], [1560, -120], [1900, 40], [1900, 300]], '#2b3a63', 0.18),
    outline([[-700, 300], [-700, 120], [-300, 20], [60, 130], [420, 10], [780, 130], [1160, 30], [1500, 130], [1900, 60], [1900, 300]], '#253256', 0.18),
  ]);
  const play = button('Play button', 200, 56, 'Play', '#e08a2e', '#f2a541');
  const again = button('Again button', 240, 56, 'Play again', '#e08a2e', '#f2a541');
  const sky = [box(0, 0, 960, 540, '#1a2142', 0, fade(960, 540, '#141a38', '#3d4f86')), oval(780, 110, 44, 44, '#f4ecd0'),
    ...[[80, 60], [210, 130], [340, 50], [470, 110], [600, 60], [900, 200], [140, 220], [520, 210]].map(([x, y], i) => oval(x, y, 1.5 + (i % 3), 1.5 + (i % 3), '#ffffff', { opacity: 0.7 }))];
  return movie('Lantern Valley', '#1a2142', ['title', 'game', 'win'], [hero, light, ground, platform, lift, thorns, door, tree, world, hills, play, again], [
    layer('Text', [0, [words('Lantern Valley', 0, 130, 72, '#ffe9a8', { width: 960, align: 'center' }),
      words('Find all the lights, then go through the door.', 0, 226, 22, '#c9d3f2', { width: 960, align: 'center', bold: false }),
      words('Arrow keys or WASD and space, a controller, or touch', 0, 400, 18, '#9fb0e0', { width: 960, align: 'center', bold: false })]],
    [1, [put(light, 40, 40), words('', 70, 24, 26, '#fff6cf', { name: 'lightsText', width: 160 })]],
    [2, [words('The valley is bright again!', 0, 150, 54, '#ffe9a8', { width: 960, align: 'center' }), words('', 0, 240, 26, '#c9d3f2', { name: 'timeText', width: 960, align: 'center', bold: false })]]),
    layer('Buttons', [0, [put(play, 480, 330, 'playButton')]], [1, []], [2, [put(again, 480, 350, 'againButton')]]),
    layer('World', [0, []], [1, [put(world, 0, 0, 'world')]], [2, []]),
    layer('Hills', [0, [put(hills, 480, 330, 'hills')]]),
    layer('Sky', [0, sky]),
  ], [script(0, `
// Title page. Press Ctrl+Enter to test the movie.
stop();
/** How long the last game took. */
let seconds = 0;
addTouchControls({ jump: 'Jump' });

playButton.on('click', () => gotoAndStop('game'));
playButton.on('update', () => {
  if (Input.pressed('jump')) gotoAndStop('game');
});
`), script(1, `
// The game itself is in the World symbol: double-click it in the Library.
`), script(2, `
const save = SharedObject.getLocal('lantern-valley');
save.data.best = Math.min(save.data.best ?? Infinity, seconds);
save.flush();
timeText.text = 'Your time: ' + seconds + ' s.   Best: ' + save.data.best + ' s.';

againButton.on('click', () => gotoAndStop('game'));
`)]);
}

function planetKeeper(): Project {
  const ship = symbol('Ship', [-20, -16, 40, 32], [outline([[-16, -14], [20, 0], [-16, 14], [-8, 0]], '#dfe8ff'), outline([[-10, -7], [8, 0], [-10, 7], [-6, 0]], '#5b8cff')]);
  const shot = symbol('Shot', [-9, -3, 18, 6], [box(-9, -3, 18, 6, '#b7f5ff', 3)]);
  const comet = symbol('Comet', [-30, -30, 60, 60], [outline([[-28, -4], [-18, -24], [6, -28], [27, -12], [26, 12], [8, 28], [-18, 22]], '#8a7f9c', 0.12), oval(-8, -8, 7, 6, '#6d6380'), oval(10, 8, 5, 5, '#6d6380'), oval(8, -14, 3, 3, '#6d6380')]);
  const planet = symbol('Planet', [-70, -70, 140, 140], [oval(0, 0, 70, 70, '#57c78a', { opacity: 0.12 }), oval(0, 0, 56, 56, '#2f7fb8'),
    outline([[-44, -14], [-26, -34], [-2, -30], [4, -10], [-16, 4], [-36, 6]], '#57c78a', 0.16), outline([[10, 6], [34, -4], [44, 14], [26, 36], [8, 28]], '#57c78a', 0.16), oval(-16, -18, 30, 30, '#ffffff', { opacity: 0.08 })]);
  const heart = symbol('Heart', [-12, -12, 24, 24], [outline([[0, 11], [-11, -1], [-7, -10], [0, -5], [7, -10], [11, -1]], '#ff6b81', 0.12)]);
  const play = button('Start button', 200, 56, 'Start', '#3f6fe0', '#5b8cff'), again = button('Retry button', 220, 56, 'Try again', '#3f6fe0', '#5b8cff');
  const dots = Array.from({ length: 90 }, (_, i) => oval(scatter(i) * 960, scatter(i + 0.5) * 540, 0.6 + (i % 4) * 0.45, 0.6 + (i % 4) * 0.45, '#ffffff', { opacity: 0.3 + (i % 5) * 0.12 }));
  return movie('Planet Keeper', '#0b1026', ['title', 'game', 'over'], [ship, shot, comet, planet, heart, play, again], [
    layer('Text', [0, [words('Planet Keeper', 0, 60, 68, '#dfe8ff', { width: 960, align: 'center' }), words('Keep the comets away from your planet.', 0, 150, 22, '#9fb0e0', { width: 960, align: 'center', bold: false }),
      words('Move with WASD, aim and fire with the mouse, or use both sticks of a controller', 0, 480, 18, '#9fb0e0', { width: 960, align: 'center', bold: false })]],
    [1, [words('0', 0, 16, 32, '#ffffff', { name: 'scoreText', width: 960, align: 'center' }), words('', 0, 120, 40, '#b7f5ff', { name: 'waveText', width: 960, align: 'center' })]],
    [2, [words('The planet needs a rest', 0, 90, 52, '#dfe8ff', { width: 960, align: 'center' }), words('', 0, 380, 26, '#9fb0e0', { name: 'resultText', width: 960, align: 'center', bold: false })]]),
    layer('Buttons', [0, [put(play, 480, 420, 'startButton')]], [1, []], [2, [put(again, 480, 460, 'retryButton')]]),
    layer('Planet', [0, [put(planet, 480, 285, 'planet')]]),
    layer('Stars', [0, dots]),
  ], [script(0, `
// Title page. Press Ctrl+Enter to test the movie.
stop();
let score = 0;

startButton.on('click', () => gotoAndStop('game'));
startButton.on('update', () => {
  if (Input.pressed('jump')) gotoAndStop('game');
});
on('update', (event) => { planet.rotation += 4 * event.delta; });
`), script(1, `
// The game makes everything it needs from the Library.
type Comet = MovieClip & { vx: number; vy: number; spin: number; size: number };

Input.map({
  left: ['KeyA', 'ArrowLeft', 'pad:stickLeft'], right: ['KeyD', 'ArrowRight', 'pad:stickRight'],
  up: ['KeyW', 'ArrowUp', 'pad:stickUp'], down: ['KeyS', 'ArrowDown', 'pad:stickDown'],
  aimLeft: 'pad:rightStickLeft', aimRight: 'pad:rightStickRight', aimUp: 'pad:rightStickUp', aimDown: 'pad:rightStickDown',
  fire: ['mouse', 'Space', 'pad:rt'],
});
const shotSound = Sound.tone({ from: 900, to: 300, length: 90, volume: 0.08 });
const breakSound = Sound.tone({ wave: 'noise', from: 5000, to: 600, length: 260, volume: 0.3 });
const hitSound = Sound.tone({ wave: 'sawtooth', from: 180, to: 40, length: 500, volume: 0.35 });
const waveSound = Sound.tone({ wave: 'triangle', from: 400, to: 800, length: 400, volume: 0.3 });

// Everything of one game is in this container, so ending the game is removing it.
const game = addChild(new Sprite());
const trail = game.addChild(new ParticleEmitter({ speed: [10, 60], life: [0.2, 0.6], colors: [0x5b8cff, 0xb7f5ff], scale: [0.3, 0.7], scaleEnd: 0, rate: 60 }));
const dust = game.addChild(new ParticleEmitter({ speed: [30, 260], life: [0.3, 1], drag: 1.5, colors: [0x8a7f9c, 0xffb86b, 0xffffff], scale: [0.3, 1.1], scaleEnd: 0, max: 2000 }));
const ship = game.addChild(library.create('Ship'));
ship.moveTo(480, 180);

const shots = new Pool(() => library.create('Shot'));
const comets: Comet[] = [];
const hearts = [0, 1, 2, 3, 4].map((i) => game.addChild(library.create('Heart')).moveTo(30 + i * 30, 32));

let wave = 0, left = 0, nextComet = 0, nextShot = 0;
score = 0;
scoreText.text = '0';

function startWave() {
  wave++;
  left = 4 + wave * 2;
  waveSound.play();
  waveText.text = 'Wave ' + wave;
  waveText.alpha = 1;
  Tween.to(waveText, { alpha: 0 }, 900, { delay: 900 });
}
function addComet(x: number, y: number, size: number, angle?: number) {
  const comet = game.addChild(library.create('Comet')) as Comet;
  const speed = random.range(40, 60 + wave * 8);
  const direction = angle ?? Math.atan2(planet.y - y, planet.x - x) + random.range(-0.15, 0.15);
  Object.assign(comet, { vx: Math.cos(direction) * speed, vy: Math.sin(direction) * speed, spin: random.range(-90, 90), size });
  comet.moveTo(x, y).setScale(size);
  comets.push(comet);
}
function breakComet(comet: Comet) {
  comets.splice(comets.indexOf(comet), 1);
  dust.burst(Math.round(40 * comet.size), comet.x, comet.y);
  breakSound.play({ rate: 1.4 - comet.size * 0.5, pan: (comet.x - 480) / 600 });
  if (comet.size > 0.7) {
    // A big one falls apart into two.
    const angle = Math.atan2(comet.vy, comet.vx);
    addComet(comet.x, comet.y, comet.size * 0.6, angle - 0.6);
    addComet(comet.x, comet.y, comet.size * 0.6, angle + 0.6);
  }
  comet.remove();
}

game.on('update', (event) => {
  const dt = event.delta;

  // ---- The ship
  const move = Input.vector();
  ship.x = clamp(ship.x + move.x * 320 * dt, 20, 940);
  ship.y = clamp(ship.y + move.y * 320 * dt, 20, 520);
  const aim = Input.vector('aimLeft', 'aimRight', 'aimUp', 'aimDown');
  if (aim.length > 0.4) ship.rotation = Math.atan2(aim.y, aim.x) * 180 / Math.PI;
  else if (!Gamepads.get(0)) ship.lookAt(stage.mouseX, stage.mouseY);
  trail.moveTo(ship.x, ship.y);

  nextShot -= dt;
  if ((Input.isDown('fire') || aim.length > 0.8) && nextShot <= 0) {
    nextShot = 0.13;
    const shot = game.addChild(shots.get());
    shot.moveTo(ship.x, ship.y);
    shot.rotation = ship.rotation;
    shotSound.play();
  }
  for (const shot of shots.used) {
    const angle = shot.rotation * Math.PI / 180;
    shot.x += Math.cos(angle) * 760 * dt;
    shot.y += Math.sin(angle) * 760 * dt;
    const hit = comets.find((c) => distance(c, shot) < 30 * c.size + 6);
    if (hit) {
      score += Math.round(30 / hit.size);
      scoreText.text = String(score);
      breakComet(hit);
    }
    if (hit || shot.x < -20 || shot.x > 980 || shot.y < -20 || shot.y > 560) shots.release(shot);
  }

  // ---- Comets
  nextComet -= dt;
  if (left > 0 && nextComet <= 0) {
    left--;
    nextComet = Math.max(0.35, 1.6 - wave * 0.12);
    const angle = random.range(0, Math.PI * 2);
    addComet(480 + Math.cos(angle) * 620, 270 + Math.sin(angle) * 420, random.pick([0.6, 1, 1.2]));
  }
  for (const comet of [...comets]) {
    comet.x += comet.vx * dt;
    comet.y += comet.vy * dt;
    comet.rotation += comet.spin * dt;
    if (distance(comet, planet) < 56 + 26 * comet.size) {
      comet.size = 0.5;
      breakComet(comet);
      hitSound.play();
      planet.setTint(0xff5566, 0.7);
      setTimeout(() => planet.setTint(0xff5566, 0), 120);
      Gamepads.get(0)?.vibrate(0.8, 0.5, 250);
      hearts.pop()?.remove();
      if (!hearts.length) return endGame();
    } else if (distance(comet, planet) > 800) {
      comets.splice(comets.indexOf(comet), 1);
      comet.remove();
    }
  }
  if (!left && !comets.length) startWave();
});
function endGame() {
  game.remove();
  gotoAndStop('over');
}
startWave();
`), script(2, `
const save = SharedObject.getLocal('planet-keeper');
const record = score > (save.data.best ?? 0);
if (record) save.data.best = score;
save.flush();
resultText.text = record ? score + ' points. A new best score!' : score + ' points. Your best is ' + (save.data.best ?? 0) + '.';

retryButton.on('click', () => gotoAndStop('game'));
`)]);
}

function stickerCard(): Project {
  const sticker = (name: string, shapes: Vector[]) => symbol(name, [-37, -34, 74, 68], shapes);
  const sun = sticker('Sun', [star(0, 0, 34, '#ffc83d', 12, 0.72), oval(0, 0, 20, 20, '#ffe08a')]);
  const flower = sticker('Flower', [...[0, 1, 2, 3, 4].map((i) => oval(Math.cos(i * 1.2566) * 18, Math.sin(i * 1.2566) * 18, 14, 14, '#ff8fb1')), oval(0, 0, 11, 11, '#ffd95a')]);
  const boat = sticker('Boat', [box(-2, -33, 6, 42, '#7a5a43'), outline([[-32, 8], [32, 8], [20, 26], [-20, 26]], '#d1495b'), outline([[-2, -32], [-2, 2], [-26, 2]], '#e9c46a'), outline([[4, -26], [4, 2], [24, 2]], '#81b29a')]);
  const bird = sticker('Bird', [oval(0, 4, 24, 20, '#5fa8d3'), oval(-16, -12, 13, 13, '#5fa8d3'), oval(-19, -14, 2.5, 2.5, '#1b2a41'), outline([[-29, -12], [-37, -7], [-28, -5]], '#f4a259'), outline([[0, -4], [26, -18], [16, 12]], '#3f7ea6', 0.1)]);
  const open = button('Open button', 220, 56, 'Make a card', '#d1495b', '#e26373'), done = button('Done button', 150, 48, 'Done', '#4f8a6f', '#65a587'), change = button('Change button', 170, 48, 'Change it', '#8a7f72', '#a3978a');
  const paper = [box(60, 64, 620, 400, '#00000020', 18), box(54, 56, 620, 400, '#fffdf7', 18)];
  return movie('Sticker Card', '#f3e3c8', ['cover', 'make', 'done'], [sun, flower, boat, bird, open, done, change], [
    layer('Text', [0, [words('Sticker Card', 0, 130, 76, '#7a4b3a', { width: 960, align: 'center' }), words('A small app made of three frames, some buttons and a few lines of code.', 0, 232, 22, '#9b7461', { width: 960, align: 'center', bold: false })]],
    [1, [words('Stickers', 710, 60, 24, '#7a4b3a', { width: 200, align: 'center' }), words('Drag them onto the card', 700, 92, 15, '#9b7461', { width: 220, align: 'center', bold: false }),
      words('To:', 90, 84, 28, '#9b7461', { width: 60 }), words('A friend', 146, 84, 28, '#7a4b3a', { name: 'nameText', width: 420, input: true })]],
    [2, [words('', 54, 478, 24, '#7a4b3a', { name: 'doneText', width: 620, align: 'center' })]]),
    layer('Buttons', [0, [put(open, 480, 350, 'openButton')]], [1, [put(done, 810, 440, 'doneButton')]], [2, [put(change, 810, 440, 'changeButton')]]),
    layer('Stickers', [0, [put(sun, 180, 420), put(flower, 300, 460), put(boat, 660, 460), put(bird, 790, 410)]], [1, [put(sun, 765, 170, 'sun'), put(flower, 855, 170, 'flower'), put(boat, 765, 265, 'boat'), put(bird, 855, 265, 'bird')]], [2, []]),
    layer('Paper', [0, []], [1, paper]),
  ], [script(0, `
// Cover page. Press Ctrl+Enter to test the movie.
stop();
/** The stickers on the card. They stay when the movie goes to another frame. */
const card = new Sprite();
let friend = 'A friend';

openButton.on('click', () => gotoAndStop('make'));
`), script(1, `
addChild(card);
card.mouseChildren = true;
nameText.text = friend;

// Pressing a sticker in the tray puts a new one in your hand.
for (const tray of [sun, flower, boat, bird]) tray.buttonMode = true;
sun.on('mouseDown', () => add(library.create('Sun'), sun));
flower.on('mouseDown', () => add(library.create('Flower'), flower));
boat.on('mouseDown', () => add(library.create('Boat'), boat));
bird.on('mouseDown', () => add(library.create('Bird'), bird));

function add(sticker: MovieClip, tray: MovieClip) {
  card.addChild(sticker).moveTo(tray.x, tray.y);
  sticker.buttonMode = true;
  sticker.on('mouseDown', () => drag(sticker));
  drag(sticker);
}
function drag(sticker: MovieClip) {
  sticker.bringToFront();
  sticker.startDrag();
  Tween.to(sticker, { scaleX: 1.25, scaleY: 1.25 }, 120);
  stage.once('mouseUp', () => {
    sticker.stopDrag();
    Tween.to(sticker, { scaleX: 1, scaleY: 1 }, 250, { ease: Ease.back.out });
    // Outside the card is the bin.
    if (sticker.x > 680) sticker.remove();
  });
}
doneButton.on('click', () => {
  friend = nameText.text.trim() || 'A friend';
  gotoAndStop('done');
});
`), script(2, `
card.mouseChildren = false;
doneText.text = 'For ' + friend + ', with ' + card.numChildren + (card.numChildren === 1 ? ' sticker' : ' stickers');

const confetti = addChild(new ParticleEmitter({ speed: [80, 320], angle: [-160, -20], gravityY: 300, life: [1, 2], colors: [0xd1495b, 0xffc83d, 0x81b29a, 0x5fa8d3], alphaEnd: 0 }));
confetti.burst(120, 364, 300);
card.children.forEach((sticker, i) => {
  sticker.rotation = -180;
  Tween.to(sticker, { rotation: 0 }, 900, { delay: i * 120, ease: Ease.back.out });
});
changeButton.on('click', () => {
  confetti.remove();
  gotoAndStop('make');
});
`)]);
}
