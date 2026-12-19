import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { beforeAll, expect, test } from 'vitest';
import { buildPlayerTypes } from '../packages/player/player-plugin';
import { scriptInfo } from '../packages/player/src/language/info';
import { codeSnippets, snippetText } from '../apps/editor/src/code-snippets';
import { createLanguageService, type LanguageReply, type LanguageRequest, type ScriptTarget } from '../packages/player/src/language/service';
import { instance, layer, project, rectangle, symbol } from './player/build';

let service: ReturnType<typeof createLanguageService>;
const coin = symbol('Coin', [rectangle(0, 0, 10, 10)]), wheel = symbol('Wheel', [rectangle(0, 0, 10, 10)]);
const car = symbol('Car', [instance(wheel, 0, 0, { instanceName: 'frontWheel' })], { scriptClass: 'Car' });
const files = { 'Car.ts': `export class Car extends MovieClip {
  speed = 10;
  /** Go faster. */
  boost(amount: number) { this.speed += amount; this.frontWheel.rotation += 5; }
}`, 'rules.ts': 'export const gravity = 9.8;\nexport type Mode = "easy" | "hard";' };
const p = project({ duration: 5, symbols: [coin, wheel, car], layers: [layer('a', [0, [instance(car, 0, 0, { instanceName: 'car' }), instance(coin, 0, 0, { instanceName: 'coin' })]])],
  frameScripts: [{ frame: 0, source: 'let score = 0;\nlet best: Car | null = null;\nfunction add(n: number) { score += n; lateVariable = 1; }' }, { frame: 4, source: 'let lateVariable = 2;\nbest.boost(score);' }] });
const ask = <K extends LanguageRequest['kind']>(request: Extract<LanguageRequest, { kind: K }>) => service.request(request) as Extract<LanguageReply, { kind: K }>;
const frame = (n: number): ScriptTarget => ({ kind: 'frame', timeline: scriptInfo(p, files).timelines[0].id, frame: n });
/** Ask at the | in a script. */
const at = (code: string) => ({ source: code.replace('|', ''), offset: code.indexOf('|') });
const names = (code: string, target = frame(1)) => ask({ kind: 'complete', target, ...at(code) }).items.map((i) => i.name);
const wrong = (source: string, target = frame(1)) => ask({ kind: 'diagnostics', target, source }).problems.map((x) => [source.slice(x.start, x.end), x.message]);

beforeAll(() => {
  service = createLanguageService(ts, buildPlayerTypes());
  service.request({ kind: 'project', info: scriptInfo(p, files) });
});
test('suggests the timeline, its instances, project classes and the API', () => {
  expect(names('go|').slice(0, 2)).toEqual(['gotoAndPlay', 'gotoAndStop']);
  expect(names('ca|')[0]).toBe('car');
  expect(names('sco|')[0]).toBe('score');
  expect(names('new Ca|')).toEqual(expect.arrayContaining(['Car', 'Camera']));
  expect(names('car.|')).toEqual(expect.arrayContaining(['speed', 'boost', 'frontWheel', 'gotoAndPlay', 'x']));
  expect(names('car.|').some((n) => n.startsWith('_'))).toBe(false);
  expect(names(`library.create('|')`)).toEqual(expect.arrayContaining(['Coin', 'Car']));
  expect(names(`stage.on('|', () => {})`)).toEqual(expect.arrayContaining(['update', 'keyDown', 'click']));
  expect(names('this.|', { kind: 'file', path: 'Car.ts' }).length).toBe(0);
  expect(names('class A extends MovieClip { go() { this.|; } }', { kind: 'file', path: 'A.ts' })).toEqual(expect.arrayContaining(['gotoAndPlay', 'go']));
});
test('tells types and help', () => {
  const hover = ask({ kind: 'hover', target: frame(1), ...at('car.bo|ost(1)') });
  expect([hover.code, hover.text]).toEqual(['(method) Car.boost(amount: number): void', 'Go faster.']);
  // Names of the timeline explain the movie clip's member.
  const own = ask({ kind: 'hover', target: frame(1), ...at('gotoAnd|Play(3)') });
  expect(own.code).toContain('MovieClip.gotoAndPlay(frame: number | string');
  expect(own.text).toContain('play from there');
  const call = ask({ kind: 'signature', target: frame(1), ...at('car.boost(|)') });
  expect(call.signatures[0].label).toBe('boost(amount: number): void');
  expect(ask({ kind: 'details', target: frame(1), ...at('sto|'), name: 'stop' }).code).toContain('stop(): void');
  expect(ask({ kind: 'definition', target: frame(1), ...at('car.bo|ost(1)') })).toMatchObject({ place: { kind: 'file', path: 'Car.ts' }, line: 4, column: 3 });
  expect(ask({ kind: 'definition', target: frame(1), ...at('sco|re') })).toMatchObject({ place: { kind: 'frame', frame: 1 }, line: 1, column: 5 });
});
test('finds mistakes and accepts scripts that run', () => {
  expect(wrong('car.speed = "fast";')).toEqual([['car.speed', `Type 'string' is not assignable to type 'number'.`]]);
  expect(wrong('timeline.stop();')).toEqual([['timeline', expect.stringContaining('Call stop(), play() and gotoAndPlay(2) directly.')]]);
  expect(wrong('carr.x = 1;')).toEqual([['carr', expect.stringContaining(`Cannot find name 'carr'`)]]);
  expect(wrong('car.bost(1);')[0][1]).toContain('boost');
  expect(wrong('if (x > ) stop();')[0][1]).toBe('Expression expected.');
  for (const fine of [
    'score++; add(1); stop(); x = 5; this.y = 3;', 'const c = library.create("Coin"); c.value = 3; addChild(c); c.x = 4;',
    'let score = 1; function add() {}', 'await delay(100); coin.on("click", (e) => { trace(e.stageX); e.target.alpha = 0.5; });',
    'import { gravity as g } from "./rules"; const down: number = g;', 'const m: Mode = "easy"; trace(gravity, m);', 'return;', 'coin.onEnterFrame = function () { this.x += 1; };',
    'class Star extends Sprite { size = 3; } addChild(new Star());', 'root.score = 4; parent?.stop(); stage.frameRate = 30;', 'if (Keyboard.isDown("ArrowLeft") || Input.isDown("left")) car.x -= car.speed;',
    'Tween.to(car, { x: 100 }, 500, { ease: Ease.bounce.out, onComplete: () => gotoAndPlay("end") });', 'console.log(Math.max(1, 2)); for (const pad of Gamepads.all) trace(pad.leftX);',
  ]) expect([fine, wrong(fine)]).toEqual([fine, []]);
  expect(wrong('export class B extends MovieClip { target: Car; onEnterFrame() { this.target = new Car(); gotoAndStop(1); } }', { kind: 'file', path: 'B.ts' }))
    .toEqual([['gotoAndStop', expect.stringContaining('gotoAndStop')]]);
  expect(ask({ kind: 'check' }).problems).toEqual([]);
});
test('code snippets are correct code', () => {
  const things = ['playButton', 'nextButton', 'startButton', 'linkButton', 'box', 'hero', 'cursor', 'coin', 'world', 'ground'];
  const scene = project({ duration: 5, symbols: [coin], layers: [layer('a', [0, things.map((name) => instance(coin, 0, 0, { instanceName: name }))])] });
  service.request({ kind: 'project', info: scriptInfo(scene, {}) });
  const target: ScriptTarget = { kind: 'frame', timeline: scriptInfo(scene, {}).timelines[0].id, frame: 0 };
  for (const s of codeSnippets) {
    const code = snippetText(s.code), before = s.code.includes('{2:score}') ? 'let score = 1;\n' : s.code.includes('scoreText') ? 'const scoreText = new TextField();\n' : '';
    expect([s.title, wrong(before + code, code.includes('export class') ? { kind: 'file', path: 'Hero.ts' } : target)]).toEqual([s.title, []]);
  }
});
test('the examples in the scripting guide are correct code', () => {
  const html = readFileSync('apps/editor/public/docs/scripting.html', 'utf8').replace(/\r\n/g, '\n');
  const examples = [...html.matchAll(/<pre><code>([\s\S]*?)<\/code><\/pre>|<dd><code>([^<]*;)<\/code>/g)].map((m) => (m[1] ?? m[2]).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'));
  expect(examples.length).toBeGreaterThan(15);
  const things = ['playButton', 'box', 'hero', 'coin', 'world', 'ground', 'platform', 'title', 'lamp'];
  const named = ['Star', 'Coin', 'Enemy', 'Bullet'].map((name) => symbol(name, [rectangle(0, 0, 10, 10)], name === 'Enemy' ? { scriptClass: 'Enemy' } : {}));
  const guide = project({ duration: 5, symbols: named, layers: [layer('a', [0, things.map((name) => instance(named[0], 0, 0, { instanceName: name }))])] });
  const enemy = examples.find((code) => code.includes('class Enemy'))!;
  service.request({ kind: 'project', info: scriptInfo(guide, { 'Enemy.ts': enemy }) });
  const target: ScriptTarget = { kind: 'frame', timeline: scriptInfo(guide, {}).timelines[0].id, frame: 0 };
  const before = 'let score = 0, x = 0, y = 0; function start() {} function jump() {} function shoot() {} function addEnemy() {}\n';
  for (const code of examples) {
    const inFile = code.includes('export class');
    expect([code, wrong((inFile ? '' : before) + code, inFile ? { kind: 'file', path: 'Enemy.ts' } : target)]).toEqual([code, []]);
  }
  for (const [old, plain] of [['MouseEvent.CLICK', 'click'], ['Event.ENTER_FRAME', 'enterFrame']])
    expect(wrong(`hero.addEventListener(${old}, (e) => trace(e.target)); const same: '${plain}' = ${old}; new Enemy().speed = 3;`, target)).toEqual([]);
});
