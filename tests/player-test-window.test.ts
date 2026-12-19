import { expect, test } from 'vitest';
import { testMovie, testWindowPage } from '../packages/player/src/compile/publish';
import { open, openDesktop, useBrowser } from './player/browser';
import { build, instance, layer, playerParts, project, rectangle, symbol } from './player/build';

useBrowser();
const hero = symbol('Hero', [rectangle(0, 0, 40, 40)], { scriptClass: 'Hero' });
const movie = () => project({
  duration: 3, symbols: [hero], layers: [layer('a', [0, [instance(hero, 20, 20, { instanceName: 'hero' })]])],
  frameScripts: [{ frame: 0, source: `let score = 5;\ntrace('hello', { a: 1 });\nstop();` }],
});
const files = { 'Hero.ts': `export class Hero extends MovieClip {
  speed = 4;
  ticks = 0;
  onEnterFrame() {
    this.ticks++;
    if (this.ticks === 3) this.fail(1);
  }
  fail(power: number) {
    const twice = power * 2;
    trace('before', twice);
    (null as any).boom;
  }
}` };

test('output, errors that lead to their line, the console, the inspector and saved data', async () => {
  const made = await build(movie(), files, { test: true });
  expect(made.scripts.problems).toEqual([]);
  const { page, errors } = await open(testWindowPage(testMovie(made), await playerParts()));
  const output = page.getByRole('log');
  await expect.poll(() => output.innerText(), { timeout: 8000 }).toContain('TypeError');
  const text = await output.innerText();
  expect(text).toContain('hello {a: 1}');
  expect(text).toContain('before 2');
  expect(text).toMatch(/TypeError: .*Hero\.ts, line 11.*Hero\.ts, line 6/);
  // Scripts of the main timeline, the library and the API are at hand in the console.
  const console = page.getByLabel('Run a line of code');
  for (const [code, answer] of [['score + hero.speed', '9'], ['hero.x = 150', '150'], ['let b = 2; b', 'undefined'], ['1 +', 'SyntaxError: This is not a complete line of code.'], ['hero', '[Hero hero]']] as const) {
    await console.fill(code);
    await console.press('Enter');
    await expect.poll(() => output.innerText()).toContain(`› ${code}\n${answer}`);
  }
  await page.getByRole('button', { name: 'Inspect' }).click();
  await page.locator('.tree button', { hasText: 'hero' }).click();
  await expect.poll(() => page.getByLabel('x', { exact: true }).inputValue()).toBe('150');
  await page.getByLabel('x', { exact: true }).fill('90');
  await expect.poll(() => page.getByRole('spinbutton', { name: 'speed' }).inputValue()).toBe('4');
  await console.fill('hero.x');
  await console.press('Enter');
  await expect.poll(() => output.innerText()).toContain('› hero.x\n90');
  // What a test saves is there after a restart.
  await console.fill(`storage.set('best', 12)`);
  await console.press('Enter');
  await page.getByRole('button', { name: 'Restart' }).click();
  await expect.poll(() => output.innerText()).toContain('— Started —');
  await console.fill(`storage.get('best')`);
  await expect.poll(async () => { await console.fill(`storage.get('best')`); await console.press('Enter'); return output.innerText(); }).toContain(`storage.get('best')\n12`);
  expect(errors).toEqual([]);
  await page.close();
});
test('breakpoints show values, frames step one by one and endless loops end', async () => {
  const made = await build(movie(), { 'Hero.ts': files['Hero.ts'].replace('(null as any).boom;', 'while (true) power++;') }, { test: true, breakpoints: [{ place: { kind: 'file', path: 'Hero.ts' }, line: 10 }] });
  const { page } = await open(testWindowPage(testMovie(made), await playerParts()));
  await page.getByText('Paused after reaching').waitFor();
  const banner = await page.locator('.stopped').innerText();
  expect(banner).toContain('Hero.ts, line 10');
  expect(banner).toContain('called from Hero.ts, line 6');
  const values = await page.locator('dl').innerText();
  expect(values).toMatch(/twice\s+2/);
  expect(values).toMatch(/this\.ticks\s+3/);
  const output = page.getByRole('log'), ticks = async () => {
    await page.getByLabel('Run a line of code').fill('hero.ticks');
    await page.getByLabel('Run a line of code').press('Enter');
    await page.waitForTimeout(100);
    return +(await output.innerText()).trim().split('\n').at(-1)!;
  };
  await expect.poll(() => output.innerText(), { timeout: 8000 }).toContain('This loop ran for more than 3 seconds');
  const before = await ticks();
  await page.getByRole('button', { name: 'Next frame' }).click();
  expect(await ticks()).toBe(before + 1);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect.poll(ticks).toBeGreaterThan(before + 3);
  await page.close();
}, 30_000);
test('the desktop window keeps saved data and passes on places, with nothing else let through', async () => {
  const scripts = [{ frame: 0, source: `stop();
const save = SharedObject.getLocal('game');
save.data.visits = (save.data.visits ?? 0) + 1;
save.flush();
trace('visit', save.data.visits);
try { trace('network', await loadText('http://splash-script.localhost/go?made-up')); } catch { trace('no network'); }
throw Error('on purpose');` }];
  const made = await build(project({ layers: [layer('a', [0, [rectangle(0, 0, 50, 50)]])], frameScripts: scripts }), {}, { test: true });
  const html = testWindowPage(testMovie(made), await playerParts(), 'project-1'), { page, shown } = await openDesktop(html);
  const test = page.frameLocator('iframe'), output = test.getByRole('log');
  await output.getByText('visit 1').waitFor();
  await output.getByText('no network').waitFor();
  await output.getByRole('button', { name: 'Scene 1, frame 1, line 7' }).click();
  await expect.poll(() => shown).toHaveLength(1);
  expect(JSON.parse(shown[0])).toMatchObject({ place: { kind: 'frame', frame: 1 }, line: 7 });
  // The window is opened again for the next test.
  await page.reload();
  await output.getByText('visit 2').waitFor();
});
