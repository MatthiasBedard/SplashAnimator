import { test, expect } from '@playwright/test';
import { newLayer, newProject, type SymbolDefinition } from '../../packages/document/src';
import { exportHTML } from '../../packages/export-web/src';
import { symbolInstance } from '../../packages/geometry/src/symbols';

for (const container of ['held graphic', 'mapped button Up', 'offset movie button', 'nested Up button']) {
test(container + ' movies retain independent ages through a blank and reentry on stage, in Test Movie and HTML', async ({ page }) => {
  const p = newProject();
  Object.assign(p, { width: 400, height: 200, duration: 7, fps: 4 });
  const art = { id: 'art', kind: 'rectangle' as const, x: 0, y: 0, width: 40, height: 40,
    rotation: 0, fill: '#ff0000', stroke: '#000000', strokeWidth: 0, points: [] };
  const movie = { id: 'color', name: 'Color', width: 40, height: 40, shapes: [art],
    timeline: { duration: 3, keys: ['#00ff00', '#0000ff'].map((fill, i) => ({ frame: i + 1, shapes: [{ ...art, fill }] })) } };
  const child = symbolInstance(movie, 0, 0);
  child.symbolPlayback = { mode: 'movie', firstFrame: 1 };
  const localMovie = container === 'offset movie button' || container === 'nested Up button';
  const button = localMovie || container === 'mapped button Up';
  const graphic: SymbolDefinition = { id: 'held', name: 'Held', width: 40, height: 40, shapes: [child] };
  if (button) {
    graphic.shapes = [{ ...art, fill: '#ffaa00' }];
    graphic.timeline = { duration: 2, keys: [{ frame: 1, shapes: [child] }] };
    graphic.buttonStates = { up: 1, over: 0, down: 0, hit: 0 };
  }
  p.symbols = [graphic, movie];
  const left = symbolInstance(graphic, 100, 80), right = symbolInstance(graphic, 260, 80);
  left.symbolPlayback = right.symbolPlayback = { mode: 'single', firstFrame: 0 };
  const layer = p.layers[0];
  layer.keys = [{ frame: 0, shapes: [left, right] }, { frame: 2, shapes: [left] }, { frame: 4, shapes: [left, right] }];
  if (button) {
    layer.keys = [{ frame: 0, shapes: [left] }];
    const sibling = newLayer('Changing exposure');
    sibling.keys = [{ frame: 0, shapes: [right] }, { frame: 2, shapes: [] },
      { frame: 4, shapes: [right] }, { frame: 5, shapes: [right] }];
    if (localMovie) {
      let buttonInstance = symbolInstance(graphic, 0, 0);
      if (container === 'nested Up button') {
        const outer: SymbolDefinition = { ...graphic, id: 'outer', name: 'Outer',
          timeline: { duration: 2, keys: [{ frame: 1, shapes: [buttonInstance] }] } };
        p.symbols.push(outer);
        buttonInstance = symbolInstance(outer, 0, 0);
      }
      const wrapper: SymbolDefinition = { id: 'wrapper', name: 'Wrapper', width: 40, height: 40, shapes: [buttonInstance],
        timeline: { duration: 7, keys: [{ frame: 2, shapes: [] }, { frame: 4, shapes: [buttonInstance] }, { frame: 5, shapes: [buttonInstance] }] } };
      p.symbols.push(wrapper);
      const clip = symbolInstance(wrapper, 260, 80);
      clip.symbolPlayback = { mode: 'movie', firstFrame: 1 };
      sibling.keys = [{ frame: 0, shapes: [clip] }];
    }
    p.layers.push(sibling);
  }
  const mask = newLayer('Mask');
  mask.keys[0].shapes = [{ ...art, width: 400, height: 200 }];
  p.layers.push(mask);
  p.layerMasks = [{ maskLayerId: mask.id, layerIds: p.layers.slice(0, -1).map(l => l.id) }];
  type TimeWindow = typeof window & { movieMillis: number };
  await page.addInitScript(project => {
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
    const clock = window as TimeWindow;
    clock.movieMillis = 10000;
    const raf = requestAnimationFrame.bind(window);
    window.requestAnimationFrame = fn => raf(() => fn(clock.movieMillis));
  }, p);
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('1');
  const stage = page.getByLabel('Drawing stage', { exact: true });
  const saved = await page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
  const colors = ['255,0,0', '0,255,0', '0,0,255'];
  for (const mode of ['stage', 'preview', 'html', 'sequence']) {
    const exported = mode === 'html' || mode === 'sequence';
    const output = exported ? await page.context().newPage() : page;
    const origin = mode === 'stage' ? 10000 : mode === 'preview' ? 20000 : 0;
    if (mode === 'stage') await stage.press('Enter');
    if (mode === 'preview') {
      await page.evaluate(t => { (window as TimeWindow).movieMillis = t; }, origin);
      await stage.press('Control+Enter');
      await expect(page.getByText('Canvas2D fallback', { exact: true })).toBeVisible();
    }
    if (exported) {
      await output.goto('about:blank');
      await output.addInitScript(() => {
        const raf = requestAnimationFrame.bind(window);
        (window as TimeWindow).movieMillis = 0;
        window.requestAnimationFrame = fn => raf(() => fn((window as TimeWindow).movieMillis));
      });
      await output.setContent(exportHTML(p, mode === 'sequence' ? 'sequence' : undefined));
      if (mode === 'sequence') await expect(output.locator('canvas').first()).toHaveAttribute('data-capture', 'waiting');
    }
    const canvas = mode === 'stage' ? stage : mode === 'preview'
      ? page.getByRole('dialog', { name: 'Test movie' }).locator('canvas') : output.locator('canvas').first();
    for (const t of mode === 'sequence' ? [0, 1, 2, 3, 4, 5, 6] : localMovie ? [0, 1, 2, 5, 7, 14] : button ? [0, 1, 2, 4, 6, 8, 14] : [0, 1, 2, 4, 5, 6, 7]) {
      if (mode === 'sequence') {
        await canvas.dispatchEvent('capture-next');
        await expect(canvas).toHaveAttribute('data-frame', String(t));
      }
      // A late paint within the replacement frame must not shift the authored movie by a frame.
      const lateness = mode === 'stage' && t === 5 ? 70 : 0;
      await output.evaluate(ms => { (window as TimeWindow).movieMillis = ms; }, origin + t * 250 + lateness);
      const at = (t + (localMovie ? 1 : 0)) % p.duration;
      const rightAge = button
        ? (at < 2 ? Math.min(t, at) : at < 4 ? null : at === 4 ? 0 : at - 5)
        : (t < 2 ? t : t < 4 ? null : t - 4);
      await expect.poll(() => canvas.evaluate((node: HTMLCanvasElement, centered) => {
        const scale = centered ? node.width / node.getBoundingClientRect().width : 1;
        const ctx = node.getContext('2d')!;
        return [-80, 80].map(dx => Array.from(ctx.getImageData(node.width / 2 + dx * scale, node.height / 2, 1, 1).data).slice(0, 3).join(','));
      }, mode === 'stage'), { message: mode + ' at tick ' + t }).toEqual([
        colors[(1 + t) % 3], rightAge === null ? '255,255,255' : colors[(1 + rightAge) % 3],
      ]);
    }
    if (mode === 'stage') await stage.press('Enter');
    if (mode === 'preview') await page.keyboard.press('Escape');
    if (exported) await output.close();
  }
  expect(await page.evaluate(() => localStorage.getItem('splash-recovery-v1'))).toBe(saved);
});
}
