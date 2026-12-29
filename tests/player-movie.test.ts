import { expect, test } from 'vitest';
import { instance, layer, project, rectangle, symbol } from './player/build';
import { colors, play, useBrowser } from './player/browser';

useBrowser();

test('a movie with code on its timeline and classes plays', async () => {
  const hero = symbol('Hero', [rectangle(0, 0, 40, 40, '#0000ff')], { scriptClass: 'Hero' });
  const spark = symbol('Spark', [rectangle(0, 0, 10, 10, '#00ff00')]);
  const p = project({
    symbols: [hero, spark], duration: 3,
    layers: [layer('a', [0, [instance(hero, 100, 100, { instanceName: 'hero' })]]), layer('b', [0, [rectangle(0, 0, 400, 20)]])],
    frameScripts: [
      { frame: 0, source: `let count: number = 1;\nconst { a, b: [c] } = { a: 1, b: [2] };\nfunction add(n: number) { count += n; return count; }\nadd(2);\ntrace('one', count, a, c, hero.x, this.currentFrame);` },
      { frame: 1, source: `stop();\nadd(10);\ntrace('two', count, currentFrame, totalFrames);\nfor (let i = 0; i < 3; i++) { const s = library.create('Spark'); s.x = 20 * i; s.y = 200; addChild(s); }\ntrace('children', numChildren);` },
    ],
  });
  const { page, errors, logs } = await play(p, { 'Hero.ts': `import { MovieClip } from 'splash';\nimport { SPEED } from './lib/values';\nexport class Hero extends MovieClip {\n  speed = SPEED;\n  onAdded() { trace('hero added', this.speed, this.name); }\n  onUpdate(delta: number) { this.x += this.speed * delta; }\n}`, 'lib/values.ts': 'export const SPEED = 30;' });
  await page.waitForTimeout(500);
  expect(errors).toEqual([]);
  expect(logs).toEqual(['hero added 30 hero', 'one 3 1 2 100 1', 'two 13 2 3', 'children 5']);
  expect(await colors(page, [200, 10], [130, 120], [5, 205], [25, 205], [45, 205], [15, 205])).toEqual(['#ff0000', '#0000ff', '#00ff00', '#00ff00', '#00ff00', '#ffffff']);
});

test('filters, masks, blend modes, drawing, text, bitmaps and tweens from code', async () => {
  const box = symbol('Box', [rectangle(0, 0, 40, 40, '#3366ff')]);
  const p = project({ symbols: [box], layers: [layer('a', [0, [rectangle(0, 0, 400, 300, '#eeeeee')]])],
    frameScripts: [{ frame: 0, source: `
const put = (x: number, y: number, set?: (b: MovieClip) => void) => { const b = library.create('Box') as MovieClip; b.x = x; b.y = y; set?.(b); addChild(b); return b; };
put(10, 10, b => b.filters = [new BlurFilter(8, 8)]);
put(70, 10, b => b.filters = [new DropShadowFilter({ distance: 6, color: 0x000000, blurX: 6, blurY: 6 })]);
put(130, 10, b => b.filters = [new GlowFilter({ color: 0xff0000, blurX: 12, blurY: 12, strength: 2 })]);
put(190, 10, b => b.filters = [new BevelFilter({ distance: 4 })]);
put(250, 10, b => b.setTint('#ff0000', 0.5));
put(310, 10, b => b.rotation = 30);
put(10, 80, b => b.blendMode = 'multiply');
put(30, 90, b => b.blendMode = 'multiply');
put(90, 80); put(110, 90, b => b.blendMode = BlendMode.DIFFERENCE);
put(170, 80); put(190, 90, b => b.blendMode = BlendMode.OVERLAY);
put(250, 80, b => { const m = new Shape(); m.graphics.beginFill(0xffffff); m.graphics.drawCircle(20, 20, 18); m.x = 250; m.y = 80; addChild(m); b.mask = m; });
put(310, 80, b => { b.alpha = 0.5; });
graphics.lineStyle(3, 0x008800); graphics.beginFill('#ffee00'); graphics.drawRoundRect(10, 150, 60, 40, 10); graphics.endFill();
graphics.moveTo(80, 150); graphics.curveTo(110, 200, 140, 150);
const t = new TextField('Hello Splash', { size: 24, color: '#cc0000', bold: true, font: 'Arial' }); t.x = 150; t.y = 150; addChild(t);
trace(t.textWidth > 100, t.width > 100);
const bmp = new BitmapData(20, 20, true, 0); bmp.fillRect(new Rectangle(0, 0, 10, 10), 0xff00ff00); bmp.setPixel(15, 15, 0xff0000);
const bm = new Bitmap(bmp); bm.x = 320; bm.y = 150; bm.setScale(2); bm.smoothing = false; addChild(bm);
const em = new ParticleEmitter({ rate: 100, life: 1, speed: 60, color: 0xff6600, size: 6 }); em.x = 60; em.y = 250; addChild(em);
const tm = new Tilemap({ tileWidth: 16, tileHeight: 16, tiles: bmp, map: [[0, 1], [1, 0]] } as any); tm.x = 150; tm.y = 220; addChild(tm);
const moved = put(200, 220);
Tween.to(moved, { x: 340, rotation: 90 }, 0.3, Ease.quadOut).then(() => trace('tweened', moved.x));
const hidden = new Sprite(); trace(moved.hitTestObject(moved, true));
` }] });
  const { page, errors, logs } = await play(p);
  await page.waitForTimeout(900);
  expect(errors).toEqual([]);
  expect(logs).toEqual(['true true', 'true', 'tweened 340']);
  const [blur, glow, tint, both, masked, corner, half, green, clear, turned] = await colors(page, [10, 30], [128, 30], [270, 30], [120, 100], [270, 100], [252, 82], [330, 100], [325, 155], [350, 160], [320, 240]);
  expect([tint, both, masked, corner, half, green, clear, turned]).toEqual(['#99337f', '#000000', '#3366ff', '#eeeeee', '#91aaf6', '#00ff00', '#eeeeee', '#3366ff']);
  expect(blur).not.toBe('#eeeeee');
  expect(glow > '#f00000').toBe(true);
  await page.close();
});
