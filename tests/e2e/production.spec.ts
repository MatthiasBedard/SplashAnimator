import { exportHtmlFromShortcut } from './export-settings';
import { openWebExport, readWebDownload, webExportData } from './web-export-files';
import { sourceEditor, fillSource, expectSource } from './monaco-source';
import { withPendingScriptEngine } from './script-engine';
import { openExportSettings } from './export-settings';
import {createIvfWriter} from '../../packages/export-video/src/ivf';
import {encodePcm16Wav,writePcm16Wav} from '../../packages/audio/src/wav-encode';
import {decodePcm16Wav} from '../../packages/audio/src/wav';
import {pcm16WavFixture} from '../wav-fixture';
import {mixTimelinePcm} from '../../packages/audio/src/pcm';
import {prepareRgbaGif} from '../../packages/export-video/src/gif-rgba';
import {createIndexedGifChunkEncoder,encodeIndexedGif} from '../../packages/export-video/src/gif';
import { compileFrameSource } from '../../packages/scripting/src/compile';
import { build, transformWithEsbuild } from 'vite';
import { exportHTML, exportPresentationHTML } from '../../packages/export-web/src';
import { createBasicMotionSpan, splitBasicMotionSpan } from '../../packages/animation/src/motion-spans';
import { test, expect, type Page } from '@playwright/test';
import { promises as fs } from 'node:fs';
import { newProject,setFrameScript, type Project, type Vector } from '../../packages/document/src';
import { worldPoint } from '../../packages/geometry/src';
for (const mode of ['object', 'merge', 'gradient'] as const)
  test(`generated motion exports intermediate pixels and blank timing in ${mode} mode`, async ({
    page,
  }) => {
    const project = newProject();
    project.width = 200;
    project.height = 100;
    project.duration = 6;
    project.fps = 10;
    const shape: Vector = {
      id: 'motion-pixels',
      kind: 'rectangle',
      x: 20,
      y: 20,
      width: 20,
      height: 20,
      rotation: 0,
      fill: '#ff0000',
      stroke: '#000000',
      strokeWidth: 0,
      points: [],
    };
    project.layers[0].drawingMode = mode === 'gradient' ? 'object' : mode;
    project.layers[0].keys = [
      { frame: 0, shapes: [shape] },
      {
        frame: 4,
        shapes: [
          {
            ...shape,
            x: 100,
            width: 40,
            height: 40,
            cornerRadius: 10,
            fill: '#0000ff',
            transform: [3, 0, 0, 1],
          },
        ],
      },
      { frame: 5, shapes: [] },
    ];
    if (mode === 'gradient') {
      shape.gradient = {
        kind: 'linear',
        from: { x: 0, y: 0 },
        to: { x: 20, y: 0 },
        stops: [
          { offset: 0, color: '#ff0000' },
          { offset: 1, color: '#0000ff' },
        ],
      };
      project.layers[0].keys[1].shapes[0].gradient = {
        ...shape.gradient,
        from: { x: 20, y: 0 },
        to: { x: 60, y: 0 },
      };
    }
    await page.addInitScript(
      (project) =>
        localStorage.setItem(
          'splash-recovery-v1',
          JSON.stringify({ project, folder: null, manifest: null }),
        ),
      project,
    );
    await page.goto('/');
    await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
    const timeline = (await page.getByLabel('Timeline frames').boundingBox())!;
    await page.mouse.click(timeline.x + 9, timeline.y + 40);
    await page.keyboard.down('Shift');
    await page.mouse.click(timeline.x + 4 * 18 + 9, timeline.y + 40);
    await page.keyboard.up('Shift');
    await page.getByLabel('Motion interpolate scale and skew', { exact: true }).check();
    await page.getByLabel('Motion interpolate paint colors', { exact: true }).check();
    if (mode === 'gradient')
      await page.getByLabel('Motion interpolate gradient geometry', { exact: true }).check();
    await page.getByLabel('Motion interpolate primitive geometry', { exact: true }).check();
    await page.getByLabel('Motion path', { exact: true }).check();
    await page.getByLabel('Motion path even distance', { exact: true }).check();
    await page.getByLabel('Motion path Start Y', { exact: true }).fill('0');
    await page.getByLabel('Motion path End Y', { exact: true }).fill('0');
    await page.getByRole('button', { name: 'Generate motion in-betweens', exact: true }).click();
    const downloading = page.waitForEvent('download');
    await exportHtmlFromShortcut(page);
    const files = await readWebDownload(await downloading);
    const out = await page.context().newPage();
    const errors: string[] = [];
    out.on('pageerror', (error) => errors.push(error.message));
    // Drive only the animation clock; the downloaded production renderer paints real pixels.
    await out.addInitScript(() => {
      let next: FrameRequestCallback;
      window.requestAnimationFrame = (callback) => {
        next = callback; Reflect.set(window, 'exportReady', true);
        return 1;
      };
      Object.assign(window, { renderAt: (time: number) => next(time) });
    });
    await openWebExport(out, files, true); await out.waitForFunction(() => Reflect.get(window, 'exportReady'));
    async function pixels(time: number) {
      return out.evaluate((time) => {
        (window as unknown as { renderAt: (time: number) => void }).renderAt(time);
        const ctx = document.querySelector('canvas')!.getContext('2d')!;
        return [30, 70, 110, 150, 175].map((x) => [...ctx.getImageData(x, 30, 1, 1).data]);
      }, time);
    }
    const white = [255, 255, 255, 255],
      red = [255, 0, 0, 255],
      blue = [0, 0, 255, 255];
    if (mode === 'gradient') {
      const near = (actual: number[], expected: number[]) =>
        actual.forEach((v, i) => expect(Math.abs(v - expected[i])).toBeLessThanOrEqual(5));
      near((await pixels(0))[0], [121, 0, 134, 255]);
      const mid = await pixels(200);
      expect(mid[1]).toEqual(red);
      near(mid[2], [125, 0, 130, 255]);
      const end = await pixels(400);
      expect(end[3]).toEqual(red);
      near(end[4], [222, 0, 33, 255]);
      expect(await pixels(500)).toEqual([white, white, white, white, white]);
      near((await pixels(600))[0], [121, 0, 134, 255]);
    } else {
      expect(await pixels(0)).toEqual([red, white, white, white, white]);
      expect(await pixels(200)).toEqual([
        white,
        [128, 0, 128, 255],
        [128, 0, 128, 255],
        white,
        white,
      ]);
      expect(await pixels(400)).toEqual([white, white, blue, blue, blue]);
      expect(await pixels(500)).toEqual([white, white, white, white, white]);
      expect(await pixels(600)).toEqual([red, white, white, white, white]);
    }
    expect(errors).toEqual([]);
    await out.close();
  });
test('resized static text exports scaled glyphs, not just larger selection bounds', async ({
  page,
}) => {
  await page.goto('/');
  const b = (await page.getByLabel('Drawing stage').boundingBox())!;
  await page.getByRole('button', { name: 'Text', exact: true }).click();
  await page.mouse.click(b.x + 300, b.y + 180);
  await page.getByLabel('Edit text on canvas', { exact: true }).fill('Text');
  await page.getByLabel('Edit text on canvas', { exact: true }).press('Escape');
  await page.getByLabel('Selected fill').fill('#000000');
  async function inkBounds() {
    const downloading = page.waitForEvent('download');
    await exportHtmlFromShortcut(page);
    const download = await downloading;
    const files = await readWebDownload(download);
    const out = await page.context().newPage();
    await openWebExport(out, files);
    await out.locator('canvas').waitFor();
    const bounds = await out.locator('canvas').evaluate((element) => {
      const canvas = element as HTMLCanvasElement;
      const pixels = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
      let minX = canvas.width,
        minY = canvas.height,
        maxX = 0,
        maxY = 0;
      for (let y = 0; y < canvas.height; y++)
        for (let x = 0; x < canvas.width; x++) {
          const i = (y * canvas.width + x) * 4;
          if (pixels[i] < 128 && pixels[i + 3]) {
            minX = Math.min(minX, x);
            maxX = Math.max(maxX, x);
            minY = Math.min(minY, y);
            maxY = Math.max(maxY, y);
          }
        }
      return { width: maxX - minX + 1, height: maxY - minY + 1 };
    });
    await out.close();
    return bounds;
  }
  const before = await inkBounds();
  const width = Number(await page.getByLabel('Shape W', { exact: true }).inputValue());
  const height = Number(await page.getByLabel('Shape H', { exact: true }).inputValue());
  await page.getByLabel('Shape W', { exact: true }).fill(String(width * 2));
  await page.getByLabel('Shape H', { exact: true }).fill(String(height / 2));
  await page.getByLabel('Drawing stage').focus();
  const after = await inkBounds();
  expect(before.width).toBeGreaterThan(20);
  expect(after.width).toBeGreaterThan(before.width * 1.8);
  expect(after.height).toBeLessThan(before.height * 0.65);
});
async function draw(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await page.mouse.up();
}
test('production gradient export executes its packaged minified renderer', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await page.getByLabel('Drawing mode').selectOption('object');
  const b = (await page.getByLabel('Drawing stage').boundingBox())!;
  await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
  await draw(page, { x: b.x + 300, y: b.y + 170 }, { x: b.x + 540, y: b.y + 330 });
  await page.getByLabel('Fill type').selectOption('linear');
  await page.getByLabel('Gradient color 1').fill('#0000ff');
  await page.getByLabel('Gradient color 2').fill('#ff0000');
  await page.getByRole('button', { name: 'Selection', exact: true }).click();
  await page.getByLabel('Transform rotation', { exact: true }).fill('25');
  await page.getByLabel('Transform skew X', { exact: true }).fill('20');
  await page.getByRole('button', { name: 'Apply transform', exact: true }).click();
  const shape = await page.evaluate(
    () =>
      (JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project).layers[0].keys[0]
        .shapes[0],
  );
  const a = worldPoint(shape, { x: shape.width * 0.2, y: shape.height * 0.5 });
  const bPoint = worldPoint(shape, { x: shape.width * 0.8, y: shape.height * 0.5 });
  const downloading = page.waitForEvent('download');
  await exportHtmlFromShortcut(page);
  const download = await downloading,
    files = await readWebDownload(download);
  const out = await page.context().newPage();
  out.on('pageerror', (e) => errors.push(e.message));
  await openWebExport(out, files);
  await expect
    .poll(() =>
      out.locator('canvas').evaluate(
        (c, { aPoint, bPoint }) => {
          const ctx = (c as HTMLCanvasElement).getContext('2d')!,
            a = ctx.getImageData(aPoint.x, aPoint.y, 1, 1).data,
            b = ctx.getImageData(bPoint.x, bPoint.y, 1, 1).data;
          return a[2] > a[0] * 2 && b[0] > b[2] * 2;
        },
        { aPoint: a, bPoint },
      ),
    )
    .toBe(true);
  expect(errors).toEqual([]);
  await out.close();
});
test('production merge worker resolves overlapping fills from bundled assets', async ({ page }) => {
  await page.goto('/');
  const b = (await page.getByLabel('Drawing stage').boundingBox())!;
  await page.getByLabel('Drawing mode').selectOption('merge');
  await page.getByLabel('Drawing stroke width').fill('0');
  await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
  await draw(page, { x: b.x + 300, y: b.y + 170 }, { x: b.x + 500, y: b.y + 330 });
  await expect(page.locator('main')).not.toHaveAttribute('inert', '');
  await expect(page.getByText(/1 object at frame 1/)).toBeVisible();
  await draw(page, { x: b.x + 400, y: b.y + 170 }, { x: b.x + 600, y: b.y + 330 });
  await expect(page.locator('main')).not.toHaveAttribute('inert', '');
  await expect(page.getByText(/1 object at frame 1/)).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

for (const mode of ['object', 'merge'] as const)
  test(`generated stroke width exports growing outlines in ${mode} mode`, async ({ page }) => {
    const project = newProject();
    project.width = 200;
    project.height = 100;
    project.duration = 6;
    project.fps = 10;
    const shape: Vector = {
      id: 'outline',
      kind: 'rectangle',
      x: 50,
      y: 30,
      width: 100,
      height: 40,
      rotation: 0,
      fill: '#ff0000',
      fillEnabled: false,
      stroke: '#000000',
      strokeWidth: 0,
      points: [],
    };
    project.layers[0].drawingMode = mode;
    project.layers[0].keys = [
      { frame: 0, shapes: [shape] },
      { frame: 4, shapes: [{ ...shape, strokeWidth: 20 }] },
      { frame: 5, shapes: [] },
    ];
    await page.addInitScript(
      (project) =>
        localStorage.setItem(
          'splash-recovery-v1',
          JSON.stringify({ project, folder: null, manifest: null }),
        ),
      project,
    );
    await page.goto('/');
    await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
    const timeline = (await page.getByLabel('Timeline frames').boundingBox())!;
    await page.mouse.click(timeline.x + 9, timeline.y + 40);
    await page.keyboard.down('Shift');
    await page.mouse.click(timeline.x + 4 * 18 + 9, timeline.y + 40);
    await page.keyboard.up('Shift');
    await page.getByLabel('Motion interpolate stroke width', { exact: true }).check();
    await page.getByRole('button', { name: 'Generate motion in-betweens', exact: true }).click();
    const downloading = page.waitForEvent('download');
    await exportHtmlFromShortcut(page);
    const files = await readWebDownload(await downloading);
    const out = await page.context().newPage();
    await out.addInitScript(() => {
      let next: FrameRequestCallback;
      window.requestAnimationFrame = (callback) => {
        next = callback; Reflect.set(window, 'exportReady', true);
        return 1;
      };
      Object.assign(window, { renderAt: (time: number) => next(time) });
    });
    await openWebExport(out, files, true); await out.waitForFunction(() => Reflect.get(window, 'exportReady'));
    const pixels = (time: number) =>
      out.evaluate((time) => {
        (window as unknown as { renderAt: (time: number) => void }).renderAt(time);
        const ctx = document.querySelector('canvas')!.getContext('2d')!;
        return [23, 27, 50].map((y) => [...ctx.getImageData(100, y, 1, 1).data]);
      }, time);
    const white = [255, 255, 255, 255],
      black = [0, 0, 0, 255];
    expect(await pixels(0)).toEqual([white, white, white]);
    expect(await pixels(200)).toEqual([white, black, white]);
    expect(await pixels(400)).toEqual([black, black, white]);
    expect(await pixels(500)).toEqual([white, white, white]);
    expect(await pixels(600)).toEqual([white, white, white]);
    await out.close();
  });

test('main gradient basis motion generates detached rotated paint with undo', async ({ page }) => {
  const p = newProject();
  p.duration = 6;
  p.layers[0].drawingMode = 'object';
  const a: Vector = {
    id: 'basis-motion',
    kind: 'rectangle',
    x: 100,
    y: 100,
    width: 80,
    height: 80,
    rotation: 0,
    fill: '#ff0000',
    stroke: '#000000',
    strokeWidth: 0,
    points: [],
    gradient: {
      kind: 'radial',
      from: { x: 20, y: 20 },
      to: { x: 40, y: 20 },
      stops: [
        { offset: 0, color: '#ff0000' },
        { offset: 1, color: '#0000ff' },
      ],
    },
  };
  p.layers[0].keys = [
    { frame: 0, shapes: [a] },
    { frame: 4, shapes: [{ ...a, gradient: { ...a.gradient!, transform: [0, 2, -3, 1] } }] },
    { frame: 5, shapes: [] },
  ];
  await page.addInitScript(
    (project) =>
      localStorage.setItem(
        'splash-recovery-v1',
        JSON.stringify({ project, folder: null, manifest: null }),
      ),
    p,
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const timeline = (await page.getByLabel('Timeline frames').boundingBox())!;
  await page.mouse.click(timeline.x + 9, timeline.y + 40);
  await page.keyboard.down('Shift');
  await page.mouse.click(timeline.x + 4 * 18 + 9, timeline.y + 40);
  await page.keyboard.up('Shift');
  const read = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  await page.getByRole('button', { name: 'Generate motion in-betweens', exact: true }).click();
  expect(await read()).toEqual(p);
  await page.getByLabel('Motion interpolate gradient basis', { exact: true }).check();
  await page.getByRole('button', { name: 'Generate motion in-betweens', exact: true }).click();
  await expect.poll(async () => (await read()).layers[0].keys.length).toBe(6);
  const after = await read();
  const basis = after.layers[0].keys[2].shapes[0].gradient!.transform!;
  const root = Math.SQRT1_2;
  [1.5 * root, 1.5 * root, -1.5 * root, 2.5 * root].forEach((v, i) =>
    expect(basis[i]).toBeCloseTo(v, 10),
  );
  expect(after.layers[0].keys[0]).toEqual(p.layers[0].keys[0]);
  expect(after.layers[0].keys[4]).toEqual(p.layers[0].keys[1]);
  expect(after.layers[0].keys[5]).toEqual(p.layers[0].keys[2]);
  await page.getByLabel('Drawing stage').focus();
  await page.keyboard.press('Control+z');
  expect(await read()).toEqual(p);
  await page.keyboard.press('Control+Shift+z');
  expect(await read()).toEqual(after);
});

for (const mode of ['object', 'merge'] as const)
  for (const variant of ['rotated', 'radial-skew', 'mirrored-linear', 'mirrored-radial'] as const)
    test(`gradient basis motion exports ${variant} pixels in ${mode} mode`, async ({ page }) => {
      const project = newProject();
      project.width = project.height = 120;
      project.duration = 6;
      project.fps = 10;
      const shape: Vector = {
        id: 'rotating-gradient',
        kind: 'rectangle',
        x: 20,
        y: 20,
        width: 80,
        height: 80,
        rotation: 0,
        fill: '#ff0000',
        stroke: '#000000',
        strokeWidth: 0,
        points: [],
        gradient: {
          kind: variant.includes('radial') ? 'radial' : 'linear',
          from: { x: 0, y: 0 },
          to: { x: 80, y: 0 },
          stops: [
            { offset: 0, color: '#ff0000' },
            { offset: 1, color: '#0000ff' },
          ],
        },
      };
      const handedness = variant.startsWith('mirrored') ? -1 : 1;
      if (handedness < 0) shape.gradient!.transform = [1, 0, 0, -1];
      const target = structuredClone(shape);
      target.gradient!.transform =
        variant === 'rotated' ? [0, 1, -1, 0] : [2, 0, 1, 3 * handedness];
      project.layers[0].drawingMode = mode;
      project.layers[0].keys = [
        { frame: 0, shapes: [shape] },
        { frame: 4, shapes: [target] },
        { frame: 5, shapes: [] },
      ];
      await page.addInitScript(
        (project) =>
          localStorage.setItem(
            'splash-recovery-v1',
            JSON.stringify({ project, folder: null, manifest: null }),
          ),
        project,
      );
      await page.goto('/');
      await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
      const timeline = (await page.getByLabel('Timeline frames').boundingBox())!;
      await page.mouse.click(timeline.x + 9, timeline.y + 40);
      await page.keyboard.down('Shift');
      await page.mouse.click(timeline.x + 4 * 18 + 9, timeline.y + 40);
      await page.keyboard.up('Shift');
      await page.getByLabel('Motion interpolate gradient basis', { exact: true }).check();
      await page.getByRole('button', { name: 'Generate motion in-betweens', exact: true }).click();
      const downloading = page.waitForEvent('download');
      await exportHtmlFromShortcut(page);
      const files = await readWebDownload(await downloading);
      const out = await page.context().newPage();
      const errors: string[] = [];
      out.on('pageerror', (error) => errors.push(error.message));
      await out.addInitScript(() => {
        let next: FrameRequestCallback;
        window.requestAnimationFrame = (callback) => {
          next = callback; Reflect.set(window, 'exportReady', true);
          return 1;
        };
        Object.assign(window, { renderAt: (time: number) => next(time) });
      });
      await openWebExport(out, files, true); await out.waitForFunction(() => Reflect.get(window, 'exportReady'));
      const pixels = (time: number) =>
        out.evaluate((time) => {
          (window as unknown as { renderAt: (time: number) => void }).renderAt(time);
          const ctx = document.querySelector('canvas')!.getContext('2d')!;
          return [
            [80, 30],
            [30, 80],
          ].map(([x, y]) => [...ctx.getImageData(x, y, 1, 1).data]);
        }, time);
      const near = (actual: number[][], expected: number[][]) =>
        actual.forEach((pixel, i) =>
          pixel.forEach((value, channel) =>
            expect(Math.abs(value - expected[i][channel])).toBeLessThanOrEqual(3),
          ),
        );
      // Independent analytic pixel-center projection, without reading generated matrices.
      const expected = (t: number) =>
        [
          [60.5, 10.5],
          [10.5, 60.5],
        ].map(([x, y]) => {
          let localX: number, localY: number;
          if (variant === 'rotated') {
            const angle = (t * Math.PI) / 2;
            localX = Math.cos(angle) * x + Math.sin(angle) * y;
            localY = -Math.sin(angle) * x + Math.cos(angle) * y;
          } else {
            localY = y / (handedness * (1 + 2 * t));
            localX = (x - t * localY) / (1 + t);
          }
          const fraction = Math.max(
            0,
            Math.min(1, (variant.includes('radial') ? Math.hypot(localX, localY) : localX) / 80),
          );
          return [Math.round(255 * (1 - fraction)), 0, Math.round(255 * fraction), 255];
        });
      near(await pixels(0), expected(0));
      near(await pixels(200), expected(0.5));
      near(await pixels(400), expected(1));
      expect(await pixels(500)).toEqual([
        [255, 255, 255, 255],
        [255, 255, 255, 255],
      ]);
      near(await pixels(600), expected(0));
      expect(errors).toEqual([]);
      await out.close();
    });

for (const mode of ['object', 'merge'] as const)
  for (const pathMode of ['straight', 'curved-parameter', 'curved-distance'] as const)
    test(`main path tangent rotation preserves keys, history and exported pixels in ${mode} mode (${pathMode})`, async ({
      page,
    }) => {
      const p = newProject();
      p.duration = 6;
      p.fps = 10;
      const a: Vector = {
        id: 'tangent',
        kind: 'rectangle',
        x: 100,
        y: 100,
        width: 40,
        height: 20,
        rotation: 30,
        fill: '#ff0000',
        stroke: '#000000',
        strokeWidth: 0,
        points: [],
      };
      p.layers[0].drawingMode = mode;
      p.layers[0].keys = [
        { frame: 0, shapes: [a] },
        { frame: 4, shapes: [{ ...a, y: 180 }] },
        { frame: 5, shapes: [] },
      ];
      await page.addInitScript(
        (project) =>
          localStorage.setItem(
            'splash-recovery-v1',
            JSON.stringify({ project, folder: null, manifest: null }),
          ),
        p,
      );
      await page.goto('/');
      await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
      const timeline = (await page.getByLabel('Timeline frames').boundingBox())!;
      await page.mouse.click(timeline.x + 9, timeline.y + 40);
      await page.keyboard.down('Shift');
      await page.mouse.click(timeline.x + 4 * 18 + 9, timeline.y + 40);
      await page.keyboard.up('Shift');
      await page.getByLabel('Motion path', { exact: true }).check();
      await page.getByLabel('Motion path Start Y', { exact: true }).fill('0');
      await page.getByLabel('Motion path End Y', { exact: true }).fill('0');
      const curved = pathMode !== 'straight';
      if (curved) {
        await page.getByLabel('Motion path Start X', { exact: true }).fill('80');
        await page.getByLabel('Motion path End X', { exact: true }).fill('-80');
      }
      const read = () =>
        page.evaluate(
          () => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project,
        );
      await page.getByRole('button', { name: 'Generate motion in-betweens', exact: true }).click();
      expect((await read()).layers[0].keys[2].shapes[0].rotation).toBe(30);
      await page.getByLabel('Drawing stage').focus();
      await page.keyboard.press('Control+z');
      expect(await read()).toEqual(p);
      await page.getByLabel('Motion path tangent rotation', { exact: true }).check();
      if (pathMode !== 'curved-parameter')
        await page.getByLabel('Motion path even distance', { exact: true }).check();
      await page.getByRole('button', { name: 'Generate motion in-betweens', exact: true }).click();
      const after = await read();
      // Symmetric S controls give midpoint (100, 140), derivative direction (-40, 40),
      // hence heading 135 degrees in both parameter and arc-distance modes.
      const middle = after.layers[0].keys[2].shapes[0];
      expect(middle.x).toBeCloseTo(100, 8);
      expect(middle.y).toBeCloseTo(140, 8);
      expect(middle.rotation).toBeCloseTo(curved ? 165 : 120, 8);
      expect(after.layers[0].keys[0]).toEqual(p.layers[0].keys[0]);
      expect(after.layers[0].keys[4]).toEqual(p.layers[0].keys[1]);
      expect(after.layers[0].keys[5]).toEqual(p.layers[0].keys[2]);
      await page.getByLabel('Drawing stage').focus();
      await page.keyboard.press('Control+z');
      expect(await read()).toEqual(p);
      await page.keyboard.press('Control+Shift+z');
      expect(await read()).toEqual(after);
      const downloading = page.waitForEvent('download');
      await exportHtmlFromShortcut(page);
      const files = await readWebDownload(await downloading);
      const out = await page.context().newPage();
      const errors: string[] = [];
      out.on('pageerror', (error) => errors.push(error.message));
      await out.addInitScript(() => {
        let next: FrameRequestCallback;
        window.requestAnimationFrame = (callback) => {
          next = callback; Reflect.set(window, 'exportReady', true);
          return 1;
        };
        Object.assign(window, { renderAt: (time: number) => next(time) });
      });
      await openWebExport(out, files, true); await out.waitForFunction(() => Reflect.get(window, 'exportReady'));
      const pixels = (time: number) =>
        out.evaluate(
          ({ time, curved }) => {
            (window as unknown as { renderAt: (time: number) => void }).renderAt(time);
            const ctx = document.querySelector('canvas')!.getContext('2d')!;
            // Interior samples for exact endpoints and independently calculated heading.
            // The third sample would be painted if tangent rotation were missing.
            return [[112, 118], curved ? [78, 135] : [81, 152], [112, 158], [112, 198]].map(
              ([x, y]) => [...ctx.getImageData(x, y, 1, 1).data],
            );
          },
          { time, curved },
        );
      const red = [255, 0, 0, 255],
        white = [255, 255, 255, 255];
      expect(await pixels(0)).toEqual([red, white, white, white]);
      expect(await pixels(200)).toEqual([white, red, white, white]);
      expect(await pixels(400)).toEqual([white, white, white, red]);
      expect(await pixels(500)).toEqual([white, white, white, white]);
      expect(await pixels(600)).toEqual([red, white, white, white]);
      expect(errors).toEqual([]);
      await out.close();
    });

for (const hard of [false, true, 'ordered', 'paired', 'auto'] as const)
    for (const kind of ['linear', 'radial'] as const)
      test(`${"main"} motion matches gradient stops with isolated history (hard ${hard}, ${kind})`, async ({
        page,
      }) => {
        const p = newProject();
        p.duration = 6;
        const a: Vector = {
          id: 'ramp',
          kind: 'rectangle',
          x: 100,
          y: 100,
          width: 80,
          height: 80,
          rotation: 0,
          fill: '#ff0000',
          stroke: '#000000',
          strokeWidth: 0,
          points: [],
          gradient: {
            kind,
            from: { x: 0, y: 0 },
            to: { x: 80, y: 0 },
            stops: [
              { offset: 0, color: '#ff0000' },
              { offset: 1, color: '#0000ff' },
            ],
          },
        };
        const b: Vector = {
          ...a,
          gradient: {
            ...a.gradient!,
            stops: [
              { offset: 0, color: '#000000' },
              { offset: 0.5, color: '#00ff00' },
              { offset: 1, color: '#ffffff' },
            ],
          },
        };
        if (hard)
          b.gradient!.stops = [
            { offset: 0, color: '#000000' },
            { offset: 0.5, color: '#000000' },
            { offset: 0.5, color: '#ffffff' },
            { offset: 1, color: '#ffffff' },
          ];
        if (hard === 'ordered') {
          a.gradient!.stops = [
            { offset: 0, color: '#000000' },
            { offset: 0.2, color: '#000000' },
            { offset: 0.2, color: '#ffffff' },
            { offset: 1, color: '#ffffff' },
          ];
          b.gradient!.stops = [
            { offset: 0, color: '#000000' },
            { offset: 0.8, color: '#000000' },
            { offset: 0.8, color: '#ffffff' },
            { offset: 0.8, color: '#ffffff' },
            { offset: 1, color: '#ffffff' },
          ];
        }
        if (hard === 'auto')
          a.gradient!.stops = [
            { offset: 0, color: '#000000' },
            { offset: 1, color: '#ffffff' },
          ];
        {
          p.layers[0].drawingMode = 'merge';
          p.layers[0].keys = [
            { frame: 0, shapes: [a] },
            { frame: 4, shapes: [b] },
            { frame: 5, shapes: [] },
          ];
        }
        await page.addInitScript(
          (project) =>
            localStorage.setItem(
              'splash-recovery-v1',
              JSON.stringify({ project, folder: null, manifest: null }),
            ),
          p,
        );
        await page.goto('/');
        await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
        const read = () =>
          page.evaluate(
            () => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project,
          );
        {
          const timeline = (await page.getByLabel('Timeline frames').boundingBox())!;
          await page.mouse.click(timeline.x + 9, timeline.y + 40);
          await page.keyboard.down('Shift');
          await page.mouse.click(timeline.x + 4 * 18 + 9, timeline.y + 40);
          await page.keyboard.up('Shift');
        }
        const prefix = ('Motion');
        const generate = page.getByRole('button', {
          name:
            ('Generate motion in-betweens'),
          exact: true,
        });
        await page.getByLabel(`${prefix} interpolate paint colors`, { exact: true }).check();
        await generate.click();
        expect(await read()).toEqual(p);
        await page.getByLabel(`${prefix} match gradient stops`, { exact: true }).check();
        if (hard === 'ordered' || hard === 'paired' || hard === 'auto') {
          await page.getByLabel(`${prefix} match stop groups in order`, { exact: true }).check();
          await generate.click();
          expect(await read()).toEqual(p);
          await page.getByLabel(`${prefix} interpolate gradient geometry`, { exact: true }).check();
        }

        if (hard === 'auto')
          await page.getByLabel(`${prefix} gradient group pairs`, { exact: true }).fill('auto');
        if (hard === 'paired') {
          await page.getByLabel(`${prefix} gradient group pairs`, { exact: true }).fill('0:0, 1:1');
          await generate.click();
          await expect(page.getByRole('alert')).toContainText('group count');
          expect(await read()).toEqual(p);
          await page
            .getByLabel(`${prefix} gradient group pairs`, { exact: true })
            .fill('0:0, 0:1, 1:2');
        }
        await generate.click();

        await expect.poll(read).not.toEqual(p);
        const after = await read();
        const keys = (after.layers[0].keys);
        expect(keys.find((k) => k.frame === 2)!.shapes[0].gradient!.stops).toEqual(
          hard === 'auto'
            ? [
                { offset: 0, color: '#000000' },
                { offset: 0.25, color: '#000000' },
                { offset: 0.25, color: '#808080' },
                { offset: 1, color: '#ffffff' },
              ]
            : hard === 'paired'
              ? [
                  { offset: 0, color: '#800000' },
                  { offset: 0.25, color: '#800000' },
                  { offset: 0.25, color: '#ff8080' },
                  { offset: 1, color: '#8080ff' },
                ]
              : hard === 'ordered'
                ? [
                    { offset: 0, color: '#000000' },
                    { offset: 0.5, color: '#000000' },
                    { offset: 0.5, color: '#ffffff' },
                    { offset: 0.5, color: '#ffffff' },
                    { offset: 1, color: '#ffffff' },
                  ]
                : hard
                  ? [
                      { offset: 0, color: '#800000' },
                      { offset: 0.5, color: '#400040', opacity: 1 },
                      { offset: 0.5, color: '#c080c0', opacity: 1 },
                      { offset: 1, color: '#8080ff' },
                    ]
                  : [
                      { offset: 0, color: '#800000' },
                      { offset: 0.5, color: '#408040', opacity: 1 },
                      { offset: 1, color: '#8080ff' },
                    ],
        );
        if (hard !== 'auto') {
          const downloading = page.waitForEvent('download');
          await exportHtmlFromShortcut(page);
          const files = await readWebDownload(await downloading);
          const out = await page.context().newPage();
          await out.addInitScript(() => {
            let next: FrameRequestCallback;
            window.requestAnimationFrame = (callback) => {
              next = callback; Reflect.set(window, 'exportReady', true);
              return 1;
            };
            Object.assign(window, { renderAt: (time: number) => next(time) });
          });
          await openWebExport(out, files, true); await out.waitForFunction(() => Reflect.get(window, 'exportReady'));
          const pixels = await out.evaluate(
            ({ fps, kind, paired }) => {
              const render = (window as unknown as { renderAt: (time: number) => void }).renderAt;
              render(0);
              render((2 * 1000) / fps + 0.01);
              const ctx = document.querySelector('canvas')!.getContext('2d')!;
              return (paired ? [119, 120] : [139, 140]).map((x) => [
                ...ctx.getImageData(x, kind === 'radial' ? 100 : 140, 1, 1).data,
              ]);
            },
            { fps: p.fps, kind, paired: hard === 'paired' },
          );
          // Pixel centers straddle .25 for explicit pairs, otherwise .5. These expected
          // RGB values are derived from the authored ramps, not generated stops.
          const expected =
            hard === 'paired'
              ? [
                  [128, 0, 0, 255],
                  [254, 128, 129, 255],
                ]
              : hard === 'ordered'
                ? [
                    [0, 0, 0, 255],
                    [255, 255, 255, 255],
                  ]
                : hard
                  ? [
                      [65, 0, 63, 255],
                      [191, 128, 193, 255],
                    ]
                  : [
                      [65, 126, 63, 255],
                      [65, 128, 66, 255],
                    ];
          pixels.forEach((pixel, i) =>
            pixel.forEach((v, c) => expect(Math.abs(v - expected[i][c])).toBeLessThanOrEqual(2)),
          );
          await out.close();
        }
        expect(keys.find((k) => k.frame === 4)!.shapes).toEqual([b]);
        expect((keys[0].shapes)).toEqual([a]);
        await page.getByLabel('Drawing stage').focus();
        await page.keyboard.press('Control+z');
        expect(await read()).toEqual(p);
      });

test(`${"main"} path rejects an off-frame stationary tangent without changing recovery`, async ({
    page,
  }) => {
    const p = newProject();
    p.duration = 6;
    const a: Vector = {
      id: 'stationary-path',
      kind: 'rectangle',
      x: 100,
      y: 100,
      width: 30,
      height: 20,
      rotation: 0,
      fill: '#ff0000',
      stroke: '#000000',
      strokeWidth: 0,
      points: [],
    };
    p.layers[0].keys = [
        { frame: 0, shapes: [a] },
        { frame: 4, shapes: [a] },
      ];
    await page.addInitScript(
      (project) =>
        localStorage.setItem(
          'splash-recovery-v1',
          JSON.stringify({ project, folder: null, manifest: null }),
        ),
      p,
    );
    await page.goto('/');
    await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
    const read = () =>
      page.evaluate(
        () => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project,
      );
    {
      const t = (await page.getByLabel('Timeline frames').boundingBox())!;
      await page.mouse.click(t.x + 9, t.y + 40);
      await page.keyboard.down('Shift');
      await page.mouse.click(t.x + 81, t.y + 40);
      await page.keyboard.up('Shift');
    }
    const label = ('Motion path');
    await page.getByLabel(label, { exact: true }).check();
    for (const [name, value] of [
      ['Start X', '10'],
      ['End X', '-10'],
      ['Start Y', '0'],
      ['End Y', '0'],
    ])
      await page.getByLabel(`${label} ${name}`, { exact: true }).fill(value);
    await page.getByLabel(`${label} tangent rotation`, { exact: true }).check();
    const generate = page.getByRole('button', {
      name:
        ('Generate motion in-betweens'),
      exact: true,
    });
    await generate.click();
    await expect(page.getByRole('alert')).toContainText('tangent');
    expect(await read()).toEqual(p);
    await page.getByLabel(`${label} tangent rotation`, { exact: true }).uncheck();
    await generate.click();

    await expect.poll(read).not.toEqual(p);
    await page.getByLabel('Drawing stage').focus();
    await page.keyboard.press('Control+z');
    expect(await read()).toEqual(p);
  });

test(`${"main"} path keeps continuous returning headings and exact endpoint history`, async ({
    page,
  }) => {
    const p = newProject();
    p.duration = 6;
    const a: Vector = {
      id: 'stationary-path',
      kind: 'rectangle',
      x: 100,
      y: 100,
      width: 30,
      height: 20,
      rotation: 0,
      fill: '#ff0000',
      stroke: '#000000',
      strokeWidth: 0,
      points: [],
    };
    p.layers[0].keys = [
        { frame: 0, shapes: [a] },
        { frame: 4, shapes: [a] },
      ];
    await page.addInitScript(
      (project) =>
        localStorage.setItem(
          'splash-recovery-v1',
          JSON.stringify({ project, folder: null, manifest: null }),
        ),
      p,
    );
    await page.goto('/');
    await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
    const read = () =>
      page.evaluate(
        () => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project,
      );
    {
      const t = (await page.getByLabel('Timeline frames').boundingBox())!;
      await page.mouse.click(t.x + 9, t.y + 40);
      await page.keyboard.down('Shift');
      await page.mouse.click(t.x + 81, t.y + 40);
      await page.keyboard.up('Shift');
    }
    const label = ('Motion path');
    await page.getByLabel(label, { exact: true }).check();
    for (const [name, value] of [
      ['Start X', '-80'],
      ['End X', '-80'],
      ['Start Y', '80'],
      ['End Y', '-80'],
    ])
      await page.getByLabel(`${label} ${name}`, { exact: true }).fill(value);
    await page.getByLabel(`${label} tangent rotation`, { exact: true }).check();
    const generate = page.getByRole('button', {
      name:
        ('Generate motion in-betweens'),
      exact: true,
    });

    await generate.click();

    await expect.poll(read).not.toEqual(p);
    const after = await read();
    const keys = (after.layers[0].keys);
    expect(keys.find((k) => k.frame === 2)!.shapes[0].rotation).toBeCloseTo(270, 8);
    expect(keys.find((k) => k.frame === 3)!.shapes[0].rotation).toBeGreaterThan(270);
    expect(keys.find((k) => k.frame === 4)!.shapes).toEqual([a]);
    expect(keys[0].shapes).toEqual([a]);
    await page.getByLabel('Drawing stage').focus();
    await page.keyboard.press('Control+z');
    expect(await read()).toEqual(p);
    await page.keyboard.press('Control+Shift+z');
    expect(await read()).toEqual(after);
  });

for (const editor of ["main","stage"] as const) test(`${editor} path preview edits handles without early history and cancels drags`, async ({
    page,
  }) => {
    const p = newProject();
    p.duration = 6;
    const a: Vector = {
      id: 'stationary-path',
      kind: 'rectangle',
      x: 100,
      y: 100,
      width: 30,
      height: 20,
      rotation: 0,
      fill: '#ff0000',
      stroke: '#000000',
      strokeWidth: 0,
      points: [],
    };
    const b = { ...a, x: 200 };
    p.layers[0].keys = [
        { frame: 0, shapes: [a] },
        { frame: 4, shapes: [b] },
      ];
    await page.addInitScript(
      (project) =>
        localStorage.setItem(
          'splash-recovery-v1',
          JSON.stringify({ project, folder: null, manifest: null }),
        ),
      p,
    );
    await page.goto('/');
    await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
    const read = () =>
      page.evaluate(
        () => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project,
      );
    {
      const t = (await page.getByLabel('Timeline frames').boundingBox())!;
      await page.mouse.click(t.x + 9, t.y + 40);
      await page.keyboard.down('Shift');
      await page.mouse.click(t.x + 81, t.y + 40);
      await page.keyboard.up('Shift');
    }
    const label = ('Motion path');
    await page.getByLabel(label, { exact: true }).check();
    if (editor === 'stage') {
      await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('0.5');
      await page.getByLabel('Edit motion path on stage', { exact: true }).check();
    }

    const handleLabel =
      (editor === 'stage'
          ? 'Stage motion path'
          : label);
    const handle = page.getByRole('button', { name: `${handleLabel} start handle`, exact: true });
    await handle.scrollIntoViewIfNeeded();
    if (editor === 'stage' || false) {
      const stageToggle =
        editor === 'stage' ? 'Edit motion path on stage' : 'Edit symbol motion path on stage';
      expect(
        await handle.evaluate((el) => (el as SVGCircleElement).ownerSVGElement!.getScreenCTM()!.a),
      ).toBeCloseTo(editor === 'stage' ? 0.5 : 1.45, 6);
      const before = (await handle.boundingBox())!;
      await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
      await page.mouse.down();
      await page.mouse.move(before.x + before.width / 2 + 20, before.y + before.height / 2 + 10);
      await page
        .getByLabel(stageToggle, { exact: true })
        .evaluate((el) => (el as HTMLInputElement).click());
      await page.mouse.up();
      await expect(page.getByLabel(`${label} Start X`, { exact: true })).toHaveValue('0');
      expect(await read()).toEqual(p);
      await page.getByLabel(stageToggle, { exact: true }).check();
    }

    await handle.scrollIntoViewIfNeeded();
    let bounds = (await handle.boundingBox())!;
    // Picking a handle away from its center must not change the path.
    await page.mouse.click(bounds.x + bounds.width * 0.3, bounds.y + bounds.height / 2);
    await expect(page.getByLabel(`${label} Start X`, { exact: true })).toHaveValue('0');
    await expect(page.getByLabel(`${label} Start Y`, { exact: true })).toHaveValue('-100');

    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
    await page.mouse.down();
    await page.mouse.move(bounds.x + bounds.width / 2 + 24, bounds.y + bounds.height / 2 + 12);
    expect(
      Number(await page.getByLabel(`${label} Start X`, { exact: true }).inputValue()),
    ).not.toBe(0);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(page.getByLabel(`${label} Start X`, { exact: true })).toHaveValue('0');
    await expect(page.getByLabel(`${label} Start Y`, { exact: true })).toHaveValue('-100');
    bounds = (await handle.boundingBox())!;
    const expectedDelta = await handle.evaluate((element) => {
      const m = (element as SVGCircleElement).ownerSVGElement!.getScreenCTM()!;
      return { x: 30 / m.a, y: 15 / m.d };
    });
    await page.mouse.move(bounds.x + bounds.width * 0.3, bounds.y + bounds.height / 2);
    await page.mouse.down();
    await page.mouse.move(bounds.x + bounds.width * 0.3 + 30, bounds.y + bounds.height / 2 + 15);
    await page.mouse.up();
    const endHandle = page.getByRole('button', { name: `${handleLabel} end handle`, exact: true });
    await endHandle.focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Shift+ArrowDown');
    await expect(page.getByLabel(`${label} End X`, { exact: true })).toHaveValue('1');
    await expect(page.getByLabel(`${label} End Y`, { exact: true })).toHaveValue('-90');
    const sx = Number(await page.getByLabel(`${label} Start X`, { exact: true }).inputValue());
    const sy = Number(await page.getByLabel(`${label} Start Y`, { exact: true }).inputValue());
    expect(sx).toBeCloseTo(expectedDelta.x, 4);
    expect(sy).toBeCloseTo(-100 + expectedDelta.y, 4);
    expect(await read()).toEqual(p);
    const generate = page.getByRole('button', {
      name: ('Generate motion in-betweens'),
      exact: true,
    });
    await generate.click();

    await expect.poll(read).not.toEqual(p);
    const after = await read();
    const keys = (after.layers[0].keys);
    const mid = keys.find((k) => k.frame === 2)!.shapes[0];
    expect(mid.x).toBeCloseTo(150 + 0.375 * (sx + 1), 8);
    expect(mid.y).toBeCloseTo(100 + 0.375 * (sy - 90), 8);
    expect(keys.find((k) => k.frame === 4)!.shapes).toEqual([b]);
    expect(keys[0].shapes).toEqual([a]);
    await page.getByLabel('Drawing stage').focus();
    await page.keyboard.press('Control+z');
    expect(await read()).toEqual(p);
    await page.keyboard.press('Control+Shift+z');
    expect(await read()).toEqual(after);
  });

for (const curved of [false, true])
    for (const edges of [false, true])
      test(`${"main"} polygon area guard (curved ${curved}, edges ${edges}) rejects off-frame collapse without changing recovery`, async ({
        page,
      }) => {
        const p = newProject();
        p.duration = 6;
        const a: Vector = {
          id: 'stationary-path',
          kind: 'polygon',
          closed: true,
          contours: [
            [
              { x: 0, y: 0 },
              { x: 30, y: 0 },
              { x: 0, y: 20 },
            ],
          ],
          x: 100,
          y: 100,
          width: 30,
          height: 20,
          rotation: 0,
          fill: '#ff0000',
          stroke: '#000000',
          strokeWidth: 0,
          points: [],
        };
        const b: Vector = {
          ...a,
          contours: [
            [
              { x: 0, y: 0 },
              { x: -60, y: 0 },
              { x: 0, y: -40 },
            ],
          ],
        };
        if (curved) {
          for (const [item, scale] of [
            [a, 1],
            [b, -2],
          ] as const) {
            item.kind = 'bezier';
            item.contours = undefined;
            item.nodes = [
              { x: 0, y: 0, out: { x: 0, y: 20 * scale } },
              { x: 30 * scale, y: 0, in: { x: 30 * scale, y: 20 * scale } },
            ];
          }
        }
        if (edges) {
          a.contours = [
            [
              { x: 0, y: 0 },
              { x: 5, y: 0 },
              { x: 10, y: 0 },
              { x: 10, y: 10 },
              { x: 0, y: 10 },
            ],
          ];
          b.contours = structuredClone(a.contours);
          b.contours[0][0].x = 6;
          b.contours[0][1].x = 4;
          if (curved) {
            for (const item of [a, b]) {
              item.kind = 'polygon';
              item.fillRule = 'evenodd';
              delete item.nodes;
              const ring = item.contours!,
                p = ring[0][0],
                q = ring[0][1];
              p.out = { x: p.x + (q.x - p.x) / 3, y: q.x - p.x };
              q.in = { x: p.x + (2 * (q.x - p.x)) / 3, y: q.x - p.x };
            }
          }
        }
        p.layers[0].keys = [
            { frame: 0, shapes: [a] },
            { frame: 4, shapes: [b] },
          ];
        await page.addInitScript(
          (project) =>
            localStorage.setItem(
              'splash-recovery-v1',
              JSON.stringify({ project, folder: null, manifest: null }),
            ),
          p,
        );
        await page.goto('/');
        await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
        const read = () =>
          page.evaluate(
            () => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project,
          );
        {
          const t = (await page.getByLabel('Timeline frames').boundingBox())!;
          await page.mouse.click(t.x + 9, t.y + 40);
          await page.keyboard.down('Shift');
          await page.mouse.click(t.x + 81, t.y + 40);
          await page.keyboard.up('Shift');
        }
        const label = ('Motion');
        await page.getByLabel(`${label} interpolate curve nodes`, { exact: true }).check();
        await page
          .getByLabel(`${label} validate contour ${edges ? 'edges' : 'areas'}`, { exact: true })
          .check();
        const generate = page.getByRole('button', {
          name:
            ('Generate motion in-betweens'),
          exact: true,
        });
        await generate.click();
        await expect(page.getByRole('alert')).toContainText(
          edges ? 'segment collapses' : 'area collapses',
        );
        expect(await read()).toEqual(p);
        await page
          .getByLabel(`${label} validate contour ${edges ? 'edges' : 'areas'}`, { exact: true })
          .uncheck();
        await generate.click();

        await expect.poll(read).not.toEqual(p);
        await page.getByLabel('Drawing stage').focus();
        await page.keyboard.press('Control+z');
        expect(await read()).toEqual(p);
      });

for (const curved of [false, true])
    for (const reverse of [false, true])
      for (const open of curved && reverse ? [false, true] : [false])
        for (const compound of !curved && !reverse ? [false, true] : [false])
          test(`${"main"} contour start matching (curved ${curved}, reverse ${reverse}, open ${open}, compound ${compound}) preserves endpoints and undo`, async ({
            page,
          }) => {
            const p = newProject();
            p.duration = 6;
            const a: Vector = {
              id: 'stationary-path',
              kind: 'polygon',
              closed: true,
              contours: [
                [
                  { x: 0, y: 0 },
                  { x: 30, y: 0 },
                  { x: 0, y: 20 },
                ],
              ],
              x: 100,
              y: 100,
              width: 30,
              height: 20,
              rotation: 0,
              fill: '#ff0000',
              stroke: '#000000',
              strokeWidth: 0,
              points: [],
            };
            const b: Vector = {
              ...a,
              contours: [
                [
                  { x: 0, y: 0 },
                  { x: -60, y: 0 },
                  { x: 0, y: -40 },
                ],
              ],
            };
            if (curved) {
              for (const [item, scale] of [
                [a, 1],
                [b, -2],
              ] as const) {
                item.kind = 'bezier';
                item.contours = undefined;
                item.nodes = [
                  { x: 0, y: 0, out: { x: 0, y: 20 * scale } },
                  { x: 30 * scale, y: 0, in: { x: 30 * scale, y: 20 * scale } },
                ];
              }
            }
            if (open) a.closed = b.closed = false;
            const rotate = <T>(items: T[]) => [items[items.length - 1], ...items.slice(0, -1)];
            if (a.nodes) b.nodes = rotate(JSON.parse(JSON.stringify(a.nodes)));
            if (a.contours)
              b.contours = a.contours.map((ring) => rotate(JSON.parse(JSON.stringify(ring))));
            if (reverse) {
              const reverseNodes = (nodes: NonNullable<Vector['nodes']>) =>
                nodes.map((_, i) => {
                  const node = nodes[(1 - i + nodes.length) % nodes.length];
                  return {
                    x: node.x,
                    y: node.y,
                    ...(node.out ? { in: { ...node.out } } : {}),
                    ...(node.in ? { out: { ...node.in } } : {}),
                  };
                });
              if (a.nodes) b.nodes = reverseNodes(a.nodes);
              if (a.contours) b.contours = a.contours.map(reverseNodes);
            }
            if (compound) {
              const hole = [
                { x: 3, y: 3 },
                { x: 3, y: 5 },
                { x: 5, y: 5 },
                { x: 5, y: 3 },
              ];
              a.contours!.push(hole);
              b.contours!.push([hole[2], hole[1], hole[0], hole[3]]);
              b.contours!.reverse();
            }
            p.layers[0].keys = [
                { frame: 0, shapes: [a] },
                { frame: 4, shapes: [b] },
              ];
            await page.addInitScript(
              (project) =>
                localStorage.setItem(
                  'splash-recovery-v1',
                  JSON.stringify({ project, folder: null, manifest: null }),
                ),
              p,
            );
            await page.goto('/');
            await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
            const read = () =>
              page.evaluate(
                () => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project,
              );
            {
              const t = (await page.getByLabel('Timeline frames').boundingBox())!;
              await page.mouse.click(t.x + 9, t.y + 40);
              await page.keyboard.down('Shift');
              await page.mouse.click(t.x + 81, t.y + 40);
              await page.keyboard.up('Shift');
            }
            const label = ('Motion');
            await page.getByLabel(`${label} interpolate curve nodes`, { exact: true }).check();
            await page.getByLabel(`${label} validate contour areas`, { exact: true }).check();
            const generate = page.getByRole('button', {
              name:
                ('Generate motion in-betweens'),
              exact: true,
            });
            await page
              .getByLabel(`${label} contour start offset`, { exact: true })
              .fill(open ? '0' : '1');
            if (reverse)
              await page.getByLabel(`${label} reverse contour matching`, { exact: true }).check();
            if (compound) {
              await page.getByLabel(`${label} contour order`, { exact: true }).fill('0, 0');
              await generate.click();
              await expect(page.getByRole('alert')).toContainText('order');
              expect(await read()).toEqual(p);
              await page.getByLabel(`${label} contour order`, { exact: true }).fill('1, 0');
              await page.getByLabel(`${label} per-contour offsets`, { exact: true }).fill('1');
              await generate.click();
              await expect(page.getByRole('alert')).toContainText('offset count');
              expect(await read()).toEqual(p);
              await page.getByLabel(`${label} per-contour offsets`, { exact: true }).fill('1, 2');
              await page
                .getByLabel(`${label} per-contour directions`, { exact: true })
                .fill('forward');
              await generate.click();
              await expect(page.getByRole('alert')).toContainText('direction count');
              expect(await read()).toEqual(p);
              await page.getByLabel(`${label} reverse contour matching`, { exact: true }).check();
              await page
                .getByLabel(`${label} per-contour directions`, { exact: true })
                .fill('forward, reverse');
            }
            expect(await read()).toEqual(p);
            await generate.click();

            await expect.poll(read).not.toEqual(p);
            const generated = await read();
            const keys =
              (generated.layers[0].keys);
            expect(keys.map((key) => key.frame)).toEqual([0, 1, 2, 3, 4]);
            expect(keys[0].shapes).toEqual([a]);
            expect(keys[4].shapes).toEqual([b]);
            for (const key of keys.slice(1, 4)) {
              expect(key.shapes[0].nodes).toEqual(a.nodes);
              expect(key.shapes[0].contours).toEqual(a.contours);
            }

            await page.getByLabel('Drawing stage').focus();
            await page.keyboard.press('Control+z');
            expect(await read()).toEqual(p);
          });

for (const kind of ['linear', 'radial'] as const)
    test(`${"main"} ${kind} opacity weighted gradient motion preserves blue through a transparent red fade`, async ({
      page,
    }) => {
      const p = newProject();
      p.duration = 6;
      const a: Vector = {
        id: 'fade',
        kind: 'rectangle',
        x: 20,
        y: 20,
        width: 80,
        height: 80,
        rotation: 0,
        fill: '#ffffff',
        stroke: '#000000',
        strokeWidth: 0,
        points: [],
        gradient: {
          kind,
          from: { x: 0, y: 0 },
          to: { x: 80, y: 0 },
          stops: [0, 1].map((offset) => ({ offset, color: '#ff0000', opacity: 0 })),
        },
      };
      const b = structuredClone(a);
      b.gradient!.stops = [0, 1].map((offset) => ({ offset, color: '#0000ff', opacity: 1 }));
      p.layers[0].keys = [
          { frame: 0, shapes: [a] },
          { frame: 4, shapes: [b] },
        ];
      await page.addInitScript(
        (project) =>
          localStorage.setItem(
            'splash-recovery-v1',
            JSON.stringify({ project, folder: null, manifest: null }),
          ),
        p,
      );
      await page.goto('/');
      await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
      const read = () =>
        page.evaluate(
          () => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project,
        );
      {
        const box = (await page.getByLabel('Timeline frames').boundingBox())!;
        await page.mouse.click(box.x + 9, box.y + 40);
        await page.keyboard.down('Shift');
        await page.mouse.click(box.x + 81, box.y + 40);
        await page.keyboard.up('Shift');
      }
      const prefix = ('Motion');
      const generate = page.getByRole('button', {
        name:
          ('Generate motion in-betweens'),
        exact: true,
      });
      await page.getByLabel(`${prefix} opacity weighted gradients`, { exact: true }).check();
      await generate.click();
      await expect(page.getByRole('alert')).toContainText('Enable paint');
      expect(await read()).toEqual(p);
      await page.getByLabel(`${prefix} interpolate paint colors`, { exact: true }).check();
      await generate.click();

      await expect.poll(read).not.toEqual(p);
      const result = await read();
      const keys = (result.layers[0].keys);
      for (const frame of [1, 2, 3])
        expect(keys.find((k) => k.frame === frame)!.shapes[0].gradient!.stops).toEqual(
          [0, 1].map((offset) => ({ offset, color: '#0000ff', opacity: frame / 4 })),
        );
      expect(keys.find((k) => k.frame === 4)!.shapes).toEqual([b]);
      expect(keys[0].shapes).toEqual([a]);
      {
        const downloading = page.waitForEvent('download');
        await exportHtmlFromShortcut(page);
        const files = await readWebDownload(await downloading);
        const out = await page.context().newPage();
        await out.addInitScript(() => {
          let next: FrameRequestCallback;
          window.requestAnimationFrame = (callback) => {
            next = callback; Reflect.set(window, 'exportReady', true);
            return 1;
          };
          Object.assign(window, { renderAt: (time: number) => next(time) });
        });
        await openWebExport(out, files, true); await out.waitForFunction(() => Reflect.get(window, 'exportReady'));
        const pixels = await out.evaluate((fps) => {
          const render = (window as unknown as { renderAt: (time: number) => void }).renderAt;
          const ctx = document.querySelector('canvas')!.getContext('2d')!;
          return [0, 1, 2, 3, 4, 6].map((frame) => {
            render((frame * 1000) / fps + (frame ? 0.01 : 0));
            return [...ctx.getImageData(60, 60, 1, 1).data];
          });
        }, p.fps);
        // Independently composite pure blue over the authored white background.
        // Ordinary RGB interpolation would introduce red at the interior frames.
        for (const [index, alpha] of [0, 0.25, 0.5, 0.75, 1, 0].entries()) {
          const expected = [255 * (1 - alpha), 255 * (1 - alpha), 255, 255];
          pixels[index].forEach((value, channel) =>
            expect(Math.abs(value - expected[channel])).toBeLessThanOrEqual(2),
          );
        }
        await out.close();
      }
      await page.getByLabel('Drawing stage').focus();
      await page.keyboard.press('Control+z');
      await expect.poll(read).toEqual(p);
    });

for (const distance of [
    false,
    true,
    'straight-tangent',
    'straight-distance-tangent',
    'curved',
    'curved-tangent',
    'curved-distance',
    'curved-distance-tangent',
    'curved-handles',
    'curved-corners',
    'fitted',
    'guide',
    'stage-freehand',
  ] as const)
    test(`${"main"} waypoint path edits vertices without early history and cancels drags (distance ${distance})`, async ({
      page,
    }) => {
      const straightTangent = distance === 'straight-tangent' || distance === 'straight-distance-tangent';
      const straightDistance = distance === true || distance === 'straight-distance-tangent';
      const customHandles = distance === 'curved-handles' || distance === 'curved-corners';
      const distanceCurve =
        distance === 'curved-distance' || distance === 'curved-distance-tangent';
      const tangentCurve = distance === 'curved-tangent' || distance === 'curved-distance-tangent';
      // Independent uniform polynomial and dense chord inversion for test references.
      const polynomial = (t: number) => {
        const points = [
          [100, 100],
          [130, 100],
          [130, 140],
          [200, 100],
        ];
        const i = Math.min(2, Math.floor(t * 3)),
          u = t === 1 ? 1 : t * 3 - i;
        const a = points[Math.max(0, i - 1)],
          b = points[i],
          c = points[i + 1],
          d = points[Math.min(3, i + 2)];
        const axis = (k: number) =>
          0.5 *
          (2 * b[k] +
            (-a[k] + c[k]) * u +
            (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * u * u +
            (-a[k] + 3 * b[k] - 3 * c[k] + d[k]) * u * u * u);
        const v = (k: number) =>
          0.5 *
          (-a[k] +
            c[k] +
            2 * (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * u +
            3 * (-a[k] + 3 * b[k] - 3 * c[k] + d[k]) * u * u);
        const correction = customHandles && i === 0 ? 3 * (1 - u) * (1 - u) * u : 0;
        return {
          x: axis(0) + 5 * correction,
          y:
            axis(1) +
            20 * correction +
            (distance === 'curved-corners' && i === 0 ? 80 * (1 - u) * u * u : 0),
          angle: Math.atan2(v(1), v(0)),
        };
      };
      const cumulative = [0];
      let previous = polynomial(0);
      if (distanceCurve)
        for (let i = 1; i <= 30000; i++) {
          const q = polynomial(i / 30000);
          cumulative.push(cumulative[i - 1] + Math.hypot(q.x - previous.x, q.y - previous.y));
          previous = q;
        }
      const reference = (fraction: number) => {
        if (!distanceCurve || fraction === 0 || fraction === 1) return polynomial(fraction);
        const target = fraction * cumulative[30000];
        let i = 1;
        while (cumulative[i] < target) i++;
        return polynomial(
          (i - 1 + (target - cumulative[i - 1]) / (cumulative[i] - cumulative[i - 1])) / 30000,
        );
      };
      const p = newProject();
      p.duration = 6;
      const a: Vector = {
        id: 'stationary-path',
        kind: 'rectangle',
        x: 100,
        y: 100,
        width: 30,
        height: 20,
        rotation: 0,
        fill: '#ff0000',
        stroke: '#000000',
        strokeWidth: 0,
        points: [],
      };
      const b = { ...a, x: 200 };
      p.layers[0].keys = [
          { frame: 0, shapes: [a] },
          { frame: 4, shapes: [b] },
        ];
      if (distance === 'guide') {
        const source: Vector = {
          ...a,
          id: 'stage-guide',
          kind: 'path',
          fillEnabled: false,
          stroke: '#0000ff',
          strokeWidth: 1,
          points: [
            { x: 0, y: 0 },
            { x: 30, y: 0 },
            { x: 30, y: 40 },
            { x: 100, y: 0 },
          ],
        };
        const track = {
          id: 'guide-track',
          name: 'Guide',
          visible: true,
          locked: true,
          keys: [{ frame: 0, shapes: [source] }],
        };
        p.layers.push(track);
      }
      await page.addInitScript(
        (project) =>
          localStorage.setItem(
            'splash-recovery-v1',
            JSON.stringify({ project, folder: null, manifest: null }),
          ),
        p,
      );
      await page.goto('/');
      await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
      const read = () =>
        page.evaluate(
          () => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project,
        );
      {
        const t = (await page.getByLabel('Timeline frames').boundingBox())!;
        await page.mouse.click(t.x + 9, t.y + (distance === 'guide' ? 64 : 40));
        await page.keyboard.down('Shift');
        await page.mouse.click(t.x + 81, t.y + (distance === 'guide' ? 64 : 40));
        await page.keyboard.up('Shift');
      }
      const label = ('Motion path');
      await page.getByLabel(label, { exact: true }).check();
      await page.getByLabel(`${label} waypoint mode`, { exact: true }).check();
      await page.getByLabel(`${label} waypoint 1 x`, { exact: true }).fill('30');
      await page.getByLabel(`${label} waypoint 1 y`, { exact: true }).fill('0');
      await page.getByLabel(`${label} add waypoint`, { exact: true }).click();
      await page.getByLabel(`${label} waypoint 2 y`, { exact: true }).fill('40');
      await page.getByLabel(`${label} add waypoint`, { exact: true }).click();
      await page.getByLabel(`${label} remove waypoint 3`, { exact: true }).click();
      if (distance === false || distance === 'stage-freehand') {
        const saved = await read();
        const captureLabel =
          distance === 'stage-freehand'
            ? ('Stage motion path')
            : label;
        const stageToggle =
          ('Edit motion path on stage');
        if (distance === 'stage-freehand') {
          await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('0.5');
          await page.getByLabel(stageToggle, { exact: true }).check();
        }
        const preview = page.getByLabel(`${captureLabel} preview`, { exact: true });
        const draw = page.getByLabel(`${captureLabel} draw freehand`, { exact: true });
        const screen = async (x: number, y: number) =>
          preview.evaluate(
            (element, p) => {
              const q = new DOMPoint(p.x, p.y).matrixTransform(
                (element as SVGSVGElement).getScreenCTM()!,
              );
              return { x: q.x, y: q.y };
            },
            { x, y },
          );
        await draw.click();
        let a = await screen(130, 100),
          b = await screen(130, 140);
        await page.mouse.move(a.x, a.y);
        await page.mouse.down();
        await page.mouse.move(b.x, b.y);
        await expect(preview.locator('path.capture')).toHaveCount(1);
        expect(await read()).toEqual(saved);
        await page.keyboard.press('Escape');
        await page.mouse.up();
        await expect(preview.locator('path.capture')).toHaveCount(0);
        await expect(page.getByLabel(`${label} waypoint 2 y`, { exact: true })).toHaveValue('40');
        await draw.click();
        a = await screen(130, 100);
        await page.mouse.move(a.x, a.y);
        await page.mouse.down();
        await preview.dispatchEvent('pointercancel');
        await page.mouse.up();
        await expect(preview.locator('path.capture')).toHaveCount(0);
        await expect(page.getByLabel(`${label} waypoint 2 y`, { exact: true })).toHaveValue('40');
        if (distance === 'stage-freehand') {
          await draw.click();
          a = await screen(130, 100);
          await page.mouse.move(a.x, a.y);
          await page.mouse.down();
          await page.getByRole('combobox', { name: 'Zoom', exact: true }).evaluate((el) => {
              const select = el as HTMLSelectElement;
              select.value = '1';
              select.dispatchEvent(new Event('change', { bubbles: true }));
            });
          await page.mouse.move(a.x + 1, a.y + 1);
          await page.mouse.up();
          await expect(preview.locator('path.capture')).toHaveCount(0);
          await expect(page.getByRole('alert')).toContainText('View changed');
          await expect(page.getByLabel(`${label} waypoint 2 y`, { exact: true })).toHaveValue('40');
          expect(await read()).toEqual(saved);
        }
        await draw.click();
        a = await screen(130, 100);
        b = await screen(130, 140);
        await page.mouse.move(a.x, a.y);
        await page.mouse.down();
        await page.mouse.move(b.x, b.y);
        await page.mouse.up();
        await expect(preview.locator('path.capture')).toHaveCount(0);
        expect(
          Number(await page.getByLabel(`${label} waypoint 1 x`, { exact: true }).inputValue()),
        ).toBeCloseTo(30, 3);
        expect(
          Number(await page.getByLabel(`${label} waypoint 2 y`, { exact: true }).inputValue()),
        ).toBeCloseTo(40, 3);
        await expect(page.getByLabel(`${label} waypoint 3 x`, { exact: true })).toHaveCount(0);
        expect(await read()).toEqual(saved);
        if (distance === 'stage-freehand')
          await page.getByLabel(stageToggle, { exact: true }).uncheck();
        // Refine captured pointer coordinates numerically before the existing exact-pose checks.
        for (const [index, x, y] of [
          [1, 30, 0],
          [2, 30, 40],
        ]) {
          await page.getByLabel(`${label} waypoint ${index} x`, { exact: true }).fill(String(x));
          await page.getByLabel(`${label} waypoint ${index} y`, { exact: true }).fill(String(y));
        }
      }
      if (distance === 'guide') {
        const original = await read();
        await page.getByLabel(`${label} stage guide`, { exact: true }).selectOption('stage-guide');
        await page.getByLabel(`${label} use stage guide`, { exact: true }).click();
        await expect(page.getByLabel(`${label} waypoint 1 x`, { exact: true })).toHaveValue('30');
        await expect(page.getByLabel(`${label} waypoint 2 y`, { exact: true })).toHaveValue('40');
        expect(await read()).toEqual(original);
      }
      if (distance === 'fitted') {
        const beforeFit = await read();
        await page.getByLabel(`${label} fit tolerance`, { exact: true }).fill('0');
        await page.getByLabel(`${label} fit curves`, { exact: true }).click();
        await expect(page.getByRole('alert')).toContainText('tolerance');
        await expect(
          page.getByLabel(`${label} curved waypoints`, { exact: true }),
        ).not.toBeChecked();
        expect(await read()).toEqual(beforeFit);
        await page.getByLabel(`${label} fit tolerance`, { exact: true }).fill('0.25');
        await page.getByLabel(`${label} fit curves`, { exact: true }).click();
        await expect(page.getByLabel(`${label} curved waypoints`, { exact: true })).toBeChecked();
        await expect(
          page.getByLabel(`${label} independent incoming handles`, { exact: true }),
        ).toBeChecked();
        expect(await read()).toEqual(beforeFit);
      }
      if (
        typeof distance === 'string' && !straightTangent &&
        distance !== 'fitted' &&
        distance !== 'guide' &&
        distance !== 'stage-freehand'
      ) {
        await page.getByLabel(`${label} curved waypoints`, { exact: true }).check();
        await expect(page.getByLabel(`${label} preview`).locator('path.curve')).toHaveAttribute(
          'd',
          /C /,
        );
      }
      if (customHandles) {
        await page.getByLabel(`${label} custom curve handles`, { exact: true }).check();
        const custom = page.getByRole('button', {
          name: `${label} curve handle 1 handle`,
          exact: true,
        });
        await custom.focus();
        await page.keyboard.press('ArrowRight');
        await expect(page.getByLabel(`${label} curve handle 1 x`, { exact: true })).toHaveValue(
          '6',
        );
        await page.keyboard.press('ArrowLeft');
        const box = (await custom.boundingBox())!;
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width / 2 + 15, box.y + box.height / 2 + 10);
        await page.keyboard.press('Escape');
        await page.mouse.up();
        await expect(page.getByLabel(`${label} curve handle 1 x`, { exact: true })).toHaveValue(
          '5',
        );
        await page.getByLabel(`${label} curve handle 1 x`, { exact: true }).fill('10');
        await page.getByLabel(`${label} curve handle 1 y`, { exact: true }).fill('20');
        await page.getByLabel(`${label} add waypoint`, { exact: true }).click();
        await expect(page.getByLabel(`${label} curve handle 5 x`, { exact: true })).toBeVisible();
        await page.getByLabel(`${label} remove waypoint 3`, { exact: true }).click();
        await expect(page.getByLabel(`${label} curve handle 5 x`, { exact: true })).toHaveCount(0);
        await expect(page.getByLabel(`${label} curve handle 1 x`, { exact: true })).toHaveValue(
          '10',
        );
      }
      if (distance === 'curved-corners') {
        await page.getByLabel(`${label} independent incoming handles`, { exact: true }).check();
        const incoming = page.getByRole('button', {
          name: `${label} incoming 1 handle`,
          exact: true,
        });
        await incoming.focus();
        await page.keyboard.press('ArrowRight');
        await expect(page.getByLabel(`${label} incoming 1 x`, { exact: true })).toHaveValue('-4');
        await page.keyboard.press('ArrowLeft');
        const box = (await incoming.boundingBox())!;
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width / 2 + 10, box.y + box.height / 2 + 10);
        await page.keyboard.press('Escape');
        await page.mouse.up();
        await expect(page.getByLabel(`${label} incoming 1 x`, { exact: true })).toHaveValue('-5');
        await page.getByLabel(`${label} incoming 1 y`, { exact: true }).fill('20');
        await page.getByLabel(`${label} add waypoint`, { exact: true }).click();
        await expect(page.getByLabel(`${label} incoming 3 y`, { exact: true })).toBeVisible();
        await page.getByLabel(`${label} remove waypoint 3`, { exact: true }).click();
        await expect(page.getByLabel(`${label} incoming 3 y`, { exact: true })).toHaveCount(0);
        await expect(page.getByLabel(`${label} incoming 1 y`, { exact: true })).toHaveValue('20');
      }
      if (distance === 'curved-corners') {
        await page.getByLabel('Edit motion path on stage', { exact: true }).check();
        const stageIncoming = page.getByRole('button', {
          name: 'Stage motion path incoming 1 handle',
          exact: true,
        });
        await stageIncoming.focus();
        await page.keyboard.press('ArrowRight');
        await expect(page.getByLabel(`${label} incoming 1 x`, { exact: true })).toHaveValue('-4');
        await page.keyboard.press('ArrowLeft');
        await expect(page.getByLabel(`${label} incoming 1 x`, { exact: true })).toHaveValue('-5');
        expect(await read()).toEqual(p);
        await page.getByLabel('Edit motion path on stage', { exact: true }).uncheck();
      }
      const handle = page.getByRole('button', { name: `${label} waypoint 1 handle`, exact: true });
      await handle.focus();
      await page.keyboard.press('ArrowRight');
      await expect(page.getByLabel(`${label} waypoint 1 x`, { exact: true })).toHaveValue('31');
      await page.keyboard.press('ArrowLeft');
      const bounds = (await handle.boundingBox())!;
      await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
      await page.mouse.down();
      await page.mouse.move(bounds.x + bounds.width / 2 + 20, bounds.y + bounds.height / 2 + 10);
      await page.keyboard.press('Escape');
      await page.mouse.up();
      await expect(page.getByLabel(`${label} waypoint 1 x`, { exact: true })).toHaveValue('30');
      expect(await read()).toEqual(p);
      const generate = page.getByRole('button', {
        name:
          ('Generate motion in-betweens'),
        exact: true,
      });
      if (
        typeof distance === 'string' && !straightTangent &&
        distance !== 'fitted' &&
        distance !== 'guide' &&
        distance !== 'stage-freehand' &&
        distance !== 'curved-corners'
      ) {
        await page.getByLabel(`${label} waypoint 1 x`, { exact: true }).fill('0');
      }
      if (distance === 'curved-handles') {
        await page.getByLabel(`${label} curve handle 1 x`, { exact: true }).fill('0');
        await page.getByLabel(`${label} curve handle 1 y`, { exact: true }).fill('0');
      }
      if (typeof distance !== 'string' || straightTangent || distance === 'guide' || distance === 'stage-freehand')
        await page.getByLabel(`${label} waypoint 1 x`, { exact: true }).fill('0');
      await page.getByLabel(`${label} tangent rotation`, { exact: true }).check();
      await generate.click();
      await expect(page.getByRole('alert')).toContainText('tangent');
      expect(await read()).toEqual(p);
      await page.getByLabel(`${label} tangent rotation`, { exact: true }).uncheck();
      if (
        typeof distance === 'string' && !straightTangent &&
        distance !== 'fitted' &&
        distance !== 'guide' &&
        distance !== 'stage-freehand'
      )
        await page.getByLabel(`${label} waypoint 1 x`, { exact: true }).fill('30');
      if (distance === 'curved-handles') {
        await page.getByLabel(`${label} curve handle 1 x`, { exact: true }).fill('10');
        await page.getByLabel(`${label} curve handle 1 y`, { exact: true }).fill('20');
      }
      if (typeof distance !== 'string' || straightTangent || distance === 'guide' || distance === 'stage-freehand')
        await page.getByLabel(`${label} waypoint 1 x`, { exact: true }).fill('30');
      if (tangentCurve || straightTangent) await page.getByLabel(`${label} tangent rotation`, { exact: true }).check();
      if (straightDistance || distanceCurve)
        await page.getByLabel(`${label} even distance`, { exact: true }).check();
      await generate.click();

      await expect.poll(read).not.toEqual(p);
      const after = await read();
      if (distance === 'guide') {
        expect(after.layers.find((l) => l.id === 'guide-track')).toEqual(
            p.layers.find((l) => l.id === 'guide-track'),
          );
      }

      const keys = (after.layers[0].keys);
      const mid = keys.find((k) => k.frame === 2)!.shapes[0];
      const finalLength = Math.hypot(70, 40);
      const fraction = ((70 + finalLength) / 2 - 70) / finalLength;
      expect(mid.x).toBeCloseTo(
        straightDistance
          ? 130 + 70 * fraction
          : typeof distance === 'string' && !straightTangent &&
              distance !== 'fitted' &&
              distance !== 'guide' &&
              distance !== 'stage-freehand'
            ? reference(0.5).x
            : 130,
        distanceCurve ? 2 : 8,
      );
      expect(mid.y).toBeCloseTo(
        straightDistance
          ? 140 - 40 * fraction
          : typeof distance === 'string' && !straightTangent &&
              distance !== 'fitted' &&
              distance !== 'guide' &&
              distance !== 'stage-freehand'
            ? reference(0.5).y
            : 120,
        distanceCurve ? 2 : 8,
      );
      if (straightTangent) expect(mid.rotation).toBeCloseTo(straightDistance ? Math.atan2(-40, 70) * 180 / Math.PI : 90, 8);
      if (tangentCurve)
        expect(mid.rotation).toBeCloseTo(
          (reference(0.5).angle * 180) / Math.PI,
          distanceCurve ? 1 : 8,
        );
      expect(keys.find((k) => k.frame === 4)!.shapes).toEqual([b]);
      expect(keys[0].shapes).toEqual([a]);
      {
        const downloading = page.waitForEvent('download');
        await exportHtmlFromShortcut(page);
        const files = await readWebDownload(await downloading);
        const out = await page.context().newPage();
        await out.addInitScript(() => {
          let next: FrameRequestCallback;
          window.requestAnimationFrame = (callback) => {
            next = callback; Reflect.set(window, 'exportReady', true);
            return 1;
          };
          Object.assign(window, { renderAt: (time: number) => next(time) });
        });
        await openWebExport(out, files, true); await out.waitForFunction(() => Reflect.get(window, 'exportReady'));
        // Independent authored polyline arithmetic, not sampled/generated keys.
        const expected = (frame: number): [number, number] => {
          if (frame === 0 || frame === 6) return [100, 100];
          if (frame >= 4) return [200, 100];
          if (
            typeof distance === 'string' && !straightTangent &&
            distance !== 'fitted' &&
            distance !== 'guide' &&
            distance !== 'stage-freehand'
          ) {
            const p = reference(frame / 4);
            return [p.x, p.y];
          }
          if (
            distance === false || distance === 'straight-tangent' ||
            distance === 'fitted' ||
            distance === 'guide' ||
            distance === 'stage-freehand'
          ) {
            if (frame === 1) return [122.5, 100];
            if (frame === 2) return [130, 120];
            return [147.5, 130];
          }
          const travel = (frame / 4) * (70 + Math.sqrt(6500));
          if (travel <= 30) return [100 + travel, 100];
          if (travel <= 70) return [130, 100 + travel - 30];
          const part = (travel - 70) / Math.sqrt(6500);
          return [130 + 70 * part, 140 - 40 * part];
        };
        for (let frame = 0; frame <= 6; frame++) {
          const [x, y] = expected(frame);
          let angle = 0;
          if (tangentCurve && frame > 0 && frame < 4) angle = reference(frame / 4).angle;
          if (straightTangent && frame > 0 && frame < 4) {
            const segment = straightDistance
              ? ((frame / 4) * (70 + Math.hypot(70, 40)) < 30 ? 0 : (frame / 4) * (70 + Math.hypot(70, 40)) < 70 ? 1 : 2)
              : Math.floor(frame * 3 / 4);
            angle = [0, Math.PI / 2, Math.atan2(-40, 70)][segment];
          }
          const pixels = await out.evaluate(
            ({ frame, fps, x, y, angle }) => {
              (window as unknown as { renderAt: (t: number) => void }).renderAt(
                frame === 0 ? 0 : (frame * 1000) / fps + 0.01,
              );
              const ctx = document.querySelector('canvas')!.getContext('2d')!;
              return [
                [5, 5],
                [-3, 5],
                [33, 5],
                [5, 23],
              ].map(([px, py]) => [
                ...ctx.getImageData(
                  Math.floor(x + px * Math.cos(angle) - py * Math.sin(angle)),
                  Math.floor(y + px * Math.sin(angle) + py * Math.cos(angle)),
                  1,
                  1,
                ).data,
              ]);
            },
            { frame, fps: p.fps, x, y, angle },
          );
          expect(pixels).toEqual([
            [255, 0, 0, 255],
            [255, 255, 255, 255],
            [255, 255, 255, 255],
            [255, 255, 255, 255],
          ]);
        }
        await out.close();
      }
      await page.getByLabel('Drawing stage').focus();
      await page.keyboard.press('Control+z');
      expect(await read()).toEqual(p);
      await page.keyboard.press('Control+Shift+z');
      expect(await read()).toEqual(after);
    });

for (const matchLengths of [false, true])
    test(`${"main"} aligns independent tangent joins atomically with isolated history (lengths ${matchLengths})`, async ({
      page,
    }) => {
      const p = newProject();
      p.duration = 6;
      const a: Vector = {
        id: 'aligned',
        kind: 'rectangle',
        x: 100,
        y: 100,
        width: 30,
        height: 20,
        rotation: 0,
        fill: '#ff0000',
        stroke: '#000000',
        strokeWidth: 0,
        points: [],
      };
      const b = { ...a, x: 200 };
      p.layers[0].keys = [
          { frame: 0, shapes: [a] },
          { frame: 4, shapes: [b] },
        ];
      await page.addInitScript(
        (project) =>
          localStorage.setItem(
            'splash-recovery-v1',
            JSON.stringify({ project, folder: null, manifest: null }),
          ),
        p,
      );
      await page.goto('/');
      await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
      const read = () =>
        page.evaluate(
          () => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project,
        );
      {
        const t = (await page.getByLabel('Timeline frames').boundingBox())!;
        await page.mouse.click(t.x + 9, t.y + 40);
        await page.keyboard.down('Shift');
        await page.mouse.click(t.x + 81, t.y + 40);
        await page.keyboard.up('Shift');
      }
      const label = ('Motion path');
      await page.getByLabel(label, { exact: true }).check();
      await page.getByLabel(`${label} waypoint mode`, { exact: true }).check();
      await page.getByLabel(`${label} waypoint 1 y`, { exact: true }).fill('0');
      await page.getByLabel(`${label} curved waypoints`, { exact: true }).check();
      await page.getByLabel(`${label} custom curve handles`, { exact: true }).check();
      await page.getByLabel(`${label} independent incoming handles`, { exact: true }).check();
      for (const i of [1, 2, 3]) {
        await page.getByLabel(`${label} curve handle ${i} x`, { exact: true }).fill('10');
        await page.getByLabel(`${label} curve handle ${i} y`, { exact: true }).fill('0');
      }
      await page.getByLabel(`${label} incoming 1 x`, { exact: true }).fill('0');
      await page.getByLabel(`${label} incoming 1 y`, { exact: true }).fill('0');
      await page
        .getByLabel(`${label} ${matchLengths ? 'match tangent lengths' : 'align tangent joins'}`, {
          exact: true,
        })
        .click();
      await expect(page.getByRole('alert')).toContainText('nonzero');
      await expect(page.getByLabel(`${label} tangent rotation`, { exact: true })).not.toBeChecked();
      expect(await read()).toEqual(p);
      await page.getByLabel(`${label} incoming 1 y`, { exact: true }).fill('20');
      if (!matchLengths) await page.getByLabel(`${label} even distance`, { exact: true }).check();
      await page
        .getByLabel(`${label} ${matchLengths ? 'match tangent lengths' : 'align tangent joins'}`, {
          exact: true,
        })
        .click();
      await expect(page.getByRole('alert')).toHaveCount(0);
      await expect(page.getByLabel(`${label} incoming 1 x`, { exact: true })).toHaveValue(
        matchLengths ? '-10' : '-20',
      );
      await expect(page.getByLabel(`${label} tangent rotation`, { exact: true })).toBeChecked();
      expect(await read()).toEqual(p);
      await page
        .getByRole('button', {
          name:
            ('Generate motion in-betweens'),
          exact: true,
        })
        .click();

      await expect.poll(read).not.toEqual(p);
      const after = await read();
      const keys = (after.layers[0].keys);
      for (const f of [1, 2, 3]) {
        const shape = keys.find((k) => k.frame === f)!.shapes[0];
        expect(shape.x).toBeCloseTo(100 + 25 * f, 2);
        expect(shape.y).toBe(100);
        expect(shape.rotation).toBe(0);
      }
      expect(keys.find((k) => k.frame === 4)!.shapes).toEqual([b]);
      await page.getByLabel('Drawing stage').focus();
      await page.keyboard.press('Control+z');
      expect(await read()).toEqual(p);
      await page.keyboard.press('Control+Shift+z');
      expect(await read()).toEqual(after);
    });

for (const variant of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16])
    test(`${"main"} rotates outer groups rigidly with isolated history (variant ${variant})`, async ({
      page,
    }) => {
      const endX = variant >= 15 ? -1 : 2, endY = variant >= 15 ? -1 : 0.5, hx = variant >= 15 ? -2 : 0.75, hy = variant >= 15 ? 2 : 0.75;
      const shear = (variant >= 8 && variant <= 10) || variant >= 13,
        shearY = variant >= 11,
        pivotY = variant >= 9 ? 10 : 0,
        axisScaling = variant >= 5,
        nested = variant === 4,
        customPivot =
          (variant > 0 && variant < 4) || variant === 6 || variant === 7 || variant >= 9,
        scaling = variant === 2,
        saved = variant === 3 || variant === 7 || variant === 10 || variant === 12 || variant === 14 || variant === 16;
      const p = newProject();
      p.duration = 6;
      const a: Vector = {
        id: 'aligned',
        kind: 'rectangle',
        x: 100,
        y: 100,
        width: 30,
        height: 20,
        rotation: 0,
        fill: '#ff0000',
        stroke: '#000000',
        strokeWidth: 0,
        points: [],
      };
      a.groups = ['outer'];
      const second = { ...a, id: 'second', x: 140 };
      const b: Vector = { ...a, x: 200, rotation: 90 };
      const secondEnd: Vector = { ...second, x: 200, y: 140, rotation: 90 };
      if (scaling || axisScaling) {
        b.transform = [endX, shearY ? hy : 0, shear ? hx : 0, axisScaling ? endY : 2];
        secondEnd.transform = [endX, shearY ? hy : 0, shear ? hx : 0, axisScaling ? endY : 2];
        secondEnd.y = 100 + 40 * endX;
        if (shearY) secondEnd.x = 200 - 40 * hy;
      }
      if (saved) {
        a.pivot = { x: 20, y: pivotY };
        b.pivot = { x: 20, y: pivotY };
      }
      const startShapes = [a, second],
        endShapes = [b, secondEnd];
      if (nested) {
        for (const shape of [...startShapes, ...endShapes]) shape.groups = ['outer', 'left'];
        startShapes.push(
          { ...a, id: 'right-a', x: 400, groups: ['outer', 'right'] },
          { ...second, id: 'right-b', x: 440, groups: ['outer', 'right'] },
        );
        endShapes.push(
          { ...b, id: 'right-a', x: 500, rotation: -90, groups: ['outer', 'right'] },
          { ...secondEnd, id: 'right-b', x: 500, y: 60, rotation: -90, groups: ['outer', 'right'] },
        );
      }
      p.layers[0].keys = [
          { frame: 0, shapes: startShapes },
          { frame: 4, shapes: endShapes },
        ];
      await page.addInitScript(
        (project) =>
          localStorage.setItem(
            'splash-recovery-v1',
            JSON.stringify({ project, folder: null, manifest: null }),
          ),
        p,
      );
      await page.goto('/');
      await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
      const read = () =>
        page.evaluate(
          () => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project,
        );
      {
        const t = (await page.getByLabel('Timeline frames').boundingBox())!;
        await page.mouse.click(t.x + 9, t.y + 40);
        await page.keyboard.down('Shift');
        await page.mouse.click(t.x + 81, t.y + 40);
        await page.keyboard.up('Shift');
      }
      const label = ('Motion rotation');
      await page.getByLabel(`${label} rigid groups`, { exact: true }).check();
      if (nested) {
        const depth = page.getByLabel(`${label} group nesting level`, { exact: true });
        await depth.fill('2');
        await page
          .getByRole('button', {
            name:
              ('Generate motion in-betweens'),
            exact: true,
          })
          .click();
        await expect(page.getByRole('alert')).toContainText('nesting level');
        expect(await read()).toEqual(p);
        await page.getByLabel(`${label} rigid groups`, { exact: true }).uncheck();
        await page.getByLabel(`${label} rigid groups`, { exact: true }).check();
        await expect(depth).toHaveValue('0');
        await depth.fill('1');
      }
      if (scaling || axisScaling) {
        await page
          .getByLabel(`${label} ${axisScaling ? 'axis' : 'uniform'} group scale`, { exact: true })
          .check();
        await page
          .getByLabel(
            ('Motion interpolate scale and skew'),
            { exact: true },
          )
          .check();
      }
      if (shear || shearY) await page.getByLabel(`${label} group shear`, { exact: true }).check();
      let orbitPoints: number[][] = [];
      if (customPivot) {
        if (saved) await page.getByLabel(`${label} saved group pivots`, { exact: true }).check();
        else {
          await page.getByLabel(`${label} custom rigid pivot`, { exact: true }).check();
          await page.getByLabel(`${label} rigid pivot x`, { exact: true }).fill('20');
          await page.getByLabel(`${label} rigid pivot y`, { exact: true }).fill(String(pivotY));
        }
        const pathLabel = ('Motion path');
        await page.getByLabel(pathLabel, { exact: true }).check();
        const orbit = page.getByLabel(`${pathLabel} group leader orbit`, { exact: true });
        await expect(orbit).toBeVisible();
        orbitPoints = (await orbit.getAttribute('d'))!.split(/[ML]/).filter(Boolean).map(p=>p.trim().split(/\s+/).map(Number));
        expect(orbitPoints).toHaveLength(65);
        const stageToggle=page.getByLabel(('Edit motion path on stage'),{exact:true});
        await stageToggle.check();
        const stageOrbit=page.getByLabel(`Stage motion path group leader orbit`,{exact:true});
        await expect(stageOrbit).toHaveAttribute('d',(await orbit.getAttribute('d'))!);
        await stageToggle.uncheck();
        if (variant===1) {
          const original=(await orbit.getAttribute('d'))!;
          await page.getByLabel(`${pathLabel} start handle`,{exact:true}).press('ArrowRight');
          await expect(orbit).not.toHaveAttribute('d',original);
          await page.getByLabel(`${pathLabel} start handle`,{exact:true}).press('ArrowLeft');
          await expect(orbit).toHaveAttribute('d',original);
        }
      }

      expect(await read()).toEqual(p);
      await page
        .getByRole('button', {
          name:
            ('Generate motion in-betweens'),
          exact: true,
        })
        .click();

      await expect.poll(read).not.toEqual(p);
      const after = await read();
      const keys = (after.layers[0].keys);
      for (const f of [1, 2, 3]) {
        const [lead, member] = keys.find((k) => k.frame === f)!.shapes;
        const t = f / 4,
          scale = scaling || axisScaling ? 1 + t * (endX - 1) : 1,
          scaleY = axisScaling ? 1 + t * (endY - 1) : scale,
          angle = (f * Math.PI) / 8,
          offset = customPivot ? 20 : 0,
          px =
            100 + 100 * (customPivot ? 3*t*t-2*t*t*t : t) + offset * (1 - t) - pivotY * (axisScaling ? endY : scaling ? 2 : 1) * t - (shearY ? hy * offset * t : 0),
          py =
            100 - (customPivot ? 300*t*(1-t) : 0) +
            pivotY * (1 - t) +
            (offset * (scaling || axisScaling ? endX : 1) + (shear ? hx * pivotY : 0)) * t;
        for (const [shape, memberOffset] of [
          [lead, 0],
          [member, 40],
        ] as const) {
          const dx = (memberOffset - offset) * scale - (shear ? hx * t * pivotY : 0),
            dy = -pivotY * scaleY + (shearY ? hy * t * (memberOffset - offset) : 0);
          expect(shape.x).toBeCloseTo(px + dx * Math.cos(angle) - dy * Math.sin(angle), 8);
          expect(shape.y).toBeCloseTo(py + dx * Math.sin(angle) + dy * Math.cos(angle), 8);
        }
        if (customPivot) {
          expect(orbitPoints[f*16][0]).toBeCloseTo(lead.x,8);
          expect(orbitPoints[f*16][1]).toBeCloseTo(lead.y,8);
        }
        expect(Math.hypot(member.x - lead.x, member.y - lead.y)).toBeCloseTo(40 * Math.hypot(scale, shearY ? hy * t : 0), 8);
        expect(member.rotation).toBe(22.5 * f);
        if (nested) {
          const [c, d] = keys.find((k) => k.frame === f)!.shapes.slice(2);
          expect(c.x).toBe(400 + 25 * f);
          expect(c.y).toBe(100);
          expect(d.x).toBeCloseTo(c.x + 40 * Math.cos(angle), 8);
          expect(d.y).toBeCloseTo(c.y - 40 * Math.sin(angle), 8);
          expect(d.rotation).toBe(-22.5 * f);
        }
      }
      expect(keys.find((k) => k.frame === 4)!.shapes).toEqual(endShapes);
      {
        const download = page.waitForEvent('download');
        await exportHtmlFromShortcut(page);
        const files = await readWebDownload(await download);
        const out = await page.context().newPage();
        await out.addInitScript(() => {
          let next: FrameRequestCallback;
          window.requestAnimationFrame = (callback) => {
            next = callback; Reflect.set(window, 'exportReady', true);
            return 1;
          };
          Object.assign(window, { renderAt: (t: number) => next(t) });
        });
        await openWebExport(out, files, true); await out.waitForFunction(() => Reflect.get(window, 'exportReady'));
        for (const frame of [0, 1, 2, 3, 4, 5, 6]) {
          // Independent rigid transform of local rectangle sample points, never generated keys.
          const t = frame === 6 ? 0 : Math.min(frame, 4) / 4,
            angle = (t * Math.PI) / 2,
            c = (scaling || axisScaling ? 1 + t * (endX - 1) : 1) * Math.cos(angle),
            s = (scaling || axisScaling ? 1 + t * (endX - 1) : 1) * Math.sin(angle),
            offset = customPivot ? 20 : 0,
            cy = axisScaling ? (1 + t * (endY - 1)) * Math.cos(angle) : c,
            sy = axisScaling ? (1 + t * (endY - 1)) * Math.sin(angle) : s;
          const pivotX =
              100 + 100 * (customPivot ? 3*t*t-2*t*t*t : t) + offset * (1 - t) - pivotY * (axisScaling ? endY : scaling ? 2 : 1) * t - (shearY ? hy * offset * t : 0),
            worldPivotY =
              100 - (customPivot ? 300*t*(1-t) : 0) +
              pivotY * (1 - t) +
              (offset * (scaling || axisScaling ? endX : 1) + (shear ? hx * pivotY : 0)) * t;
          const samples = [0, 40].flatMap((member) =>
            [
              [5, 5, true],
              [25, 15, true],
              [5, shear && shearY ? -12 : -4, false],
              [5, shear && shearY ? 32 : 24, false],
            ].map(([x, y, inside]) => ({
              x:
                pivotX +
                (member - offset + Number(x)) * (c - (shearY ? hy * t * Math.sin(angle) : 0)) -
                (Number(y) - pivotY) * (sy - (shear ? hx * t * Math.cos(angle) : 0)),
              y:
                worldPivotY +
                (member - offset + Number(x)) * (s + (shearY ? hy * t * Math.cos(angle) : 0)) +
                (Number(y) - pivotY) * (cy + (shear ? hx * t * Math.sin(angle) : 0)),
              inside,
            })),
          );
          if (nested)
            for (const member of [0, 40]) {
              samples.push({
                x: 400 + 100 * t + (member + 5) * Math.cos(angle) + 5 * Math.sin(angle),
                y: 100 - (member + 5) * Math.sin(angle) + 5 * Math.cos(angle),
                inside: true,
              });
              samples.push({
                x: 400 + 100 * t + (member + 5) * Math.cos(angle) - 4 * Math.sin(angle),
                y: 100 - (member + 5) * Math.sin(angle) - 4 * Math.cos(angle),
                inside: false,
              });
            }
          const pixels = await out.evaluate(
            ({ time, samples }) => {
              (window as unknown as { renderAt: (t: number) => void }).renderAt(time);
              const ctx = document.querySelector('canvas')!.getContext('2d')!;
              return samples.map((p) =>
                Array.from(ctx.getImageData(Math.floor(p.x), Math.floor(p.y), 1, 1).data),
              );
            },
            { time: frame === 0 ? 0 : (frame * 1000) / p.fps + 0.01, samples },
          );
          for (let i = 0; i < samples.length; i++)
            expect(pixels[i]).toEqual(samples[i].x < 0 || samples[i].y < 0 || samples[i].x >= p.width || samples[i].y >= p.height ? [0, 0, 0, 0] : samples[i].inside ? [255, 0, 0, 255] : [255, 255, 255, 255]);
        }
        await out.close();
      }
      await page.getByLabel('Drawing stage').focus();
      await page.keyboard.press('Control+z');
      expect(await read()).toEqual(p);
      await page.keyboard.press('Control+Shift+z');
      expect(await read()).toEqual(after);
    });

for (const endpoint of [
    'restart',
    'continue',
    'hold',
    'movie',
    'nested movie',
    'graphic movie',
    'movie offset',
    'movie to graphic',
    'graphic to movie',
  ] as const)
    test(`${"main"} generates nested graphic motion without restarting playback (${endpoint})`, async ({
      page,
    }) => {
      const p = newProject();
      p.duration = 8;
      p.width = 300;
      p.height = 200;
      const rect: Vector = {
        id: 'rect',
        kind: 'rectangle',
        x: 0,
        y: 0,
        width: 20,
        height: 20,
        rotation: 0,
        fill: '#ff0000',
        stroke: '#000000',
        strokeWidth: 0,
        points: [],
      };
      const child: Vector = { ...rect, id: 'child', kind: 'symbol', symbolId: 'inner' };
      const instance: Vector = {
        ...child,
        id: 'instance',
        symbolId: 'outer',
        x: 100,
        y: 100,
        symbolPlayback: { mode: 'loop', firstFrame: 1 },
      };
      const end: Vector = {
        ...instance,
        x: 160,
        symbolPlayback: {
          mode: endpoint === 'hold' ? 'single' : 'loop',
          firstFrame: endpoint === 'restart' ? 1 : 2,
        },
      };
      if (endpoint === 'movie' || endpoint === 'nested movie' || endpoint === 'movie offset') {
        instance.symbolPlayback = { mode: 'movie', firstFrame: 1 };
        end.symbolPlayback = { mode: 'movie', firstFrame: 1 };
      }
      if (endpoint === 'movie to graphic') {
        instance.symbolPlayback = { mode: 'movie', firstFrame: 1 };
        end.symbolPlayback = { mode: 'single', firstFrame: 2 };
      }
      if (endpoint === 'graphic to movie') end.symbolPlayback = { mode: 'movie', firstFrame: 2 };
      if (endpoint === 'movie offset') end.symbolPlayback!.firstFrame = 2;
      if (endpoint === 'nested movie' || endpoint === 'graphic movie')
        child.symbolPlayback = { mode: 'movie', firstFrame: 2 };
      p.symbols = [
        {
          id: 'inner',
          name: 'Inner',
          width: 20,
          height: 20,
          shapes: [rect],
          timeline: {
            duration: 3,
            keys: [
              { frame: 1, shapes: [{ ...rect, fill: '#00ff00' }] },
              { frame: 2, shapes: [{ ...rect, fill: '#0000ff' }] },
            ],
          },
        },
        {
          id: 'outer',
          name: 'Outer',
          width: 20,
          height: 20,
          shapes: [child],
          timeline: { duration: 5, keys: [] },
        },
      ];
      p.layers[0].keys = [
          { frame: 0, shapes: [instance] },
          { frame: 6, shapes: [end] },
        ];
      await page.addInitScript(
        (project) =>
          localStorage.setItem(
            'splash-recovery-v1',
            JSON.stringify({ project, folder: null, manifest: null }),
          ),
        p,
      );
      await page.goto('/');
      await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
      const read = () =>
        page.evaluate(
          () => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project,
        );
      {
        const box = (await page.getByLabel('Timeline frames').boundingBox())!;
        await page.mouse.click(box.x + 9, box.y + 40);
        await page.keyboard.down('Shift');
        await page.mouse.click(box.x + 117, box.y + 40);
        await page.keyboard.up('Shift');
      }
      await page
        .getByRole('button', {
          name:
            ('Generate motion in-betweens'),
          exact: true,
        })
        .click();

      await expect.poll(read).not.toEqual(p);
      const after = await read();
      const keys = (after.layers[0].keys);
      for (let f = 1; f < 6; f++) {
        const shape = keys.find((k) => k.frame === f)!.shapes[0];
        expect(shape.symbolPlayback).toEqual(
          endpoint === 'movie' ||
            endpoint === 'nested movie' ||
            endpoint === 'movie offset' ||
            endpoint === 'movie to graphic'
            ? { mode: 'movie', firstFrame: 1 }
            : { mode: 'loop', firstFrame: (1 + f) % 5 },
        );
        expect(shape.x).toBeCloseTo(100 + 10 * f, 8);
      }
      expect(keys.find((k) => k.frame === 6)!.shapes).toEqual([end]);
      {
        const download = page.waitForEvent('download');
        await exportHtmlFromShortcut(page);
        const files = await readWebDownload(await download);
        const out = await page.context().newPage();
        await out.addInitScript(() => {
          let next: FrameRequestCallback;
          window.requestAnimationFrame = (cb) => {
            next = cb;
            return 1;
          };
          Object.assign(window, { renderAt: (t: number) => next(t) });
        });
        await openWebExport(out, files, true); await out.waitForFunction(() => Reflect.get(window, 'exportReady'));
        // Outer frames 1,2,3,4,0,1, then authored endpoint 1 and held endpoint 2.
        const colors = [
          [0, 255, 0, 255],
          [0, 0, 255, 255],
          [255, 0, 0, 255],
          [0, 255, 0, 255],
          [255, 0, 0, 255],
          [0, 255, 0, 255],
          [0, 255, 0, 255],
          [0, 0, 255, 255],
          [0, 255, 0, 255],
        ];
        if (endpoint === 'movie' || endpoint === 'nested movie' || endpoint === 'movie offset') {
          colors[6] = [0, 0, 255, 255];
          colors[7] = [255, 0, 0, 255];
          colors[8] = [0, 255, 0, 255];
        } else if (endpoint !== 'restart') {
          colors[6] = [0, 0, 255, 255];
          colors[7] = endpoint === 'hold' ? [0, 0, 255, 255] : [255, 0, 0, 255];
        }
        for (
          let f = 0;
          f <=
          (endpoint === 'movie' ||
          endpoint === 'nested movie' ||
          endpoint === 'movie offset' ||
          endpoint === 'movie to graphic' ||
          endpoint === 'graphic to movie'
            ? 16
            : 8);
          f++
        ) {
          const pixel = await out.evaluate(
            ({ time, x }) => {
              (window as unknown as { renderAt: (t: number) => void }).renderAt(time);
              return Array.from(
                document.querySelector('canvas')!.getContext('2d')!.getImageData(x, 105, 1, 1).data,
              );
            },
            {
              time: f === 0 ? 0 : (f * 1000) / p.fps + 0.01,
              x: 105 + Math.min(f % 8, 6) * 10,
            },
          );
          const phase = f % 8;
          if (endpoint === 'movie to graphic' || endpoint === 'graphic to movie') {
            const frame =
              phase < 6 ? (1 + phase) % 5 : endpoint === 'movie to graphic' ? 2 : 2 + phase - 6;
            expect(pixel).toEqual(
              [
                [255, 0, 0, 255],
                [0, 255, 0, 255],
                [0, 0, 255, 255],
              ][frame % 3],
            );
            continue;
          }
          expect(pixel).toEqual(
            endpoint === 'movie' || endpoint === 'nested movie' || endpoint === 'movie offset'
              ? [
                  [255, 0, 0, 255],
                  [0, 255, 0, 255],
                  [0, 0, 255, 255],
                ][
                  endpoint === 'nested movie'
                    ? (2 + f) % 3
                    : (((endpoint === 'movie offset' && f % 8 >= 6 ? 2 : 1) + f) % 5) % 3
                ]
              : endpoint === 'graphic movie'
                ? [
                    [255, 0, 0, 255],
                    [0, 255, 0, 255],
                    [0, 0, 255, 255],
                  ][(2 + f) % 3]
                : colors[f],
          );
        }
        await out.close();
      }
      await page.getByLabel('Drawing stage').focus();
      await page.keyboard.press('Control+z');
      expect(await read()).toEqual(p);
      await page.keyboard.press('Control+Shift+z');
      expect(await read()).toEqual(after);
    });

for (const variant of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    test(`${"main"} matches unequal contour motion nodes with isolated history (variant ${variant})`, async ({
      page,
    }) => {
      const hinted = variant === 1 || variant === 5 || variant === 6,
        curved = variant === 2 || variant === 3 || variant === 7,
        distance = variant === 3;
      const p = newProject();
      p.duration = 6;
      p.width = 300;
      p.height = 200;
      const a: Vector = {
        id: 'straight',
        kind: 'bezier',
        closed: false,
        x: 100,
        y: 100,
        width: 100,
        height: 50,
        rotation: 0,
        fill: '#ff0000',
        fillEnabled: false,
        stroke: '#ff0000',
        strokeWidth: 4,
        points: [],
        nodes: [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
        ],
      };
      const b: Vector = {
        ...a,
        nodes: [
          { x: 0, y: 0 },
          { x: 50, y: 0 },
          { x: 50, y: 50 },
        ],
      };
      if (hinted) {
        a.nodes = [
          { x: 0, y: 0 },
          { x: 50, y: 0 },
          { x: 100, y: 0 },
        ];
        b.nodes = [
          { x: 0, y: 0 },
          { x: 25, y: 0 },
          { x: 25, y: 25 },
          { x: 25, y: 75 },
        ];
      }
      if (curved) {
        a.nodes = [
          { x: 0, y: 0, out: { x: 0, y: 80 } },
          { x: 100, y: 0, in: { x: 100, y: 80 } },
        ];
        b.nodes = [
          { x: 0, y: 0, out: { x: 0, y: 20 } },
          { x: 50, y: 30, in: { x: 25, y: 30 }, out: { x: 75, y: 30 } },
          { x: 100, y: 0, in: { x: 100, y: 20 } },
        ];
      }
      let arcPoint = { x: 50, y: 60 };
      if (distance) {
        b.nodes = [
          { x: 0, y: 0 },
          { x: 25, y: 0 },
          { x: 100, y: 0 },
        ];
        const samples = Array.from({ length: 20001 }, (_, i) => {
          const u = i / 20000,
            q = 1 - u;
          return { x: 300 * q * u * u + 100 * u * u * u, y: 240 * q * u };
        });
        const lengths = [0];
        for (let i = 1; i < samples.length; i++)
          lengths.push(
            lengths[i - 1] +
              Math.hypot(samples[i].x - samples[i - 1].x, samples[i].y - samples[i - 1].y),
          );
        const wanted = lengths[lengths.length - 1] / 4;
        let i = 1;
        while (lengths[i] < wanted) i++;
        const t = (wanted - lengths[i - 1]) / (lengths[i] - lengths[i - 1]);
        arcPoint = {
          x: samples[i - 1].x * (1 - t) + samples[i].x * t,
          y: samples[i - 1].y * (1 - t) + samples[i].y * t,
        };
      }
      p.layers[0].keys = [
          { frame: 0, shapes: [a] },
          { frame: 4, shapes: [b] },
        ];
      await page.addInitScript(
        (project) =>
          localStorage.setItem(
            'splash-recovery-v1',
            JSON.stringify({ project, folder: null, manifest: null }),
          ),
        p,
      );
      await page.goto('/');
      await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
      const read = () =>
        page.evaluate(
          () => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project,
        );
      {
        const box = (await page.getByLabel('Timeline frames').boundingBox())!;
        await page.mouse.click(box.x + 9, box.y + 40);
        await page.keyboard.down('Shift');
        await page.mouse.click(box.x + 81, box.y + 40);
        await page.keyboard.up('Shift');
      }
      const prefix = ('Motion');
      await page.getByLabel(`${prefix} interpolate curve nodes`, { exact: true }).check();
      const generate = page.getByRole('button', {
        name:
          ('Generate motion in-betweens'),
        exact: true,
      });
      await generate.click();
      await expect(page.getByRole('alert')).toContainText('same ordered artwork');
      expect(await read()).toEqual(p);
      await page
        .getByLabel(`${prefix} match ${curved ? 'curved' : 'straight'} nodes`, { exact: true })
        .check();
      if (distance)
        await page.getByLabel(`${prefix} curved node distance`, { exact: true }).check();
      if (hinted) {
        await page.getByLabel(`${prefix} node hints`, { exact: true }).fill('2:1');
        await generate.click();
        await expect(page.getByRole('alert')).toContainText('interior anchors');
        expect(await read()).toEqual(p);
        if (variant === 6) {
          await page.getByLabel(`${prefix} node hints`, { exact: true }).fill('');
          await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('0.5');
          const toggle =
            ('Edit node hints on stage');
          const stage = ('Stage motion');
          await page.getByLabel(toggle, { exact: true }).check();
          const source = page.getByRole('button', { name: `${stage} source node 1`, exact: true });
          const circle = source.locator('circle');
          await expect(circle).toHaveAttribute('cx', '150');
          await expect(circle).toHaveAttribute('cy', '100');
          const radius = await circle.evaluate((el) => {
            const c = el as SVGCircleElement,
              m = c.getScreenCTM()!;
            return c.r.baseVal.value * Math.hypot(m.a, m.b);
          });
          expect(radius).toBeCloseTo(6, 5);
          const handleBox = (await circle.boundingBox())!;
          const canvasBox = (await page
            .getByLabel(('Drawing stage'), {
              exact: true,
            })
            .boundingBox())!;
          {
            expect(handleBox.x + handleBox.width / 2).toBeCloseTo(
              canvasBox.x + canvasBox.width / 2,
              4,
            );
            expect(handleBox.y + handleBox.height / 2).toBeCloseTo(
              canvasBox.y + canvasBox.height / 2,
              4,
            );
          }
          await source.locator('circle').click();
          await source.focus();
          await page.keyboard.press('Escape');
          await expect(source).toHaveAttribute('aria-pressed', 'false');
          await source.locator('circle').click();
          // View changes discard a partial pair before selecting the other endpoint.
          await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('1');
          await expect(source).toHaveAttribute('aria-pressed', 'false');
          await source.locator('circle').click();
          await page.getByLabel(`${stage} endpoint`, { exact: true }).selectOption('1');
          const target = page.getByRole('button', { name: `${stage} target node 1`, exact: true });
          await expect(target.locator('circle')).toHaveAttribute('cx', '125');
          await expect(target.locator('circle')).toHaveAttribute('cy', '100');
          await target.focus();
          await page.keyboard.press('Enter');
          await page.getByRole('button', { name: `${stage} add node pair`, exact: true }).click();
          await expect(page.getByLabel(`${prefix} node hints`, { exact: true })).toHaveValue('1:1');
          expect(await read()).toEqual(p);
          await page.getByLabel(toggle, { exact: true }).uncheck();
          await expect(page.getByLabel(`${stage} node preview`, { exact: true })).toHaveCount(0);
        } else if (variant === 5) {
          await page.getByLabel(`${prefix} node hints`, { exact: true }).fill('');
          await page.getByText('Choose node pairs visually', { exact: true }).click();
          await page.getByRole('button', { name: `${prefix} source node 1`, exact: true }).click();
          const targetNode = page.getByRole('button', {
            name: `${prefix} target node 1`,
            exact: true,
          });
          await targetNode.focus();
          await page.keyboard.press('Enter');
          await page.getByRole('button', { name: `${prefix} add node pair`, exact: true }).click();
          await expect(page.getByLabel(`${prefix} node hints`, { exact: true })).toHaveValue('1:1');
          expect(await read()).toEqual(p);
          // Duplicate source correspondence is rejected without changing the text or history.
          await page.getByRole('button', { name: `${prefix} source node 1`, exact: true }).click();
          await page.getByRole('button', { name: `${prefix} target node 2`, exact: true }).click();
          await page.getByRole('button', { name: `${prefix} add node pair`, exact: true }).click();
          await expect(page.getByLabel(`${prefix} node hints`, { exact: true })).toHaveValue('1:1');
          await page
            .getByRole('button', { name: `${prefix} remove node pair 1:1`, exact: true })
            .click();
          await expect(page.getByLabel(`${prefix} node hints`, { exact: true })).toHaveValue('');
          await page.getByRole('button', { name: `${prefix} source node 1`, exact: true }).click();
          await targetNode.click();
          await page.getByRole('button', { name: `${prefix} add node pair`, exact: true }).click();
        } else await page.getByLabel(`${prefix} node hints`, { exact: true }).fill('1:1');
      }
      if (variant === 7)
        await page.getByLabel(`${prefix} validate curve tangents`, { exact: true }).check();
      if (variant === 4)
        await page.getByLabel(`${prefix} validate contour contacts`, { exact: true }).check();
      await generate.click();

      await expect.poll(read).not.toEqual(p);
      const after = await read();
      const keys = (after.layers[0].keys);
      const midpoint = keys.find((k) => k.frame === 2)!.shapes[0].nodes!;
      if (curved) {
        expect(midpoint.length).toBe(3);
        if (distance) {
          expect(midpoint[1].x).toBeCloseTo((arcPoint.x + 25) / 2, 3);
          expect(midpoint[1].y).toBeCloseTo(arcPoint.y / 2, 3);
        } else expect(midpoint[1]).toMatchObject({ x: 50, y: 45 });
      } else if (hinted) {
        expect(midpoint.length).toBe(4);
        expect(midpoint[1]).toEqual({ x: 37.5, y: 0 });
        expect(midpoint[3]).toEqual({ x: 62.5, y: 37.5 });
      } else
        expect(midpoint).toEqual([
          { x: 0, y: 0 },
          { x: 50, y: 0 },
          { x: 75, y: 25 },
        ]);
      expect(keys.find((k) => k.frame === 4)!.shapes).toEqual([b]);
      {
        const download = page.waitForEvent('download');
        await exportHtmlFromShortcut(page);
        const files = await readWebDownload(await download);
        const out = await page.context().newPage();
        await out.addInitScript(() => {
          let next: FrameRequestCallback;
          window.requestAnimationFrame = (cb) => {
            next = cb;
            return 1;
          };
          Object.assign(window, { renderAt: (t: number) => next(t) });
        });
        await openWebExport(out, files, true); await out.waitForFunction(() => Reflect.get(window, 'exportReady'));
        for (let f = 0; f <= 6; f++) {
          const t = f === 6 ? 0 : Math.min(f, 4) / 4;
          const pixels = await out.evaluate(
            ({ time, x, y }) => {
              (window as unknown as { renderAt: (t: number) => void }).renderAt(time);
              const ctx = document.querySelector('canvas')!.getContext('2d')!;
              return [
                Array.from(ctx.getImageData(Math.floor(x), Math.floor(y), 1, 1).data),
                Array.from(ctx.getImageData(180, 160, 1, 1).data),
              ];
            },
            {
              time: f === 0 ? 0 : (f * 1000) / p.fps + 0.01,
              x: distance
                ? 100 + arcPoint.x * (1 - t) + 25 * t
                : curved
                  ? 150
                  : 175 - (hinted ? 50 : 25) * t,
              y: distance
                ? 100 + arcPoint.y * (1 - t)
                : curved
                  ? 160 - 30 * t
                  : 100 + (hinted ? 37.5 : 25) * t,
            },
          );
          expect(pixels).toEqual([
            [255, 0, 0, 255],
            [255, 255, 255, 255],
          ]);
        }
        await out.close();
      }
      await page.getByLabel('Drawing stage').focus();
      await page.keyboard.press('Control+z');
      expect(await read()).toEqual(p);
      await page.keyboard.press('Control+Shift+z');
      expect(await read()).toEqual(after);
    });

for (const adjacent of [false, true])
    test(`${"main"} rejects between-frame straight edge contacts without history (adjacent ${adjacent})`, async ({
      page,
    }) => {
      const p = newProject();
      p.duration = 5;
      const a: Vector = {
        id: 'contact',
        kind: 'bezier',
        x: 100,
        y: 100,
        width: 100,
        height: 100,
        rotation: 0,
        fill: '#ff0000',
        fillEnabled: false,
        stroke: '#000000',
        strokeWidth: 1,
        points: [],
        nodes: [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
          { x: 20, y: -1 },
          { x: 20, y: 1 },
        ],
      };
      const b: Vector = {
        ...a,
        nodes: [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
          { x: -100, y: -1 },
          { x: -100, y: 1 },
        ],
      };
      if (adjacent) {
        a.nodes = [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
          { x: 20, y: 1 },
        ];
        b.nodes = [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
          { x: -80, y: -4 },
        ];
      }
      p.layers[0].keys = [
          { frame: 0, shapes: [a] },
          { frame: 4, shapes: [b] },
        ];
      await page.addInitScript(
        (project) =>
          localStorage.setItem(
            'splash-recovery-v1',
            JSON.stringify({ project, folder: null, manifest: null }),
          ),
        p,
      );
      await page.goto('/');
      await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
      {
        const box = (await page.getByLabel('Timeline frames').boundingBox())!;
        await page.mouse.click(box.x + 9, box.y + 40);
        await page.keyboard.down('Shift');
        await page.mouse.click(box.x + 81, box.y + 40);
        await page.keyboard.up('Shift');
      }
      const prefix = ('Motion');
      await page.getByLabel(`${prefix} interpolate curve nodes`, { exact: true }).check();
      await page.getByLabel(`${prefix} validate contour contacts`, { exact: true }).check();
      await page
        .getByRole('button', {
          name:
            ('Generate motion in-betweens'),
          exact: true,
        })
        .click();
      await expect(page.getByRole('alert')).toContainText(adjacent ? 'retrace' : 'touch or cross');
      expect(
        await page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project),
      ).toEqual(p);
    });

for (const join of [false, true])
    test(`${"main"} rejects between-frame stationary curve tangents without history (join ${join})`, async ({
      page,
    }) => {
      const p = newProject();
      p.duration = 5;
      const a: Vector = {
        id: 'contact',
        kind: 'bezier',
        x: 100,
        y: 100,
        width: 100,
        height: 100,
        rotation: 0,
        fill: '#ff0000',
        fillEnabled: false,
        stroke: '#000000',
        strokeWidth: 1,
        points: [],
        nodes: [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
          { x: 20, y: -1 },
          { x: 20, y: 1 },
        ],
      };
      const b: Vector = {
        ...a,
        nodes: [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
          { x: -100, y: -1 },
          { x: -100, y: 1 },
        ],
      };
      a.nodes = [
        { x: 0, y: 0, out: { x: 1, y: 1 } },
        { x: 3, y: 3, in: { x: 2, y: 2 } },
      ];
      b.nodes = [
        { x: 0, y: 0, out: { x: 1, y: -4 } },
        { x: -7, y: -12, in: { x: -8, y: -8 } },
      ];
      if (join) {
        a.nodes = [
          { x: -3, y: 0, out: { x: -2, y: 0 } },
          { x: 0, y: 0, in: { x: -1, y: 0 }, out: { x: -1, y: 1 } },
          { x: -3, y: 3, in: { x: -2, y: 2 } },
        ];
        b.nodes = [
          { x: -3, y: 0, out: { x: -2, y: 0 } },
          { x: 0, y: 0, in: { x: -1, y: 0 }, out: { x: -1, y: -4 } },
          { x: -3, y: -12, in: { x: -2, y: -8 } },
        ];
      }
      p.layers[0].keys = [
          { frame: 0, shapes: [a] },
          { frame: 4, shapes: [b] },
        ];
      await page.addInitScript(
        (project) =>
          localStorage.setItem(
            'splash-recovery-v1',
            JSON.stringify({ project, folder: null, manifest: null }),
          ),
        p,
      );
      await page.goto('/');
      await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
      {
        const box = (await page.getByLabel('Timeline frames').boundingBox())!;
        await page.mouse.click(box.x + 9, box.y + 40);
        await page.keyboard.down('Shift');
        await page.mouse.click(box.x + 81, box.y + 40);
        await page.keyboard.up('Shift');
      }
      const prefix = ('Motion');
      await page.getByLabel(`${prefix} interpolate curve nodes`, { exact: true }).check();
      await page.getByLabel(`${prefix} validate curve tangents`, { exact: true }).check();
      await page
        .getByRole('button', {
          name:
            ('Generate motion in-betweens'),
          exact: true,
        })
        .click();
      await expect(page.getByRole('alert')).toContainText(join ? 'join tangents' : 'stationary');
      expect(
        await page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project),
      ).toEqual(p);
    });

for (const unsafe of [false, true])
    for (const adjacent of [false, true])
      test(`${"main"} checks continuous curved contacts (unsafe ${unsafe}, adjacent ${adjacent})`, async ({
        page,
      }) => {
        const p = newProject();
        p.duration = 5;
        const a: Vector = {
          id: 'contact',
          kind: 'bezier',
          x: 100,
          y: 100,
          width: 100,
          height: 100,
          rotation: 0,
          fill: '#ff0000',
          fillEnabled: false,
          stroke: '#000000',
          strokeWidth: 1,
          points: [],
          nodes: [
            { x: 0, y: 0 },
            { x: 10, y: 0 },
            { x: 20, y: -1 },
            { x: 20, y: 1 },
          ],
        };
        const b: Vector = {
          ...a,
          nodes: [
            { x: 0, y: 0 },
            { x: 10, y: 0 },
            { x: -100, y: -1 },
            { x: -100, y: 1 },
          ],
        };
        a.nodes = [
          { x: 0, y: 0, out: { x: 1, y: 2 } },
          { x: 3, y: 0, in: { x: 2, y: 2 } },
          { x: 3, y: 4, out: { x: 2, y: 2 } },
          { x: 0, y: 4, in: { x: 1, y: 2 } },
        ];
        b.nodes = structuredClone(a.nodes);
        if (unsafe)
          for (const node of b.nodes.slice(2))
            for (const q of [node, node.in, node.out]) if (q) q.y -= 20;
        if (adjacent) {
          const nodes = (h: number) => [
            { x: 0, y: 0, out: { x: 1, y: 2 } },
            { x: 3, y: 0, in: { x: 2, y: 2 }, out: { x: 2, y: h } },
            { x: 0, y: h, in: { x: 1, y: h } },
          ];
          a.nodes = nodes(4);
          b.nodes = nodes(unsafe ? -1 : 4);
        }
        p.layers[0].keys = [
            { frame: 0, shapes: [a] },
            { frame: 4, shapes: [b] },
          ];
        await page.addInitScript(
          (project) =>
            localStorage.setItem(
              'splash-recovery-v1',
              JSON.stringify({ project, folder: null, manifest: null }),
            ),
          p,
        );
        await page.goto('/');
        await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
        {
          const box = (await page.getByLabel('Timeline frames').boundingBox())!;
          await page.mouse.click(box.x + 9, box.y + 40);
          await page.keyboard.down('Shift');
          await page.mouse.click(box.x + 81, box.y + 40);
          await page.keyboard.up('Shift');
        }
        const prefix = ('Motion');
        await page.getByLabel(`${prefix} interpolate curve nodes`, { exact: true }).check();
        await page.getByLabel(`${prefix} validate contour contacts`, { exact: true }).check();
        await page
          .getByRole('button', {
            name:
              ('Generate motion in-betweens'),
            exact: true,
          })
          .click();
        if (unsafe) {
          await expect(page.getByRole('alert')).toContainText('Curve segments');
          expect(
            await page.evaluate(
              () => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project,
            ),
          ).toEqual(p);
        } else {
          await expect
            .poll(
              async () =>
                (
                  await page.evaluate(
                    () => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project,
                  )
                ).layers[0].keys.length,
            )
            .toBe(5);
          await page.keyboard.press('Control+z');
          await expect
            .poll(
              async () =>
                (
                  await page.evaluate(
                    () => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project,
                  )
                ).layers[0].keys.length,
            )
            .toBe(2);
        }
      });

for (const unsafe of [false, true])
    test(`${"main"} checks single-cubic self-contact (unsafe ${unsafe})`, async ({ page }) => {
      const p = newProject();
      p.duration = 5;
      const a: Vector = {
        id: 'contact',
        kind: 'bezier',
        x: 100,
        y: 100,
        width: 100,
        height: 100,
        rotation: 0,
        fill: '#ff0000',
        fillEnabled: false,
        stroke: '#000000',
        strokeWidth: 1,
        points: [],
        nodes: [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
          { x: 20, y: -1 },
          { x: 20, y: 1 },
        ],
      };
      const b: Vector = {
        ...a,
        nodes: [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
          { x: -100, y: -1 },
          { x: -100, y: 1 },
        ],
      };
      a.nodes = [
        { x: 0, y: 0, out: { x: 11 / 48, y: 0 } },
        { x: 3 / 16, y: 1, in: { x: -1 / 24, y: 1 / 3 } },
      ];
      b.nodes = structuredClone(a.nodes);
      if (unsafe)
        b.nodes = [
          { x: 0, y: 0, out: { x: 11 / 48, y: -5 / 3 } },
          { x: 3 / 16, y: -4, in: { x: -1 / 24, y: -3 } },
        ];
      p.layers[0].keys = [
          { frame: 0, shapes: [a] },
          { frame: 4, shapes: [b] },
        ];
      await page.addInitScript(
        (project) =>
          localStorage.setItem(
            'splash-recovery-v1',
            JSON.stringify({ project, folder: null, manifest: null }),
          ),
        p,
      );
      await page.goto('/');
      await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
      {
        const box = (await page.getByLabel('Timeline frames').boundingBox())!;
        await page.mouse.click(box.x + 9, box.y + 40);
        await page.keyboard.down('Shift');
        await page.mouse.click(box.x + 81, box.y + 40);
        await page.keyboard.up('Shift');
      }
      const prefix = ('Motion');
      await page.getByLabel(`${prefix} interpolate curve nodes`, { exact: true }).check();
      await page.getByLabel(`${prefix} validate curve self contacts`, { exact: true }).check();
      await page
        .getByRole('button', {
          name:
            ('Generate motion in-betweens'),
          exact: true,
        })
        .click();
      if (unsafe) {
        await expect(page.getByRole('alert')).toContainText('self-contact');
        expect(
          await page.evaluate(
            () => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project,
          ),
        ).toEqual(p);
      } else {
        await expect
          .poll(
            async () =>
              (
                await page.evaluate(
                  () => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project,
                )
              ).layers[0].keys.length,
          )
          .toBe(5);
        await page.keyboard.press('Control+z');
        await expect
          .poll(
            async () =>
              (
                await page.evaluate(
                  () => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project,
                )
              ).layers[0].keys.length,
          )
          .toBe(2);
      }
    });

for (const drawingMode of ['object', 'merge'] as const)
  test(`remembered basic motion ${drawingMode} preserves history and guards endpoint or interior edits`, async ({
    page,
  }) => {
    const project = newProject();
    project.duration = 6;
    const shape: Vector = {
      id: 'remembered',
      kind: 'rectangle',
      x: 20,
      y: 20,
      width: 20,
      height: 20,
      rotation: 0,
      fill: '#ff0000',
      stroke: '#000000',
      strokeWidth: 0,
      points: [],
    };
    project.layers[0].drawingMode = drawingMode;
    project.layers[0].keys = [
      { frame: 0, shapes: [shape] },
      { frame: 4, shapes: [{ ...shape, x: 100 }] },
      { frame: 5, shapes: [] },
    ];
    await page.addInitScript((project) => {
      if (!localStorage.getItem('splash-recovery-v1'))
        localStorage.setItem(
          'splash-recovery-v1',
          JSON.stringify({ project, folder: null, manifest: null }),
        );
    }, project);
    await page.goto('/');
    await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
    const read = () =>
      page.evaluate(
        () => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project,
      );
    const frame = async (n: number, shift = false) => {
      const box = (await page.getByLabel('Timeline frames').boundingBox())!;
      if (shift) await page.keyboard.down('Shift');
      await page.mouse.click(box.x + n * 18 + 9, box.y + 40);
      if (shift) await page.keyboard.up('Shift');
    };
    const undo = async () => {
      await page.getByLabel('Drawing stage').focus();
      await page.keyboard.press('Control+z');
    };
    const redo = async () => {
      await page.getByLabel('Drawing stage').focus();
      await page.keyboard.press('Control+Shift+z');
    };
    const move = async () => {
      await page.getByLabel('Drawing stage').focus();
      await page.keyboard.press('Control+a');
      await page.keyboard.press('ArrowRight');
    };
    await frame(0);
    await frame(4, true);
    await page.getByRole('button', { name: 'Create remembered motion', exact: true }).click();
    await expect.poll(async () => (await read()).layers[0].motionSpans?.length).toBe(1);
    const created = await read();
    expect(created.layers[0].keys[2].shapes[0].x).toBe(60);
    await undo();
    expect(await read()).toEqual(project);
    await redo();
    expect(await read()).toEqual(created);
    await frame(4);
    await move();
    await expect.poll(async () => (await read()).layers[0].keys[4].shapes[0].x).toBe(101);
    const edited = await read();
    expect(edited.layers[0].keys[4].shapes[0].x).toBe(101);
    await page.getByRole('button', { name: 'Select remembered frames 1–5', exact: true }).click();
    await page.getByRole('button', { name: 'Refresh remembered motion', exact: true }).click();
    if (drawingMode === 'merge') {
      // The existing merge nudge rebuilds endpoint geometry; basic recipes cannot match it.
      await expect(page.getByRole('alert')).toContainText('same ordered artwork');
      expect(await read()).toEqual(edited);
      await undo();
      expect(await read()).toEqual(created);
      await redo();
      expect(await read()).toEqual(edited);
      await page.getByRole('button', { name: 'Detach remembered motion', exact: true }).click();
      await expect.poll(async () => (await read()).layers[0].motionSpans).toBeUndefined();
      expect((await read()).layers[0].keys).toEqual(edited.layers[0].keys);
      await undo();
      expect(await read()).toEqual(edited);
      return;
    }
    await expect.poll(async () => (await read()).layers[0].keys[2].shapes[0].x).toBe(60.5);
    const refreshed = await read();
    expect(refreshed.layers[0].keys[4]).toEqual(edited.layers[0].keys[4]);
    expect(refreshed.layers[0].keys[5]).toEqual(project.layers[0].keys[2]);
    await undo();
    expect(await read()).toEqual(edited);
    await redo();
    expect(await read()).toEqual(refreshed);
    await page.reload();
    await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
    await frame(2);
    await expect(
      page.getByRole('button', { name: 'Select remembered frames 1–5', exact: true }),
    ).toBeVisible();
    await move();
    await expect.poll(async () => (await read()).layers[0].keys[2].shapes[0].x).toBe(61.5);
    const conflict = await read();
    await page.getByRole('button', { name: 'Select remembered frames 1–5', exact: true }).click();
    await page.getByRole('button', { name: 'Refresh remembered motion', exact: true }).click();
    await expect(
      page.getByText('Generated keys changed; detach the span to preserve those edits.', {
        exact: false,
      }),
    ).toBeVisible();
    expect(await read()).toEqual(conflict);
    await undo();
    expect(await read()).toEqual(refreshed);
    await redo();
    expect(await read()).toEqual(conflict);
    await page.getByRole('button', { name: 'Detach remembered motion', exact: true }).click();
    await expect.poll(async () => (await read()).layers[0].motionSpans).toBeUndefined();
    expect((await read()).layers[0].keys).toEqual(conflict.layers[0].keys);
    await undo();
    expect(await read()).toEqual(conflict);
  });

test(`${"main"} automatic remembered endpoints share history and preserve conflicted edits`, async ({
    page,
  }) => {
    const project = newProject();
    project.duration = 6;
    const shape: Vector = {
      id: 'art',
      kind: 'rectangle',
      x: 20,
      y: 20,
      width: 20,
      height: 20,
      rotation: 0,
      fill: '#ff0000',
      stroke: '#000000',
      strokeWidth: 0,
      points: [],
    };
    const keys = [
      { frame: 0, shapes: [shape] },
      { frame: 4, shapes: [{ ...shape, x: 100 }] },
    ];
    project.layers[0].keys = keys;

    await page.addInitScript(
      (project) =>
        localStorage.setItem(
          'splash-recovery-v1',
          JSON.stringify({ project, folder: null, manifest: null }),
        ),
      project,
    );
    await page.goto('/');
    await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
    const read = () =>
      page.evaluate(
        () => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project,
      );

    const range = async (start: number, end: number) => {
      {
        const box = (await page.getByLabel('Timeline frames').boundingBox())!;
        await page.mouse.click(box.x + start * 18 + 9, box.y + 40);
        if (start !== end) {
          await page.keyboard.down('Shift');
          await page.mouse.click(box.x + end * 18 + 9, box.y + 40);
          await page.keyboard.up('Shift');
        }
      }
    };
    const move = async () => {
      {
        await page.getByLabel('Drawing stage').focus();
        await page.keyboard.press('Control+a');
        await page.keyboard.press('ArrowRight');
        await page.keyboard.press('ArrowRight');
      }
    };
    const undo = async (redo = false) => {
      {
        await page.getByLabel('Drawing stage').focus();
        await page.keyboard.press(redo ? 'Control+Shift+z' : 'Control+z');
      }
    };
    await range(0, 4);
    await page
      .getByRole('button', {
        name: ('Create remembered motion'),
        exact: true,
      })
      .click();
    await page
      .getByLabel(
        ('Automatically refresh remembered endpoints this session'),
        { exact: true },
      )
      .check();
    await range(4, 4);
    await move();
    await undo();
    {
      expect((await read()).layers[0].keys[4].shapes[0].x).toBe(101);
      expect((await read()).layers[0].keys[2].shapes[0].x).toBe(60.5);
    }
    await undo(true);

    const after = await read();
    const actual =
      (after.layers[0].keys);
    expect(actual[4].shapes[0].x).toBe(102);
    expect(actual[2].shapes[0].x).toBe(61);

    await range(2, 2);
    await move();
    await range(4, 4);
    await move();
    await expect(page.getByRole('alert')).toContainText(
      'Endpoint edit kept; automatic motion refresh failed',
    );

    const conflicted = await read();
    const final =
      (conflicted.layers[0].keys);
    expect(final[4].shapes[0].x).toBe(104);
    expect(final[2].shapes[0].x).toBe(63);
    expect(final[1]).toEqual(actual[1]);
  });

test(`${"main"} remembered span retiming expands and compresses without shifting outside keys`, async ({
    page,
  }) => {
    const project = newProject();
    project.duration = 8;
    const shape: Vector = {
      id: 'art',
      kind: 'rectangle',
      x: 20,
      y: 20,
      width: 20,
      height: 20,
      rotation: 0,
      fill: '#ff0000',
      stroke: '#000000',
      strokeWidth: 0,
      points: [],
    };
    const keys = [
      { frame: 0, shapes: [shape] },
      { frame: 4, shapes: [{ ...shape, x: 100 }] },
      { frame: 7, shapes: [] },
    ];
    project.layers[0].keys = keys;

    await page.addInitScript(
      (project) =>
        localStorage.setItem(
          'splash-recovery-v1',
          JSON.stringify({ project, folder: null, manifest: null }),
        ),
      project,
    );
    await page.goto('/');
    await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
    const read = () =>
      page.evaluate(
        () => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project,
      );
    {
      const box = (await page.getByLabel('Timeline frames').boundingBox())!;
      await page.mouse.click(box.x + 9, box.y + 40);
      await page.keyboard.down('Shift');
      await page.mouse.click(box.x + 4 * 18 + 9, box.y + 40);
      await page.keyboard.up('Shift');
    }
    const symbol = ('');
    await page
      .getByRole('button', { name: `Create remembered${symbol} motion`, exact: true })
      .click();
    await page
      .getByLabel(`Automatically refresh remembered${symbol} endpoints this session`, {
        exact: true,
      })
      .check();
    const count = page.getByLabel(`Remembered${symbol} motion frame count`, { exact: true });
    const retime = page.getByRole('button', {
      name: `Retime remembered${symbol} motion`,
      exact: true,
    });
    await count.fill('8');
    await retime.click();
    await expect(page.getByRole('alert')).toContainText('outside keys');
    await count.fill('7');
    await retime.click();
    await expect(
      page.getByRole('button', { name: `Select remembered${symbol} frames 1–7`, exact: true }),
    ).toBeVisible();
    {
      const expanded = await read();
      expect(expanded.layers[0].keys[3].shapes[0].x).toBe(60);
      expect(expanded.layers[0].keys[6].shapes).toEqual(keys[1].shapes);
      await page.getByLabel('Drawing stage').focus();
      await page.keyboard.press('Control+z');
      expect((await read()).layers[0].motionSpans![0].end).toBe(4);
      await page.keyboard.press('Control+Shift+z');
      expect(await read()).toEqual(expanded);
    }
    await count.fill('3');
    await retime.click();
    await expect(
      page.getByRole('button', { name: `Select remembered${symbol} frames 1–3`, exact: true }),
    ).toBeVisible();

    const saved = await read();
    const actual =
      (saved.layers[0].keys);
    expect(actual.map((k) => k.frame)).toEqual([0, 1, 2, 7]);
    expect(actual[1].shapes[0].x).toBe(60);
    expect(actual[2].shapes).toEqual(keys[1].shapes);
    expect(actual[3]).toEqual(keys[2]);
    expect((saved.duration)).toBe(8);
  });

test(`${"main"} ripple remembered retiming preserves the following shared recipe through history`, async ({
    page,
  }) => {
    const project = newProject();
    project.duration = 14;
    const shape: Vector = {
      id: 'art',
      kind: 'rectangle',
      x: 20,
      y: 20,
      width: 20,
      height: 20,
      rotation: 0,
      fill: '#ff0000',
      stroke: '#000000',
      strokeWidth: 0,
      points: [],
    };
    const keys = [
      { frame: 0, shapes: [shape] },
      { frame: 4, shapes: [{ ...shape, x: 100 }] },
      { frame: 8, shapes: [{ ...shape, x: 180 }] },
      { frame: 10, shapes: [] },
    ];
    project.layers[0].keys = keys;
    {
      createBasicMotionSpan(project, [project.layers[0].id], 0, 4, 'linear');
      createBasicMotionSpan(project, [project.layers[0].id], 4, 8, 'in');
    }
    const originalKeys =
      (project.layers[0].keys);
    const originalSpans =
      (project.layers[0].motionSpans!);
    await page.addInitScript(
      (project) =>
        localStorage.setItem(
          'splash-recovery-v1',
          JSON.stringify({ project, folder: null, manifest: null }),
        ),
      project,
    );
    await page.goto('/');
    await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
    const read = () =>
      page.evaluate(
        () => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project,
      );
    {
      const box = (await page.getByLabel('Timeline frames').boundingBox())!;
      await page.mouse.click(box.x + 9, box.y + 40);
    }
    const symbol = ('');
    await page
      .getByRole('button', { name: `Select remembered${symbol} frames 1–5`, exact: true })
      .click();
    await page.getByLabel(`Remembered${symbol} motion frame count`, { exact: true }).fill('7');
    await page
      .getByLabel(`Shift following${symbol} keys and remembered spans`, { exact: true })
      .check();
    await page
      .getByRole('button', { name: `Retime remembered${symbol} motion`, exact: true })
      .click();
    await expect(
      page.getByRole('button', { name: `Select remembered${symbol} frames 7–11`, exact: true }),
    ).toBeVisible();
    {
      await page.getByLabel('Drawing stage').focus();
      await page.keyboard.press('Control+z');
      expect(await read()).toEqual(project);
      await page.keyboard.press('Control+Shift+z');
    }
    const saved = await read();
    const resultKeys =
      (saved.layers[0].keys);
    const spans =
      (saved.layers[0].motionSpans!);
    expect(resultKeys.filter((k) => k.frame >= 6)).toEqual(
      originalKeys.filter((k) => k.frame >= 4).map((k) => ({ ...k, frame: k.frame + 2 })),
    );
    expect(spans[1]).toMatchObject({ id: originalSpans[1].id, start: 6, end: 10, ease: 'in' });
    expect((saved.duration)).toBe(14);
  });

test(`${"main"} remembered property recipes retain saved options when retimed`, async ({
    page,
  }) => {
    const project = newProject();
    project.duration = 8;
    const shape: Vector = {
      id: 'properties',
      kind: 'rectangle',
      x: 20,
      y: 20,
      width: 20,
      height: 20,
      rotation: 0,
      fill: '#ff0000',
      stroke: '#000000',
      strokeWidth: 0,
      points: [],
    };
    const keys = [
      { frame: 0, shapes: [shape] },
      {
        frame: 4,
        shapes: [
          {
            ...shape,
            x: 100,
            width: 60,
            fill: '#0000ff',
            strokeWidth: 4,
            transform: [3, 0, 0, 1] as [number, number, number, number],
          },
        ],
      },
    ];
    project.layers[0].keys = keys;

    await page.addInitScript(
      (project) =>
        localStorage.setItem(
          'splash-recovery-v1',
          JSON.stringify({ project, folder: null, manifest: null }),
        ),
      project,
    );
    await page.goto('/');
    await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
    const read = () =>
      page.evaluate(
        () => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project,
      );
    {
      const box = (await page.getByLabel('Timeline frames').boundingBox())!;
      await page.mouse.click(box.x + 9, box.y + 40);
      await page.keyboard.down('Shift');
      await page.mouse.click(box.x + 81, box.y + 40);
      await page.keyboard.up('Shift');
    }
    const symbol = ('');
    const create = page.getByRole('button', {
      name: `Create remembered${symbol} motion`,
      exact: true,
    });
    await create.click();
    await expect(page.getByRole('alert')).toContainText('same ordered artwork');
    expect(await read()).toEqual(project);
    for (const option of ['scale and skew', 'paint colors', 'primitive geometry', 'stroke width'])
      await page.getByLabel(`Remembered${symbol} motion ${option}`, { exact: true }).check();
    await create.click();
    await expect(
      page.getByRole('button', { name: `Select remembered${symbol} frames 1–5`, exact: true }),
    ).toBeVisible();
    for (const option of ['scale and skew', 'paint colors', 'primitive geometry', 'stroke width'])
      await page.getByLabel(`Remembered${symbol} motion ${option}`, { exact: true }).uncheck();
    await page.getByLabel(`Remembered${symbol} motion frame count`, { exact: true }).fill('7');
    await page
      .getByRole('button', { name: `Retime remembered${symbol} motion`, exact: true })
      .click();
    await page
      .getByRole('button', { name: `Refresh remembered${symbol} motion`, exact: true })
      .click();

    const saved = await read();
    const actual =
      (saved.layers[0].keys);
    const span =
      (saved.layers[0].motionSpans![0]);
    expect(actual[3].shapes[0]).toMatchObject({
      width: 40,
      fill: '#800080',
      strokeWidth: 2,
      transform: [2, 0, 0, 1],
    });
    expect(actual[6].shapes).toEqual(keys[1].shapes);
    expect(span.options).toMatchObject({
      affine: true,
      paint: true,
      primitives: true,
      strokeWidth: true,
    });
  });

test(`${"main"} remembered path recipes retain saved curves when retimed`, async ({ page }) => {
    const project = newProject();
    project.duration = 8;
    const shape: Vector = {
      id: 'properties',
      kind: 'rectangle',
      x: 20,
      y: 20,
      width: 20,
      height: 20,
      rotation: 0,
      fill: '#ff0000',
      stroke: '#000000',
      strokeWidth: 0,
      points: [],
    };
    const keys = [
      { frame: 0, shapes: [shape] },
      {
        frame: 4,
        shapes: [
          {
            ...shape,
            x: 100,
            width: 60,
            fill: '#0000ff',
            strokeWidth: 4,
            transform: [3, 0, 0, 1] as [number, number, number, number],
          },
        ],
      },
    ];
    project.layers[0].keys = keys;

    await page.addInitScript(
      (project) =>
        localStorage.setItem(
          'splash-recovery-v1',
          JSON.stringify({ project, folder: null, manifest: null }),
        ),
      project,
    );
    await page.goto('/');
    await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
    const read = () =>
      page.evaluate(
        () => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project,
      );
    {
      const box = (await page.getByLabel('Timeline frames').boundingBox())!;
      await page.mouse.click(box.x + 9, box.y + 40);
      await page.keyboard.down('Shift');
      await page.mouse.click(box.x + 81, box.y + 40);
      await page.keyboard.up('Shift');
    }
    const symbol = ('');
    await page.getByLabel(`Remember current${symbol} motion path`, { exact: true }).check();
    const create = page.getByRole('button', {
      name: `Create remembered${symbol} motion`,
      exact: true,
    });
    await create.click();
    await expect(page.getByRole('alert')).toContainText('Enable a motion path');
    expect(await read()).toEqual(project);
    for (const option of ['scale and skew', 'paint colors', 'primitive geometry', 'stroke width'])
      await page.getByLabel(`Remembered${symbol} motion ${option}`, { exact: true }).check();
    const pathLabel = ('Motion path');
    await page.getByLabel(pathLabel, { exact: true }).check();
    for (const end of ['Start', 'End']) {
      await page.getByLabel(`${pathLabel} ${end} X`, { exact: true }).fill('0');
      await page.getByLabel(`${pathLabel} ${end} Y`, { exact: true }).fill('40');
    }
    await create.click();
    await page.getByLabel(pathLabel, { exact: true }).uncheck();
    await page.getByLabel(`Remember current${symbol} motion path`, { exact: true }).uncheck();
    await expect(
      page.getByRole('button', { name: `Select remembered${symbol} frames 1–5`, exact: true }),
    ).toBeVisible();
    for (const option of ['scale and skew', 'paint colors', 'primitive geometry', 'stroke width'])
      await page.getByLabel(`Remembered${symbol} motion ${option}`, { exact: true }).uncheck();
    await page.getByLabel(`Remembered${symbol} motion frame count`, { exact: true }).fill('7');
    await page
      .getByRole('button', { name: `Retime remembered${symbol} motion`, exact: true })
      .click();
    await page
      .getByRole('button', { name: `Refresh remembered${symbol} motion`, exact: true })
      .click();

    const saved = await read();
    const actual =
      (saved.layers[0].keys);
    const span =
      (saved.layers[0].motionSpans![0]);
    expect(actual[3].shapes[0]).toMatchObject({
      x: 60,
      y: 50,
      width: 40,
      fill: '#800080',
      strokeWidth: 2,
      transform: [2, 0, 0, 1],
    });
    expect(actual[6].shapes).toEqual(keys[1].shapes);
    expect(span.path).toMatchObject({ startX: 0, startY: 40, endX: 0, endY: 40 });
    expect(span.options).toMatchObject({
      affine: true,
      paint: true,
      primitives: true,
      strokeWidth: true,
    });
  });

test(`${"main"} remembered group recipes retain rotation and spacing when retimed`, async ({
    page,
  }) => {
    const project = newProject();
    project.duration = 8;
    const shape: Vector = {
      id: 'properties',
      kind: 'rectangle',
      x: 20,
      y: 20,
      width: 20,
      height: 20,
      rotation: 0,
      fill: '#ff0000',
      stroke: '#000000',
      strokeWidth: 0,
      points: [],
    };
    shape.groups = ['pair'];
    const keys = [
      { frame: 0, shapes: [shape, { ...shape, id: 'member', x: 40 }] },
      {
        frame: 4,
        shapes: [
          { ...shape, x: 100, rotation: 90 },
          { ...shape, id: 'member', x: 100, y: 40, rotation: 90 },
        ],
      },
    ];
    project.layers[0].keys = keys;

    await page.addInitScript(
      (project) =>
        localStorage.setItem(
          'splash-recovery-v1',
          JSON.stringify({ project, folder: null, manifest: null }),
        ),
      project,
    );
    await page.goto('/');
    await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
    const read = () =>
      page.evaluate(
        () => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project,
      );
    {
      const box = (await page.getByLabel('Timeline frames').boundingBox())!;
      await page.mouse.click(box.x + 9, box.y + 40);
      await page.keyboard.down('Shift');
      await page.mouse.click(box.x + 81, box.y + 40);
      await page.keyboard.up('Shift');
    }
    const symbol = ('');
    const rotationLabel = ('Motion rotation');
    await page.getByLabel(rotationLabel, { exact: true }).selectOption('clockwise');
    await page.getByLabel(`${rotationLabel} extra turns`, { exact: true }).fill('1');
    await page.getByLabel(`${rotationLabel} rigid groups`, { exact: true }).check();
    await page.getByLabel(`Remember current${symbol} rotation and groups`, { exact: true }).check();
    await page
      .getByRole('button', { name: `Create remembered${symbol} motion`, exact: true })
      .click();
    await page.getByLabel(`${rotationLabel} rigid groups`, { exact: true }).uncheck();
    await page.getByLabel(rotationLabel, { exact: true }).selectOption('shortest');
    await page
      .getByLabel(`Remember current${symbol} rotation and groups`, { exact: true })
      .uncheck();
    await expect(
      page.getByRole('button', { name: `Select remembered${symbol} frames 1–5`, exact: true }),
    ).toBeVisible();
    await page.getByLabel(`Remembered${symbol} motion frame count`, { exact: true }).fill('7');
    await page
      .getByRole('button', { name: `Retime remembered${symbol} motion`, exact: true })
      .click();
    await page
      .getByRole('button', { name: `Refresh remembered${symbol} motion`, exact: true })
      .click();

    const saved = await read();
    const actual =
      (saved.layers[0].keys);
    const span =
      (saved.layers[0].motionSpans![0]);
    expect(actual[3].shapes[0]).toMatchObject({ x: 60, y: 20, rotation: 225 });
    expect(actual[3].shapes[1].x).toBeCloseTo(60 - Math.SQRT1_2 * 20, 8);
    expect(actual[3].shapes[1].y).toBeCloseTo(20 - Math.SQRT1_2 * 20, 8);
    expect(actual[6].shapes).toEqual(keys[1].shapes);
    expect(span.rotation).toMatchObject({ direction: 'clockwise', turns: 1, rigidGroups: true });
  });

test(`${"main"} remembered cubic recipes retain custom progress when retimed`, async ({
    page,
  }) => {
    const project = newProject();
    project.duration = 8;
    const shape: Vector = {
      id: 'properties',
      kind: 'rectangle',
      x: 20,
      y: 20,
      width: 20,
      height: 20,
      rotation: 0,
      fill: '#ff0000',
      stroke: '#000000',
      strokeWidth: 0,
      points: [],
    };
    const keys = [
      { frame: 0, shapes: [shape] },
      {
        frame: 4,
        shapes: [
          {
            ...shape,
            x: 100,
            width: 60,
            fill: '#0000ff',
            strokeWidth: 4,
            transform: [3, 0, 0, 1] as [number, number, number, number],
          },
        ],
      },
    ];
    project.layers[0].keys = keys;

    await page.addInitScript(
      (project) =>
        localStorage.setItem(
          'splash-recovery-v1',
          JSON.stringify({ project, folder: null, manifest: null }),
        ),
      project,
    );
    await page.goto('/');
    await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
    const read = () =>
      page.evaluate(
        () => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project,
      );
    {
      const box = (await page.getByLabel('Timeline frames').boundingBox())!;
      await page.mouse.click(box.x + 9, box.y + 40);
      await page.keyboard.down('Shift');
      await page.mouse.click(box.x + 81, box.y + 40);
      await page.keyboard.up('Shift');
    }
    const symbol = ('');
    const create = page.getByRole('button', {
      name: `Create remembered${symbol} motion`,
      exact: true,
    });
    await create.click();
    await expect(page.getByRole('alert')).toContainText('same ordered artwork');
    expect(await read()).toEqual(project);
    for (const option of ['scale and skew', 'paint colors', 'primitive geometry', 'stroke width'])
      await page.getByLabel(`Remembered${symbol} motion ${option}`, { exact: true }).check();
    await page
      .getByLabel(`Remembered${symbol} motion easing`, { exact: true })
      .selectOption('custom');
    for (const [control, value] of Object.entries({ X1: 1 / 3, Y1: 0, X2: 2 / 3, Y2: 0 }))
      await page
        .getByLabel(`Remembered${symbol} motion easing ${control}`, { exact: true })
        .fill(String(value));
    await create.click();
    await expect(
      page.getByRole('button', { name: `Select remembered${symbol} frames 1–5`, exact: true }),
    ).toBeVisible();
    for (const option of ['scale and skew', 'paint colors', 'primitive geometry', 'stroke width'])
      await page.getByLabel(`Remembered${symbol} motion ${option}`, { exact: true }).uncheck();
    await page
      .getByLabel(`Remembered${symbol} motion easing`, { exact: true })
      .selectOption('linear');
    await page.getByLabel(`Remembered${symbol} motion frame count`, { exact: true }).fill('7');
    await page
      .getByRole('button', { name: `Retime remembered${symbol} motion`, exact: true })
      .click();
    await page
      .getByRole('button', { name: `Refresh remembered${symbol} motion`, exact: true })
      .click();

    const saved = await read();
    const actual =
      (saved.layers[0].keys);
    const span =
      (saved.layers[0].motionSpans![0]);
    const middle = actual[3].shapes[0];
    expect(middle.x).toBeCloseTo(30, 10);
    expect(middle.width).toBeCloseTo(25, 10);
    expect(middle.strokeWidth).toBeCloseTo(0.5, 10);
    expect(middle.transform![0]).toBeCloseTo(1.25, 10);
    expect(middle.fill).toBe('#df0020');
    expect(actual[6].shapes).toEqual(keys[1].shapes);
    expect(span.ease).toEqual({ kind: 'cubic', x1: 1 / 3, y1: 0, x2: 2 / 3, y2: 0 });
    expect(span.options).toMatchObject({
      affine: true,
      paint: true,
      primitives: true,
      strokeWidth: true,
    });
  });

test(`${"main"} saved automatic spans survive reopening and preserve conflicted edits`, async ({
    page,
  }) => {
    const project = newProject();
    project.duration = 6;
    const shape: Vector = {
      id: 'art',
      kind: 'rectangle',
      x: 20,
      y: 20,
      width: 20,
      height: 20,
      rotation: 0,
      fill: '#ff0000',
      stroke: '#000000',
      strokeWidth: 0,
      points: [],
    };
    const keys = [
      { frame: 0, shapes: [shape] },
      { frame: 4, shapes: [{ ...shape, x: 100 }] },
    ];
    project.layers[0].keys = keys;

    await page.addInitScript(
      (project) =>
        localStorage.setItem(
          'splash-recovery-v1',
          JSON.stringify({ project, folder: null, manifest: null }),
        ),
      project,
    );
    await page.goto('/');
    await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
    const read = () =>
      page.evaluate(
        () => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project,
      );

    const range = async (start: number, end: number) => {
      {
        const box = (await page.getByLabel('Timeline frames').boundingBox())!;
        await page.mouse.click(box.x + start * 18 + 9, box.y + 40);
        if (start !== end) {
          await page.keyboard.down('Shift');
          await page.mouse.click(box.x + end * 18 + 9, box.y + 40);
          await page.keyboard.up('Shift');
        }
      }
    };
    const move = async () => {
      {
        await page.getByLabel('Drawing stage').focus();
        await page.keyboard.press('Control+a');
        await page.keyboard.press('ArrowRight');
        await page.keyboard.press('ArrowRight');
      }
    };
    const undo = async (redo = false) => {
      {
        await page.getByLabel('Drawing stage').focus();
        await page.keyboard.press(redo ? 'Control+Shift+z' : 'Control+z');
      }
    };
    await range(0, 4);
    await page
      .getByRole('button', {
        name: ('Create remembered motion'),
        exact: true,
      })
      .click();
    const symbol = ('');
    await page.getByLabel(`Saved${symbol} endpoint refresh`, { exact: true }).check();
    await page
      .getByRole('button', { name: `Apply saved${symbol} endpoint refresh`, exact: true })
      .click();
    await range(4, 4);
    await move();
    await undo();
    {
      expect((await read()).layers[0].keys[4].shapes[0].x).toBe(101);
      expect((await read()).layers[0].keys[2].shapes[0].x).toBe(60.5);
    }
    await undo(true);

    const after = await read();
    const actual =
      (after.layers[0].keys);
    expect(actual[4].shapes[0].x).toBe(102);
    expect(actual[2].shapes[0].x).toBe(61);
    {
      await page.addInitScript(
        (project) =>
          localStorage.setItem(
            'splash-recovery-v1',
            JSON.stringify({ project, folder: null, manifest: null }),
          ),
        after,
      );
      await page.reload();
      await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
    }
    await range(2, 2);
    await move();
    await range(4, 4);
    await move();
    await expect(page.getByRole('alert')).toContainText(
      'Endpoint edit kept; automatic motion refresh failed',
    );

    const conflicted = await read();
    const final =
      (conflicted.layers[0].keys);
    expect(final[4].shapes[0].x).toBe(104);
    expect(final[2].shapes[0].x).toBe(63);
    expect(final[1]).toEqual(actual[1]);
  });

for (const unsafe of [false, true])
    test(`${"main"} remembers single-cubic guard (unsafe ${unsafe})`, async ({ page }) => {
      const p = newProject();
      p.duration = 5;
      const a: Vector = {
        id: 'contact',
        kind: 'bezier',
        x: 100,
        y: 100,
        width: 100,
        height: 100,
        rotation: 0,
        fill: '#ff0000',
        fillEnabled: false,
        stroke: '#000000',
        strokeWidth: 1,
        points: [],
        nodes: [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
          { x: 20, y: -1 },
          { x: 20, y: 1 },
        ],
      };
      const b: Vector = {
        ...a,
        nodes: [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
          { x: -100, y: -1 },
          { x: -100, y: 1 },
        ],
      };
      a.nodes = [
        { x: 0, y: 0, out: { x: 11 / 48, y: 0 } },
        { x: 3 / 16, y: 1, in: { x: -1 / 24, y: 1 / 3 } },
      ];
      b.nodes = structuredClone(a.nodes);
      if (unsafe)
        b.nodes = [
          { x: 0, y: 0, out: { x: 11 / 48, y: -5 / 3 } },
          { x: 3 / 16, y: -4, in: { x: -1 / 24, y: -3 } },
        ];
      p.layers[0].keys = [
          { frame: 0, shapes: [a] },
          { frame: 4, shapes: [b] },
        ];
      await page.addInitScript(
        (project) =>
          localStorage.setItem(
            'splash-recovery-v1',
            JSON.stringify({ project, folder: null, manifest: null }),
          ),
        p,
      );
      await page.goto('/');
      await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
      {
        const box = (await page.getByLabel('Timeline frames').boundingBox())!;
        await page.mouse.click(box.x + 9, box.y + 40);
        await page.keyboard.down('Shift');
        await page.mouse.click(box.x + 81, box.y + 40);
        await page.keyboard.up('Shift');
      }
      const prefix = ('Remembered motion');
      await page.getByLabel(`${prefix} matching nodes`, { exact: true }).check();
      await page.getByLabel(`${prefix} reject single-curve self contacts`, { exact: true }).check();
      await page
        .getByRole('button', {
          name: ('Create remembered motion'),
          exact: true,
        })
        .click();
      if (unsafe) {
        await expect(page.getByRole('alert')).toContainText('self-contact');
        expect(
          await page.evaluate(
            () => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project,
          ),
        ).toEqual(p);
      } else {
        await page
          .getByLabel(`${prefix} reject single-curve self contacts`, { exact: true })
          .uncheck();
        await page
          .getByRole('button', {
            name:
              ('Refresh remembered motion'),
            exact: true,
          })
          .click();

        const saved = await page.evaluate(
          () => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project,
        );
        const span =
          (saved.layers[0].motionSpans![0]);
        expect(span.options).toMatchObject({ nodes: true, curveSelfContacts: true });
      }
    });
test(`${"main"} remembers gradient resampling and opacity weighting`, async ({ page }) => {
    const p = newProject();
    p.duration = 5;
    const a: Vector = {
      id: 'gradient',
      kind: 'rectangle',
      x: 100,
      y: 100,
      width: 100,
      height: 100,
      rotation: 0,
      fill: '#ff0000',
      stroke: '#000000',
      strokeWidth: 0,
      points: [],
      gradient: {
        kind: 'linear',
        from: { x: 0, y: 0 },
        to: { x: 100, y: 0 },
        stops: [
          { offset: 0, color: '#ff0000', opacity: 0 },
          { offset: 1, color: '#ff0000', opacity: 0 },
        ],
      },
    };
    const b = structuredClone(a);
    b.gradient!.stops = [0, 0.5, 1].map((offset) => ({ offset, color: '#0000ff', opacity: 1 }));
    p.layers[0].keys = [
        { frame: 0, shapes: [a] },
        { frame: 4, shapes: [b] },
      ];
    await page.addInitScript(
      (project) =>
        localStorage.setItem(
          'splash-recovery-v1',
          JSON.stringify({ project, folder: null, manifest: null }),
        ),
      p,
    );
    await page.goto('/');
    await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
    {
      const box = (await page.getByLabel('Timeline frames').boundingBox())!;
      await page.mouse.click(box.x + 9, box.y + 40);
      await page.keyboard.down('Shift');
      await page.mouse.click(box.x + 81, box.y + 40);
      await page.keyboard.up('Shift');
    }
    const prefix = ('Remembered motion');
    for (const option of [
      'paint colors',
      'resample gradient stops',
      'opacity-weighted gradient colors',
    ])
      await page.getByLabel(`${prefix} ${option}`, { exact: true }).check();
    await page
      .getByRole('button', {
        name: ('Create remembered motion'),
        exact: true,
      })
      .click();
    for (const option of ['resample gradient stops', 'opacity-weighted gradient colors'])
      await page.getByLabel(`${prefix} ${option}`, { exact: true }).uncheck();
    await page
      .getByRole('button', {
        name: ('Refresh remembered motion'),
        exact: true,
      })
      .click();

    const saved = await page.evaluate(
      () => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project,
    );
    const track = (saved.layers[0]);
    expect(track.motionSpans![0].options).toMatchObject({
      gradientStops: true,
      gradientPremultiplied: true,
    });
    expect(track.keys.find((k) => k.frame === 2)!.shapes[0].gradient!.stops).toEqual(
      [0, 0.5, 1].map((offset) => ({ offset, color: '#0000ff', opacity: 0.5 })),
    );
  });

for (const mode of ['ordered', 'explicit', 'auto'] as const)
    test(`${"main"} remembers ${mode} gradient correspondence`, async ({ page }) => {
      const p = newProject();
      p.duration = 5;
      const a: Vector = {
        id: 'gradient',
        kind: 'rectangle',
        x: 100,
        y: 100,
        width: 100,
        height: 100,
        rotation: 0,
        fill: '#ff0000',
        stroke: '#000000',
        strokeWidth: 0,
        points: [],
        gradient: {
          kind: 'linear',
          from: { x: 0, y: 0 },
          to: { x: 100, y: 0 },
          stops: [
            { offset: 0, color: '#ff0000', opacity: 1 },
            { offset: 0.2, color: '#00ff00', opacity: 1 },
            { offset: 1, color: '#0000ff', opacity: 1 },
          ],
        },
      };
      const b = structuredClone(a);
      b.gradient!.stops = [
        { offset: 0, color: '#ff0000', opacity: 1 },
        { offset: 0.8, color: '#00ff00', opacity: 1 },
        { offset: 1, color: '#0000ff', opacity: 1 },
      ];
      p.layers[0].keys = [
          { frame: 0, shapes: [a] },
          { frame: 4, shapes: [b] },
        ];
      await page.addInitScript(
        (project) =>
          localStorage.setItem(
            'splash-recovery-v1',
            JSON.stringify({ project, folder: null, manifest: null }),
          ),
        p,
      );
      await page.goto('/');
      await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
      {
        const box = (await page.getByLabel('Timeline frames').boundingBox())!;
        await page.mouse.click(box.x + 9, box.y + 40);
        await page.keyboard.down('Shift');
        await page.mouse.click(box.x + 81, box.y + 40);
        await page.keyboard.up('Shift');
      }
      const prefix = ('Remembered motion');
      for (const option of [
        'paint colors',
        'resample gradient stops',
        'gradient geometry',
        'ordered gradient stops',
      ])
        await page.getByLabel(`${prefix} ${option}`, { exact: true }).check();
      if (mode !== 'ordered')
        await page
          .getByLabel(`${prefix} gradient group pairs`, { exact: true })
          .fill(mode === 'auto' ? 'auto' : '0:0, 1:1, 2:2');
      await page
        .getByRole('button', {
          name: ('Create remembered motion'),
          exact: true,
        })
        .click();
      for (const option of ['resample gradient stops', 'ordered gradient stops'])
        await page.getByLabel(`${prefix} ${option}`, { exact: true }).uncheck();
      await page
        .getByRole('button', {
          name:
            ('Refresh remembered motion'),
          exact: true,
        })
        .click();

      const saved = await page.evaluate(
        () => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project,
      );
      const track = (saved.layers[0]);
      expect(track.motionSpans![0].options!.gradientStops).toEqual(
        mode === 'ordered'
          ? 'ordered'
          : {
              pairs:
                mode === 'auto'
                  ? 'auto'
                  : [
                      [0, 0],
                      [1, 1],
                      [2, 2],
                    ],
            },
      );
      const stops = track.keys.find((k) => k.frame === 2)!.shapes[0].gradient!.stops;
      expect(stops.map((s) => s.offset)).toEqual([0, 0.5, 1]);
      expect(stops.map((s) => s.color)).toEqual(['#ff0000', '#00ff00', '#0000ff']);
    });
test(`${"main"} remembers contour correspondence`, async ({ page }) => {
    const p = newProject();
    p.duration = 5;
    const a: Vector = {
      id: 'contour',
      kind: 'bezier',
      closed: true,
      x: 100,
      y: 100,
      width: 100,
      height: 100,
      rotation: 0,
      fill: '#ff0000',
      stroke: '#000000',
      strokeWidth: 0,
      points: [],
      nodes: [
        { x: 0, y: 0 },
        { x: 60, y: 0 },
        { x: 0, y: 60 },
      ],
    };
    const b = structuredClone(a);
    b.nodes = [b.nodes![2], b.nodes![0], b.nodes![1]];
    p.layers[0].keys = [
        { frame: 0, shapes: [a] },
        { frame: 4, shapes: [b] },
      ];
    await page.addInitScript(
      (project) =>
        localStorage.setItem(
          'splash-recovery-v1',
          JSON.stringify({ project, folder: null, manifest: null }),
        ),
      p,
    );
    await page.goto('/');
    await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
    {
      const box = (await page.getByLabel('Timeline frames').boundingBox())!;
      await page.mouse.click(box.x + 9, box.y + 40);
      await page.keyboard.down('Shift');
      await page.mouse.click(box.x + 81, box.y + 40);
      await page.keyboard.up('Shift');
    }
    const prefix = ('Remembered motion');
    const offset =
      ('Motion contour start offset');
    await page.getByLabel(offset, { exact: true }).fill('1');
    await page.getByLabel(`${prefix} matching nodes`, { exact: true }).check();
    await page
      .getByLabel(
        ('Remember current contour correspondence'),
        { exact: true },
      )
      .check();
    await page
      .getByRole('button', {
        name: ('Create remembered motion'),
        exact: true,
      })
      .click();
    await page.getByLabel(offset, { exact: true }).fill('0');
    await page
      .getByRole('button', {
        name: ('Refresh remembered motion'),
        exact: true,
      })
      .click();

    const saved = await page.evaluate(
      () => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project,
    );
    const track = (saved.layers[0]);
    expect(track.motionSpans![0].correspondence).toEqual({
      start: 1,
      reverse: false,
      nodes: false,
    });
    expect(track.keys.find((k) => k.frame === 2)!.shapes[0].nodes).toEqual(a.nodes);
    expect(track.keys.find((k) => k.frame === 4)!.shapes[0].nodes).toEqual(b.nodes);
  });

for (const mode of ['straight', 'curved', 'distance'] as const)
  test(`${"main"} remembers ${mode} node resampling`, async ({ page }) => {
      const p = newProject();
      p.duration = 5;
      const a: Vector = {
        id: 'contour',
        kind: 'bezier',
        closed: false,
        x: 100,
        y: 100,
        width: 100,
        height: 100,
        rotation: 0,
        fill: '#ff0000',
        stroke: '#000000',
        strokeWidth: 0,
        points: [],
        nodes: [
          { x: 0, y: 0 },
          { x: 30, y: 20 },
          { x: 100, y: 0 },
        ],
      };
      const b = structuredClone(a);
      b.nodes = [
        { x: 0, y: 0 },
        { x: 20, y: 10 },
        { x: 60, y: 40 },
        { x: 100, y: 0 },
      ];
      p.layers[0].keys = [
          { frame: 0, shapes: [a] },
          { frame: 4, shapes: [b] },
        ];
      await page.addInitScript(
        (project) =>
          localStorage.setItem(
            'splash-recovery-v1',
            JSON.stringify({ project, folder: null, manifest: null }),
          ),
        p,
      );
      await page.goto('/');
      await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
      {
        const box = (await page.getByLabel('Timeline frames').boundingBox())!;
        await page.mouse.click(box.x + 9, box.y + 40);
        await page.keyboard.down('Shift');
        await page.mouse.click(box.x + 81, box.y + 40);
        await page.keyboard.up('Shift');
      }
      const prefix = ('Remembered motion');
      const offset =
        ('Motion contour start offset');
      await page.getByLabel(offset, { exact: true }).fill('0');
      const motion = ('Motion');
      await page
        .getByLabel(`${motion} match ${mode === 'straight' ? 'straight' : 'curved'} nodes`, {
          exact: true,
        })
        .check();
      if (mode === 'distance')
        await page.getByLabel(`${motion} curved node distance`, { exact: true }).check();
      await page.getByLabel(`${motion} node hints`, { exact: true }).fill('1:2');
      await page.getByLabel(`${prefix} matching nodes`, { exact: true }).check();
      await page
        .getByLabel(
          ('Remember current contour correspondence'),
          { exact: true },
        )
        .check();
      await page
        .getByRole('button', {
          name: ('Create remembered motion'),
          exact: true,
        })
        .click();
      await page.getByLabel(`${motion} node hints`, { exact: true }).fill('999:999');
      await page
        .getByRole('button', {
          name:
            ('Refresh remembered motion'),
          exact: true,
        })
        .click();

      const saved = await page.evaluate(
        () => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project,
      );
      const track = (saved.layers[0]);
      expect(track.motionSpans![0].correspondence).toEqual({
        start: 0,
        reverse: false,
        nodes: {
          hints: [[[1, 2]]],
          ...(mode !== 'straight' ? { curves: true } : {}),
          ...(mode === 'distance' ? { distance: true } : {}),
        },
      });
      expect(track.keys.find((k) => k.frame === 2)!.shapes[0].nodes).toContainEqual(
        expect.objectContaining({ x: 45, y: 30 }),
      );
      expect(track.keys.find((k) => k.frame === 4)!.shapes[0].nodes).toEqual(b.nodes);
    });

test(`${"main"} relocates a remembered span with history and refresh`, async ({ page }) => {
    const project = newProject();
    project.duration = 16;
    const shape: Vector = {
      id: 'art',
      kind: 'rectangle',
      x: 20,
      y: 20,
      width: 20,
      height: 20,
      rotation: 0,
      fill: '#ff0000',
      stroke: '#000000',
      strokeWidth: 0,
      points: [],
    };
    const keys = [
      { frame: 0, shapes: [shape] },
      { frame: 2, shapes: [shape] },
      { frame: 6, shapes: [{ ...shape, x: 100 }] },
      { frame: 7, shapes: [] },
    ];
    project.layers[0].keys = keys;

    await page.addInitScript(
      (project) =>
        localStorage.setItem(
          'splash-recovery-v1',
          JSON.stringify({ project, folder: null, manifest: null }),
        ),
      project,
    );
    await page.goto('/');
    await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
    const read = () =>
      page.evaluate(
        () => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project,
      );
    {
      const box = (await page.getByLabel('Timeline frames').boundingBox())!;
      await page.mouse.click(box.x + 2 * 18 + 9, box.y + 40);
      await page.keyboard.down('Shift');
      await page.mouse.click(box.x + 6 * 18 + 9, box.y + 40);
      await page.keyboard.up('Shift');
    }
    const symbol = ('');
    await page
      .getByRole('button', { name: `Create remembered${symbol} motion`, exact: true })
      .click();
    const destination = page.getByLabel(`Remembered${symbol} motion destination frame`, {
      exact: true,
    });
    const move = page.getByRole('button', { name: `Move remembered${symbol} motion`, exact: true });
    await destination.fill('1');
    await move.click();
    await expect(page.getByRole('alert')).toContainText('Destination contains artwork');
    await destination.fill('10');
    await move.click();
    await expect(
      page.getByRole('button', { name: `Select remembered${symbol} frames 10–14`, exact: true }),
    ).toBeVisible();
    {
      await page.getByLabel('Drawing stage').focus();
      await page.keyboard.press('Control+z');
      expect((await read()).layers[0].motionSpans![0].start).toBe(2);
      await page.keyboard.press('Control+Shift+z');
    }
    await page
      .getByRole('button', { name: `Select remembered${symbol} frames 10–14`, exact: true })
      .click();
    await page
      .getByRole('button', { name: `Refresh remembered${symbol} motion`, exact: true })
      .click();

    const saved = await read();
    const track = (saved.layers[0]);
    expect(track.motionSpans![0]).toMatchObject({ start: 9, end: 13 });
    expect(track.keys.find((k) => k.frame === 11)!.shapes[0].x).toBe(60);
    expect(track.keys.find((k) => k.frame === 2)!.shapes).toEqual([]);
    expect((saved.duration)).toBe(16);
  });

test(`${"main"} relocates a shared-endpoint recipe chain with history and refresh`, async ({
    page,
  }) => {
    const project = newProject();
    project.duration = 24;
    const shape: Vector = {
      id: 'art',
      kind: 'rectangle',
      x: 20,
      y: 20,
      width: 20,
      height: 20,
      rotation: 0,
      fill: '#ff0000',
      stroke: '#000000',
      strokeWidth: 0,
      points: [],
    };
    const keys = [
      { frame: 0, shapes: [shape] },
      { frame: 2, shapes: [shape] },
      { frame: 6, shapes: [{ ...shape, x: 100 }] },
      { frame: 10, shapes: [{ ...shape, x: 180 }] },
      { frame: 11, shapes: [] },
    ];
    project.layers[0].keys = keys;

    {
      createBasicMotionSpan(project, [project.layers[0].id], 2, 6, 'linear');
      createBasicMotionSpan(project, [project.layers[0].id], 6, 10, 'in');
    }
    await page.addInitScript(
      (project) =>
        localStorage.setItem(
          'splash-recovery-v1',
          JSON.stringify({ project, folder: null, manifest: null }),
        ),
      project,
    );
    await page.goto('/');
    await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
    const read = () =>
      page.evaluate(
        () => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project,
      );
    {
      const box = (await page.getByLabel('Timeline frames').boundingBox())!;
      await page.mouse.click(box.x + 2 * 18 + 9, box.y + 40);
      await page.keyboard.down('Shift');
      await page.mouse.click(box.x + 10 * 18 + 9, box.y + 40);
      await page.keyboard.up('Shift');
    }
    const symbol = ('');
    const destination = page.getByLabel(`Remembered${symbol} motion destination frame`, {
      exact: true,
    });
    const move = page.getByRole('button', { name: `Move remembered${symbol} motion`, exact: true });
    await destination.fill('1');
    await move.click();
    await expect(page.getByRole('alert')).toContainText('Destination contains artwork');
    await destination.fill('14');
    await move.click();
    await expect(
      page.getByRole('button', { name: `Select remembered${symbol} frames 14–18`, exact: true }),
    ).toBeVisible();
    {
      await page.getByLabel('Drawing stage').focus();
      await page.keyboard.press('Control+z');
      expect((await read()).layers[0].motionSpans![0].start).toBe(2);
      await page.keyboard.press('Control+Shift+z');
    }
    await page
      .getByRole('button', { name: `Select remembered${symbol} frames 14–18`, exact: true })
      .click();
    await page
      .getByRole('button', { name: `Refresh remembered${symbol} motion`, exact: true })
      .click();

    const saved = await read();
    const track = (saved.layers[0]);
    expect(track.motionSpans![1]).toMatchObject({ start: 17, end: 21, ease: 'in' });
    expect(track.motionSpans![0]).toMatchObject({ start: 13, end: 17 });
    expect(track.keys.find((k) => k.frame === 15)!.shapes[0].x).toBe(60);
    expect(track.keys.find((k) => k.frame === 2)!.shapes).toEqual([]);
    expect((saved.duration)).toBe(24);
  });

for (const operation of ['move', 'exchange', 'same-track exchange', 'batch exchange'] as const)
  test(`${"main"} ${operation} transfers a remembered recipe chain`, async ({ page }) => {
    const batch = operation === 'batch exchange';
    const sameTrack = batch || operation === 'same-track exchange';
    const exchanging = operation !== 'move';
    const project = newProject();
    project.duration = 24;
    const shape: Vector = {
      id: 'art',
      kind: 'rectangle',
      x: 20,
      y: 20,
      width: 20,
      height: 20,
      rotation: 0,
      fill: '#ff0000',
      stroke: '#000000',
      strokeWidth: 0,
      points: [],
    };
    const keys = [
      { frame: 0, shapes: [shape] },
      { frame: 2, shapes: [shape] },
      { frame: 6, shapes: [{ ...shape, x: 100 }] },
      { frame: 10, shapes: [{ ...shape, x: 180 }] },
      { frame: 11, shapes: [] },
    ];
    project.layers[0].keys = keys;

    {
      createBasicMotionSpan(project, [project.layers[0].id], 2, 6, 'linear');
      createBasicMotionSpan(project, [project.layers[0].id], 6, 10, 'in');
    }
    const destinationTrack: Project['layers'][number] = {
      id: 'destination',
      name: 'Destination',
      visible: true,
      locked: false,
      keys: [{ frame: 0, shapes: [] }],
    };
    if (exchanging) {
      destinationTrack.keys.push(...[13,17,21].map((frame,i)=>({frame,shapes:[{...shape,id:'other-art',x:200+i*40}]})),{frame:22,shapes:[]});
      const timeline={layers:[destinationTrack],duration:24};
      createBasicMotionSpan(timeline,['destination'],13,17,'out');
      createBasicMotionSpan(timeline,['destination'],17,21,'linear');
    }
    if (sameTrack) {
      const track = (project.layers[0]);
      track.keys.push(...destinationTrack.keys.filter(k => k.frame > 0));
      track.motionSpans!.push(...destinationTrack.motionSpans!);
    } else project.layers.push(destinationTrack);
    if (batch) {
      const source = (project.layers[0]);
      const second = JSON.parse(JSON.stringify(source)) as Project['layers'][number];
      second.id='batch-second'; second.name='Batch second';
      project.layers.push(second);
    }
    await page.addInitScript(
      (project) =>
        localStorage.setItem(
          'splash-recovery-v1',
          JSON.stringify({ project, folder: null, manifest: null }),
        ),
      project,
    );
    await page.goto('/');
    await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
    const read = () =>
      page.evaluate(
        () => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project,
      );
    {
      const box = (await page.getByLabel('Timeline frames').boundingBox())!;
      await page.mouse.click(box.x + 2 * 18 + 9, box.y + (sameTrack && !batch ? 40 : 68));
      await page.keyboard.down('Shift');
      await page.mouse.click(box.x + 10 * 18 + 9, box.y + (sameTrack && !batch ? 40 : 68));
      await page.keyboard.up('Shift');
    }
    if (batch) {
      await page.getByText('Multi-layer frame edits',{exact:true}).click();
      await page.getByLabel(('Remembered motion on checked layers'),{exact:true}).check();
      await page.getByLabel((`Batch layer ${project.layers[0].name}`),{exact:true}).check();
      await page.getByLabel(('Batch layer Batch second'),{exact:true}).check();
    }
    const symbol = ('');
    const destination = page.getByLabel(`Remembered${symbol} motion destination frame`, {
      exact: true,
    });
    const move = page.getByRole('button', { name: `${exchanging ? 'Exchange' : 'Move'} remembered${symbol} motion`, exact: true });
    await page
      .getByLabel(`Remembered${symbol} motion destination track`, { exact: true })
      .selectOption(sameTrack ? '' : 'destination');
    await destination.fill('22');
    await move.click();
    await expect(page.getByRole('alert')).toContainText('within the existing timeline');
    await destination.fill('14');
    await move.click();
    await expect(
      page.getByRole('button', { name: `Select remembered${symbol} frames 14–18`, exact: true }),
    ).toBeVisible();
    {
      await page.getByLabel('Drawing stage').focus();
      await page.keyboard.press('Control+z');
      expect((await read()).layers[0].motionSpans![0].start).toBe(2);
      await page.keyboard.press('Control+Shift+z');
    }
    await page
      .getByRole('button', { name: `Select remembered${symbol} frames 14–18`, exact: true })
      .click();
    await page
      .getByRole('button', { name: `Refresh remembered${symbol} motion`, exact: true })
      .click();

    const saved = await read();
    const track = sameTrack ? ((saved.layers[0])) : (saved.layers[1]);
    const incoming = track.motionSpans!.filter(s => s.start >= 13);
    expect(incoming[1]).toMatchObject({ start: 17, end: 21, ease: 'in' });
    expect(incoming[0]).toMatchObject({ start: 13, end: 17 });
    expect(track.keys.find((k) => k.frame === 15)!.shapes[0].x).toBe(60);
    const sourceKeys = (saved.layers[0].keys);
    if(exchanging) {
      expect(sourceKeys.find(k=>k.frame===2)!.shapes[0]).toMatchObject({id:'other-art',x:200});
      expect(sourceKeys.find(k=>k.frame===10)!.shapes[0]).toMatchObject({id:'other-art',x:280});
    } else expect(sourceKeys.find((k) => k.frame === 2)!.shapes).toEqual([]);
    expect(track.keys.find((k) => k.frame === 13)!.shapes[0].id).toBe('art');
    if(batch) {
      const second=(saved.layers[1]);
      expect(second.keys.find(k=>k.frame===2)!.shapes[0].x).toBe(200);
      expect(second.keys.find(k=>k.frame===13)!.shapes[0].x).toBe(20);
      expect(second.motionSpans!.map(s=>[s.start,s.end])).toEqual([[2,6],[6,10],[13,17],[17,21]]);
    }
    expect((saved.duration)).toBe(24);
  });

test(`${"main"} retimes a connected remembered chain with shared endpoints`, async ({ page }) => {
    const project = newProject();
    project.duration = 24;
    const art: Vector = {
      id: 'art',
      kind: 'rectangle',
      x: 20,
      y: 20,
      width: 20,
      height: 20,
      rotation: 0,
      fill: '#ff0000',
      stroke: '#000000',
      strokeWidth: 0,
      points: [],
    };
    const keys = [
      { frame: 0, shapes: [art] },
      { frame: 2, shapes: [art] },
      { frame: 6, shapes: [{ ...art, x: 100 }] },
      { frame: 10, shapes: [{ ...art, x: 180 }] },
      { frame: 11, shapes: [] },
    ];
    project.layers[0].keys = keys;
    {
      createBasicMotionSpan(project, [project.layers[0].id], 2, 6, 'linear');
      createBasicMotionSpan(project, [project.layers[0].id], 6, 10, 'in');
    }
    await page.addInitScript(
      (project) =>
        localStorage.setItem(
          'splash-recovery-v1',
          JSON.stringify({ project, folder: null, manifest: null }),
        ),
      project,
    );
    await page.goto('/');
    await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
    const read = () =>
      page.evaluate(
        () => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project,
      );
    {
      const box = (await page.getByLabel('Timeline frames').boundingBox())!;
      await page.mouse.click(box.x + 45, box.y + 40);
      await page.keyboard.down('Shift');
      await page.mouse.click(box.x + 189, box.y + 40);
      await page.keyboard.up('Shift');
    }
    const symbol = ('');
    const count = page.getByLabel(`Remembered${symbol} motion frame count`, { exact: true });
    const retime = page.getByRole('button', {
      name: `Retime remembered${symbol} motion`,
      exact: true,
    });
    await count.fill('4');
    await retime.click();
    await expect(page.getByRole('alert')).toContainText('three frames');
    await page
      .getByLabel(
        ('Shift following keys and remembered spans'),
        { exact: true },
      )
      .check();
    await count.fill('13');
    await retime.click();
    await expect(
      page.getByRole('button', { name: `Select remembered${symbol} frames 3–9`, exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: `Select remembered${symbol} frames 9–15`, exact: true }),
    ).toBeVisible();
    {
      await page.getByLabel('Drawing stage').focus();
      await page.keyboard.press('Control+z');
      expect((await read()).layers[0].motionSpans![0].end).toBe(6);
      await page.keyboard.press('Control+Shift+z');
    }
    await page
      .getByRole('button', { name: `Select remembered${symbol} frames 9–15`, exact: true })
      .click();
    await page
      .getByRole('button', { name: `Refresh remembered${symbol} motion`, exact: true })
      .click();

    const saved = await read(),
      track = (saved.layers[0]);
    expect(track.motionSpans!.map((s) => [s.start, s.end])).toEqual([
      [2, 8],
      [8, 14],
    ]);
    expect(track.keys.find((k) => k.frame === 11)!.shapes[0].x).toBe(120);
    expect(track.keys.find((k) => k.frame === 8)!.shapes).toEqual(keys[2].shapes);
    expect(track.keys.find((k) => k.frame === 14)!.shapes).toEqual(keys[3].shapes);
    expect(track.keys.find((k) => k.frame === 15)!.shapes).toEqual([]);
  });

test(`${"main"} retimes remembered chain segments with independent frame counts`, async ({
    page,
  }) => {
    const project = newProject();
    project.duration = 24;
    const art: Vector = {
      id: 'art',
      kind: 'rectangle',
      x: 20,
      y: 20,
      width: 20,
      height: 20,
      rotation: 0,
      fill: '#ff0000',
      stroke: '#000000',
      strokeWidth: 0,
      points: [],
    };
    const keys = [
      { frame: 0, shapes: [art] },
      { frame: 2, shapes: [art] },
      { frame: 6, shapes: [{ ...art, x: 100 }] },
      { frame: 10, shapes: [{ ...art, x: 180 }] },
      { frame: 11, shapes: [] },
    ];
    project.layers[0].keys = keys;
    {
      createBasicMotionSpan(project, [project.layers[0].id], 2, 6, 'linear');
      createBasicMotionSpan(project, [project.layers[0].id], 6, 10, 'in');
    }
    await page.addInitScript(
      (project) =>
        localStorage.setItem(
          'splash-recovery-v1',
          JSON.stringify({ project, folder: null, manifest: null }),
        ),
      project,
    );
    await page.goto('/');
    await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
    const read = () =>
      page.evaluate(
        () => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project,
      );
    {
      const box = (await page.getByLabel('Timeline frames').boundingBox())!;
      await page.mouse.click(box.x + 45, box.y + 40);
      await page.keyboard.down('Shift');
      await page.mouse.click(box.x + 189, box.y + 40);
      await page.keyboard.up('Shift');
    }
    const symbol = ('');
    const count = page.getByLabel(`Remembered${symbol} motion frame count`, { exact: true });
    const retime = page.getByRole('button', {
      name: `Retime remembered${symbol} motion`,
      exact: true,
    });
    const perSpan = page.getByLabel(`Remembered${symbol} motion per-span frame counts`, {
      exact: true,
    });
    await perSpan.fill('2, 9');
    await count.fill('4');
    await retime.click();
    await expect(page.getByRole('alert')).toContainText('at least three');
    await page
      .getByLabel(
        ('Shift following keys and remembered spans'),
        { exact: true },
      )
      .check();
    await perSpan.fill('5, 9');
    await count.fill('3');
    await retime.click();
    await expect(
      page.getByRole('button', { name: `Select remembered${symbol} frames 3–7`, exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: `Select remembered${symbol} frames 7–15`, exact: true }),
    ).toBeVisible();
    {
      await page.getByLabel('Drawing stage').focus();
      await page.keyboard.press('Control+z');
      expect((await read()).layers[0].motionSpans![0].end).toBe(6);
      await page.keyboard.press('Control+Shift+z');
    }
    await page
      .getByRole('button', { name: `Select remembered${symbol} frames 7–15`, exact: true })
      .click();
    await page
      .getByRole('button', { name: `Refresh remembered${symbol} motion`, exact: true })
      .click();

    const saved = await read(),
      track = (saved.layers[0]);
    expect(track.motionSpans!.map((s) => [s.start, s.end])).toEqual([
      [2, 6],
      [6, 14],
    ]);
    expect(track.keys.find((k) => k.frame === 10)!.shapes[0].x).toBe(120);
    expect(track.keys.find((k) => k.frame === 6)!.shapes).toEqual(keys[2].shapes);
    expect(track.keys.find((k) => k.frame === 14)!.shapes).toEqual(keys[3].shapes);
    expect(track.keys.find((k) => k.frame === 15)!.shapes).toEqual([]);
  });

for (const preserve of [false, true, 'cubic', 'path', 'waypoints', 'junction', 'properties', 'nodes', 'gradient', 'basis', 'turns', 'affineTurns', 'paint', 'interiorPath', 'weightedPaint', 'resampledPaint', 'symbolMotion', 'orderedPaint', 'pairedPaint', 'autoPaint', 'alignedNodes', 'rigidGroup', 'groupPath', 'groupScale', 'groupAxes', 'groupPivot', 'customPivot', 'pivotPath', 'pivotWaypoints', 'rotatingAxes', 'curveMatch', 'straightMatch', 'hintMatch', 'distanceMatch', 'distancePath', 'distanceRoute', 'tangentPath', 'pivotDistance', 'reverseRecipe', 'reverseWaypoints', 'reverseChain', 'reverseGroup', 'reverseCustomPivot', 'reverseSavedPivot', 'reverseAxes', 'reversePivotRoute', 'reverseHints', 'reverseGradient', 'reverseTangent', 'reverseLinearTangent', 'reverseDistanceTangent', 'reverseStraightTangent', 'reverseContour', 'sourceAlignedNodes', 'editSourceAlignedNodes', 'sourceHintMatch', 'reverseSourceHintMatch', 'correctedTangentPath', 'linearTangentPath', 'distanceLinearTangentPath', 'splitStraightTangent'] as const)
  test(`${"main"} promotes an edited remembered interior key with split regeneration and history (preserve ${preserve})`, async ({ page }) => {
    const ease = (preserve==='splitStraightTangent'||(preserve==='linearTangentPath'||preserve==='distanceLinearTangentPath')||preserve==='correctedTangentPath'||preserve==='distancePath'||preserve==='distanceRoute'||preserve==='tangentPath'||preserve==='pivotDistance')?'linear':preserve === 'cubic' ? { kind: 'cubic' as const, x1: 0.15, y1: 0.05, x2: 0.7, y2: 0.9 } : 'in';
    const path = preserve==='splitStraightTangent'?{startX:0,startY:0,endX:0,endY:0,waypoints:[{x:40,y:0}],tangent:true,headingOffset:10,headingOffsetEnd:30}:preserve==='reverseStraightTangent'?{startX:0,startY:0,endX:0,endY:0,waypoints:[{x:20,y:15}],tangent:true,headingOffset:10,headingOffsetEnd:30}:(preserve==='reversePivotRoute'||preserve==='reverseWaypoints'||preserve==='reverseGroup')?{startX:0,startY:0,endX:0,endY:0,curvedWaypoints:true,waypoints:[{x:20,y:30}]}:(preserve==='linearTangentPath'||preserve==='distanceLinearTangentPath')?{startX:32,startY:32,endX:-32,endY:-32,tangent:true,distance:preserve==='distanceLinearTangentPath',headingOffset:10,headingOffsetEnd:30}:preserve==='correctedTangentPath'?{startX:32,startY:32,endX:-32,endY:-32,tangent:true,headingOffset:-45}:(preserve==='reverseLinearTangent'||preserve==='reverseDistanceTangent')?{startX:30,startY:20,endX:-30,endY:20,tangent:true,distance:preserve==='reverseDistanceTangent',headingOffset:10,headingOffsetEnd:30}:preserve==='reverseTangent'?{startX:30,startY:20,endX:-30,endY:20,tangent:true}:preserve==='reverseRecipe'?{startX:20,startY:30,endX:-10,endY:20}:preserve==='pivotDistance'?{startX:32,startY:32,endX:-32,endY:32,distance:true}:preserve==='tangentPath'?{startX:32,startY:32,endX:-32,endY:32,tangent:true}:preserve==='distanceRoute'?{startX:0,startY:0,endX:0,endY:0,distance:true,curvedWaypoints:true,waypoints:[{x:48,y:0}],waypointTangents:[{x:16,y:16},{x:16,y:16},{x:16,y:-16}],waypointIncoming:[{x:-16,y:16}]}:preserve==='distancePath'?{startX:32,startY:32,endX:-32,endY:32,distance:true}:preserve==='pivotWaypoints'?{startX:0,startY:0,endX:0,endY:0,curvedWaypoints:true,waypoints:[{x:20,y:30}]}:(preserve === 'pivotPath'||preserve === 'groupPath'||preserve === 'groupScale'||preserve === 'groupAxes') ? {startX:20,startY:40,endX:-10,endY:20} : preserve === 'interiorPath' ? {startX:0,startY:0,endX:0,endY:0,curvedWaypoints:true,waypoints:[{x:20,y:30}]} : preserve === 'path' ? {startX:20,startY:-30,endX:-10,endY:50} : preserve === 'waypoints' ? {startX:0,startY:0,endX:0,endY:0,distance:true,waypoints:[{x:20,y:0},{x:20,y:30}]} : preserve === 'junction' ? {startX:0,startY:0,endX:0,endY:0,curvedWaypoints:true,waypoints:[{x:20,y:30},{x:50,y:-20},{x:60,y:40}]} : undefined;
    const project = newProject(); project.duration = 8;
    const shape: Vector = { id: 'split-art', kind: 'rectangle', x: 20, y: 30, width: 20, height: 20,
      rotation: 0, fill: '#ff0000', stroke: '#000000', strokeWidth: 0, points: [] };
    const keys = [{ frame: 0, shapes: [shape] }, { frame: 4, shapes: [{ ...shape, x: 100 }] }];
    if(preserve==='splitStraightTangent'){Object.assign(keys[0].shapes[0],{x:0,y:0});Object.assign(keys[1].shapes[0],{x:40,y:40});}
    if(preserve==='distancePath'||preserve==='distanceRoute'||preserve==='tangentPath'){keys[0].shapes[0].x=0;keys[0].shapes[0].y=0;keys[1].shapes[0].x=96;keys[1].shapes[0].y=0;}
    if(preserve==='correctedTangentPath'||(preserve==='linearTangentPath'||preserve==='distanceLinearTangentPath')){keys[0].shapes[0].x=0;keys[0].shapes[0].y=0;keys[1].shapes[0].x=96;keys[1].shapes[0].y=96;}
    const rotation=(preserve==='reverseAxes'||preserve==='reversePivotRoute')?{direction:'shortest' as const,turns:0,rigidGroups:true,axisGroupScale:true,axisGroupShear:true,rigidPivot:{x:15,y:-8}}:(preserve==='reverseCustomPivot'||preserve==='reverseSavedPivot')?{direction:'shortest' as const,turns:0,rigidGroups:true,uniformGroupScale:true,...(preserve==='reverseSavedPivot'?{savedGroupPivots:true}:{rigidPivot:{x:15,y:-8}})}:preserve==='reverseGroup'?{direction:'shortest' as const,turns:0,rigidGroups:true,uniformGroupScale:true}:preserve==='pivotDistance'?{direction:'shortest' as const,turns:0,rigidGroups:true,savedGroupPivots:true}:(preserve==='rigidGroup'||preserve==='groupPath'||preserve==='groupScale'||(preserve==='groupAxes'||preserve==='rotatingAxes')||preserve==='groupPivot'||(preserve==='customPivot'||(preserve==='pivotPath'||preserve==='pivotWaypoints')))?{direction:'clockwise' as const,turns:preserve==='groupAxes'?0:1,rigidGroups:true,...((preserve==='groupScale'||preserve==='groupPivot'||(preserve==='customPivot'||(preserve==='pivotPath'||preserve==='pivotWaypoints')))?{uniformGroupScale:true,...(preserve==='groupPivot'?{savedGroupPivots:true}:(preserve==='customPivot'||(preserve==='pivotPath'||preserve==='pivotWaypoints'))?{rigidPivot:{x:15,y:-8}}:{})}:(preserve==='groupAxes'||preserve==='rotatingAxes')?{axisGroupScale:true,axisGroupShear:true}:{})}:(preserve==='turns'||preserve==='affineTurns')?{direction:'clockwise' as const,turns:3}:undefined;
    if(rotation)for(const key of keys)key.shapes[0].rotation=key.frame?150:30;
    if(preserve==='symbolMotion'){project.symbols=[{id:'leaf',name:'Leaf',width:20,height:20,shapes:[{...shape}],timeline:{duration:3,keys:[]}}];for(const key of keys)Object.assign(key.shapes[0],{kind:'symbol',symbolId:'leaf',symbolPlayback:{mode:key.frame?'movie':'loop',firstFrame:key.frame?2:1}});}
    if((preserve==='rigidGroup'||preserve==='groupPath'||preserve==='groupScale'||(preserve==='groupAxes'||preserve==='rotatingAxes')||preserve==='groupPivot'||(preserve==='customPivot'||(preserve==='pivotPath'||preserve==='pivotWaypoints'))))for(const key of keys){const shape=key.shapes[0];shape.rotation=key.frame?90:0;shape.groups=['pair'];key.shapes.push({...shape,id:'member',x:shape.x+(key.frame?0:10),y:shape.y+(key.frame?10:0)});}
    if(preserve==='groupScale'||preserve==='groupPivot'||(preserve==='customPivot'||(preserve==='pivotPath'||preserve==='pivotWaypoints')))for(const key of keys)for(const item of key.shapes){const k=key.frame?2:1;item.transform=[k,0,0,k];if(key.frame&&item.id==='member')item.y+=10;}
    if((preserve==='groupAxes'||preserve==='rotatingAxes'))for(const key of keys)for(const item of key.shapes){item.rotation=0;item.transform=key.frame?[2,0.25,0.5,3]:[1,0,0,1];if(item.id==='member'){item.x=key.shapes[0].x+(key.frame?20:10);item.y=key.shapes[0].y+(key.frame?2.5:0);}}
    if(preserve==='rotatingAxes')for(const key of keys)for(const item of key.shapes){item.rotation=key.frame?90:0;if(key.frame&&item.id==='member'){item.x=key.shapes[0].x-2.5;item.y=key.shapes[0].y+20;}}
    if(preserve==='groupPivot')for(const key of keys)for(const item of key.shapes)item.pivot={x:15,y:-8};
    const correspondence=(preserve==='sourceHintMatch'||preserve==='reverseSourceHintMatch')?{source:{reverse:true},reverse:true,nodes:{curves:true,hints:[[[1,2] as const]]}}:preserve==='distanceMatch'?{nodes:{curves:true,distance:true,hints:[[[1,1] as const]]}}:(preserve==='hintMatch'||preserve==='reverseHints')?{nodes:{curves:true,hints:[[[1,2] as const]]}}:preserve==='straightMatch'?{nodes:true}:preserve==='curveMatch'?{nodes:{curves:true}}:(preserve==='sourceAlignedNodes'||preserve==='editSourceAlignedNodes')?{source:{start:1,reverse:true},start:1,reverse:true}:(preserve==='alignedNodes'||preserve==='reverseContour')?{start:1,reverse:true}:undefined;
    if(preserve==='editSourceAlignedNodes'||preserve==='sourceAlignedNodes'||preserve==='alignedNodes'||preserve==='reverseContour')for(const key of keys)Object.assign(key.shapes[0],{kind:'polygon',contours:[key.frame?[{x:40,y:0},{x:0,y:0},{x:0,y:40}]:[{x:0,y:0},{x:20,y:0},{x:0,y:20}]]});
    if(preserve==='curveMatch')for(const key of keys)Object.assign(key.shapes[0],{kind:'bezier',closed:false,nodes:key.frame?[{x:0,y:0,out:{x:8,y:-15}},{x:20,y:20,in:{x:12,y:10},out:{x:28,y:30}},{x:40,y:0,in:{x:32,y:-10}}]:[{x:0,y:0,out:{x:10,y:30}},{x:40,y:0,in:{x:30,y:30}}]});
    if(preserve==='straightMatch')for(const key of keys)Object.assign(key.shapes[0],{kind:'bezier',closed:false,nodes:key.frame?[{x:0,y:0},{x:24,y:0},{x:80,y:0}]:[{x:0,y:0},{x:40,y:0}]});
    if((preserve==='reverseSourceHintMatch'||preserve==='sourceHintMatch'||preserve==='hintMatch'||preserve==='reverseHints'))for(const key of keys)Object.assign(key.shapes[0],{kind:'bezier',closed:false,nodes:key.frame?[{x:0,y:0},{x:10,y:20},{x:20,y:30},{x:30,y:20},{x:40,y:0}]:[{x:0,y:0},{x:20,y:20},{x:40,y:0}]});
    if(preserve==='distanceMatch')for(const key of keys)Object.assign(key.shapes[0],{kind:'bezier',closed:false,nodes:[{x:0,y:0,out:{x:8,y:16}},{x:24,y:0,in:{x:16,y:16},out:{x:32,y:-16}},{x:48,y:0,in:{x:40,y:-16}}]});
    if(preserve==='reverseGroup'||preserve==='reverseCustomPivot'||preserve==='reverseSavedPivot')for(const key of keys){const shape=key.shapes[0],k=key.frame?2:1;Object.assign(shape,{rotation:key.frame?90:0,transform:[k,0,0,k],groups:['pair'],pivot:{x:15,y:-8}});key.shapes.push({...structuredClone(shape),id:'member',x:shape.x+(key.frame?0:10),y:shape.y+(key.frame?20:0)});}
    if(preserve==='reverseAxes'||preserve==='reversePivotRoute')for(const key of keys){const shape=key.shapes[0];Object.assign(shape,{rotation:key.frame?90:0,transform:key.frame?[2,0.25,0.5,3]:[1,0,0,1],groups:['pair']});key.shapes.push({...structuredClone(shape),id:'member',x:shape.x+(key.frame?-2.5:10),y:shape.y+(key.frame?20:0)});}
    const options=(preserve==='reversePivotRoute'||preserve==='reverseAxes'||preserve==='reverseGroup'||preserve==='reverseCustomPivot'||preserve==='reverseSavedPivot')?{affine:true}:(preserve==='reverseSourceHintMatch'||preserve==='sourceHintMatch'||preserve==='curveMatch'||preserve==='straightMatch'||(preserve==='hintMatch'||preserve==='reverseHints')||preserve==='distanceMatch')?{nodes:true}:(preserve==='groupScale'||(preserve==='groupAxes'||preserve==='rotatingAxes')||preserve==='groupPivot'||(preserve==='customPivot'||(preserve==='pivotPath'||preserve==='pivotWaypoints')))?{affine:true}:(preserve==='editSourceAlignedNodes'||preserve==='sourceAlignedNodes'||preserve==='alignedNodes'||preserve==='reverseContour')?{nodes:true}:(preserve==='autoPaint'||preserve==='reverseGradient')?{paint:true,gradientGeometry:true,gradientStops:{pairs:'auto' as const}}:preserve==='pairedPaint'?{paint:true,gradientGeometry:true,gradientStops:{pairs:[[0,0],[1,1],[1,2],[2,3]] as const}}:preserve==='orderedPaint'?{paint:true,gradientGeometry:true,gradientStops:'ordered' as const}:preserve==='resampledPaint'?{paint:true,gradientStops:true}:preserve==='weightedPaint'?{paint:true,gradientPremultiplied:true}:preserve==='paint'?{paint:true}:preserve==='properties'?{primitives:true,strokeWidth:true}:preserve==='nodes'?{nodes:true,curveTangents:true,curveSelfContacts:true}:preserve==='gradient'?{gradientGeometry:true}:(preserve==='basis'||preserve==='affineTurns')?{affine:true,gradientBasis:true}:undefined;
    if(preserve==='basis'||preserve==='affineTurns')for(const key of keys){key.shapes[0].transform=[key.frame?2:1,0,key.frame?0.5:0,1];key.shapes[0].gradient={kind:'linear',from:{x:0,y:0},to:{x:20,y:0},transform:[key.frame?3:1,0,key.frame?0.3:0,1],stops:[{offset:0,color:'#ff0000'},{offset:1,color:'#0000ff'}]};}
    if(preserve==='paint')for(const key of keys){const shape=key.shapes[0];shape.fill=key.frame?'#f0a050':'#000000';shape.stroke=key.frame?'#000000':'#f0a050';shape.gradient={kind:'linear',from:{x:0,y:0},to:{x:20,y:0},stops:[{offset:0,color:shape.fill,opacity:key.frame?0.8:0.2},{offset:1,color:shape.stroke}]};}
    if(preserve==='weightedPaint')for(const key of keys)key.shapes[0].gradient={kind:'linear',from:{x:0,y:0},to:{x:20,y:0},stops:[{offset:0,color:key.frame?'#0000ff':'#ff0000',opacity:key.frame?1:0},{offset:1,color:'#ffffff'}]};
    if(preserve==='resampledPaint')for(const key of keys)key.shapes[0].gradient={kind:'linear',from:{x:0,y:0},to:{x:20,y:0},stops:(key.frame?[0,0.25,1]:[0,0.5,0.5,1]).map((offset,index)=>({offset,color:key.frame?'#00a0f0':index>=2?'#a05000':'#000000',opacity:0.8}))};
    if(preserve==='orderedPaint')for(const key of keys)key.shapes[0].gradient={kind:'linear',from:{x:0,y:0},to:{x:20,y:0},stops:(key.frame?[0,0.75,1]:[0,0.25,0.25,1]).map((offset,index)=>({offset,color:key.frame?'#00a0f0':index>=2?'#a05000':'#000000',opacity:0.8}))};
    if(preserve==='pairedPaint')for(const key of keys)key.shapes[0].gradient={kind:'linear',from:{x:0,y:0},to:{x:20,y:0},stops:(key.frame?[0,0.2,0.6,1]:[0,0.4,0.4,1]).map(offset=>({offset,color:key.frame?'#f0a050':'#000000',opacity:1}))};
    if((preserve==='autoPaint'||preserve==='reverseGradient'))for(const key of keys)key.shapes[0].gradient={kind:'linear',from:{x:0,y:0},to:{x:20,y:0},stops:(key.frame?[0,0.2,0.6,1]:[0,0.4,0.4,1]).map(offset=>({offset,color:'#000000',opacity:1}))};
    if(preserve==='gradient')for(const key of keys)key.shapes[0].gradient={kind:'linear',from:{x:0,y:0},to:{x:key.frame?40:20,y:key.frame?20:0},stops:[{offset:0,color:'#ff0000'},{offset:key.frame?0.8:0.2,color:'#00ff00'},{offset:1,color:'#0000ff'}]};
    if(preserve==='nodes')for(const key of keys)Object.assign(key.shapes[0],{kind:'bezier',nodes:[{x:0,y:0,out:{x:5,y:0}},{x:key.frame?40:20,y:10,in:{x:15,y:10}}]});
    if(preserve==='properties'){Object.assign(keys[0].shapes[0],{cornerRadius:0,strokeWidth:1});Object.assign(keys[1].shapes[0],{width:60,height:40,cornerRadius:10,strokeWidth:8});}
    if(preserve==='pivotDistance')for(const key of keys){const a=key.shapes[0];Object.assign(a,{x:key.frame?96:0,y:0,rotation:0,groups:['pair'],pivot:{x:15,y:-8}});key.shapes.push({...structuredClone(a),id:'member',x:a.x+10});}
    {
      project.layers[0].keys = keys;
      createBasicMotionSpan(project, [project.layers[0].id], 0, 4, ease, options, path, rotation, correspondence);
      if (!preserve) project.layers[0].keys[2].shapes[0].x = 80;
    }
    if(preserve==='editSourceAlignedNodes'){
      const track=(project.layers[0]);
      const edited=track.keys.find(k=>k.frame===2)!.shapes[0];edited.x=80;edited.contours![0][0].x+=8;
    }
    if(preserve==='reverseChain'){
      splitBasicMotionSpan(project,[project.layers[0].id],0,4,2);
    }
    await page.addInitScript(p => localStorage.setItem('splash-recovery-v1', JSON.stringify({ project: p, folder: null, manifest: null })), project);
    await page.goto('/'); await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
    const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
    const symbol = ('');

    {
      const box = (await page.getByLabel('Timeline frames').boundingBox())!;
      await page.mouse.click(box.x + 9, box.y + 40);
      await page.keyboard.down('Shift');
      await page.mouse.click(box.x + 81, box.y + 40);
      await page.keyboard.up('Shift');
    }
    if(preserve!=='reverseChain')await page.getByRole('button', { name: `Select remembered${symbol} frames 1–5`, exact: true }).click();
    if (preserve==='reverseDistanceTangent' || preserve==='reverseStraightTangent') {
      // The seed came from Node. Capture Chromium's own generated keys for
      // the exact forward-reconstruction precondition before testing reversal.
      await page.getByRole('button',{name:`Refresh remembered${symbol} motion`,exact:true}).click();

      Object.assign(project, await read());

    }
    if(preserve==='reverseSourceHintMatch'||preserve==='reverseContour'||preserve==='reverseStraightTangent'||preserve==='reverseDistanceTangent'||preserve==='reverseLinearTangent'||preserve==='reverseTangent'||preserve==='reverseRecipe'||preserve==='reverseWaypoints'||preserve==='reverseChain'||preserve==='reverseGroup'||preserve==='reverseCustomPivot'||preserve==='reverseSavedPivot'||preserve==='reverseAxes'||preserve==='reversePivotRoute'||preserve==='reverseHints'||preserve==='reverseGradient'){
      await page.getByRole('button',{name:`Reverse remembered${symbol} motion`,exact:true}).click();
      {await page.getByLabel('Drawing stage').focus();await page.keyboard.press('Control+z');expect(await read()).toEqual(project);await page.keyboard.press('Control+Shift+z');}
      const saved=await read(),track=(saved.layers[0]);
      expect(track.motionSpans![0].ease).toBe('out');
      if(preserve==='reverseContour')expect(track.motionSpans![0].correspondence).toEqual({source:{start:1,reverse:true}});
      if(preserve==='reverseSourceHintMatch')expect(track.motionSpans![0].correspondence).toEqual({source:{reverse:true},reverse:true,nodes:{curves:true,hints:[[[2,1]]]}});
      if(preserve==='reverseTangent')expect(track.motionSpans![0].path!.headingOffset).toBeDefined();
      if(preserve==='reverseLinearTangent'||preserve==='reverseDistanceTangent'||preserve==='reverseStraightTangent'){const route=track.motionSpans![0].path!;expect(route.headingOffset).toBeDefined();expect(route.headingOffsetEnd!-route.headingOffset!).toBe(-20);}
      const original=(project.layers[0].keys);
      const result=(track.keys);
      for(const key of original.filter(k=>k.frame<=4))expect(result.find(k=>k.frame===4-key.frame)!.shapes).toEqual(key.shapes);
      expect(result.find(k=>k.frame===5)!.shapes).toEqual(original.find(k=>k.frame===4)!.shapes);
      return;
    }
    const split = page.getByRole('button', { name: `Split and regenerate remembered${symbol} motion`, exact: true });
    await page.getByLabel(`Remembered${symbol} motion split frame`, { exact: true }).fill('2');
    await split.click(); await expect(page.getByRole('alert')).toContainText('three frames');
    expect(await read()).toEqual(project);
    await page.getByLabel(`Remembered${symbol} motion split frame`, { exact: true }).fill('3');
    if (preserve && preserve!=='editSourceAlignedNodes') await page.getByLabel(`Preserve simple${symbol} motion when splitting`, { exact: true }).check();
    await split.click();
    await expect(page.getByRole('button', { name: `Select remembered${symbol} frames 1–3`, exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: `Select remembered${symbol} frames 3–5`, exact: true })).toBeVisible();
    {
      await page.getByLabel('Drawing stage').focus(); await page.keyboard.press('Control+z');
      expect(await read()).toEqual(project); await page.keyboard.press('Control+Shift+z');
    }
    await page.getByRole('button', { name: `Select remembered${symbol} frames 3–5`, exact: true }).click();
    await page.getByRole('button', { name: `Refresh remembered${symbol} motion`, exact: true }).click();

    const saved = await read(), track = (saved.layers[0]);
    expect(track.motionSpans!.map(s => [s.start, s.end])).toEqual([[0, 2], [2, 4]]);
    expect(typeof track.motionSpans![1].ease).toBe(preserve && preserve!=='editSourceAlignedNodes' && preserve!=='splitStraightTangent' && preserve!=='linearTangentPath' && preserve!=='distanceLinearTangentPath' && preserve!=='correctedTangentPath' && preserve!=='distancePath' && preserve!=='distanceRoute' && preserve!=='tangentPath' && preserve!=='pivotDistance' ? 'object' : 'string');
    expect(track.keys.find(k => k.frame === 1)!.shapes[0].x).toBeCloseTo(preserve && preserve!=='editSourceAlignedNodes' ? ((project.layers[0].keys)).find(k => k.frame === 1)!.shapes[0].x : 35, 12);
    expect(track.keys.find(k => k.frame === 2)!.shapes[0].x).toBeCloseTo(preserve && preserve!=='editSourceAlignedNodes' ? ((project.layers[0].keys)).find(k => k.frame === 2)!.shapes[0].x : 80, 12);
    expect(track.keys.find(k => k.frame === 3)!.shapes[0].x).toBeCloseTo(preserve && preserve!=='editSourceAlignedNodes' ? ((project.layers[0].keys)).find(k => k.frame === 3)!.shapes[0].x : 85, 12);
    expect(track.keys.find(k => k.frame === 4)!.shapes).toEqual(keys[1].shapes);
    if(preserve==='splitStraightTangent'){
      expect(track.motionSpans!.map(s=>[s.path?.headingOffset,s.path?.headingOffsetEnd])).toEqual([[10,-90],[-90,30]]);
      expect(track.keys.find(k=>k.frame===2)!.shapes[0].rotation).toBe(110);
    }
    if((preserve==='linearTangentPath'||preserve==='distanceLinearTangentPath')){
      expect(track.motionSpans!.map(s=>[s.path?.headingOffset,s.path?.headingOffsetEnd])).toEqual([[10,-45],[-45,30]]);
      const original=(project.layers[0].keys);
      for(const frame of [1,2,3])expect(track.keys.find(k=>k.frame===frame)!.shapes[0].rotation).toBeCloseTo(original.find(k=>k.frame===frame)!.shapes[0].rotation,10);
    }
    if(preserve==='correctedTangentPath'){expect(track.motionSpans!.every(s=>s.path?.headingOffset===-45)).toBe(true);for(const key of track.keys.filter(k=>k.frame<4))expect(key.shapes[0].rotation).toBe(0);}
    if(preserve==='turns'||preserve==='affineTurns'){
      expect(track.motionSpans!.map(s=>s.rotation)).toEqual([{direction:'clockwise',turns:0},{direction:'clockwise',turns:2}]);
      const original=(project.layers[0].keys);
      for(const frame of [1,2,3])expect(track.keys.find(k=>k.frame===frame)!.shapes[0].rotation).toBeCloseTo(original.find(k=>k.frame===frame)!.shapes[0].rotation,10);
    }
    if(preserve==='paint'||preserve==='weightedPaint'||preserve==='resampledPaint'||preserve==='orderedPaint'||preserve==='pairedPaint'||preserve==='autoPaint'){
      const original=(project.layers[0].keys);
      for(const frame of [1,2,3]){const a=track.keys.find(k=>k.frame===frame)!.shapes[0],b=original.find(k=>k.frame===frame)!.shapes[0];expect(a.fill).toBe(b.fill);expect(a.stroke).toBe(b.stroke);expect(a.gradient!.stops[0].color).toBe(b.gradient!.stops[0].color);expect(a.gradient!.stops[0].opacity).toBeCloseTo(b.gradient!.stops[0].opacity!,12);}
      expect(track.motionSpans!.every(s=>s.options?.paint)).toBe(true);
      if(preserve==='autoPaint'){for(const span of track.motionSpans!)expect(Array.isArray((span.options!.gradientStops as {pairs:unknown}).pairs)).toBe(true);for(const frame of [1,2,3]){const a=track.keys.find(k=>k.frame===frame)!.shapes[0].gradient!.stops,b=original.find(k=>k.frame===frame)!.shapes[0].gradient!.stops;expect(a.length).toBe(b.length);a.forEach((stop,i)=>expect(stop.offset).toBeCloseTo(b[i].offset,12));}}
      if(preserve==='pairedPaint'){expect(track.motionSpans![1].options?.gradientStops).toEqual({pairs:[[0,0],[1,1],[2,2],[3,3]]});for(const frame of [1,2,3]){const a=track.keys.find(k=>k.frame===frame)!.shapes[0].gradient!.stops,b=original.find(k=>k.frame===frame)!.shapes[0].gradient!.stops;expect(a.length).toBe(b.length);a.forEach((stop,i)=>{expect(stop.color).toBe(b[i].color);expect(stop.offset).toBeCloseTo(b[i].offset,12);});}}
      if(preserve==='orderedPaint'){expect(track.motionSpans!.every(s=>s.options?.gradientStops==='ordered')).toBe(true);for(const frame of [1,2,3])expect(track.keys.find(k=>k.frame===frame)!.shapes[0].gradient!.stops).toEqual(original.find(k=>k.frame===frame)!.shapes[0].gradient!.stops);}
      if(preserve==='resampledPaint'){expect(track.motionSpans!.every(s=>s.options?.gradientStops===true)).toBe(true);for(const frame of [1,2,3])expect(track.keys.find(k=>k.frame===frame)!.shapes[0].gradient!.stops).toEqual(original.find(k=>k.frame===frame)!.shapes[0].gradient!.stops);}
      if(preserve==='weightedPaint')expect(track.motionSpans!.every(s=>s.options?.gradientPremultiplied)).toBe(true);
    }
    if(preserve==='symbolMotion'){const original=(project.layers[0].keys);for(const frame of [1,2,3])expect(track.keys.find(k=>k.frame===frame)!.shapes[0].symbolPlayback).toEqual(original.find(k=>k.frame===frame)!.shapes[0].symbolPlayback);}
    if(preserve==='editSourceAlignedNodes'){
      expect(track.motionSpans!.map(s=>s.correspondence)).toEqual([{source:{start:1,reverse:true}},{start:1,reverse:true}]);
      const original=(project.layers[0].keys);
      expect(track.keys.find(k=>k.frame===2)!.shapes).toEqual(original.find(k=>k.frame===2)!.shapes);
      expect(track.keys.find(k=>k.frame===1)!.shapes[0].contours![0][0].x).toBe(20.75);
      expect(track.keys.find(k=>k.frame===3)!.shapes[0].contours![0][0].x).toBe(17.25);
    }
    if(preserve==='sourceHintMatch'){
      expect(track.motionSpans!.map(s=>s.correspondence)).toEqual([{source:{reverse:true},nodes:{curves:true,hints:[[[1,2]]]}},{reverse:true,nodes:{curves:true,hints:[[[2,2]]]}}]);
      const original=(project.layers[0].keys);
      for(const frame of [1,2,3]){const a=track.keys.find(k=>k.frame===frame)!.shapes[0].nodes!,b=original.find(k=>k.frame===frame)!.shapes[0].nodes!;expect(a.length).toBe(b.length);a.forEach((n,j)=>{expect(n.x).toBeCloseTo(b[j].x,11);expect(n.y).toBeCloseTo(b[j].y,11);});}
    }
    if(preserve==='sourceAlignedNodes'){
      expect(track.motionSpans!.map(s=>s.correspondence)).toEqual([{source:{start:1,reverse:true}},{start:1,reverse:true}]);
      const original=(project.layers[0].keys);
      for(const frame of [1,2,3])expect(track.keys.find(k=>k.frame===frame)!.shapes[0].contours).toEqual(original.find(k=>k.frame===frame)!.shapes[0].contours);
    }
    if(preserve==='alignedNodes'){expect(track.motionSpans![0].correspondence).toBeUndefined();expect(track.motionSpans![1].correspondence).toEqual(correspondence);const original=(project.layers[0].keys);for(const frame of [1,2,3])expect(track.keys.find(k=>k.frame===frame)!.shapes[0].contours).toEqual(original.find(k=>k.frame===frame)!.shapes[0].contours);}
    if((preserve==='rigidGroup'||preserve==='groupPath'||preserve==='groupScale'||(preserve==='groupAxes'||preserve==='rotatingAxes')||preserve==='groupPivot'||(preserve==='customPivot'||(preserve==='pivotPath'||preserve==='pivotWaypoints')))){expect(track.motionSpans!.every(s=>s.rotation?.rigidGroups)).toBe(true);const original=(project.layers[0].keys);for(const frame of [1,2,3])for(let i=0;i<2;i++){const a=track.keys.find(k=>k.frame===frame)!.shapes[i],b=original.find(k=>k.frame===frame)!.shapes[i];for(const field of ['x','y','rotation'] as const)expect(a[field]).toBeCloseTo(b[field],10);if(preserve==='groupPivot')expect(a.pivot).toEqual(b.pivot);if(preserve==='groupScale'||(preserve==='groupAxes'||preserve==='rotatingAxes')||preserve==='groupPivot'||(preserve==='customPivot'||(preserve==='pivotPath'||preserve==='pivotWaypoints')))a.transform!.forEach((v,k)=>expect(v).toBeCloseTo(b.transform![k],12));}}
    if(preserve==='properties'){
      const original=(project.layers[0].keys);
      for(const frame of [1,2,3])for(const field of ['width','height','cornerRadius','strokeWidth'] as const)
        expect(track.keys.find(k=>k.frame===frame)!.shapes[0][field]).toBeCloseTo(original.find(k=>k.frame===frame)!.shapes[0][field]!,12);
      expect(track.motionSpans!.every(s=>s.options?.primitives&&s.options?.strokeWidth)).toBe(true);
    }
    if(preserve==='curveMatch'||preserve==='straightMatch'||preserve==='hintMatch'||preserve==='distanceMatch'){
      expect(track.motionSpans!.every(s=>s.options?.nodes)).toBe(true);expect(track.motionSpans!.map(s=>s.correspondence)).toEqual(preserve==='hintMatch'?[correspondence,{nodes:{curves:true,hints:[[[2,2]]]}}]:[correspondence,correspondence]);
      const original=(project.layers[0].keys);
      for(const frame of [1,2,3]){const a=track.keys.find(k=>k.frame===frame)!.shapes[0].nodes!,b=original.find(k=>k.frame===frame)!.shapes[0].nodes!;expect(a.length).toBe(b.length);a.forEach((node,j)=>{for(const part of [undefined,'in','out'] as const){const x=part?node[part]:node,y=part?b[j][part]:b[j];expect(Boolean(x)).toBe(Boolean(y));if(x&&y){expect(x.x).toBeCloseTo(y.x,11);expect(x.y).toBeCloseTo(y.y,11);}}});}
    }
    if(preserve==='nodes'){
      const original=(project.layers[0].keys);
      for(const frame of [1,2,3]){
        const a=track.keys.find(k=>k.frame===frame)!.shapes[0].nodes!,b=original.find(k=>k.frame===frame)!.shapes[0].nodes!;
        for(let n=0;n<a.length;n++)for(const field of ['x','y'] as const)expect(a[n][field]).toBeCloseTo(b[n][field],12);
      }
      expect(track.motionSpans!.every(s=>s.options?.nodes&&s.options?.curveTangents&&s.options?.curveSelfContacts)).toBe(true);
    }
    if(preserve==='gradient'){
      const original=(project.layers[0].keys);
      for(const frame of [1,2,3]){
        const a=track.keys.find(k=>k.frame===frame)!.shapes[0].gradient!,b=original.find(k=>k.frame===frame)!.shapes[0].gradient!;
        for(const point of ['from','to'] as const)for(const field of ['x','y'] as const)expect(a[point][field]).toBeCloseTo(b[point][field],12);
        expect(a.stops[1].offset).toBeCloseTo(b.stops[1].offset,12);
      }
      expect(track.motionSpans!.every(s=>s.options?.gradientGeometry)).toBe(true);
    }
    if(preserve==='basis'||preserve==='affineTurns'){
      const original=(project.layers[0].keys);
      for(const frame of [1,2,3]){
        const a=track.keys.find(k=>k.frame===frame)!.shapes[0],b=original.find(k=>k.frame===frame)!.shapes[0];
        for(let i=0;i<4;i++){expect(a.transform![i]).toBeCloseTo(b.transform![i],12);expect(a.gradient!.transform![i]).toBeCloseTo(b.gradient!.transform![i],12);}
      }
      expect(track.motionSpans!.every(s=>s.options?.affine&&s.options?.gradientBasis)).toBe(true);
    }
    if(path){
      expect(track.motionSpans![0].path).not.toEqual(path);
      expect(track.motionSpans![1].path).not.toEqual(path);
      const original=(project.layers[0].keys);
      for(const frame of [1,2,3]) expect(track.keys.find(k=>k.frame===frame)!.shapes[0].y).toBeCloseTo(original.find(k=>k.frame===frame)!.shapes[0].y,12);
    }
  });


test('exported held keys preserve blank boundaries and root wraps across large jumps', async ({ page }) => {
  const p = newProject();
  p.width = 100; p.height = 100; p.duration = 1000; p.fps = 10;
  p.layers[0].keys = Array.from({ length: 100 }, (_, i) => ({
    frame: i * 10,
    shapes: i % 2 ? [] : [{
      id: 'art', kind: 'rectangle' as const, x: 0, y: 0, width: 50, height: 50,
      rotation: 0, fill: '#ff0000', stroke: '#000000', strokeWidth: 0, points: [],
    }],
  }));
  await page.goto('about:blank');
  await page.evaluate(() => {
    let next: FrameRequestCallback;
    window.requestAnimationFrame = callback => { next = callback; return 1; };
    Object.assign(window, { renderFrame: (frame: number) => next(frame * 100 + (frame ? 0.01 : 0)) });
  });
  await page.setContent(exportHTML(p));
  for (const frame of [0, 9, 10, 19, 20, 989, 990, 999, 1000, 1020, 1999, 2000]) {
    const pixel = await page.evaluate(frame => {
      (window as unknown as { renderFrame(frame: number): void }).renderFrame(frame);
      return Array.from(document.querySelector('canvas')!.getContext('2d')!.getImageData(20, 20, 1, 1).data);
    }, frame);
    expect(pixel).toEqual(Math.floor((frame % 1000) / 10) % 2 ? [255,255,255,255] : [255,0,0,255]);
  }
});


for(const transparent of [false,true])for(const scale of [0.5,2])test(`current-frame PNG exports document pixels with nested movie reentry and leaves history untouched (transparent ${transparent}, scale ${scale})`, async ({page}) => {
  const p=newProject(); p.width=120; p.height=80; p.duration=8; p.fps=30;
  const art:Vector={id:'art',kind:'rectangle',x:0,y:0,width:30,height:30,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};
  p.symbols=[{id:'leaf',name:'Leaf',width:30,height:30,shapes:[art],timeline:{duration:3,keys:[
    {frame:1,shapes:[{...art,fill:'#00ff00'}]}, {frame:2,shapes:[{...art,fill:'#0000ff'}]},
  ]}}];
  const instance:Vector={...art,id:'instance',kind:'symbol',symbolId:'leaf',x:10,y:10,symbolPlayback:{mode:'movie',firstFrame:0}};
  p.symbols.push({id:'button',name:'Button',width:30,height:30,shapes:[{...instance,x:0,y:0}],
    timeline:{duration:3,keys:[{frame:1,shapes:[art]},{frame:2,shapes:[art]}]},
    buttonStates:{up:0,over:1,down:1,hit:2}});
  const button:Vector={...instance,id:'button-instance',symbolId:'button',x:60,symbolPlayback:{mode:'single',firstFrame:0}};
  p.layers[0].keys=[{frame:0,shapes:[instance]},{frame:2,shapes:[]},{frame:4,shapes:[instance]}];
  p.layers.push({id:'button-track',name:'Button',visible:true,locked:false,keys:[{frame:0,shapes:[button]}]});
  await page.addInitScript(p=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project:p,folder:null,manifest:null})),p);
  await page.goto('/'); await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
  for(const frame of [0,2,5,6]) {
    const box=(await page.getByLabel('Timeline frames').boundingBox())!;
    await page.mouse.click(box.x+frame*18+9,box.y+68);
    await openExportSettings(page);
    await page.getByLabel('Transparent PNG background',{exact:true}).setChecked(transparent);
    await page.getByLabel('PNG export scale',{exact:true}).selectOption(String(scale));
    const downloading=page.waitForEvent('download');
    await page.getByRole('button',{name:'Export current frame PNG…',exact:true}).click();
    const download=await downloading;
    expect(download.suggestedFilename()).toContain(`frame-${frame+1}.png`);
    const data=(await fs.readFile((await download.path())!)).toString('base64');
    const result=await page.evaluate(async ({data,scale})=>{
      const image=new Image(); image.src='data:image/png;base64,'+data; await image.decode();
      const canvas=document.createElement('canvas'); canvas.width=image.width; canvas.height=image.height;
      const ctx=canvas.getContext('2d')!; ctx.drawImage(image,0,0);
      return {width:image.width,height:image.height,pixel:[...ctx.getImageData(20*scale,20*scale,1,1).data],button:[...ctx.getImageData(70*scale,20*scale,1,1).data]};
    },{data,scale});
    expect(result).toEqual({width:120*scale,height:80*scale,button:frame%3===0?[255,0,0,255]:[0,0,255,255],pixel:frame===0?[255,0,0,255]:frame===5?[0,255,0,255]:frame===6?[0,0,255,255]:(transparent?[0,0,0,0]:[255,255,255,255])});
    expect(await page.locator('iframe[title="PNG frame renderer"]').count()).toBe(0);
  }
  expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
});

test('current-frame PNG encoding failure removes its renderer and restores export availability', async ({page}) => {
  await page.addInitScript(() => { HTMLCanvasElement.prototype.toBlob = function(callback) { callback(null); }; });
  await page.goto('/');
  await openExportSettings(page);
  await page.getByRole('button',{name:'Export current frame PNG…',exact:true}).click();
  await expect(page.getByRole('alert')).toContainText('PNG encoding failed');
  await expect(page.locator('iframe[title="PNG frame renderer"]')).toHaveCount(0);
  await openExportSettings(page);
  await expect(page.getByRole('button',{name:'Export current frame PNG…',exact:true})).toBeEnabled();
});

for (const action of ['cancel','timeout','cancel readiness'] as const)
  test(`current-frame PNG ${action} releases a stalled renderer without downloading or changing recovery`, async ({page}) => {
    await page.addInitScript(action => {
      if(action==='cancel readiness' && window!==window.top) Object.defineProperty(document.fonts,'ready',{value:new Promise(()=>{})});
      HTMLCanvasElement.prototype.toBlob = function() { document.documentElement.dataset.encoding = 'stalled'; };
      if(action==='timeout') {
        const original=window.setTimeout;
        window.setTimeout=((callback:TimerHandler,delay?:number,...args:unknown[])=>original(callback,delay===60000&&document.querySelector('iframe')?.contentDocument?.documentElement.dataset.encoding==='stalled'?300:delay,...args)) as typeof setTimeout;
      }
    },action);
    await page.goto('/');
    const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
    let downloads=0; page.on('download',()=>downloads++);
    await openExportSettings(page);
    await page.getByRole('button',{name:'Export current frame PNG…',exact:true}).click();
    if(action!=='timeout') {
      if(action==='cancel') await expect(page.frameLocator('iframe[title="PNG frame renderer"]').locator('html')).toHaveAttribute('data-encoding','stalled');
      else await expect(page.frameLocator('iframe[title="PNG frame renderer"]').locator('canvas')).toHaveCount(1);
      await page.getByRole('button',{name:'Cancel PNG export',exact:true}).click();
      await expect(page.getByText('PNG export cancelled',{exact:true})).toBeVisible();
    } else await expect(page.getByRole('alert')).toContainText('PNG encoding timed out');
    await expect(page.locator('iframe[title="PNG frame renderer"]')).toHaveCount(0);
    await expect(page.getByRole('button',{name:'Cancel PNG export',exact:true})).toHaveCount(0);
    await openExportSettings(page);
    await expect(page.getByRole('button',{name:'Export current frame PNG…',exact:true})).toBeEnabled();
    expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
    expect(downloads).toBe(0);
  });

for(const range of [false,true])for(const transparent of [false,true]) test(`PNG sequence ZIP exports nested frames with continuous clocks and unchanged history (range ${range}, transparent ${transparent})`, async ({page}) => {
  const scale=range?2:1;
  const p=newProject(); p.width=120; p.height=80; p.duration=8; p.fps=30;
  const art:Vector={id:'art',kind:'rectangle',x:0,y:0,width:30,height:30,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};
  p.symbols=[{id:'leaf',name:'Leaf',width:30,height:30,shapes:[art],timeline:{duration:3,keys:[
    {frame:1,shapes:[{...art,fill:'#00ff00'}]}, {frame:2,shapes:[{...art,fill:'#0000ff'}]},
  ]}}];
  const instance:Vector={...art,id:'instance',kind:'symbol',symbolId:'leaf',x:10,y:10,symbolPlayback:{mode:'movie',firstFrame:0}};
  p.symbols.push({id:'button',name:'Button',width:30,height:30,shapes:[{...instance,x:0,y:0}],
    timeline:{duration:3,keys:[{frame:1,shapes:[art]},{frame:2,shapes:[art]}]},
    buttonStates:{up:0,over:1,down:1,hit:2}});
  const button:Vector={...instance,id:'button-instance',symbolId:'button',x:60,symbolPlayback:{mode:'single',firstFrame:0}};
  p.layers[0].keys=[{frame:0,shapes:[instance]},{frame:2,shapes:[]},{frame:4,shapes:[instance]}];
  p.layers.push({id:'button-track',name:'Button',visible:true,locked:false,keys:[{frame:0,shapes:[button]}]});
  await page.addInitScript(p=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project:p,folder:null,manifest:null})),p);
  await page.goto('/'); await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  if(range){const box=(await page.getByLabel('Timeline frames').boundingBox())!;await page.mouse.click(box.x+45,box.y+40);await page.keyboard.down('Shift');await page.mouse.click(box.x+117,box.y+40);await page.keyboard.up('Shift');}
  const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
  await openExportSettings(page);
  if(transparent)await page.getByLabel('Transparent PNG background',{exact:true}).check();
  await page.getByLabel('PNG export scale',{exact:true}).selectOption(String(scale));
  const downloading=page.waitForEvent('download');
  await page.getByRole('button',{name:range?'Export selected PNG range ZIP…':'Export PNG sequence ZIP…',exact:true}).click();
  const download=await downloading;
  expect(download.suggestedFilename()).toContain('-frames.zip');
  await download.saveAs(test.info().outputPath('sequence.zip'));
  const zip=await fs.readFile((await download.path())!);
  const entries=new Map<string,Buffer>();
  let cursor=zip.readUInt32LE(zip.length-6);
  expect(zip.readUInt16LE(zip.length-12)).toBe(range?6:9);
  for(let entry=0;entry<(range?6:9);entry++) {
    expect(zip.readUInt32LE(cursor)).toBe(0x02014b50);
    const length=zip.readUInt16LE(cursor+28), size=zip.readUInt32LE(cursor+24), local=zip.readUInt32LE(cursor+42);
    const name=zip.subarray(cursor+46,cursor+46+length).toString();
    const dataStart=local+30+zip.readUInt16LE(local+26)+zip.readUInt16LE(local+28);
    entries.set(name,zip.subarray(dataStart,dataStart+size));
    cursor+=46+length+zip.readUInt16LE(cursor+30)+zip.readUInt16LE(cursor+32);
  }
  expect(JSON.parse(entries.get('sequence.json')!.toString())).toMatchObject({frames:range?5:8,fps:30,width:120*scale,height:80*scale,firstFrame:range?3:1,background:transparent?'transparent':p.background});
  for(let frame=range?2:0;frame<(range?7:8);frame++) {
    const data=entries.get(`frame-${String(frame+1).padStart(6,'0')}.png`)!.toString('base64');
    const result=await page.evaluate(async ({data,scale})=>{
      const image=new Image(); image.src='data:image/png;base64,'+data; await image.decode();
      const canvas=document.createElement('canvas'); canvas.width=image.width; canvas.height=image.height;
      const ctx=canvas.getContext('2d')!; ctx.drawImage(image,0,0);
      return {width:image.width,height:image.height,pixel:[...ctx.getImageData(20*scale,20*scale,1,1).data],button:[...ctx.getImageData(70*scale,20*scale,1,1).data]};
    },{data,scale});
    const colors=[[255,0,0,255],[0,255,0,255],[0,0,255,255]];
    expect(result).toEqual({width:120*scale,height:80*scale,button:colors[frame%3],pixel:frame===2||frame===3?(transparent?[0,0,0,0]:[255,255,255,255]):colors[(frame<2?frame:frame-4)%3]});
    expect(await page.locator('iframe[title="PNG frame renderer"]').count()).toBe(0);
  }
  expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
});

for(const range of [false,true])for(const transparent of [false,true]) test(`PNG sprite sheet exports nested frames with continuous clocks and unchanged history (range ${range}, transparent ${transparent})`, async ({page}) => {
  const scale=range?2:1;
  const p=newProject(); p.width=120; p.height=80; p.duration=8; p.fps=30;
  const art:Vector={id:'art',kind:'rectangle',x:0,y:0,width:30,height:30,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};
  p.symbols=[{id:'leaf',name:'Leaf',width:30,height:30,shapes:[art],timeline:{duration:3,keys:[
    {frame:1,shapes:[{...art,fill:'#00ff00'}]}, {frame:2,shapes:[{...art,fill:'#0000ff'}]},
  ]}}];
  const instance:Vector={...art,id:'instance',kind:'symbol',symbolId:'leaf',x:10,y:10,symbolPlayback:{mode:'movie',firstFrame:0}};
  p.symbols.push({id:'button',name:'Button',width:30,height:30,shapes:[{...instance,x:0,y:0}],
    timeline:{duration:3,keys:[{frame:1,shapes:[art]},{frame:2,shapes:[art]}]},
    buttonStates:{up:0,over:1,down:1,hit:2}});
  const button:Vector={...instance,id:'button-instance',symbolId:'button',x:60,symbolPlayback:{mode:'single',firstFrame:0}};
  p.layers[0].keys=[{frame:0,shapes:[instance]},{frame:2,shapes:[]},{frame:4,shapes:[instance]}];
  p.layers.push({id:'button-track',name:'Button',visible:true,locked:false,keys:[{frame:0,shapes:[button]}]});
  await page.addInitScript(p=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project:p,folder:null,manifest:null})),p);
  await page.goto('/'); await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  if(range){const box=(await page.getByLabel('Timeline frames').boundingBox())!;await page.mouse.click(box.x+45,box.y+40);await page.keyboard.down('Shift');await page.mouse.click(box.x+117,box.y+40);await page.keyboard.up('Shift');}
  const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
  await openExportSettings(page);
  if(transparent)await page.getByLabel('Transparent PNG background',{exact:true}).check();
  await page.getByLabel('PNG export scale',{exact:true}).selectOption(String(scale));
  const downloading=page.waitForEvent('download');
  await page.getByRole('button',{name:range?'Export selected PNG sprite sheet ZIP…':'Export PNG sprite sheet ZIP…',exact:true}).click();
  const download=await downloading;
  expect(download.suggestedFilename()).toContain('-sheet.zip');
  await download.saveAs(test.info().outputPath('sequence.zip'));
  const zip=await fs.readFile((await download.path())!);
  const entries=new Map<string,Buffer>();
  let cursor=zip.readUInt32LE(zip.length-6);
  expect(zip.readUInt16LE(zip.length-12)).toBe(2);
  for(let entry=0;entry<2;entry++) {
    expect(zip.readUInt32LE(cursor)).toBe(0x02014b50);
    const length=zip.readUInt16LE(cursor+28), size=zip.readUInt32LE(cursor+24), local=zip.readUInt32LE(cursor+42);
    const name=zip.subarray(cursor+46,cursor+46+length).toString();
    const dataStart=local+30+zip.readUInt16LE(local+26)+zip.readUInt16LE(local+28);
    entries.set(name,zip.subarray(dataStart,dataStart+size));
    cursor+=46+length+zip.readUInt16LE(cursor+30)+zip.readUInt16LE(cursor+32);
  }
  expect(JSON.parse(entries.get('sequence.json')!.toString())).toMatchObject({frames:range?5:8,fps:30,width:120*scale,height:80*scale,firstFrame:range?3:1,background:transparent?'transparent':p.background});
  for(let frame=range?2:0;frame<(range?7:8);frame++) {
    const manifest=JSON.parse(entries.get('sequence.json')!.toString());
    const tile=manifest.tiles.find((t:{frame:number})=>t.frame===frame+1);
    expect(tile).toMatchObject({frame:frame+1,width:120*scale,height:80*scale});
    const data=entries.get('sheet.png')!.toString('base64');
    const result=await page.evaluate(async ({data,scale,tile})=>{
      const image=new Image(); image.src='data:image/png;base64,'+data; await image.decode();
      const canvas=document.createElement('canvas'); canvas.width=image.width; canvas.height=image.height;
      const ctx=canvas.getContext('2d')!; ctx.drawImage(image,0,0);
      return {width:image.width,height:image.height,pixel:[...ctx.getImageData(tile.x+20*scale,tile.y+20*scale,1,1).data],button:[...ctx.getImageData(tile.x+70*scale,tile.y+20*scale,1,1).data]};
    },{data,scale,tile});
    const colors=[[255,0,0,255],[0,255,0,255],[0,0,255,255]];
    expect(result).toEqual({width:manifest.sheetWidth,height:manifest.sheetHeight,button:colors[frame%3],pixel:frame===2||frame===3?(transparent?[0,0,0,0]:[255,255,255,255]):colors[(frame<2?frame:frame-4)%3]});
    expect(await page.locator('iframe[title="PNG frame renderer"]').count()).toBe(0);
  }
  expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
});

for(const transparent of [false,true]) test(`PNG paged sprite sheet exports nested frames with continuous clocks and unchanged history (transparent ${transparent})`, async ({page}) => {
  const range=false, scale=1;
  const p=newProject(); p.width=120; p.height=80; p.duration=65; p.fps=30;
  const art:Vector={id:'art',kind:'rectangle',x:0,y:0,width:30,height:30,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};
  p.symbols=[{id:'leaf',name:'Leaf',width:30,height:30,shapes:[art],timeline:{duration:3,keys:[
    {frame:1,shapes:[{...art,fill:'#00ff00'}]}, {frame:2,shapes:[{...art,fill:'#0000ff'}]},
  ]}}];
  const instance:Vector={...art,id:'instance',kind:'symbol',symbolId:'leaf',x:10,y:10,symbolPlayback:{mode:'movie',firstFrame:0}};
  p.symbols.push({id:'button',name:'Button',width:30,height:30,shapes:[{...instance,x:0,y:0}],
    timeline:{duration:3,keys:[{frame:1,shapes:[art]},{frame:2,shapes:[art]}]},
    buttonStates:{up:0,over:1,down:1,hit:2}});
  const button:Vector={...instance,id:'button-instance',symbolId:'button',x:60,symbolPlayback:{mode:'single',firstFrame:0}};
  p.layers[0].keys=[{frame:0,shapes:[instance]},{frame:2,shapes:[]},{frame:4,shapes:[instance]}];
  p.layers.push({id:'button-track',name:'Button',visible:true,locked:false,keys:[{frame:0,shapes:[button]}]});
  await page.addInitScript(p=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project:p,folder:null,manifest:null})),p);
  await page.goto('/'); await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  if(range){const box=(await page.getByLabel('Timeline frames').boundingBox())!;await page.mouse.click(box.x+45,box.y+40);await page.keyboard.down('Shift');await page.mouse.click(box.x+117,box.y+40);await page.keyboard.up('Shift');}
  const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
  await openExportSettings(page);
  if(transparent)await page.getByLabel('Transparent PNG background',{exact:true}).check();
  await page.getByLabel('PNG export scale',{exact:true}).selectOption(String(scale));
  await page.getByLabel('PNG sprite sheet padding',{exact:true}).selectOption('2');
  await page.getByLabel('Extend sprite edges into padding',{exact:true}).check();
  const downloading=page.waitForEvent('download');
  await page.getByRole('button',{name:range?'Export selected PNG sprite sheet ZIP…':'Export PNG sprite sheet ZIP…',exact:true}).click();
  const download=await downloading;
  expect(download.suggestedFilename()).toContain('-sheet.zip');
  await download.saveAs(test.info().outputPath('sequence.zip'));
  const zip=await fs.readFile((await download.path())!);
  const entries=new Map<string,Buffer>();
  let cursor=zip.readUInt32LE(zip.length-6);
  expect(zip.readUInt16LE(zip.length-12)).toBe(3);
  for(let entry=0;entry<3;entry++) {
    expect(zip.readUInt32LE(cursor)).toBe(0x02014b50);
    const length=zip.readUInt16LE(cursor+28), size=zip.readUInt32LE(cursor+24), local=zip.readUInt32LE(cursor+42);
    const name=zip.subarray(cursor+46,cursor+46+length).toString();
    const dataStart=local+30+zip.readUInt16LE(local+26)+zip.readUInt16LE(local+28);
    entries.set(name,zip.subarray(dataStart,dataStart+size));
    cursor+=46+length+zip.readUInt16LE(cursor+30)+zip.readUInt16LE(cursor+32);
  }
  expect(JSON.parse(entries.get('sequence.json')!.toString())).toMatchObject({frames:range?5:65,fps:30,width:120*scale,height:80*scale,firstFrame:range?3:1,background:transparent?'transparent':p.background});
  for(let frame=range?2:0;frame<(range?7:65);frame++) {
    const manifest=JSON.parse(entries.get('sequence.json')!.toString());
    expect(manifest.padding).toBe(2);expect(manifest.extrude).toBe(true);
    const tile=manifest.tiles.find((t:{frame:number})=>t.frame===frame+1);
    expect(tile).toMatchObject({frame:frame+1,width:120*scale,height:80*scale});
    const data=entries.get(tile.sheet)!.toString('base64');
    const result=await page.evaluate(async ({data,scale,tile})=>{
      const image=new Image(); image.src='data:image/png;base64,'+data; await image.decode();
      const canvas=document.createElement('canvas'); canvas.width=image.width; canvas.height=image.height;
      const ctx=canvas.getContext('2d')!; ctx.drawImage(image,0,0);
      return {width:image.width,height:image.height,pixel:[...ctx.getImageData(tile.x+20*scale,tile.y+20*scale,1,1).data],button:[...ctx.getImageData(tile.x+70*scale,tile.y+20*scale,1,1).data],unused:[...ctx.getImageData(image.width-1,image.height-1,1,1).data],gutter:[...ctx.getImageData(tile.x-1,tile.y,1,1).data]};
    },{data,scale,tile});
    expect(result.gutter).toEqual(transparent?[0,0,0,0]:[255,255,255,255]);
    if(frame===64)expect(result.unused).toEqual([0,0,0,0]);
    const colors=[[255,0,0,255],[0,255,0,255],[0,0,255,255]];
    expect(result).toMatchObject({width:manifest.sheetWidth,height:manifest.sheetHeight,button:colors[frame%3],pixel:frame===2||frame===3?(transparent?[0,0,0,0]:[255,255,255,255]):colors[(frame<2?frame:frame-4)%3]});
    expect(await page.locator('iframe[title="PNG frame renderer"]').count()).toBe(0);
  }
  expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
});

for(const action of ['cancel','failure'] as const) test(`PNG sequence late ${action} discards the partial archive`,async({page})=>{
  await page.addInitScript(action=>{
    const original=HTMLCanvasElement.prototype.toBlob;
    let calls=0;
    HTMLCanvasElement.prototype.toBlob=function(callback,...args){
      if(++calls===2){ document.documentElement.dataset.encoding='stalled'; if(action==='failure')callback(null); return; }
      original.call(this,callback,...args);
    };
  },action);
  await page.goto('/');
  const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
  let downloads=0; page.on('download',()=>downloads++);
  await openExportSettings(page);
  await page.getByRole('button',{name:'Export PNG sequence ZIP…',exact:true}).click();
  if(action==='cancel'){
    await expect(page.frameLocator('iframe[title="PNG frame renderer"]').locator('html')).toHaveAttribute('data-encoding','stalled');
    await page.getByRole('button',{name:'Cancel PNG export',exact:true}).click();
    await expect(page.getByText('PNG export cancelled',{exact:true})).toBeVisible();
  }else await expect(page.getByRole('alert')).toContainText('PNG encoding failed');
  await expect(page.locator('iframe[title="PNG frame renderer"]')).toHaveCount(0);
  expect(downloads).toBe(0);
  expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
  await openExportSettings(page);
  await expect(page.getByRole('button',{name:'Export PNG sequence ZIP…',exact:true})).toBeEnabled();
});


for(const action of ['cancel','failure'] as const) test(`PNG sprite sheet late ${action} discards the partial archive`,async({page})=>{
  const project=newProject();project.duration=3;project.width=32;project.height=24;
  await page.addInitScript(({action,project})=>{
    localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null}));
    const original=HTMLCanvasElement.prototype.toBlob;
    let calls=0;
    HTMLCanvasElement.prototype.toBlob=function(callback,...args){
      if(++calls===1){ document.documentElement.dataset.encoding='stalled'; if(action==='failure')callback(null); return; }
      original.call(this,callback,...args);
    };
  },{action,project});
  await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
  let downloads=0; page.on('download',()=>downloads++);
  await openExportSettings(page);
  await page.getByRole('button',{name:'Export PNG sprite sheet ZIP…',exact:true}).click();
  if(action==='cancel'){
    await expect(page.locator('html')).toHaveAttribute('data-encoding','stalled');
    await page.getByRole('button',{name:'Cancel PNG export',exact:true}).click();
    await expect(page.getByText('PNG export cancelled',{exact:true})).toBeVisible();
  }else await expect(page.getByRole('alert')).toContainText('PNG encoding failed');
  await expect(page.locator('iframe[title="PNG frame renderer"]')).toHaveCount(0);
  expect(downloads).toBe(0);
  expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
  await openExportSettings(page);
  await expect(page.getByRole('button',{name:'Export PNG sprite sheet ZIP…',exact:true})).toBeEnabled();
});


for(const action of ['cancel','failure'] as const) test(`PNG paged sprite sheet late ${action} discards the partial archive`,async({page})=>{
  const project=newProject();project.duration=65;project.width=32;project.height=24;
  await page.addInitScript(({action,project})=>{
    localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null}));
    const original=HTMLCanvasElement.prototype.toBlob;
    let calls=0;
    HTMLCanvasElement.prototype.toBlob=function(callback,...args){
      if(++calls===2){ document.documentElement.dataset.encoding='stalled'; if(action==='failure')callback(null); return; }
      original.call(this,callback,...args);
    };
  },{action,project});
  await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
  let downloads=0; page.on('download',()=>downloads++);
  await openExportSettings(page);
  await page.getByLabel('Trim transparent sprite borders',{exact:true}).check();
  await page.getByRole('button',{name:'Export PNG sprite sheet ZIP…',exact:true}).click();
  if(action==='cancel'){
    await expect(page.locator('html')).toHaveAttribute('data-encoding','stalled');
    await page.getByRole('button',{name:'Cancel PNG export',exact:true}).click();
    await expect(page.getByText('PNG export cancelled',{exact:true})).toBeVisible();
  }else await expect(page.getByRole('alert')).toContainText('PNG encoding failed');
  await expect(page.locator('iframe[title="PNG frame renderer"]')).toHaveCount(0);
  expect(downloads).toBe(0);
  expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
  await openExportSettings(page);
  await expect(page.getByRole('button',{name:'Export PNG sprite sheet ZIP…',exact:true})).toBeEnabled();
});


for(const mode of ['success','failure','cancel'] as const)test(`streamed PNG file ${mode} commits only a complete archive`,async({page})=>{
  const project=newProject();project.duration=3;project.width=32;project.height=24;
  await page.addInitScript(({project,mode})=>{
    localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null}));
    const state={chunks:[] as number[][],closed:false,aborted:false,writes:0};
    Object.assign(window,{pngFileState:state,showSaveFilePicker:async()=>({createWritable:async()=>({
      write:async(blob:Blob)=>{state.writes++;if(state.writes===3){if(mode==='failure')throw new Error('disk full');if(mode==='cancel'){document.documentElement.dataset.fileWrite='stalled';await new Promise(()=>{});}}
        state.chunks.push([...new Uint8Array(await blob.arrayBuffer())]);},
      close:async()=>{state.closed=true;},abort:async()=>{state.aborted=true;state.chunks=[];}
    })})});
  },{project,mode});
  await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
  await openExportSettings(page);await page.getByRole('button',{name:'Save PNG sequence ZIP to file…',exact:true}).click();
  if(mode==='cancel'){await expect(page.locator('html')).toHaveAttribute('data-file-write','stalled');await page.getByRole('button',{name:'Cancel PNG export',exact:true}).click();}
  if(mode==='success')await expect(page.getByText('Saved 3 PNG frames at 24 fps · buttons in Up state',{exact:true})).toBeVisible();
  else if(mode==='failure')await expect(page.getByRole('alert')).toContainText('disk full');
  else await expect(page.getByText('PNG export cancelled',{exact:true})).toBeVisible();
  await expect(page.locator('iframe[title="PNG frame renderer"]')).toHaveCount(0);
  const state=await page.evaluate(()=>(window as unknown as {pngFileState:{chunks:number[][];closed:boolean;aborted:boolean}}).pngFileState);
  expect(state.closed).toBe(mode==='success');expect(state.aborted).toBe(mode!=='success');
  if(mode==='success'){const bytes=Uint8Array.from(state.chunks.flat()),view=new DataView(bytes.buffer);expect(view.getUint32(bytes.length-22,true)).toBe(0x06054b50);expect(view.getUint16(bytes.length-12,true)).toBe(4);expect(view.getUint32(bytes.length-42,true)).toBe(0x07064b50);expect(new TextDecoder().decode(bytes)).toContain('frame-000003.png');}
  else expect(state.chunks).toEqual([]);
  expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
});


for(const range of [false,true])test(`streamed PNG file uses a real browser writable file stream (range ${range})`,async({page})=>{
  const project=newProject();project.duration=2;project.width=16;project.height=16;
  await page.addInitScript(project=>{
    localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null}));
    Object.assign(window,{showSaveFilePicker:async()=>{const root=await navigator.storage.getDirectory();return root.getFileHandle('png-stream-test.zip',{create:true});}});
  },project);
  await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();if(range){const box=(await page.getByLabel('Timeline frames').boundingBox())!;await page.mouse.click(box.x+27,box.y+40);}
  await openExportSettings(page);if(range){await page.getByLabel('Transparent PNG background',{exact:true}).check();await page.getByLabel('PNG export scale',{exact:true}).selectOption('4');}await page.getByRole('button',{name:range?'Save selected PNG range ZIP to file…':'Save PNG sequence ZIP to file…',exact:true}).click();
  await expect(page.getByText(`Saved ${range?1:2} PNG frames at 24 fps · buttons in Up state`,{exact:true})).toBeVisible();
  const info=await page.evaluate(async()=>{const root=await navigator.storage.getDirectory(),handle=await root.getFileHandle('png-stream-test.zip'),file=await handle.getFile(),bytes=await file.arrayBuffer(),view=new DataView(bytes);await root.removeEntry('png-stream-test.zip');return {signature:view.getUint32(bytes.byteLength-22,true),entries:view.getUint16(bytes.byteLength-12,true),scaled:new TextDecoder().decode(bytes).includes('"width": 64'),transparent:new TextDecoder().decode(bytes).includes('"background": "transparent"')};});
  expect(info).toEqual({signature:0x06054b50,entries:range?2:3,transparent:range,scaled:range});
});


for(const mode of ['success','failure','cancel'] as const)test(`streamed PNG sheet file ${mode} commits only a complete archive`,async({page})=>{
  const project=newProject();project.duration=3;project.width=32;project.height=24;
  await page.addInitScript(({project,mode})=>{
    localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null}));
    const state={chunks:[] as number[][],closed:false,aborted:false,writes:0};
    Object.assign(window,{pngFileState:state,showSaveFilePicker:async()=>({createWritable:async()=>({
      write:async(blob:Blob)=>{state.writes++;if(state.writes===3){if(mode==='failure')throw new Error('disk full');if(mode==='cancel'){document.documentElement.dataset.fileWrite='stalled';await new Promise(()=>{});}}
        state.chunks.push([...new Uint8Array(await blob.arrayBuffer())]);},
      close:async()=>{state.closed=true;},abort:async()=>{state.aborted=true;state.chunks=[];}
    })})});
  },{project,mode});
  await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
  await openExportSettings(page);await page.getByRole('button',{name:'Save PNG sprite sheet ZIP to file…',exact:true}).click();
  if(mode==='cancel'){await expect(page.locator('html')).toHaveAttribute('data-file-write','stalled');await page.getByRole('button',{name:'Cancel PNG export',exact:true}).click();}
  if(mode==='success')await expect(page.getByText('Saved 3 PNG frames at 24 fps · buttons in Up state',{exact:true})).toBeVisible();
  else if(mode==='failure')await expect(page.getByRole('alert')).toContainText('disk full');
  else await expect(page.getByText('PNG export cancelled',{exact:true})).toBeVisible();
  await expect(page.locator('iframe[title="PNG frame renderer"]')).toHaveCount(0);
  const state=await page.evaluate(()=>(window as unknown as {pngFileState:{chunks:number[][];closed:boolean;aborted:boolean}}).pngFileState);
  expect(state.closed).toBe(mode==='success');expect(state.aborted).toBe(mode!=='success');
  if(mode==='success'){const bytes=Uint8Array.from(state.chunks.flat()),view=new DataView(bytes.buffer);expect(view.getUint32(bytes.length-22,true)).toBe(0x06054b50);expect(view.getUint16(bytes.length-12,true)).toBe(2);expect(view.getUint32(bytes.length-42,true)).toBe(0x07064b50);expect(new TextDecoder().decode(bytes)).toContain('sheet.png');}
  else expect(state.chunks).toEqual([]);
  expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
});


for(const range of [false,true])test(`streamed PNG sheet file uses a real browser writable file stream (range ${range})`,async({page})=>{
  const project=newProject();project.duration=65;project.width=16;project.height=16;
  await page.addInitScript(project=>{
    localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null}));
    Object.assign(window,{showSaveFilePicker:async()=>{const root=await navigator.storage.getDirectory();return root.getFileHandle('png-stream-test.zip',{create:true});}});
  },project);
  await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();if(range){const box=(await page.getByLabel('Timeline frames').boundingBox())!;await page.mouse.click(box.x+27,box.y+40);}
  await openExportSettings(page);if(range){await page.getByLabel('Transparent PNG background',{exact:true}).check();await page.getByLabel('PNG export scale',{exact:true}).selectOption('4');}await page.getByLabel('PNG sprite sheet padding',{exact:true}).selectOption('4');await page.getByLabel('Extend sprite edges into padding',{exact:true}).check();await page.getByLabel('Trim transparent sprite borders',{exact:true}).check();await page.getByRole('button',{name:range?'Save selected PNG sprite sheet ZIP to file…':'Save PNG sprite sheet ZIP to file…',exact:true}).click();
  await expect(page.getByText(`Saved ${range?1:65} PNG frames at 24 fps · buttons in Up state`,{exact:true})).toBeVisible();
  const info=await page.evaluate(async()=>{const root=await navigator.storage.getDirectory(),handle=await root.getFileHandle('png-stream-test.zip'),file=await handle.getFile(),bytes=await file.arrayBuffer(),view=new DataView(bytes);await root.removeEntry('png-stream-test.zip');return {trimmed:new TextDecoder().decode(bytes).includes('"trimmed": true'),extruded:new TextDecoder().decode(bytes).includes('"extrude": true'),padded:new TextDecoder().decode(bytes).includes('"padding": 4'),signature:view.getUint32(bytes.byteLength-22,true),entries:view.getUint16(bytes.byteLength-12,true),scaled:new TextDecoder().decode(bytes).includes('"width": 64'),transparent:new TextDecoder().decode(bytes).includes('"background": "transparent"')};});
  expect(info).toEqual({trimmed:true,extruded:true,padded:true,signature:0x06054b50,entries:range?2:3,transparent:range,scaled:range});
});


test('streamed PNG opening cancellation releases editor and discards a late file',async({page})=>{
  await page.addInitScript(()=>{
    Object.assign(window,{latePNGAborted:0,latePNGClosed:0,latePNGWrites:0,showSaveFilePicker:async()=>({createWritable:()=>new Promise(resolve=>{
      document.documentElement.dataset.fileOpening='pending';
      Object.assign(window,{releasePNGFile:()=>resolve({write:async()=>{Object.assign(window,{latePNGWrites:1});},close:async()=>{Object.assign(window,{latePNGClosed:1});},abort:async()=>{Object.assign(window,{latePNGAborted:1});}})});
    })})});
  });
  await page.goto('/');const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
  await openExportSettings(page);await page.getByRole('button',{name:'Save PNG sequence ZIP to file…',exact:true}).click();
  await expect(page.locator('html')).toHaveAttribute('data-file-opening','pending');await page.getByRole('button',{name:'Cancel PNG export',exact:true}).click();
  await expect(page.getByText('PNG export cancelled',{exact:true})).toBeVisible();
  await openExportSettings(page);await expect(page.getByRole('button',{name:'Save PNG sequence ZIP to file…',exact:true})).toBeEnabled();
  await page.evaluate(()=>(window as unknown as {releasePNGFile:()=>void}).releasePNGFile());
  await expect.poll(()=>page.evaluate(()=>(window as unknown as {latePNGAborted:number}).latePNGAborted)).toBe(1);
  expect(await page.evaluate(()=>(window as unknown as {latePNGClosed:number}).latePNGClosed)).toBe(0);expect(await page.evaluate(()=>(window as unknown as {latePNGWrites:number}).latePNGWrites)).toBe(0);
  await expect(page.locator('iframe[title="PNG frame renderer"]')).toHaveCount(0);expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
});


for(const extrude of [false,true])test(`sprite sheet colored edges and transparent corners (extrude ${extrude})`,async({page})=>{
  const project=newProject();project.duration=1;project.width=16;project.height=16;
  const art:Vector={id:'red',kind:'rectangle',x:0,y:0,width:8,height:8,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};
  project.layers[0].keys=[{frame:0,shapes:[art,{...art,id:'green',x:8,fill:'#00ff00'},{...art,id:'blue',y:8,fill:'#0000ff'}]}];
  await page.addInitScript(project=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null})),project);
  await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  await openExportSettings(page);
  await page.getByLabel('Transparent PNG background',{exact:true}).check();
  await page.getByLabel('PNG sprite sheet padding',{exact:true}).selectOption('2');
  if(extrude)await page.getByLabel('Extend sprite edges into padding',{exact:true}).check();
  const downloading=page.waitForEvent('download');
  await page.getByRole('button',{name:'Export PNG sprite sheet ZIP…',exact:true}).click();
  const download=await downloading,zip=await fs.readFile((await download.path())!);
  let cursor=zip.readUInt32LE(zip.length-6);const entries=new Map<string,Buffer>();
  for(let i=0;i<2;i++){
    const length=zip.readUInt16LE(cursor+28),size=zip.readUInt32LE(cursor+24),local=zip.readUInt32LE(cursor+42);
    const start=local+30+zip.readUInt16LE(local+26)+zip.readUInt16LE(local+28);
    entries.set(zip.subarray(cursor+46,cursor+46+length).toString(),zip.subarray(start,start+size));
    cursor+=46+length+zip.readUInt16LE(cursor+30)+zip.readUInt16LE(cursor+32);
  }
  const manifest=JSON.parse(entries.get('sequence.json')!.toString());
  expect(manifest).toMatchObject({extrude,padding:2,sheetWidth:20,sheetHeight:20,tiles:[{x:2,y:2,width:16,height:16}]});
  const pixels=await page.evaluate(async data=>{
    const image=new Image();image.src='data:image/png;base64,'+data;await image.decode();
    const canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;
    const ctx=canvas.getContext('2d')!;ctx.drawImage(image,0,0);
    return [[0,0],[19,0],[0,19],[19,19],[5,0],[19,5],[0,15],[15,19],[4,4]].map(([x,y])=>[...ctx.getImageData(x,y,1,1).data]);
  },entries.get('sheet.png')!.toString('base64'));
  const clear=[0,0,0,0],red=[255,0,0,255],green=[0,255,0,255],blue=[0,0,255,255];
  expect(pixels).toEqual([...(extrude?[red,green,blue,clear,red,green,blue,clear]:Array.from({length:8},()=>clear)),red]);
});
for(const frames of [2,65])for(const extrude of [false,true])test(`sprite sheet trims borders and preserves empty frame origins (frames ${frames}, extrude ${extrude})`,async({page})=>{
  const project=newProject();project.duration=frames;project.width=16;project.height=16;
  const art:Vector={id:'red',kind:'rectangle',x:4,y:4,width:8,height:8,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};
  project.layers[0].keys=[{frame:0,shapes:[art]},{frame:1,shapes:[]}];
  await page.addInitScript(project=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null})),project);
  await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  await openExportSettings(page);
  await page.getByLabel('Transparent PNG background',{exact:true}).check();
  await page.getByLabel('PNG sprite sheet padding',{exact:true}).selectOption('2');
  await page.getByLabel('Trim transparent sprite borders',{exact:true}).check();
  if(extrude)await page.getByLabel('Extend sprite edges into padding',{exact:true}).check();
  const downloading=page.waitForEvent('download');
  await page.getByRole('button',{name:'Export PNG sprite sheet ZIP…',exact:true}).click();
  const download=await downloading,zip=await fs.readFile((await download.path())!);
  let cursor=zip.readUInt32LE(zip.length-6);const entries=new Map<string,Buffer>();
  for(let i=0;i<(frames===2?2:3);i++){
    const length=zip.readUInt16LE(cursor+28),size=zip.readUInt32LE(cursor+24),local=zip.readUInt32LE(cursor+42);
    const start=local+30+zip.readUInt16LE(local+26)+zip.readUInt16LE(local+28);
    entries.set(zip.subarray(cursor+46,cursor+46+length).toString(),zip.subarray(start,start+size));
    cursor+=46+length+zip.readUInt16LE(cursor+30)+zip.readUInt16LE(cursor+32);
  }
  const manifest=JSON.parse(entries.get('sequence.json')!.toString());
  const width=frames===2?17:47,height=frames===2?12:47;
  expect(manifest).toMatchObject({extrude,padding:2,trimmed:true,sheetWidth:width,sheetHeight:height});
  expect(manifest.tiles.slice(0,2)).toMatchObject([{x:2,y:2,width:8,height:8,sourceX:4,sourceY:4,sourceWidth:16,sourceHeight:16,empty:false},{x:14,y:2,width:1,height:1,empty:true}]);
  expect(manifest.tiles).toHaveLength(frames);
  if(frames===65){
    expect(manifest.tiles[8]).toMatchObject({x:2,y:14,empty:true});
    expect(manifest.tiles[64]).toMatchObject({x:2,y:2,sheet:'sheet-000002.png',empty:true});
    expect(manifest.sheets[1]).toMatchObject({width:5,height:5,frames:1});
  }
  const pixels=await page.evaluate(async ({data,width,height})=>{
    const image=new Image();image.src='data:image/png;base64,'+data;await image.decode();
    if(image.width!==width||image.height!==height)throw new Error('Page was not cropped');
    const canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;
    const ctx=canvas.getContext('2d')!;ctx.drawImage(image,0,0);
    return [[0,0],[11,11],[12,12],[14,2],[4,4]].map(([x,y])=>[...ctx.getImageData(x,y,1,1).data]);
  },{data:entries.get(frames===2?'sheet.png':'sheet-000001.png')!.toString('base64'),width,height});
  const clear=[0,0,0,0],red=[255,0,0,255];
  expect(pixels).toEqual([extrude?red:clear,extrude?red:clear,clear,clear,red]);
});


for(const mode of ['run','throw','loop','cancel','isolation','forged','prototype','nested','reentry'] as const)test(`isolated frame prototype ${mode} releases its realm`,async({page})=>{
  const timeline=await fs.readFile('packages/scripting/src/timeline.ts','utf8');
  const executor=await fs.readFile('packages/scripting/src/isolated-frame.ts','utf8');
  const input=(timeline+'\n'+executor.replace(/^import[^\n]+\n/,'')).replace(/export /g,'')+
    '\nObject.assign(window,{createScriptTimeline,executeIsolatedFrame});';
  const compiled=await transformWithEsbuild(input,'isolated-test.ts',{loader:'ts',target:'es2022',minify:true});
  await page.goto('/');
  let probes=0;page.on('request',request=>{if(request.url().includes('/script-probe'))probes++;});
  await page.addScriptTag({content:compiled.code});
  const result=await page.evaluate(async mode=>{
    const api=window as unknown as {
      createScriptTimeline:typeof import('../../packages/scripting/src/timeline').createScriptTimeline;
      executeIsolatedFrame:typeof import('../../packages/scripting/src/isolated-frame').executeIsolatedFrame;
    };
    const initial=api.createScriptTimeline({duration:5,fps:24,seed:42}).checkpoint();
    const controller=new AbortController();
    const source=mode==='run'?'timeline.gotoAndStop(3);runtime.random();':
      mode==='throw'?'throw new Error("frame boom");':
      mode==='loop'||mode==='cancel'?'while(true){}':
      mode==='forged'?'postMessage({ok:true,checkpoint:{}});while(true){}':
      mode==='prototype'?'let p=self;while(p&&!Object.hasOwn(p,"postMessage"))p=Object.getPrototypeOf(p);p.postMessage.call(self,{ok:true,checkpoint:{}});':
      mode==='nested'?'new Worker(URL.createObjectURL(new Blob(["while(true){}"])));':
      mode==='reentry'?'dispatchEvent(new MessageEvent("message",{data:{source:"while(true){}",checkpoint:{}}}));timeline.gotoAndStop(4);':
      'if(typeof document!=="undefined"||typeof localStorage!=="undefined"||typeof __TAURI_INTERNALS__!=="undefined")throw new Error("host capability leaked");'+
      'let blocked=false;try{importScripts("http://127.0.0.1:1422/script-probe");}catch{blocked=true;}if(!blocked)throw new Error("import allowed");'+
      'fetch("http://127.0.0.1:1422/script-probe").catch(()=>{});timeline.gotoAndStop(2);';
    if(mode==='cancel')setTimeout(()=>controller.abort(),100);
    let error='',state:unknown;
    try{state=await api.executeIsolatedFrame(source,initial,{timeoutMs:mode==='loop'?200:3000,signal:controller.signal});}
    catch(e){error=String(e);}
    const followup=await api.executeIsolatedFrame('timeline.stop();',initial,{timeoutMs:3000});
    return {state,error,followup};
  },mode);
  if(mode==='run')expect(result.state).toMatchObject({frame:3,playing:false,tick:1});
  else if(mode==='reentry')expect(result.state).toMatchObject({frame:4,playing:false,tick:1});
  else if(mode==='isolation')expect(result.state).toMatchObject({frame:2,playing:false,tick:1});
  else expect(result.error).toMatch(mode==='throw'?/frame boom/:mode==='loop'?/timed out/:mode==='cancel'?/Abort/:/reserved/);
  expect(result.followup).toMatchObject({frame:0,tick:1,playing:false});
  expect(probes).toBe(0);
  await expect(page.locator('iframe[title="Isolated script frame"]')).toHaveCount(0);
});


test('isolated frame state replays across disposable workers and rejects invalid output atomically',async({page})=>{
  const timeline=await fs.readFile('packages/scripting/src/timeline.ts','utf8');
  const executor=await fs.readFile('packages/scripting/src/isolated-frame.ts','utf8');
  const input=(timeline+'\n'+executor.replace(/^import[^\n]+\n/,'')).replace(/export /g,'')+
    '\nObject.assign(window,{createScriptTimeline,executeIsolatedFrameWithState});';
  const compiled=await transformWithEsbuild(input,'state-test.ts',{loader:'ts',target:'es2022',minify:true});
  await page.goto('/');await page.addScriptTag({content:compiled.code});
  const result=await page.evaluate(async()=>{
    const api=window as unknown as {
      createScriptTimeline:typeof import('../../packages/scripting/src/timeline').createScriptTimeline;
      executeIsolatedFrameWithState:typeof import('../../packages/scripting/src/isolated-frame').executeIsolatedFrameWithState;
    };
    const timeline=api.createScriptTimeline({duration:10,fps:24,seed:3}).checkpoint(),state={count:0,values:[]};
    const source='state.count++;state.values.push(runtime.random());if(state.count===2)timeline.gotoAndStop(4);';
    const first=await api.executeIsolatedFrameWithState(source,timeline,state);
    const checkpoint=JSON.parse(JSON.stringify(first));
    const second=await api.executeIsolatedFrameWithState(source,first.timeline,first.state);
    const replay=await api.executeIsolatedFrameWithState(source,checkpoint.timeline,checkpoint.state);
    const errors=[];
    for(const source of ['state.bad=NaN;','state.self=state;','state.large="é".repeat(40000);','Object.defineProperty(state,"bad",{enumerable:true,get(){throw new Error("getter executed")}});']){
      try{await api.executeIsolatedFrameWithState(source,first.timeline,first.state);}
      catch(e){errors.push(String(e));}
    }
    return {first,second,replay,errors,state,timeline};
  });
  expect(result.second).toEqual(result.replay);
  expect(result.second).toMatchObject({timeline:{frame:4,playing:false,tick:2},state:{count:2}});
  expect(result.first.state.count).toBe(1);
  expect(result.state).toEqual({count:0,values:[]});expect(result.timeline.tick).toBe(0);
  expect(result.errors).toHaveLength(4);expect(result.errors.join(' ')).not.toContain('getter executed');
  await expect(page.locator('iframe[title="Isolated script frame"]')).toHaveCount(0);
});


for(const mode of ['replay','failure','cancel'] as const)test(`script session ${mode} dispatches source-bound atomic batches`,async({page})=>{
  const files=await Promise.all(['timeline','isolated-frame','session'].map(name=>fs.readFile('packages/scripting/src/'+name+'.ts','utf8')));
  const input=files.map(source=>source.replace(/^import[^\n]+\n/gm,'')).join('\n').replace(/export /g,'')+
    '\nObject.assign(window,{createScriptSession});';
  const compiled=await transformWithEsbuild(input,'session-test.ts',{loader:'ts',target:'es2022',minify:true});
  await page.goto('/');await page.addScriptTag({content:compiled.code});
  const result=await page.evaluate(async mode=>{
    const api=window as unknown as {createScriptSession:typeof import('../../packages/scripting/src/session').createScriptSession};
    const config={duration:4,fps:24,seed:8};
    const sources=mode==='replay'?[
      {frame:0,source:'state.frames.push(0);state.random.push(runtime.random());'},
      {frame:1,source:'state.frames.push(1);timeline.gotoAndStop(3);'},
      {frame:3,source:'state.frames.push(3);timeline.play();'},
    ]:mode==='failure'?[{frame:0,source:'state.frames.push(0);'},{frame:1,source:'throw new Error("batch failure");'}]:
      [{frame:0,source:'while(true){}'}];
    const session=api.createScriptSession(config,sources,{frames:[],random:[]}),before=session.checkpoint();
    if(mode==='replay'){
      const first=await session.run(4);session.restore(JSON.parse(JSON.stringify(before)));
      const replay=await session.run(4);
      return {before,first,replay};
    }
    const errors:string[]=[];
    if(mode==='failure'){
      try{await session.run(2);}catch(e){errors.push(String(e));}
    }else{
      const controller=new AbortController();
      const pending=session.run(1,{signal:controller.signal,timeoutMs:3000});
      try{await session.run(1);}catch(e){errors.push(String(e));}
      try{session.restore(before);}catch(e){errors.push(String(e));}
      setTimeout(()=>controller.abort(),100);
      try{await pending;}catch(e){errors.push(String(e));}
    }
    const after=session.checkpoint(),idle=await session.run(0);
    return {before,after,idle,errors};
  },mode);
  if(mode==='replay'){
    expect(result.first).toEqual(result.replay);
    expect(result.first?.state.frames).toEqual([0,1,3,0]);
    expect(result.first?.timeline).toMatchObject({frame:1,tick:4});
  }else{
    expect(result.after).toEqual(result.before);expect(result.idle).toEqual(result.before);
    expect(result.errors?.join(' ')).toMatch(mode==='failure'?/batch failure/:/busy.*busy.*Abort/);
  }
  await expect(page.locator('iframe[title="Isolated script frame"]')).toHaveCount(0);
});


test('TypeScript frame output runs only in the isolated worker with explicit state',async({page})=>{
  const compiledFrame=compileFrameSource('type Counter = { count: number };\nconst value = state as Counter;\nvalue.count = (value.count ?? 0) + 1;\nconst destination: number = 2;\ntimeline.gotoAndStop(destination);');
  expect(compiledFrame.diagnostics).toEqual([]);
  const files=await Promise.all(['timeline','isolated-frame'].map(name=>fs.readFile('packages/scripting/src/'+name+'.ts','utf8')));
  const input=files.map(source=>source.replace(/^import[^\n]+\n/gm,'')).join('\n').replace(/export /g,'')+
    '\nObject.assign(window,{createScriptTimeline,executeIsolatedFrameWithState});';
  const bundle=await transformWithEsbuild(input,'compiled-frame-test.ts',{loader:'ts',target:'es2022',minify:true});
  await page.goto('/');await page.addScriptTag({content:bundle.code});
  const result=await page.evaluate(async body=>{
    const api=window as unknown as {
      createScriptTimeline:typeof import('../../packages/scripting/src/timeline').createScriptTimeline;
      executeIsolatedFrameWithState:typeof import('../../packages/scripting/src/isolated-frame').executeIsolatedFrameWithState;
    };
    const initial=api.createScriptTimeline({duration:5,fps:24,seed:1}).checkpoint();
    return api.executeIsolatedFrameWithState(body,initial,{count:4});
  },compiledFrame.body!);
  expect(result).toMatchObject({timeline:{frame:2,playing:false,tick:1},state:{count:5}});
  await expect(page.locator('iframe[title="Isolated script frame"]')).toHaveCount(0);
});


test('compiler worker compiles TypeScript and recovers after deadline and cancellation',async({page})=>{
  await page.goto('/');
  await page.getByRole('button',{name:'Control',exact:true}).click();
  await page.getByRole('button',{name:'Check frame TypeScript…',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Check frame TypeScript',exact:true});
  const workerStarted=page.waitForEvent('worker',worker=>worker.url().includes('compile-worker'));
  await dialog.getByRole('button',{name:'Check TypeScript',exact:true}).click();
  const worker=await workerStarted;
  await expect(dialog.getByRole('status')).toHaveText('No type errors. Source was not executed.');
  await dialog.getByRole('button',{name:'Close dialog',exact:true}).click();
  let stall=false;
  await page.route(worker.url(),route=>stall?
    route.fulfill({contentType:'text/javascript',body:'while(true){}'}):route.continue());
  const host=await fs.readFile('packages/scripting/src/compile-async.ts','utf8');
  const hostBundle=await transformWithEsbuild(host.replace(/^import[^\n]+\n/gm,'').replace(/export /g,'').replace("new URL('./compile-worker.ts',import.meta.url)",`new URL(${JSON.stringify(worker.url())})`)+'\nObject.assign(window,{compileFrameSourceAsync});','compiler-host.ts',{loader:'ts',target:'es2022'});
  await page.addScriptTag({content:hostBundle.code});
  const run=async(mode:string)=>page.evaluate(async mode=>{
    const api=window as unknown as {compileFrameSourceAsync:typeof import('../../packages/scripting/src/compile-async').compileFrameSourceAsync};
    const controller=new AbortController();
    if(mode==='cancel')setTimeout(()=>controller.abort(),50);
    try{return await api.compileFrameSourceAsync(mode==='semantic'?'timeline.gotoAndStop(false);':mode==='syntax'?'const n: = 1;':'const n: number = 3; state.n=n; throw new Error("not evaluated");',{signal:controller.signal,timeoutMs:mode==='timeout'?100:10000});}
    catch(error){return {error:String(error)};}
  },mode);
  const compiled=await run('success');expect(compiled).toMatchObject({diagnostics:[]});expect('body' in compiled&&compiled.body).toContain('const n = 3;');
  expect(await run('syntax')).toMatchObject({diagnostics:[expect.objectContaining({line:1})]});
  expect(await run('semantic')).toMatchObject({diagnostics:[expect.objectContaining({code:2345,line:1})]});
  stall=true;
  expect(await run('timeout')).toMatchObject({error:expect.stringContaining('timed out')});
  expect(await run('cancel')).toMatchObject({error:expect.stringContaining('AbortError')});
  stall=false;expect(await run('success')).toMatchObject({diagnostics:[]});
});


for(const mode of ['diagnostics','cancel','failure'] as const)
  test(`shipped TypeScript scratchpad ${mode} uses bundled disposable workers`,async({page})=>{
    const workers:string[]=[];let closed=0;
    page.on('worker',worker=>{if(!worker.url().includes('compile-worker'))return;workers.push(worker.url());worker.on('close',()=>closed++);});
    await page.goto('/');
    const tabBefore=await page.locator('.document-tab').innerText();
    await page.getByRole('button',{name:'Control',exact:true}).click();
    await page.getByRole('button',{name:'Check frame TypeScript…',exact:true}).click();
    const dialog=page.getByRole('dialog',{name:'Check frame TypeScript',exact:true});
    const source=sourceEditor(dialog);
    const check=dialog.getByRole('button',{name:'Check TypeScript',exact:true});
    if(mode==='diagnostics'){
      await fillSource(source, 'const n: number = 1;\ntimeline.gotoAndStop(false);');await check.click();
      const diagnostic=dialog.getByRole('button',{name:/Line 2, column/});await expect(diagnostic).toBeVisible();await diagnostic.click();
      await expect(dialog.locator('.monaco-editor .selected-text')).toBeVisible();
      await fillSource(source, 'throw new Error("source must not run");');await check.click();
      await expect(dialog.getByRole('status')).toHaveText('No type errors. Source was not executed.');
    }else if(mode==='cancel'){
      await page.route('**/assets/compile-worker-*.js',route=>route.fulfill({contentType:'text/javascript',body:'while(true){}'}));
      await check.click();await expect.poll(()=>workers.length).toBe(1);
      await dialog.getByRole('button',{name:'Cancel compilation'}).click();
      await expect(dialog.getByRole('status')).toHaveText('Compilation cancelled.');
      await expect.poll(()=>closed).toBe(1);
      await check.click();await expect.poll(()=>workers.length).toBe(2);
      await fillSource(source, 'timeline.stop();');await expect.poll(()=>closed).toBe(2);
      await expect(dialog.locator('p[role="status"]')).toBeEmpty();
      await check.click();await expect.poll(()=>workers.length).toBe(3);
      await dialog.getByRole('button',{name:'Close dialog'}).click();await expect.poll(()=>closed).toBe(3);
      await page.unroute('**/assets/compile-worker-*.js');
      await page.getByRole('button',{name:'Control',exact:true}).click();
      await page.getByRole('button',{name:'Check frame TypeScript…',exact:true}).click();
      await expectSource(source,'timeline.stop();');
      await check.click();await expect(dialog.getByRole('status')).toHaveText('No type errors. Source was not executed.');
    }else{
      await page.route('**/assets/compile-worker-*.js',route=>route.fulfill({contentType:'text/javascript',body:'throw new Error("load failure");'}));
      await check.click();await expect(dialog.getByRole('status')).toHaveText('Compiler worker failed.');
      await page.unroute('**/assets/compile-worker-*.js');
      await check.click();await expect(dialog.getByRole('status')).toHaveText('No type errors. Source was not executed.');
    }
    await expect.poll(()=>closed).toBe(workers.length);
    expect(workers.every(url=>/assets\/compile-worker-[^/]+\.js$/.test(url))).toBe(true);
    expect(workers.length).toBeGreaterThan(0);
    expect(await page.locator('.document-tab').innerText()).toBe(tabBefore);
  });


for(const mode of ['seek-stop','same-frame','loop','rollback'] as const)
 test(`entry script dispatch ${mode} preserves checkpoint and bounded entry semantics`,async({page})=>{
  const files=await Promise.all(['timeline','isolated-frame','session'].map(name=>fs.readFile('packages/scripting/src/'+name+'.ts','utf8')));
  const input=files.map(source=>source.replace(/^import[^\n]+\n/gm,'')).join('\n').replace(/export /g,'')+'\nObject.assign(window,{createScriptSession});';
  const bundle=await transformWithEsbuild(input,'entry-session-test.ts',{loader:'ts',target:'es2022',minify:true});
  await page.goto('/');await page.addScriptTag({content:bundle.code});
  const result=await page.evaluate(async mode=>{
    const api=window as unknown as {createScriptSession:typeof import('../../packages/scripting/src/session').createScriptSession};
    const sources=mode==='seek-stop'?[
      {frame:0,source:'state.frames.push(0); timeline.gotoAndPlay(2);'},
      {frame:2,source:'state.frames.push(2); timeline.gotoAndStop(3);'},
      {frame:3,source:'state.frames.push(3); timeline.stop();'},
    ]:mode==='same-frame'?[{frame:0,source:'state.frames.push(0); timeline.gotoAndStop(0);'}]:
      mode==='rollback'?[{frame:0,source:'state.frames.push(0); timeline.gotoAndStop(2);'},
        {frame:2,source:'state.frames.push(2); throw new Error("entry failure");'}]:
        [{frame:0,source:'state.frames.push(0);'}];
    const session=api.createScriptSession({duration:mode==='loop'?1:4,fps:24,seed:3},sources,{frames:[]},'entry');
    const initial=session.checkpoint();
    if(mode==='rollback'){
      let error='';try{await session.run(2);}catch(e){error=String(e);}
      return {initial,after:session.checkpoint(),error};
    }
    const first=await session.run(1),cut=session.checkpoint();
    const after=await session.run(4);
    session.restore(JSON.parse(JSON.stringify(cut)));
    const replay=await session.run(4);
    return {first,after,replay};
  },mode);
  if(mode==='rollback'){expect(result.after).toEqual(result.initial);expect(result.error).toContain('entry failure');}
  else{
    expect(result.after).toEqual(result.replay);expect(result.after?.timeline.tick).toBe(5);
    if(mode==='seek-stop'){
      expect(result.first?.timeline.frame).toBe(2);expect(result.first?.entryPending).toBe(true);
      expect(result.after?.state.frames).toEqual([0,2,3]);expect(result.after?.entryPending).toBe(false);
      expect(result.after?.timeline).toMatchObject({frame:3,playing:false});
    }else{expect(result.after?.state.frames).toEqual([0,0,0,0,0]);expect(result.after?.entryPending).toBe(true);}
  }
  await expect(page.locator('iframe[title="Isolated script frame"]')).toHaveCount(0);
 });


test('schema 41 frame sources survive editor recovery and history without execution',async({page})=>{
  const project=newProject('Frame sources');
  project.frameScripts=[{frame:0,source:'globalThis.__frameSourceExecuted = true; // </script><script>globalThis.__frameSourceExecuted=true;</script>'},{frame:20,source:'timeline.stop();'}];
  await page.addInitScript(p=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project:p,folder:null,manifest:null})),project);
  await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  const read=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  await page.getByRole('button',{name:'Add layer',exact:true}).click();
  expect((await read()).frameScripts).toEqual(project.frameScripts);
  await page.getByLabel('Drawing stage').focus();await page.keyboard.press('Control+z');
  expect((await read()).frameScripts).toEqual(project.frameScripts);
  await page.keyboard.press('Control+Shift+z');expect((await read()).frameScripts).toEqual(project.frameScripts);
  expect(await page.evaluate(()=>Reflect.get(globalThis,'__frameSourceExecuted'))).toBeUndefined();
  await page.setContent(exportHTML(project));
  expect(await page.evaluate(()=>Reflect.get(globalThis,'__frameSourceExecuted'))).toBeUndefined();
  await expect(page.locator('canvas')).toHaveCount(1);
});


for(const mode of ['history-recovery','budget'] as const)
 test(`frame source editor ${mode} preserves saved keyframe ownership`,async({page})=>{
  await page.goto('/');
  const open=async()=>{
    await page.getByRole('button',{name:'Control',exact:true}).click();
    await page.getByRole('button',{name:'Edit current frame source…',exact:true}).click();
  };
  await open();const dialog=page.getByRole('dialog',{name:'Edit frame source',exact:true});
  const input=sourceEditor(dialog);
  const read=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  const source='const n: number = 3;\nstate.n=n; timeline.stop();';
  await fillSource(input, source);await dialog.getByRole('button',{name:'Apply frame source',exact:true}).click();
  await expect(dialog.getByRole('status')).toContainText('Frame source applied');
  const before=await read();
  expect(before.frameScripts).toEqual([{frame:0,source,layerId:before.layers[0].id}]);
  if(mode==='budget'){
    await fillSource(input, 'é'.repeat(131073));await dialog.getByRole('button',{name:'Apply frame source',exact:true}).click();
    await expect(dialog.getByRole('status')).toContainText('frame script');expect(await read()).toEqual(before);
    await dialog.getByRole('button',{name:'Close dialog'}).click();
    await dialog.getByRole('button',{name:'Discard frame draft and close'}).click();
    await open();await expectSource(input,source);
  }else{
    const editedSource='// Saved on close';
    await fillSource(input, editedSource);await dialog.getByRole('button',{name:'Close dialog'}).click();
    expect((await read()).frameScripts).toEqual([{...before.frameScripts![0],source:editedSource}]);
    await page.getByLabel('Drawing stage').focus();await page.keyboard.press('Control+z');
    expect((await read()).frameScripts).toEqual(before.frameScripts);
    await page.getByLabel('Drawing stage').focus();await page.keyboard.press('Control+z');
    expect((await read()).frameScripts).toBeUndefined();
    await page.keyboard.press('Control+Shift+z');expect((await read()).frameScripts).toEqual(before.frameScripts);
    await page.reload();await page.getByRole('button',{name:'Recover changes',exact:true}).click();await open();
    await expectSource(input,source);
    await dialog.getByRole('button',{name:'Remove frame source',exact:true}).click();
    expect((await read()).frameScripts).toBeUndefined();
    await dialog.getByRole('button',{name:'Close dialog'}).click();
    await page.getByLabel('Drawing stage').focus();await page.keyboard.press('Control+z');
    expect((await read()).frameScripts).toEqual(before.frameScripts);
  }
 });


for(const mode of ['valid','diagnostics','cancel'] as const)
 test(`whole script program ${mode} uses production compiler workers atomically`,async({page})=>{
  const asset=(await fs.readdir('dist/assets')).find(name=>name.startsWith('compile-worker-')&&name.endsWith('.js'))!;
  const files=await Promise.all(['timeline','compile-async','compile-program'].map(name=>fs.readFile('packages/scripting/src/'+name+'.ts','utf8')));
  const input=files.map(source=>source.replace(/^import[^\n]+\n/gm,'')).join('\n').replace(/export /g,'')
    .replace("new URL('./compile-worker.ts',import.meta.url)",`new URL('/assets/${asset}',location.href)`)+
    '\nObject.assign(window,{compileScriptProgram});';
  const bundle=await transformWithEsbuild(input,'program-compile-test.ts',{loader:'ts',target:'es2022',minify:true});
  let created=0,closed=0;page.on('worker',worker=>{created++;worker.on('close',()=>closed++);});
  if(mode==='cancel')await page.route('**/assets/compile-worker-*.js',route=>route.fulfill({contentType:'text/javascript',body:'while(true){}'}));
  await page.goto('/');await page.addScriptTag({content:bundle.code});
  const result=await page.evaluate(async mode=>{
    const api=window as unknown as {compileScriptProgram:typeof import('../../packages/scripting/src/compile-program').compileScriptProgram};
    const controller=new AbortController();if(mode==='cancel')setTimeout(()=>controller.abort(),100);
    try{return await api.compileScriptProgram({duration:4,fps:24,seed:3},[
      {frame:0,source:'state.n = 1; timeline.play();'},
      {frame:3,source:mode==='diagnostics'?'timeline.gotoAndStop(false);':'timeline.stop();'},
    ],{signal:controller.signal});}catch(error){return {error:String(error)};}
  },mode);
  if(mode==='cancel')expect(result).toMatchObject({error:expect.stringContaining('Abort')});
  else if(mode==='diagnostics'){
    expect(result).toMatchObject({checkedFrames:2,diagnostics:[expect.objectContaining({frame:3,code:2345})]});
    expect('program' in result&&result.program).toBeFalsy();
  }else{
    expect(result).toMatchObject({checkedFrames:2,diagnostics:[],program:{config:{duration:4,fps:24,seed:3},frames:[{frame:0,source:expect.stringContaining('state.n = 1')},{frame:3,source:expect.stringContaining('timeline.stop()')}]}});
  }
  expect(created).toBeGreaterThan(0);await expect.poll(()=>closed).toBe(created);
 });


for(const mode of ['diagnostics','cancel','empty'] as const)
 test(`saved program checker ${mode} uses actual editor snapshot and releases workers`,async({page})=>{
  const project=newProject('Program checking');
  if(mode!=='empty')project.frameScripts=[{frame:0,source:'state.n = 1;'},{frame:3,source:'timeline.gotoAndStop(false);'}];
  await page.addInitScript(p=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project:p,folder:null,manifest:null})),project);
  await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  const open=async()=>{await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Check saved frame sources…',exact:true}).click();};
  const read=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  const before=await read();let created=0,closed=0;
  page.on('worker',worker=>{created++;worker.on('close',()=>closed++);});
  await open();const dialog=page.getByRole('dialog',{name:'Check saved frame sources',exact:true});
  if(mode==='cancel')await page.route('**/assets/compile-worker-*.js',route=>route.fulfill({contentType:'text/javascript',body:'while(true){}'}));
  await dialog.getByRole('button',{name:'Check all saved sources',exact:true}).click();
  if(mode==='empty')await expect(dialog.getByRole('status')).toHaveText('All 0 saved bodies passed. Source was not executed.');
  else if(mode==='cancel'){
    await expect.poll(()=>created).toBe(1);await dialog.getByRole('button',{name:'Cancel program check'}).click();
    await expect(dialog.getByRole('status')).toHaveText('Program check cancelled.');await expect.poll(()=>closed).toBe(1);
    await dialog.getByRole('button',{name:'Check all saved sources',exact:true}).click();await expect.poll(()=>created).toBe(2);
    await dialog.getByRole('button',{name:'Close dialog'}).click();await expect.poll(()=>closed).toBe(2);
  }else{
    await expect(dialog.getByRole('status')).toContainText('Checked 2 of 2');
    await dialog.getByRole('button',{name:/Frame 4, line 1/}).click();
    const editor=page.getByRole('dialog',{name:'Edit frame source',exact:true});
    await expect(editor.getByRole('heading')).toHaveText('TypeScript for main frame 4');
    await expectSource(sourceEditor(editor), 'timeline.gotoAndStop(false);');
    await fillSource(sourceEditor(editor), 'timeline.stop();');
    await editor.getByRole('button',{name:'Apply frame source',exact:true}).click();
    await editor.getByRole('button',{name:'Close dialog'}).click();await open();
    await dialog.getByRole('button',{name:'Check all saved sources',exact:true}).click();
    await expect(dialog.getByRole('status')).toHaveText('All 2 saved bodies passed. Source was not executed.');
    expect((await read()).frameScripts).toEqual([{frame:0,source:'state.n = 1;'},{frame:3,source:'timeline.stop();'}]);
  }
  await expect.poll(()=>closed).toBe(created);
  if(mode!=='diagnostics')expect(await read()).toEqual(before);
 });


test('prepared script preview compiles then explicitly runs isolated source-bound entries',async({page})=>{
  const asset=(await fs.readdir('dist/assets')).find(name=>name.startsWith('compile-worker-')&&name.endsWith('.js'))!;
  const files=await Promise.all(['timeline','compile-async','compile-program','isolated-frame','session','source-location','preview'].map(name=>fs.readFile('packages/scripting/src/'+name+'.ts','utf8')));
  const input=files.map(source=>source.replace(/^import[^\n]+\n/gm,'')).join('\n').replace(/export /g,'')
    .replace("new URL('./compile-worker.ts',import.meta.url)",`new URL('/assets/${asset}',location.href)`)+
    '\nObject.assign(window,{prepareScriptPreview});';
  const bundle=await transformWithEsbuild(input,'preview-test.ts',{loader:'ts',target:'es2022',minify:true});
  await page.goto('/');await page.addScriptTag({content:bundle.code});
  const result=await page.evaluate(async()=>{
    const api=window as unknown as {prepareScriptPreview:typeof import('../../packages/scripting/src/preview').prepareScriptPreview};
    const config={duration:3,fps:24,seed:7};
    const sources=[{frame:0,source:'state.n = 1; timeline.gotoAndStop(2);'},{frame:2,source:'state.n = (state.n as number) + 1; timeline.stop();'}];
    const {preview}=await api.prepareScriptPreview(config,sources,{n:0});
    if(!preview)throw new Error('Missing preview');
    const initial=preview.checkpoint();sources[1].source='throw new Error("changed");';
    const trace=await preview.runWithPresentation(4);preview.restore(initial);
    const first=await preview.run(1),second=await preview.run(1),idle=await preview.run(2);
    preview.restore(initial);const replay=await preview.run(2);preview.dispose();
    const bad=(await api.prepareScriptPreview(config,[{frame:0,source:'state.n = 99; throw new Error("rollback");'}],{n:0})).preview!;
    const before=bad.checkpoint();let error='';try{await bad.run(1);}catch(e){error=String(e);}
    const after=bad.checkpoint();bad.dispose();
    const inputPreview=(await api.prepareScriptPreview(config,[{frame:1,source:'throw new Error("input rollback");'},
      {frame:2,source:'state.n=(state.n as number)+1; timeline.stop();'}],{n:0})).preview!;
    const inputInitial=inputPreview.checkpoint(),seeks=[{tick:0,frame:2,playing:true},{tick:2,frame:2,playing:false}];
    const inputRun=await inputPreview.runWithPresentation(4,{seeks});inputPreview.restore(inputInitial);
    const inputReplay=await inputPreview.runWithPresentation(4,{seeks:inputRun.seeks});inputPreview.restore(inputInitial);
    let inputError='';try{await inputPreview.run(4,{seeks:[seeks[0],{tick:2,frame:1,playing:false}]});}catch(e){inputError=String(e);}
    const inputAfter=inputPreview.checkpoint();inputPreview.dispose();
    const eventsPreview=(await api.prepareScriptPreview(config,[{frame:1,source:'if(input.key === "fail") throw new Error("event failure"); state.n=((state.n as number)||0)+1; if(typeof input.key === "string") state.key=input.key; timeline.stop();'}])).preview!;
    const eventsInitial=eventsPreview.checkpoint(),events=[{tick:0,data:{key:'a'}},{tick:2,data:{key:'b'}}],eventSeeks=[{tick:0,frame:1,playing:true}];
    const eventRun=await eventsPreview.runWithPresentation(4,{seeks:eventSeeks,events});eventsPreview.restore(eventsInitial);
    const eventReplay=await eventsPreview.runWithPresentation(4,{seeks:eventRun.seeks,events:eventRun.events});eventsPreview.restore(eventsInitial);
    let eventError='';try{await eventsPreview.run(4,{seeks:eventSeeks,events:[events[0],{tick:2,data:{key:'fail'}}]});}catch(e){eventError=String(e);}
    const eventAfter=eventsPreview.checkpoint();eventsPreview.dispose();
    const frozen=(await api.prepareScriptPreview(config,[{frame:0,source:'(input.nested as any).value=9;'}])).preview!;
    const frozenBefore=frozen.checkpoint();let frozenError='';try{await frozen.run(1,{events:[{tick:0,data:{nested:{value:1}}}]});}catch(e){frozenError=String(e);}
    const frozenAfter=frozen.checkpoint();frozen.dispose();

    const transport=(await api.prepareScriptPreview(config,[{frame:0,source:'state.n=((state.n as number)||0)+1; timeline.stop();'},
      {frame:1,source:'if(input.fail === true) throw new Error("transport rollback"); state.arrived=true; timeline.stop();'}])).preview!;
    const transportInitial=transport.checkpoint(),playback=[{tick:1,playing:true},{tick:3,playing:true}];
    const transportRun=await transport.runWithPresentation(4,{playback});transport.restore(transportInitial);
    const transportReplay=await transport.runWithPresentation(4,{playback:transportRun.playback});transport.restore(transportInitial);
    let transportError='';try{await transport.run(4,{playback,events:[{tick:2,data:{fail:true}}]});}catch(e){transportError=String(e);}
    const transportAfter=transport.checkpoint();transport.dispose();
    return {transportRun,transportReplay,transportInitial,transportAfter,transportError,trace,initial,first,second,idle,replay,before,after,error,inputInitial,inputRun,inputReplay,inputError,inputAfter,eventsInitial,eventRun,eventReplay,eventError,eventAfter,frozenBefore,frozenAfter,frozenError,iframes:document.querySelectorAll('iframe').length};
  });
  expect(result.trace.presentation).toEqual([
    {frame:0,tick:0,playing:true,entryPending:true},{frame:2,tick:1,playing:false,entryPending:true},
    {frame:2,tick:2,playing:false,entryPending:false},{frame:2,tick:3,playing:false,entryPending:false},
    {frame:2,tick:4,playing:false,entryPending:false},
  ]);
  expect(result.initial.session.state).toEqual({n:0});
  expect(result.first.session).toMatchObject({state:{n:1},timeline:{frame:2,playing:false},entryPending:true});
  expect(result.second.session).toMatchObject({state:{n:2},entryPending:false});
  expect(result.idle.session.state).toEqual({n:2});expect(result.replay).toEqual(result.second);
  expect(result.error).toContain('rollback');expect(result.after).toEqual(result.before);expect(result.iframes).toBe(0);
  expect(result.inputRun.checkpoint.session.state).toEqual({n:2});expect(result.inputReplay).toEqual(result.inputRun);
  expect(result.inputRun.presentation.map(p=>p.frame)).toEqual([0,2,2,2,2]);
  expect(result.inputError).toContain('Frame 2, tick 2');expect(result.inputAfter).toEqual(result.inputInitial);
  expect(result.eventRun.checkpoint.session.state).toEqual({n:2,key:'b'});expect(result.eventReplay).toEqual(result.eventRun);
  expect(result.eventError).toContain('Frame 2, tick 2');expect(result.eventAfter).toEqual(result.eventsInitial);
  expect(result.transportRun.presentation.map(p=>p.frame)).toEqual([0,0,1,1,2]);
  expect(result.transportRun.checkpoint.session.state).toEqual({n:1,arrived:true});
  expect(result.transportReplay).toEqual(result.transportRun);
  expect(result.transportError).toContain('transport rollback');expect(result.transportAfter).toEqual(result.transportInitial);
  expect(result.frozenError).toContain('read only');expect(result.frozenAfter).toEqual(result.frozenBefore);

});


for(const failure of ['throw','cancel','render'] as const)test(`script inspector seek ${failure} preserves checkpoint artwork and inputs`,async({page})=>{
  const p=newProject();p.width=40;p.height=40;p.duration=5;
  const art:Vector={id:'art',kind:'rectangle',x:0,y:0,width:30,height:30,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};
  p.layers[0].keys=[{frame:0,shapes:[art]},{frame:1,shapes:[{...art,fill:'#00ff00'}]}];
  p.frameScripts=[{frame:1,source:'state.n=((state.n as number)||0)+1; timeline.stop();'},
    {frame:2,source:failure==='throw'?'throw new Error("seek failure");':failure==='cancel'?'while(true){}':'state.n=99; timeline.stop();'}];
  await page.addInitScript(p=>{
    if(window===parent)localStorage.setItem('splash-recovery-v1',JSON.stringify({project:p,folder:null,manifest:null}));
    const original=HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob=function(callback,...args){
      if(window!==parent){
        const fault=(parent as unknown as {seekRenderFault?:boolean|string}).seekRenderFault;
        if(fault==='cancel')return;
        if(fault){callback(null);return;}
      }
      original.call(this,callback,...args);
    };
  },p);
  await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
  await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview saved scripts…',exact:true}).click();
  const d=page.getByRole('dialog',{name:'Preview saved scripts',exact:true});
  await d.getByLabel('Render detached artwork').check();await d.getByRole('button',{name:'Prepare script preview',exact:true}).click();
  await expect(d.getByRole('status')).toHaveText('Ready. No scripts have run.');
  const pixel=()=>d.getByAltText('Script preview artwork').evaluate(async image=>{
    const img=image as HTMLImageElement;await img.decode();const c=document.createElement('canvas');c.width=40;c.height=40;const x=c.getContext('2d')!;x.drawImage(img,0,0);return Array.from(x.getImageData(10,10,1,1).data);
  });
  await d.getByLabel('Seek target frame').fill('2');await d.getByRole('button',{name:'Seek playing and step',exact:true}).click();
  await expect(d.getByRole('status')).toHaveText('Completed 1 script tick.');
  await expect(d).toContainText('Frame 2 · Tick 1 · Stopped');expect(await pixel()).toEqual([0,255,0,255]);
  await d.getByRole('button',{name:'Capture script checkpoint',exact:true}).click();
  await d.getByRole('button',{name:'Seek stopped and step',exact:true}).click();
  await expect(d.getByLabel('Script preview state')).toContainText('"n": 2');
  await expect(d.getByLabel('Retained script seek inputs')).toContainText('2 seek inputs');
  await d.getByRole('button',{name:'Replay retained script history',exact:true}).click();
  await expect(d.getByRole('status')).toHaveText('Replay matched 2 ticks and 2 seek inputs.');
  await expect(d.getByLabel('Script preview state')).toContainText('"n": 2');expect(await pixel()).toEqual([0,255,0,255]);
  if(failure!=='throw'){
    await page.evaluate(value=>Object.assign(window,{seekRenderFault:value}),failure==='cancel'?'cancel':true);
    await d.getByRole('button',{name:'Replay retained script history',exact:true}).click();
    if(failure==='cancel'){
      await expect(page.locator('iframe[title="Script artwork renderer"]')).toHaveCount(1);
      await d.getByRole('button',{name:'Cancel script preview',exact:true}).click();
    }else await expect(d.getByRole('status')).toContainText('Artwork encoding failed');
    await expect(d.getByRole('button',{name:'Replay retained script history',exact:true})).toBeEnabled();
    await expect(d.getByLabel('Script preview state')).toContainText('"n": 2');
    await expect(d.getByLabel('Retained script seek inputs')).toContainText('2 seek inputs');expect(await pixel()).toEqual([0,255,0,255]);
    await page.evaluate(()=>Object.assign(window,{seekRenderFault:false}));
  }

  await d.getByRole('button',{name:'Restore script checkpoint',exact:true}).click();
  await expect(d.getByLabel('Script preview state')).toContainText('"n": 1');
  await expect(d.getByLabel('Retained script seek inputs')).toContainText('1 seek inputs');
  if(failure==='render')await page.evaluate(()=>Object.assign(window,{seekRenderFault:true}));
  await d.getByLabel('Seek target frame').fill('3');
  const seek=()=>d.getByRole('button',{name:'Seek stopped and step',exact:true}).click();
  if(failure==='cancel'){
    await withPendingScriptEngine(page,seek,()=>d.getByRole('button',{name:'Cancel script preview',exact:true}).click());
  }else{await seek();await expect(d.getByRole('status')).toContainText(failure==='render'?'Artwork encoding failed':'seek failure');}
  await page.evaluate(()=>Object.assign(window,{seekRenderFault:false}));
  await expect(d.getByRole('button',{name:'Seek stopped and step',exact:true})).toBeEnabled();
  await expect(d).toContainText('Frame 2 · Tick 1 · Stopped');expect(await pixel()).toEqual([0,255,0,255]);
  await expect(d.getByLabel('Retained script seek inputs')).toContainText('1 seek inputs');
  await d.getByLabel('Seek target frame').fill('99');await d.getByRole('button',{name:'Seek stopped and step',exact:true}).click();
  await expect(d.getByRole('status')).toContainText('Choose a whole frame');
  await d.getByLabel('Seek target frame').fill('5');await d.getByRole('button',{name:'Seek playing and step',exact:true}).click();
  await expect(d).toContainText('Frame 1 · Tick 2 · Playing');expect(await pixel()).toEqual([255,0,0,255]);
  await d.getByRole('button',{name:'Reset script preview',exact:true}).click();
  await expect(d.getByLabel('Retained script seek inputs')).toContainText('0 seek inputs');
  await d.getByRole('button',{name:'Restore script checkpoint',exact:true}).click();
  await expect(d).toContainText('Frame 2 · Tick 1 · Stopped');expect(await pixel()).toEqual([0,255,0,255]);
  await d.getByRole('button',{name:'Close dialog',exact:true}).click();await expect(page.locator('iframe')).toHaveCount(0);
  expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
});

for(const fault of ['throw','cancel','render'] as const)test(`script inspector JSON input ${fault} retains atomic history and replay`,async({page})=>{
  const project=newProject();project.width=40;project.height=40;project.duration=3;
  const art:Vector={id:'art',kind:'rectangle',x:0,y:0,width:30,height:30,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};
  project.layers[0].keys=[{frame:0,shapes:[art]},{frame:1,shapes:[{...art,fill:'#00ff00'}]}];
  const source='if(input.fail === "throw") throw new Error("input failed"); if(input.fail === "cancel") while(true){}; if(typeof input.amount === "number") state.total=((state.total as number)||0)+input.amount; timeline.gotoAndStop(1);';
  project.frameScripts=[{frame:0,source},{frame:1,source}];
  await page.addInitScript(p=>{
    if(window===parent)localStorage.setItem('splash-recovery-v1',JSON.stringify({project:p,folder:null,manifest:null}));
    const original=HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob=function(callback,...args){
      if(window!==parent&&(parent as unknown as {inputRenderFault?:boolean}).inputRenderFault){callback(null);return;}
      original.call(this,callback,...args);
    };
  },project);
  await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
  await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview saved scripts…',exact:true}).click();
  const d=page.getByRole('dialog',{name:'Preview saved scripts',exact:true});
  await d.getByLabel('Render detached artwork').check();await d.getByRole('button',{name:'Prepare script preview',exact:true}).click();
  await expect(d.getByRole('status')).toHaveText('Ready. No scripts have run.');
  const send=async(value:unknown)=>{await d.getByLabel('Script input JSON').fill(JSON.stringify(value));await d.getByRole('button',{name:'Send input and step',exact:true}).click();};
  await send({amount:1});await expect(d.getByRole('status')).toHaveText('Completed 1 script tick.');
  await d.getByRole('button',{name:'Capture script checkpoint',exact:true}).click();
  await send({amount:2});await expect(d.getByLabel('Script preview state')).toContainText('"total": 3');
  await d.getByRole('button',{name:'Replay retained script history',exact:true}).click();
  await expect(d.getByRole('status')).toContainText('2 JSON inputs replayed.');
  const image=await d.getByAltText('Script preview artwork').getAttribute('src');
  if(fault==='render')await page.evaluate(()=>Object.assign(window,{inputRenderFault:true}));
  if(fault==='cancel'){
    await withPendingScriptEngine(page,()=>send({amount:99,fail:fault}),()=>d.getByRole('button',{name:'Cancel script preview',exact:true}).click());
  }else{await send({amount:99,fail:fault});await expect(d.getByRole('status')).toContainText(fault==='render'?'Artwork encoding failed':'input failed');}
  await expect(d.getByRole('button',{name:'Send input and step',exact:true})).toBeEnabled();
  await expect(d.getByLabel('Script preview state')).toContainText('"total": 3');
  await expect(d.getByLabel('Retained script JSON inputs')).toContainText('2 JSON inputs');
  expect(await d.getByAltText('Script preview artwork').getAttribute('src')).toBe(image);
  await page.evaluate(()=>Object.assign(window,{inputRenderFault:false}));
  await send([]);await expect(d.getByRole('status')).toContainText('object');
  await d.getByLabel('Script input JSON').fill('x'.repeat(65537));await d.getByRole('button',{name:'Send input and step',exact:true}).click();
  await expect(d.getByRole('status')).toContainText('64 KiB');
  await d.getByRole('button',{name:'Reset script preview',exact:true}).click();await expect(d.getByLabel('Retained script JSON inputs')).toContainText('0 JSON inputs');
  await d.getByRole('button',{name:'Restore script checkpoint',exact:true}).click();await expect(d.getByLabel('Retained script JSON inputs')).toContainText('1 JSON inputs');
  await d.getByRole('button',{name:'Replay retained script history',exact:true}).click();await expect(d.getByRole('status')).toContainText('1 JSON inputs replayed.');
  await expect(d.getByLabel('Script preview state')).toContainText('"total": 1');
  if(fault==='throw'){
    for(let i=0;i<4;i++){await send({text:'x'.repeat(60000)});await expect(d.getByRole('status')).toHaveText('Completed 1 script tick.');}
    await send({text:'x'.repeat(60000)});await expect(d.getByRole('status')).toContainText('256 KiB');
    await expect(d.getByLabel('Retained script JSON inputs')).toContainText('5 JSON inputs');
    await d.getByRole('button',{name:'Replay retained script history',exact:true}).click();
    await expect(d.getByRole('status')).toContainText('5 JSON inputs replayed.');
  }
  await d.getByRole('button',{name:'Close dialog',exact:true}).click();await expect(page.locator('iframe')).toHaveCount(0);
  expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
});

for(const fault of ['script','render'] as const)test(`script keyboard queue ${fault} preserves order scope and failed delivery`,async({page})=>{
  const project=newProject();project.width=40;project.height=40;
  project.frameScripts=[{frame:0,source:(fault==='script'?'if(input.key === "x") throw new Error("key failed"); ':'')+'if(typeof input.key === "string") state.keys=((state.keys as string)||"")+input.type+":"+input.key+";"; timeline.stop();'}];
  await page.addInitScript(p=>{
    if(window===parent)localStorage.setItem('splash-recovery-v1',JSON.stringify({project:p,folder:null,manifest:null}));
    const original=HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob=function(callback,...args){
      if(window!==parent&&(parent as unknown as {keyRenderFault?:boolean}).keyRenderFault){callback(null);return;}
      original.call(this,callback,...args);
    };
  },project);
  await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
  await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview saved scripts…',exact:true}).click();
  const d=page.getByRole('dialog',{name:'Preview saved scripts',exact:true}),target=d.getByRole('button',{name:'Keyboard capture target',exact:true});
  await d.getByLabel('Render detached artwork').check();await d.getByRole('button',{name:'Prepare script preview',exact:true}).click();await expect(d.getByRole('status')).toHaveText('Ready. No scripts have run.');
  await target.press('b');await expect(d.getByLabel('Queued keyboard inputs')).toContainText('0 keyboard');
  await d.getByLabel('Capture keys in target').check();await target.press('a');
  await expect(d.getByLabel('Queued keyboard inputs')).toContainText('2 keyboard');await expect(d.getByLabel('Script preview state')).toHaveText('{}');
  await expect(d.getByLabel('Next keyboard input')).toContainText('"type": "keydown"');
  await d.getByRole('button',{name:'Deliver next key and step',exact:true}).click();await expect(d.getByRole('status')).toHaveText('Completed 1 script tick.');
  await expect(d.getByLabel('Next keyboard input')).toContainText('"type": "keyup"');
  await d.getByRole('button',{name:'Deliver next key and step',exact:true}).click();await expect(d.getByRole('status')).toHaveText('Completed 1 script tick.');
  await expect(d.getByLabel('Script preview state')).toContainText('keydown:a;keyup:a;');
  await d.getByRole('button',{name:'Capture script checkpoint',exact:true}).click();
  await d.getByRole('button',{name:'Replay retained script history',exact:true}).click();await expect(d.getByRole('status')).toContainText('2 JSON inputs replayed.');
  const image=await d.getByAltText('Script preview artwork').getAttribute('src');
  await target.press('x');if(fault==='render')await page.evaluate(()=>Object.assign(window,{keyRenderFault:true}));
  await d.getByRole('button',{name:'Deliver next key and step',exact:true}).click();await expect(d.getByRole('status')).toContainText(fault==='script'?'key failed':'Artwork encoding failed');
  await expect(d.getByLabel('Queued keyboard inputs')).toContainText('2 keyboard');await expect(d.getByLabel('Script preview state')).toContainText('keydown:a;keyup:a;');
  expect(await d.getByAltText('Script preview artwork').getAttribute('src')).toBe(image);
  await page.evaluate(()=>Object.assign(window,{keyRenderFault:false}));await d.getByRole('button',{name:'Clear queued keys',exact:true}).click();
  await d.getByLabel('Script input JSON').press('z');await expect(d.getByLabel('Queued keyboard inputs')).toContainText('0 keyboard');
  if(fault==='script'){
    await target.press('Control+z');await expect(d.getByLabel('Queued keyboard inputs')).toContainText('4 keyboard');
    await expect(d.getByLabel('Next keyboard input')).toContainText('"ctrlKey": true');
    await d.getByRole('button',{name:'Clear queued keys',exact:true}).click();
  }
  await target.press('Tab');await expect(d.getByLabel('Queued keyboard inputs')).toContainText('0 keyboard');
  await target.dispatchEvent('keydown',{key:'r',code:'KeyR',repeat:true});await target.dispatchEvent('keydown',{key:'c',code:'KeyC',isComposing:true});
  await expect(d.getByLabel('Queued keyboard inputs')).toContainText('0 keyboard');
  await target.evaluate(element=>{for(let i=0;i<65;i++)element.dispatchEvent(new KeyboardEvent('keydown',{key:'q',code:'KeyQ',bubbles:true}));});
  await expect(d.getByLabel('Queued keyboard inputs')).toContainText('64 keyboard');await expect(d.getByLabel('Capture keys in target')).not.toBeChecked();await expect(d.getByRole('status')).toContainText('queue is full');
  await d.getByRole('button',{name:'Reset script preview',exact:true}).click();await expect(d.getByLabel('Queued keyboard inputs')).toContainText('0 keyboard');
  await d.getByRole('button',{name:'Restore script checkpoint',exact:true}).click();await expect(d.getByLabel('Retained script JSON inputs')).toContainText('2 JSON inputs');
  await d.getByRole('button',{name:'Close dialog',exact:true}).click();await expect(page.locator('iframe')).toHaveCount(0);
  expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
});

for(const fault of ['script','render'] as const)test(`script pointer queue ${fault} maps scaled artwork and retains failed delivery`,async({page})=>{
  const project=newProject();project.width=800;project.height=400;
  project.frameScripts=[{frame:0,source:(fault==='script'?'if(input.shiftKey === true) throw new Error("pointer failed"); ':'')+'state.count=((state.count as number)||0)+1; if(typeof input.x === "number") state.x=input.x; if(typeof input.type === "string") state.type=input.type; timeline.stop();'}];
  await page.addInitScript(p=>{
    if(window===parent)localStorage.setItem('splash-recovery-v1',JSON.stringify({project:p,folder:null,manifest:null}));
    const original=HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob=function(callback,...args){
      if(window!==parent&&(parent as unknown as {pointerFault?:boolean}).pointerFault){callback(null);return;}
      original.call(this,callback,...args);
    };
  },project);
  await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
  await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview saved scripts…',exact:true}).click();
  const d=page.getByRole('dialog',{name:'Preview saved scripts',exact:true}),image=d.getByAltText('Script preview artwork');
  await d.getByLabel('Render detached artwork').check();await d.getByRole('button',{name:'Prepare script preview',exact:true}).click();await expect(d.getByRole('status')).toHaveText('Ready. No scripts have run.');
  await image.click();await expect(d.getByLabel('Queued pointer inputs')).toContainText('0 pointer');
  await d.getByLabel('Capture pointers on artwork').check();await image.scrollIntoViewIfNeeded();
  const box=(await image.boundingBox())!;
  await page.mouse.move(box.x+box.width/4,box.y+box.height/4);await page.mouse.down();
  let packet=JSON.parse(await d.getByLabel('Next pointer input').innerText());
  expect(packet.x).toBeCloseTo(200,0);expect(packet.y).toBeCloseTo(100,0);expect(packet.type).toBe('pointerdown');
  await page.mouse.move(box.x-20,box.y+box.height/2);await page.mouse.up();
  await expect(d.getByLabel('Queued pointer inputs')).toContainText('2 pointer');await expect(d.getByLabel('Script preview state')).toHaveText('{}');
  await d.getByRole('button',{name:'Deliver next pointer and step',exact:true}).click();await expect(d.getByRole('status')).toHaveText('Completed 1 script tick.');
  packet=JSON.parse(await d.getByLabel('Next pointer input').innerText());expect(packet.x).toBeLessThan(0);expect(packet.type).toBe('pointerup');
  await d.getByRole('button',{name:'Deliver next pointer and step',exact:true}).click();await expect(d.getByRole('status')).toHaveText('Completed 1 script tick.');
  await d.getByRole('button',{name:'Capture script checkpoint',exact:true}).click();
  await d.getByRole('button',{name:'Replay retained script history',exact:true}).click();await expect(d.getByRole('status')).toContainText('2 JSON inputs replayed.');
  const oldState=await d.getByLabel('Script preview state').innerText(),oldImage=await image.getAttribute('src');
  await image.click({modifiers:['Shift']});if(fault==='render')await page.evaluate(()=>Object.assign(window,{pointerFault:true}));
  await d.getByRole('button',{name:'Deliver next pointer and step',exact:true}).click();await expect(d.getByRole('status')).toContainText(fault==='script'?'pointer failed':'Artwork encoding failed');
  await expect(d.getByLabel('Queued pointer inputs')).toContainText('2 pointer');await expect(d.getByLabel('Script preview state')).toHaveText(oldState);expect(await image.getAttribute('src')).toBe(oldImage);
  await page.evaluate(()=>Object.assign(window,{pointerFault:false}));await d.getByRole('button',{name:'Clear queued pointers',exact:true}).click();
  await d.getByRole('application',{name:'Script pointer target'}).evaluate(element=>{for(let i=0;i<65;i++)element.dispatchEvent(new PointerEvent('pointercancel',{pointerId:i,clientX:10,clientY:10,bubbles:true}));});
  await expect(d.getByLabel('Queued pointer inputs')).toContainText('64 pointer');await expect(d.getByLabel('Capture pointers on artwork')).not.toBeChecked();
  await d.getByRole('button',{name:'Restore script checkpoint',exact:true}).click();await expect(d.getByLabel('Queued pointer inputs')).toContainText('0 pointer');
  await d.getByRole('button',{name:'Close dialog',exact:true}).click();await expect(page.locator('iframe')).toHaveCount(0);
  expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
});

test('script inspector history replay rejects wall-clock divergence without replacing retained state',async({page})=>{
  const project=newProject();project.frameScripts=[{frame:0,source:'state.time=Date.now(); timeline.stop();'}];
  await page.addInitScript(p=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project:p,folder:null,manifest:null})),project);
  await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview saved scripts…',exact:true}).click();
  const d=page.getByRole('dialog',{name:'Preview saved scripts',exact:true});
  await d.getByRole('button',{name:'Prepare script preview',exact:true}).click();await expect(d.getByRole('status')).toHaveText('Ready. No scripts have run.');
  await d.getByRole('button',{name:'Step script tick',exact:true}).click();await expect(d.getByRole('status')).toHaveText('Completed 1 script tick.');
  const before=await d.getByLabel('Script preview state').innerText(),time=JSON.parse(before).time as number;
  await expect.poll(()=>page.evaluate(()=>Date.now())).toBeGreaterThan(time);
  await d.getByRole('button',{name:'Replay retained script history',exact:true}).click();
  await expect(d.getByRole('status')).toContainText('Replay differed from retained state or trajectory');
  await expect(d.getByLabel('Script preview state')).toHaveText(before);
  await expect(d).toContainText('Frame 1 · Tick 1 · Stopped');await expect(page.locator('iframe')).toHaveCount(0);
  await d.getByRole('button',{name:'Step script tick',exact:true}).click();await expect(d.getByRole('status')).toHaveText('Completed 1 script tick.');
  await expect(d.getByLabel('Script preview state')).toHaveText(before);await expect(d).toContainText('Frame 1 · Tick 2 · Stopped');
});

test('sparse script preview advances missing bodies without isolated jobs and replays authored arrivals',async({page})=>{
  const project=newProject('Sparse scripts');project.duration=12;
  project.frameScripts=[{frame:5,source:'state.n=1; timeline.stop();'}];
  let isolatedJobs=0;
  page.on('worker',worker=>{if(/quickjs-frame-worker(?:[-.])/.test(worker.url()))isolatedJobs++;});
  await page.addInitScript(p=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project:p,folder:null,manifest:null})),project);
  await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
  await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview saved scripts…',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Preview saved scripts',exact:true});
  await dialog.getByRole('button',{name:'Prepare script preview',exact:true}).click();
  await expect(dialog.getByRole('status')).toHaveText('Ready. No scripts have run.');
  for(let replay=0;replay<2;replay++){
    await dialog.getByRole('button',{name:'Run 10 script ticks',exact:true}).click();
    await expect(dialog.getByRole('status')).toHaveText('Completed 10 script ticks.');
    await expect(dialog).toContainText('Frame 6 · Tick 10 · Stopped');
    await expect(dialog.getByLabel('Script preview state')).toContainText('"n": 1');
    expect(isolatedJobs).toBe(replay+1);
    await dialog.getByRole('button',{name:'Reset script preview',exact:true}).click();
    await expect(dialog.getByLabel('Script preview state')).toHaveText('{}');
  }
  expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
});

for(const mode of ['entries','failure','cancel'] as const)
 test(`script preview UI ${mode} uses production isolation without document writes`,async({page})=>{
  const project=newProject('Script inspector');
  project.frameScripts=[{frame:0,source:mode==='failure'?'state.n=99; throw new Error("preview failure");':mode==='cancel'?'while(true){}':'state.n=1; timeline.gotoAndStop(2);'},
    {frame:2,source:'state.n=(state.n as number)+1; timeline.stop();'}];
  await page.addInitScript(p=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project:p,folder:null,manifest:null})),project);
  await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
  await page.getByRole('button',{name:'Control',exact:true}).click();
  await page.getByRole('button',{name:'Preview saved scripts…',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Preview saved scripts',exact:true});
  await dialog.getByRole('button',{name:'Prepare script preview',exact:true}).click();
  await expect(dialog.getByRole('status')).toHaveText('Ready. No scripts have run.');
  await expect(dialog.getByLabel('Script preview state')).toHaveText('{}');
  await dialog.getByRole('button',{name:'Step script tick',exact:true}).click();
  if(mode==='entries'){
    await expect(dialog.getByRole('status')).toHaveText('Completed 1 script tick.');
    await expect(dialog).toContainText('Frame 3 · Tick 1 · Stopped · Entry pending');
    await dialog.getByRole('button',{name:'Run 10 script ticks',exact:true}).click();
    await expect(dialog.getByRole('status')).toHaveText('Completed 10 script ticks.');
    await expect(dialog.getByLabel('Script preview state')).toContainText('"n": 2');
    await dialog.getByRole('button',{name:'Reset script preview',exact:true}).click();
    await expect(dialog.getByLabel('Script preview state')).toHaveText('{}');
  }else if(mode==='failure'){
    await expect(dialog.getByRole('status')).toContainText('preview failure');
    await expect(dialog.getByLabel('Script preview state')).toHaveText('{}');
  }else{
    await dialog.getByRole('button',{name:'Cancel script preview',exact:true}).click();
    await expect(dialog.getByRole('status')).toContainText('cancelled');
    await expect(dialog.getByLabel('Script preview state')).toHaveText('{}');
    await expect.poll(()=>page.locator('iframe').count()).toBe(0);
    await dialog.getByRole('button',{name:'Step script tick',exact:true}).click();
  }
  await dialog.getByRole('button',{name:'Close dialog',exact:true}).click();
  await expect.poll(()=>page.locator('iframe').count()).toBe(0);
  expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
 });


for(const mode of ['diagnostics','compile cancel','native'] as const)
 test(`script preview UI ${mode} prevents execution`,async({page})=>{
  const project=newProject('Preview guards');project.frameScripts=[{frame:0,source:'timeline.gotoAndStop(false);'}];
  await page.addInitScript(p=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project:p,folder:null,manifest:null})),project);
  await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  if(mode==='native')await page.evaluate(()=>Object.defineProperty(globalThis,'__TAURI_INTERNALS__',{value:{},configurable:true}));
  await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview saved scripts…',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Preview saved scripts',exact:true});
  if(mode==='native'){await expect(dialog).toHaveCount(0);return;}
  let created=0,closed=0;page.on('worker',worker=>{created++;worker.on('close',()=>closed++);});
  if(mode==='compile cancel')await page.route('**/assets/compile-worker-*.js',route=>route.fulfill({contentType:'text/javascript',body:'while(true){}'}));
  await dialog.getByRole('button',{name:'Prepare script preview',exact:true}).click();
  if(mode==='diagnostics'){
    await expect(dialog.getByRole('status')).toContainText('Fix the saved source diagnostics');
    await expect(dialog).toContainText('Frame 1, line 1');
    await expect(dialog.getByRole('button',{name:'Step script tick',exact:true})).toBeDisabled();
  }else{
    await expect.poll(()=>created).toBe(1);await dialog.getByRole('button',{name:'Cancel script preview',exact:true}).click();
    await expect.poll(()=>closed).toBe(1);
    await dialog.getByRole('button',{name:'Prepare script preview',exact:true}).click();
    await expect.poll(()=>created).toBe(2);await dialog.getByRole('button',{name:'Close dialog',exact:true}).click();
  }
  await expect.poll(()=>closed).toBe(created);expect(await page.locator('iframe').count()).toBe(0);
 });


for(const mode of ['throw','timeout'] as const)
 test(`script preview later ${mode} identifies host frame and opens source after rollback`,async({page})=>{
  const project=newProject('Runtime diagnostics');
  project.frameScripts=[{frame:0,source:'state.n=1; timeline.gotoAndStop(2);'},
    {frame:2,source:mode==='throw'?'state.n=99;\nconst message: string = "later runtime error";\nthrow new Error(message);':'while(true){}'}];
  await page.addInitScript(p=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project:p,folder:null,manifest:null})),project);
  await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
  await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview saved scripts…',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Preview saved scripts',exact:true});
  await dialog.getByRole('button',{name:'Prepare script preview',exact:true}).click();
  await expect(dialog.getByRole('status')).toHaveText('Ready. No scripts have run.');
  await dialog.getByRole('button',{name:'Run 10 script ticks',exact:true}).click();
  await expect(dialog.getByRole('status')).toContainText('Frame 3, tick 1:');
  await expect(dialog.getByRole('status')).toContainText(mode==='throw'?'later runtime error':'timed out');
  if(mode==='throw')await expect(dialog.getByRole('status')).toContainText('source line 3');
  else await expect(dialog.getByRole('status')).not.toContainText('source line');
  await expect(dialog.getByLabel('Script preview state')).toHaveText('{}');
  await expect(dialog).toContainText('Frame 1 · Tick 0');
  await expect.poll(()=>page.locator('iframe').count()).toBe(0);
  await dialog.getByRole('button',{name:'Edit failing frame 3 source',exact:true}).click();
  const editor=page.getByRole('dialog',{name:'Edit frame source',exact:true});
  await expect(editor).toContainText('3');
  if(mode==='throw') await expect(editor.locator('.monaco-editor .selected-text')).toBeVisible();
  await expectSource(sourceEditor(editor), project.frameScripts[1].source);
  expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
 });


for(const mode of ['pending','stopped'] as const)
 test(`script inspector checkpoint ${mode} replays seeded state without document mutation`,async({page})=>{
  const project=newProject('Checkpoint replay');
  project.frameScripts=[{frame:0,source:'state.r=runtime.random(); timeline.gotoAndStop(2);'},
    {frame:2,source:'state.r=runtime.random(); timeline.stop();'}];
  await page.addInitScript(p=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project:p,folder:null,manifest:null})),project);
  await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
  const open=async()=>{await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview saved scripts…',exact:true}).click();};
  await open();const dialog=page.getByRole('dialog',{name:'Preview saved scripts',exact:true});
  const prepare=async()=>{await dialog.getByRole('button',{name:'Prepare script preview',exact:true}).click();await expect(dialog.getByRole('status')).toHaveText('Ready. No scripts have run.');};
  const step=async()=>{await dialog.getByRole('button',{name:'Step script tick',exact:true}).click();await expect(dialog.getByRole('status')).toHaveText('Completed 1 script tick.');};
  await expect(dialog.getByRole('button',{name:'Restore script checkpoint',exact:true})).toBeDisabled();
  await prepare();await step();if(mode==='stopped')await step();
  const captured=await dialog.getByLabel('Script preview state').innerText();
  await dialog.getByRole('button',{name:'Capture script checkpoint',exact:true}).click();
  await step();const replayed=await dialog.getByLabel('Script preview state').innerText();
  if(mode==='pending')expect(replayed).not.toBe(captured);else expect(replayed).toBe(captured);
  await dialog.getByRole('button',{name:'Reset script preview',exact:true}).click();
  await expect(dialog.getByLabel('Script preview state')).toHaveText('{}');
  await dialog.getByRole('button',{name:'Restore script checkpoint',exact:true}).click();
  await expect(dialog.getByLabel('Script preview state')).toHaveText(captured);
  await expect(dialog).toContainText(mode==='pending'?'Frame 3 · Tick 1 · Stopped · Entry pending':'Frame 3 · Tick 2 · Stopped · Entry complete');
  await step();await expect(dialog.getByLabel('Script preview state')).toHaveText(replayed);
  await prepare();await expect(dialog.getByRole('button',{name:'Restore script checkpoint',exact:true})).toBeDisabled();
  await dialog.getByRole('button',{name:'Capture script checkpoint',exact:true}).click();
  await dialog.getByRole('button',{name:'Close dialog',exact:true}).click();await open();
  await expect(dialog.getByRole('button',{name:'Restore script checkpoint',exact:true})).toBeDisabled();
  expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
 });


for(const [frames,color] of [[[0,0,0],[0,0,255,255]],[[0,4,0],[0,0,255,255]],[[0,2,4],[255,0,0,255]]] as [number[],number[]][])
 test(`detached script artwork replays visited frames ${frames.join('-')} with independent nested time`,async({page})=>{
  const p=newProject();p.width=40;p.height=40;p.duration=6;p.fps=10;
  const art:Vector={id:'art',kind:'rectangle',x:0,y:0,width:30,height:30,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};
  const instance:Vector={...art,id:'child',kind:'symbol',symbolId:'leaf',symbolPlayback:{mode:'movie',firstFrame:0}};
  p.symbols=[{id:'leaf',name:'Leaf',width:30,height:30,shapes:[art],timeline:{duration:3,keys:[
    {frame:1,shapes:[{...art,fill:'#00ff00'}]},{frame:2,shapes:[{...art,fill:'#0000ff'}]},
  ]}},{id:'parent',name:'Parent',width:30,height:30,shapes:[instance],timeline:{duration:4,keys:[]}}];
  const root={...instance,id:'root',symbolId:'parent'};
  p.layers[0].keys=[{frame:0,shapes:[root]},{frame:2,shapes:[]},{frame:4,shapes:[root]}];
  p.frameScripts=[{frame:0,source:'throw new Error("must remain inert");'}];
  const before=JSON.stringify(p),html=exportPresentationHTML(p,frames.map((frame,tick)=>({frame,tick})));
  expect(JSON.stringify(p)).toBe(before);
  await page.goto('about:blank');await page.setContent(html);
  await expect(page.locator('canvas')).toHaveAttribute('data-capture','ready');
  expect(await page.locator('canvas').evaluate(c=>Array.from((c as HTMLCanvasElement).getContext('2d')!.getImageData(10,10,1,1).data))).toEqual(color);
  await expect(page.locator('canvas')).toHaveAttribute('data-tick','2');
 });


for(const mode of ['pixels','button','failure','cancel'] as const)
 test(`script artwork inspector ${mode} commits image and state together`,async({page})=>{
  const p=newProject();p.width=40;p.height=40;p.duration=4;p.fps=10;
  const art:Vector={id:'art',kind:'rectangle',x:0,y:0,width:30,height:30,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};
  p.symbols=[{id:'leaf',name:'Leaf',width:30,height:30,shapes:[art],timeline:{duration:3,keys:[{frame:1,shapes:[{...art,fill:'#00ff00'}]},{frame:2,shapes:[{...art,fill:'#0000ff'}]}]}}];
  p.layers[0].keys=[{frame:0,shapes:[{...art,id:'instance',kind:'symbol',symbolId:'leaf',symbolPlayback:{mode:'movie',firstFrame:0}}]}];
  if(mode==='button'){
    const leaf=p.layers[0].keys[0].shapes[0];
    p.symbols.push({id:'button',name:'Button',width:30,height:30,shapes:[leaf],timeline:{duration:2,keys:[{frame:1,shapes:[art]}]},buttonStates:{up:0,over:1,down:1,hit:1}});
    p.layers[0].keys[0].shapes=[{...leaf,id:'button-instance',symbolId:'button',symbolPlayback:{mode:'single',firstFrame:0}}];
  }
  p.frameScripts=[{frame:0,source:'state.n=1;timeline.stop();'}];
  await page.addInitScript(p=>{
    if(window===parent)localStorage.setItem('splash-recovery-v1',JSON.stringify({project:p,folder:null,manifest:null}));
    const original=HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob=function(callback,...args){
      const fault=(parent as unknown as {artworkFault?:string}).artworkFault;
      if(window!==parent&&fault==='failure'){callback(null);return;}
      if(window!==parent&&fault==='cancel')return;
      return original.call(this,callback,...args);
    };
  },p);
  await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
  await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview saved scripts…',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Preview saved scripts',exact:true});
  await dialog.getByLabel('Render detached artwork').check();await dialog.getByRole('button',{name:'Prepare script preview',exact:true}).click();
  await expect(dialog.getByRole('status')).toHaveText('Ready. No scripts have run.');
  const pixel=()=>dialog.getByAltText('Script preview artwork').evaluate(async image=>{
    const img=image as HTMLImageElement;await img.decode();const c=document.createElement('canvas');c.width=40;c.height=40;const x=c.getContext('2d')!;x.drawImage(img,0,0);return Array.from(x.getImageData(10,10,1,1).data);
  });
  expect(await pixel()).toEqual([255,0,0,255]);
  if(mode==='failure'||mode==='cancel')await page.evaluate(mode=>Object.assign(window,{artworkFault:mode}),mode);
  await dialog.getByRole('button',{name:'Step script tick',exact:true}).click();
  if(mode==='pixels'||mode==='button'){
    await expect(dialog.getByRole('status')).toHaveText('Completed 1 script tick.');expect(await pixel()).toEqual([0,255,0,255]);
    await dialog.getByRole('button',{name:'Capture script checkpoint',exact:true}).click();
    await dialog.getByRole('button',{name:'Step script tick',exact:true}).click();await expect(dialog.getByRole('status')).toHaveText('Completed 1 script tick.');expect(await pixel()).toEqual([0,0,255,255]);
    await dialog.getByRole('button',{name:'Restore script checkpoint',exact:true}).click();await expect(dialog.getByRole('status')).toContainText('Checkpoint restored');expect(await pixel()).toEqual([0,255,0,255]);
    await dialog.getByRole('button',{name:'Reset script preview',exact:true}).click();await expect(dialog.getByRole('status')).toContainText('Reset to');expect(await pixel()).toEqual([255,0,0,255]);
  }else{
    if(mode==='cancel'){await expect(page.locator('iframe[title="Script artwork renderer"]')).toHaveCount(1);await dialog.getByRole('button',{name:'Cancel script preview',exact:true}).click();}
    else await expect(dialog.getByRole('status')).toContainText('Artwork encoding failed');
    await expect(dialog.getByRole('button',{name:'Step script tick',exact:true})).toBeEnabled();
    expect(await pixel()).toEqual([255,0,0,255]);await expect(dialog.getByLabel('Script preview state')).toHaveText('{}');
    await page.evaluate(()=>Object.assign(window,{artworkFault:undefined}));
    await dialog.getByRole('button',{name:'Step script tick',exact:true}).click();await expect(dialog.getByRole('status')).toHaveText('Completed 1 script tick.');expect(await pixel()).toEqual([0,255,0,255]);
  }
  await dialog.getByRole('button',{name:'Close dialog',exact:true}).click();await expect(page.locator('iframe')).toHaveCount(0);
  expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
 });


test('script artwork compiler cancellation terminates busy production workers and permits retry',async({page})=>{
  const p=newProject();p.width=40;p.height=40;p.frameScripts=[{frame:0,source:'timeline.stop();'}];
  await page.addInitScript(p=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project:p,folder:null,manifest:null})),p);
  await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview saved scripts…',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Preview saved scripts',exact:true});
  await dialog.getByLabel('Render detached artwork').check();
  await page.route('**/assets/script-artwork-worker-*.js',route=>route.fulfill({contentType:'text/javascript',body:'self.onmessage=()=>{while(true){}};'}));
  const workerPromise=page.waitForEvent('worker',worker=>worker.url().includes('script-artwork-worker-'));
  await dialog.getByRole('button',{name:'Prepare script preview',exact:true}).click();
  const worker=await workerPromise,closed=worker.waitForEvent('close');
  await dialog.getByRole('button',{name:'Cancel script preview',exact:true}).click();await closed;
  await expect(dialog.getByRole('button',{name:'Prepare script preview',exact:true})).toBeEnabled();
  await expect(dialog.getByAltText('Script preview artwork')).toHaveCount(0);await expect(page.locator('iframe')).toHaveCount(0);
  await page.unroute('**/assets/script-artwork-worker-*.js');
  await dialog.getByRole('button',{name:'Prepare script preview',exact:true}).click();
  await expect(dialog.getByRole('status')).toHaveText('Ready. No scripts have run.');
  await expect(dialog.getByAltText('Script preview artwork')).toBeVisible();
  await dialog.getByRole('button',{name:'Close dialog',exact:true}).click();await expect(page.locator('iframe')).toHaveCount(0);
});

for(const nested of [false,true])for(const [frames,color] of [[[0,0,0],[0,0,255,255]],[[0,4,0],[0,0,255,255]],[[0,2,4],[255,0,0,255]]] as [number[],number[]][])
 test(`script button Up trajectory ${nested} ${frames.join('-')} preserves sampled lifetimes`,async({page})=>{
  const p=newProject();p.width=40;p.height=40;p.duration=6;p.fps=10;
  const art:Vector={id:'art',kind:'rectangle',x:0,y:0,width:30,height:30,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};
  const leaf:Vector={...art,id:'leaf-instance',kind:'symbol',symbolId:'leaf',symbolPlayback:{mode:'movie',firstFrame:0}};
  p.symbols=[{id:'leaf',name:'Leaf',width:30,height:30,shapes:[art],timeline:{duration:3,keys:[{frame:1,shapes:[{...art,fill:'#00ff00'}]},{frame:2,shapes:[{...art,fill:'#0000ff'}]}]}},
    {id:'button',name:'Button',width:30,height:30,shapes:[leaf],timeline:{duration:2,keys:[{frame:1,shapes:[{...art,fill:'#ffff00'}]}]},buttonStates:{up:0,over:1,down:1,hit:1}}];
  const button:Vector={...leaf,id:'button-instance',symbolId:'button',symbolPlayback:{mode:'single',firstFrame:0}};
  let root=button;
  if(nested){p.symbols.push({id:'parent',name:'Parent',width:30,height:30,shapes:[button],timeline:{duration:6,keys:[]}});root={...leaf,id:'parent-instance',symbolId:'parent'};}
  p.layers[0].keys=[{frame:0,shapes:[root]},{frame:2,shapes:[]},{frame:4,shapes:[root]}];
  await page.goto('about:blank');await page.setContent(exportPresentationHTML(p,frames.map((frame,tick)=>({frame,tick}))));
  await expect(page.locator('canvas').first()).toHaveAttribute('data-capture','ready');
  const pixel=()=>page.locator('canvas').first().evaluate(c=>Array.from((c as HTMLCanvasElement).getContext('2d')!.getImageData(10,10,1,1).data));
  expect(await pixel()).toEqual(color);
  await page.locator('canvas').first().dispatchEvent('pointermove',{clientX:10,clientY:10});
  expect(await pixel()).toEqual(color);
 });

for(const fault of ['script','render'] as const)test(`script mixed capture order ${fault} preserves FIFO on rollback and replay`,async({page})=>{
  const project=newProject();
  project.frameScripts=[{frame:0,source:'if(input.key === "x") throw new Error("mixed failure"); state.order=((state.order as string)||"")+input.type+";"; timeline.stop();'}];
  await page.addInitScript(p=>{
    if(window===parent)localStorage.setItem('splash-recovery-v1',JSON.stringify({project:p,folder:null,manifest:null}));
    const original=HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob=function(callback,...args){
      if(window!==parent&&(parent as unknown as {mixedFault?:boolean}).mixedFault){callback(null);return;}
      original.call(this,callback,...args);
    };
  },project);
  await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview saved scripts…',exact:true}).click();
  const d=page.getByRole('dialog',{name:'Preview saved scripts',exact:true});
  await d.getByLabel('Render detached artwork').check();await d.getByRole('button',{name:'Prepare script preview',exact:true}).click();await expect(d.getByRole('status')).toHaveText('Ready. No scripts have run.');
  await d.getByLabel('Capture keys in target').check();await d.getByLabel('Capture pointers on artwork').check();
  const key=d.getByRole('button',{name:'Keyboard capture target',exact:true});
  await key.focus();await page.keyboard.down('a');
  await d.getByAltText('Script preview artwork').click();
  await key.focus();await page.keyboard.up('a');
  const deliver=d.getByRole('button',{name:'Deliver oldest captured input and step',exact:true});
  await expect(d.getByLabel('Captured input order')).toContainText('4 captured');
  await expect(d.getByRole('button',{name:'Deliver next pointer and step',exact:true})).toBeDisabled();
  for(const [index,type] of ['keydown','pointerdown','pointerup','keyup'].entries()){
    await deliver.click();await expect(d.getByRole('status')).toHaveText('Completed 1 script tick.');
    await expect(d.getByLabel('Script preview state')).toContainText(type+';');
    if(index===0)await expect(d.getByRole('button',{name:'Deliver next key and step',exact:true})).toBeDisabled();
  }
  await expect(d.getByLabel('Script preview state')).toContainText('keydown;pointerdown;pointerup;keyup;');
  await d.getByRole('button',{name:'Capture script checkpoint',exact:true}).click();
  await d.getByRole('button',{name:'Replay retained script history',exact:true}).click();await expect(d.getByRole('status')).toContainText('4 JSON inputs replayed.');
  const state=await d.getByLabel('Script preview state').innerText(),url=await d.getByAltText('Script preview artwork').getAttribute('src');
  await key.press(fault==='script'?'x':'b');await d.getByAltText('Script preview artwork').click();
  if(fault==='render')await page.evaluate(()=>Object.assign(window,{mixedFault:true}));
  await deliver.click();await expect(d.getByRole('status')).toContainText(fault==='script'?'mixed failure':'Artwork encoding failed');
  await expect(d.getByLabel('Captured input order')).toContainText('4 captured events pending. Next: key');
  await expect(d.getByLabel('Script preview state')).toHaveText(state);expect(await d.getByAltText('Script preview artwork').getAttribute('src')).toBe(url);
  await page.evaluate(()=>Object.assign(window,{mixedFault:false}));
  await d.getByRole('button',{name:'Clear queued keys',exact:true}).click();
  await expect(d.getByLabel('Captured input order')).toContainText('2 captured events pending. Next: pointer');
  await deliver.click();await expect(d.getByRole('status')).toHaveText('Completed 1 script tick.');
  await d.getByRole('button',{name:'Restore script checkpoint',exact:true}).click();await expect(d.getByLabel('Captured input order')).toContainText('0 captured');
  await expect(d.getByLabel('Script preview state')).toHaveText(state);
  await d.getByRole('button',{name:'Close dialog',exact:true}).click();await expect(page.locator('iframe')).toHaveCount(0);
});

for(const fault of ['throw','cancel','render'] as const)test(`script playback controls ${fault} retain atomic history and artwork`,async({page})=>{
  const project=newProject();project.width=40;project.height=40;project.duration=4;
  const art:Vector={id:'art',kind:'rectangle',x:0,y:0,width:30,height:30,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};
  project.layers[0].keys=[{frame:0,shapes:[art]},{frame:1,shapes:[{...art,fill:'#00ff00'}]},{frame:2,shapes:[{...art,fill:'#0000ff'}]}];
  project.frameScripts=[{frame:0,source:'state.n=((state.n as number)||0)+1; timeline.stop();'},
    {frame:1,source:'state.arrived=true; timeline.stop();'},
    {frame:2,source:fault==='throw'?'throw new Error("playback failure");':fault==='cancel'?'while(true){}':'state.changed=true; timeline.stop();'}];
  await page.addInitScript(p=>{
    if(window===parent)localStorage.setItem('splash-recovery-v1',JSON.stringify({project:p,folder:null,manifest:null}));
    const original=HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob=function(callback,...args){
      if(window!==parent&&(parent as unknown as {playbackFault?:boolean}).playbackFault){callback(null);return;}
      original.call(this,callback,...args);
    };
  },project);
  await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  const recovery=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
  await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview saved scripts…',exact:true}).click();
  const d=page.getByRole('dialog',{name:'Preview saved scripts',exact:true}),image=d.getByAltText('Script preview artwork');
  const pixel=()=>image.evaluate(async element=>{const img=element as HTMLImageElement;await img.decode();const c=document.createElement('canvas');c.width=40;c.height=40;const x=c.getContext('2d')!;x.drawImage(img,0,0);return Array.from(x.getImageData(10,10,1,1).data);});
  await d.getByLabel('Render detached artwork').check();await d.getByRole('button',{name:'Prepare script preview',exact:true}).click();await expect(d.getByRole('status')).toHaveText('Ready. No scripts have run.');
  const resume=d.getByRole('button',{name:'Resume root and step',exact:true}),pause=d.getByRole('button',{name:'Pause root and step',exact:true});
  await resume.click();await expect(d).toContainText('Frame 1 · Tick 1 · Stopped'); // Pending source overrides host resume.
  await resume.click();await expect(d).toContainText('Frame 2 · Tick 2 · Playing');
  await expect(d.getByLabel('Script preview state')).toContainText('"n": 1');expect(await pixel()).toEqual([0,255,0,255]);
  await pause.click();await expect(d).toContainText('Frame 2 · Tick 3 · Stopped');await expect(d.getByLabel('Script preview state')).toContainText('"arrived": true');
  await d.getByRole('button',{name:'Capture script checkpoint',exact:true}).click();
  await resume.click();await expect(d).toContainText('Frame 3 · Tick 4 · Playing');expect(await pixel()).toEqual([0,0,255,255]);
  await d.getByRole('button',{name:'Replay retained script history',exact:true}).click();await expect(d.getByRole('status')).toContainText('4 playback inputs replayed.');
  const state=await d.getByLabel('Script preview state').innerText(),url=await image.getAttribute('src');
  if(fault==='render')await page.evaluate(()=>Object.assign(window,{playbackFault:true}));
  if(fault==='cancel'){
    await withPendingScriptEngine(page,()=>pause.click(),()=>d.getByRole('button',{name:'Cancel script preview',exact:true}).click());
  }else{await pause.click();await expect(d.getByRole('status')).toContainText(fault==='throw'?'playback failure':'Artwork encoding failed');}
  await expect(pause).toBeEnabled();await expect(d).toContainText('Frame 3 · Tick 4 · Playing');
  await expect(d.getByLabel('Retained script playback inputs')).toContainText('4 playback inputs');
  await expect(d.getByLabel('Script preview state')).toHaveText(state);expect(await image.getAttribute('src')).toBe(url);
  await page.evaluate(()=>Object.assign(window,{playbackFault:false}));
  await d.getByRole('button',{name:'Restore script checkpoint',exact:true}).click();await expect(d).toContainText('Frame 2 · Tick 3 · Stopped');
  await expect(d.getByLabel('Retained script playback inputs')).toContainText('3 playback inputs');expect(await pixel()).toEqual([0,255,0,255]);
  await d.getByRole('button',{name:'Reset script preview',exact:true}).click();await expect(d.getByLabel('Retained script playback inputs')).toContainText('0 playback inputs');
  await d.getByRole('button',{name:'Restore script checkpoint',exact:true}).click();
  await d.getByRole('button',{name:'Replay retained script history',exact:true}).click();await expect(d.getByRole('status')).toContainText('3 playback inputs replayed.');
  await d.getByRole('button',{name:'Close dialog',exact:true}).click();await expect(page.locator('iframe')).toHaveCount(0);
  expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(recovery);
});

for(const frames of [[0],[0,1],[0,2],[0,2,3]])test(`script button hit query ${frames.join('-')} uses final visible Hit geometry without interaction`,async({page})=>{
  const p=newProject();p.width=120;p.height=100;p.duration=4;
  const art:Vector={id:'art',kind:'rectangle',x:0,y:0,width:40,height:40,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};
  const child:Vector={...art,id:'child-instance',kind:'symbol',symbolId:'child',x:5,y:5,width:10,height:10};
  p.symbols=[{id:'child',name:'Child',width:10,height:10,shapes:[{...art,width:2,height:2}],
    timeline:{duration:2,keys:[{frame:1,shapes:[{...art,x:2,y:2,width:8,height:8}]}]},buttonStates:{up:0,over:0,down:0,hit:1}},
    {id:'parent',name:'Parent',width:40,height:40,shapes:[art,child],timeline:{duration:2,keys:[{frame:1,shapes:[art]}]},buttonStates:{up:0,over:0,down:0,hit:1}}];
  const root:Vector={...art,id:'root-instance',kind:'symbol',symbolId:'parent',x:10,y:20,transform:[2,0,0,1]};
  const top:Vector={...root,id:'top-instance'};
  p.layers[0].keys=[{frame:0,shapes:[root,top]},{frame:1,shapes:[root]},{frame:2,shapes:[]},{frame:3,shapes:[root]}];
  await page.goto('about:blank');
  await page.evaluate(()=>{
    Object.assign(window,{canvasHandlers:[]});const original=EventTarget.prototype.addEventListener;
    EventTarget.prototype.addEventListener=function(type,...args){
      if(this instanceof HTMLCanvasElement)(window as unknown as {canvasHandlers:string[]}).canvasHandlers.push(type);
      return original.call(this,type,...args);
    };
  });
  await page.setContent(exportPresentationHTML(p,frames.map((frame,tick)=>({frame,tick}))));
  const canvas=page.locator('canvas').first();await expect(canvas).toHaveAttribute('data-capture','ready');
  const result=await canvas.evaluate(element=>{
    const c=element as HTMLCanvasElement&{splashButtonAt:(x:number,y:number)=>null|{token:string;instanceId:string;symbolId:string;name:string}};
    const child=c.splashButtonAt(30,30),parent=c.splashButtonAt(12,22);
    const original=child?.token;if(child)child.token='mutated';
    return {child:c.splashButtonAt(30,30),parent,detached:c.splashButtonAt(30,30)?.token===original,
      outside:c.splashButtonAt(-100,-100),invalid:c.splashButtonAt(NaN,30),handlers:(window as unknown as {canvasHandlers:string[]}).canvasHandlers};
  });
  expect(result.handlers).toEqual([]);expect(result.outside).toBeNull();expect(result.invalid).toBeNull();expect(result.detached).toBe(true);
  if(frames.at(-1)===2){expect(result.child).toBeNull();expect(result.parent).toBeNull();}
  else{
    expect(result.child).toMatchObject({symbolId:'child',name:'Child'});
    expect(result.parent).toMatchObject({symbolId:'parent',instanceId:frames.at(-1)===0?'top-instance':'root-instance'});
  }
  await expect(canvas).not.toHaveAttribute('role','button');
  await canvas.dispatchEvent('pointerdown',{clientX:30,clientY:30,button:0,pointerId:1});
  await expect(canvas).not.toHaveAttribute('data-activations',/.+/);
});

for(const mode of ['success','compiler-timeout','renderer-cancel'] as const)test(`script artwork host query ${mode} detaches inputs and cleans resources`,async({page})=>{
  const asset=(await fs.readdir('dist/assets')).find(name=>name.startsWith('script-artwork-worker-')&&name.endsWith('.js'))!;
  const files=await Promise.all(['script-artwork-compile','script-artwork'].map(name=>fs.readFile('apps/editor/src/'+name+'.ts','utf8')));
  const source=files.map(s=>s.replace(/^import[^\n]+\n/gm,'')).join('\n').replace(/export /g,'')
    .replace("new URL('./script-artwork-worker.ts',import.meta.url)",`new URL('/assets/${asset}',location.href)`)+'\nObject.assign(window,{queryScriptArtworkTargets});';
  const bundle=await transformWithEsbuild(source,'query-test.ts',{loader:'ts',target:'es2022',minify:true});
  const p=newProject();p.width=40;p.height=40;
  const art:Vector={id:'art',kind:'rectangle',x:0,y:0,width:30,height:30,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};
  p.symbols=[{id:'button',name:'Button',width:30,height:30,shapes:[art],timeline:{duration:2,keys:[{frame:1,shapes:[art]}]},buttonStates:{up:0,over:0,down:0,hit:1}}];
  p.layers[0].keys=[{frame:0,shapes:[{...art,id:'instance',kind:'symbol',symbolId:'button'}]},{frame:1,shapes:[]}];
  if(mode!=='success')await page.route('**/assets/script-artwork-worker-*.js',route=>route.fulfill({contentType:'text/javascript',body:mode==='compiler-timeout'?'self.onmessage=()=>{while(true){}};':`self.onmessage=()=>postMessage({ok:true,html:'<canvas></canvas>'});`}));
  let created=0,closed=0;page.on('worker',worker=>{created++;worker.on('close',()=>closed++);});
  await page.goto('/');await page.addScriptTag({content:bundle.code});
  const result=await page.evaluate(async({p,mode})=>{
    const api=window as unknown as {queryScriptArtworkTargets:typeof import('../../apps/editor/src/script-artwork').queryScriptArtworkTargets};
    const poses=[{frame:0,tick:0}],points=[{x:10,y:10},{x:-5,y:10}],controller=new AbortController();
    const watch=mode==='renderer-cancel'?setInterval(()=>{if(document.querySelector('iframe[title="Script artwork renderer"]'))controller.abort(new Error('cancel renderer query'));},10):undefined;
    try{
      const pending=api.queryScriptArtworkTargets(p,poses,points,{signal:controller.signal,timeoutMs:mode==='compiler-timeout'?100:5000});
      poses[0].frame=1;points[0].x=-50;p.layers[0].keys=[];
      return {result:await pending};
    }catch(error){return {error:String(error)};}finally{clearInterval(watch);}
  },{p,mode});
  if(mode==='success')expect(result).toMatchObject({result:{frame:0,tick:0,points:[{x:10,y:10},{x:-5,y:10}],targets:[{instanceId:'instance',symbolId:'button',name:'Button'},null]}});
  else expect(result.error).toContain(mode==='compiler-timeout'?'query timed out':'cancel renderer query');
  await expect(page.locator('iframe')).toHaveCount(0);await expect.poll(()=>closed).toBe(created);
  if(mode!=='success'){
    await page.unroute('**/assets/script-artwork-worker-*.js');
    const retry=await page.evaluate(async p=>{
      const api=window as unknown as {queryScriptArtworkTargets:typeof import('../../apps/editor/src/script-artwork').queryScriptArtworkTargets};
      return api.queryScriptArtworkTargets(p,[{frame:0,tick:0},{frame:1,tick:1}],[{x:10,y:10}]);
    },p);
    expect(retry).toMatchObject({frame:1,tick:1,targets:[null]});
    await expect(page.locator('iframe')).toHaveCount(0);await expect.poll(()=>closed).toBe(created);
  }
});

for(const fault of ['query','script','render'] as const)test(`script targeted pointer ${fault} guards stale images and atomic delivery`,async({page})=>{
  const project=newProject();project.width=40;project.height=40;
  const art:Vector={id:'art',kind:'rectangle',x:0,y:0,width:20,height:20,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};
  project.symbols=[{id:'button',name:'Button',width:20,height:20,shapes:[art],timeline:{duration:2,keys:[{frame:1,shapes:[art]}]},buttonStates:{up:0,over:0,down:0,hit:1}}];
  project.layers[0].keys=[{frame:0,shapes:[{...art,id:'instance',kind:'symbol',symbolId:'button'}]}];
  project.frameScripts=[{frame:0,source:(fault==='script'?'if(input.shiftKey === true) throw new Error("targeted failure"); ':'')+'state.n=((state.n as number)||0)+1; state.target=input.buttonTarget as any; state.tick=input.targetTick as number; timeline.stop();'}];
  await page.addInitScript(p=>{
    if(window===parent)localStorage.setItem('splash-recovery-v1',JSON.stringify({project:p,folder:null,manifest:null}));
    const original=HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob=function(callback,...args){
      if(window!==parent&&(parent as unknown as {targetFault?:boolean}).targetFault){callback(null);return;}
      original.call(this,callback,...args);
    };
  },project);
  await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  const recovery=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
  await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview saved scripts…',exact:true}).click();
  const d=page.getByRole('dialog',{name:'Preview saved scripts',exact:true}),image=d.getByAltText('Script preview artwork');
  await d.getByLabel('Render detached artwork').check();await d.getByRole('button',{name:'Prepare script preview',exact:true}).click();await expect(d.getByRole('status')).toHaveText('Ready. No scripts have run.');
  await d.getByLabel('Capture pointers on artwork').check();await d.getByLabel('Include button target for new pointers').check();
  const deliver=d.getByRole('button',{name:'Deliver next pointer and step',exact:true}),clear=d.getByRole('button',{name:'Clear queued pointers',exact:true});
  await image.click({position:{x:10,y:10}});await deliver.click();await expect(d.getByRole('status')).toHaveText('Completed 1 script tick.');
  const read=async()=>JSON.parse(await d.getByLabel('Script preview state').innerText());
  expect(await read()).toMatchObject({n:1,tick:0,target:{instanceId:'instance',symbolId:'button'}});
  await deliver.click();await expect(d.getByRole('status')).toContainText('Captured pointer target is stale');
  await expect(d.getByLabel('Queued pointer inputs')).toContainText('1 pointer');expect((await read()).n).toBe(1);
  await d.getByRole('button',{name:'Replay retained script history',exact:true}).click();await expect(d.getByRole('status')).toContainText('1 JSON inputs replayed.');
  await clear.click();await image.click({position:{x:35,y:35}});await deliver.click();await expect(d.getByRole('status')).toHaveText('Completed 1 script tick.');
  expect(await read()).toMatchObject({n:2,tick:1,target:null});await clear.click();
  await d.getByRole('button',{name:'Capture script checkpoint',exact:true}).click();
  await image.click({position:{x:10,y:10},modifiers:['Shift']});
  const state=await d.getByLabel('Script preview state').innerText(),url=await image.getAttribute('src');
  if(fault==='query')await page.route('**/assets/script-artwork-worker-*.js',route=>route.fulfill({contentType:'text/javascript',body:'self.onmessage=()=>{while(true){}};'}));
  if(fault==='render')await page.evaluate(()=>Object.assign(window,{targetFault:true}));
  if(fault==='query'){
    const workerPromise=page.waitForEvent('worker',w=>w.url().includes('script-artwork-worker-'));
    await deliver.click();const worker=await workerPromise,closed=worker.waitForEvent('close');
    await d.getByRole('button',{name:'Cancel script preview',exact:true}).click();await closed;
    await page.unroute('**/assets/script-artwork-worker-*.js');
  }else{
    await deliver.click();await expect(d.getByRole('status')).toContainText(fault==='script'?'targeted failure':'Artwork encoding failed');
  }
  await expect(deliver).toBeEnabled();await expect(d.getByLabel('Queued pointer inputs')).toContainText('2 pointer');
  await expect(d.getByLabel('Retained script JSON inputs')).toContainText('2 JSON inputs');await expect(d.getByLabel('Script preview state')).toHaveText(state);expect(await image.getAttribute('src')).toBe(url);
  await page.evaluate(()=>Object.assign(window,{targetFault:false}));
  if(fault!=='script'){await deliver.click();await expect(d.getByRole('status')).toHaveText('Completed 1 script tick.');expect((await read()).n).toBe(3);}
  await d.getByRole('button',{name:'Restore script checkpoint',exact:true}).click();await expect(d.getByLabel('Queued pointer inputs')).toContainText('0 pointer');
  await d.getByRole('button',{name:'Replay retained script history',exact:true}).click();await expect(d.getByRole('status')).toContainText('2 JSON inputs replayed.');expect((await read()).target).toBeNull();
  await d.getByRole('button',{name:'Close dialog',exact:true}).click();await expect(page.locator('iframe')).toHaveCount(0);expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(recovery);
});

for(const nested of [false,true])test(`script button lifetime ${nested} survives seeks and expires on sampled absence`,async({page})=>{
  const p=newProject();p.width=40;p.height=40;p.duration=4;
  const art:Vector={id:'art',kind:'rectangle',x:0,y:0,width:30,height:30,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};
  p.symbols=[{id:'button',name:'Button',width:30,height:30,shapes:[art],timeline:{duration:2,keys:[{frame:1,shapes:[art]}]},buttonStates:{up:0,over:0,down:0,hit:1}}];
  let root:Vector={...art,id:'instance',kind:'symbol',symbolId:'button'};
  if(nested){p.symbols.push({id:'parent',name:'Parent',width:30,height:30,shapes:[root],timeline:{duration:2,keys:[{frame:1,shapes:[art]}]},buttonStates:{up:0,over:0,down:0,hit:1}});root={...root,id:'parent-instance',symbolId:'parent'};}
  p.layers[0].keys=[{frame:0,shapes:[root]},{frame:2,shapes:[]},{frame:3,shapes:[root]}];
  const query=async(frames:number[])=>{
    await page.goto('about:blank');await page.setContent(exportPresentationHTML(p,frames.map((frame,tick)=>({frame,tick}))));
    await expect(page.locator('canvas').first()).toHaveAttribute('data-capture','ready');
    return page.locator('canvas').first().evaluate(element=>(element as HTMLCanvasElement&{splashButtonAt:(x:number,y:number)=>{lifetime:number;symbolId:string}|null}).splashButtonAt(10,10));
  };
  const initial=await query([0]);expect(initial?.symbolId).toBe('button');expect(initial!.lifetime).toBeGreaterThan(0);
  expect((await query([0,0]))?.lifetime).toBe(initial!.lifetime);
  expect((await query([0,3,0]))?.lifetime).toBe(initial!.lifetime);
  expect(await query([0,2])).toBeNull();
  const reentry=await query([0,2,3]);expect(reentry!.lifetime).toBeGreaterThan(initial!.lifetime);
  expect(await query([0,2,3])).toEqual(reentry);
});

for(const fault of ['none','script','render'] as const)test(`script button activation ${fault} commits press history atomically`,async({page})=>{
  const project=newProject();project.width=40;project.height=40;project.duration=3;
  const art:Vector={id:'art',kind:'rectangle',x:0,y:0,width:20,height:20,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};
  project.symbols=[{id:'button',name:'Button',width:20,height:20,shapes:[art],timeline:{duration:3,keys:[{frame:1,shapes:[{...art,fill:'#00ff00'}]},{frame:2,shapes:[art]}]},buttonStates:{up:0,over:0,down:1,hit:2}}];
  project.layers[0].keys=[{frame:0,shapes:[{...art,id:'instance',kind:'symbol',symbolId:'button'}]},{frame:1,shapes:[]},{frame:2,shapes:[{...art,id:'instance',kind:'symbol',symbolId:'button'}]}];
  project.frameScripts=[{frame:0,source:'if(input.buttonActivation){'+(fault==='script'?'if(input.shiftKey) throw new Error("activation failure");':'')+'state.activations=((state.activations as number)||0)+1;} timeline.stop();'}];
  await page.addInitScript(p=>{
    if(window===parent)localStorage.setItem('splash-recovery-v1',JSON.stringify({project:p,folder:null,manifest:null}));
    const original=HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob=function(callback,...args){if(window!==parent&&(parent as unknown as {activationFault?:boolean}).activationFault){callback(null);return;}original.call(this,callback,...args);};
  },project);
  await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  const recovery=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
  await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview saved scripts…',exact:true}).click();
  const d=page.getByRole('dialog',{name:'Preview saved scripts',exact:true}),image=d.getByAltText('Script preview artwork');
  await d.getByLabel('Render detached artwork').check();await d.getByRole('button',{name:'Prepare script preview',exact:true}).click();await expect(d.getByRole('status')).toHaveText('Ready. No scripts have run.');
  const pixel=()=>image.evaluate(async element=>{const img=element as HTMLImageElement;await img.decode();const c=document.createElement('canvas');c.width=c.height=40;const ctx=c.getContext('2d')!;ctx.drawImage(img,0,0);return Array.from(ctx.getImageData(10,10,1,1).data).slice(0,3);});
  expect(await pixel()).toEqual([255,0,0]);
  const enable=async()=>{await d.getByLabel('Capture pointers on artwork').check();await d.getByLabel('Include button target for new pointers').check();};await enable();
  const capture=async(type:string,x=10,shiftKey=false)=>d.getByRole('application',{name:'Script pointer target'}).evaluate((element,{type,x,shiftKey})=>{const rect=element.querySelector('img')!.getBoundingClientRect();element.dispatchEvent(new PointerEvent(type,{pointerId:7,button:0,clientX:rect.left+x,clientY:rect.top+10,bubbles:true,shiftKey}));},{type,x,shiftKey});
  const deliver=d.getByRole('button',{name:'Deliver next pointer and step',exact:true});
  await capture('pointerdown');await deliver.click();await expect(d.getByRole('status')).toHaveText('Completed 1 script tick.');await expect(d.getByLabel('Script button press')).toContainText('Pressed: Button');
  expect(await pixel()).toEqual([0,255,0]);
  await d.getByRole('button',{name:'Run 10 script ticks',exact:true}).click();await expect(d.getByRole('status')).toHaveText('Completed 10 script ticks.');expect(await pixel()).toEqual([0,255,0]);
  await d.getByRole('button',{name:'Capture script checkpoint',exact:true}).click();
  const oldState=await d.getByLabel('Script preview state').innerText(),oldImage=await image.getAttribute('src');
  await capture('pointerup',10,fault==='script');if(fault==='render')await page.evaluate(()=>Object.assign(window,{activationFault:true}));
  await deliver.click();
  if(fault!=='none'){
    await expect(d.getByRole('status')).toContainText(fault==='script'?'activation failure':'Artwork encoding failed');
    await expect(d.getByLabel('Script button press')).toContainText('Pressed: Button');await expect(d.getByLabel('Queued pointer inputs')).toContainText('1 pointer');
    await expect(d.getByLabel('Script preview state')).toHaveText(oldState);expect(await image.getAttribute('src')).toBe(oldImage);expect(await pixel()).toEqual([0,255,0]);
    await page.evaluate(()=>Object.assign(window,{activationFault:false}));
    if(fault==='script'){await d.getByRole('button',{name:'Clear queued pointers',exact:true}).click();await expect(d.getByLabel('Script button press')).toContainText('Pressed: Button');await capture('pointerup');}
    await deliver.click();
  }
  await expect(d.getByRole('status')).toHaveText('Completed 1 script tick.');await expect(d.getByLabel('Script button press')).toHaveText('No button press active.');await expect(d.getByLabel('Script preview state')).toContainText('"activations": 1');expect(await pixel()).toEqual([255,0,0]);
  await d.getByRole('button',{name:'Replay retained script history',exact:true}).click();await expect(d.getByRole('status')).toContainText('2 JSON inputs replayed.');expect(await pixel()).toEqual([255,0,0]);
  await d.getByRole('button',{name:'Restore script checkpoint',exact:true}).click();await expect(d.getByLabel('Script button press')).toContainText('Pressed: Button');expect(await pixel()).toEqual([0,255,0]);await enable();
  await capture('pointerup',35);await deliver.click();await expect(d.getByRole('status')).toHaveText('Completed 1 script tick.');await expect(d.getByLabel('Script button press')).toHaveText('No button press active.');await expect(d.getByLabel('Script preview state')).toHaveText('{}');expect(await pixel()).toEqual([255,0,0]);
  await d.getByRole('button',{name:'Restore script checkpoint',exact:true}).click();await d.getByRole('button',{name:'Cancel button press and step',exact:true}).click();await expect(d.getByRole('status')).toHaveText('Completed 1 script tick.');await expect(d.getByLabel('Script button press')).toHaveText('No button press active.');
  await d.getByRole('button',{name:'Replay retained script history',exact:true}).click();await expect(d.getByRole('status')).toContainText('2 JSON inputs replayed.');expect(await pixel()).toEqual([255,0,0]);
  if(fault==='none'){
    await d.getByRole('button',{name:'Restore script checkpoint',exact:true}).click();
    await d.getByLabel('Seek target frame').fill('2');await d.getByRole('button',{name:'Seek stopped and step',exact:true}).click();await expect(d.getByRole('status')).toHaveText('Completed 1 script tick.');
    await d.getByLabel('Seek target frame').fill('1');await d.getByRole('button',{name:'Seek stopped and step',exact:true}).click();await expect(d.getByRole('status')).toHaveText('Completed 1 script tick.');
    await enable();await capture('pointerup');await deliver.click();await expect(d.getByRole('status')).toHaveText('Completed 1 script tick.');
    await expect(d.getByLabel('Script button press')).toHaveText('No button press active.');await expect(d.getByLabel('Script preview state')).toHaveText('{}');expect(await pixel()).toEqual([255,0,0]);
    await d.getByRole('button',{name:'Replay retained script history',exact:true}).click();await expect(d.getByRole('status')).toContainText('2 JSON inputs replayed.');expect(await pixel()).toEqual([255,0,0]);
  }
  await d.getByRole('button',{name:'Reset script preview',exact:true}).click();await expect(d.getByLabel('Script button press')).toHaveText('No button press active.');
  await d.getByRole('button',{name:'Close dialog',exact:true}).click();await expect(page.locator('iframe')).toHaveCount(0);expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(recovery);
});

for(const nested of [false,true])test(`script visual button states ${nested} guard lifetimes and restart state clocks`,async({page})=>{
  const p=newProject();p.width=40;p.height=40;p.duration=3;
  const art:Vector={id:'art',kind:'rectangle',x:0,y:0,width:30,height:30,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};
  const green={...art,fill:'#00ff00'},blue={...art,fill:'#0000ff'};
  const movie:Vector={...art,id:'movie-instance',kind:'symbol',symbolId:'movie',symbolPlayback:{mode:'movie',firstFrame:0}};
  p.symbols=[{id:'movie',name:'Movie',width:30,height:30,shapes:[art],timeline:{duration:3,keys:[{frame:1,shapes:[green]},{frame:2,shapes:[blue]}]}},
    {id:'button',name:'Button',width:30,height:30,shapes:[art],timeline:{duration:4,keys:[{frame:1,shapes:[green]},{frame:2,shapes:[movie]},{frame:3,shapes:[art]}]},buttonStates:{up:0,over:1,down:2,hit:3}}];
  let root:Vector={...art,id:'instance',kind:'symbol',symbolId:'button'};
  if(nested){p.symbols.push({id:'parent',name:'Parent',width:30,height:30,shapes:[root],timeline:{duration:2,keys:[{frame:1,shapes:[art]}]},buttonStates:{up:0,over:0,down:0,hit:1}});root={...root,id:'parent-instance',symbolId:'parent'};}
  p.layers[0].keys=[{frame:0,shapes:[root]},{frame:1,shapes:[]},{frame:2,shapes:[root]}];
  type Pose=Parameters<typeof exportPresentationHTML>[1][number];
  const show=async(poses:Pose[])=>{
    await page.goto('about:blank');await page.setContent(exportPresentationHTML(p,poses));
    const canvas=page.locator('canvas').first();await expect(canvas).toHaveAttribute('data-capture','ready');
    return canvas.evaluate(element=>{const c=element as HTMLCanvasElement&{splashButtonAt:(x:number,y:number)=>{lifetime:number;instanceId:string;symbolId:string}|null};return {pixel:Array.from(c.getContext('2d')!.getImageData(10,10,1,1).data).slice(0,3),target:c.splashButtonAt(10,10)};});
  };
  const initial=await show([{frame:0,tick:0}]);
  const state={instanceId:initial.target!.instanceId,symbolId:initial.target!.symbolId,lifetime:initial.target!.lifetime,state:'down' as 'over'|'down'};
  expect((await show([{frame:0,tick:0,buttonState:{...state,state:'over'}}])).pixel).toEqual([255,0,0]);
  expect((await show([{frame:0,tick:0},{frame:0,tick:1,buttonState:{...state,state:'over'}}])).pixel).toEqual([0,255,0]);
  const poses:Pose[]=[{frame:0,tick:0}];
  for(const [index,pixel] of [[1,[255,0,0]],[2,[0,255,0]],[3,[0,0,255]]] as const){
    poses.push({frame:0,tick:index,buttonState:state});expect((await show(poses)).pixel).toEqual(pixel);
  }
  poses.push({frame:0,tick:4,buttonState:{...state,state:'over'}},{frame:0,tick:5,buttonState:state});
  expect((await show(poses)).pixel).toEqual([255,0,0]);
  expect((await show([...poses,{frame:0,tick:6}])).pixel).toEqual([255,0,0]);
  const reentry=await show([{frame:0,tick:0},{frame:1,tick:1},{frame:2,tick:2,buttonState:{...state,state:'over'}}]);
  expect(reentry.pixel).toEqual([255,0,0]);expect(reentry.target!.lifetime).not.toBe(state.lifetime);
  expect(await show(poses)).toEqual(await show(poses));
});

for(const fault of ['none','script','render'] as const)test(`script hover ${fault} delivers visual history atomically`,async({page})=>{
  const p=newProject();p.width=40;p.height=40;
  const art:Vector={id:'art',kind:'rectangle',x:0,y:0,width:20,height:20,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};
  p.symbols=[{id:'button',name:'Button',width:20,height:20,shapes:[art],timeline:{duration:4,keys:[{frame:1,shapes:[{...art,fill:'#00ff00'}]},{frame:2,shapes:[{...art,fill:'#0000ff'}]},{frame:3,shapes:[art]}]},buttonStates:{up:0,over:1,down:2,hit:3}}];
  p.layers[0].keys=[{frame:0,shapes:[{...art,id:'instance',kind:'symbol',symbolId:'button'}]}];
  p.frameScripts=[{frame:0,source:'if(input.shiftKey) throw new Error("hover failure"); timeline.stop();'}];
  await page.addInitScript(p=>{if(window===parent)localStorage.setItem('splash-recovery-v1',JSON.stringify({project:p,folder:null,manifest:null}));const original=HTMLCanvasElement.prototype.toBlob;HTMLCanvasElement.prototype.toBlob=function(callback,...args){if(window!==parent&&(parent as unknown as {hoverFault?:boolean}).hoverFault){callback(null);return;}original.call(this,callback,...args);};},p);
  await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview saved scripts…',exact:true}).click();
  const d=page.getByRole('dialog',{name:'Preview saved scripts',exact:true}),image=d.getByAltText('Script preview artwork');
  await d.getByLabel('Render detached artwork').check();await d.getByRole('button',{name:'Prepare script preview',exact:true}).click();await expect(d.getByRole('status')).toHaveText('Ready. No scripts have run.');
  const enable=async()=>{await d.getByLabel('Capture pointers on artwork').check();await d.getByLabel('Capture hover movement for new pointers').check();};
  const capture=async(type:string,x=10,shiftKey=false)=>d.getByRole('application',{name:'Script pointer target'}).evaluate((element,{type,x,shiftKey})=>{const r=element.querySelector('img')!.getBoundingClientRect();element.dispatchEvent(new PointerEvent(type,{pointerId:7,button:0,clientX:r.left+x,clientY:r.top+10,bubbles:true,shiftKey}));},{type,x,shiftKey});
  const pixel=()=>image.evaluate(async element=>{const img=element as HTMLImageElement;await img.decode();const c=document.createElement('canvas');c.width=c.height=40;const ctx=c.getContext('2d')!;ctx.drawImage(img,0,0);return Array.from(ctx.getImageData(10,10,1,1).data).slice(0,3);});
  const deliver=d.getByRole('button',{name:'Deliver next pointer and step',exact:true});
  const send=async(type:string,x=10)=>{await capture(type,x);await deliver.click();await expect(d.getByRole('status')).toHaveText('Completed 1 script tick.');};
  await d.getByLabel('Capture pointers on artwork').check();await capture('pointermove');await expect(d.getByLabel('Queued pointer inputs')).toContainText('0 pointer');
  await enable();await send('pointermove');expect(await pixel()).toEqual([0,255,0]);
  await send('pointerdown');expect(await pixel()).toEqual([0,0,255]);
  await d.getByRole('button',{name:'Capture script checkpoint',exact:true}).click();const previous=await image.getAttribute('src');
  await capture('pointerleave',35,fault==='script');if(fault==='render')await page.evaluate(()=>Object.assign(window,{hoverFault:true}));await deliver.click();
  if(fault!=='none'){
    await expect(d.getByRole('status')).toContainText(fault==='script'?'hover failure':'Artwork encoding failed');expect(await image.getAttribute('src')).toBe(previous);expect(await pixel()).toEqual([0,0,255]);await expect(d.getByLabel('Queued pointer inputs')).toContainText('1 pointer');
    await page.evaluate(()=>Object.assign(window,{hoverFault:false}));
    if(fault==='script'){await d.getByRole('button',{name:'Clear queued pointers',exact:true}).click();await capture('pointerleave',35);}
    await deliver.click();
  }
  await expect(d.getByRole('status')).toHaveText('Completed 1 script tick.');expect(await pixel()).toEqual([255,0,0]);await expect(d.getByLabel('Script button press')).toContainText('Pressed:');
  await send('pointermove');expect(await pixel()).toEqual([0,0,255]);await send('pointerup');expect(await pixel()).toEqual([0,255,0]);
  await d.getByRole('button',{name:'Replay retained script history',exact:true}).click();await expect(d.getByRole('status')).toContainText('Replay matched');expect(await pixel()).toEqual([0,255,0]);
  await d.getByRole('button',{name:'Restore script checkpoint',exact:true}).click();await expect(d.getByRole('status')).toContainText('restored');expect(await pixel()).toEqual([0,0,255]);await expect(d.getByLabel('Capture hover movement for new pointers')).not.toBeChecked();
  await enable();await send('pointercancel');expect(await pixel()).toEqual([255,0,0]);
  await d.getByRole('button',{name:'Reset script preview',exact:true}).click();await expect(d.getByLabel('Script button press')).toHaveText('No button press active.');
  await d.getByRole('button',{name:'Close dialog',exact:true}).click();await expect(page.locator('iframe')).toHaveCount(0);
});

for(const size of [1,254,255,600])test(`indexed GIF ${size} decodes pixels timing and transparency independently`,async({page})=>{
  const palette=new Uint8Array([0,0,0,255,0,0,0,0,255]),first=new Uint8Array(size).fill(1),second=new Uint8Array(size).fill(2);second[0]=0;
  const chunks:Uint8Array[]=[];
  const encoder=createIndexedGifChunkEncoder({width:size,height:1,palette,transparentIndex:0,frameCount:2},chunk=>{chunks.push(chunk);},4096,7);
  encoder.append({pixels:first,delayCentiseconds:7});first.fill(0);
  encoder.append({pixels:second,delayCentiseconds:13});second.fill(1);
  encoder.finish();const encoded=new Uint8Array(chunks.flatMap(chunk=>Array.from(chunk)));
  await page.goto('/');
  const decoded=await page.evaluate(async bytes=>{
    const Decoder=(globalThis as unknown as {ImageDecoder:new(options:{data:Uint8Array;type:string})=>{tracks:{ready:Promise<void>};decode:(options:{frameIndex:number})=>Promise<{image:VideoFrame}>;close:()=>void}}).ImageDecoder;
    const decoder=new Decoder({data:new Uint8Array(bytes),type:'image/gif'});await decoder.tracks.ready;
    try{
      const result=[];
      for(let i=0;i<2;i++){
        const {image}=await decoder.decode({frameIndex:i});
        try{const c=document.createElement('canvas');c.width=image.displayWidth;c.height=image.displayHeight;const ctx=c.getContext('2d')!;ctx.drawImage(image,0,0);result.push({width:c.width,height:c.height,duration:image.duration,pixels:Array.from(ctx.getImageData(0,0,c.width,1).data)});}finally{image.close();}
      }
      return result;
    }finally{decoder.close();}
  },Array.from(encoded));
  expect(decoded.map(f=>[f.width,f.height,f.duration])).toEqual([[size,1,70000],[size,1,130000]]);
  expect(decoded[0].pixels).toEqual(Array.from({length:size},()=>[255,0,0,255]).flat());
  expect(decoded[1].pixels).toEqual([[0,0,0,0],...Array.from({length:size-1},()=>[0,0,255,255])].flat());
});

for(const size of [1,600])test(`RGBA GIF ${size} decodes pixels timing and transparency independently`,async({page})=>{
  const first=new Uint8Array(size*4),second=new Uint8Array(size*4);
  for(let i=0;i<size;i++){first.set([255,0,0,255],i*4);second.set([0,0,255,128],i*4);}second[3]=0;
  const prepared=prepareRgbaGif({width:size,height:1,frames:[first,second],fps:24,startFrame:2,matte:[255,255,255],transparent:true});
  expect(prepared.quantized).toBe(false);const encoded=encodeIndexedGif(prepared.animation);
  await page.goto('/');
  const decoded=await page.evaluate(async bytes=>{
    const Decoder=(globalThis as unknown as {ImageDecoder:new(options:{data:Uint8Array;type:string})=>{tracks:{ready:Promise<void>};decode:(options:{frameIndex:number})=>Promise<{image:VideoFrame}>;close:()=>void}}).ImageDecoder;
    const decoder=new Decoder({data:new Uint8Array(bytes),type:'image/gif'});await decoder.tracks.ready;
    try{
      const result=[];
      for(let i=0;i<2;i++){
        const {image}=await decoder.decode({frameIndex:i});
        try{const c=document.createElement('canvas');c.width=image.displayWidth;c.height=image.displayHeight;const ctx=c.getContext('2d')!;ctx.drawImage(image,0,0);result.push({width:c.width,height:c.height,duration:image.duration,pixels:Array.from(ctx.getImageData(0,0,c.width,1).data)});}finally{image.close();}
      }
      return result;
    }finally{decoder.close();}
  },Array.from(encoded));
  expect(decoded.map(f=>[f.width,f.height,f.duration])).toEqual([[size,1,50000],[size,1,40000]]);
  expect(decoded[0].pixels).toEqual(Array.from({length:size},()=>[255,0,0,255]).flat());
  expect(decoded[1].pixels).toEqual([[0,0,0,0],...Array.from({length:size-1},()=>[127,127,255,255])].flat());
});

for(const mode of ['success','timeout','cancel','malformed'] as const)test(`GIF worker ${mode} cleans up and retries`,async({page})=>{
  const source=(await Promise.all(['gif','gif-rgba','gif-worker'].map(name=>fs.readFile(`packages/export-video/src/${name}.ts`,'utf8')))).map(s=>s.replace(/^import[^\n]+\n/gm,'')).join('\n').replace(/export /g,'');
  const worker=await transformWithEsbuild(source,'gif-worker-test.ts',{loader:'ts',target:'es2022',minify:true});
  const host=(await fs.readFile('packages/export-video/src/gif-async.ts','utf8')).replace(/^import[^\n]+\n/gm,'').replace(/export /g,'').replace("new URL('./gif-worker.ts',import.meta.url)","new URL('/gif-worker-test.js',location.href)")+'\nObject.assign(window,{encodeRgbaGifAsync});';
  const bundle=await transformWithEsbuild(host,'gif-host-test.ts',{loader:'ts',target:'es2022',minify:true});
  let fault=mode!=='success',created=0,closed=0;
  await page.route('**/gif-worker-test.js',route=>route.fulfill({contentType:'text/javascript',body:fault?(mode==='malformed'?'self.onmessage=()=>postMessage({ok:true,bytes:new Uint8Array(20),quantized:false});':'self.onmessage=()=>{while(true){}};'):worker.code}));
  page.on('worker',w=>{created++;w.on('close',()=>closed++);});await page.goto('/');await page.addScriptTag({content:bundle.code});
  const invoke=(attempt:string)=>page.evaluate(async mode=>{
    const api=window as unknown as {encodeRgbaGifAsync:typeof import('../../packages/export-video/src/gif-async').encodeRgbaGifAsync};
    const pixels=new Uint8Array([255,0,0,255]),input={width:1,height:1,frames:[pixels],fps:24,matte:[0,0,0] as const,transparent:false};
    const controller=new AbortController(),timer=mode==='cancel'?setTimeout(()=>controller.abort(new Error('cancel GIF job')),100):undefined;
    try{const pending=api.encodeRgbaGifAsync(input,{signal:controller.signal,timeoutMs:mode==='timeout'?100:5000});pixels.fill(0);input.width=2;const result=await pending;return {bytes:Array.from(result.bytes),quantized:result.quantized,inputLength:pixels.length};}
    catch(error){return {error:String(error)};}finally{clearTimeout(timer);}
  },attempt);
  const expected=Array.from(encodeIndexedGif(prepareRgbaGif({width:1,height:1,frames:[new Uint8Array([255,0,0,255])],fps:24,matte:[0,0,0],transparent:false}).animation));
  const result=await invoke(mode);
  if(mode==='success')expect(result).toEqual({bytes:expected,quantized:false,inputLength:4});
  else expect(result.error).toContain(mode==='timeout'?'timed out':mode==='cancel'?'cancel GIF job':'Invalid or oversized');
  await expect.poll(()=>closed).toBe(created);fault=false;
  expect(await invoke('success')).toEqual({bytes:expected,quantized:false,inputLength:4});await expect.poll(()=>closed).toBe(created);
});

for(const selected of [false,true])test(`GIF UI range ${selected} preserves nested clocks and history`,async({page})=>{
  const p=newProject();p.width=p.height=40;p.duration=8;p.fps=30;
  const art:Vector={id:'art',kind:'rectangle',x:0,y:0,width:20,height:20,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};
  p.symbols=[{id:'leaf',name:'Leaf',width:20,height:20,shapes:[art],timeline:{duration:3,keys:[{frame:1,shapes:[{...art,fill:'#00ff00'}]},{frame:2,shapes:[{...art,fill:'#0000ff'}]}]}}];
  p.layers[0].keys=[{frame:0,shapes:[{...art,id:'instance',kind:'symbol',symbolId:'leaf',symbolPlayback:{mode:'movie',firstFrame:0}}]}];p.frameScripts=[{frame:0,source:'throw new Error("inert");'}];
  await page.addInitScript(p=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project:p,folder:null,manifest:null})),p);
  await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  if(selected){const box=(await page.getByLabel('Timeline frames').boundingBox())!;await page.mouse.click(box.x+45,box.y+40);await page.keyboard.down('Shift');await page.mouse.click(box.x+117,box.y+40);await page.keyboard.up('Shift');}
  const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
  await openExportSettings(page);await expect(page.getByLabel('Compress GIF with LZW dictionary')).not.toBeChecked();await page.getByLabel('Compress GIF with LZW dictionary').check();if(selected){await page.getByLabel('Transparent GIF background (white matte edges)').check();await page.getByLabel('Loop GIF forever').check();await page.getByLabel('Dither reduced GIF colors').check();}
  const downloading=page.waitForEvent('download');await page.getByRole('button',{name:selected?'Export selected GIF range…':'Export GIF animation…',exact:true}).click();
  const download=await downloading,bytes=await fs.readFile((await download.path())!);
  expect(bytes.length).toBeLessThan(4000);
  const pixels=await page.evaluate(async({bytes,count})=>{
    const Decoder=(globalThis as unknown as {ImageDecoder:new(options:{data:Uint8Array;type:string})=>{tracks:{ready:Promise<void>;selectedTrack:{repetitionCount:number}};decode:(options:{frameIndex:number})=>Promise<{image:VideoFrame}>;close:()=>void}}).ImageDecoder;
    const decoder=new Decoder({data:new Uint8Array(bytes),type:'image/gif'});await decoder.tracks.ready;
    try{const result=[];for(let i=0;i<count;i++){const {image}=await decoder.decode({frameIndex:i});try{const c=document.createElement('canvas');c.width=c.height=40;const ctx=c.getContext('2d')!;ctx.drawImage(image,0,0);result.push({art:Array.from(ctx.getImageData(10,10,1,1).data),bg:Array.from(ctx.getImageData(30,30,1,1).data)});}finally{image.close();}}return {frames:result,loops:decoder.tracks.selectedTrack.repetitionCount===Infinity};}finally{decoder.close();}
  },{bytes:Array.from(bytes),count:selected?5:8});
  await expect(page.getByText(/Exported .* GIF frames.*exact palette.*dictionary compression/)).toBeVisible();
  const colors=[[255,0,0,255],[0,255,0,255],[0,0,255,255]];expect(pixels.loops).toBe(selected);pixels.frames.forEach((pixel,i)=>expect(pixel).toEqual({art:colors[(i+(selected?2:0))%3],bg:selected?[0,0,0,0]:[255,255,255,255]}));
  await expect(page.locator('iframe[title="GIF frame renderer"]')).toHaveCount(0);expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
});
test('GIF UI cancellation terminates busy encoding and allows retry',async({page})=>{
  const p=newProject();p.width=p.height=10;p.duration=2;
  await page.addInitScript(p=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project:p,folder:null,manifest:null})),p);
  let entered=false;await page.route('**/assets/gif-stream-worker-*.js',route=>{entered=true;return route.fulfill({contentType:'text/javascript',body:'self.onmessage=()=>{while(true){}};'});});
  await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  const start=async()=>{await openExportSettings(page);await page.getByRole('button',{name:'Export GIF animation…',exact:true}).click();};
  await start();await expect.poll(()=>entered).toBe(true);await page.getByRole('button',{name:'Cancel GIF export',exact:true}).click();await expect(page.getByText('GIF export cancelled',{exact:true})).toBeVisible();
  await expect(page.locator('iframe[title="GIF frame renderer"]')).toHaveCount(0);await page.unroute('**/assets/gif-stream-worker-*.js');const downloading=page.waitForEvent('download');await start();await downloading;
});

test('GIF UI worker failure retains history and allows retry',async({page})=>{
  const p=newProject();p.width=p.height=10;p.duration=2;
  await page.addInitScript(p=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project:p,folder:null,manifest:null})),p);
  let entered=false;await page.route('**/assets/gif-stream-worker-*.js',route=>{entered=true;return route.fulfill({contentType:'text/javascript',body:'self.onmessage=()=>postMessage({ok:false,error:"injected GIF failure"});'});});
  await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  const start=async()=>{await openExportSettings(page);await page.getByRole('button',{name:'Export GIF animation…',exact:true}).click();};
  await start();await expect.poll(()=>entered).toBe(true);await expect(page.getByRole('alert')).toContainText('injected GIF failure');await page.getByRole('button',{name:'Dismiss',exact:true}).click();
  await expect(page.locator('iframe[title="GIF frame renderer"]')).toHaveCount(0);await page.unroute('**/assets/gif-stream-worker-*.js');const downloading=page.waitForEvent('download');await start();await downloading;
});

for(const mode of ['success','cancel'] as const)test(`GIF owned worker ${mode} cleans up and retries`,async({page})=>{
  const source=(await Promise.all(['gif','gif-rgba','gif-worker'].map(name=>fs.readFile(`packages/export-video/src/${name}.ts`,'utf8')))).map(s=>s.replace(/^import[^\n]+\n/gm,'')).join('\n').replace(/export /g,'');
  const worker=await transformWithEsbuild(source,'gif-worker-test.ts',{loader:'ts',target:'es2022',minify:true});
  const host=(await fs.readFile('packages/export-video/src/gif-async.ts','utf8')).replace(/^import[^\n]+\n/gm,'').replace(/export /g,'').replace("new URL('./gif-worker.ts',import.meta.url)","new URL('/gif-worker-test.js',location.href)")+'\nObject.assign(window,{encodeRgbaGifAsync});';
  const bundle=await transformWithEsbuild(host,'gif-host-test.ts',{loader:'ts',target:'es2022',minify:true});
  let fault=mode!=='success',created=0,closed=0;
  await page.route('**/gif-worker-test.js',route=>route.fulfill({contentType:'text/javascript',body:fault?'self.onmessage=()=>{while(true){}};':worker.code}));
  page.on('worker',w=>{created++;w.on('close',()=>closed++);});await page.goto('/');await page.addScriptTag({content:bundle.code});
  const invoke=(attempt:string)=>page.evaluate(async mode=>{
    const api=window as unknown as {encodeRgbaGifAsync:typeof import('../../packages/export-video/src/gif-async').encodeRgbaGifAsync};
    const pixels=new Uint8Array([255,0,0,255]),input={width:1,height:1,frames:[pixels],fps:24,matte:[0,0,0] as const,transparent:false};
    const controller=new AbortController(),timer=mode==='cancel'?setTimeout(()=>controller.abort(new Error('cancel GIF job')),100):undefined;
    try{const pending=api.encodeRgbaGifAsync(input,{signal:controller.signal,timeoutMs:5000,transferFrames:true});const detached=pixels.byteLength===0;input.width=2;const result=await pending;return {bytes:Array.from(result.bytes),quantized:result.quantized,inputLength:pixels.length,detached};}
    catch(error){return {error:String(error),inputLength:pixels.length};}finally{clearTimeout(timer);}
  },attempt);
  const expected=Array.from(encodeIndexedGif(prepareRgbaGif({width:1,height:1,frames:[new Uint8Array([255,0,0,255])],fps:24,matte:[0,0,0],transparent:false}).animation));
  const result=await invoke(mode);
  if(mode==='success')expect(result).toEqual({bytes:expected,quantized:false,inputLength:0,detached:true});
  else {expect(result.error).toContain('cancel GIF job');expect(result.inputLength).toBe(0);}
  await expect.poll(()=>closed).toBe(created);fault=false;
  expect(await invoke('success')).toEqual({bytes:expected,quantized:false,inputLength:0,detached:true});await expect.poll(()=>closed).toBe(created);
});

test('two-pass GIF worker acknowledges each frame and publishes only completed output',async({page})=>{
  const source=(await Promise.all(['gif','gif-rgba','gif-stream','gif-stream-worker'].map(name=>fs.readFile(`packages/export-video/src/${name}.ts`,'utf8')))).map(s=>s.replace(/^import[^\n]+\n/gm,'')).join('\n').replace(/export /g,'');
  const bundle=await transformWithEsbuild(source,'gif-stream-test.ts',{loader:'ts',target:'es2022',minify:true});
  await page.route('**/gif-stream-test.js',route=>route.fulfill({contentType:'text/javascript',body:bundle.code}));await page.goto('/');
  const result=await page.evaluate(async()=>{
    const worker=new Worker('/gif-stream-test.js'),responses:unknown[]=[];
    const send=(request:unknown,transfer:Transferable[]=[])=>new Promise<Record<string,unknown>>((resolve,reject)=>{
      const timer=setTimeout(()=>reject(new Error('stream test timeout')),5000);
      worker.onmessage=e=>{clearTimeout(timer);resolve(e.data);};worker.onerror=()=>{clearTimeout(timer);reject(new Error('worker failed'));};
      worker.postMessage(request,transfer);
    });
    try{
      responses.push(await send({seq:0,kind:'init',settings:{width:1,height:1,frameCount:2,fps:24,matte:[255,255,255],transparent:true},maxBytes:4096,maxIndexedBytes:2}));
      for(const [seq,kind,color] of [[1,'analyze',255],[2,'analyze',0],[4,'index',255],[5,'index',0]] as const){
        if(seq===4)responses.push(await send({seq:3,kind:'seal'}));
        const frame=new Uint8Array([color,0,255,255]),pending=send({seq,kind,frame},[frame.buffer]);
        if(frame.byteLength!==0)throw new Error('frame not transferred');responses.push(await pending);
      }
      const final=await send({seq:6,kind:'finish'});
      return {responses,bytes:Array.from(final.bytes as Uint8Array),phase:final.phase};
    }finally{worker.terminate();}
  });
  expect(result.responses).toEqual(Array.from({length:6},(_,seq)=>({ok:true,seq,phase:seq<3?'analyze':'index',accepted:seq<3?seq:seq-3})));
  const frames=[new Uint8Array([255,0,255,255]),new Uint8Array([0,0,255,255])];
  expect(result.bytes).toEqual(Array.from(encodeIndexedGif(prepareRgbaGif({width:1,height:1,frames,fps:24,matte:[255,255,255],transparent:true}).animation)));
  expect(result.phase).toBe('done');
});

for(const mode of ['success','timeout','cancel'] as const)test(`GIF stream host ${mode} cleans workers`,async({page})=>{
  const source=(await Promise.all(['gif','gif-rgba','gif-stream','gif-stream-worker'].map(name=>fs.readFile(`packages/export-video/src/${name}.ts`,'utf8')))).map(s=>s.replace(/^import[^\n]+\n/gm,'')).join('\n').replace(/export /g,'');
  const worker=await transformWithEsbuild(source,'stream-worker.ts',{loader:'ts',target:'es2022',minify:true});
  const host=(await fs.readFile('packages/export-video/src/gif-stream-async.ts','utf8')).replace(/^import[^\n]+\n/gm,'').replace(/export /g,'').replace("new URL('./gif-stream-worker.ts',import.meta.url)","new URL('/gif-stream-test.js',location.href)")+'\nObject.assign(window,{openGifStream});';
  const bundle=await transformWithEsbuild(host,'stream-host.ts',{loader:'ts',target:'es2022',minify:true});
  await page.route('**/gif-stream-test.js',route=>route.fulfill({contentType:'text/javascript',body:mode==='success'?worker.code:'self.onmessage=()=>{while(true){}};'}));
  let created=0,closed=0;page.on('worker',w=>{created++;w.on('close',()=>closed++);});await page.goto('/');await page.addScriptTag({content:bundle.code});
  const result=await page.evaluate(async mode=>{
    const api=window as unknown as {openGifStream:typeof import('../../packages/export-video/src/gif-stream-async').openGifStream};
    const controller=new AbortController(),timer=mode==='cancel'?setTimeout(()=>controller.abort(new Error('cancel stream')),100):undefined;
    let stream:Awaited<ReturnType<typeof api.openGifStream>>|undefined;
    try{
      stream=await api.openGifStream({width:1,height:1,frameCount:1,fps:24,matte:[0,0,0],transparent:false},{signal:controller.signal,timeoutMs:mode==='timeout'?100:5000});
      const frame=new Uint8Array([255,0,0,255]);await stream.analyze(frame,true);if(frame.byteLength!==0)throw new Error('not transferred');
      await stream.seal();await stream.index(new Uint8Array([255,0,0,255]),true);
      return {bytes:Array.from((await stream.finish()).bytes)};
    }catch(error){return {error:String(error)};}finally{clearTimeout(timer);stream?.dispose();}
  },mode);
  if(mode==='success')expect(result.bytes).toEqual(Array.from(encodeIndexedGif(prepareRgbaGif({width:1,height:1,frames:[new Uint8Array([255,0,0,255])],fps:24,matte:[0,0,0],transparent:false}).animation)));
  else expect(result.error).toContain(mode==='timeout'?'timed out':'cancel stream');
  await expect.poll(()=>closed).toBe(created);
});

test('GIF UI second-pass failure publishes no download and cleans renderers before retry',async({page})=>{
  const p=newProject();p.width=p.height=10;p.duration=2;
  await page.addInitScript(p=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project:p,folder:null,manifest:null})),p);
  await page.route('**/assets/gif-stream-worker-*.js',async route=>{
    const response=await route.fetch(),body=await response.text();
    await route.fulfill({response,body:body+';const handle=self.onmessage;self.onmessage=e=>{if(e.data.kind==="index"){self.onmessage=null;postMessage({ok:false,error:"injected second pass failure"});}else handle(e);};'});
  });
  let downloads=0;page.on('download',()=>downloads++);
  await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
  const start=async()=>{await openExportSettings(page);await page.getByRole('button',{name:'Export GIF animation\u2026',exact:true}).click();};
  await start();await expect(page.getByRole('alert')).toContainText('injected second pass failure');
  await expect(page.locator('iframe[title="GIF frame renderer"]')).toHaveCount(0);expect(downloads).toBe(0);
  expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
  await page.getByRole('button',{name:'Dismiss',exact:true}).click();await page.unroute('**/assets/gif-stream-worker-*.js');
  const downloaded=page.waitForEvent('download');await start();await downloaded;expect(downloads).toBe(1);
});

test('GIF UI rejects changed second-pass pixels and allows a clean retry',async({page})=>{
  const p=newProject();p.width=p.height=10;p.duration=2;
  await page.addInitScript(p=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project:p,folder:null,manifest:null})),p);
  await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  await page.evaluate(()=>{
    let renders=0;
    const original=Element.prototype.append;
    Element.prototype.append=function(...nodes){
      for(const node of nodes)if(node instanceof HTMLIFrameElement&&node.title==='GIF frame renderer'&&++renders===2){
        node.addEventListener('load',()=>{
          const ctx=node.contentDocument!.querySelector('canvas')!.getContext('2d')!,read=ctx.getImageData.bind(ctx);
          ctx.getImageData=((...args:Parameters<typeof read>)=>{const result=read(...args);result.data[0]^=1;return result;}) as typeof ctx.getImageData;
        },{once:true});
      }
      original.apply(this,nodes);
    };
  });
  let downloads=0;page.on('download',()=>downloads++);
  const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
  const start=async()=>{await openExportSettings(page);await page.getByRole('button',{name:'Export GIF animation\u2026',exact:true}).click();};
  await start();await expect(page.getByRole('alert')).toContainText('changed between rendering passes');
  expect(downloads).toBe(0);await expect(page.locator('iframe[title="GIF frame renderer"]')).toHaveCount(0);
  expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
  await page.getByRole('button',{name:'Dismiss',exact:true}).click();const download=page.waitForEvent('download');await start();await download;
});

test('GIF UI cancels pending digest verification and retries',async({page})=>{
  const p=newProject();p.width=p.height=10;p.duration=2;
  await page.addInitScript(p=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project:p,folder:null,manifest:null})),p);
  await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  await page.evaluate(()=>{
    const digest=crypto.subtle.digest.bind(crypto.subtle);let first=true;
    crypto.subtle.digest=((...args:Parameters<typeof digest>)=>{if(first){first=false;document.body.dataset.gifDigest='pending';return new Promise<ArrayBuffer>(()=>{});}return digest(...args);}) as typeof digest;
  });
  const start=async()=>{await openExportSettings(page);await page.getByRole('button',{name:'Export GIF animation\u2026',exact:true}).click();};
  await start();await expect(page.locator('body')).toHaveAttribute('data-gif-digest','pending');
  await page.getByRole('button',{name:'Cancel GIF export',exact:true}).click();await expect(page.getByText('GIF export cancelled',{exact:true})).toBeVisible();
  await expect(page.locator('iframe[title="GIF frame renderer"]')).toHaveCount(0);
  const download=page.waitForEvent('download');await start();await download;
});

test('GIF chunk worker waits for acknowledgments before completing output',async({page})=>{
  const source=(await Promise.all(['gif','gif-rgba','gif-stream','gif-chunk-stream','gif-chunk-worker'].map(name=>fs.readFile(`packages/export-video/src/${name}.ts`,'utf8')))).map(s=>s.replace(/^import[^\n]+\n/gm,'')).join('\n').replace(/export /g,'');
  const bundle=await transformWithEsbuild(source,'gif-chunk-test.ts',{loader:'ts',target:'es2022',minify:true});
  await page.route('**/gif-chunk-test.js',route=>route.fulfill({contentType:'text/javascript',body:bundle.code}));await page.goto('/');
  const result=await page.evaluate(async()=>{
    const worker=new Worker('/gif-chunk-test.js'),chunks:number[][]=[];let received=0;
    const send=(request:unknown)=>new Promise<{kind:string;seq:number;chunkId:number;bytes?:Uint8Array;phase:string;ok:boolean}>((resolve,reject)=>{
      const timer=setTimeout(()=>reject(new Error('chunk worker timeout')),5000);
      worker.onmessage=e=>{received++;clearTimeout(timer);resolve(e.data);};worker.postMessage(request);
    });
    try{
      const frame=new Uint8Array(60000*4).fill(255);
      await send({seq:0,kind:'init',settings:{width:60000,height:1,frameCount:1,fps:24,matte:[0,0,0],transparent:false},maxBytes:200000,maxIndexedBytes:60000});
      await send({seq:1,kind:'analyze',frame});await send({seq:2,kind:'seal'});
      for(const request of [{seq:3,kind:'index',frame},{seq:4,kind:'finish'}]){
        let response=await send(request);
        while(response.kind==='chunk'){
          chunks.push(Array.from(response.bytes!));const before=received;await new Promise(resolve=>setTimeout(resolve,25));
          if(received!==before)throw new Error('chunk sent without acknowledgment');
          response=await send({kind:'ack-chunk',seq:response.seq,chunkId:response.chunkId});
        }
        if(!response.ok||response.phase!==(request.kind==='finish'?'done':'index'))throw new Error('invalid completion');
      }
      return chunks;
    }finally{worker.terminate();}
  });
  expect(result.length).toBeGreaterThan(1);expect(result.every(c=>c.length<=65536)).toBe(true);
  const expected=encodeIndexedGif(prepareRgbaGif({width:60000,height:1,frames:[new Uint8Array(60000*4).fill(255)],fps:24,matte:[0,0,0],transparent:false}).animation);
  expect(result.flat()).toEqual(Array.from(expected));
});

for(const mode of ['success','failure','cancel'] as const)test(`GIF chunk host ${mode} handles destination lifecycle`,async({page})=>{
  const source=(await Promise.all(['gif','gif-rgba','gif-stream','gif-chunk-stream','gif-chunk-worker'].map(name=>fs.readFile(`packages/export-video/src/${name}.ts`,'utf8')))).map(s=>s.replace(/^import[^\n]+\n/gm,'')).join('\n').replace(/export /g,'');
  const worker=await transformWithEsbuild(source,'chunk-worker.ts',{loader:'ts',target:'es2022',minify:true});
  const host=(await fs.readFile('packages/export-video/src/gif-chunk-async.ts','utf8')).replace(/^import[^\n]+\n/gm,'').replace(/export /g,'').replace("new URL('./gif-chunk-worker.ts',import.meta.url)","new URL('/gif-chunk-test.js',location.href)")+'\nObject.assign(window,{openGifChunkStream});';
  const bundle=await transformWithEsbuild(host,'chunk-host.ts',{loader:'ts',target:'es2022',minify:true});
  await page.route('**/gif-chunk-test.js',route=>route.fulfill({contentType:'text/javascript',body:worker.code}));
  let created=0,closed=0;page.on('worker',w=>{created++;w.on('close',()=>closed++);});await page.goto('/');await page.addScriptTag({content:bundle.code});
  const result=await page.evaluate(async mode=>{
    const api=window as unknown as {openGifChunkStream:typeof import('../../packages/export-video/src/gif-chunk-async').openGifChunkStream};
    const controller=new AbortController(),chunks:Uint8Array[]=[];let aborted=0,stream:Awaited<ReturnType<typeof api.openGifChunkStream>>|undefined;
    const sink={write:async(chunk:Uint8Array)=>{
      chunks.push(chunk);await new Promise(resolve=>setTimeout(resolve,10));
      if(mode==='failure')throw new Error('destination failed');
      if(mode==='cancel')controller.abort(new Error('cancel destination'));
    },abort:()=>{aborted++;chunks.length=0;}};
    try{
      stream=await api.openGifChunkStream({width:1,height:1,frameCount:1,fps:24,matte:[0,0,0],transparent:false},sink,{signal:controller.signal});
      await stream.analyze(new Uint8Array([255,0,0,255]),true);await stream.seal();await stream.index(new Uint8Array([255,0,0,255]),true);
      const receipt=await stream.finish();return {receipt,bytes:chunks.flatMap(c=>Array.from(c)),aborted};
    }catch(error){await stream?.dispose();return {error:String(error),aborted,remaining:chunks.length};}
    finally{await stream?.dispose();}
  },mode);
  if(mode==='success'){
    const expected=encodeIndexedGif(prepareRgbaGif({width:1,height:1,frames:[new Uint8Array([255,0,0,255])],fps:24,matte:[0,0,0],transparent:false}).animation);
    expect(result.bytes).toEqual(Array.from(expected));expect(result.receipt).toEqual({bytesWritten:expected.length,quantized:false});expect(result.aborted).toBe(0);
  }else{expect(result.error).toContain(mode==='failure'?'destination failed':'cancel destination');expect(result.aborted).toBe(1);expect(result.remaining).toBe(0);}
  await expect.poll(()=>closed).toBe(created);
});

for(const commit of [false,true])test(`GIF writable destination commit ${commit} uses real transactional browser files`,async({page})=>{
  const entry=await fs.readFile('packages/export-video/src/gif-destination.ts','utf8');expect(entry).toContain("createMediaWritableDestination as createGifWritableDestination");
  const source=(await fs.readFile('packages/export-video/src/media-destination.ts','utf8')).replace(/export /g,'')+'\nconst createGifWritableDestination=createMediaWritableDestination;Object.assign(window,{createGifWritableDestination});';
  const bundle=await transformWithEsbuild(source,'gif-destination-test.ts',{loader:'ts',target:'es2022',minify:true});
  await page.goto('/');await page.addScriptTag({content:bundle.code});
  const expected=encodeIndexedGif(prepareRgbaGif({width:1,height:1,frames:[new Uint8Array([255,0,0,255])],fps:24,matte:[0,0,0],transparent:false}).animation);
  const result=await page.evaluate(async({commit,bytes})=>{
    const api=window as unknown as {createGifWritableDestination:typeof import('../../packages/export-video/src/gif-destination').createGifWritableDestination};
    const directory=await navigator.storage.getDirectory(),name='gif-destination-'+crypto.randomUUID()+'.gif';
    try{
      const file=await directory.getFileHandle(name,{create:true}),initial=await file.createWritable();await initial.write('original');await initial.close();
      const writable=await file.createWritable(),sink=api.createGifWritableDestination(writable),signal=new AbortController().signal;
      await sink.write(new Uint8Array(bytes.slice(0,100)),signal);await sink.write(new Uint8Array(bytes.slice(100)),signal);
      const before=await (await file.getFile()).text();
      if(commit)await sink.commit({bytesWritten:bytes.length},signal);else await sink.abort(new Error('cancel export'));
      return {before,after:Array.from(new Uint8Array(await (await file.getFile()).arrayBuffer())),locked:writable.locked};
    }finally{await directory.removeEntry(name);}
  },{commit,bytes:Array.from(expected)});
  expect(result.before).toBe('original');expect(result.locked).toBe(false);
  expect(result.after).toEqual(commit?Array.from(expected):Array.from(new TextEncoder().encode('original')));
});

for(const mode of ['success','write-failure','cancel','close-failure'] as const)test(`GIF save UI ${mode} preserves transactional files`,async({page})=>{
  const p=newProject();p.width=p.height=10;p.duration=2;
  await page.addInitScript(({p,mode})=>{
    localStorage.setItem('splash-recovery-v1',JSON.stringify({project:p,folder:null,manifest:null}));
    const state={name:'gif-save-'+crypto.randomUUID(),writing:false,closes:0,aborts:0};
    Object.assign(window,{gifFileTest:state,showSaveFilePicker:async()=>{
      const root=await navigator.storage.getDirectory(),file=await root.getFileHandle(state.name,{create:true});
      const initial=await file.createWritable();await initial.write('original');await initial.close();
      return {createWritable:async()=>{
        const raw=await file.createWritable(),writer=raw.getWriter();
        return {getWriter:()=>({
          write:async(chunk:Uint8Array)=>{state.writing=true;if(mode==='write-failure')throw new Error('injected write failure');if(mode==='cancel')await new Promise<void>(()=>{});await writer.write(chunk);},
          close:async()=>{state.closes++;if(mode==='close-failure')throw new Error('injected close failure');await writer.close();},
          abort:async(reason:unknown)=>{state.aborts++;await writer.abort(reason);},releaseLock:()=>writer.releaseLock(),
        })};
      }};
    }});
  },{p,mode});
  await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  await openExportSettings(page);await page.getByLabel('Compress GIF with LZW dictionary').check();await page.getByRole('button',{name:'Save GIF animation to file...',exact:true}).click();
  if(mode==='cancel'){
    await expect.poll(()=>page.evaluate(()=>(window as unknown as {gifFileTest:{writing:boolean}}).gifFileTest.writing)).toBe(true);
    await page.getByRole('button',{name:'Cancel GIF export',exact:true}).click();await expect(page.getByText('GIF export cancelled',{exact:true})).toBeVisible();
  }else if(mode==='success')await expect(page.getByText(/Saved 2 GIF frames/)).toBeVisible();
  else await expect(page.getByRole('alert')).toContainText(mode==='write-failure'?'injected write failure':'injected close failure');
  await expect(page.locator('iframe[title="GIF frame renderer"]')).toHaveCount(0);
  const result=await page.evaluate(async()=>{
    const state=(window as unknown as {gifFileTest:{name:string;aborts:number;closes:number}}).gifFileTest,root=await navigator.storage.getDirectory();
    const file=await (await root.getFileHandle(state.name)).getFile(),bytes=Array.from(new Uint8Array(await file.arrayBuffer()));await root.removeEntry(state.name);return {...state,bytes};
  });
  if(mode==='success'){expect(result.bytes.length).toBeLessThan(950);expect(new TextDecoder().decode(new Uint8Array(result.bytes.slice(0,6)))).toBe('GIF89a');expect(result.closes).toBe(1);expect(result.aborts).toBe(0);}
  else{expect(result.bytes).toEqual(Array.from(new TextEncoder().encode('original')));expect(result.aborts).toBe(1);}
});

test('ordered GIF dithering decodes a spatially balanced reduced palette',async({page})=>{
  const rich=new Uint8Array(320*4),gray=new Uint8Array(320*4);
  for(let i=0;i<320;i++){rich.set([i%256,Math.floor(i/256),127,255],i*4);gray.set([127,127,127,255],i*4);}
  const prepared=prepareRgbaGif({width:20,height:16,frames:[rich,gray],fps:24,matte:[255,255,255],transparent:false,dither:'ordered'});
  expect(prepared.quantized).toBe(true);await page.goto('/');
  const pixels=await page.evaluate(async bytes=>{
    const Decoder=(globalThis as unknown as {ImageDecoder:new(options:{data:Uint8Array;type:string})=>{tracks:{ready:Promise<void>};decode:(options:{frameIndex:number})=>Promise<{image:VideoFrame}>;close:()=>void}}).ImageDecoder;
    const decoder=new Decoder({data:new Uint8Array(bytes),type:'image/gif'});await decoder.tracks.ready;
    try{const {image}=await decoder.decode({frameIndex:1});try{
      const c=document.createElement('canvas');c.width=20;c.height=16;const ctx=c.getContext('2d')!;ctx.drawImage(image,0,0);return Array.from(ctx.getImageData(0,0,20,16).data);
    }finally{image.close();}}finally{decoder.close();}
  },Array.from(encodeIndexedGif(prepared.animation)));
  let total=0;for(let i=0;i<320;i++){const [r,g,b,a]=pixels.slice(i*4,i*4+4);expect([102,153]).toContain(r);expect(g).toBe(r);expect(b).toBe(r);expect(a).toBe(255);total+=r;}
  expect(total/320).toBe(127.5);
  expect(pixels.slice(0,16)).toEqual([102,102,102,255,153,153,153,255,102,102,102,255,153,153,153,255]);
});

for(const save of [false,true])for(const dither of [false,true])test(`GIF production dithering save ${save} ordered ${dither}`,async({page})=>{
  const p=newProject();p.width=20;p.height=16;p.duration=2;p.layers[0].drawingMode='object';
  const shape:Vector={id:'gray',kind:'rectangle',x:0,y:0,width:20,height:16,rotation:0,fill:'#7f7f7f',stroke:'#000000',strokeWidth:0,points:[]};
  p.layers[0].keys=[{frame:0,shapes:Array.from({length:320},(_,i)=>({...shape,id:'color-'+i,x:i%20,y:Math.floor(i/20),width:1,height:1,fill:'#'+[i%256,Math.floor(i/256),127].map(c=>c.toString(16).padStart(2,'0')).join('')}))},{frame:1,shapes:[shape]}];
  p.frameScripts=[{frame:0,source:'throw new Error("must remain inert");'}];
  await page.addInitScript(({p,save})=>{
    localStorage.setItem('splash-recovery-v1',JSON.stringify({project:p,folder:null,manifest:null}));
    if(save){const name='gif-dither-'+crypto.randomUUID();Object.assign(window,{gifDitherFile:name,showSaveFilePicker:async()=>{const root=await navigator.storage.getDirectory();return root.getFileHandle(name,{create:true});}});}
  },{p,save});
  await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
  await openExportSettings(page);const option=page.getByLabel('Dither reduced GIF colors');await expect(option).not.toBeChecked();if(dither)await option.check();
  let bytes:number[];
  if(save){await page.getByRole('button',{name:'Save GIF animation to file...',exact:true}).click();await expect(page.getByText(/Saved 2 GIF frames/)).toBeVisible();
    bytes=await page.evaluate(async()=>{const name=(window as unknown as {gifDitherFile:string}).gifDitherFile,root=await navigator.storage.getDirectory(),file=await (await root.getFileHandle(name)).getFile();const bytes=Array.from(new Uint8Array(await file.arrayBuffer()));await root.removeEntry(name);return bytes;});
  }else{const downloading=page.waitForEvent('download');await page.getByRole('button',{name:'Export GIF animation\u2026',exact:true}).click();const download=await downloading;bytes=Array.from(await fs.readFile((await download.path())!));}
  await expect(page.getByText(new RegExp((save?'Saved':'Exported')+' 2 GIF frames.*reduced color palette'+(dither?' with ordered dithering':'')))).toBeVisible();
  const pixels=await page.evaluate(async bytes=>{
    const Decoder=(globalThis as unknown as {ImageDecoder:new(options:{data:Uint8Array;type:string})=>{tracks:{ready:Promise<void>};decode:(options:{frameIndex:number})=>Promise<{image:VideoFrame}>;close:()=>void}}).ImageDecoder;
    const decoder=new Decoder({data:new Uint8Array(bytes),type:'image/gif'});await decoder.tracks.ready;
    try{const {image}=await decoder.decode({frameIndex:1});try{const c=document.createElement('canvas');c.width=20;c.height=16;const ctx=c.getContext('2d')!;ctx.drawImage(image,0,0);return Array.from(ctx.getImageData(0,0,4,1).data);}finally{image.close();}}finally{decoder.close();}
  },bytes);
  expect(pixels).toEqual((dither?[102,153,102,153]:[102,102,102,102]).flatMap(c=>[c,c,c,255]));
  expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);await expect(page.locator('iframe[title="GIF frame renderer"]')).toHaveCount(0);
});

test('PCM timeline mixing matches offline Web Audio gains and sample offsets',async({page})=>{
  const sources=[{at:0,gain:0.5,samples:Array.from({length:256},(_,i)=>i%2?0.5:-0.5)},{at:128,gain:0.25,samples:new Array(256).fill(0.5)}];
  const mixed=mixTimelinePcm(sources.map(s=>({startFrame:s.at,gain:s.gain,sampleRate:8000,channels:[new Float32Array(s.samples)]})),{startFrame:0,endFrame:512,fps:8000,sampleRate:8000,channelCount:1});
  await page.goto('/');const actual=await page.evaluate(async sources=>{
    const context=new OfflineAudioContext(1,512,8000);
    for(const s of sources){const buffer=context.createBuffer(1,s.samples.length,8000);buffer.copyToChannel(new Float32Array(s.samples),0);
      const source=context.createBufferSource(),gain=context.createGain();source.buffer=buffer;gain.gain.value=s.gain;source.connect(gain);gain.connect(context.destination);source.start(s.at/8000);}
    const rendered=await context.startRendering();return Array.from(rendered.getChannelData(0));
  },sources);
  expect(actual).toEqual(Array.from(mixed.channels[0]));
});

for(const mode of ['success','timeout','cancel'] as const)test(`PCM worker ${mode} snapshots inputs and cleans up`,async({page})=>{
  const core=await fs.readFile('packages/audio/src/pcm.ts','utf8');
  const workerSource=core+'\n'+(await fs.readFile('packages/audio/src/pcm-worker.ts','utf8')).replace(/^import[^\n]+\n/gm,'');
  const worker=await transformWithEsbuild(workerSource.replace(/export /g,''),'pcm-worker-test.ts',{loader:'ts',target:'es2022'});
  const hostSource=core+'\n'+(await fs.readFile('packages/audio/src/pcm-async.ts','utf8')).replace(/^import[^\n]+\n/gm,'').replace("new URL('./pcm-worker.ts',import.meta.url)","new URL('/pcm-worker-test.js',location.href)");
  const host=await transformWithEsbuild(hostSource.replace(/export /g,'')+'\nObject.assign(window,{mixTimelinePcmAsync});','pcm-host-test.ts',{loader:'ts',target:'es2022'});
  let fault=mode!=='success',created=0,closed=0;
  await page.route('**/pcm-worker-test.js',route=>route.fulfill({contentType:'text/javascript',body:fault?'self.onmessage=()=>{while(true){}};':worker.code}));
  page.on('worker',w=>{created++;w.on('close',()=>closed++);});await page.goto('/');await page.addScriptTag({content:host.code});
  const run=(mode:string)=>page.evaluate(async mode=>{
    const api=window as unknown as {mixTimelinePcmAsync:typeof import('../../packages/audio/src/pcm-async').mixTimelinePcmAsync};
    const source=new Float32Array([0.5,-0.5]),options={startFrame:0,endFrame:4,fps:8000,sampleRate:8000,channelCount:1 as const},controller=new AbortController();
    const timer=mode==='cancel'?setTimeout(()=>controller.abort(new Error('cancel PCM')),100):undefined;
    try{const pending=api.mixTimelinePcmAsync([{startFrame:0,sampleRate:8000,channels:[source]}],options,{signal:controller.signal,timeoutMs:mode==='timeout'?100:5000});source.fill(1);options.endFrame=10;
      const result=await pending;return {samples:Array.from(result.channels[0]),sourceLength:source.length};
    }catch(error){return {error:String(error)};}finally{clearTimeout(timer);}
  },mode);
  const first=await run(mode);if(mode==='success')expect(first).toEqual({samples:[0.5,-0.5,0,0],sourceLength:2});else expect(first.error).toMatch(mode==='timeout'?/timed out/:/cancel PCM/);
  await expect.poll(()=>closed).toBe(created);fault=false;if(mode!=='success'){expect(await run('success')).toEqual({samples:[0.5,-0.5,0,0],sourceLength:2});await expect.poll(()=>closed).toBe(created);}
});

for(const channels of [1,2])test(`PCM16 WAV ${channels} channels agrees with browser decoding within one sample step`,async({page})=>{
  const samples=Array.from({length:channels},(_,c)=>Array.from({length:256},(_,i)=>[-32768,-16384,0,16384,32767][(i+c)%5]));
  const bytes=pcm16WavFixture(samples,8000,true),expected=decodePcm16Wav(bytes);await page.goto('/');
  const actual=await page.evaluate(async bytes=>{
    const context=new OfflineAudioContext(2,256,8000),decoded=await context.decodeAudioData(new Uint8Array(bytes).buffer);
    return {sampleRate:decoded.sampleRate,frames:decoded.length,channels:Array.from({length:decoded.numberOfChannels},(_,c)=>Array.from(decoded.getChannelData(c)))};
  },Array.from(bytes));
  expect([actual.sampleRate,actual.frames,actual.channels.length]).toEqual([expected.sampleRate,expected.frames,channels]);
  // Chromium normalizes positive values by 32767; this decoder deliberately uses 32768
  // for every signed sample. Allow only that one-step endpoint convention difference.
  for(let c=0;c<channels;c++)for(let i=0;i<expected.frames;i++){
    expect(Math.abs(actual.channels[c][i]-expected.channels[c][i])).toBeLessThanOrEqual(1/32768);
    expect(Math.round(actual.channels[c][i]*(actual.channels[c][i]<0?32768:32767))).toBe(samples[c][i]);
  }
});

for(const mode of ['success','timeout','cancel','invalid'] as const)test(`WAV worker ${mode} decodes snapshots and cleans up`,async({page})=>{
  const core=await fs.readFile('packages/audio/src/wav.ts','utf8');
  const workerSource=core+'\n'+(await fs.readFile('packages/audio/src/wav-worker.ts','utf8')).replace(/^import[^\n]+\n/gm,'');
  const worker=await transformWithEsbuild(workerSource.replace(/export /g,''),'wav-worker-test.ts',{loader:'ts',target:'es2022'});
  const hostSource=(await fs.readFile('packages/audio/src/wav-async.ts','utf8')).replace(/^import[^\n]+\n/gm,'').replace("new URL('./wav-worker.ts',import.meta.url)","new URL('/wav-worker-test.js',location.href)");
  const host=await transformWithEsbuild(hostSource.replace(/export /g,'')+'\nObject.assign(window,{decodePcm16WavAsync});','wav-host-test.ts',{loader:'ts',target:'es2022'});
  let fault=mode==='timeout'||mode==='cancel',created=0,closed=0;
  await page.route('**/wav-worker-test.js',route=>route.fulfill({contentType:'text/javascript',body:fault?'self.onmessage=()=>{while(true){}};':worker.code}));
  page.on('worker',w=>{created++;w.on('close',()=>closed++);});await page.goto('/');await page.addScriptTag({content:host.code});
  const bytes=Array.from(pcm16WavFixture([[-32768,0,32767]]));
  const run=(mode:string)=>page.evaluate(async({mode,bytes})=>{
    const api=window as unknown as {decodePcm16WavAsync:typeof import('../../packages/audio/src/wav-async').decodePcm16WavAsync};
    const source=new Uint8Array(bytes),controller=new AbortController();if(mode==='invalid')source[0]=0;
    const timer=mode==='cancel'?setTimeout(()=>controller.abort(new Error('cancel WAV')),100):undefined;
    try{const pending=api.decodePcm16WavAsync(source,{signal:controller.signal,timeoutMs:mode==='timeout'?100:5000});source.fill(0);
      const result=await pending;return {samples:Array.from(result.channels[0]),sourceLength:source.length};
    }catch(error){return {error:String(error)};}finally{clearTimeout(timer);}
  },{mode,bytes});
  const first=await run(mode);if(mode==='success')expect(first).toEqual({samples:[-1,0,32767/32768],sourceLength:bytes.length});else expect(first.error).toMatch(mode==='timeout'?/timed out/:mode==='cancel'?/cancel WAV/:/RIFF/);
  await expect.poll(()=>closed).toBe(created);fault=false;if(mode!=='success'){expect(await run('success')).toEqual({samples:[-1,0,32767/32768],sourceLength:bytes.length});await expect.poll(()=>closed).toBe(created);}
});

for(const mode of ['success','decode-failure','mix-failure','cancel'] as const)test(`audio preview production ${mode} preserves the document and disposes jobs`,async({page})=>{
  const p=newProject();p.duration=48;p.fps=24;
  await page.addInitScript(p=>{
    localStorage.setItem('splash-recovery-v1',JSON.stringify({project:p,folder:null,manifest:null}));
    const counts={created:0,closed:0},Native=window.AudioContext;Object.assign(window,{audioPreviewCounts:counts,AudioContext:class extends Native{
      constructor(options?:AudioContextOptions){super(options);counts.created++;}
      close(){counts.closed++;return super.close();}
    }});
  },p);
  let fault=mode!=='success',entered=false,workers=0,closed=0;
  const pattern=mode==='mix-failure'?'**/assets/pcm-worker-*.js':'**/assets/wav-worker-*.js';
  if(fault)await page.route(pattern,route=>{entered=true;return route.fulfill({contentType:'text/javascript',body:mode==='cancel'?'self.onmessage=()=>{while(true){}};':'self.onmessage=()=>postMessage({ok:false,error:"injected audio failure"});'});});
  page.on('worker',w=>{workers++;w.on('close',()=>closed++);});
  await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
  await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview audio...',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Preview audio',exact:true});
  await dialog.getByLabel('PCM16 WAV file').setInputFiles({name:'preview.wav',mimeType:'audio/wav',buffer:Buffer.from(pcm16WavFixture([new Array(8000).fill(8192)]))});
  await dialog.getByRole('button',{name:'Prepare audio',exact:true}).click();
  if(fault){
    if(mode==='cancel'){await expect.poll(()=>entered).toBe(true);await dialog.getByRole('button',{name:'Cancel audio preparation',exact:true}).click();await expect(dialog.getByRole('status')).toHaveText('Audio preparation cancelled.');}
    else await expect(dialog.getByRole('alert')).toContainText('injected audio failure');
    await expect(dialog.getByRole('button',{name:'Play audio',exact:true})).toBeDisabled();await expect.poll(()=>closed).toBe(workers);
    await page.unroute(pattern);fault=false;await dialog.getByRole('button',{name:'Prepare audio',exact:true}).click();
  }
  await expect(dialog.getByRole('status')).toContainText('Audio prepared.');await expect(dialog.getByText(/1 channels.*8000 Hz.*16000 samples.*Peak 0.250.*0 clipped samples/)).toBeVisible();
  const counts=()=>page.evaluate(()=>(window as unknown as {audioPreviewCounts:{created:number;closed:number}}).audioPreviewCounts);
  expect(await counts()).toEqual({created:0,closed:0});await expect.poll(()=>closed).toBe(workers);
  await dialog.getByRole('button',{name:'Play audio',exact:true}).click();await expect(dialog.getByRole('status')).toHaveText('Playing audio.');
  await dialog.getByRole('button',{name:'Stop audio',exact:true}).click();await expect.poll(counts).toEqual({created:1,closed:1});
  await dialog.getByRole('button',{name:'Play audio',exact:true}).click();await expect(dialog.getByRole('status')).toHaveText('Playing audio.');
  await dialog.getByRole('button',{name:'Close dialog',exact:true}).click();await expect(dialog).toHaveCount(0);await expect.poll(counts).toEqual({created:2,closed:2});
  expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
});

test('audio preview replacement and close reject stale preparation and playback',async({page})=>{
 const p=newProject();p.duration=48;p.fps=24;
 await page.addInitScript(p=>{
  localStorage.setItem('splash-recovery-v1',JSON.stringify({project:p,folder:null,manifest:null}));
  const contexts:AudioContext[]=[],buffers:AudioBuffer[]=[],Native=window.AudioContext;Object.assign(window,{audioTest:{contexts,buffers},AudioContext:class extends Native{
    constructor(options?:AudioContextOptions){super(options);contexts.push(this);}
    createBuffer(channels:number,length:number,rate:number){const buffer=super.createBuffer(channels,length,rate);buffers.push(buffer);return buffer;}
  }});
 },p);
 let workers=0,closed=0,entered=0;page.on('worker',w=>{workers++;w.on('close',()=>closed++);});
 const pattern='**/assets/wav-worker-*.js',block=async()=>page.route(pattern,route=>{entered++;return route.fulfill({contentType:'text/javascript',body:'self.onmessage=()=>{while(true){}};'});});
 await block();await page.goto('/');
 const recover=page.getByRole('button',{name:'Recover changes',exact:true});
 const splash=page.getByRole('button',{name:'Open editor',exact:true});
 await expect(splash.or(recover)).toBeVisible();if(await splash.isVisible())await splash.click();await recover.click();
 await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview audio...',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'Preview audio',exact:true}),file={name:'test.wav',mimeType:'audio/wav',buffer:Buffer.from(pcm16WavFixture([new Array(8000).fill(16384)]))};
 await expect(dialog.getByLabel('PCM16 WAV file')).toBeFocused();
 await dialog.getByLabel('PCM16 WAV file').setInputFiles(file);await dialog.getByRole('button',{name:'Prepare audio',exact:true}).click();await expect.poll(()=>entered).toBe(1);
 await dialog.getByLabel('PCM16 WAV file').setInputFiles({...file,name:'replacement.wav'});await expect.poll(()=>closed).toBe(workers);await expect(dialog.getByRole('button',{name:'Play audio',exact:true})).toBeDisabled();
 await page.unroute(pattern);await dialog.getByLabel('Audio start frame').fill('13');await dialog.getByLabel('Audio gain').fill('4');await dialog.getByRole('button',{name:'Prepare audio',exact:true}).click();
 await expect(dialog.getByText(/Peak 2.000.*8000 clipped samples/)).toBeVisible();await dialog.getByRole('button',{name:'Play audio',exact:true}).click();await expect(dialog.getByRole('status')).toHaveText('Playing audio.');
 expect(await page.evaluate(()=>{const buffer=(window as unknown as {audioTest:{buffers:AudioBuffer[]}}).audioTest.buffers[0];const c=buffer.getChannelData(0);return [c.length,c[3999],c[4000],c[11999],c[12000]];})).toEqual([16000,0,1,1,0]);
 await dialog.getByLabel('PCM16 WAV file').setInputFiles(file);await expect.poll(()=>page.evaluate(()=>(window as unknown as {audioTest:{contexts:AudioContext[]}}).audioTest.contexts.map(c=>c.state))).toEqual(['closed']);
 await block();await dialog.getByRole('button',{name:'Prepare audio',exact:true}).press('Enter');await expect.poll(()=>entered).toBe(2);
 const cancel=dialog.getByRole('button',{name:'Cancel audio preparation',exact:true});
 await expect(cancel).toBeFocused();await page.keyboard.press('Enter');await expect(dialog.getByRole('button',{name:'Prepare audio',exact:true})).toBeFocused();await expect.poll(()=>closed).toBe(workers);
 await page.keyboard.press('Escape');await expect(dialog).toHaveCount(0);await expect(page.getByRole('button',{name:'Control',exact:true})).toBeFocused();
 await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview audio...',exact:true}).click();await expect(dialog.getByRole('button',{name:'Play audio',exact:true})).toBeDisabled();await expect(dialog.getByRole('status')).toHaveText('Choose a PCM16 WAV file.');
});

test('schema 42 audio references survive recovery and unrelated history without playback',async({page})=>{
 const p=newProject();p.assets=[{id:'sound',path:'assets/audio/sound.wav',audio:{name:'Sound',format:'pcm16-wav',sampleRate:8000,channels:1,frames:8000}}];p.audioClips=[{id:'clip',assetId:'sound',startFrame:4,offsetSamples:12,gain:0.5}];
 await page.addInitScript(p=>{localStorage.setItem('splash-recovery-v1',JSON.stringify({project:p,folder:null,manifest:null}));const Native=window.AudioContext;Object.assign(window,{audioContextCount:0,AudioContext:class extends Native{constructor(options?:AudioContextOptions){super(options);Reflect.set(window,'audioContextCount',Number(Reflect.get(window,'audioContextCount'))+1);}}});},p);
 await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();const read=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
 await page.getByRole('button',{name:'Add layer',exact:true}).click();expect((await read()).audioClips).toEqual(p.audioClips);expect((await read()).assets).toEqual(p.assets);
 await page.getByLabel('Drawing stage').focus();await page.keyboard.press('Control+z');expect((await read()).audioClips).toEqual(p.audioClips);await page.keyboard.press('Control+Shift+z');expect((await read()).audioClips).toEqual(p.audioClips);
 expect((await read()).schemaVersion).toBe(59);expect(await page.evaluate(()=>Reflect.get(window,'audioContextCount'))).toBe(0);
});


test('saved audio preparation admits real WAV workers and rejects metadata drift',async({page})=>{
  const {build}=await import('vite');
  const result=await build({configFile:false,logLevel:'silent',build:{write:false,minify:false,lib:{entry:'packages/audio/src/project-preview.ts',formats:['es'],fileName:()=> 'project-audio.js'},rollupOptions:{output:{assetFileNames:'[name][extname]'}}}});
  const outputs=(Array.isArray(result)?result:[result]).flatMap(r=>'output' in r?r.output:[]);
  for(const output of outputs)await page.route(`**/${output.fileName}`,route=>route.fulfill({contentType:'text/javascript',body:output.type==='chunk'?output.code:typeof output.source==='string'?output.source:Buffer.from(output.source)}));
  let created=0,closed=0;page.on('worker',w=>{created++;w.on('close',()=>closed++);});
  await page.goto('/');
  const p=newProject();p.fps=100;p.duration=2;p.assets=[{id:'a',path:'assets/audio/a.wav',audio:{name:'A',format:'pcm16-wav',sampleRate:8000,channels:1,frames:160}}];p.audioClips=[{id:'c',assetId:'a',startFrame:1,offsetSamples:0,gain:0.5}];
  const resultSamples=await page.evaluate(async({project,bytes})=>{
    const url='/project-audio.js';const {prepareProjectAudio}=await import(url) as typeof import('../../packages/audio/src/project-preview');
    const load=async()=>new Blob([new Uint8Array(bytes)]);
    const result=await prepareProjectAudio(project,load);
    project.assets[0].audio!.frames++;
    let failure='';try{await prepareProjectAudio(project,load);}catch(error){failure=String(error);}
    return {samples:Array.from(result.channels[0]),failure};
  },{project:p,bytes:Array.from(pcm16WavFixture([Array(160).fill(16384)]))});
  expect(resultSamples.samples).toEqual([...Array(80).fill(0),...Array(80).fill(0.25)]);expect(resultSamples.failure).toMatch(/metadata mismatch/);
  expect(created).toBe(3);await expect.poll(()=>closed).toBe(created);
});


for(const mode of ['success','mismatch','cancel'] as const)test(`saved audio UI ${mode} resolves references without changing recovery`,async({page})=>{
 const p=newProject();p.duration=48;p.fps=24;p.assets=[{id:'a',path:'assets/audio/a.wav',audio:{name:'A',format:'pcm16-wav',sampleRate:8000,channels:1,frames:8000}},{id:'b',path:'assets/audio/b.wav',audio:{name:'B',format:'pcm16-wav',sampleRate:8000,channels:1,frames:8000}}];p.audioClips=[{id:'c',assetId:'a',startFrame:0,offsetSamples:0,gain:0.5},{id:'d',assetId:'b',startFrame:12,offsetSamples:4000,gain:1}];
 await page.addInitScript(p=>{localStorage.setItem('splash-recovery-v1',JSON.stringify({project:p,folder:null,manifest:null}));const Native=window.AudioContext,contexts:AudioContext[]=[],buffers:AudioBuffer[]=[];Object.assign(window,{savedAudioTest:{contexts,buffers},AudioContext:class extends Native{constructor(options?:AudioContextOptions){super(options);contexts.push(this);}createBuffer(channels:number,length:number,rate:number){const b=super.createBuffer(channels,length,rate);buffers.push(b);return b;}}});},p);
 let entered=false,workers=0,closed=0;page.on('worker',w=>{workers++;w.on('close',()=>closed++);});
 if(mode==='cancel')await page.route('**/assets/wav-worker-*.js',route=>{entered=true;return route.fulfill({contentType:'text/javascript',body:'self.onmessage=()=>{while(true){}};'});});
 await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
 await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview saved audio...',exact:true}).click();const dialog=page.getByRole('dialog',{name:'Preview audio',exact:true});
 const first={name:'a.wav',mimeType:'audio/wav',buffer:Buffer.from(pcm16WavFixture([Array(8000).fill(16384)]))},second={...first,name:'b.wav'};
 await dialog.getByLabel('WAV for assets/audio/a.wav').setInputFiles(first);await expect(dialog.getByRole('button',{name:'Prepare audio',exact:true})).toBeDisabled();
 await dialog.getByLabel('WAV for assets/audio/b.wav').setInputFiles(mode==='mismatch'?{...second,buffer:Buffer.from(pcm16WavFixture([Array(7999).fill(16384)]))}:second);
 await dialog.getByRole('button',{name:'Prepare audio',exact:true}).click();
 if(mode!=='success'){
  if(mode==='cancel'){await expect.poll(()=>entered).toBe(true);await dialog.getByRole('button',{name:'Cancel audio preparation',exact:true}).click();await expect(dialog.getByRole('status')).toHaveText('Audio preparation cancelled.');await page.unroute('**/assets/wav-worker-*.js');}
  else await expect(dialog.getByRole('alert')).toContainText('metadata mismatch');
  await expect(dialog.getByRole('button',{name:'Play audio',exact:true})).toBeDisabled();await expect.poll(()=>closed).toBe(workers);await dialog.getByLabel('WAV for assets/audio/b.wav').setInputFiles(second);await dialog.getByRole('button',{name:'Prepare audio',exact:true}).click();
 }
 await expect(dialog.getByRole('status')).toContainText('Audio prepared.');await expect.poll(()=>closed).toBe(workers);
 expect(await page.evaluate(()=>(window as unknown as {savedAudioTest:{contexts:AudioContext[]}}).savedAudioTest.contexts.length)).toBe(0);
 if(mode==='success'){const pending=page.waitForEvent('download');await dialog.getByRole('button',{name:'Download prepared WAV',exact:true}).click();const download=await pending,decoded=decodePcm16Wav(new Uint8Array(await fs.readFile((await download.path())!)));expect([decoded.frames,decoded.channels[0][0],decoded.channels[0][3999],decoded.channels[0][4000],decoded.channels[0][7999],decoded.channels[0][8000]]).toEqual([16000,0.25,0.25,0.75,0.75,0]);}

 await dialog.getByRole('button',{name:'Play audio',exact:true}).click();await expect(dialog.getByRole('status')).toHaveText('Playing audio.');
 expect(await page.evaluate(()=>{const c=(window as unknown as {savedAudioTest:{buffers:AudioBuffer[]}}).savedAudioTest.buffers[0].getChannelData(0);return [c.length,c[0],c[3999],c[4000],c[7999],c[8000]];})).toEqual([16000,0.25,0.25,0.75,0.75,0]);
 await dialog.getByLabel('WAV for assets/audio/a.wav').setInputFiles(first);await expect(dialog.getByRole('button',{name:'Play audio',exact:true})).toBeDisabled();await expect.poll(()=>page.evaluate(()=>(window as unknown as {savedAudioTest:{contexts:AudioContext[]}}).savedAudioTest.contexts.map(c=>c.state))).toEqual(['closed']);
 await dialog.getByRole('button',{name:'Close dialog',exact:true}).click();expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
 await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview saved audio...',exact:true}).click();await expect(dialog.getByRole('button',{name:'Prepare audio',exact:true})).toBeDisabled();
});


test('audio clip editor keeps keyboard focus during draft edits and returns it on Escape', async ({ page }) => {
  const project = newProject();
  project.assets = [{ id: 'a', path: 'assets/audio/a.wav', audio: {
    name: 'A', format: 'pcm16-wav', sampleRate: 8000, channels: 1, frames: 8000,
  } }];
  await page.addInitScript(project => localStorage.setItem('splash-recovery-v1',
    JSON.stringify({ project, folder: null, manifest: null })), project);
  await page.goto('/');
  const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
  const splash = page.getByRole('button', { name: 'Open editor', exact: true });
  await expect(splash.or(recover)).toBeVisible();
  if (await splash.isVisible()) await splash.click();
  await recover.click();
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  const control = page.getByRole('button', { name: 'Control', exact: true });
  await control.click();
  await page.getByRole('button', { name: 'Edit audio clips...', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit audio clips', exact: true });
  const add = dialog.getByRole('button', { name: 'Add audio clip', exact: true });
  const apply = dialog.getByRole('button', { name: 'Apply audio clips', exact: true });
  await expect(add).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(dialog.getByRole('button', { name: 'Close dialog', exact: true })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(apply).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(add).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog.getByLabel('Clip 1 asset')).toBeFocused();
  for (let i = 0; i < 6; i++) await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: 'Remove clip 1', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(add).toBeFocused();
  expect(await read()).toEqual(project);
  await page.keyboard.press('Enter');
  await expect(dialog.getByLabel('Clip 1 asset')).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(apply).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('status')).toHaveText('Audio clips applied.');
  const applied = await read();
  expect(applied.audioClips).toEqual([{ id: expect.any(String), assetId: 'a', startFrame: 0, offsetSamples: 0, gain: 1 }]);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(control).toBeFocused();
  await page.getByLabel('Drawing stage').press('Control+z');
  await expect.poll(read).toEqual(project);
});

test('audio clip editor applies atomically with undo redo and discarded drafts',async({page})=>{
 const p=newProject();p.assets=[{id:'a',path:'assets/audio/a.wav',audio:{name:'A',format:'pcm16-wav',sampleRate:8000,channels:1,frames:8000}}];p.assets.push({id:'b',path:'assets/audio/b.wav',audio:{name:'B',format:'pcm16-wav',sampleRate:8000,channels:1,frames:5000}});p.audioClips=[{id:'original',assetId:'a',startFrame:0,offsetSamples:0,gain:1}];
 await page.addInitScript(p=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project:p,folder:null,manifest:null})),p);
 await page.goto('/');
 const recover=page.getByRole('button',{name:'Recover changes',exact:true});
 const splash=page.getByRole('button',{name:'Open editor',exact:true});
 await expect(splash.or(recover)).toBeVisible();if(await splash.isVisible())await splash.click();await recover.click();
 const read=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
 const open=async()=>{await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Edit audio clips...',exact:true}).click();};
 await open();const dialog=page.getByRole('dialog',{name:'Edit audio clips',exact:true});
 await dialog.getByLabel('Clip 1 start frame').fill('13');await dialog.getByLabel('Clip 1 offset samples').fill('4000');await dialog.getByLabel('Clip 1 gain').fill('-0.5');
 await dialog.getByRole('button',{name:'Add audio clip',exact:true}).click();await dialog.getByLabel('Clip 2 gain').fill('17');
 await dialog.getByRole('button',{name:'Apply audio clips',exact:true}).click();await expect(dialog.getByRole('alert')).toContainText('gain');expect((await read()).audioClips).toEqual(p.audioClips);
 await dialog.getByLabel('Clip 2 gain').fill('0.25');
 await dialog.getByLabel('Clip 1 start frame').fill('');await dialog.getByRole('button',{name:'Apply audio clips',exact:true}).click();await expect(dialog.getByRole('alert')).toContainText('timing');expect((await read()).audioClips).toEqual(p.audioClips);
 await dialog.getByLabel('Clip 1 start frame').fill('13');await dialog.getByLabel('Clip 1 offset samples').fill('8001');await dialog.getByRole('button',{name:'Apply audio clips',exact:true}).click();await expect(dialog.getByRole('alert')).toContainText('timing');expect((await read()).audioClips).toEqual(p.audioClips);
 await dialog.getByLabel('Clip 1 offset samples').fill('4000');
 for(const value of ['', '-1', '4001']){await dialog.getByLabel('Clip 1 fade in samples').fill(value);await dialog.getByRole('button',{name:'Apply audio clips',exact:true}).click();await expect(dialog.getByRole('alert')).toContainText('fade');expect((await read()).audioClips).toEqual(p.audioClips);}
 await dialog.getByLabel('Clip 1 fade in samples').fill('3500');await dialog.getByLabel('Clip 1 offset samples').fill('5000');await dialog.getByRole('button',{name:'Apply audio clips',exact:true}).click();await expect(dialog.getByRole('alert')).toContainText('fade');expect((await read()).audioClips).toEqual(p.audioClips);
 await dialog.getByLabel('Clip 1 offset samples').fill('4000');await dialog.getByLabel('Clip 1 asset').selectOption('b');await dialog.getByRole('button',{name:'Apply audio clips',exact:true}).click();await expect(dialog.getByRole('alert')).toContainText('fade');expect((await read()).audioClips).toEqual(p.audioClips);await expect(dialog.getByLabel('Clip 1 fade in samples')).toHaveValue('3500');
 await dialog.getByLabel('Clip 1 asset').selectOption('a');await dialog.getByLabel('Clip 1 fade in samples').fill('400');await dialog.getByLabel('Clip 1 fade out samples').fill('800');await dialog.getByRole('button',{name:'Apply audio clips',exact:true}).click();await expect(dialog.getByRole('status')).toHaveText('Audio clips applied.');
 const applied=await read();expect(applied.audioClips![0]).toEqual({...p.audioClips![0],startFrame:12,offsetSamples:4000,gain:-0.5,fadeInSamples:400,fadeOutSamples:800});expect(applied.audioClips!.length).toBe(2);expect(applied.layers).toEqual(p.layers);expect(applied.assets).toEqual(p.assets);expect(applied.duration).toBe(p.duration);
 await dialog.getByRole('button',{name:'Apply audio clips',exact:true}).click(); // No-op must not add a history entry.
 await dialog.getByRole('button',{name:'Remove clip 1',exact:true}).click();await dialog.getByRole('button',{name:'Close dialog',exact:true}).click();expect((await read()).audioClips).toEqual(applied.audioClips);
 await page.getByLabel('Drawing stage').focus();await page.keyboard.press('Control+z');expect((await read()).audioClips).toEqual(p.audioClips);await page.keyboard.press('Control+Shift+z');expect((await read()).audioClips).toEqual(applied.audioClips);
 await open();await expect(dialog.getByLabel('Clip 1 fade in samples')).toHaveValue('400');await expect(dialog.getByLabel('Clip 1 fade out samples')).toHaveValue('800');
 await dialog.getByRole('button',{name:'Remove clip 2',exact:true}).click();
 await expect(dialog.getByRole('button',{name:'Remove clip 1',exact:true})).toBeFocused();
 await dialog.getByRole('button',{name:'Remove clip 1',exact:true}).click();
 await dialog.getByRole('button',{name:'Apply audio clips',exact:true}).click();expect((await read()).audioClips).toBeUndefined();
});


test('audio import preparation uses real decode workers and keeps source bytes detached',async({page})=>{
 const {build}=await import('vite');const result=await build({configFile:false,logLevel:'silent',build:{write:false,minify:false,lib:{entry:'packages/audio/src/import.ts',formats:['es'],fileName:()=> 'audio-import-test.js'},rollupOptions:{output:{assetFileNames:'[name][extname]'}}}});
 const outputs=(Array.isArray(result)?result:[result]).flatMap(r=>'output' in r?r.output:[]);
 for(const output of outputs)await page.route(`**/${output.fileName}`,route=>route.fulfill({contentType:'text/javascript',body:output.type==='chunk'?output.code:typeof output.source==='string'?output.source:Buffer.from(output.source)}));
 let created=0,closed=0;page.on('worker',w=>{created++;w.on('close',()=>closed++);});await page.goto('/');
 const project=newProject(),source=Array.from(pcm16WavFixture([[0,16384,-32768]]));
 const output=await page.evaluate(async({project,source})=>{
  const url='/audio-import-test.js';const {prepareAudioImport}=await import(url) as typeof import('../../packages/audio/src/import');
  const bytes=new Uint8Array(source),file=new Blob([bytes]);const pending=prepareAudioImport(project,file,'Imported',{clip:{startFrame:1,offsetSamples:1,gain:0.5}});bytes.fill(0);
  const result=await pending;let failure='';try{await prepareAudioImport(project,new Blob([bytes]),'Invalid');}catch(error){failure=String(error);}
  return {original:project,metadata:result.nextProject.assets[0].audio,payload:Array.from(new Uint8Array(await result.payload.arrayBuffer())),clips:result.nextProject.audioClips,failure};
 },{project,source});
 expect(output.original).toEqual(project);expect(output.metadata).toEqual({name:'Imported',format:'pcm16-wav',sampleRate:8000,channels:1,frames:3});expect(output.payload).toEqual(source);expect(output.clips![0]).toMatchObject({startFrame:1,offsetSamples:1,gain:0.5});expect(output.failure).toMatch(/RIFF/);expect(created).toBe(2);await expect.poll(()=>closed).toBe(created);
});

test('production WAV import remains unavailable without a binary storage bridge',async({page})=>{
 await page.goto('/');await page.getByRole('button',{name:'Control',exact:true}).click();await expect(page.getByRole('button',{name:'Import audio...',exact:true})).toBeDisabled();
});

for(const count of [1,2])test(`encoded WAV ${count} channels decodes independently in Chromium`,async({page})=>{
 const channels=Array.from({length:count},(_,c)=>Float32Array.from({length:257},(_,i)=>[-1,-0.3,0,0.3,1][(i+c)%5]));
 const bytes=encodePcm16Wav(channels,8000);await page.goto('/');
 const actual=await page.evaluate(async bytes=>{const context=new OfflineAudioContext(2,257,8000),buffer=await context.decodeAudioData(new Uint8Array(bytes).buffer);return {rate:buffer.sampleRate,length:buffer.length,channels:Array.from({length:buffer.numberOfChannels},(_,i)=>Array.from(buffer.getChannelData(i)))};},Array.from(bytes));
 expect([actual.rate,actual.length,actual.channels.length]).toEqual([8000,257,count]);
 for(let c=0;c<count;c++)for(let i=0;i<257;i++)expect(Math.abs(actual.channels[c][i]-channels[c][i])).toBeLessThanOrEqual(2/32768);
});

for(const mode of ['success','timeout','cancel'] as const)test(`WAV encoder worker ${mode} preserves inputs and cleans up`,async({page})=>{
 const core=await fs.readFile('packages/audio/src/wav-encode.ts','utf8');
 const worker=await transformWithEsbuild((core+'\n'+(await fs.readFile('packages/audio/src/wav-encode-worker.ts','utf8')).replace(/^import[^\n]+\n/gm,'')).replace(/export /g,''),'encode-worker.ts',{loader:'ts',target:'es2022'});
 const source=(await fs.readFile('packages/audio/src/wav-encode-async.ts','utf8')).replace(/^import[^\n]+\n/gm,'').replace("new URL('./wav-encode-worker.ts',import.meta.url)","new URL('/encode-worker-test.js',location.href)");
 const host=await transformWithEsbuild(source.replace(/export /g,'')+'\nObject.assign(window,{encodePcm16WavAsync});','encode-host.ts',{loader:'ts',target:'es2022'});
 let fault=mode!=='success',created=0,closed=0;await page.route('**/encode-worker-test.js',route=>route.fulfill({contentType:'text/javascript',body:fault?'self.onmessage=()=>{while(true){}};':worker.code}));page.on('worker',w=>{created++;w.on('close',()=>closed++);});await page.goto('/');await page.addScriptTag({content:host.code});
 const run=(mode:string)=>page.evaluate(async mode=>{
  const api=window as unknown as {encodePcm16WavAsync:typeof import('../../packages/audio/src/wav-encode-async').encodePcm16WavAsync},source=new Float32Array([-1,0,1]),controller=new AbortController(),timer=mode==='cancel'?setTimeout(()=>controller.abort(new Error('cancel encoding')),100):undefined;
  try{const pending=api.encodePcm16WavAsync([source],8000,{signal:controller.signal,timeoutMs:mode==='timeout'?100:5000});source.fill(0);const bytes=await pending,view=new DataView(bytes.buffer);return {samples:[view.getInt16(44,true),view.getInt16(46,true),view.getInt16(48,true)],length:source.length};}catch(e){return {error:String(e)};}finally{clearTimeout(timer);}
 },mode);
 const first=await run(mode);if(mode==='success')expect(first).toEqual({samples:[-32768,0,32767],length:3});else expect(first.error).toMatch(mode==='timeout'?/timed out/:/cancel encoding/);await expect.poll(()=>closed).toBe(created);fault=false;if(mode!=='success'){expect(await run('success')).toEqual({samples:[-32768,0,32767],length:3});await expect.poll(()=>closed).toBe(created);}
});

for(const mode of ['success','cancel','close'] as const)test(`prepared WAV download ${mode} publishes only completed current audio`,async({page})=>{
 let stalled=mode!=='success',entered=false,workers=0,closed=0,downloads=0;page.on('download',()=>downloads++);page.on('worker',w=>{workers++;w.on('close',()=>closed++);});
 await page.route('**/assets/wav-encode-worker-*.js',route=>{entered=true;return stalled?route.fulfill({contentType:'text/javascript',body:'self.onmessage=()=>{while(true){}};'}):route.continue();});
 await page.goto('/');await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview audio...',exact:true}).click();
 await page.getByLabel('PCM16 WAV file').setInputFiles({name:'export.wav',mimeType:'audio/wav',buffer:Buffer.from(pcm16WavFixture([[0,16384,-32768]]))});await page.getByRole('button',{name:'Prepare audio',exact:true}).click();await expect(page.getByText(/Audio prepared. Playback starts/)).toBeVisible();const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
 if(mode!=='success'){
  await page.getByRole('button',{name:'Download prepared WAV',exact:true}).click();await expect.poll(()=>entered).toBe(true);
  if(mode==='close')await page.getByRole('button',{name:'Close dialog',exact:true}).click();else await page.getByRole('button',{name:'Cancel WAV export',exact:true}).click();
  await expect.poll(()=>closed).toBe(workers);expect(downloads).toBe(0);expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);if(mode==='close')return;stalled=false;
 }
 const waiting=page.waitForEvent('download');await page.getByRole('button',{name:'Download prepared WAV',exact:true}).click();const download=await waiting;expect(download.suggestedFilename()).toBe('splash-audio.wav');const bytes=new Uint8Array(await fs.readFile((await download.path())!)),decoded=decodePcm16Wav(bytes);expect(Array.from(decoded.channels[0].slice(0,3))).toEqual([0,0.5,-1]);expect(decoded.sampleRate).toBe(8000);await expect.poll(()=>closed).toBe(workers);expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
});

test('audio playback scheduler uses a real context and disposes sources without closing its owner',async({page})=>{
 const source=(await Promise.all(['pcm.ts','transport.ts','playback.ts'].map(name=>fs.readFile(`packages/audio/src/${name}`,'utf8')))).map(text=>text.replace(/^import[^\n]+\n/gm,'')).join('\n');
 const bundle=await transformWithEsbuild(source.replace(/export /g,'')+'\nObject.assign(window,{createAudioPlayback});','playback-test.ts',{loader:'ts',target:'es2022'});
 await page.goto('/');await page.addScriptTag({content:bundle.code});
 const result=await page.evaluate(async()=>{
  const api=window as unknown as {createAudioPlayback:typeof import('../../packages/audio/src/playback').createAudioPlayback};
  const context=new AudioContext({sampleRate:8000}),channels=[new Float32Array(8000)];
  const playback=api.createAudioPlayback(context,channels,{startFrame:0,endFrame:24,fps:24,sampleRate:8000});
  try{const initial=playback.position();await playback.play();for(let i=0;i<20&&playback.position().sample===0;i++)await new Promise(r=>setTimeout(r,100));const paused=playback.pause();await new Promise(r=>setTimeout(r,30));const held=playback.position();const sought=playback.seek(12);await playback.play();const resumed=playback.position();playback.dispose();return {initial,paused,held,sought,resumed,contextState:context.state};}finally{playback.dispose();await context.close();}
 });
 expect(result.initial.playing).toBe(false);expect(result.paused.sample).toBeGreaterThan(0);expect(result.paused.playing).toBe(false);expect(result.held.sample).toBe(result.paused.sample);expect(result.sought).toMatchObject({sample:4000,frame:12,playing:false});expect(result.resumed.playing).toBe(true);expect(result.contextState).toBe('running');
});

test('audio preview transport pauses resumes seeks and closes one owned context',async({page})=>{
 await page.addInitScript(()=>{const Native=window.AudioContext,contexts:AudioContext[]=[],starts:number[]=[];Object.assign(window,{transportUI:{contexts,starts},AudioContext:class extends Native{constructor(options?:AudioContextOptions){super(options);contexts.push(this);}createBufferSource(){const node=super.createBufferSource(),start=node.start.bind(node);node.start=(when=0,offset=0,duration?:number)=>{starts.push(offset);start(when,offset,duration);};return node;}}});});
 await page.goto('/');
 const control=page.getByRole('button',{name:'Control',exact:true}),splash=page.getByRole('button',{name:'Open editor',exact:true});
 await expect(splash.or(control)).toBeVisible();if(await splash.isVisible())await splash.click();await control.click();
 await page.getByRole('button',{name:'Preview audio...',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'Preview audio',exact:true});
 await page.keyboard.press('Shift+Tab');await expect(dialog.getByRole('button',{name:'Close dialog',exact:true})).toBeFocused();
 await page.keyboard.press('Shift+Tab');await expect(dialog.getByLabel('Loop prepared range')).toBeFocused();
 await page.keyboard.press('Tab');await expect(dialog.getByRole('button',{name:'Close dialog',exact:true})).toBeFocused();
 await page.getByLabel('PCM16 WAV file').setInputFiles({name:'silence.wav',mimeType:'audio/wav',buffer:Buffer.from(pcm16WavFixture([Array(8000).fill(0)]))});
 await dialog.getByRole('button',{name:'Prepare audio',exact:true}).press('Enter');
 await expect(dialog.getByRole('status')).toContainText('Audio prepared.');
 const play=dialog.getByRole('button',{name:'Play audio',exact:true}),pause=dialog.getByRole('button',{name:'Pause audio',exact:true});
 await expect(play).toBeFocused();
 const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
 await page.getByLabel('Audio seek frame',{exact:true}).fill('13');await page.getByRole('button',{name:'Seek audio and pause',exact:true}).click();await expect(page.getByLabel('Audio playback position')).toContainText('Audio frame 13');
 await play.press('Enter');await expect(dialog.getByRole('status')).toHaveText('Playing audio.');await expect(pause).toBeFocused();
 await page.keyboard.press('Enter');await expect(dialog.getByRole('status')).toContainText('Audio paused.');await expect(play).toBeFocused();
 const position=await page.getByLabel('Audio playback position').textContent();await page.waitForTimeout(50);expect(await page.getByLabel('Audio playback position').textContent()).toBe(position);await play.click();await expect(dialog.getByRole('status')).toHaveText('Playing audio.');
 await page.getByLabel('Audio seek frame',{exact:true}).fill('0');await page.getByRole('button',{name:'Seek audio and pause',exact:true}).click();await expect(page.getByRole('alert')).toContainText('inside the prepared range');await expect(page.getByRole('button',{name:'Pause audio',exact:true})).toBeEnabled();
 await page.getByRole('button',{name:'Stop audio',exact:true}).click();await expect(play).toBeFocused();await expect(page.getByLabel('Audio playback position')).toContainText('Audio frame 1 of');await expect.poll(()=>page.evaluate(()=>(window as unknown as {transportUI:{contexts:AudioContext[]}}).transportUI.contexts.map(c=>c.state))).toEqual(['closed']);expect(await page.evaluate(()=>(window as unknown as {transportUI:{starts:number[]}}).transportUI.starts[0])).toBe(0.5);
 const last=await page.getByLabel('Audio seek frame',{exact:true}).getAttribute('max');await page.getByLabel('Audio seek frame',{exact:true}).fill(last!);await page.getByRole('button',{name:'Seek audio and pause',exact:true}).click();await play.click();await expect(dialog.getByRole('status')).toHaveText('Playback ended.');await expect(play).toBeFocused();await expect(page.getByLabel('Audio playback position')).toContainText('Audio frame 1 of');await play.click();await expect(dialog.getByRole('status')).toHaveText('Playing audio.');expect(await page.evaluate(()=>(window as unknown as {transportUI:{starts:number[]}}).transportUI.starts.at(-1))).toBe(0);
 await page.keyboard.press('Escape');await expect(dialog).toHaveCount(0);await expect(control).toBeFocused();
 await expect.poll(()=>page.evaluate(()=>(window as unknown as {transportUI:{contexts:AudioContext[]}}).transportUI.contexts.map(c=>c.state))).toEqual(['closed','closed','closed']);
 expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
});

test('audio root following is opt-in and restores the original frame without editing recovery',async({page})=>{
 await page.goto('/');await page.getByTitle('Last frame',{exact:true}).click();await expect(page.locator('.frame-readout')).toContainText('Frame 48');
 await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview audio...',exact:true}).click();await page.getByLabel('PCM16 WAV file').setInputFiles({name:'silent.wav',mimeType:'audio/wav',buffer:Buffer.from(pcm16WavFixture([Array(8000).fill(0)]))});await page.getByRole('button',{name:'Prepare audio',exact:true}).click();await expect(page.getByText(/Audio prepared. Playback starts/)).toBeVisible();const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
 await page.getByLabel('Audio seek frame',{exact:true}).fill('13');await page.getByRole('button',{name:'Seek audio and pause',exact:true}).click();await expect(page.locator('.frame-readout')).toContainText('Frame 48');
 await page.getByLabel('Follow audio on root timeline').check();await expect(page.locator('.frame-readout')).toContainText('Frame 13');await page.getByRole('button',{name:'Play audio',exact:true}).click();await expect(page.getByRole('dialog',{name:'Preview audio',exact:true}).getByRole('status')).toHaveText('Playing audio.');await page.getByRole('button',{name:'Pause audio',exact:true}).click();
 const value=(await page.locator('.frame-readout').textContent())!.match(/Frame (\d+)/)![1];await expect(page.getByLabel('Audio playback position')).toContainText(`Audio frame ${value} of`);
 await page.getByLabel('Follow audio on root timeline').uncheck();await expect(page.locator('.frame-readout')).toContainText('Frame 48');await page.getByLabel('Follow audio on root timeline').check();await page.getByRole('button',{name:'Stop audio',exact:true}).click();await expect(page.locator('.frame-readout')).toContainText('Frame 48');
 await page.getByLabel('Audio seek frame',{exact:true}).fill('19');await page.getByRole('button',{name:'Seek audio and pause',exact:true}).click();await expect(page.locator('.frame-readout')).toContainText('Frame 19');await page.getByRole('button',{name:'Close dialog',exact:true}).click();await expect(page.locator('.frame-readout')).toContainText('Frame 48');expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
});

test('audio selected range exports absolute fractional-rate samples and constrains seeking',async({page})=>{
 test.skip(!process.env.SPLASH_TEST_LICENSE,'WAV download requires the isolated licensing fixture.');
 await page.addInitScript(token=>localStorage.setItem('splash-license-v1',token),process.env.SPLASH_TEST_LICENSE!);
 const p=newProject();p.fps=29.97;p.duration=48;await page.addInitScript(p=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project:p,folder:null,manifest:null})),p);
 await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview audio...',exact:true}).click();const samples=Array.from({length:16000},(_,i)=>(i%32768)-16000);
 await page.getByLabel('PCM16 WAV file').setInputFiles({name:'ramp.wav',mimeType:'audio/wav',buffer:Buffer.from(pcm16WavFixture([samples]))});await page.getByLabel('Audio range first frame').fill('8');await page.getByLabel('Audio range last frame').fill('17');await page.getByRole('button',{name:'Prepare audio',exact:true}).click();await expect(page.getByText(/Audio prepared. Playback starts/)).toBeVisible();await expect(page.getByLabel('Audio seek frame',{exact:true})).toHaveValue('8');
 const pending=page.waitForEvent('download');await page.getByRole('button',{name:'Download prepared WAV',exact:true}).click();const decoded=decodePcm16Wav(new Uint8Array(await fs.readFile((await (await pending).path())!))),from=Math.round(7*8000/29.97),to=Math.round(17*8000/29.97);expect(decoded.frames).toBe(to-from);expect(Array.from(decoded.channels[0])).toEqual(samples.slice(from,to).map(n=>n/32768));
 await page.getByLabel('Audio seek frame',{exact:true}).fill('7');await page.getByRole('button',{name:'Seek audio and pause',exact:true}).click();await expect(page.getByRole('alert')).toContainText('inside the prepared range');
 const positionSlider=page.getByRole('slider',{name:'Audio position (seek and pause)',exact:true});
 await positionSlider.press('End');await expect(page.getByRole('alert')).toHaveCount(0);
 await positionSlider.press('Home');await expect(positionSlider).toHaveValue('8');
 await positionSlider.press('End');await expect(positionSlider).toHaveValue('17');await expect(page.getByLabel('Audio seek frame',{exact:true})).toHaveValue('17');
 const sliderBounds=(await positionSlider.boundingBox())!;await positionSlider.click({position:{x:sliderBounds.width/2,y:sliderBounds.height/2}});
 await expect(positionSlider).toHaveValue('13');await positionSlider.press('ArrowLeft');await expect(positionSlider).toHaveValue('12');
 await expect(positionSlider).toHaveAttribute('aria-valuetext','Frame 12, 0.367 seconds');await expect(page.getByLabel('Audio playback position')).toContainText('Audio frame 12');await expect(page.getByRole('dialog',{name:'Preview audio',exact:true}).getByRole('status')).toHaveText('Audio seeked and paused.');
 const seekDownload=page.waitForEvent('download');await page.getByRole('button',{name:'Download prepared WAV',exact:true}).click();expect(decodePcm16Wav(new Uint8Array(await fs.readFile((await (await seekDownload).path())!)))).toEqual(decoded);
 await page.getByRole('button',{name:'Play audio',exact:true}).click();await expect(page.getByRole('dialog',{name:'Preview audio',exact:true}).getByRole('status')).toHaveText('Playing audio.');await page.getByRole('button',{name:'Stop audio',exact:true}).click();await expect(page.getByLabel('Audio playback position')).toContainText('Audio frame 8 of');
 await page.getByLabel('Audio range last frame').fill('6');await page.getByLabel('Audio range last frame').blur();await expect(page.getByRole('button',{name:'Download prepared WAV',exact:true})).toBeDisabled();await page.getByRole('button',{name:'Prepare audio',exact:true}).click();await expect(page.getByRole('alert')).toContainText('valid audio range');await expect(page.getByRole('button',{name:'Download prepared WAV',exact:true})).toBeDisabled();
});

test('PCM worker converts channels and snapshots clip fades without changing default admission',async({page})=>{
 const core=(await fs.readFile('packages/audio/src/pcm.ts','utf8')).replace(/export /g,'');
 const worker=await transformWithEsbuild(core+'\n'+(await fs.readFile('packages/audio/src/pcm-worker.ts','utf8')).replace(/^import[^\n]+\n/gm,''),'convert-worker.ts',{loader:'ts',target:'es2022'});
 const host=await transformWithEsbuild(core+'\n'+(await fs.readFile('packages/audio/src/pcm-async.ts','utf8')).replace(/^import[^\n]+\n/gm,'').replace(/export /g,'').replace("new URL('./pcm-worker.ts',import.meta.url)","new URL('/convert-worker.js',location.href)")+'\nObject.assign(window,{mixTimelinePcmAsync});','convert-host.ts',{loader:'ts',target:'es2022'});
 await page.route('**/convert-worker.js',r=>r.fulfill({contentType:'text/javascript',body:worker.code}));let created=0,closed=0;page.on('worker',w=>{created++;w.on('close',()=>closed++);});await page.goto('/');await page.addScriptTag({content:host.code});
 const result=await page.evaluate(async()=>{
  const api=window as unknown as {mixTimelinePcmAsync:typeof import('../../packages/audio/src/pcm-async').mixTimelinePcmAsync};
  const clips=[{startFrame:0,sampleRate:8000,channels:[new Float32Array([0.5,-0.5])]},{startFrame:0,sampleRate:8000,channels:[new Float32Array([0.25,1]),new Float32Array([-0.25,-1])]}],options={startFrame:0,endFrame:2,fps:8000,sampleRate:8000,channelCount:1 as const};
  let rejected=false;try{await api.mixTimelinePcmAsync(clips,options);}catch{rejected=true;}
  const mono=await api.mixTimelinePcmAsync(clips,{...options,convertChannels:true}),stereo=await api.mixTimelinePcmAsync(clips,{...options,channelCount:2,convertChannels:true});
  const fading={startFrame:0,sampleRate:8000,channels:[new Float32Array([1,1,1,1])],fadeInSamples:3,fadeOutSamples:2};
  const pending=api.mixTimelinePcmAsync([fading],{...options,endFrame:4});fading.fadeInSamples=0;fading.fadeOutSamples=0;const faded=await pending;
  return {rejected,mono:mono.channels.map(c=>Array.from(c)),stereo:stereo.channels.map(c=>Array.from(c)),input:clips[0].channels[0].length,faded:Array.from(faded.channels[0])};
 });
 expect(result).toEqual({rejected:true,mono:[[0.5,-0.5]],stereo:[[0.75,0.5],[0.25,-1]],input:2,faded:[0,0.5,1,0]});await expect.poll(()=>closed).toBe(created);expect(created).toBe(3);
});

test('saved audio output channels convert mixed assets and invalidate prepared downloads',async({page})=>{
 test.skip(!process.env.SPLASH_TEST_LICENSE,'WAV download requires the isolated licensing fixture.');
 await page.addInitScript(token=>localStorage.setItem('splash-license-v1',token),process.env.SPLASH_TEST_LICENSE!);
 const p=newProject();p.fps=24;p.duration=48;p.assets=[{id:'a',path:'assets/audio/a.wav',audio:{name:'A',format:'pcm16-wav',sampleRate:8000,channels:1,frames:8000}},{id:'b',path:'assets/audio/b.wav',audio:{name:'B',format:'pcm16-wav',sampleRate:8000,channels:2,frames:8000}}];p.audioClips=p.assets.map(a=>({id:'clip-'+a.id,assetId:a.id,startFrame:0,offsetSamples:0,gain:1}));
 await page.addInitScript(p=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project:p,folder:null,manifest:null})),p);await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview saved audio...',exact:true}).click();
 await page.getByLabel('WAV for assets/audio/a.wav').setInputFiles({name:'a.wav',mimeType:'audio/wav',buffer:Buffer.from(pcm16WavFixture([Array(8000).fill(16384)]))});await page.getByLabel('WAV for assets/audio/b.wav').setInputFiles({name:'b.wav',mimeType:'audio/wav',buffer:Buffer.from(pcm16WavFixture([Array(8000).fill(8192),Array(8000).fill(-8192)]))});const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
 for(const mode of ['source','stereo','mono']){
  await page.getByLabel('Audio output channels').selectOption(mode);await expect(page.getByRole('button',{name:'Download prepared WAV',exact:true})).toBeDisabled();await page.getByRole('button',{name:'Prepare audio',exact:true}).click();await expect(page.getByText(/Audio prepared. Playback starts/)).toBeVisible();
  const pending=page.waitForEvent('download');await page.getByRole('button',{name:'Download prepared WAV',exact:true}).click();const decoded=decodePcm16Wav(new Uint8Array(await fs.readFile((await (await pending).path())!)));expect(decoded.channels.map(c=>c[0])).toEqual(mode==='mono'?[0.5]:[0.75,0.25]);expect(decoded.frames).toBe(16000);expect(decoded.channels.every(c=>c[8000]===0)).toBe(true);
  await page.getByRole('button',{name:'Play audio',exact:true}).click();
  await expect(page.getByRole('dialog',{name:'Preview audio',exact:true}).getByRole('status')).toHaveText('Playing audio.');
 }
 await page.getByLabel('Audio output channels').selectOption('source');await expect(page.getByRole('button',{name:'Pause audio',exact:true})).toBeDisabled();await expect(page.getByRole('button',{name:'Download prepared WAV',exact:true})).toBeDisabled();expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
 await page.getByRole('button',{name:'Close dialog',exact:true}).click();await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview saved audio...',exact:true}).click();await expect(page.getByLabel('Audio output channels')).toHaveValue('source');
});

test('transient audio fades download endpoint samples and reject oversized source fades',async({page})=>{
 await page.goto('/');await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview audio...',exact:true}).click();await page.getByLabel('PCM16 WAV file').setInputFiles({name:'level.wav',mimeType:'audio/wav',buffer:Buffer.from(pcm16WavFixture([Array(8000).fill(16384)]))});const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
 await page.getByLabel('Audio fade in (ms)').fill('500');await page.getByLabel('Audio fade out (ms)').fill('500');await page.getByLabel('Audio fade out (ms)').blur();await page.getByRole('button',{name:'Prepare audio',exact:true}).click();await expect(page.getByText(/Audio prepared. Playback starts/)).toBeVisible();
 const pending=page.waitForEvent('download');await page.getByRole('button',{name:'Download prepared WAV',exact:true}).click();const decoded=decodePcm16Wav(new Uint8Array(await fs.readFile((await (await pending).path())!)));expect([0,3999,4000,7999,8000].map(i=>decoded.channels[0][i])).toEqual([0,0.5,0.5,0,0]);expect(decoded.channels[0][2000]).toBe(Math.round(Math.fround(0.5*2000/3999)*32768)/32768);
 await page.getByRole('button',{name:'Play audio',exact:true}).click();await expect(page.getByRole('status')).toHaveText('Playing audio.');await page.getByLabel('Audio fade in (ms)').fill('1001');await page.getByLabel('Audio fade in (ms)').blur();await expect(page.getByRole('button',{name:'Pause audio',exact:true})).toBeDisabled();await expect(page.getByRole('button',{name:'Download prepared WAV',exact:true})).toBeDisabled();await page.getByRole('button',{name:'Prepare audio',exact:true}).click();await expect(page.getByRole('alert')).toContainText('fade lengths');
 await page.getByLabel('Audio fade in (ms)').fill('0');await page.getByLabel('Audio fade in (ms)').blur();await page.getByRole('button',{name:'Prepare audio',exact:true}).click();await expect(page.getByText(/Audio prepared. Playback starts/)).toBeVisible();expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
});

test('saved fade metadata survives recovery and controls production WAV samples',async({page})=>{
 const p=newProject();p.assets=[{id:'a',path:'assets/audio/a.wav',audio:{name:'A',format:'pcm16-wav',sampleRate:8000,channels:1,frames:8000}}];p.audioClips=[{id:'clip',assetId:'a',startFrame:0,offsetSamples:0,gain:1,fadeInSamples:4000,fadeOutSamples:4000}];
 await page.addInitScript(p=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project:p,folder:null,manifest:null})),p);await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview saved audio...',exact:true}).click();await page.getByLabel('WAV for assets/audio/a.wav').setInputFiles({name:'a.wav',mimeType:'audio/wav',buffer:Buffer.from(pcm16WavFixture([Array(8000).fill(16384)]))});const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
 await page.getByRole('button',{name:'Prepare audio',exact:true}).click();await expect(page.getByText(/Audio prepared. Playback starts/)).toBeVisible();const pending=page.waitForEvent('download');await page.getByRole('button',{name:'Download prepared WAV',exact:true}).click();const decoded=decodePcm16Wav(new Uint8Array(await fs.readFile((await (await pending).path())!)));expect([0,3999,4000,7999].map(i=>decoded.channels[0][i])).toEqual([0,0.5,0.5,0]);expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
});

test('offline PCM resampling preserves duration stereo and caller snapshots in Chromium',async({page})=>{
 const source=(await fs.readFile('packages/audio/src/resample.ts','utf8')).replace(/export /g,'')+'\nObject.assign(window,{resamplePcm});',bundle=await transformWithEsbuild(source,'resample-test.ts',{loader:'ts',target:'es2022'});await page.goto('/');await page.addScriptTag({content:bundle.code});
 const result=await page.evaluate(async()=>{
  const api=window as unknown as {resamplePcm:typeof import('../../packages/audio/src/resample').resamplePcm};
  const left=new Float32Array(8000).fill(0.25),right=new Float32Array(8000).fill(-0.5),pending=api.resamplePcm([left,right],8000,16000);left.fill(0);right.fill(0);const up=await pending,down=await api.resamplePcm(up.channels,16000,8000);
  const error=(channels:Float32Array[])=>channels.map((c,i)=>Math.max(...Array.from(c.slice(500,-500),v=>Math.abs(v-(i===0?0.25:-0.5)))));
  return {upFrames:up.frames,downFrames:down.frames,upRate:up.sampleRate,downRate:down.sampleRate,upError:error(up.channels),downError:error(down.channels),caller:left.length};
 });
 expect(result.upFrames).toBe(16000);expect(result.downFrames).toBe(8000);expect(result.upRate).toBe(16000);expect(result.downRate).toBe(8000);expect(result.caller).toBe(8000);for(const error of [...result.upError,...result.downError])expect(error).toBeLessThan(0.0001);
});

test('transient resampling exports selected timing and mapped fades through production assets',async({page})=>{
 await page.goto('/');await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview audio...',exact:true}).click();await page.getByLabel('PCM16 WAV file').setInputFiles({name:'level.wav',mimeType:'audio/wav',buffer:Buffer.from(pcm16WavFixture([Array(8000).fill(16384)]))});const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
 await page.getByLabel('Audio output sample rate').selectOption('16000');await page.getByLabel('Audio fade out (ms)').fill('500');await page.getByLabel('Audio range first frame').fill('13');await page.getByLabel('Audio range last frame').fill('24');await page.getByLabel('Audio range last frame').blur();await page.getByRole('button',{name:'Prepare audio',exact:true}).click();await expect(page.getByText(/Resampled 8000 to 16000 Hz/)).toBeVisible();
 const pending=page.waitForEvent('download');await page.getByRole('button',{name:'Download prepared WAV',exact:true}).click();const decoded=decodePcm16Wav(new Uint8Array(await fs.readFile((await (await pending).path())!)));expect(decoded.sampleRate).toBe(16000);expect(decoded.frames).toBe(8000);expect(decoded.channels[0][7999]).toBe(0);expect(decoded.channels[0][0]).toBeCloseTo(0.5,4);expect(decoded.channels[0][4000]).toBeCloseTo(0.5*3999/7999,4);
 await page.getByRole('button',{name:'Play audio',exact:true}).click();await expect(page.getByRole('status')).toHaveText('Playing audio.');await page.getByLabel('Audio output sample rate').selectOption('source');await expect(page.getByRole('button',{name:'Pause audio',exact:true})).toBeDisabled();await expect(page.getByRole('button',{name:'Download prepared WAV',exact:true})).toBeDisabled();await page.getByRole('button',{name:'Prepare audio',exact:true}).click();await expect(page.getByText(/Audio prepared. Playback starts/)).toBeVisible();await expect(page.getByText(/Resampled 8000/)).toHaveCount(0);expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
});

test('changing transient rate discards a late offline render and permits source-rate retry',async({page})=>{
 await page.addInitScript(()=>{const Native=window.OfflineAudioContext;Object.assign(window,{OfflineAudioContext:class extends Native{startRendering(){return super.startRendering().then(buffer=>new Promise<AudioBuffer>(resolve=>{Object.assign(window,{releaseResample:()=>resolve(buffer),resampleReady:true});}));}}});});
 await page.goto('/');await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview audio...',exact:true}).click();await page.getByLabel('PCM16 WAV file').setInputFiles({name:'silent.wav',mimeType:'audio/wav',buffer:Buffer.from(pcm16WavFixture([Array(8000).fill(0)]))});await page.getByLabel('Audio output sample rate').selectOption('16000');await page.getByRole('button',{name:'Prepare audio',exact:true}).click();await expect.poll(()=>page.evaluate(()=>Reflect.get(window,'resampleReady'))).toBe(true);
 await page.getByLabel('Audio output sample rate').selectOption('source');await page.evaluate(()=>Reflect.get(window,'releaseResample')());await page.waitForTimeout(50);await expect(page.getByRole('button',{name:'Play audio',exact:true})).toBeDisabled();await expect(page.getByRole('button',{name:'Download prepared WAV',exact:true})).toBeDisabled();await expect(page.getByText(/Resampled 8000/)).toHaveCount(0);
 await page.getByRole('button',{name:'Prepare audio',exact:true}).click();await expect(page.getByText(/Audio prepared. Playback starts/)).toBeVisible();
});

test('saved mixed-rate preparation maps offsets and fades through actual offline conversion',async({page})=>{
 const {build}=await import('vite');const bundle=await build({configFile:false,logLevel:'silent',build:{write:false,minify:false,lib:{entry:'packages/audio/src/project-preview.ts',formats:['es'],fileName:()=> 'mixed-project-audio.js'},rollupOptions:{output:{assetFileNames:'[name][extname]'}}}});
 const outputs=(Array.isArray(bundle)?bundle:[bundle]).flatMap(r=>'output' in r?r.output:[]);for(const output of outputs)await page.route(`**/${output.fileName}`,r=>r.fulfill({contentType:'text/javascript',body:output.type==='chunk'?output.code:typeof output.source==='string'?output.source:Buffer.from(output.source)}));let created=0,closed=0;page.on('worker',w=>{created++;w.on('close',()=>closed++);});await page.goto('/');
 const p=newProject();p.duration=24;p.assets=[{id:'a',path:'assets/audio/a.wav',audio:{name:'A',format:'pcm16-wav',sampleRate:8000,channels:1,frames:8000}},{id:'b',path:'assets/audio/b.wav',audio:{name:'B',format:'pcm16-wav',sampleRate:16000,channels:1,frames:16000}}];p.audioClips=[{id:'ca',assetId:'a',startFrame:0,offsetSamples:4000,gain:1,fadeInSamples:800,fadeOutSamples:800},{id:'cb',assetId:'b',startFrame:0,offsetSamples:8000,gain:1}];
 const result=await page.evaluate(async({project,a,b})=>{
  const url='/mixed-project-audio.js',{prepareProjectAudio}=await import(url) as typeof import('../../packages/audio/src/project-preview');let loads=0;const load=async(path:string)=>{loads++;return new Blob([new Uint8Array(path.endsWith('a.wav')?a:b)]);};let rejected=false;try{await prepareProjectAudio(project,load);}catch{rejected=true;}const initialLoads=loads;
  const mixed=await prepareProjectAudio(project,load,{sampleRate:16000});return {rejected,initialLoads,loads,frames:mixed.channels[0].length,samples:[0,1600,7999,8000].map(i=>mixed.channels[0][i]),converted:mixed.resampling.assets};
 },{project:p,a:Array.from(pcm16WavFixture([Array(8000).fill(16384)])),b:Array.from(pcm16WavFixture([Array(16000).fill(8192)],16000))});
 expect(result.rejected).toBe(true);expect(result.initialLoads).toBe(0);expect(result.loads).toBe(2);expect(result.frames).toBe(16000);expect(result.converted).toBe(1);expect(result.samples[0]).toBe(0.25);expect(result.samples[1]).toBeCloseTo(0.75,4);expect(result.samples.slice(2)).toEqual([0.25,0]);await expect.poll(()=>closed).toBe(created);
});

test('saved preview resamples mixed-rate clips with mapped fades and unchanged recovery',async({page})=>{
 test.skip(!process.env.SPLASH_TEST_LICENSE,'WAV download requires the isolated licensing fixture.');
 await page.addInitScript(token=>localStorage.setItem('splash-license-v1',token),process.env.SPLASH_TEST_LICENSE!);
 const p=newProject();p.duration=24;p.assets=[{id:'a',path:'assets/audio/a.wav',audio:{name:'A',format:'pcm16-wav',sampleRate:8000,channels:1,frames:8000}},{id:'b',path:'assets/audio/b.wav',audio:{name:'B',format:'pcm16-wav',sampleRate:16000,channels:1,frames:16000}}];p.audioClips=[{id:'ca',assetId:'a',startFrame:0,offsetSamples:4000,gain:1,fadeInSamples:800,fadeOutSamples:800},{id:'cb',assetId:'b',startFrame:0,offsetSamples:8000,gain:1}];
 await page.addInitScript(p=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project:p,folder:null,manifest:null})),p);await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview saved audio...',exact:true}).click();
 for(const [name,rate,value] of [['a',8000,16384],['b',16000,8192]] as const)await page.getByLabel(`WAV for assets/audio/${name}.wav`).setInputFiles({name:name+'.wav',mimeType:'audio/wav',buffer:Buffer.from(pcm16WavFixture([Array(rate).fill(value)],rate))});const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
 await page.getByRole('button',{name:'Prepare audio',exact:true}).click();
 await expect(page.getByText(/Resampled 2 saved assets to 48000 Hz/)).toBeVisible();
 await page.getByLabel('Audio output sample rate').selectOption('16000');
 await expect(page.getByRole('button',{name:'Download prepared WAV',exact:true})).toBeDisabled();
 await page.getByRole('button',{name:'Prepare audio',exact:true}).click();
 await expect(page.getByText(/Resampled 1 saved asset to 16000 Hz/)).toBeVisible();
 const pending=page.waitForEvent('download');await page.getByRole('button',{name:'Download prepared WAV',exact:true}).click();const decoded=decodePcm16Wav(new Uint8Array(await fs.readFile((await (await pending).path())!)));expect(decoded.sampleRate).toBe(16000);expect(decoded.frames).toBe(16000);expect(decoded.channels[0][0]).toBe(0.25);expect(decoded.channels[0][1600]).toBeCloseTo(0.75,4);expect([7999,8000].map(i=>decoded.channels[0][i])).toEqual([0.25,0]);
 await page.getByRole('button',{name:'Play audio',exact:true}).click();
 await expect(page.getByRole('dialog',{name:'Preview audio',exact:true}).getByRole('status')).toHaveText('Playing audio.');
 await page.getByLabel('Audio output sample rate').selectOption('source');await expect(page.getByRole('button',{name:'Pause audio',exact:true})).toBeDisabled();await expect(page.getByRole('button',{name:'Download prepared WAV',exact:true})).toBeDisabled();await expect(page.getByText(/Resampled 1 saved asset/)).toHaveCount(0);expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
});
test('detached frame replay preserves nested clocks across skips and backward seeks',async({page})=>{
 const {build}=await import('vite');const bundle=await build({configFile:false,logLevel:'silent',build:{write:false,minify:false,lib:{entry:'apps/editor/src/frame-replay.ts',formats:['es'],fileName:()=> 'frame-replay-test.js'}}});
 const outputs=(Array.isArray(bundle)?bundle:[bundle]).flatMap(r=>'output' in r?r.output:[]);for(const output of outputs)await page.route(`**/${output.fileName}`,r=>r.fulfill({contentType:'text/javascript',body:output.type==='chunk'?output.code:typeof output.source==='string'?output.source:Buffer.from(output.source)}));await page.goto('/');
 const p=newProject();p.width=p.height=40;p.duration=8;p.fps=30;
 const art:Vector={id:'art',kind:'rectangle',x:0,y:0,width:20,height:20,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};
 p.symbols=[{id:'leaf',name:'Leaf',width:20,height:20,shapes:[art],timeline:{duration:3,keys:[{frame:1,shapes:[{...art,fill:'#00ff00'}]},{frame:2,shapes:[{...art,fill:'#0000ff'}]}]}}];
 p.layers[0].keys=[{frame:0,shapes:[{...art,id:'instance',kind:'symbol',symbolId:'leaf',symbolPlayback:{mode:'movie',firstFrame:0}}]}];p.frameScripts=[{frame:0,source:'throw new Error("inert");'}];
 const result=await page.evaluate(async project=>{
  const url='/frame-replay-test.js',{createFrameReplay}=await import(url) as typeof import('../../apps/editor/src/frame-replay');
  const session=createFrameReplay(project);project.symbols![0].timeline!.keys[0].shapes[0].fill='#ffffff';
  const rgb=(image:ImageData)=>Array.from(image.data.slice((5*40+5)*4,(5*40+5)*4+3));
  const first=session.seek(0);let concurrent=false;try{await session.seek(1);}catch{concurrent=true;}
  const colors=[rgb(await first),rgb(await session.seek(5)),rgb(await session.seek(5)),rgb(await session.seek(1)),rgb(await session.seek(4))];
  let invalid=false;try{await session.seek(-1);}catch{invalid=true;}colors.push(rgb(await session.seek(4)));session.dispose();session.dispose();
  let disposed=false;try{await session.seek(0);}catch{disposed=true;}
  const controller=new AbortController(),cancelled=createFrameReplay(project,{signal:controller.signal});const pending=cancelled.seek(0);controller.abort();let aborted=false;try{await pending;}catch{aborted=true;}
  const timed=createFrameReplay(project,{timeoutMs:0.001});let timeout=false;try{await timed.seek(7);}catch{timeout=true;}
  return {colors,concurrent,invalid,disposed,aborted,timeout,hosts:document.querySelectorAll('iframe[title="Detached frame replay"]').length};
 },p);
 expect(result).toEqual({colors:[[255,0,0],[0,0,255],[0,0,255],[0,255,0],[0,255,0],[0,255,0]],concurrent:true,invalid:true,disposed:true,aborted:true,timeout:true,hosts:0});
});
test('presentation coordinator publishes only the latest detached frame and disposes pending replay',async({page})=>{
 const {build}=await import('vite');const bundle=await build({configFile:false,logLevel:'silent',build:{write:false,minify:false,lib:{entry:'apps/editor/src/frame-presentation.ts',formats:['es'],fileName:()=> 'frame-presentation-test.js'}}});
 const outputs=(Array.isArray(bundle)?bundle:[bundle]).flatMap(r=>'output' in r?r.output:[]);for(const output of outputs)await page.route(`**/${output.fileName}`,r=>r.fulfill({contentType:'text/javascript',body:output.type==='chunk'?output.code:typeof output.source==='string'?output.source:Buffer.from(output.source)}));await page.goto('/');
 const p=newProject();p.width=p.height=40;p.duration=8;const art:Vector={id:'art',kind:'rectangle',x:0,y:0,width:20,height:20,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};p.layers[0].keys=[{frame:0,shapes:[art]},{frame:1,shapes:[{...art,fill:'#00ff00'}]}];
 const result=await page.evaluate(async project=>{
  const url='/frame-presentation-test.js',{createFramePresentation}=await import(url) as typeof import('../../apps/editor/src/frame-presentation');const seen:number[]=[],colors:number[][]=[];let complete!:()=>void,failed!:(error:unknown)=>void;const ready=new Promise<void>((resolve,reject)=>{complete=resolve;failed=reject;});
  const session=createFramePresentation(project,(frame,pixels)=>{seen.push(frame);colors.push(Array.from(pixels.data.slice((5*40+5)*4,(5*40+5)*4+3)));complete();},failed);
  session.request(0);session.request(5);session.request(1);await ready;session.dispose();
  const cancelled=createFramePresentation(project,()=>seen.push(99),failed);cancelled.request(0);cancelled.dispose();await new Promise(resolve=>setTimeout(resolve,50));return {seen,colors,hosts:document.querySelectorAll('iframe[title="Detached frame replay"]').length};
 },p);expect(result).toEqual({seen:[1],colors:[[0,255,0]],hosts:0});
});
test('audio animation preview follows nested frames and cleans stop source changes and close',async({page})=>{
 const p=newProject();p.width=p.height=40;p.duration=48;p.fps=24;
 const art:Vector={id:'art',kind:'rectangle',x:0,y:0,width:20,height:20,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};p.symbols=[{id:'leaf',name:'Leaf',width:20,height:20,shapes:[art],timeline:{duration:3,keys:[{frame:1,shapes:[{...art,fill:'#00ff00'}]},{frame:2,shapes:[{...art,fill:'#0000ff'}]}]}}];p.layers[0].keys=[{frame:0,shapes:[{...art,id:'instance',kind:'symbol',symbolId:'leaf',symbolPlayback:{mode:'movie',firstFrame:0}}]}];p.frameScripts=[{frame:0,source:'throw new Error("must remain inert");'}];
 await page.addInitScript(p=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project:p,folder:null,manifest:null})),p);await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
 await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview audio...',exact:true}).click();await page.getByLabel('PCM16 WAV file').setInputFiles({name:'silence.wav',mimeType:'audio/wav',buffer:Buffer.from(pcm16WavFixture([Array(16000).fill(0)]))});await page.getByRole('button',{name:'Prepare audio',exact:true}).click();await expect(page.getByText(/Audio prepared. Playback starts/)).toBeVisible();await expect(page.getByLabel('Audio animation preview')).toHaveCount(0);
 await page.getByLabel('Show animation with audio').check();await expect(page.getByLabel('Audio animation frame',{exact:true})).toHaveText('Animation frame 1');
 const rgb=()=>page.getByLabel('Audio animation preview',{exact:true}).evaluate(c=>Array.from((c as HTMLCanvasElement).getContext('2d')!.getImageData(5,5,1,1).data.slice(0,3)));expect(await rgb()).toEqual([255,0,0]);
 for(const [frame,color] of [[6,[0,0,255]],[2,[0,255,0]]] as const){await page.getByLabel('Audio seek frame',{exact:true}).fill(String(frame));await page.getByRole('button',{name:'Seek audio and pause',exact:true}).click();await expect(page.getByLabel('Audio animation frame',{exact:true})).toHaveText(`Animation frame ${frame}`);expect(await rgb()).toEqual(color);}
 await page.getByRole('button',{name:'Play audio',exact:true}).click();await expect(page.getByRole('status')).toHaveText('Playing audio.');await page.getByRole('button',{name:'Pause audio',exact:true}).click();const position=await page.getByLabel('Audio playback position').textContent();const frame=Number(position!.match(/Audio frame (\d+)/)![1]);await expect(page.getByLabel('Audio animation frame',{exact:true})).toHaveText(`Animation frame ${frame}`);
 await page.getByRole('button',{name:'Stop audio',exact:true}).click();await expect(page.getByLabel('Audio animation frame',{exact:true})).toContainText('No animation');await expect(page.locator('iframe[title="Detached frame replay"]')).toHaveCount(0);
 await page.getByRole('button',{name:'Seek audio and pause',exact:true}).click();await expect(page.getByLabel('Audio animation frame',{exact:true})).toHaveText('Animation frame 1');await page.getByLabel('Audio output sample rate').selectOption('16000');await expect(page.locator('iframe[title="Detached frame replay"]')).toHaveCount(0);await expect(page.getByLabel('Audio animation frame',{exact:true})).toContainText('No animation');
 await page.getByRole('button',{name:'Prepare audio',exact:true}).click();await expect(page.getByLabel('Audio animation frame',{exact:true})).toHaveText('Animation frame 1');await page.getByRole('button',{name:'Close dialog',exact:true}).click();await expect(page.locator('iframe[title="Detached frame replay"]')).toHaveCount(0);expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
});
for(const pattern of ['solid','alternating','ramp','noise'])test(`GIF dictionary LZW independently decodes ${pattern}`,async({page})=>{
 const size=65536,pixels=new Uint8Array(size),palette=new Uint8Array(768);let seed=12345;
 for(let i=0;i<256;i++)palette.set([i,i,i],i*3);for(let i=0;i<size;i++){seed=(Math.imul(seed,1664525)+1013904223)>>>0;pixels[i]=pattern==='solid'?127:pattern==='alternating'?i%2:pattern==='ramp'?i%256:seed>>>24;}
 const settings={width:256,height:256,palette,frames:[{pixels,delayCentiseconds:7}]};const literal=encodeIndexedGif(settings),compressed=encodeIndexedGif({...settings,compression:'dictionary'});const chunks:Uint8Array[]=[];const encoder=createIndexedGifChunkEncoder({...settings,frameCount:1,compression:'dictionary'},chunk=>{chunks.push(chunk);},compressed.length,7);encoder.append(settings.frames[0]);encoder.finish();expect(new Uint8Array(chunks.flatMap(c=>Array.from(c)))).toEqual(compressed);
 if(pattern!=='noise')expect(compressed.length).toBeLessThan(literal.length/4);await page.goto('/');
 const decoded=await page.evaluate(async bytes=>{const Decoder=(globalThis as unknown as {ImageDecoder:new(options:{data:Uint8Array;type:string})=>{tracks:{ready:Promise<void>};decode:(options:{frameIndex:number})=>Promise<{image:VideoFrame}>;close:()=>void}}).ImageDecoder;const decoder=new Decoder({data:new Uint8Array(bytes),type:'image/gif'});try{await decoder.tracks.ready;const {image}=await decoder.decode({frameIndex:0});try{const c=document.createElement('canvas');c.width=c.height=256;const ctx=c.getContext('2d')!;ctx.drawImage(image,0,0);const rgba=ctx.getImageData(0,0,256,256).data;return {duration:image.duration,gray:Array.from({length:65536},(_,i)=>rgba[i*4]),opaque:rgba.every((value,i)=>i%4!==3||value===255)};}finally{image.close();}}finally{decoder.close();}},Array.from(compressed));
 expect(decoded.gray).toEqual(Array.from(pixels));expect(decoded.opaque).toBe(true);expect(decoded.duration).toBe(70000);
});
for(const mode of ['complete','chunk','failure','cancel'] as const)test(`compressed GIF worker ${mode} preserves output and cleanup`,async({page})=>{
 const {build}=await import('vite');const name=mode==='complete'?'gif-stream-async':'gif-chunk-async';const bundle=await build({configFile:false,logLevel:'silent',build:{write:false,minify:false,lib:{entry:`packages/export-video/src/${name}.ts`,formats:['es'],fileName:()=> 'compressed-host.js'},rollupOptions:{output:{assetFileNames:'[name][extname]'}}}});const outputs=(Array.isArray(bundle)?bundle:[bundle]).flatMap(r=>'output' in r?r.output:[]);for(const output of outputs)await page.route(`**/${output.fileName}`,r=>r.fulfill({contentType:'text/javascript',body:output.type==='chunk'?output.code:typeof output.source==='string'?output.source:Buffer.from(output.source)}));let created=0,closed=0;page.on('worker',w=>{created++;w.on('close',()=>closed++);});await page.goto('/');
 const expected=encodeIndexedGif(prepareRgbaGif({width:4096,height:1,frames:[new Uint8Array(4096*4).fill(255)],fps:24,matte:[0,0,0],transparent:false,compression:'dictionary'}).animation);
 const result=await page.evaluate(async({mode,budget})=>{
  const url='/compressed-host.js',api=await import(url) as typeof import('../../packages/export-video/src/gif-stream-async')&typeof import('../../packages/export-video/src/gif-chunk-async');const settings={width:4096,height:1,frameCount:1,fps:24,matte:[0,0,0] as [number,number,number],transparent:false,compression:'dictionary' as const},controller=new AbortController(),chunks:Uint8Array[]=[];let aborted=0;
  const sink={write:async(c:Uint8Array)=>{chunks.push(c);await new Promise(r=>setTimeout(r,1));if(mode==='failure')throw new Error('compressed sink failure');if(mode==='cancel')controller.abort(new Error('compressed cancel'));},abort:()=>{aborted++;chunks.length=0;}};
  const opening=mode==='complete'?api.openGifStream(settings,{maxBytes:budget,signal:controller.signal}):api.openGifChunkStream(settings,sink,{maxBytes:budget,signal:controller.signal});Object.assign(settings,{compression:'literal'});const stream=await opening;
  try{await stream.analyze(new Uint8Array(4096*4).fill(255),true);await stream.seal();await stream.index(new Uint8Array(4096*4).fill(255),true);const done=await stream.finish();return {bytes:Array.from('bytes' in done?done.bytes:new Uint8Array(chunks.flatMap(c=>Array.from(c)))),aborted};}
  catch(e){await stream.dispose();return {error:String(e),aborted,remaining:chunks.length};}finally{await stream.dispose();}
 },{mode,budget:expected.length});if(mode==='complete'||mode==='chunk'){expect(result.bytes).toEqual(Array.from(expected));expect(result.aborted).toBe(0);}else{expect(result.error).toContain(mode==='failure'?'compressed sink failure':'compressed cancel');expect(result.aborted).toBe(1);expect(result.remaining).toBe(0);}await expect.poll(()=>closed).toBe(created);
});
test('fine preserved waypoint split uses the full aggregate budget in editor history',async({page})=>{
 const project=newProject();project.duration=513;const shape:Vector={id:'fine-split',kind:'rectangle',x:20,y:30,width:20,height:20,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};project.layers[0].keys=[{frame:0,shapes:[shape]},{frame:512,shapes:[{...shape,x:100}]}];createBasicMotionSpan(project,[project.layers[0].id],0,512,'linear',undefined,{startX:0,startY:0,endX:0,endY:0,curvedWaypoints:true,waypoints:[{x:20,y:30}]});
 await page.addInitScript(project=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null})),project);await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
 const box=(await page.getByLabel('Timeline frames').boundingBox())!;await page.mouse.click(box.x+9,box.y+40);await page.keyboard.down('Shift');await page.mouse.click(box.x+81,box.y+40);await page.keyboard.up('Shift');
 await page.getByRole('button',{name:'Select remembered frames 1–513',exact:true}).click();await page.getByLabel('Remembered motion split frame',{exact:true}).fill('3');await page.getByLabel('Preserve simple motion when splitting',{exact:true}).check();await page.getByRole('button',{name:'Split and regenerate remembered motion',exact:true}).click();await expect(page.getByRole('button',{name:'Select remembered frames 3–513',exact:true})).toBeVisible();
 const read=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);const saved=await read();expect(saved.layers[0].keys).toEqual(project.layers[0].keys);expect(saved.layers[0].motionSpans).toHaveLength(2);
 await page.getByLabel('Drawing stage').focus();await page.keyboard.press('Control+z');expect(await read()).toEqual(project);await page.keyboard.press('Control+Shift+z');expect(await read()).toEqual(saved);
});

test('multiple preserved cuts publish one editor history step and reject invalid drafts',async({page})=>{
 const project=newProject();project.duration=20;const shape:Vector={id:'multi-cut',kind:'rectangle',x:0,y:0,width:10,height:10,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};project.layers[0].keys=[{frame:0,shapes:[shape]},{frame:16,shapes:[{...shape,x:64}]}];createBasicMotionSpan(project,[project.layers[0].id],0,16,'linear',undefined,{startX:0,startY:0,endX:0,endY:0,curvedWaypoints:true,waypoints:[{x:32,y:32}]});
 await page.addInitScript(project=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null})),project);await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
 const box=(await page.getByLabel('Timeline frames').boundingBox())!;await page.mouse.click(box.x+9,box.y+40);await page.keyboard.down('Shift');await page.mouse.click(box.x+81,box.y+40);await page.keyboard.up('Shift');await page.getByRole('button',{name:'Select remembered frames 1–17',exact:true}).click();
 const read=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);const input=page.getByLabel('Remembered motion cut frames',{exact:true});
 for(const invalid of ['5,,9','9,5','5,6','5.5','9007199254740992']){await input.fill(invalid);await page.getByRole('button',{name:'Subdivide remembered motion',exact:true}).click();expect(await read()).toEqual(project);await expect(input).toHaveValue(invalid);}
 await input.fill('5, 9, 13');await page.getByRole('button',{name:'Subdivide remembered motion',exact:true}).click();await expect(page.getByRole('button',{name:'Select remembered frames 13–17',exact:true})).toBeVisible();const saved=await read();expect(saved.layers[0].keys).toEqual(project.layers[0].keys);expect(saved.layers[0].motionSpans!.map(s=>[s.start,s.end])).toEqual([[0,4],[4,8],[8,12],[12,16]]);
 await page.getByLabel('Drawing stage').focus();await page.keyboard.press('Control+z');expect(await read()).toEqual(project);await page.keyboard.press('Control+Shift+z');expect(await read()).toEqual(saved);
});

test('IVF frames carry real VP8 packets and rational timestamps into Chromium decoding',async({page})=>{
 await page.goto('/');const packets=await page.evaluate(async()=>{
  const chunks:number[][]=[];let failure:Error|undefined;const encoder=new VideoEncoder({output:chunk=>{const bytes=new Uint8Array(chunk.byteLength);chunk.copyTo(bytes);chunks.push(Array.from(bytes));},error:e=>{failure=e;}});
  try{encoder.configure({codec:'vp8',width:32,height:32,bitrate:1000000,framerate:30000/1001});const canvas=document.createElement('canvas');canvas.width=canvas.height=32;const context=canvas.getContext('2d')!;
   for(let i=0;i<2;i++){context.fillStyle=i?'#0000ff':'#ff0000';context.fillRect(0,0,32,32);const frame=new VideoFrame(canvas,{timestamp:Math.round(i*1001000/30)});try{encoder.encode(frame,{keyFrame:true});}finally{frame.close();}}
   await encoder.flush();if(failure)throw failure;return chunks;
  }finally{encoder.close();}
 });expect(packets).toHaveLength(2);const chunks:Uint8Array[]=[];const writer=createIvfWriter({codec:'vp8',width:32,height:32,frameCount:2,rate:30000,scale:1001},b=>{chunks.push(b);});for(const packet of packets)writer.append(new Uint8Array(packet));const receipt=writer.finish();const bytes=new Uint8Array(chunks.flatMap(c=>Array.from(c)));expect(receipt.byteLength).toBe(bytes.length);
 const decoded=await page.evaluate(async data=>{
  const bytes=new Uint8Array(data),v=new DataView(bytes.buffer);if(String.fromCharCode(...bytes.slice(0,4))!=='DKIF'||v.getUint16(6,true)!==32||String.fromCharCode(...bytes.slice(8,12))!=='VP80')throw Error('Invalid IVF header');
  const rate=v.getUint32(16,true),scale=v.getUint32(20,true),count=v.getUint32(24,true),frames:{timestamp:number;rgb:number[]}[]=[];let failure:Error|undefined;
  const decoder=new VideoDecoder({output:frame=>{try{const canvas=document.createElement('canvas');canvas.width=canvas.height=32;const c=canvas.getContext('2d')!;c.drawImage(frame,0,0);frames.push({timestamp:frame.timestamp,rgb:Array.from(c.getImageData(16,16,1,1).data.slice(0,3))});}finally{frame.close();}},error:e=>{failure=e;}});
  try{decoder.configure({codec:'vp8',codedWidth:v.getUint16(12,true),codedHeight:v.getUint16(14,true)});let offset=32;
   for(let i=0;i<count;i++){const length=v.getUint32(offset,true),pts=Number(v.getBigUint64(offset+4,true));offset+=12;if(offset+length>bytes.length)throw Error('Truncated IVF packet');decoder.decode(new EncodedVideoChunk({type:'key',timestamp:Math.round(pts*scale*1000000/rate),data:bytes.slice(offset,offset+length)}));offset+=length;}
   if(offset!==bytes.length)throw Error('Unexpected trailing bytes');await decoder.flush();if(failure)throw failure;return frames;
  }finally{decoder.close();}
 },Array.from(bytes));expect(decoded.map(f=>f.timestamp)).toEqual([0,33367]);expect(decoded[0].rgb[0]).toBeGreaterThan(220);expect(decoded[0].rgb[2]).toBeLessThan(30);expect(decoded[1].rgb[2]).toBeGreaterThan(220);expect(decoded[1].rgb[0]).toBeLessThan(30);
});

test('VP8 host encodes snapshots and cleans cancellation deadline and retry',async({page})=>{
 const {build}=await import('vite');const bundle=await build({configFile:false,logLevel:'silent',build:{write:false,minify:false,lib:{entry:'packages/export-video/src/vp8.ts',formats:['es'],fileName:()=> 'vp8-host.js'}}});const outputs=(Array.isArray(bundle)?bundle:[bundle]).flatMap(r=>'output' in r?r.output:[]);for(const o of outputs)if(o.type==='chunk')await page.route(`**/${o.fileName}`,r=>r.fulfill({contentType:'text/javascript',body:o.code}));await page.goto('/');
 const result=await page.evaluate(async()=>{
  const url='/vp8-host.js',{openVp8Encoder}=await import(url) as typeof import('../../packages/export-video/src/vp8');const Native=VideoEncoder;let created=0,closed=0;globalThis.VideoEncoder=class extends Native{constructor(init:VideoEncoderInit){super(init);created++;}close(){closed++;super.close();}};
  const settings={width:32,height:32,frameCount:2,rate:30000,scale:1001,bitrate:1000000};const rgba=new Uint8Array(32*32*4);for(let i=0;i<rgba.length;i+=4){rgba[i]=rgba[i+3]=255;}
  try{
   const host=openVp8Encoder(settings);const first=host.append(rgba);for(let i=0;i<rgba.length;i+=4){rgba[i]=0;rgba[i+2]=255;}await first;await host.append(rgba);const out=host.finish();const v=new DataView(out.bytes.buffer),frames:{timestamp:number;rgb:number[]}[]=[];
   let failure:Error|undefined;const decoder=new VideoDecoder({output:f=>{try{const canvas=document.createElement('canvas');canvas.width=canvas.height=32;const c=canvas.getContext('2d')!;c.drawImage(f,0,0);frames.push({timestamp:f.timestamp,rgb:Array.from(c.getImageData(16,16,1,1).data.slice(0,3))});}finally{f.close();}},error:e=>{failure=e;}});
   try{decoder.configure({codec:'vp8',codedWidth:32,codedHeight:32});let offset=32;for(let i=0;i<2;i++){const size=v.getUint32(offset,true),pts=Number(v.getBigUint64(offset+4,true));offset+=12;decoder.decode(new EncodedVideoChunk({type:'key',timestamp:Math.round(pts*1001*1000000/30000),data:out.bytes.slice(offset,offset+size)}));offset+=size;}await decoder.flush();if(failure)throw failure;}finally{decoder.close();}
   const controller=new AbortController(),cancelled=openVp8Encoder(settings,{signal:controller.signal});const job=cancelled.append(rgba);controller.abort(Error('cancel fixture'));let cancel='';try{await job;}catch(e){cancel=String(e);}
   const timed=openVp8Encoder(settings,{timeoutMs:1});await new Promise(r=>setTimeout(r,20));let timeout='';try{timed.finish();}catch(e){timeout=String(e);}
   const retry=openVp8Encoder({...settings,frameCount:1});await retry.append(rgba);const done=retry.finish();return {frames,cancel,timeout,retry:done.frameCount,created,closed};
  }finally{globalThis.VideoEncoder=Native;}
 });expect(result.frames.map(f=>f.timestamp)).toEqual([0,33367]);expect(result.frames[0].rgb[0]).toBeGreaterThan(220);expect(result.frames[0].rgb[2]).toBeLessThan(30);expect(result.frames[1].rgb[2]).toBeGreaterThan(220);expect(result.cancel).toContain('cancel fixture');expect(result.timeout).toContain('timed out');expect(result.retry).toBe(1);expect(result.created).toBe(4);expect(result.closed).toBe(4);
});

test('detached IVF capture preserves nested selected frames and cleans cancel timeout and retry',async({page})=>{
 const {build}=await import('vite');const bundle=await build({configFile:false,logLevel:'silent',build:{write:false,minify:false,lib:{entry:'apps/editor/src/export-ivf.ts',formats:['es'],fileName:()=> 'export-ivf-test.js'}}});const outputs=(Array.isArray(bundle)?bundle:[bundle]).flatMap(r=>'output' in r?r.output:[]);for(const o of outputs)if(o.type==='chunk')await page.route(`**/${o.fileName}`,r=>r.fulfill({contentType:'text/javascript',body:o.code}));await page.goto('/');
 const p=newProject();p.width=p.height=32;p.duration=4;p.fps=29.97;const art:Vector={id:'art',kind:'rectangle',x:0,y:0,width:32,height:32,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};p.symbols=[{id:'nested',name:'Nested',width:32,height:32,shapes:[art],timeline:{duration:3,keys:[{frame:1,shapes:[{...art,fill:'#00ff00'}]},{frame:2,shapes:[{...art,fill:'#0000ff'}]}]}}];p.layers[0].keys=[{frame:0,shapes:[{...art,id:'instance',kind:'symbol',symbolId:'nested',symbolPlayback:{mode:'movie',firstFrame:0}}]}];p.frameScripts=[{frame:0,source:'throw new Error("must not execute");'}];
 const result=await page.evaluate(async original=>{
  const url='/export-ivf-test.js',{exportIVF}=await import(url) as typeof import('../../apps/editor/src/export-ivf');const work=structuredClone(original),progress:number[]=[];const settings={range:{start:1,end:2},progress:(done:number)=>{progress.push(done);work.duration=1;work.fps=1;work.symbols![0].timeline!.keys[1].shapes[0].fill='#ffffff';}};
  const out=await exportIVF(work,new AbortController().signal,settings);const v=new DataView(out.bytes.buffer),colors:number[][]=[];let failure:Error|undefined;
  const decoder=new VideoDecoder({output:frame=>{try{const canvas=document.createElement('canvas');canvas.width=canvas.height=32;const c=canvas.getContext('2d')!;c.drawImage(frame,0,0);colors.push(Array.from(c.getImageData(16,16,1,1).data.slice(0,3)));}finally{frame.close();}},error:e=>{failure=e;}});
  try{decoder.configure({codec:'vp8',codedWidth:32,codedHeight:32});let offset=32;for(let i=0;i<out.frameCount;i++){const n=v.getUint32(offset,true),pts=Number(v.getBigUint64(offset+4,true));offset+=12;decoder.decode(new EncodedVideoChunk({type:'key',timestamp:Math.round(pts*out.scale*1000000/out.rate),data:out.bytes.slice(offset,offset+n)}));offset+=n;}await decoder.flush();if(failure)throw failure;}finally{decoder.close();}
  const controller=new AbortController();let cancel='';try{await exportIVF(original,controller.signal,{progress:()=>controller.abort(Error('capture cancel'))});}catch(e){cancel=String(e);}
  let timeout='';try{await exportIVF(original,new AbortController().signal,{timeoutMs:1});}catch(e){timeout=String(e);}
  const retry=await exportIVF(original,new AbortController().signal,{range:{start:0,end:0}});
  return {colors,progress,rate:out.rate,scale:out.scale,range:[out.start,out.end],cancel,timeout,retry:retry.frameCount,hosts:document.querySelectorAll('iframe[title="Detached frame replay"]').length};
 },p);expect(result.colors).toHaveLength(2);expect(result.colors[0][1]).toBeGreaterThan(220);expect(result.colors[0][2]).toBeLessThan(30);expect(result.colors[1][2]).toBeGreaterThan(220);expect(result.colors[1][0]).toBeLessThan(30);expect(result.progress).toEqual([1,2]);expect([result.rate,result.scale]).toEqual([2997,100]);expect(result.range).toEqual([1,2]);expect(result.cancel).toContain('capture cancel');expect(result.timeout).toContain('timed out');expect(result.retry).toBe(1);expect(result.hosts).toBe(0);
});

for(const mode of ['full','selected','cancel','periodic','periodicSelected'] as const)test(`IVF download UI ${mode} preserves decoded animation and recovery`,async({page})=>{
 const periodic=mode==='periodic'||mode==='periodicSelected',selected=mode==='selected'||mode==='periodicSelected';
 const p=newProject();p.width=p.height=32;p.duration=periodic?8:3;p.fps=29.97;p.name='Video fixture';const art:Vector={id:'art',kind:'rectangle',x:0,y:0,width:32,height:32,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};p.symbols=[{id:'nested',name:'Nested',width:32,height:32,shapes:[art],timeline:{duration:3,keys:[{frame:1,shapes:[{...art,fill:'#00ff00'}]},{frame:2,shapes:[{...art,fill:'#0000ff'}]}]}}];p.layers[0].keys=[{frame:0,shapes:[{...art,id:'instance',kind:'symbol',symbolId:'nested',symbolPlayback:{mode:'movie',firstFrame:0}}]}];p.frameScripts=[{frame:0,source:'throw new Error("must remain inert");'}];
 if(periodic)for(const key of p.symbols![0].timeline!.keys)key.shapes[0].fill='#ff0000';
 if(periodic)await page.addInitScript(()=>{const original=VideoEncoder.prototype.configure;VideoEncoder.prototype.configure=function(config){(globalThis as typeof globalThis&{ivfConfigured?:number}).ivfConfigured=config.bitrate;return original.call(this,config);};});
 await page.addInitScript(p=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project:p,folder:null,manifest:null})),p);
 if(mode==='cancel')await page.addInitScript(()=>{const root=globalThis as typeof globalThis&{ivfStall?:boolean;ivfStarted?:boolean};root.ivfStall=true;const flush=VideoEncoder.prototype.flush;VideoEncoder.prototype.flush=function(){root.ivfStarted=true;return root.ivfStall?new Promise<void>(()=>{}):flush.call(this);};});
 await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));let downloads=0;page.on('download',()=>downloads++);
 if(selected){const box=(await page.getByLabel('Timeline frames').boundingBox())!;await page.mouse.click(box.x+33,box.y+40);await page.keyboard.down('Shift');await page.mouse.click(box.x+45,box.y+40);await page.keyboard.up('Shift');await expect(page.getByText('Frames 2–3 · 2 selected',{exact:true})).toBeVisible();}
 const command=selected?'Export selected IVF range…':'Export IVF video…';
 if(mode==='cancel'){await openExportSettings(page);await page.getByRole('button',{name:command,exact:true}).click();await expect.poll(()=>page.evaluate(()=>(globalThis as typeof globalThis&{ivfStarted?:boolean}).ivfStarted)).toBe(true);await page.getByRole('button',{name:'Cancel IVF export',exact:true}).click();await expect(page.getByText('IVF export cancelled',{exact:true})).toBeVisible();expect(downloads).toBe(0);await expect(page.locator('iframe[title="Detached frame replay"]')).toHaveCount(0);await page.evaluate(()=>{(globalThis as typeof globalThis&{ivfStall?:boolean}).ivfStall=false;});}
 await openExportSettings(page);
 if(periodic){for(const invalid of ['', '301']){await page.getByLabel('Video keyframe interval',{exact:true}).fill(invalid);await page.getByRole('button',{name:command,exact:true}).click();await expect(page.getByRole('alert')).toContainText('whole number from 1 to 300');expect(downloads).toBe(0);expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);await openExportSettings(page);}await page.getByLabel('Video keyframe interval',{exact:true}).fill('3');await page.getByLabel('Video target bitrate',{exact:true}).selectOption('1000000');}
 const pending=page.waitForEvent('download');await page.getByRole('button',{name:command,exact:true}).click();const download=await pending;expect(download.suggestedFilename()).toBe('Video fixture.ivf');const bytes=Array.from(await fs.readFile((await download.path())!));
 const result=await page.evaluate(async data=>{const bytes=new Uint8Array(data),v=new DataView(bytes.buffer),count=v.getUint32(24,true),rate=v.getUint32(16,true),scale=v.getUint32(20,true),colors:number[][]=[],types:string[]=[];let failure:Error|undefined;const decoder=new VideoDecoder({output:f=>{try{const c=document.createElement('canvas');c.width=c.height=32;const ctx=c.getContext('2d')!;ctx.drawImage(f,0,0);colors.push(Array.from(ctx.getImageData(16,16,1,1).data.slice(0,3)));}finally{f.close();}},error:e=>{failure=e;}});try{decoder.configure({codec:'vp8',codedWidth:32,codedHeight:32});let offset=32;for(let i=0;i<count;i++){const size=v.getUint32(offset,true),pts=Number(v.getBigUint64(offset+4,true));offset+=12;const type=(bytes[offset]&1)?'delta':'key';types.push(type);decoder.decode(new EncodedVideoChunk({type,timestamp:Math.round(pts*scale*1000000/rate),data:bytes.slice(offset,offset+size)}));offset+=size;}if(offset!==bytes.length)throw Error('IVF size mismatch');await decoder.flush();if(failure)throw failure;return {count,rate,scale,colors,types};}finally{decoder.close();}},bytes);
 expect([result.rate,result.scale]).toEqual([2997,100]);expect(result.count).toBe(selected?2:periodic?8:3);for(const [i,color] of result.colors.entries()){const channel=periodic?0:(i+(selected?1:0))%3;expect(color[channel]).toBeGreaterThan(220);for(let j=0;j<3;j++)if(j!==channel)expect(color[j]).toBeLessThan(30);}if(periodic){expect(result.types).toContain('delta');for(let i=0;i<result.count;i+=3)expect(result.types[i]).toBe('key');expect(await page.evaluate(()=>(globalThis as typeof globalThis&{ivfConfigured?:number}).ivfConfigured)).toBe(1000000);await expect(page.getByText(/target 1 Mbps/)).toBeVisible();}expect(downloads).toBe(1);await expect(page.locator('iframe[title="Detached frame replay"]')).toHaveCount(0);expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
});

test('periodic VP8 keyframes preserve decoded frames with smaller static output',async({page})=>{
 const {build}=await import('vite');const bundle=await build({configFile:false,logLevel:'silent',build:{write:false,minify:false,lib:{entry:'packages/export-video/src/vp8.ts',formats:['es'],fileName:()=> 'vp8-periodic.js'}}});const outputs=(Array.isArray(bundle)?bundle:[bundle]).flatMap(r=>'output' in r?r.output:[]);for(const o of outputs)if(o.type==='chunk')await page.route(`**/${o.fileName}`,r=>r.fulfill({contentType:'text/javascript',body:o.code}));await page.goto('/');
 const result=await page.evaluate(async()=>{
  const url='/vp8-periodic.js',{openVp8Encoder}=await import(url) as typeof import('../../packages/export-video/src/vp8');const settings={width:64,height:64,frameCount:8,rate:24,scale:1,bitrate:1000000};const rgba=new Uint8Array(64*64*4);for(let i=0;i<rgba.length;i+=4){rgba[i]=rgba[i+3]=255;}
  const encode=async(interval:number)=>{const options={...settings,keyFrameInterval:interval},host=openVp8Encoder(options);options.keyFrameInterval=1;try{for(let i=0;i<8;i++)await host.append(rgba);return host.finish();}finally{host.dispose();}};
  const original=await encode(1),compressed=await encode(3),v=new DataView(compressed.bytes.buffer),types:string[]=[],frames:{time:number;rgb:number[]}[]=[];let failure:Error|undefined;
  const decoder=new VideoDecoder({output:f=>{try{const c=document.createElement('canvas');c.width=c.height=64;const ctx=c.getContext('2d')!;ctx.drawImage(f,0,0);frames.push({time:f.timestamp,rgb:Array.from(ctx.getImageData(32,32,1,1).data.slice(0,3))});}finally{f.close();}},error:e=>{failure=e;}});
  try{decoder.configure({codec:'vp8',codedWidth:64,codedHeight:64});let offset=32;for(let i=0;i<8;i++){const size=v.getUint32(offset,true),pts=Number(v.getBigUint64(offset+4,true));offset+=12;const packet=compressed.bytes.slice(offset,offset+size),type=(packet[0]&1)?'delta':'key';types.push(type);decoder.decode(new EncodedVideoChunk({type,timestamp:Math.round(pts*1000000/24),data:packet}));offset+=size;}await decoder.flush();if(failure)throw failure;}finally{decoder.close();}
  return {originalBytes:original.byteLength,bytes:compressed.byteLength,keys:compressed.keyFrames,deltas:compressed.deltaFrames,types,frames};
 });expect(result.deltas).toBeGreaterThan(0);expect(result.keys+result.deltas).toBe(8);for(const index of [0,3,6])expect(result.types[index]).toBe('key');expect(result.bytes).toBeLessThan(result.originalBytes);expect(result.frames.map(f=>f.time)).toEqual(Array.from({length:8},(_,i)=>Math.round(i*1000000/24)));for(const frame of result.frames){expect(frame.rgb[0]).toBeGreaterThan(220);expect(frame.rgb[1]).toBeLessThan(30);expect(frame.rgb[2]).toBeLessThan(30);}
});

test('WebM VP8 framing plays and seeks through the native Chromium demuxer',async({page})=>{
 const {createWebmWriter}=await import('../../packages/export-video/src/webm');await page.goto('/');
 const packets=await page.evaluate(async()=>{
  const packets:{bytes:number[];key:boolean}[]=[];let failure:Error|undefined;const e=new VideoEncoder({output:c=>{const b=new Uint8Array(c.byteLength);c.copyTo(b);packets.push({bytes:Array.from(b),key:c.type==='key'});},error:e=>{failure=e;}});
  try{e.configure({codec:'vp8',width:32,height:32,bitrate:1000000,framerate:10});const c=document.createElement('canvas');c.width=c.height=32;const x=c.getContext('2d')!;for(let i=0;i<6;i++){x.fillStyle=i<3?'red':'blue';x.fillRect(0,0,32,32);const f=new VideoFrame(c,{timestamp:i*100000,duration:100000});try{e.encode(f,{keyFrame:i%3===0});}finally{f.close();}await e.flush();}if(failure)throw failure;return packets;}finally{e.close();}
 });expect(packets).toHaveLength(6);const w=createWebmWriter({width:32,height:32,frameCount:6,rate:10,scale:1});for(const p of packets)w.append(new Uint8Array(p.bytes),p.key);const r=w.finish();
 const result=await page.evaluate(async data=>{
  const v=document.createElement('video');v.muted=true;document.body.append(v);const url=URL.createObjectURL(new Blob([new Uint8Array(data)],{type:'video/webm'}));
  const wait=(event:string)=>new Promise<void>((resolve,reject)=>{const timer=setTimeout(()=>{cleanup();reject(Error('Video '+event+' timed out'));},5000);const ok=()=>{cleanup();resolve();},bad=()=>{cleanup();reject(Error('Video decode error'));},cleanup=()=>{clearTimeout(timer);v.removeEventListener(event,ok);v.removeEventListener('error',bad);};v.addEventListener(event,ok);v.addEventListener('error',bad);});
  try{const ready=wait('loadeddata');v.src=url;await ready;const duration=v.duration;const c=document.createElement('canvas');c.width=c.height=32;const ctx=c.getContext('2d')!;const colors:number[][]=[];for(const time of [0.1,0.4,0.1]){const seek=wait('seeked');v.currentTime=time;await seek;ctx.drawImage(v,0,0);colors.push(Array.from(ctx.getImageData(16,16,1,1).data.slice(0,3)));}const ended=wait('ended');await v.play();await ended;return {duration,width:v.videoWidth,height:v.videoHeight,colors};}finally{v.pause();v.removeAttribute('src');v.load();v.remove();URL.revokeObjectURL(url);}
 },Array.from(r.bytes));expect(result.duration).toBeCloseTo(0.6,5);expect([result.width,result.height]).toEqual([32,32]);for(const i of [0,2]){expect(result.colors[i][0]).toBeGreaterThan(220);expect(result.colors[i][2]).toBeLessThan(30);}expect(result.colors[1][2]).toBeGreaterThan(220);expect(result.colors[1][0]).toBeLessThan(30);
});

test('detached WebM capture preserves nested selected frames and cleans cancel timeout and retry',async({page})=>{
 const {build}=await import('vite');const bundle=await build({configFile:false,logLevel:'silent',build:{write:false,minify:false,lib:{entry:'apps/editor/src/export-ivf.ts',formats:['es'],fileName:()=> 'export-ivf-test.js'}}});const outputs=(Array.isArray(bundle)?bundle:[bundle]).flatMap(r=>'output' in r?r.output:[]);for(const o of outputs)if(o.type==='chunk')await page.route(`**/${o.fileName}`,r=>r.fulfill({contentType:'text/javascript',body:o.code}));await page.goto('/');
 const p=newProject();p.width=p.height=32;p.duration=4;p.fps=29.97;const art:Vector={id:'art',kind:'rectangle',x:0,y:0,width:32,height:32,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};p.symbols=[{id:'nested',name:'Nested',width:32,height:32,shapes:[art],timeline:{duration:3,keys:[{frame:1,shapes:[{...art,fill:'#00ff00'}]},{frame:2,shapes:[{...art,fill:'#0000ff'}]}]}}];p.layers[0].keys=[{frame:0,shapes:[{...art,id:'instance',kind:'symbol',symbolId:'nested',symbolPlayback:{mode:'movie',firstFrame:0}}]}];p.frameScripts=[{frame:0,source:'throw new Error("must not execute");'}];
 const result=await page.evaluate(async original=>{
  const url='/export-ivf-test.js',{exportWebM}=await import(url) as typeof import('../../apps/editor/src/export-ivf');const work=structuredClone(original),progress:number[]=[];const settings={range:{start:1,end:2},progress:(done:number)=>{progress.push(done);work.duration=1;work.fps=1;work.symbols![0].timeline!.keys[1].shapes[0].fill='#ffffff';}};
  const out=await exportWebM(work,new AbortController().signal,settings);const colors:number[][]=[];
  const video=document.createElement('video');video.muted=true;document.body.append(video);const blob=URL.createObjectURL(new Blob([out.bytes as Uint8Array<ArrayBuffer>],{type:'video/webm'}));
  const wait=(name:string)=>new Promise<void>((resolve,reject)=>{const timer=setTimeout(()=>{cleanup();reject(Error(name+' timeout'));},5000);const done=()=>{cleanup();resolve();},error=()=>{cleanup();reject(Error('video error'));},cleanup=()=>{clearTimeout(timer);video.removeEventListener(name,done);video.removeEventListener('error',error);};video.addEventListener(name,done);video.addEventListener('error',error);});
  let duration=0;
  try{const ready=wait('loadeddata');video.src=blob;await ready;duration=video.duration;const c=document.createElement('canvas');c.width=c.height=32;const ctx=c.getContext('2d')!;for(const time of [0.005,0.04]){const seek=wait('seeked');video.currentTime=time;await seek;ctx.drawImage(video,0,0);colors.push(Array.from(ctx.getImageData(16,16,1,1).data.slice(0,3)));}}finally{video.pause();video.removeAttribute('src');video.load();video.remove();URL.revokeObjectURL(blob);}
  const controller=new AbortController();let cancel='';try{await exportWebM(original,controller.signal,{progress:()=>controller.abort(Error('capture cancel'))});}catch(e){cancel=String(e);}
  let timeout='';try{await exportWebM(original,new AbortController().signal,{timeoutMs:1});}catch(e){timeout=String(e);}
  const retry=await exportWebM(original,new AbortController().signal,{range:{start:0,end:0}});
  return {colors,duration,container:out.container,progress,rate:out.rate,scale:out.scale,range:[out.start,out.end],cancel,timeout,retry:retry.frameCount,hosts:document.querySelectorAll('iframe[title="Detached frame replay"]').length};
 },p);expect(result.container).toBe('webm');expect(result.duration).toBeCloseTo(0.066733,5);expect(result.colors).toHaveLength(2);expect(result.colors[0][1]).toBeGreaterThan(220);expect(result.colors[0][2]).toBeLessThan(30);expect(result.colors[1][2]).toBeGreaterThan(220);expect(result.colors[1][0]).toBeLessThan(30);expect(result.progress).toEqual([1,2]);expect([result.rate,result.scale]).toEqual([2997,100]);expect(result.range).toEqual([1,2]);expect(result.cancel).toContain('capture cancel');expect(result.timeout).toContain('timed out');expect(result.retry).toBe(1);expect(result.hosts).toBe(0);
});

for(const mode of ['full','selected','cancel','nested'] as const)test(`WebM download UI ${mode} preserves decoded animation and recovery`,async({page})=>{
 const periodic=mode!=='nested',selected=mode==='selected';
 const p=newProject();p.width=p.height=32;p.duration=periodic?8:3;p.fps=29.97;p.name='Video fixture';const art:Vector={id:'art',kind:'rectangle',x:0,y:0,width:32,height:32,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};p.symbols=[{id:'nested',name:'Nested',width:32,height:32,shapes:[art],timeline:{duration:3,keys:[{frame:1,shapes:[{...art,fill:'#00ff00'}]},{frame:2,shapes:[{...art,fill:'#0000ff'}]}]}}];p.layers[0].keys=[{frame:0,shapes:[{...art,id:'instance',kind:'symbol',symbolId:'nested',symbolPlayback:{mode:'movie',firstFrame:0}}]}];p.frameScripts=[{frame:0,source:'throw new Error("must remain inert");'}];
 if(periodic)for(const key of p.symbols![0].timeline!.keys)key.shapes[0].fill='#ff0000';
 if(periodic)await page.addInitScript(()=>{const original=VideoEncoder.prototype.configure;VideoEncoder.prototype.configure=function(config){(globalThis as typeof globalThis&{ivfConfigured?:number}).ivfConfigured=config.bitrate;return original.call(this,config);};});
 await page.addInitScript(p=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project:p,folder:null,manifest:null})),p);
 if(mode==='cancel')await page.addInitScript(()=>{const root=globalThis as typeof globalThis&{ivfStall?:boolean;ivfStarted?:boolean};root.ivfStall=true;const flush=VideoEncoder.prototype.flush;VideoEncoder.prototype.flush=function(){root.ivfStarted=true;return root.ivfStall?new Promise<void>(()=>{}):flush.call(this);};});
 await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));let downloads=0;page.on('download',()=>downloads++);
 if(selected){const box=(await page.getByLabel('Timeline frames').boundingBox())!;await page.mouse.click(box.x+33,box.y+40);await page.keyboard.down('Shift');await page.mouse.click(box.x+45,box.y+40);await page.keyboard.up('Shift');await expect(page.getByText('Frames 2–3 · 2 selected',{exact:true})).toBeVisible();}
 const command=selected?'Export selected WebM range…':'Export WebM video…';
 if(mode==='cancel'){await openExportSettings(page);await page.getByRole('button',{name:command,exact:true}).click();await expect.poll(()=>page.evaluate(()=>(globalThis as typeof globalThis&{ivfStarted?:boolean}).ivfStarted)).toBe(true);await page.getByRole('button',{name:'Cancel WebM export',exact:true}).click();await expect(page.getByText('WebM export cancelled',{exact:true})).toBeVisible();expect(downloads).toBe(0);await expect(page.locator('iframe[title="Detached frame replay"]')).toHaveCount(0);await page.evaluate(()=>{(globalThis as typeof globalThis&{ivfStall?:boolean}).ivfStall=false;});}
 await openExportSettings(page);
 if(periodic){for(const invalid of ['', '301']){await page.getByLabel('Video keyframe interval',{exact:true}).fill(invalid);await page.getByRole('button',{name:command,exact:true}).click();await expect(page.getByRole('alert')).toContainText('whole number from 1 to 300');expect(downloads).toBe(0);expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);await openExportSettings(page);}await page.getByLabel('Video keyframe interval',{exact:true}).fill('3');await page.getByLabel('Video target bitrate',{exact:true}).selectOption('1000000');}
 const pending=page.waitForEvent('download');await page.getByRole('button',{name:command,exact:true}).click();const download=await pending;expect(download.suggestedFilename()).toBe('Video fixture.webm');const bytes=Array.from(await fs.readFile((await download.path())!));
 const result=await page.evaluate(async data=>{
  const video=document.createElement('video');video.muted=true;document.body.append(video);const url=URL.createObjectURL(new Blob([new Uint8Array(data)],{type:'video/webm'}));
  const wait=(name:string)=>new Promise<void>((resolve,reject)=>{const timer=setTimeout(()=>{cleanup();reject(Error(name+' timeout'));},5000);const done=()=>{cleanup();resolve();},bad=()=>{cleanup();reject(Error('decode failure'));},cleanup=()=>{clearTimeout(timer);video.removeEventListener(name,done);video.removeEventListener('error',bad);};video.addEventListener(name,done);video.addEventListener('error',bad);});
  try{const loaded=wait('loadeddata');video.src=url;await loaded;const duration=video.duration;const canvas=document.createElement('canvas');canvas.width=canvas.height=32;const ctx=canvas.getContext('2d')!,colors:number[][]=[];for(const time of [0.005,duration-0.005,0.005]){const seek=wait('seeked');video.currentTime=time;await seek;ctx.drawImage(video,0,0);colors.push(Array.from(ctx.getImageData(16,16,1,1).data.slice(0,3)));}return {duration,colors};}finally{video.pause();video.removeAttribute('src');video.load();video.remove();URL.revokeObjectURL(url);}
 },bytes);
 expect(result.duration).toBeCloseTo(Math.round((selected?2:periodic?8:3)*1000000/29.97)/1000000,5);for(const [i,color] of result.colors.entries()){const channel=!periodic&&i===1?2:0;expect(color[channel]).toBeGreaterThan(220);for(let j=0;j<3;j++)if(j!==channel)expect(color[j]).toBeLessThan(30);}if(periodic){expect(await page.evaluate(()=>(globalThis as typeof globalThis&{ivfConfigured?:number}).ivfConfigured)).toBe(1000000);await expect(page.getByText(/target 1 Mbps/)).toBeVisible();}expect(downloads).toBe(1);await expect(page.locator('iframe[title="Detached frame replay"]')).toHaveCount(0);expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
});

for(const mode of ['success','selected','ivf','write-failure','cancel','close-failure'] as const)test(`Video save UI ${mode} preserves transactional files`,async({page})=>{
  const p=newProject();p.width=p.height=10;p.duration=3;
  await page.addInitScript(({p,mode})=>{
    localStorage.setItem('splash-recovery-v1',JSON.stringify({project:p,folder:null,manifest:null}));
    const state={name:'gif-save-'+crypto.randomUUID(),writing:false,closes:0,aborts:0};
    Object.assign(window,{videoFileTest:state,showSaveFilePicker:async()=>{
      const root=await navigator.storage.getDirectory(),file=await root.getFileHandle(state.name,{create:true});
      const initial=await file.createWritable();await initial.write('original');await initial.close();
      return {createWritable:async()=>{
        const raw=await file.createWritable(),writer=raw.getWriter();let release:()=>void=()=>{};
        return {getWriter:()=>({
          write:async(chunk:Uint8Array)=>{state.writing=true;if(mode==='write-failure')throw new Error('injected write failure');if(mode==='cancel'){await new Promise<void>(r=>{release=r;});return;}await writer.write(chunk);},
          close:async()=>{state.closes++;if(mode==='close-failure')throw new Error('injected close failure');await writer.close();},
          abort:async(reason:unknown)=>{state.aborts++;release();await writer.abort(reason);},releaseLock:()=>writer.releaseLock(),
        })};
      }};
    }});
  },{p,mode});
  await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));let downloads=0;page.on('download',()=>downloads++);
  if(mode==='selected'){const box=(await page.getByLabel('Timeline frames').boundingBox())!;await page.mouse.click(box.x+33,box.y+40);await page.keyboard.down('Shift');await page.mouse.click(box.x+45,box.y+40);await page.keyboard.up('Shift');}
  await openExportSettings(page);await page.getByRole('button',{name:mode==='ivf'?'Save IVF video to file…':mode==='selected'?'Save selected WebM range to file…':'Save WebM video to file…',exact:true}).click();
  if(mode==='cancel'){
    await expect.poll(()=>page.evaluate(()=>(window as unknown as {videoFileTest:{writing:boolean}}).videoFileTest.writing)).toBe(true);
    await page.getByRole('button',{name:'Cancel WebM export',exact:true}).click();await expect(page.getByText('WebM export cancelled',{exact:true})).toBeVisible();
  }else if((mode==='success'||mode==='selected'||mode==='ivf'))await expect(page.getByText(/Saved [23] (WebM|IVF) frames/)).toBeVisible();
  else await expect(page.getByRole('alert')).toContainText(mode==='write-failure'?'injected write failure':'injected close failure');
  await expect(page.locator('iframe[title="Detached frame replay"]')).toHaveCount(0);
  const result=await page.evaluate(async()=>{
    const state=(window as unknown as {videoFileTest:{name:string;aborts:number;closes:number}}).videoFileTest,root=await navigator.storage.getDirectory();
    const file=await (await root.getFileHandle(state.name)).getFile(),bytes=Array.from(new Uint8Array(await file.arrayBuffer()));await root.removeEntry(state.name);return {...state,bytes};
  });
  if(mode==='success'||mode==='selected'||mode==='ivf'){
    expect(result.bytes.slice(0,4)).toEqual(mode==='ivf'?[68,75,73,70]:[26,69,223,163]);expect(result.closes).toBe(1);expect(result.aborts).toBe(0);
    if(mode!=='ivf'){const duration=await page.evaluate(async bytes=>{const v=document.createElement('video');const url=URL.createObjectURL(new Blob([new Uint8Array(bytes)],{type:'video/webm'}));try{await new Promise<void>((resolve,reject)=>{v.onloadedmetadata=()=>resolve();v.onerror=()=>reject(Error('saved decode'));v.src=url;});return v.duration;}finally{v.removeAttribute('src');v.load();URL.revokeObjectURL(url);}},result.bytes);expect(duration).toBeCloseTo(Math.round((mode==='selected'?2:3)*1000000/p.fps)/1000000,5);}
  }else{expect(result.bytes).toEqual(Array.from(new TextEncoder().encode('original')));expect(result.aborts).toBe(1);}
  expect(downloads).toBe(0);expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);

});

test('main group reparenting preserves artwork and atomic history', async ({ page }) => {
  const p = newProject();
  p.layers[0].drawingMode = 'object';
  const a: Vector = {id:'moving',kind:'rectangle',x:p.width/2,y:p.height/2,width:30,height:30,
    rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[],groups:['moving-group']};
  const b: Vector = {...a,id:'destination',x:a.x+120,groups:['target-group']};
  p.layers[0].keys[0].shapes = [a,b];
  await page.addInitScript(project => localStorage.setItem('splash-recovery-v1',
    JSON.stringify({project,folder:null,manifest:null})),p);
  await page.goto('/');
  await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  const pick = async () => {
    await page.getByRole('button',{name:'Selection',exact:true}).click();
    const box = (await page.getByLabel('Drawing stage').boundingBox())!;
    await page.mouse.click(box.x+box.width/2+8,box.y+box.height/2+8);
  };
  await pick();
  await page.getByLabel('Destination group',{exact:true}).selectOption('["moving-group"]');
  await page.getByRole('button',{name:'Move selection to group',exact:true}).click();
  await expect(page.getByRole('alert')).toContainText('itself');
  expect(await read()).toEqual(p);
  await page.getByLabel('Destination group',{exact:true}).selectOption('["target-group"]');
  await page.getByRole('button',{name:'Move selection to group',exact:true}).click();
  const moved = structuredClone(p);
  moved.layers[0].keys[0].shapes = [b,{...a,groups:['target-group','moving-group']}];
  await expect.poll(read).toEqual(moved);
  await page.getByLabel('Destination group',{exact:true}).selectOption('[]');
  await page.getByRole('button',{name:'Move selection to group',exact:true}).click();
  const extracted = structuredClone(p);
  extracted.layers[0].keys[0].shapes = [b,a];
  await expect.poll(read).toEqual(extracted);
  await page.keyboard.press('Control+z');
  await expect.poll(read).toEqual(moved);
  await page.keyboard.press('Control+z');
  await expect.poll(read).toEqual(p);
  await page.keyboard.press('Control+Shift+z');
  await expect.poll(read).toEqual(moved);
});

test('main relative group placement preserves complete anchors and history', async ({page})=>{
  const p=newProject(); p.layers[0].drawingMode='object';
  const a:Vector={id:'moving',kind:'rectangle',x:p.width/2,y:p.height/2,width:30,height:30,rotation:0,
    fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[],groups:['moving-group']};
  const b:Vector={...a,id:'anchor-first',x:a.x+100,groups:['target','unit']};
  const c:Vector={...b,id:'anchor-nested',x:a.x+140,groups:['target','unit','nested']};
  const d:Vector={...b,id:'other',x:a.x+180,groups:['target']};
  p.layers[0].keys[0].shapes=[a,b,c,d];
  await page.addInitScript(project=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null})),p);
  await page.goto('/'); await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  await page.getByRole('button',{name:'Selection',exact:true}).click();
  const box=(await page.getByLabel('Drawing stage').boundingBox())!;
  await page.mouse.click(box.x+box.width/2+8,box.y+box.height/2+8);
  const read=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  await page.getByLabel('Group stack placement',{exact:true}).selectOption('before');
  await page.getByLabel('Group placement anchor',{exact:true}).selectOption('moving');
  await page.getByRole('button',{name:'Move selection to group',exact:true}).click();
  await expect(page.getByRole('alert')).toContainText('unmoved'); expect(await read()).toEqual(p);
  await page.getByLabel('Destination group',{exact:true}).selectOption('["target"]');
  await page.getByLabel('Group placement anchor',{exact:true}).selectOption('anchor-nested');
  await page.getByRole('button',{name:'Move selection to group',exact:true}).click();
  const moved=structuredClone(p), placed={...a,groups:['target','moving-group']};
  moved.layers[0].keys[0].shapes=[placed,b,c,d];
  await expect.poll(read).toEqual(moved);
  await page.getByLabel('Group stack placement',{exact:true}).selectOption('after');
  await page.getByRole('button',{name:'Move selection to group',exact:true}).click();
  const reordered=structuredClone(moved); reordered.layers[0].keys[0].shapes=[b,c,placed,d];
  await expect.poll(read).toEqual(reordered);
  await page.keyboard.press('Control+z'); await expect.poll(read).toEqual(moved);
  await page.keyboard.press('Control+z'); await expect.poll(read).toEqual(p);
  await page.keyboard.press('Control+Shift+z'); await expect.poll(read).toEqual(moved);
});

async function loadScriptSessionForTest(page:Page){
  const entry='stop-session-virtual.ts';
  const bundled=await build({configFile:false,logLevel:'silent',worker:{format:'es'},
    plugins:[{name:'stop-session-test',resolveId(id){if(id===entry||id.replaceAll('\\','/').endsWith('/'+entry))return '\0'+entry;},
      load(id){if(id==='\0'+entry)return `import { createScriptSession } from '/packages/scripting/src/session.ts';
        Object.assign(window,{createScriptSession});`;}}],
    build:{write:false,lib:{entry,name:'StopSessionTest',formats:['iife']}}});
  const [output]=Array.isArray(bundled)?bundled:[bundled];
  if(!output||!('output' in output))throw Error('Expected an in-memory script session bundle.');
  const chunk=output.output.find(item=>item.type==='chunk'&&item.isEntry);
  if(chunk?.type!=='chunk')throw Error('Missing script session bundle.');
  await page.goto('/');await page.addScriptTag({content:chunk.code});
}

test('script run-to-frame stops before the next body and preserves atomic replay',async({page})=>{
  await loadScriptSessionForTest(page);
  const result=await page.evaluate(async()=>{
    const api=window as unknown as {createScriptSession:typeof import('../../packages/scripting/src/session').createScriptSession};
    const session=api.createScriptSession({duration:4,fps:24,seed:8},[
      {frame:0,source:'state.frames.push(0);state.random=runtime.random();'},
      {frame:1,source:'state.frames.push(1);'},
      {frame:2,source:'state.frames.push(2);throw new Error("resume failure");'},
    ],{frames:[]},'entry');
    const initial=session.checkpoint();
    const options={stopAtFrames:[2],events:[{tick:0,data:{key:'consumed'}},{tick:3,data:{key:'pending'}}]};
    const first=await session.runWithPresentation(4,options);
    const held=await session.runWithPresentation(4,{stopAtFrames:[2]});
    let failure='';try{await session.run(1);}catch(error){failure=String(error);}
    const after=session.checkpoint();
    session.restore(initial);
    const replay=await session.runWithPresentation(4,options);
    return {first,held,failure,after,replay};
  });
  expect(result.first.checkpoint.state.frames).toEqual([0,1]);
  expect(result.first.presentation.map(p=>p.frame)).toEqual([0,1,2]);
  expect(result.first.stoppedAt).toBe(2);
  expect(result.first.events).toEqual([{tick:0,data:{key:'consumed'}}]);
  expect(result.held.presentation).toHaveLength(1);
  expect(result.failure).toContain('resume failure');
  expect(result.after).toEqual(result.first.checkpoint);
  expect(result.replay).toEqual(result.first);
  await expect(page.locator('iframe[title="Isolated script frame"]')).toHaveCount(0);
});

test('script inspector runs to frame with actual ticks and zero-step input preservation',async({page})=>{
  const p=newProject();p.duration=4;p.width=120;p.height=80;
  p.frameScripts=[0,1,2].map(frame=>({frame,source:"state.visits = typeof state.visits === 'number' ? state.visits + 1 : 1;"}));
  await page.addInitScript(project=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null})),p);
  await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
  await page.getByRole('button',{name:'Control',exact:true}).click();
  await page.getByRole('button',{name:'Preview saved scripts…',exact:true}).click();
  const d=page.getByRole('dialog',{name:'Preview saved scripts',exact:true});
  await d.getByLabel('Render detached artwork').check();
  await d.getByRole('button',{name:'Prepare script preview',exact:true}).click();
  await expect(d.getByRole('status')).toHaveText('Ready. No scripts have run.');
  await d.getByLabel('Stop at frame',{exact:true}).fill('');
  await d.getByRole('button',{name:'Run to script frame',exact:true}).click();
  await expect(d.getByRole('status')).toContainText('whole stop frame');
  await expect(d.getByLabel('Script preview state')).toHaveText('{}');
  await d.getByLabel('Stop at frame',{exact:true}).fill('3');
  await d.getByRole('button',{name:'Run to script frame',exact:true}).click();
  await expect(d.getByRole('status')).toHaveText('Stopped at frame 3 after 2 script ticks.');
  await expect(d.getByLabel('Script preview state')).toContainText('"visits": 2');
  await d.getByLabel('Capture keys in target').check();
  await d.getByRole('button',{name:'Keyboard capture target',exact:true}).press('a');
  await expect(d.getByLabel('Queued keyboard inputs')).toContainText('2 keyboard');
  const image=await d.getByAltText('Script preview artwork').getAttribute('src');
  await d.getByRole('button',{name:'Run to script frame',exact:true}).click();
  await expect(d.getByRole('status')).toHaveText('Stopped at frame 3 after 0 script ticks.');
  expect(await d.getByAltText('Script preview artwork').getAttribute('src')).toBe(image);
  await expect(d.getByLabel('Queued keyboard inputs')).toContainText('2 keyboard');
  await d.getByRole('button',{name:'Step script tick',exact:true}).click();
  await expect(d.getByRole('status')).toHaveText('Completed 1 script tick.');
  await expect(d.getByLabel('Script preview state')).toContainText('"visits": 3');
  await d.getByLabel('Run-to-frame tick budget',{exact:true}).fill('1');
  await d.getByRole('button',{name:'Run to script frame',exact:true}).click();
  await expect(d.getByRole('status')).toHaveText('Completed 1 script tick. Tick budget exhausted before target.');
  await d.getByRole('button',{name:'Replay retained script history',exact:true}).click();
  await expect(d.getByRole('status')).toHaveText('Replay matched 4 ticks and 0 seek inputs.');
  expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
});

test('script inspector stops at the first reached frame in a bounded list',async({page})=>{
  const p=newProject();p.duration=6;p.width=120;p.height=80;
  p.frameScripts=[0,1,2].map(frame=>({frame,source:"state.visits = typeof state.visits === 'number' ? state.visits + 1 : 1;"}));
  await page.addInitScript(project=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null})),p);
  await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
  await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview saved scripts…',exact:true}).click();
  const d=page.getByRole('dialog',{name:'Preview saved scripts',exact:true});
  await d.getByLabel('Render detached artwork').check();await d.getByRole('button',{name:'Prepare script preview',exact:true}).click();
  await expect(d.getByRole('status')).toHaveText('Ready. No scripts have run.');
  await d.getByLabel('Stop at frame',{exact:true}).fill('6');
  await d.getByLabel('Additional stop frames',{exact:true}).fill('4,,2');
  await d.getByRole('button',{name:'Run to script frame',exact:true}).click();
  await expect(d.getByRole('status')).toContainText('whole frames separated by commas');
  await expect(d.getByLabel('Additional stop frames',{exact:true})).toHaveValue('4,,2');
  await expect(d.getByLabel('Script preview state')).toHaveText('{}');
  await d.getByLabel('Additional stop frames',{exact:true}).fill('4, 2, 2');
  await d.getByRole('button',{name:'Run to script frame',exact:true}).click();
  await expect(d.getByRole('status')).toHaveText('Stopped at frame 2 after 1 script tick.');
  await expect(d.getByLabel('Script preview state')).toContainText('"visits": 1');
  await d.getByRole('button',{name:'Step script tick',exact:true}).click();
  await expect(d.getByRole('status')).toHaveText('Completed 1 script tick.');
  await d.getByRole('button',{name:'Run to script frame',exact:true}).click();
  await expect(d.getByRole('status')).toHaveText('Stopped at frame 4 after 1 script tick.');
  await expect(d.getByLabel('Script preview state')).toContainText('"visits": 3');
  await d.getByRole('button',{name:'Replay retained script history',exact:true}).click();
  await expect(d.getByRole('status')).toHaveText('Replay matched 3 ticks and 0 seek inputs.');
  expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
});

for(const authored of [false,true]) test(`script inspector opens current captured source authored ${authored}`,async({page})=>{
  const p=newProject();p.duration=4;p.width=120;p.height=80;
  const targetSource='// <b>captured source</b>\nstate.targetRan = true;';
  p.frameScripts=[{frame:0,source:'state.started = true;'},...(authored?[{frame:2,source:targetSource}]:[])];
  await page.addInitScript(project=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null})),p);
  await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  const read=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview saved scripts…',exact:true}).click();
  const d=page.getByRole('dialog',{name:'Preview saved scripts',exact:true});
  await d.getByRole('button',{name:'Prepare script preview',exact:true}).click();
  await expect(d.getByRole('status')).toHaveText('Ready. No scripts have run.');
  await d.getByLabel('Stop at frame',{exact:true}).fill('3');
  await d.getByRole('button',{name:'Run to script frame',exact:true}).click();
  await expect(d.getByRole('status')).toHaveText('Stopped at frame 3 after 2 script ticks.');
  await expect(d.getByLabel('Script preview state')).not.toContainText('targetRan');
  await d.locator('summary').filter({hasText:'Current frame source'}).click();
  await expect(d.getByLabel('Current preview frame source',{exact:true})).toHaveText(authored?targetSource:'No authored source at this frame.');
  await expect(d.getByLabel('Current preview frame source',{exact:true}).locator('b')).toHaveCount(0);
  await d.getByRole('button',{name:'Edit current preview frame source',exact:true}).click();
  const editor=page.getByRole('dialog',{name:'Edit frame source',exact:true});
  await expect(editor.getByRole('heading',{name:'TypeScript for main frame 3',exact:true})).toBeVisible();
  await expectSource(sourceEditor(editor), authored?targetSource:'');
  expect(await read()).toEqual(p);
  await expect(page.locator('iframe[title="Isolated script frame"]')).toHaveCount(0);
  await fillSource(sourceEditor(editor), 'state.edited = true;');
  expect(await read()).toEqual(p);
  await editor.getByRole('button',{name:'Apply frame source',exact:true}).click();
  const edited=structuredClone(p);edited.frameScripts=[{frame:0,source:'state.started = true;'},{frame:2,source:'state.edited = true;'}];
  await expect.poll(read).toEqual(edited);
  await editor.getByRole('button',{name:'Close dialog',exact:true}).click();
  await page.keyboard.press('Control+z');await expect.poll(read).toEqual(p);
  await page.keyboard.press('Control+Shift+z');await expect.poll(read).toEqual(edited);
});

for(const mode of ['success','write-failure','cancel','close-failure','source-change','dialog-close','commit-close','saved'] as const)test(`Prepared WAV save UI ${mode} preserves transactional files`,async({page})=>{
  const license=process.env.SPLASH_TEST_LICENSE;
  test.skip(!license,'Run with the isolated licensing fixture.');
  const p=newProject();p.width=p.height=10;p.duration=120;
  if(mode==='saved'){p.assets=[{id:'a',path:'assets/audio/a.wav',audio:{name:'A',format:'pcm16-wav',sampleRate:8000,channels:1,frames:3}}];p.audioClips=[{id:'clip',assetId:'a',startFrame:0,offsetSamples:0,gain:1}];}
  await page.addInitScript(({p,mode,license})=>{
    Reflect.set(window,'__TAURI_INTERNALS__',{metadata:{currentWindow:{label:'main'}},invoke:async(command:string)=>command==='read_license'?license:null});
    localStorage.setItem('splash-recovery-v1',JSON.stringify({project:p,folder:null,manifest:null}));
    const state={name:'gif-save-'+crypto.randomUUID(),writing:false,closes:0,aborts:0,sizes:[] as number[],active:0,maxActive:0};
    Object.assign(window,{videoFileTest:state,showSaveFilePicker:async()=>{
      const root=await navigator.storage.getDirectory(),file=await root.getFileHandle(state.name,{create:true});
      const initial=await file.createWritable();await initial.write('original');await initial.close();
      return {createWritable:async()=>{
        const raw=await file.createWritable(),writer=raw.getWriter();let release:()=>void=()=>{};
        return {getWriter:()=>({
          write:async(chunk:Uint8Array)=>{state.writing=true;state.sizes.push(chunk.length);state.active++;state.maxActive=Math.max(state.maxActive,state.active);if(mode==='write-failure'&&state.sizes.length===3)throw new Error('injected write failure');if((mode==='cancel'||mode==='source-change'||mode==='dialog-close')&&state.sizes.length===2){await new Promise<void>(r=>{release=r;});return;}await writer.write(chunk);await new Promise(r=>setTimeout(r,2));state.active--;},
          close:async()=>{state.closes++;if(mode==='commit-close')await new Promise<void>(resolve=>{Object.assign(window,{finishWavClose:resolve});});if(mode==='close-failure')throw new Error('injected close failure');await writer.close();},
          abort:async(reason:unknown)=>{state.aborts++;release();await writer.abort(reason);},releaseLock:()=>writer.releaseLock(),
        })};
      }};
    }});
  },{p,mode,license});
  let streamWorkers=0,streamClosed=0;page.on('worker',w=>{if(w.url().includes('wav-chunk-worker-')){streamWorkers++;w.on('close',()=>streamClosed++);}});
  await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:mode==='saved'?'Preview saved audio...':'Preview audio...',exact:true}).click();
  await page.getByLabel(mode==='saved'?'WAV for assets/audio/a.wav':'PCM16 WAV file').setInputFiles({name:'save.wav',mimeType:'audio/wav',buffer:Buffer.from(pcm16WavFixture([[0,16384,-32768]]))});
  await page.getByRole('button',{name:'Prepare audio',exact:true}).click();await expect(page.getByText(/Audio prepared. Playback starts/)).toBeVisible();
  const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));let downloads=0;page.on('download',()=>downloads++);
  await page.getByRole('button',{name:'Save prepared WAV to file...',exact:true}).click();
  if(mode==='cancel'||mode==='source-change'||mode==='dialog-close'){
    await expect.poll(()=>page.evaluate(()=>(window as unknown as {videoFileTest:{sizes:number[]}}).videoFileTest.sizes.length)).toBe(2);
    if(mode==='cancel')await page.getByRole('button',{name:'Cancel WAV export',exact:true}).click();
    else if(mode==='dialog-close')await page.getByRole('button',{name:'Close dialog',exact:true}).click();
    else await page.getByLabel('Audio output sample rate').selectOption('16000');
    await expect.poll(()=>page.evaluate(()=>(window as unknown as {videoFileTest:{aborts:number}}).videoFileTest.aborts)).toBe(1);
  }else if(mode==='commit-close'){
    await expect(page.getByText('Finishing WAV file...',{exact:true})).toBeVisible();await expect(page.getByRole('button',{name:'Cancel WAV export',exact:true})).toHaveCount(0);await expect(page.getByRole('button',{name:'Prepare audio',exact:true})).toBeDisabled();
    await page.getByRole('button',{name:'Close dialog',exact:true}).click();await page.evaluate(()=>Reflect.get(window,'finishWavClose')());
    await expect.poll(()=>page.evaluate(async()=>{const state=Reflect.get(window,'videoFileTest');return (await (await (await navigator.storage.getDirectory()).getFileHandle(state.name)).getFile()).size;})).toBeGreaterThan(8);
  }else if(mode==='success'||mode==='saved')await expect(page.getByText('WAV file saved. PCM16 quantization; no dithering.',{exact:true})).toBeVisible();
  else await expect(page.getByRole('alert')).toContainText(mode==='write-failure'?'injected write failure':'injected close failure');
  const result=await page.evaluate(async mode=>{
    const state=(window as unknown as {videoFileTest:{name:string;aborts:number;closes:number;sizes:number[];maxActive:number}}).videoFileTest,root=await navigator.storage.getDirectory();
    const file=await (await root.getFileHandle(state.name)).getFile(),bytes=Array.from(new Uint8Array(await file.arrayBuffer()));
    let independent: {rate:number;frames:number;channels:number;first:number[];tailPeak:number}|undefined;
    if(mode==='success'||mode==='commit-close'||mode==='saved'){
      const decoded=await new OfflineAudioContext(1,1,8000).decodeAudioData(await file.arrayBuffer());
      const samples=decoded.getChannelData(0);
      independent={rate:decoded.sampleRate,frames:decoded.length,channels:decoded.numberOfChannels,first:Array.from(samples.slice(0,3)),tailPeak:samples.subarray(3).reduce((peak,value)=>Math.max(peak,Math.abs(value)),0)};
    }
    await root.removeEntry(state.name);return {...state,bytes,independent};
  },mode);
  if(mode==='success'||mode==='commit-close'||mode==='saved'){
    expect(result.independent).toMatchObject({rate:8000,frames:Math.round(p.duration*8000/p.fps),channels:1,tailPeak:0});
    // Browser PCM normalization can differ from our decoder by one 16-bit step.
    for(const [i,value] of [0,.5,-1].entries())expect(Math.abs(result.independent!.first[i]-value)).toBeLessThanOrEqual(1/32768);
  }
  if(mode==='success'||mode==='commit-close'||mode==='saved'){const decoded=decodePcm16Wav(new Uint8Array(result.bytes));expect(decoded.sampleRate).toBe(8000);expect(Array.from(decoded.channels[0].slice(0,3))).toEqual([0,0.5,-1]);expect(decoded.frames).toBe(Math.round(p.duration*8000/p.fps));expect(result.closes).toBe(1);expect(result.aborts).toBe(0);expect(result.sizes[0]).toBe(44);expect(result.sizes.length).toBeGreaterThan(3);expect(Math.max(...result.sizes)).toBeLessThanOrEqual(32768);expect(result.maxActive).toBe(1);}
  else{expect(result.bytes).toEqual(Array.from(new TextEncoder().encode('original')));expect(result.aborts).toBe(1);}
  expect(streamWorkers).toBe(1);await expect.poll(()=>streamClosed).toBe(streamWorkers);
  expect(downloads).toBe(0);expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
});

for(const count of [1,2])test(`chunked WAV ${count} channels decodes independently in Chromium`,async({page})=>{
 const channels=Array.from({length:count},(_,c)=>Float32Array.from({length:257},(_,i)=>[-1,-0.3,0,0.3,1][(i+c)%5]));
 const chunks:Uint8Array[]=[];const receipt=writePcm16Wav(channels,8000,c=>{chunks.push(c);},{chunkFrames:31});const bytes=new Uint8Array(receipt.bytesWritten);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}await page.goto('/');
 const actual=await page.evaluate(async bytes=>{const context=new OfflineAudioContext(2,257,8000),buffer=await context.decodeAudioData(new Uint8Array(bytes).buffer);return {rate:buffer.sampleRate,length:buffer.length,channels:Array.from({length:buffer.numberOfChannels},(_,i)=>Array.from(buffer.getChannelData(i)))};},Array.from(bytes));
 expect([actual.rate,actual.length,actual.channels.length]).toEqual([8000,257,count]);
 for(let c=0;c<count;c++)for(let i=0;i<257;i++)expect(Math.abs(actual.channels[c][i]-channels[c][i])).toBeLessThanOrEqual(2/32768);
});

test('WAV pull worker waits for acknowledgements and transfers exact chunks',async({page})=>{
 const parts=await Promise.all(['wav-encode.ts','wav-chunk-processor.ts','wav-chunk-worker.ts'].map(name=>fs.readFile('packages/audio/src/'+name,'utf8')));
 const worker=await transformWithEsbuild(parts.map(s=>s.replace(/^import[^\n]+\n/gm,'')).join('\n').replace(/export /g,''),'wav-pull-test.ts',{loader:'ts',target:'es2022'});
 await page.route('**/wav-pull-test.js',route=>route.fulfill({contentType:'text/javascript',body:worker.code}));await page.goto('/');
 const result=await page.evaluate(async()=>{
  const worker=new Worker('/wav-pull-test.js',{type:'module'}),messages:{type:string;sequence:number;bytes?:Uint8Array;receipt?:{bytesWritten:number}}[]=[];
  let resolve:((value:typeof messages[number])=>void)|undefined;
  worker.onmessage=e=>{messages.push(e.data);resolve?.(e.data);resolve=undefined;};
  const next=()=>new Promise<typeof messages[number]>((r,reject)=>{const timer=setTimeout(()=>reject(Error('worker response timeout')),3000);resolve=value=>{clearTimeout(timer);r(value);};});
  try{
   const source=new Float32Array([-1,0,0.5,1,-0.25]),pending=next();worker.postMessage({type:'start',channels:[source],sampleRate:8000,options:{chunkFrames:2}},[source.buffer]);
   let reply=await pending;await new Promise(r=>setTimeout(r,50));if(messages.length!==1)throw Error('unsolicited chunks');
   const chunks:Uint8Array[]=[];
   while(reply.type==='chunk'){chunks.push(reply.bytes!);const response=next();worker.postMessage({type:'ack',sequence:reply.sequence});reply=await response;}
   if(reply.type!=='done')throw Error('missing receipt');const bytes=new Uint8Array(reply.receipt!.bytesWritten);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
   return {detached:source.byteLength,bytes:Array.from(bytes),sizes:chunks.map(c=>c.length),sequence:reply.sequence};
  }finally{worker.terminate();}
 });
 expect(result.detached).toBe(0);expect(result.sizes).toEqual([44,4,4,2]);expect(result.sequence).toBe(4);expect(Array.from(decodePcm16Wav(new Uint8Array(result.bytes)).channels[0])).toEqual([-1,0,0.5,32767/32768,-0.25]);
});

test('WAV streaming host applies backpressure and cleans failed or cancelled sinks',async({page})=>{
 const parts=await Promise.all(['wav-encode.ts','wav-chunk-processor.ts','wav-chunk-worker.ts'].map(name=>fs.readFile('packages/audio/src/'+name,'utf8')));
 const worker=await transformWithEsbuild(parts.map(s=>s.replace(/^import[^\n]+\n/gm,'')).join('\n').replace(/export /g,''),'wav-stream-worker-test.ts',{loader:'ts',target:'es2022'});
 const source=(await fs.readFile('packages/audio/src/wav-chunk-async.ts','utf8')).replace(/^import[^\n]+\n/gm,'').replace("new URL('./wav-chunk-worker.ts',import.meta.url)","new URL('/wav-stream-worker-test.js',location.href)");
 const host=await transformWithEsbuild(source.replace(/export /g,'')+'\nObject.assign(window,{streamPcm16Wav});','wav-stream-host.ts',{loader:'ts',target:'es2022'});
 let created=0,closed=0;page.on('worker',w=>{created++;w.on('close',()=>closed++);});await page.route('**/wav-stream-worker-test.js',route=>route.fulfill({contentType:'text/javascript',body:worker.code}));await page.goto('/');await page.addScriptTag({content:host.code});
 for(const mode of ['success','failure','cancel','timeout','retry']){
  const actual=await page.evaluate(async mode=>{
   const api=window as unknown as {streamPcm16Wav:typeof import('../../packages/audio/src/wav-chunk-async').streamPcm16Wav},input=Float32Array.from({length:33001},(_,i)=>(i%5-2)/2),controller=new AbortController();
   let active=0,maxActive=0,calls=0,sinkAborted=false,lateRelease:(()=>void)|undefined;
   const chunks:Uint8Array[]=[];
   try{
    const pending=api.streamPcm16Wav([input],8000,async(bytes,signal)=>{
     calls++;active++;maxActive=Math.max(maxActive,active);signal.addEventListener('abort',()=>{sinkAborted=true;},{once:true});
     if(mode==='failure')throw Error('sink rejected');
     if(mode==='cancel'){controller.abort(Error('sink cancelled'));await new Promise<void>(r=>{lateRelease=r;});}
     else if(mode==='timeout')await new Promise<void>(r=>{lateRelease=r;});
     else{chunks.push(structuredClone(bytes,{transfer:[bytes.buffer]}));await new Promise(r=>setTimeout(r,5));}
     active--;
    },{signal:controller.signal,timeoutMs:mode==='timeout'?300:5000,chunkFrames:4096});
    input.fill(0);const receipt=await pending,bytes=new Uint8Array(receipt.bytesWritten);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
    return {receipt,bytes:Array.from(bytes),calls,maxActive,inputAttached:input.byteLength};
   }catch(error){lateRelease?.();await new Promise(r=>setTimeout(r,30));return {error:String(error),calls,maxActive,sinkAborted};}
  },mode);
  if(mode==='success'||mode==='retry'){
   expect(actual.receipt).toEqual({bytesWritten:66046,frames:33001,sampleRate:8000,channelCount:1});expect(actual.calls).toBe(10);expect(actual.maxActive).toBe(1);expect(actual.inputAttached).toBe(132004);
   const decoded=decodePcm16Wav(new Uint8Array(actual.bytes!));expect(Array.from(decoded.channels[0].slice(0,5))).toEqual([-1,-0.5,0,0.5,32767/32768]);expect(decoded.frames).toBe(33001);
  }else{expect(actual.error).toMatch(mode==='failure'?/sink rejected/:mode==='cancel'?/sink cancelled/:/timed out/);expect(actual.calls).toBe(1);expect(actual.sinkAborted).toBe(true);}
  await expect.poll(()=>closed).toBe(created);
 }
});

test('script state predicates stop at committed values and preserve atomic replay',async({page})=>{
  await loadScriptSessionForTest(page);
  const result=await page.evaluate(async()=>{
    const api=window as unknown as {createScriptSession:typeof import('../../packages/scripting/src/session').createScriptSession};
    const session=api.createScriptSession({duration:4,fps:24,seed:8},[
      {frame:0,source:'state.n++;state.frames.push(0);state.random=runtime.random();'},
      {frame:1,source:'state.n++;state.frames.push(1);'},
      {frame:2,source:'state.frames.push(2);throw new Error("resume failure");'},
    ],{frames:[],n:0},'entry');
    const initial=session.checkpoint();
    const options={stopWhenState:[{path:['n'],equals:2}],events:[{tick:0,data:{key:'consumed'}},{tick:3,data:{key:'pending'}}]};
    const first=await session.runWithPresentation(4,options);
    const held=await session.runWithPresentation(4,{stopWhenState:[{path:['n'],equals:2}]});
    let failure='';try{await session.run(1);}catch(error){failure=String(error);}
    const after=session.checkpoint();
    session.restore(initial);
    const replay=await session.runWithPresentation(4,options);
    return {first,held,failure,after,replay};
  });
  expect(result.first.checkpoint.state.frames).toEqual([0,1]);
  expect(result.first.presentation.map(p=>p.frame)).toEqual([0,1,2]);
  expect(result.first.stoppedOnState).toEqual([0]);expect(result.first.stoppedAt).toBeUndefined();expect(result.first.checkpoint.state.n).toBe(2);
  expect(result.first.events).toEqual([{tick:0,data:{key:'consumed'}}]);
  expect(result.held.presentation).toHaveLength(1);
  expect(result.failure).toContain('resume failure');
  expect(result.after).toEqual(result.first.checkpoint);
  expect(result.replay).toEqual(result.first);
  await expect(page.locator('iframe[title="Isolated script frame"]')).toHaveCount(0);
});

test('script inspector runs to state value with zero-step queues and replay',async({page})=>{
  const p=newProject();p.duration=4;p.width=120;p.height=80;
  p.frameScripts=[0,1,2].map(frame=>({frame,source:"state.visits = typeof state.visits === 'number' ? state.visits + 1 : 1;"}));
  await page.addInitScript(project=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null})),p);
  await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
  await page.getByRole('button',{name:'Control',exact:true}).click();
  await page.getByRole('button',{name:'Preview saved scripts…',exact:true}).click();
  const d=page.getByRole('dialog',{name:'Preview saved scripts',exact:true});
  await d.getByLabel('Render detached artwork').check();
  await d.getByRole('button',{name:'Prepare script preview',exact:true}).click();
  await expect(d.getByRole('status')).toHaveText('Ready. No scripts have run.');
  await d.getByLabel('State condition value',{exact:true}).fill('1+1');
  await d.getByRole('button',{name:'Run to state value',exact:true}).click();
  await expect(d.getByRole('status')).toContainText('JSON primitive');
  await expect(d.getByLabel('Script preview state')).toHaveText('{}');
  await expect(d.getByLabel('State condition value')).toHaveValue('1+1');
  await d.getByLabel('State condition path').fill('["visits"]');
  await d.getByLabel('State condition value').fill('2');
  await d.getByRole('button',{name:'Run to state value',exact:true}).click();
  await expect(d.getByRole('status')).toHaveText('State condition matched at frame 3 after 2 script ticks.');
  await expect(d.getByLabel('Script preview state')).toContainText('"visits": 2');
  await d.getByLabel('Capture keys in target').check();
  await d.getByRole('button',{name:'Keyboard capture target',exact:true}).press('a');
  await expect(d.getByLabel('Queued keyboard inputs')).toContainText('2 keyboard');
  const image=await d.getByAltText('Script preview artwork').getAttribute('src');
  await d.getByRole('button',{name:'Run to state value',exact:true}).click();
  await expect(d.getByRole('status')).toHaveText('State condition matched at frame 3 after 0 script ticks.');
  expect(await d.getByAltText('Script preview artwork').getAttribute('src')).toBe(image);
  await expect(d.getByLabel('Queued keyboard inputs')).toContainText('2 keyboard');
  await d.getByRole('button',{name:'Step script tick',exact:true}).click();
  await expect(d.getByRole('status')).toHaveText('Completed 1 script tick.');
  await expect(d.getByLabel('Script preview state')).toContainText('"visits": 3');
  await d.getByLabel('Run-to-state tick budget',{exact:true}).fill('1');
  await d.getByRole('button',{name:'Run to state value',exact:true}).click();
  await expect(d.getByRole('status')).toHaveText('Completed 1 script tick. Tick budget exhausted before target.');
  await d.getByRole('button',{name:'Replay retained script history',exact:true}).click();
  await expect(d.getByRole('status')).toHaveText('Replay matched 4 ticks and 0 seek inputs.');
  expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
});

for(const changed of [false,true])test(`remembered detached preview preserves recovery and rejects edited interiors ${changed}`,async({page})=>{
 const project=newProject();project.width=200;project.height=100;project.duration=10;
 const shape:Vector={id:'preview-motion',kind:'rectangle',x:0,y:20,width:20,height:20,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};
 project.layers[0].keys=[{frame:0,shapes:[shape]},{frame:8,shapes:[{...shape,x:80}]}];createBasicMotionSpan(project,[project.layers[0].id],0,8,'linear');
 project.layers[0].keys[8].shapes[0].x=160;
 if(changed)project.layers[0].keys[3].shapes[0].x=999;
 await page.addInitScript(project=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null})),project);
 await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
 const box=(await page.getByLabel('Timeline frames').boundingBox())!;await page.mouse.click(box.x+9,box.y+40);await page.keyboard.down('Shift');await page.mouse.click(box.x+81,box.y+40);await page.keyboard.up('Shift');
 await page.getByRole('button',{name:'Select remembered frames 1–9',exact:true}).click();
 const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
 await page.getByRole('button',{name:'Preview remembered motion…',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'Preview remembered motion',exact:true});
 await dialog.getByLabel('Remembered preview frame').fill('5');await dialog.getByRole('button',{name:'Render remembered pose',exact:true}).click();
 if(changed){await expect(dialog.getByRole('status')).toContainText('Generated keys changed');await expect(dialog.getByRole('img')).toHaveCount(0);}
 else{
  await expect(dialog.getByRole('status')).toContainText('Remembered pose at frame 5');
  const pixels=await dialog.getByRole('img').evaluate(async image=>{const img=image as HTMLImageElement;await img.decode();const canvas=document.createElement('canvas');canvas.width=img.naturalWidth;canvas.height=img.naturalHeight;const c=canvas.getContext('2d')!;c.drawImage(img,0,0);return [Array.from(c.getImageData(85,25,1,1).data),Array.from(c.getImageData(45,25,1,1).data)]});
  expect(pixels[0]).toEqual([255,0,0,255]);expect(pixels[1]).not.toEqual([255,0,0,255]);
  await dialog.getByLabel('Remembered preview frame').fill('99');await dialog.getByRole('button',{name:'Render remembered pose',exact:true}).click();await expect(dialog.getByRole('status')).toContainText('integer inside');await expect(dialog.getByRole('img')).toHaveCount(0);
  await dialog.getByLabel('Remembered preview frame').fill('1');await dialog.getByRole('button',{name:'Render remembered pose',exact:true}).click();await expect(dialog.getByRole('status')).toContainText('Remembered pose at frame 1');
 }
 await dialog.getByRole('button',{name:'Close dialog',exact:true}).click();await expect(dialog).toHaveCount(0);
 expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);expect(await page.locator('iframe').count()).toBe(0);
});

test('remembered detached preview cancels and closes stalled captures without recovery writes',async({page})=>{
 const project=newProject();project.duration=10;const shape:Vector={id:'preview-cancel',kind:'rectangle',x:0,y:0,width:20,height:20,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};project.layers[0].keys=[{frame:0,shapes:[shape]},{frame:8,shapes:[{...shape,x:80}]}];createBasicMotionSpan(project,[project.layers[0].id],0,8,'linear');
 await page.addInitScript(project=>{localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null}));HTMLCanvasElement.prototype.toBlob=function(){document.documentElement.dataset.encoding='stalled'}},project);
 await recoverRememberedFixture(page);const box=(await page.getByLabel('Timeline frames').boundingBox())!;await page.mouse.click(box.x+9,box.y+40);await page.keyboard.down('Shift');await page.mouse.click(box.x+81,box.y+40);await page.keyboard.up('Shift');await page.getByRole('button',{name:'Select remembered frames 1–9',exact:true}).click();
 const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
 await page.getByRole('button',{name:'Preview remembered motion…',exact:true}).click();const dialog=page.getByRole('dialog',{name:'Preview remembered motion',exact:true});
 for(const action of ['cancel','close']){
  const render=dialog.getByRole('button',{name:'Render remembered pose',exact:true});
  await render.press('Enter');await expect(page.frameLocator('iframe[title="PNG frame renderer"]').locator('html')).toHaveAttribute('data-encoding','stalled');
  await expect(dialog.getByRole('button',{name:'Cancel motion preview',exact:true})).toBeFocused();
  await page.keyboard.press(action==='cancel'?'Enter':'Escape');
  await expect(page.locator('iframe')).toHaveCount(0);
  if(action==='cancel'){await expect(dialog.getByRole('status')).toHaveText('Motion preview cancelled.');await expect(render).toBeFocused();}
  else await expect(page.getByRole('button',{name:'Preview remembered motion…',exact:true})).toBeFocused();
 }
 expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
});

test('remembered range preview replays nested movie clocks with sampled endpoint geometry',async({page})=>{
 const project=newProject();project.width=200;project.height=100;project.duration=10;
 const art:Vector={id:'art',kind:'rectangle',x:0,y:0,width:20,height:20,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};
 project.symbols=[{id:'movie',name:'Movie',width:20,height:20,shapes:[art],timeline:{duration:3,keys:[{frame:1,shapes:[{...art,fill:'#00ff00'}]},{frame:2,shapes:[{...art,fill:'#0000ff'}]}]}}];
 const instance:Vector={...art,id:'instance',kind:'symbol',symbolId:'movie',symbolPlayback:{mode:'movie',firstFrame:0},y:20};
 project.layers[0].keys=[{frame:0,shapes:[instance]},{frame:8,shapes:[{...instance,x:80}]}];createBasicMotionSpan(project,[project.layers[0].id],0,8,'linear');project.layers[0].keys[8].shapes[0].x=160;
 project.frameScripts=[{frame:0,source:'throw new Error("preview must stay script free")'}];
 await page.addInitScript(project=>{localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null}));const original=window.structuredClone;window.structuredClone=function(value,options){if(value&&typeof value==='object'&&'layers' in value&&Array.isArray(value.layers))document.documentElement.dataset.projectCopies=String(Number(document.documentElement.dataset.projectCopies??0)+1);return original(value,options)}},project);await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();const box=(await page.getByLabel('Timeline frames').boundingBox())!;await page.mouse.click(box.x+9,box.y+40);await page.keyboard.down('Shift');await page.mouse.click(box.x+81,box.y+40);await page.keyboard.up('Shift');await page.getByRole('button',{name:'Select remembered frames 1–9',exact:true}).click();
 const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));await page.getByRole('button',{name:'Preview remembered motion…',exact:true}).click();const dialog=page.getByRole('dialog',{name:'Preview remembered motion',exact:true});
 let copies:number|undefined;
 for(const frame of [4,7,2]){
  await dialog.getByLabel('Remembered preview frame').fill(String(frame+1));await dialog.getByRole('button',{name:'Render remembered pose',exact:true}).click();await expect(dialog.getByRole('status')).toContainText(`Remembered pose at frame ${frame+1}.`);
  const pixel=await dialog.getByRole('img').evaluate(async(image,frame)=>{const img=image as HTMLImageElement;await img.decode();const canvas=document.createElement('canvas');canvas.width=img.naturalWidth;canvas.height=img.naturalHeight;const c=canvas.getContext('2d')!;c.drawImage(img,0,0);return Array.from(c.getImageData(frame*20+5,25,1,1).data)},frame);
  expect(pixel).toEqual(frame%3===1?[0,255,0,255]:[0,0,255,255]);
  const currentCopies=await page.locator('html').getAttribute('data-project-copies');expect(Number(currentCopies)).toBeGreaterThan(0);if(copies!==undefined)expect(Number(currentCopies)).toBe(copies);copies=Number(currentCopies);
 }
 await dialog.getByLabel('Remembered preview frame').fill('1');await dialog.getByRole('button',{name:'Play remembered range',exact:true}).click();await expect(dialog.getByRole('status')).toHaveText('Played 9 remembered frames. Document artwork and history unchanged.');await expect(dialog.getByLabel('Remembered playback frame',{exact:true})).toHaveText('Frame 9');
 const last=await dialog.getByLabel('Remembered playback artwork',{exact:true}).evaluate(canvas=>Array.from((canvas as HTMLCanvasElement).getContext('2d')!.getImageData(165,25,1,1).data));expect(last).toEqual([0,0,255,255]);await expect(page.locator('iframe')).toHaveCount(0);
 await dialog.getByRole('button',{name:'Close dialog',exact:true}).click();expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);await expect(page.locator('iframe')).toHaveCount(0);
});

test('remembered playback stops and closes during pacing without writes',async({page})=>{
 const project=newProject();project.duration=10;project.fps=1;const shape:Vector={id:'paced',kind:'rectangle',x:0,y:0,width:20,height:20,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};project.layers[0].keys=[{frame:0,shapes:[shape]},{frame:8,shapes:[{...shape,x:80}]}];createBasicMotionSpan(project,[project.layers[0].id],0,8,'linear');
 await page.addInitScript(project=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null})),project);await recoverRememberedFixture(page);const box=(await page.getByLabel('Timeline frames').boundingBox())!;await page.mouse.click(box.x+9,box.y+40);await page.keyboard.down('Shift');await page.mouse.click(box.x+81,box.y+40);await page.keyboard.up('Shift');await page.getByRole('button',{name:'Select remembered frames 1–9',exact:true}).click();const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
 await page.getByRole('button',{name:'Preview remembered motion…',exact:true}).click();const dialog=page.getByRole('dialog',{name:'Preview remembered motion',exact:true});
 for(const action of ['stop','close']){
  const play=dialog.getByRole('button',{name:'Play remembered range',exact:true});
  await play.press('Enter');await expect(dialog.getByLabel('Remembered playback frame',{exact:true})).toHaveText('Frame 1');
  await expect(dialog.getByRole('button',{name:'Stop remembered playback',exact:true})).toBeFocused();
  await page.keyboard.press(action==='stop'?'Enter':'Escape');await expect(page.locator('iframe')).toHaveCount(0);
  if(action==='stop'){await expect(dialog.getByRole('status')).toHaveText('Remembered playback stopped.');await expect(play).toBeFocused();}
  else await expect(dialog).toHaveCount(0);
 }
 expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
});

async function recoverRememberedFixture(page:Page){
 await page.goto('/');
 const recover=page.getByRole('button',{name:'Recover changes',exact:true});
 const splash=page.getByRole('button',{name:'Open editor',exact:true});
 await expect(splash.or(recover)).toBeVisible();if(await splash.isVisible())await splash.click();await recover.click();
}

for(const edited of [false,true])test(`whole remembered timeline preview evaluates independent locked ranges atomically ${edited}`,async({page})=>{
 const project=newProject();project.width=200;project.height=100;project.duration=12;
 const art:Vector={id:'early',kind:'rectangle',x:0,y:10,width:20,height:20,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};const a=project.layers[0];a.keys=[{frame:0,shapes:[art]},{frame:4,shapes:[{...art,x:80}]},{frame:5,shapes:[]}];createBasicMotionSpan(project,[a.id],0,4,'linear');a.keys[4].shapes[0].x=160;a.locked=true;
 const b={...a,id:'later',name:'Later',locked:false,motionSpans:[],keys:[{frame:0,shapes:[] as Vector[]},{frame:6,shapes:[{...art,id:'late',y:50,fill:'#00ff00'}]},{frame:10,shapes:[{...art,id:'late',x:80,y:50,fill:'#00ff00'}]}]};project.layers.push(b);createBasicMotionSpan(project,[b.id],6,10,'linear');b.keys.find(k=>k.frame===10)!.shapes[0].x=160;if(edited)b.keys.find(k=>k.frame===8)!.shapes[0].x=999;
 await page.addInitScript(project=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null})),project);await recoverRememberedFixture(page);const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
 await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview remembered timeline…',exact:true}).click();const dialog=page.getByRole('dialog',{name:'Preview remembered motion',exact:true});await expect(dialog.getByRole('heading')).toHaveText('Preview remembered timeline');
 await expect(dialog.getByLabel('Remembered preview frame')).toBeFocused();
 await page.keyboard.press('Shift+Tab');await expect(dialog.getByRole('button',{name:'Close dialog',exact:true})).toBeFocused();
 await page.keyboard.press('Shift+Tab');await expect(dialog.getByRole('button',{name:'Play remembered range',exact:true})).toBeFocused();
 await page.keyboard.press('Tab');await expect(dialog.getByRole('button',{name:'Close dialog',exact:true})).toBeFocused();
 for(const frame of edited?[2]:[2,8]){
  await dialog.getByLabel('Remembered preview frame').fill(String(frame+1));await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button',{name:'Render remembered pose',exact:true})).toBeFocused();await page.keyboard.press('Enter');
  if(edited){await expect(dialog.getByRole('status')).toContainText('Generated keys changed');await expect(dialog.getByRole('img')).toHaveCount(0);}
  else{await expect(dialog.getByRole('status')).toContainText(`Remembered pose at frame ${frame+1}.`);const pixels=await dialog.getByRole('img').evaluate(async(image,frame)=>{const img=image as HTMLImageElement;await img.decode();const canvas=document.createElement('canvas');canvas.width=img.naturalWidth;canvas.height=img.naturalHeight;const c=canvas.getContext('2d')!;c.drawImage(img,0,0);return Array.from(c.getImageData(85,frame===2?15:55,1,1).data)},frame);expect(pixels).toEqual(frame===2?[255,0,0,255]:[0,255,0,255]);}
 }
 await page.keyboard.press('Escape');await expect(dialog).toHaveCount(0);await expect(page.getByRole('button',{name:'Control',exact:true})).toBeFocused();expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);await expect(page.locator('iframe')).toHaveCount(0);
});

for(const edited of [false,true])test(`whole timeline preview samples nested remembered definitions atomically ${edited}`,async({page})=>{
 const project=newProject();project.width=200;project.height=100;project.duration=7;
 const art:Vector={id:'child-art',kind:'rectangle',x:0,y:20,width:20,height:20,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};project.layers[0].keys=[{frame:0,shapes:[art]},{frame:4,shapes:[{...art,x:80}]}];createBasicMotionSpan(project,[project.layers[0].id],0,4,'linear');const track=project.layers[0];track.keys[4].shapes[0].x=160;if(edited)track.keys[2].shapes[0].x=999;
 const child={id:'child',name:'Child',width:200,height:100,shapes:track.keys[0].shapes,timeline:{duration:5,keys:track.keys.slice(1),motionSpans:track.motionSpans}};
 const instance:Vector={...art,id:'child-instance',kind:'symbol',symbolId:'child',x:0,y:0,width:200,height:100,symbolPlayback:{mode:'movie',firstFrame:0}};
 project.symbols=[child,{id:'parent',name:'Parent',width:200,height:100,shapes:[instance],timeline:{duration:7,keys:[]}}];track.motionSpans=[];track.keys=[{frame:0,shapes:[{...instance,id:'root',symbolId:'parent'}]}];project.frameScripts=[{frame:0,source:'throw new Error("must remain inert")'}];
 await page.addInitScript(project=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null})),project);await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
 await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview remembered timeline…',exact:true}).click();const dialog=page.getByRole('dialog',{name:'Preview remembered motion',exact:true});await dialog.getByLabel('Remembered preview frame').fill('3');await dialog.getByRole('button',{name:'Render remembered pose',exact:true}).click();
 if(edited){await expect(dialog.getByRole('status')).toContainText('Generated keys changed');await expect(dialog.getByRole('img')).toHaveCount(0);}
 else{await expect(dialog.getByRole('status')).toContainText('Remembered pose at frame 3.');const pixel=await dialog.getByRole('img').evaluate(async image=>{const img=image as HTMLImageElement;await img.decode();const canvas=document.createElement('canvas');canvas.width=img.naturalWidth;canvas.height=img.naturalHeight;const c=canvas.getContext('2d')!;c.drawImage(img,0,0);return Array.from(c.getImageData(85,25,1,1).data)});expect(pixel).toEqual([255,0,0,255]);}
 await dialog.getByRole('button',{name:'Close dialog',exact:true}).click();expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);await expect(page.locator('iframe')).toHaveCount(0);
});

for(const mode of ['success','edited','locked','cancel'])test(`bake remembered timeline publishes one history step or rejects ${mode}`,async({page})=>{
 const project=newProject();project.duration=7;const art:Vector={id:'bake-art',kind:'rectangle',x:0,y:0,width:20,height:20,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};const root=project.layers[0];root.keys=[{frame:0,shapes:[art]},{frame:4,shapes:[{...art,x:80}]},{frame:5,shapes:[]}];createBasicMotionSpan(project,[root.id],0,4,'linear');root.keys[4].shapes[0].x=160;
 project.symbols=[{id:'child',name:'Child',width:200,height:100,shapes:structuredClone(root.keys[0].shapes),timeline:{duration:7,keys:structuredClone(root.keys.slice(1)),motionSpans:structuredClone(root.motionSpans)}}];project.layers.push({...root,id:'instances',name:'Instances',motionSpans:[],keys:[{frame:0,shapes:[{...art,id:'instance',kind:'symbol',symbolId:'child',width:200,height:100}]}]});
 if(mode==='edited')project.symbols[0].timeline!.keys[1].shapes[0].x=999;if(mode==='locked')root.locked=true;
 if(mode==='cancel')await page.addInitScript(()=>{const original=window.setTimeout;window.setTimeout=((callback:TimerHandler,delay?:number,...args:unknown[])=>original(callback,delay===0&&document.body?.textContent?.includes('Cancel remembered bake')?250:delay,...args)) as typeof setTimeout});
 await page.addInitScript(project=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null})),project);await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();const read=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);const before=await read();
 await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Bake remembered timeline to editable keys',exact:true}).click();
 if(mode==='success'){
  await expect.poll(async()=>!!(await read()).layers[0].motionSpans).toBe(false);const baked=await read();expect(baked.layers[0].keys[2].shapes[0].x).toBe(80);expect(baked.symbols![0].timeline!.keys[1].shapes[0].x).toBe(80);expect(baked.symbols![0].timeline!.motionSpans).toBeUndefined();expect(baked.layers[0].keys[0]).toEqual(before.layers[0].keys[0]);expect(baked.layers[0].keys[4]).toEqual(before.layers[0].keys[4]);expect(baked.layers[0].keys[5]).toEqual(before.layers[0].keys[5]);
  await page.getByLabel('Drawing stage').focus();await page.keyboard.press('Control+z');expect(await read()).toEqual(before);await page.keyboard.press('Control+Shift+z');expect(await read()).toEqual(baked);
 }else if(mode==='cancel'){await page.getByRole('button',{name:'Cancel remembered bake',exact:true}).click();await expect(page.getByText('Remembered bake cancelled.',{exact:true})).toBeVisible();expect(await read()).toEqual(before);}
 else{await expect(page.getByText(mode==='locked'?/Unlock remembered motion tracks/:/Generated keys changed/)).toBeVisible();expect(await read()).toEqual(before);}
});

test(`change saved recipe easing in the ${"main"} timeline with undo`,async({page})=>{
 const project=newProject();project.duration=7;const layer=project.layers[0],art:Vector={id:'a',kind:'rectangle',x:0,y:0,width:20,height:20,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};
 layer.keys=[{frame:0,shapes:[art]},{frame:4,shapes:[{...art,x:80}]},{frame:5,shapes:[]}];createBasicMotionSpan(project,[layer.id],0,4,'linear');
 project.symbols=[{id:'child',name:'Child',width:100,height:100,shapes:structuredClone(layer.keys[0].shapes),timeline:{duration:7,keys:structuredClone(layer.keys.slice(1)),motionSpans:structuredClone(layer.motionSpans)}}];
 await page.addInitScript(project=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null})),project);await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
 const read=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project), before=await read();
 {const box=(await page.getByLabel('Timeline frames').boundingBox())!;await page.mouse.click(box.x+9,box.y+40);await page.keyboard.down('Shift');await page.mouse.click(box.x+81,box.y+40);await page.keyboard.up('Shift');}
 const prefix=('remembered motion');
 await page.getByLabel(('Remembered motion easing'),{exact:true}).selectOption('in');
 await page.getByRole('button',{name:'Apply easing to '+prefix,exact:true}).click();

 const saved=await read(),track=(saved.layers[0]);
 expect(track.motionSpans![0]).toMatchObject({id:layer.motionSpans![0].id,ease:'in'});expect(track.keys.find(k=>k.frame===2)!.shapes[0].x).toBeLessThan(40);
 await page.getByLabel('Drawing stage').focus();await page.keyboard.press('Control+z');expect(await read()).toEqual(before);await page.keyboard.press('Control+Shift+z');expect(await read()).toEqual(saved);
});

test(`edit a saved motion path in the ${"main"} timeline with undo`,async({page})=>{
 const project=newProject();project.duration=7;const layer=project.layers[0],art:Vector={id:'a',kind:'rectangle',x:0,y:0,width:20,height:20,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};
 layer.keys=[{frame:0,shapes:[art]},{frame:4,shapes:[{...art,x:80}]},{frame:5,shapes:[]}];createBasicMotionSpan(project,[layer.id],0,4,'in',undefined,{startX:0,startY:10,endX:0,endY:10});
 project.symbols=[{id:'child',name:'Child',width:100,height:100,shapes:structuredClone(layer.keys[0].shapes),timeline:{duration:7,keys:structuredClone(layer.keys.slice(1)),motionSpans:structuredClone(layer.motionSpans)}}];
 await page.addInitScript(project=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null})),project);await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
 const read=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project), before=await read();
 {const box=(await page.getByLabel('Timeline frames').boundingBox())!;await page.mouse.click(box.x+9,box.y+40);await page.keyboard.down('Shift');await page.mouse.click(box.x+81,box.y+40);await page.keyboard.up('Shift');}
 const prefix=('remembered motion');
 await page.getByRole('button',{name:'Load active track’s saved path',exact:true}).click();
 const control=page.getByLabel(('Motion path Start Y'),{exact:true});await expect(control).toHaveValue('10');await control.fill('80');
 expect(await read()).toEqual(before);await page.getByRole('button',{name:'Apply path to '+prefix,exact:true}).click();

 const saved=await read(),track=(saved.layers[0]);
 expect(track.motionSpans![0]).toMatchObject({id:layer.motionSpans![0].id,ease:'in',path:{startX:0,startY:80,endX:0,endY:10}});expect(track.keys.find(k=>k.frame===2)!.shapes[0].y).toBeGreaterThan(layer.keys[2].shapes[0].y);
 await page.getByLabel('Drawing stage').focus();await page.keyboard.press('Control+z');expect(await read()).toEqual(before);await page.keyboard.press('Control+Shift+z');expect(await read()).toEqual(saved);
});

test(`edit saved directed turns in the ${"main"} timeline with undo`,async({page})=>{
 const project=newProject();project.duration=7;const layer=project.layers[0],art:Vector={id:'a',kind:'rectangle',x:0,y:0,width:20,height:20,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};
 layer.keys=[{frame:0,shapes:[art]},{frame:4,shapes:[{...art,x:80}]},{frame:5,shapes:[]}];createBasicMotionSpan(project,[layer.id],0,4,'in',undefined,{startX:0,startY:10,endX:0,endY:10});
 project.symbols=[{id:'child',name:'Child',width:100,height:100,shapes:structuredClone(layer.keys[0].shapes),timeline:{duration:7,keys:structuredClone(layer.keys.slice(1)),motionSpans:structuredClone(layer.motionSpans)}}];
 await page.addInitScript(project=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null})),project);await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
 const read=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project), before=await read();
 {const box=(await page.getByLabel('Timeline frames').boundingBox())!;await page.mouse.click(box.x+9,box.y+40);await page.keyboard.down('Shift');await page.mouse.click(box.x+81,box.y+40);await page.keyboard.up('Shift');}
 const prefix=('remembered motion');
 const rotationLabel=('Motion rotation');await page.getByLabel(rotationLabel,{exact:true}).selectOption('counterclockwise');await page.getByLabel(rotationLabel+' extra turns',{exact:true}).fill('1');
 await page.getByRole('button',{name:'Apply direction and turns to '+prefix,exact:true}).click();

 const saved=await read(),track=(saved.layers[0]);
 expect(track.motionSpans![0]).toMatchObject({id:layer.motionSpans![0].id,ease:'in',rotation:{direction:'counterclockwise',turns:1},path:{startX:0,startY:10,endX:0,endY:10}});expect(track.keys.find(k=>k.frame===2)!.shapes[0].rotation).toBeCloseTo(-90);
 await page.getByLabel('Drawing stage').focus();await page.keyboard.press('Control+z');expect(await read()).toEqual(before);await page.keyboard.press('Control+Shift+z');expect(await read()).toEqual(saved);
});

test(`refresh and promote a sampled pose in the ${"main"} timeline with undo`,async({page})=>{
 const project=newProject();project.duration=7;const layer=project.layers[0],art:Vector={id:'a',kind:'rectangle',x:0,y:0,width:20,height:20,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};
 layer.keys=[{frame:0,shapes:[art]},{frame:4,shapes:[{...art,x:80}]},{frame:5,shapes:[]}];createBasicMotionSpan(project,[layer.id],0,4,'linear');layer.keys[4].shapes[0].x=160;
 project.symbols=[{id:'child',name:'Child',width:100,height:100,shapes:structuredClone(layer.keys[0].shapes),timeline:{duration:7,keys:structuredClone(layer.keys.slice(1)),motionSpans:structuredClone(layer.motionSpans)}}];
 await page.addInitScript(project=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null})),project);await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
 const read=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project), before=await read();
 {const box=(await page.getByLabel('Timeline frames').boundingBox())!;await page.mouse.click(box.x+9,box.y+40);await page.keyboard.down('Shift');await page.mouse.click(box.x+81,box.y+40);await page.keyboard.up('Shift');}
 const prefix=('remembered motion');
 await page.getByLabel(('Remembered motion split frame'),{exact:true}).fill('3');
 await page.getByRole('button',{name:'Refresh and promote pose in '+prefix,exact:true}).click();

 const saved=await read(),track=(saved.layers[0]);
 expect(track.motionSpans!.map(s=>[s.start,s.end])).toEqual([[0,2],[2,4]]);expect(track.motionSpans![0].id).toBe(layer.motionSpans![0].id);
 expect(track.keys.find(k=>k.frame===2)!.shapes[0].x).toBe(80);expect(track.keys.find(k=>k.frame===4)).toEqual(layer.keys[4]);expect(track.keys.find(k=>k.frame===5)).toEqual(layer.keys[5]);
 await page.getByLabel('Drawing stage').focus();await page.keyboard.press('Control+z');expect(await read()).toEqual(before);await page.keyboard.press('Control+Shift+z');expect(await read()).toEqual(saved);
});

for(const edited of [false,true])test(`translate shared endpoint updates adjacent motion in one edit, stale right=${edited}`,async({page})=>{
 const project=newProject(),layer=project.layers[0];project.duration=12;
 const art:Vector={id:'a',kind:'rectangle',x:project.width/2,y:project.height/2,width:32,height:32,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};
 layer.keys=[0,4,8].map(frame=>({frame,shapes:[{...art,x:art.x+(frame-4)*10}]}));createBasicMotionSpan(project,[layer.id],0,4,'linear');createBasicMotionSpan(project,[layer.id],4,8,'linear');if(edited)layer.keys[6].shapes[0].x+=1;
 await page.addInitScript(project=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null})),project);await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
 const read=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project),before=await read();
 const timeline=(await page.getByLabel('Timeline frames').boundingBox())!;await page.mouse.click(timeline.x+81,timeline.y+40);await page.getByRole('button',{name:'Selection',exact:true}).click();
 const box=(await page.getByLabel('Drawing stage').boundingBox())!;await page.mouse.click(box.x+box.width/2+8,box.y+box.height/2+8);
 await page.getByLabel('Shared endpoint X offset',{exact:true}).fill('20');await page.getByRole('button',{name:'Move endpoint and refresh both spans',exact:true}).click();
 if(edited){await expect(page.getByRole('alert')).toContainText('Generated keys changed');expect(await read()).toEqual(before);}
 else{const saved=await read();expect([2,4,6].map(i=>saved.layers[0].keys[i].shapes[0].x-before.layers[0].keys[i].shapes[0].x)).toEqual([10,20,10]);await page.getByLabel('Drawing stage').focus();await page.keyboard.press('Control+z');expect(await read()).toEqual(before);await page.keyboard.press('Control+Shift+z');expect(await read()).toEqual(saved);}
});

for(const mode of ['success','stale','reconstruction'])test(`promote a displayed root pick from whole-timeline preview ${mode}`,async({page})=>{
 const p=newProject(),layer=p.layers[0];p.duration=10;p.width=200;p.height=100;
 const art:Vector={id:'pick',kind:'rectangle',x:0,y:10,width:20,height:20,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};
 layer.keys=[{frame:0,shapes:[art]},{frame:8,shapes:[{...art,x:80}]},{frame:9,shapes:[]}];createBasicMotionSpan(p,[layer.id],0,8,mode==='reconstruction'?'in-out':'linear');layer.keys[8].shapes[0].x=160;
 const other=structuredClone(layer);other.id='second';other.name='Second';p.layers.push(other);
 await page.addInitScript(project=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null})),p);await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
 const read=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project),before=await read();
 await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview remembered timeline…',exact:true}).click();
 const d=page.getByRole('dialog',{name:'Preview remembered motion',exact:true}),frame=d.getByLabel('Remembered preview frame'),picker=d.getByLabel('Sampled root artwork'),apply=d.getByRole('button',{name:'Promote picked pose to shared key'}),n=mode==='reconstruction'?'3':'5';
 await frame.fill(n);const render=async()=>{await d.getByRole('button',{name:'Render remembered pose',exact:true}).click();await expect(d.getByRole('status')).toContainText('Remembered pose at frame '+n);await picker.selectOption(JSON.stringify([layer.id,'pick']));};
 await render();expect(await read()).toEqual(before);
 if(mode==='success'){
  await frame.fill('6');await expect(apply).toHaveCount(0);await frame.fill(n);await expect(picker).toHaveCount(0);await render();await apply.click();await expect(d).toHaveCount(0);
  const saved=await read();expect(saved.layers[0].keys[4].shapes[0].x).toBe(80);expect(saved.layers[0].motionSpans!.map(s=>[s.start,s.end])).toEqual([[0,4],[4,8]]);expect(saved.layers[1]).toEqual(before.layers[1]);
  await page.getByLabel('Drawing stage').focus();await page.keyboard.press('Control+z');expect(await read()).toEqual(before);await page.keyboard.press('Control+Shift+z');expect(await read()).toEqual(saved);
 }else if(mode==='stale'){
  // Simulate a concurrent editor change behind the open modal, using its real lock command.
  await page.getByLabel('Toggle lock '+layer.name,{exact:true}).evaluate(button=>(button as HTMLButtonElement).click());const locked=await read();expect(locked.layers[0].locked).toBe(true);
  await expect(d.getByRole('status')).toContainText('Motion source changed');await expect(picker).toHaveCount(0);expect(await read()).toEqual(locked);
 }else{await apply.click();await expect(d.getByRole('status')).toContainText('midpoint of Ease in-out');await expect(picker).toHaveCount(0);expect(await read()).toEqual(before);}
});

test('scaled remembered still point-picks transformed root geometry and blocks authored occluders',async({page})=>{
 const p=newProject(),l=p.layers[0];p.width=400;p.height=200;p.duration=10;
 const art:Vector={id:'rotated',kind:'rectangle',x:120,y:50,width:35,height:18,rotation:90,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};
 l.keys=[{frame:0,shapes:[art]},{frame:8,shapes:[{...art,x:200}]}];createBasicMotionSpan(p,[l.id],0,8,'linear');l.keys[8].shapes[0].x=280;
 p.layers.push({id:'cover',name:'Cover',visible:true,locked:false,keys:[{frame:0,shapes:[{...art,id:'cover-shape',x:183,y:50,width:10,height:12,rotation:0,fill:'#00ff00'}]}]});
 await page.addInitScript(project=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null})),p);await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
 const read=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project),before=await read();await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview remembered timeline…',exact:true}).click();
 const d=page.getByRole('dialog',{name:'Preview remembered motion',exact:true});await d.getByLabel('Remembered preview frame').fill('5');await d.getByRole('button',{name:'Render remembered pose',exact:true}).click();
 const image=d.getByRole('img',{name:'Remembered motion pose'}),list=d.getByLabel('Sampled root artwork'),apply=d.getByRole('button',{name:'Promote picked pose to shared key'});
 await expect(image).toBeVisible();await page.addStyleTag({content:'img[alt="Remembered motion pose"]{width:200px!important;height:140px!important;max-height:none!important}'});
 // 400x200 art centered in 200x140 box: half scale with a 20px top letterbox.
 await image.click({position:{x:95,y:58}});await expect(list).toHaveValue(JSON.stringify([l.id,'rotated']));
 await image.click({position:{x:94,y:48}});await expect(d.getByRole('status')).toContainText('top artwork');await expect(apply).toBeDisabled();
 await list.selectOption(JSON.stringify([l.id,'rotated']));await image.click({position:{x:94,y:5}});await expect(list).toHaveValue('');await expect(apply).toBeDisabled();
 expect(await read()).toEqual(before);await image.click({position:{x:95,y:58}});await apply.click();await expect(d).toHaveCount(0);
 const saved=await read();expect(saved.layers[0].keys[4].shapes[0].x).toBe(200);expect(saved.layers[1]).toEqual(before.layers[1]);await page.getByLabel('Drawing stage').focus();await page.keyboard.press('Control+z');expect(await read()).toEqual(before);
});

for(const fail of [false,true])test(`promote and translate preview artwork publishes both halves or neither fail=${fail}`,async({page})=>{
 const p=newProject(),layer=p.layers[0];p.duration=10;p.width=200;p.height=100;
 const art:Vector={id:'pick',kind:'rectangle',x:0,y:10,width:20,height:20,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};
 layer.keys=[{frame:0,shapes:[art,{...art,id:'other',y:60}]},{frame:8,shapes:[{...art,x:80},{...art,id:'other',x:80,y:60}]},{frame:9,shapes:[]}];
 createBasicMotionSpan(p,[layer.id],0,8,'linear',undefined,fail?{startX:16,startY:0,endX:-16,endY:0,tangent:true}:undefined);
 if(!fail)layer.keys[8].shapes[0].x=160;
 await page.addInitScript(project=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null})),p);await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
 const read=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project),before=await read();
 await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview remembered timeline…',exact:true}).click();
 const d=page.getByRole('dialog',{name:'Preview remembered motion',exact:true});await d.getByLabel('Remembered preview frame').fill('5');await d.getByRole('button',{name:'Render remembered pose',exact:true}).click();await d.getByLabel('Sampled root artwork').selectOption(JSON.stringify([layer.id,'pick']));
 const move=d.getByRole('button',{name:'Promote and move picked artwork',exact:true});await expect(move).toBeDisabled();await d.getByLabel('Picked pose X offset').fill(fail?'40':'20');await d.getByLabel('Picked pose Y offset').fill(fail?'0':'8');expect(await read()).toEqual(before);await move.click();
 if(fail){await expect(d.getByRole('status')).toContainText(/tangent/i);expect(await read()).toEqual(before);
  // The split itself is valid: only translating its shared endpoint makes the right tangent stationary.
  await d.getByRole('button',{name:'Render remembered pose',exact:true}).click();await d.getByLabel('Sampled root artwork').selectOption(JSON.stringify([layer.id,'pick']));await d.getByRole('button',{name:'Promote picked pose to shared key',exact:true}).click();
  await expect(d).toHaveCount(0);const promoted=await read();expect(promoted.layers[0].motionSpans).toHaveLength(2);expect(promoted.layers[0].keys).toEqual(before.layers[0].keys);
  await page.getByLabel('Drawing stage').focus();await page.keyboard.press('Control+z');expect(await read()).toEqual(before);return;}
 await expect(d).toHaveCount(0);const saved=await read(),keys=saved.layers[0].keys;
 expect(saved.layers[0].motionSpans!.map(s=>[s.start,s.end])).toEqual([[0,4],[4,8]]);
 expect([2,4,6].map(i=>[keys[i].shapes[0].x,keys[i].shapes[0].y])).toEqual([[50,14],[100,18],[130,14]]);
 expect(keys.map(k=>k.shapes[1])).toEqual(before.layers[0].keys.map(k=>k.shapes[1]));expect(keys[0]).toEqual(layer.keys[0]);expect(keys.slice(8)).toEqual(layer.keys.slice(8));
 await page.getByLabel('Drawing stage').focus();await page.keyboard.press('Control+z');expect(await read()).toEqual(before);await page.keyboard.press('Control+Shift+z');expect(await read()).toEqual(saved);
});

for(const mode of ['commit','cancel','source'])test(`drag picked preview offsets with captured ownership ${mode}`,async({page})=>{
 const p=newProject(),l=p.layers[0];p.width=200;p.height=100;p.duration=10;
 const art:Vector={id:'drag',kind:'rectangle',x:0,y:20,width:20,height:20,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};
 l.keys=[{frame:0,shapes:[art]},{frame:8,shapes:[{...art,x:80}]}];createBasicMotionSpan(p,[l.id],0,8,'linear');l.keys[8].shapes[0].x=160;
 await page.addInitScript(project=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null})),p);await recoverRememberedFixture(page);
 const read=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project),before=await read();
 await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview remembered timeline…',exact:true}).click();const d=page.getByRole('dialog',{name:'Preview remembered motion',exact:true});
 await d.getByLabel('Remembered preview frame').fill('5');await d.getByRole('button',{name:'Render remembered pose',exact:true}).click();
 const image=d.getByRole('img',{name:'Remembered motion pose'}),x=d.getByLabel('Picked pose X offset'),y=d.getByLabel('Picked pose Y offset'),commit=d.getByRole('button',{name:'Promote and move picked artwork',exact:true});
 await page.addStyleTag({content:'img[alt="Remembered motion pose"]{width:100px!important;height:80px!important;max-height:none!important}'});
 await image.click({position:{x:45,y:30}});await x.fill('3');await y.fill('2');
 const begin=async()=>{await image.scrollIntoViewIfNeeded();const box=(await image.boundingBox())!;await page.mouse.move(box.x+45,box.y+30);await page.mouse.down();await page.mouse.move(box.x+55,box.y+34);await expect(x).toHaveValue('20');await expect(y).toHaveValue('8');await expect(commit).toBeDisabled();};
 await begin();expect(await read()).toEqual(before);
 if(mode==='commit'){
  await page.mouse.up();await expect(commit).toBeEnabled();expect(await read()).toEqual(before);await commit.click();await expect(d).toHaveCount(0);await expect(page.getByLabel('Drawing stage')).toBeFocused();const saved=await read();
  expect(saved.layers[0].keys[4].shapes[0]).toMatchObject({x:100,y:28});expect(saved.layers[0].motionSpans).toHaveLength(2);await page.getByLabel('Drawing stage').focus();await page.keyboard.press('Control+z');expect(await read()).toEqual(before);
 }else if(mode==='cancel'){
  await page.keyboard.press('Escape');await page.mouse.up();await expect(x).toHaveValue('3');await expect(y).toHaveValue('2');await begin();
  await image.dispatchEvent('pointercancel',{pointerId:1});await page.mouse.up();await expect(x).toHaveValue('3');await begin();
  await image.evaluate(el=>(el as HTMLImageElement).style.setProperty('width','110px','important'));await expect(x).toHaveValue('3');await page.mouse.up();expect(await read()).toEqual(before);
 }else{
  await page.getByLabel('Toggle lock '+l.name,{exact:true}).evaluate(el=>(el as HTMLButtonElement).click());await page.mouse.up();await expect(d.getByRole('status')).toContainText('Motion source changed');await expect(commit).toHaveCount(0);
  const locked=await read();expect(locked.layers[0].motionSpans).toEqual(before.layers[0].motionSpans);expect(locked.layers[0].keys).toEqual(before.layers[0].keys);
 }
});

for(const mode of ['success','reject','cancel'])test(`detached proposed move still respects source ownership ${mode}`,async({page})=>{
 const fail=mode==='reject',p=newProject(),layer=p.layers[0];p.duration=10;p.width=200;p.height=100;
 const art:Vector={id:'pick',kind:'rectangle',x:0,y:10,width:20,height:20,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};
 layer.keys=[{frame:0,shapes:[art,{...art,id:'other',y:60}]},{frame:8,shapes:[{...art,x:80},{...art,id:'other',x:80,y:60}]},{frame:9,shapes:[]}];
 createBasicMotionSpan(p,[layer.id],0,8,'linear',undefined,fail?{startX:16,startY:0,endX:-16,endY:0,tangent:true}:undefined);
 if(!fail)layer.keys[8].shapes[0].x=160;
 if(mode==='cancel')await page.addInitScript(()=>{const original=HTMLCanvasElement.prototype.toBlob;HTMLCanvasElement.prototype.toBlob=function(...args){if(window.frameElement&&parent.document.querySelector('img[alt="Remembered motion pose"]')){document.documentElement.dataset.encoding='stalled';return;}return original.apply(this,args);};});
 await page.addInitScript(project=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null})),p);await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
 const read=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project),before=await read();
 await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview remembered timeline…',exact:true}).click();
 const d=page.getByRole('dialog',{name:'Preview remembered motion',exact:true});await d.getByLabel('Remembered preview frame').fill('5');await d.getByRole('button',{name:'Render remembered pose',exact:true}).click();await d.getByLabel('Sampled root artwork').selectOption(JSON.stringify([layer.id,'pick']));
 const preview=d.getByRole('button',{name:'Preview proposed move',exact:true}),proposed=d.getByRole('img',{name:'Proposed moved pose',exact:true}),source=d.getByRole('img',{name:'Remembered motion pose',exact:true}),offset=d.getByLabel('Picked pose X offset'),apply=d.getByRole('button',{name:'Promote and move picked artwork',exact:true});
 await offset.fill(fail?'40':'20');await d.getByLabel('Picked pose Y offset').fill(fail?'0':'8');await preview.click();
 if(fail){await expect(d.getByRole('status')).toContainText(/tangent/i);await expect(proposed).toHaveCount(0);await expect(source).toBeVisible();expect(await read()).toEqual(before);return;}
 if(mode==='cancel'){
  const stalled=page.frameLocator('iframe[title="PNG frame renderer"]').locator('html');
  await expect(stalled).toHaveAttribute('data-encoding','stalled');await d.getByRole('button',{name:'Cancel proposed pose',exact:true}).click();await expect(page.locator('iframe')).toHaveCount(0);await expect(source).toBeVisible();await expect(apply).toBeEnabled();
  await preview.click();await expect(stalled).toHaveAttribute('data-encoding','stalled');await offset.fill('10');await expect(page.locator('iframe')).toHaveCount(0);await expect(proposed).toHaveCount(0);expect(await read()).toEqual(before);
  await preview.click();await expect(stalled).toHaveAttribute('data-encoding','stalled');await page.getByLabel('Toggle lock '+layer.name,{exact:true}).evaluate(el=>(el as HTMLButtonElement).click());await expect(page.locator('iframe')).toHaveCount(0);await expect(d.getByLabel('Sampled root artwork')).toHaveCount(0);expect((await read()).layers[0].keys).toEqual(before.layers[0].keys);return;
 }
 await expect(proposed).toBeVisible();const points=async(img:typeof source)=>img.evaluate(async el=>{const i=el as HTMLImageElement;await i.decode();const c=document.createElement('canvas');c.width=i.naturalWidth;c.height=i.naturalHeight;const ctx=c.getContext('2d')!;ctx.drawImage(i,0,0);return [85,105].map(x=>Array.from(ctx.getImageData(x,23,1,1).data));});
 const src=await points(source),dst=await points(proposed);expect(src[0]).toEqual([255,0,0,255]);expect(dst[1]).toEqual(src[0]);expect(src[1]).not.toEqual(src[0]);expect(dst[0]).toEqual(src[1]);expect(await read()).toEqual(before);
 await offset.fill('22');await expect(proposed).toHaveCount(0);await offset.fill('20');await preview.click();await expect(proposed).toBeVisible();await apply.click();await expect(d).toHaveCount(0);expect((await read()).layers[0].keys[4].shapes[0]).toMatchObject({x:100,y:18});await page.getByLabel('Drawing stage').focus();await page.keyboard.press('Control+z');expect(await read()).toEqual(before);
});

test('schema 47 opacity channels survive recovery and unrelated layer history',async({page})=>{
 const project=newProject(),l=project.layers[0];project.duration=8;
 l.keys[0].shapes=[{id:'art',kind:'rectangle',x:0,y:0,width:20,height:20,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]}];
 project.opacityBindings=[{layerId:l.id,shapeId:'art',start:1,end:6,keys:[{frame:1,opacity:0,ease:'in'},{frame:5,opacity:1}]}];
 await page.addInitScript(project=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null})),{...project,schemaVersion:47});
 await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
 const read=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
 await page.getByRole('button',{name:'Add layer',exact:true}).click();const saved=await read();expect(saved.schemaVersion).toBe(59);expect(saved.opacityBindings).toEqual(project.opacityBindings);expect(saved.layers).toHaveLength(2);
 await page.getByLabel('Drawing stage').focus();await page.keyboard.press('Control+z');expect(await read()).toEqual(project);await page.keyboard.press('Control+Shift+z');expect(await read()).toEqual(saved);
});

for(const mode of ['shape','movie','graphic-route','button'])test(`detached replay samples stored root opacity without resetting exposures: ${mode}`,async({page})=>{
 const project=newProject();project.duration=10;project.width=80;project.height=40;project.background='#ffffff';
 const art:Vector={id:'ink',kind:'rectangle',x:0,y:0,width:20,height:20,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[],opacity:0.5};
 const definition={id:'child',name:'Child',width:20,height:20,shapes:[art],timeline:{duration:3,keys:[{frame:1,shapes:[{...art,fill:'#00ff00'}]},{frame:2,shapes:[{...art,fill:'#0000ff'}]}]}};
 const button={...structuredClone(definition),id:'button',name:'Button',buttonStates:{up:0,over:1,down:2,hit:0}};
 project.symbols=mode==='graphic-route'?[definition,button]:mode==='button'?[button]:[definition];
 const root:Vector=mode==='shape'?{...art,id:'root',opacity:0}:{...art,id:'root',kind:'symbol',symbolId:mode==='button'?'button':'child',symbolPlayback:{mode:mode==='movie'?'movie':'loop',firstFrame:0},opacity:0};
 const sibling:Vector={...art,id:'sibling',x:40,fill:'#000000',opacity:1};
 project.layers[0].keys=[{frame:0,shapes:[root,sibling]},{frame:7,shapes:[sibling]},{frame:8,shapes:[{...root,opacity:0.75},sibling]}];
 project.opacityBindings=[{layerId:project.layers[0].id,shapeId:'root',start:1,end:5,keys:[{frame:1,opacity:0,ease:{kind:'cubic',x1:1/3,x2:2/3,y1:0,y2:0}},{frame:5,opacity:1}]}];
 project.frameScripts=[{frame:0,source:'throw new Error("must remain inert")'}];
 await page.addInitScript(project=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null})),project);await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
 await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview remembered timeline…',exact:true}).click();const d=page.getByRole('dialog',{name:'Preview remembered motion',exact:true});
 for(const f of [0,3,5,6,8]){
  await d.getByLabel('Remembered preview frame').fill(String(f+1));await d.getByRole('button',{name:'Render remembered pose',exact:true}).click();await expect(d.getByRole('status')).toContainText(`Remembered pose at frame ${f+1}.`);
  const [pixel,other]=await d.getByRole('img',{name:'Remembered motion pose'}).evaluate(async(el)=>{const img=el as HTMLImageElement;await img.decode();const c=document.createElement('canvas');c.width=img.naturalWidth;c.height=img.naturalHeight;const x=c.getContext('2d')!;x.drawImage(img,0,0);return [5,45].map(px=>Array.from(x.getImageData(px,5,1,1).data));});
  const alpha=(mode==='shape'?1:0.5)*(f===3?0.125:f===5?1:f===8?0.75:0),tint=f===5&&(mode==='movie'||mode==='graphic-route')?2:0;
  for(let i=0;i<3;i++)expect(Math.abs(pixel[i]-(i===tint?255:Math.round(255*(1-alpha))))).toBeLessThanOrEqual(1);expect(other).toEqual([0,0,0,255]);
 }
 await d.getByRole('button',{name:'Close dialog',exact:true}).click();expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
});

test('point selection follows saved root opacity on a remembered still',async({page})=>{
 const p=newProject(),l=p.layers[0];p.width=80;p.height=40;p.duration=7;
 const art:Vector={id:'lower',kind:'rectangle',x:0,y:0,width:20,height:20,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};
 l.keys=[0,6].map(frame=>({frame,shapes:[{...art},{...art,id:'upper',fill:'#00ff00',opacity:0}]}));createBasicMotionSpan(p,[l.id],0,6,'linear');
 p.opacityBindings=[{layerId:l.id,shapeId:'upper',start:2,end:4,keys:[{frame:2,opacity:1,ease:'hold'},{frame:4,opacity:0}]}];
 await page.addInitScript(project=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null})),p);await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
 await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview remembered timeline…',exact:true}).click();const d=page.getByRole('dialog',{name:'Preview remembered motion',exact:true});
 for(const [frame,id] of [[3,'upper'],[4,'lower']] as const){
  await d.getByLabel('Remembered preview frame').fill(String(frame+1));await d.getByRole('button',{name:'Render remembered pose',exact:true}).click();await expect(d.getByRole('status')).toContainText('Remembered pose at frame '+(frame+1));await d.getByRole('img',{name:'Remembered motion pose'}).click({position:{x:5,y:5}});await expect(d.getByLabel('Sampled root artwork')).toHaveValue(JSON.stringify([l.id,id]));
 }
 expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
});

for (const routeButtons of [false, true]) test(`stage scrub and WebGL play held graphic opacity (button routing ${routeButtons})`, async ({ page }) => {
  const p = newProject();
  p.duration = 4;
  p.fps = 3;
  p.width = 120;
  p.height = 80;
  p.background = '#ffffff';
  const art: Vector = {id:'ink', kind:'rectangle', x:0, y:0, width:120, height:80, rotation:0,
    fill:'#ff0000', stroke:'#000000', strokeWidth:0, points:[]};
  p.symbols = [{id:'graphic', name:'Graphic', width:120, height:80, shapes:[art],
    timeline:{duration:2, keys:[{frame:1, shapes:[{...art, fill:'#00ff00'}]}]}}];
  if (routeButtons) p.symbols.push({...structuredClone(p.symbols[0]), id:'button',
    buttonStates:{up:0, over:1, down:1, hit:0}});
  p.layers[0].keys[0].shapes = [{...art, id:'root', kind:'symbol', symbolId:'graphic', opacity:0}];
  p.opacityBindings = [{layerId:p.layers[0].id, shapeId:'root', start:1, end:2,
    keys:[{frame:1, opacity:1},{frame:2, opacity:0.5}]}];
  await page.addInitScript(project => localStorage.setItem('splash-recovery-v1', JSON.stringify({project, folder:null, manifest:null})), p);
  await page.goto('/');
  await recoverTestMovieProject(page);
  const recovery = () => page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
  const before = await recovery();
  const timeline = page.getByLabel('Timeline frames');
  const stage = page.getByLabel('Drawing stage');
  const stagePixel = () => stage.evaluate(el => {
    const c = el as HTMLCanvasElement;
    return Array.from(c.getContext('2d')!.getImageData(c.width/2+5,c.height/2+5,1,1).data);
  });
  for (const [frame, color] of [[1,[0,255,0,255]], [2,[255,127,127,255]], [3,[255,255,255,255]]] as const) {
    await timeline.click({position:{x:9+18*frame,y:40}});
    await expect.poll(stagePixel).toEqual(color);
  }
  await stage.focus();
  await page.keyboard.press('Control+Enter');
  const movie = page.getByRole('dialog', {name:'Test movie', exact:true});
  await expect(movie.getByRole('button', {name:'Close ×', exact:true})).toBeFocused();
  await expect(page.getByText('WebGL · PixiJS',{exact:true})).toBeVisible();
  const preview = page.getByLabel('Test movie interaction');
  const previewPixel = async () => {
    const png = (await preview.screenshot()).toString('base64');
    return page.evaluate(async data => {
      const image = new Image();
      image.src = 'data:image/png;base64,' + data;
      await image.decode();
      const c = document.createElement('canvas');
      const ctx = c.getContext('2d')!;
      ctx.drawImage(image,Math.floor(image.width/2),Math.floor(image.height/2),1,1,0,0,1,1);
      return Array.from(ctx.getImageData(0,0,1,1).data);
    }, png);
  };
  await expect.poll(previewPixel, {intervals:[50]}).toEqual([0,255,0,255]);
  await expect.poll(async () => {
    const [r,g,b] = await previewPixel();
    return r === 255 && Math.abs(g-128)<=2 && Math.abs(b-128)<=2;
  }, {intervals:[50]}).toBe(true);
  await page.keyboard.press('Escape');
  await expect(movie).toHaveCount(0);
  await expect(stage).toBeFocused();
  expect(await recovery()).toBe(before);
});

test('author selected root opacity keys in one edit and reject invalid intervals', async ({ page }) => {
  const project = newProject(), layer = project.layers[0];
  project.duration = 8;
  const art: Vector = {id:'ink', kind:'rectangle', x:project.width/2, y:project.height/2,
    width:50, height:50, rotation:0, fill:'#ff0000', stroke:'#000000', strokeWidth:0, points:[]};
  layer.keys = [{frame:0, shapes:[art]}, {frame:6, shapes:[]}];
  await page.addInitScript(p => localStorage.setItem('splash-recovery-v1', JSON.stringify({
    project:p, folder:null, manifest:null,
  })), project);
  await page.goto('/');
  await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  const stage = page.getByLabel('Drawing stage'), timeline = page.getByLabel('Timeline frames');
  await timeline.click({position:{x:27,y:40}});
  await page.getByRole('button',{name:'Selection',exact:true}).click();
  const box = (await stage.boundingBox())!;
  await page.mouse.click(box.x+box.width/2+8, box.y+box.height/2+8);
  const add = page.getByRole('button',{name:'Add opacity channel',exact:true});
  const form = page.getByRole('region',{name:'New opacity channel'});
  const apply = form.getByRole('button',{name:'Apply opacity channel'});
  await add.click();
  await apply.click();
  await expect(form.getByRole('alert')).toContainText('exist uniquely');
  expect(await read()).toEqual(project);
  await form.getByLabel('Last frame').fill('6');
  const first = form.getByRole('group',{name:'Opacity key 1'});
  await first.getByLabel('Opacity (%)',{exact:true}).fill('20');
  await first.getByLabel('Outgoing easing').selectOption('out');
  await form.getByRole('button',{name:'Add opacity key'}).click();
  const last = form.getByRole('group',{name:'Opacity key 2'});
  await last.getByLabel('Frame',{exact:true}).fill('5');
  await last.getByLabel('Opacity (%)',{exact:true}).fill('85');
  await apply.click();
  await expect(form).toHaveCount(0);
  const saved = await read();
  expect(saved).toEqual({...project, opacityBindings:[{layerId:layer.id,shapeId:'ink',start:1,end:5,
    keys:[{frame:1,opacity:0.2,ease:'out'},{frame:4,opacity:0.85,ease:'linear'}]}]});
  await add.click();
  await form.getByLabel('Last frame').fill('4');
  await apply.click();
  await expect(form.getByRole('alert')).toContainText('overlap');
  expect(await read()).toEqual(saved);
  await timeline.click({position:{x:45,y:40}});
  await expect(form).toHaveCount(0);
  await stage.focus();
  await page.keyboard.press('Control+z');
  expect(await read()).toEqual(project);
  await page.keyboard.press('Control+Shift+z');
  expect(await read()).toEqual(saved);
});

test('opacity draft follows its selection and is discarded on cancel or layer lock', async ({page}) => {
  const p = newProject(), layer = p.layers[0];
  const a: Vector = {id:'a',kind:'rectangle',x:p.width/2,y:p.height/2,width:24,height:24,
    rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};
  layer.keys[0].shapes = [a,{...a,id:'b',x:a.x+65,opacity:0.4}];
  await page.addInitScript(project => localStorage.setItem('splash-recovery-v1', JSON.stringify({
    project,folder:null,manifest:null,
  })),p);
  await page.goto('/');
  await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  await page.getByRole('button',{name:'Selection',exact:true}).click();
  const box = (await page.getByLabel('Drawing stage').boundingBox())!;
  const pick = (offset: number) => page.mouse.click(box.x+box.width/2+offset,box.y+box.height/2+8);
  const add = page.getByRole('button',{name:'Add opacity channel',exact:true});
  const draft = page.getByRole('region',{name:'New opacity channel'});
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  await pick(8);
  await add.click();
  await draft.getByLabel('Opacity (%)',{exact:true}).fill('12');
  const zoom = Number(await page.getByRole('combobox',{name:'Zoom',exact:true}).inputValue());
  await pick(73 * zoom);
  await expect(draft).toHaveCount(0);
  await add.click();
  await expect(draft.getByLabel('Opacity (%)',{exact:true})).toHaveValue('40');
  await draft.getByRole('button',{name:'Cancel',exact:true}).click();
  expect(await read()).toEqual(p);
  await add.click();
  await page.getByLabel('Toggle lock '+layer.name,{exact:true}).click();
  await expect(draft).toHaveCount(0);
  await expect(add).toHaveCount(0);
  expect(await read()).toEqual({...p,layers:[{...layer,locked:true}]});
});

test('revise and remove the selected opacity interval with exact custom keys and history', async ({page}) => {
  const p = newProject(), layer = p.layers[0];
  p.duration = 10;
  const art: Vector = {id:'a',kind:'rectangle',x:p.width/2,y:p.height/2,width:40,height:40,
    rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};
  layer.keys[0].shapes = [art];
  const later = {layerId:layer.id,shapeId:'a',start:6,end:9,keys:[{frame:8,opacity:0.3}]};
  const target = {layerId:layer.id,shapeId:'a',start:0,end:4,keys:[
    {frame:0,opacity:7/997,ease:{kind:'cubic' as const,x1:0.3,y1:0,x2:0.8,y2:1}},
    {frame:4,opacity:0.7},
  ]};
  p.opacityBindings = [later,target];
  await page.addInitScript(project => localStorage.setItem('splash-recovery-v1', JSON.stringify({
    project, folder:null, manifest:null,
  })),p);
  await page.goto('/');
  await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  await page.getByRole('button',{name:'Selection',exact:true}).click();
  const stage = page.getByLabel('Drawing stage');
  const box = (await stage.boundingBox())!;
  const pick = () => page.mouse.click(box.x+box.width/2+8,box.y+box.height/2+8);
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  const edit = page.getByRole('button',{name:'Edit opacity channel',exact:true});
  const draft = page.getByRole('region',{name:'Edit opacity channel'});
  const apply = draft.getByRole('button',{name:'Apply opacity channel'});
  await pick();
  await edit.click();
  await expect(draft.getByRole('group',{name:'Opacity key 1'}).getByLabel('Outgoing easing')).toHaveValue('custom');
  await draft.getByLabel('Last frame').fill('7');
  await apply.click();
  await expect(draft.getByRole('alert')).toContainText('overlap');
  expect(await read()).toEqual(p);
  await draft.getByLabel('Last frame').fill('6');
  await draft.getByRole('group',{name:'Opacity key 2'}).getByLabel('Opacity (%)',{exact:true}).fill('60');
  await apply.click();
  const revised = structuredClone(p);
  revised.opacityBindings![1].end = 5;
  revised.opacityBindings![1].keys = [target.keys[0],{frame:4,opacity:0.6}];
  expect(await read()).toEqual(revised);
  await edit.click();
  await draft.getByRole('button',{name:'Remove opacity channel'}).click();
  const removed = {...p,opacityBindings:[later]};
  expect(await read()).toEqual(removed);
  await stage.focus();
  for (const [shortcut,expected] of [['Control+z',revised],['Control+z',p],
    ['Control+Shift+z',revised],['Control+Shift+z',removed]] as const) {
    await page.keyboard.press(shortcut);
    expect(await read()).toEqual(expected);
  }
  await page.getByLabel('Timeline frames').click({position:{x:135,y:40}});
  await pick();
  await edit.click();
  await expect(draft.getByLabel('First frame')).toHaveValue('7');
  await page.getByLabel('Timeline frames').click({position:{x:9,y:40}});
  await expect(draft).toHaveCount(0);
  expect(await read()).toEqual(removed);
  await page.getByLabel('Timeline frames').click({position:{x:135,y:40}});
  await pick();
  await edit.click();
  await draft.getByRole('button',{name:'Remove opacity channel'}).click();
  const unbound = structuredClone(p);
  delete unbound.opacityBindings;
  expect(await read()).toEqual(unbound);
  await stage.focus();
  await page.keyboard.press('Control+z');
  expect(await read()).toEqual(removed);
});

for (const cut of [false,true]) test(`stage removal respects opacity later in the hold and preserves clipboard (cut ${cut})`, async ({page}) => {
  const p = newProject(), layer = p.layers[0];
  p.duration = 9;
  const art: Vector = {id:'target',kind:'rectangle',x:p.width/2,y:p.height/2,width:30,height:30,
    rotation:0,fill:'#aa0000',stroke:'#000000',strokeWidth:0,points:[],groups:['pair']};
  const peer = {...art,id:'peer',x:art.x+40,fill:'#00bb00'};
  const seed = {...art,id:'seed',x:art.x+90,fill:'#0000cc',groups:[]};
  layer.keys = [0,6].map(frame => ({frame,shapes:structuredClone([art,peer,seed])}));
  p.opacityBindings = [{layerId:layer.id,shapeId:art.id,start:3,end:4,keys:[{frame:3,opacity:0.5}]}];
  await page.addInitScript(project=>localStorage.setItem('splash-recovery-v1',JSON.stringify({
    project,folder:null,manifest:null,
  })),p);
  await page.goto('/');
  await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  await page.getByRole('button',{name:'Selection',exact:true}).click();
  const stage = page.getByLabel('Drawing stage'), timeline = page.getByLabel('Timeline frames');
  const read = () => page.evaluate(()=>JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  const pick = async (dx:number) => {
    const box = (await stage.boundingBox())!;
    const zoom = Number(await page.getByRole('combobox',{name:'Zoom',exact:true}).inputValue());
    await page.mouse.click(box.x+box.width/2+dx*zoom,box.y+box.height/2+12*zoom);
  };
  const press = async (shortcut:string) => {
    await stage.focus();
    await page.keyboard.press(shortcut);
  };
  const remove = cut ? 'Control+x' : 'Delete';
  await pick(102);
  await press('Control+c');
  await timeline.click({position:{x:27,y:40}});
  await pick(12);
  await press(remove);
  await expect(page.getByRole('alert')).toContainText('uniquely');
  await expect(page.getByText('2 vectors selected.',{exact:false})).toBeVisible();
  expect(await read()).toEqual(p);
  await page.getByRole('alert').getByRole('button',{name:'Dismiss'}).click();
  await press('Control+v');
  const pasted = await read();
  expect(pasted.layers[0].keys[0].shapes.map(s=>s.fill)).toEqual([art.fill,peer.fill,seed.fill,seed.fill]);
  await press('Control+z');
  expect(await read()).toEqual(p);
  await timeline.click({position:{x:135,y:40}});
  await pick(12);
  await press(remove);
  const removed = structuredClone(p);
  removed.layers[0].keys[1].shapes = [seed];
  expect(await read()).toEqual(removed);
  await press('Control+z');
  expect(await read()).toEqual(p);
  await press('Control+Shift+z');
  expect(await read()).toEqual(removed);
  await press('Control+v');
  const after = await read();
  expect(after.layers[0].keys[1].shapes.map(s=>s.fill)).toEqual(cut?[seed.fill,art.fill,peer.fill]:[seed.fill,seed.fill]);
  expect(after.opacityBindings).toEqual(p.opacityBindings);
});

for (const stale of [false, true]) test(`distribute remembered motion into independently editable tracks (stale ${stale})`, async ({page}) => {
  const p = newProject(), source = p.layers[0];
  p.duration = 10;
  const art: Vector = {id:'single',kind:'rectangle',x:20,y:40,width:30,height:30,rotation:0,
    fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};
  source.keys = [0,4,8].map(frame=>({frame,shapes:[{...art,x:20+frame*5},
    {...art,id:'b',groups:['outer'],y:40+frame*10},{...art,id:'c',groups:['outer','inner'],x:80+frame*10}]}));
  createBasicMotionSpan(p,[source.id],0,4,'linear');
  createBasicMotionSpan(p,[source.id],4,8,'out');
  p.opacityBindings = [{layerId:source.id,shapeId:'b',start:0,end:8,keys:[{frame:1,opacity:0.5}]}];
  if (stale) source.keys[6].shapes[1].x++;
  await page.addInitScript(project=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null})),p);
  await page.goto('/');
  await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  const timeline = page.getByLabel('Timeline frames');
  const cell = (frame:number) => timeline.click({position:{x:9+18*frame,y:40}});
  const read = () => page.evaluate(()=>JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  await cell(0);
  await page.getByText('Layer organization',{exact:true}).click();
  await page.getByRole('button',{name:'Distribute artwork to layers',exact:true}).click();
  if (stale) {
    await expect(page.getByRole('alert')).toContainText('Generated keys changed');
    expect(await read()).toEqual(p);
    await page.getByLabel('Drawing stage').focus();
    await page.keyboard.press('Control+z');
    expect(await read()).toEqual(p);
    return;
  }
  const split = await read(), [single,group] = split.layers;
  expect(split.layers).toHaveLength(2);
  expect(split.opacityBindings).toEqual([{...p.opacityBindings[0],layerId:group.id}]);
  for (const [i,key] of source.keys.entries())
    expect([...single.keys[i].shapes,...group.keys[i].shapes]).toEqual(key.shapes);
  for (const layer of split.layers) for (const span of layer.motionSpans!)
    expect(JSON.parse(span.baseline)).toEqual(layer.keys.filter(k=>k.frame>span.start&&k.frame<span.end));
  await cell(0);
  await page.keyboard.down('Shift');
  await cell(4);
  await page.keyboard.up('Shift');
  await page.getByLabel('Remembered motion easing',{exact:true}).selectOption('in');
  await page.getByRole('button',{name:'Apply easing to remembered motion',exact:true}).click();
  const revised = await read();
  expect(revised.layers[0]).toEqual(single);
  expect(revised.layers[1].motionSpans![0].ease).toBe('in');
  expect(revised.layers[1].keys[2].shapes[0].y).toBeLessThan(group.keys[2].shapes[0].y);
  await page.getByLabel('Drawing stage').focus();
  for (const [key, expected] of [['Control+z',split],['Control+z',p],
    ['Control+Shift+z',split],['Control+Shift+z',revised]] as const) {
    await page.keyboard.press(key);
    expect(await read()).toEqual(expected);
  }
});

for(const distance of [false,true])for(const cut of distance?[2,4,6]:[3,4,6])test(`curved waypoint nonzero tangent preserved split in ${"main"} at ${cut} (distance ${distance})`,async({page})=>{
  const p=newProject(),layer=p.layers[0],end=distance?8:12;p.duration=end+2;p.width=200;p.height=100;
  const art:Vector={id:'curve',kind:'rectangle',x:0,y:0,width:10,height:10,rotation:90,
    fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};
  layer.keys=[{frame:0,shapes:[art]},{frame:end,shapes:[{...art,x:distance?96:90,y:distance?96:40,rotation:150}]},{frame:end+1,shapes:[]}];
  createBasicMotionSpan(p,[layer.id],0,end,'linear',undefined,{startX:0,startY:0,endX:0,endY:0,distance,
    curvedWaypoints:true,waypoints:distance?[{x:48,y:48}]:[{x:30,y:30},{x:60,y:10}],
    ...(distance?{waypointTangents:[{x:16-1/4096,y:16+1/4096},{x:16-1/4096,y:16+1/4096},{x:16-1/4096,y:16+1/4096}]}:{}),
    tangent:true,headingOffset:10,headingOffsetEnd:30});
  let original=structuredClone(layer.keys);

  await page.addInitScript(project=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null})),p);
  await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  const read=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project),suffix=('');
  const open=async()=>{

  };
  await open();
  {
    const box=(await page.getByLabel('Timeline frames').boundingBox())!;
    await page.mouse.click(box.x+9,box.y+40);await page.keyboard.down('Shift');
    await page.mouse.click(box.x+9+18*end,box.y+40);await page.keyboard.up('Shift');
  }
  await page.getByRole('button',{name:`Select remembered${suffix} frames 1–${end+1}`,exact:true}).click();
  // Establish Chromium's own exact generated baseline before preserved reconstruction.
  await page.getByRole('button',{name:`Refresh remembered${suffix} motion`,exact:true}).click();

  Object.assign(p,await read());
  original=(structuredClone(p.layers[0].keys));

  const split=page.getByRole('button',{name:`Split and regenerate remembered${suffix} motion`,exact:true}),
    input=page.getByLabel(`Remembered${suffix} motion split frame`,{exact:true});
  await page.getByLabel(`Preserve simple${suffix} motion when splitting`,{exact:true}).check();
  await input.fill('2');await split.click();
  await expect(page.getByRole('alert')).toContainText(/three frames/i);expect(await read()).toEqual(p);
  await input.fill(String(cut+1));await split.click();
  await expect(page.getByRole('button',{name:`Select remembered${suffix} frames 1–${cut+1}`,exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:`Select remembered${suffix} frames ${cut+1}–${end+1}`,exact:true})).toBeVisible();

  const saved=await read(),track=(saved.layers[0]);
  expect(saved.schemaVersion).toBe(59);expect(track.motionSpans!.map(s=>[s.start,s.end])).toEqual([[0,cut],[cut,end]]);
  const result=(track.keys);
  expect(result).toEqual(original);
  if(!distance)expect(track.motionSpans![1].path!.curvedWaypoints).toBe(true);
  else expect(track.motionSpans!.every(s=>s.path!.distance && s.path!.tangent)).toBe(true);
  expect(track.motionSpans![1].path!.headingOffsetEnd).toBe(30);
  await page.getByLabel('Drawing stage').focus();await page.keyboard.press('Control+z');expect(await read()).toEqual(p);
  await page.keyboard.press('Control+Shift+z');expect(await read()).toEqual(saved);
  await open();
  for(const interval of [`1–${cut+1}`,`${cut+1}–${end+1}`]){
    await page.getByRole('button',{name:`Select remembered${suffix} frames ${interval}`,exact:true}).click();
    await page.getByRole('button',{name:`Refresh remembered${suffix} motion`,exact:true}).click();
  }

  const refreshed=await read(),keys=(refreshed.layers[0].keys);
  for(let i=0;i<=end;i++)for(const field of ['x','y','rotation'] as const)
    expect(keys[i].shapes[0][field]).toBeCloseTo(original[i].shapes[0][field],10);
  expect(keys[end+1]).toEqual(original[end+1]);
});

for(const conflict of [false,true])for(const distance of [false,true])
test(`curved tangent reversal in ${"main"} (conflict ${conflict}, distance ${distance})`,async({page})=>{
  const p=newProject(),layer=p.layers[0],end=distance?8:12;p.duration=end+2;p.width=200;p.height=100;
  const art:Vector={id:'reversed',kind:'rectangle',x:0,y:0,width:10,height:10,rotation:90,
    fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};
  layer.keys=[{frame:0,shapes:[art]},{frame:end,shapes:[{...art,x:distance?96:90,y:distance?0:40,rotation:150}]},{frame:end+1,shapes:[]}];
  if(conflict){
    layer.keys[0].shapes.push({...art,id:'other',x:10});
    layer.keys[1].shapes.push({...art,id:'other',x:110,y:distance?0:40,rotation:150});
  }
  createBasicMotionSpan(p,[layer.id],0,end,'in',undefined,{startX:0,startY:0,endX:0,endY:0,distance,
    curvedWaypoints:true,waypoints:distance?[{x:48,y:32}]:[{x:30,y:30},{x:60,y:10}],
    ...(distance?{waypointTangents:[{x:16,y:32},{x:16,y:0},{x:16,y:-32}]}:{}),
    tangent:true,headingOffset:10,headingOffsetEnd:30});

  await page.addInitScript(project=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null})),p);
  await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  const read=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project),
    suffix=(''),open=async()=>{

    };
  await open();
  {
    const box=(await page.getByLabel('Timeline frames').boundingBox())!;
    await page.mouse.click(box.x+9,box.y+40);await page.keyboard.down('Shift');
    await page.mouse.click(box.x+9+18*end,box.y+40);await page.keyboard.up('Shift');
  }
  const select=()=>page.getByRole('button',{name:`Select remembered${suffix} frames 1–${end+1}`,exact:true}).click();
  await select();await page.getByRole('button',{name:`Refresh remembered${suffix} motion`,exact:true}).click();

  const before=await read(),original=(before.layers[0].keys);

  await page.getByRole('button',{name:`Reverse remembered${suffix} motion`,exact:true}).click();
  if(conflict){
    await expect(page.getByRole('alert')).toContainText(/shared route/i);expect(await read()).toEqual(before);

    return;
  }

  const saved=await read(),track=(saved.layers[0]),
    result=(track.keys),
    prior=(before.layers[0]);
  expect(track.motionSpans![0].id).toBe(prior.motionSpans![0].id);
  expect(track.motionSpans![0].ease).toBe('out');
  expect(track.motionSpans![0].path!.curvedWaypoints).toBe(true);
  expect(track.motionSpans![0].path!.distance??false).toBe(distance);
  expect(track.motionSpans![0].path!.headingOffsetEnd!-track.motionSpans![0].path!.headingOffset!).toBe(-20);
  for(let i=0;i<=end;i++)expect(result[end-i].shapes).toEqual(original[i].shapes);
  expect(result[end+1]).toEqual(original[end+1]);expect(saved.duration).toBe(before.duration);
  await page.getByLabel('Drawing stage').focus();await page.keyboard.press('Control+z');expect(await read()).toEqual(before);
  await page.keyboard.press('Control+Shift+z');expect(await read()).toEqual(saved);
  await open();await select();
  await page.getByRole('button',{name:`Refresh remembered${suffix} motion`,exact:true}).click();

  const refreshed=await read(),keys=(refreshed.layers[0].keys);
  for(let i=0;i<=end;i++)for(const field of ['x','y','rotation'] as const)
    expect(keys[end-i].shapes[0][field]).toBeCloseTo(original[i].shapes[0][field],10);
});

for(const scenario of ['native','cancel','stale','reject'] as const)
test(`main object hierarchy placement owns drag context (${scenario})`,async({page})=>{
  const p=newProject(),layer=p.layers[0];layer.drawingMode='object';
  const a:Vector={id:'moving',kind:'rectangle',x:p.width/2,y:p.height/2,width:30,height:30,
    rotation:27,transform:[1.2,.2,-.1,.8],pivot:{x:4,y:6},
    fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[],groups:['moving-group']};
  const member:Vector={...a,id:'member',x:a.x+40,y:a.y+20,groups:['moving-group','child']},
    b:Vector={...a,id:'anchor-first',x:a.x+100,groups:['target','unit']},
    c:Vector={...b,id:'anchor-nested',x:a.x+140,groups:['target','unit','nested']},
    d:Vector={...b,id:'other',x:a.x+180,groups:['target']};
  layer.keys=[{frame:0,shapes:[a,member,b,c,d]}];
  await page.addInitScript(project=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null})),p);
  await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  await page.getByRole('button',{name:'Selection',exact:true}).click();
  const stage=page.getByLabel('Drawing stage'),box=(await stage.boundingBox())!;
  await stage.click({position:{x:box.width/2+8,y:box.height/2+8}});
  await page.getByText('Drag or place selected units',{exact:true}).click();
  const source=page.getByRole('button',{name:'Drag selected hierarchy units',exact:true}),
    below=page.getByRole('button',{name:'Place selection below anchor-first in target',exact:true}),
    above=page.getByRole('button',{name:'Place selection above anchor-first in target',exact:true}),
    read=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project),
    moving=page.getByText('Moving selected hierarchy units. Escape cancels.',{exact:true});
  await expect(page.getByRole('button',{name:'Place selection below anchor-nested in target',exact:true})).toHaveCount(0);
  const start=async()=>{
    const data=await page.evaluateHandle(()=>new DataTransfer());
    await source.dispatchEvent('dragstart',{dataTransfer:data});await expect(moving).toBeVisible();
    expect(await read()).toEqual(p);return data;
  };
  const drag=async(target:ReturnType<typeof page.getByRole>)=>{
    await source.scrollIntoViewIfNeeded();
    const from=(await source.boundingBox())!;
    await page.mouse.move(from.x+from.width/2,from.y+from.height/2);await page.mouse.down();
    await page.mouse.move(from.x+from.width/2+10,from.y+from.height/2+2,{steps:3});
    await expect(moving).toBeVisible();
    await target.scrollIntoViewIfNeeded();
    const to=(await target.boundingBox())!;
    await page.mouse.move(to.x+to.width/2,to.y+to.height/2,{steps:10});
    await page.mouse.move(to.x+to.width/2+1,to.y+to.height/2);
    await page.mouse.up();
  };
  if(scenario==='native'){
    await drag(below);
    const moved=structuredClone(p),aa={...a,groups:['target','moving-group']},mm={...member,groups:['target','moving-group','child']};
    moved.layers[0].keys[0].shapes=[aa,mm,b,c,d];await expect.poll(read).toEqual(moved);
    await drag(above);
    const reordered=structuredClone(moved);reordered.layers[0].keys[0].shapes=[b,c,aa,mm,d];
    await expect.poll(read).toEqual(reordered);
    await stage.focus();await page.keyboard.press('Control+z');expect(await read()).toEqual(moved);
    await page.keyboard.press('Control+z');expect(await read()).toEqual(p);
    await page.keyboard.press('Control+Shift+z');expect(await read()).toEqual(moved);
    return;
  }
  if(scenario==='cancel'){
    for(const action of ['escape','end','blur']){
      const data=await start();
      if(action==='escape')await page.keyboard.press('Escape');
      else if(action==='end')await source.dispatchEvent('dragend',{dataTransfer:data});
      else await page.evaluate(()=>window.dispatchEvent(new Event('blur')));
      await expect(moving).toHaveCount(0);
      await below.dispatchEvent('drop',{dataTransfer:data});expect(await read()).toEqual(p);
      await data.dispose();
    }
    const external=await page.evaluateHandle(()=>{const data=new DataTransfer();data.setData('application/x-splash-hierarchy','forged');return data;});
    await below.dispatchEvent('drop',{dataTransfer:external});expect(await read()).toEqual(p);await external.dispose();
  }else if(scenario==='stale'){
    let data=await start();
    await page.getByLabel('Timeline frames').click({position:{x:9+18,y:40}});
    await expect(moving).toHaveCount(0);await expect(source).toHaveCount(0);expect(await read()).toEqual(p);
    await page.getByLabel('Timeline frames').click({position:{x:9,y:40}});
    const current=(await stage.boundingBox())!;
    await stage.click({position:{x:current.width/2+8,y:current.height/2+8}});
    await page.getByText('Drag or place selected units',{exact:true}).click();
    await below.dispatchEvent('drop',{dataTransfer:data});expect(await read()).toEqual(p);await data.dispose();
    data=await start();
    await page.getByRole('button',{name:'Toggle lock '+layer.name,exact:true}).click();
    const locked=await read();expect(locked.layers[0].locked).toBe(true);
    await expect(moving).toHaveCount(0);await expect(source).toHaveCount(0);
    expect(await read()).toEqual(locked);await data.dispose();
    await stage.focus();await page.keyboard.press('Control+z');expect(await read()).toEqual(p);
    return;
  }else{
    await drag(page.getByRole('button',{name:'Place selection into moving-group / child',exact:true}));
    await expect(page.getByRole('alert')).toContainText('itself');expect(await read()).toEqual(p);
    const data=await start();await data.evaluate(value=>value.setData('application/x-splash-hierarchy','forged'));
    await below.dispatchEvent('drop',{dataTransfer:data});expect(await read()).toEqual(p);await data.dispose();
    // The same target remains available as an explicit keyboard-accessible action.
    await below.click();
    const moved=await read();expect(moved.layers[0].keys[0].shapes[0].groups).toEqual(['target','moving-group']);
    await stage.focus();await page.keyboard.press('Control+z');expect(await read()).toEqual(p);
  }
  await stage.focus();await page.keyboard.press('Control+z');expect(await read()).toEqual(p);
});


for(const mode of ['default','saved','stale'] as const)test('rotate shared remembered endpoint preserves two-sided ownership and history '+mode,async({page})=>{
 const project=newProject(),layer=project.layers[0];project.duration=12;
 const art:Vector={id:'a',kind:'rectangle',x:project.width/2,y:project.height/2,width:32,height:32,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[],...(mode==='saved'?{pivot:{x:0,y:0}}:{})};
 layer.keys=[0,4,8].map(frame=>({frame,shapes:[{...art,x:art.x+(frame-4)*10}]}));layer.keys.push({frame:10,shapes:[]});
 createBasicMotionSpan(project,[layer.id],0,4,'in');createBasicMotionSpan(project,[layer.id],4,8,'linear');
 if(mode==='stale')layer.keys[6].shapes[0].x++;
 await page.addInitScript(project=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null})),project);
 await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
 const read=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project),before=await read();
 const timeline=(await page.getByLabel('Timeline frames').boundingBox())!;await page.mouse.click(timeline.x+81,timeline.y+40);
 await page.getByRole('button',{name:'Selection',exact:true}).click();
 const box=(await page.getByLabel('Drawing stage').boundingBox())!;await page.mouse.click(box.x+box.width/2+8,box.y+box.height/2+8);
 await page.getByLabel('Shared endpoint rotation',{exact:true}).fill('90');await page.getByRole('button',{name:'Rotate endpoint and refresh both spans',exact:true}).click();
 if(mode==='stale'){
  await expect(page.getByRole('alert')).toContainText('Generated keys changed');expect(await read()).toEqual(before);
  await page.getByLabel('Drawing stage').focus();await page.keyboard.press('Control+z');expect(await read()).toEqual(before);
 }else{
  const saved=await read(),keys=saved.layers[0].keys,joint=keys[4].shapes[0];
  expect(joint.rotation).toBe(90);expect(joint.x).toBeCloseTo(art.x+(mode==='saved'?0:32));expect(joint.y).toBeCloseTo(art.y);
  expect(joint.pivot).toEqual(art.pivot);expect(joint.transform).toBeUndefined();
  expect(keys[2].shapes[0].rotation).toBeCloseTo(22.5);expect(keys[6].shapes[0].rotation).toBeCloseTo(45);
  expect([keys[0],keys[8],keys[9]]).toEqual([before.layers[0].keys[0],before.layers[0].keys[8],before.layers[0].keys[9]]);
  expect(saved.layers[0].motionSpans!.map(({baseline:_baseline,...settings})=>settings)).toEqual(before.layers[0].motionSpans!.map(({baseline:_baseline,...settings})=>settings));
  expect(saved.duration).toBe(before.duration);
  await page.getByLabel('Drawing stage').focus();await page.keyboard.press('Control+z');expect(await read()).toEqual(before);
  await page.keyboard.press('Control+Shift+z');expect(await read()).toEqual(saved);
 }
});


for(const mode of ['default','saved','group','stale','optin','reflection'] as const)test('scale shared remembered endpoint admits both recipes atomically '+mode,async({page})=>{
 const p=newProject(),layer=p.layers[0];p.width=200;p.height=100;p.duration=12;
 const art:Vector={id:'scale-a',kind:'rectangle',x:0,y:20,width:40,height:20,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[],...(mode==='saved'?{pivot:{x:0,y:0}}:{})};
 layer.keys=[0,4,8].map(frame=>({frame,shapes:[{...art,x:40+frame*10},...(mode==='group'?[{...art,id:'scale-b',x:60+frame*10,y:60,fill:'#0000ff'}]:[])]}));
 layer.keys.push({frame:10,shapes:[]});
 if(mode==='group')for(const k of layer.keys)for(const shape of k.shapes)shape.groups=['outer','inner'];
 const spin=mode==='group'?{direction:'shortest' as const,turns:0,rigidGroups:true,axisGroupScale:true}:undefined;
 createBasicMotionSpan(p,[layer.id],0,4,'in',{affine:true},undefined,spin);createBasicMotionSpan(p,[layer.id],4,8,'linear',mode==='optin'?undefined:{affine:true},undefined,spin);
 if(mode==='stale')layer.keys[6].shapes[0].x++;
 await page.addInitScript(project=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null})),p);
 await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
 const read=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
 await page.getByLabel('Timeline frames').click({position:{x:81,y:40}});await page.getByRole('combobox',{name:'Zoom',exact:true}).selectOption('0.5');
 await page.getByRole('button',{name:'Selection',exact:true}).click();
 const stage=page.getByLabel('Drawing stage'),b=(await stage.boundingBox())!;await stage.click({position:{x:b.width/2-7.5,y:b.height/2-12.5}});
 await page.getByLabel('Shared endpoint X scale',{exact:true}).fill(mode==='reflection'?'-100':'200');
 await page.getByLabel('Shared endpoint Y scale',{exact:true}).fill('50');await page.getByRole('button',{name:'Scale endpoint and refresh both spans',exact:true}).click();
 if(mode==='stale'||mode==='optin'||mode==='reflection'){
  await expect(page.getByRole('alert')).toContainText(mode==='stale'?/Generated keys changed/:mode==='optin'?/enabled motion properties/:/orientation|reflection|sign/i);
  expect(await read()).toEqual(p);await stage.focus();await page.keyboard.press('Control+z');expect(await read()).toEqual(p);return;
 }
 const saved=await read(),track=saved.layers[0],joint=track.keys[4].shapes[0];
 expect(joint.x).toBe(mode==='saved'?80:mode==='group'?50:60);expect(joint.y).toBe(mode==='saved'?20:mode==='group'?35:25);
 expect(joint.transform).toEqual([2,0,0,.5]);expect(joint.pivot).toEqual(art.pivot);
 expect(track.keys[2].shapes[0].transform).toEqual([1.25,0,0,.875]);expect(track.keys[6].shapes[0].transform).toEqual([1.5,0,0,.75]);
 if(mode==='group')expect(track.keys[4].shapes[1]).toMatchObject({x:90,y:55,transform:[2,0,0,.5],groups:['outer','inner']});
 expect([track.keys[0],track.keys[8],track.keys[9]]).toEqual([layer.keys[0],layer.keys[8],layer.keys[9]]);
 expect(track.motionSpans!.map(({baseline:_baseline,...settings})=>settings)).toEqual(layer.motionSpans!.map(({baseline:_baseline,...settings})=>settings));
 expect(saved.duration).toBe(p.duration);
 const pixel=(x:number,y:number)=>stage.evaluate((el,p)=>{
  const c=el as HTMLCanvasElement,dpr=devicePixelRatio||1;
  return Array.from(c.getContext('2d')!.getImageData((c.width/dpr/2+(p.x-100)*.5)*dpr,(c.height/dpr/2+(p.y-50)*.5)*dpr,1,1).data);
 },{x,y});
 await expect.poll(()=>pixel(joint.x+(mode==='saved'?30:10),joint.y+5)).toEqual([255,0,0,255]);
 await expect.poll(()=>pixel(joint.x+(mode==='saved'?30:10),joint.y+16)).toEqual([255,255,255,255]);
 await stage.focus();await page.keyboard.press('Control+z');expect(await read()).toEqual(p);await page.keyboard.press('Control+Shift+z');expect(await read()).toEqual(saved);
});


for(const mode of ['x','y','saved-x','saved-y','group-x','group-y','stale','optin','right-angle'] as const)test('skew shared remembered endpoint preserves guarded two-sided admission '+mode,async({page})=>{
 const p=newProject(),layer=p.layers[0];p.width=200;p.height=100;p.duration=12;
 const group=mode.startsWith('group'),saved=mode.startsWith('saved')||group,axis=mode.endsWith('y')?'y':'x',h=Math.tan(Math.PI/6);
 const art:Vector={id:'skew-a',kind:'rectangle',x:0,y:20,width:40,height:20,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[],...(saved?{pivot:{x:0,y:0}}:{})};
 layer.keys=[0,4,8].map(frame=>({frame,shapes:[{...art,x:40+frame*10},...(group?[{...art,id:'skew-b',x:60+frame*10,y:60,pivot:{x:-20,y:-40},fill:'#0000ff'}]:[])]}));layer.keys.push({frame:10,shapes:[]});
 if(group)for(const k of layer.keys)for(const shape of k.shapes)shape.groups=['outer','inner'];
 const spin=group?{direction:'shortest' as const,turns:0,rigidGroups:true,axisGroupScale:true,axisGroupShear:true,savedGroupPivots:true}:undefined;
 createBasicMotionSpan(p,[layer.id],0,4,'in',{affine:true},undefined,spin);createBasicMotionSpan(p,[layer.id],4,8,'linear',mode==='optin'?undefined:{affine:true},undefined,spin);
 if(mode==='stale')layer.keys[6].shapes[0].x++;
 await page.addInitScript(project=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null})),p);
 await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
 const read=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
 await page.getByLabel('Timeline frames').click({position:{x:81,y:40}});await page.getByRole('combobox',{name:'Zoom',exact:true}).selectOption('0.5');await page.getByRole('button',{name:'Selection',exact:true}).click();
 const stage=page.getByLabel('Drawing stage'),b=(await stage.boundingBox())!;await stage.click({position:{x:b.width/2-7.5,y:b.height/2-12.5}});
 await page.getByLabel('Shared endpoint skew axis',{exact:true}).selectOption(axis);await page.getByLabel('Shared endpoint skew angle',{exact:true}).fill(mode==='right-angle'?'90':'30');
 await page.getByRole('button',{name:'Skew endpoint and refresh both spans',exact:true}).click();
 if(mode==='stale'||mode==='optin'||mode==='right-angle'){
  await expect(page.getByRole('alert')).toContainText(mode==='stale'?/Generated keys changed/:mode==='optin'?/enabled motion properties/:/90 degrees/);
  expect(await read()).toEqual(p);await stage.focus();await page.keyboard.press('Control+z');expect(await read()).toEqual(p);return;
 }
 const result=await read(),track=result.layers[0],joint=track.keys[4].shapes[0];
 expect(joint.x).toBeCloseTo(80+(!saved&&axis==='x'?-10*h:0),9);expect(joint.y).toBeCloseTo(20+(!saved&&axis==='y'?-20*h:0),9);
 expect(joint.transform).toEqual([1,axis==='y'?h:0,axis==='x'?h:0,1]);expect(joint.pivot).toEqual(art.pivot);
 if(group){expect(track.keys[4].shapes[1].x).toBeCloseTo(100+(axis==='x'?40*h:0),9);expect(track.keys[4].shapes[1].y).toBeCloseTo(60+(axis==='y'?20*h:0),9);}
 if(axis==='x'){expect(track.keys[2].shapes[0].transform![2]).toBeCloseTo(h*.25,9);expect(track.keys[6].shapes[0].transform![2]).toBeCloseTo(h*.5,9);}
 expect([track.keys[0],track.keys[8],track.keys[9]]).toEqual([layer.keys[0],layer.keys[8],layer.keys[9]]);
 expect(track.motionSpans!.map(({baseline:_baseline,...settings})=>settings)).toEqual(layer.motionSpans!.map(({baseline:_baseline,...settings})=>settings));expect(result.duration).toBe(p.duration);
 const clear=(await stage.boundingBox())!;await stage.click({position:{x:clear.width/2+45,y:clear.height/2+20}});expect(await read()).toEqual(result);
 const pixel=(x:number,y:number)=>stage.evaluate((el,p)=>{
  const c=el as HTMLCanvasElement,d=devicePixelRatio||1;
  return Array.from(c.getContext('2d')!.getImageData((c.width/d/2+(p.x-100)*.5)*d,(c.height/d/2+(p.y-50)*.5)*d,1,1).data);
 },{x,y});
 await expect.poll(()=>pixel(axis==='y'?115:saved?125:80,axis==='y'?45:saved?36:24)).toEqual([255,0,0,255]);
 await expect.poll(()=>pixel(150,15)).toEqual([255,255,255,255]);
 await stage.focus();await page.keyboard.press('Control+z');expect(await read()).toEqual(p);await page.keyboard.press('Control+Shift+z');expect(await read()).toEqual(result);
});


async function recoverTestMovieProject(page:Page) {
 const splash=page.getByRole('button',{name:'Open editor',exact:true});
 const recover=page.getByRole('button',{name:'Recover changes',exact:true});
 await expect(splash.or(recover).first()).toBeVisible();
 if(await splash.isVisible())await splash.click();
 await recover.click();
}

for(const mode of ['root','opacity','movie','button','opacity-button','nested','nested-affine','edited-root','edited-child','later','pending-close','pending-source','renderer-close','renderer-source','source-pointer','source-key','fallback','script']as const)
test('remembered Test Movie owns evaluated project and interaction '+mode,async({page})=>{
 const p=newProject();p.width=200;p.height=100;p.duration=12;p.fps=mode==='movie'?10:1;
 const ink:Vector={id:'ink',kind:'rectangle',x:0,y:0,width:12,height:12,rotation:0,fill:'#0000ff',stroke:'#000000',strokeWidth:0,points:[]};
 const root=p.layers[0];root.drawingMode='object';root.keys=[{frame:0,shapes:[ink]},{frame:8,shapes:[{...ink,x:80}]},{frame:10,shapes:[]}];createBasicMotionSpan(p,[root.id],0,8,'linear');root.keys[8].shapes[0].x=160;
 const q=newProject();q.duration=12;q.layers[0].keys=[{frame:0,shapes:[{...ink,fill:'#ff0000'}]},{frame:8,shapes:[{...ink,fill:'#ff0000',x:80}]},{frame:10,shapes:[]}];createBasicMotionSpan(q,[q.layers[0].id],0,8,'linear');q.layers[0].keys[8].shapes[0].x=160;
 const child={id:'child',name:'Child',width:200,height:100,shapes:q.layers[0].keys[0].shapes,timeline:{duration:12,keys:q.layers[0].keys.slice(1),motionSpans:q.layers[0].motionSpans}};
 const movie:Vector={...ink,id:'movie',kind:'symbol',symbolId:child.id,width:200,height:100,y:30,symbolPlayback:{mode:'movie',firstFrame:0}};
 p.symbols=[child];p.layers.push({id:'movies',name:'Movies',visible:true,locked:false,keys:[{frame:0,shapes:[movie]}]});
 if(['button','opacity-button','nested','nested-affine','source-pointer','source-key'].includes(mode)){
  const button={id:'button',name:'Remembered button',width:200,height:100,shapes:root.keys[0].shapes,buttonStates:{up:2,over:2,down:6,hit:4},timeline:{duration:12,keys:root.keys.slice(1),motionSpans:root.motionSpans,layers:[{...p.layers[1],keys:[{frame:0,shapes:[movie]}]}]}};
  p.symbols.push(button);let instance:Vector={...ink,id:'button-instance',kind:'symbol',symbolId:button.id,width:200,height:100};
  if(mode==='nested'||mode==='nested-affine'){p.symbols.push({id:'container',name:'Container',width:200,height:100,shapes:[instance],timeline:{duration:12,keys:[]}});instance={...instance,id:'container-instance',symbolId:'container',x:mode==='nested-affine'?10:0,y:mode==='nested-affine'?5:0,transform:mode==='nested-affine'?[.9,.2,.3,1.1]:undefined,symbolPlayback:{mode:'movie',firstFrame:4}};}
  root.keys=[{frame:0,shapes:[instance]}];delete root.motionSpans;p.layers=[root];p.duration=1;p.fps=10;
 }
 if(mode==='opacity-button')p.opacityBindings=[{layerId:root.id,shapeId:'button-instance',start:0,end:0,keys:[{frame:0,opacity:.5}]}];
 if(mode==='opacity')p.opacityBindings=[{layerId:root.id,shapeId:'ink',start:0,end:8,keys:[{frame:0,opacity:.5},{frame:8,opacity:.5}]}];
 if(mode==='edited-root')root.keys[1].shapes[0].x++;
 if(mode==='edited-child')child.timeline.keys[0].shapes[0].x++;
 if(mode==='later'){const bad=structuredClone(child);bad.id='bad-child';bad.timeline.keys[0].shapes[0].x++;p.symbols.push(bad);p.layers.push({id:'later',name:'Later',visible:true,locked:false,keys:[{frame:0,shapes:[]},{frame:8,shapes:[{...movie,symbolId:bad.id}]}]});}
 if(mode==='script'){setFrameScript(p,0,"throw new Error('Remembered Test Movie must not execute saved scripts');");setFrameScript(p,4,"throw new Error('Remembered Test Movie must not execute saved scripts');");}
 let loadingRenderer=false;
 if(mode.startsWith('renderer'))await page.route('**/pixi-*.js',async route=>{loadingRenderer=true;await new Promise(resolve=>setTimeout(resolve,500));await route.continue();});
 if(mode==='fallback')await page.route('**/pixi-*.js',route=>route.abort());
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(project=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null})),p);await page.goto('/');await recoverTestMovieProject(page);
 const read=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project),before=await read();
 if(p.duration>1)await page.getByLabel('Timeline frames').click({position:{x:9+18*4,y:40}});
 if(mode.startsWith('pending'))await page.evaluate(()=>{const original=window.setTimeout;window.setTimeout=((handler:TimerHandler,delay?:number,...args:unknown[])=>original(handler,delay===0?500:delay,...args)) as typeof window.setTimeout;});
 await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Test remembered movie…',exact:true}).click();
 const d=page.getByRole('dialog',{name:'Test movie',exact:true}),canvas=d.getByLabel('Test movie interaction',{exact:true});
 const close=d.getByRole('button',{name:'Close ×',exact:true});
 await expect(close).toBeFocused();
 const pixel=async(x:number,y:number)=>{const png=(await canvas.screenshot()).toString('base64');return page.evaluate(async input=>{const image=new Image();image.src='data:image/png;base64,'+input.png;await image.decode();const c=document.createElement('canvas');c.width=image.width;c.height=image.height;const ctx=c.getContext('2d')!;ctx.drawImage(image,0,0);return Array.from(ctx.getImageData(input.x*c.width/200,input.y*c.height/100,1,1).data);},{png,x,y});};
 const pointer=async(x:number,y:number)=>{const b=(await canvas.boundingBox())!;await page.mouse.move(b.x+x*b.width/200,b.y+y*b.height/100);};
 if(mode.startsWith('pending')||mode.startsWith('renderer')){
  if(mode.startsWith('renderer'))await expect.poll(()=>loadingRenderer).toBe(true);
  await expect(d.getByRole('status')).toContainText('Preparing remembered movie');await expect(canvas).toHaveAttribute('aria-disabled','true');await expect(canvas).toBeHidden();
  await canvas.dispatchEvent('keydown',{key:'Enter'});await canvas.dispatchEvent('keyup',{key:'Enter'});await expect(d.getByText('Button activations: 0',{exact:true})).toBeVisible();
  if(mode==='pending-source'||mode==='renderer-source'){await page.getByRole('button',{name:'Add layer',exact:true,includeHidden:true}).evaluate(el=>(el as HTMLButtonElement).click());await expect(d.getByRole('alert')).toContainText('source changed');await page.waitForTimeout(700);await expect(d.getByRole('alert')).toContainText('source changed');}
  await close.press('Escape');await page.waitForTimeout(600);await expect(d).toHaveCount(0);
 }else if(mode==='edited-root'||mode==='edited-child'||mode==='later'){
  await expect(d.getByRole('alert')).toContainText('Generated keys changed');await expect(canvas).toBeHidden();await expect(canvas).toHaveAttribute('aria-disabled','true');await expect(d.getByText('Button activations: 0',{exact:true})).toBeVisible();await d.getByRole('button',{name:'Close ×',exact:true}).click();
 }else{
  await expect(d.getByText(mode==='fallback'?'Canvas2D fallback':'WebGL · PixiJS',{exact:true})).toBeVisible();await expect(canvas).toBeVisible();await d.getByRole('button',{name:'Pause remembered movie',exact:true}).evaluate(el=>(el as HTMLButtonElement).click());
  if(['button','opacity-button','nested','nested-affine','source-pointer','source-key'].includes(mode)){
   const map=(x:number,y:number)=>mode==='nested-affine'?worldPoint(root.keys[0].shapes[0],{x,y}):{x,y};
   const color=mode==='opacity-button'?[128,128,255,255]:[0,0,255,255],up=map(45,5),down=map(125,5),hit=map(82,5);
   await expect.poll(()=>pixel(up.x,up.y)).toEqual(color);await pointer(hit.x,hit.y);await page.mouse.down();await expect.poll(()=>pixel(down.x,down.y)).toEqual(color);
   if(mode==='source-pointer'||mode==='source-key'){
    if(mode==='source-key'){await canvas.dispatchEvent('pointercancel',{pointerId:1});await page.mouse.up();await canvas.focus();await page.keyboard.down('Space');}
    await page.getByRole('button',{name:'Add layer',exact:true,includeHidden:true}).evaluate(el=>(el as HTMLButtonElement).click());await expect(d.getByRole('alert')).toContainText('source changed');
    if(mode==='source-key')await page.keyboard.up('Space');else await page.mouse.up();await expect(canvas).toBeHidden();await expect(d.getByText('Button activations: 0',{exact:true})).toBeVisible();
   }else{await page.mouse.up();await expect(d.getByText(/Activations:\s*1/)).toBeVisible();const outside=map(42,5);await pointer(outside.x,outside.y);await page.mouse.down();await page.mouse.up();await expect(d.getByText(/Activations:\s*1/)).toBeVisible();await canvas.focus();await page.keyboard.press('Space');await expect(d.getByText(/Activations:\s*2/)).toBeVisible();}
  }else{
   await expect.poll(()=>pixel(85,5)).toEqual(mode==='opacity'?[128,128,255,255]:[0,0,255,255]);expect(await pixel(45,5)).toEqual([255,255,255,255]);
   if(mode==='movie')await expect.poll(()=>pixel(85,35),{intervals:[20]}).toEqual([255,0,0,255]);
  }
  if(mode==='script'){
   await expect(close).toBeFocused();await page.keyboard.press('Shift+Tab');
   await expect(d.getByRole('button',{name:'Play remembered movie',exact:true})).toBeFocused();
   await page.keyboard.press('Shift+Tab');await expect(canvas).toBeFocused();
   await page.keyboard.press('Tab');await expect(d.getByRole('button',{name:'Play remembered movie',exact:true})).toBeFocused();
   await close.press('Enter');
  }else await close.click();
 }
 await expect(page.getByRole('button',{name:'Control',exact:true})).toBeFocused();
 expect((await read()).symbols).toEqual(before.symbols);if(['pending-source','renderer-source','source-pointer','source-key'].includes(mode)){await page.getByLabel('Drawing stage').focus();await page.keyboard.press('Control+z');}
 expect(await read()).toEqual(before);expect(errors).toEqual([]);
});

for(const mode of ['root','classic','opacity','movie','button','affine','edited-root','edited-child','later','cancel','cancel-url','blocked-edit','script']as const)
test('remembered HTML export publishes only a complete detached interactive artifact '+mode,async({page})=>{
 const p=newProject();p.width=200;p.height=100;p.duration=12;p.fps=10;
 const ink:Vector={id:'ink',kind:'rectangle',x:0,y:0,width:12,height:12,rotation:0,fill:'#0000ff',stroke:'#000000',strokeWidth:0,points:[]};
 const root=p.layers[0];root.keys=[{frame:0,shapes:[ink]},{frame:8,shapes:[{...ink,x:80}]},{frame:10,shapes:[]}];createBasicMotionSpan(p,[root.id],0,8,'linear');root.keys[8].shapes[0].x=160;
 const child={id:'child',name:'Child',width:200,height:100,shapes:structuredClone(root.keys[0].shapes),timeline:{duration:12,keys:structuredClone(root.keys.slice(1)),motionSpans:structuredClone(root.motionSpans)}};for(const key of [{shapes:child.shapes},...child.timeline.keys])for(const shape of key.shapes)shape.fill='#ff0000';
 // Regenerate the child's paint baseline before changing only its authored endpoint.
 const q=newProject();q.duration=12;q.layers[0].keys=[{frame:0,shapes:child.shapes},{frame:8,shapes:[{...child.shapes[0],x:80}]},{frame:10,shapes:[]}];createBasicMotionSpan(q,[q.layers[0].id],0,8,'linear');q.layers[0].keys[8].shapes[0].x=160;child.timeline={duration:12,keys:q.layers[0].keys.slice(1),motionSpans:q.layers[0].motionSpans};
 const movie:Vector={...ink,id:'movie',kind:'symbol',symbolId:child.id,width:200,height:100,y:30,symbolPlayback:{mode:'movie',firstFrame:0}};p.symbols=[child];p.layers.push({id:'movies',name:'Movies',visible:true,locked:false,keys:[{frame:0,shapes:[movie]}]});
 if(mode==='button'||mode==='affine'){
  const button={id:'button',name:'Button',width:200,height:100,shapes:root.keys[0].shapes,buttonStates:{up:2,over:2,down:6,hit:4},timeline:{duration:12,keys:root.keys.slice(1),motionSpans:root.motionSpans,layers:[p.layers[1]]}};p.symbols.push(button);
  p.symbols.push({id:'container',name:'Container',width:200,height:100,shapes:[{...movie,id:'button-instance',symbolId:button.id,y:0,symbolPlayback:undefined}],timeline:{duration:12,keys:[]}});
  root.keys=[{frame:0,shapes:[{...movie,id:'container-instance',symbolId:'container',x:mode==='affine'?10:0,y:mode==='affine'?5:0,transform:mode==='affine'?[.9,.2,.3,1.1]:undefined,symbolPlayback:{mode:'movie',firstFrame:4}}]}];delete root.motionSpans;p.duration=1;p.layers=[root];
 }
 if(mode==='opacity')p.opacityBindings=[{layerId:root.id,shapeId:'ink',start:0,end:8,keys:[{frame:0,opacity:.5},{frame:8,opacity:.5}]}];
 if(mode==='edited-root')root.keys[1].shapes[0].x++;if(mode==='edited-child')child.timeline.keys[0].shapes[0].x++;
 if(mode==='later'){const bad=structuredClone(child);bad.id='bad';bad.timeline.keys[0].shapes[0].x++;p.symbols.push(bad);p.layers.push({id:'later',name:'Later',visible:true,locked:false,keys:[{frame:0,shapes:[]},{frame:8,shapes:[{...movie,symbolId:'bad'}]}]});}
 if(mode==='script'){setFrameScript(p,0,"throw new Error('Export must not run scripts');");setFrameScript(p,4,"throw new Error('Export must not run scripts');");}
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));await page.addInitScript(project=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null})),p);await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
 const read=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project),before=await read();
 const downloads:unknown[]=[];page.on('download',event=>downloads.push(event));
 await page.evaluate(cancel=>{
  const create=URL.createObjectURL,revoke=URL.revokeObjectURL,urls=new Set<string>();let made=0,removed=0;
  URL.createObjectURL=(blob:Blob|MediaSource)=>{const url=create(blob);if(blob instanceof Blob&&blob.type==='application/zip'){urls.add(url);made++;if(cancel)(Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Cancel web folder export') as HTMLButtonElement).click();}return url;};
  URL.revokeObjectURL=url=>{if(urls.delete(url))removed++;revoke(url);};Object.assign(window,{htmlURLs:()=>({made,removed,live:urls.size})});
 },mode==='cancel-url');
 if(mode==='cancel'||mode==='blocked-edit')await page.evaluate(()=>{const original=window.setTimeout;window.setTimeout=((handler:TimerHandler,delay?:number,...args:unknown[])=>original(handler,delay===0?500:delay,...args)) as typeof window.setTimeout;});
 await openExportSettings(page);const downloading=['edited-root','edited-child','later','cancel','cancel-url'].includes(mode)?undefined:page.waitForEvent('download');await page.getByRole('button',{name:'Export remembered HTML animation…',exact:true}).click();
 if(mode==='cancel'||mode==='blocked-edit'){
  await expect(page.getByRole('button',{name:'Cancel web folder export',exact:true})).toBeVisible();
  if(mode==='cancel')await page.getByRole('button',{name:'Cancel web folder export',exact:true}).click();
  else await page.getByRole('button',{name:'Add layer',exact:true}).evaluate(el=>(el as HTMLButtonElement).click());
 }
 if(mode==='edited-root'||mode==='edited-child'||mode==='later')await expect(page.getByRole('alert').filter({hasText:'Generated keys changed'})).toBeVisible();
 if(mode==='cancel'||mode==='cancel-url')await expect(page.getByText('Web folder export cancelled.',{exact:true})).toBeVisible();
 if(!downloading){
  await expect(page.getByRole('button',{name:'Cancel web folder export',exact:true})).toHaveCount(0);await page.waitForTimeout(mode==='cancel'?700:100);expect(downloads).toHaveLength(0);
  const urls=await page.evaluate(()=>(window as unknown as {htmlURLs():{made:number;removed:number;live:number}}).htmlURLs());expect(urls).toEqual(mode==='cancel-url'?{made:1,removed:1,live:0}:{made:0,removed:0,live:0});
 }else{
  const file=await downloading;expect(file.suggestedFilename()).toMatch(/-remembered-web\.zip$/);const files=await readWebDownload(file);
  const out=await page.context().newPage();out.on('pageerror',e=>errors.push(e.message));await out.addInitScript(()=>{let next:FrameRequestCallback;window.requestAnimationFrame=callback=>{next=callback;Reflect.set(window,'rememberedReady',true);return 1;};Object.assign(window,{renderRemembered:(time:number)=>next(time)});});await openWebExport(out,files,true);await out.waitForFunction(()=>Reflect.get(window,'rememberedReady'));
  const c=out.locator('canvas'),render=(time:number)=>out.evaluate(time=>(window as unknown as {renderRemembered(t:number):void}).renderRemembered(time),time);
  const pixel=(x:number,y:number)=>c.evaluate((el,point)=>Array.from((el as HTMLCanvasElement).getContext('2d')!.getImageData(point.x,point.y,1,1).data),{x,y});
  await render(0);
  if(mode==='button'||mode==='affine'){
   const map=(x:number,y:number)=>mode==='affine'?worldPoint(root.keys[0].shapes[0],{x,y}):{x,y};const up=map(45,5),down=map(125,5),hit=map(82,5);expect(await pixel(up.x,up.y)).toEqual([0,0,255,255]);
   const pointer=async(x:number,y:number)=>{const b=(await c.boundingBox())!;await out.mouse.move(b.x+x*b.width/200,b.y+y*b.height/100);};await pointer(hit.x,hit.y);await out.mouse.down();await render(401);expect(await pixel(down.x,down.y)).toEqual([0,0,255,255]);await out.mouse.up();await render(402);await expect(c).toHaveAttribute('data-activations','1');
   const outside=map(42,5);await pointer(outside.x,outside.y);await out.mouse.down();await out.mouse.up();await expect(c).toHaveAttribute('data-activations','1');await c.focus();await out.keyboard.press('Space');await expect(c).toHaveAttribute('data-activations','2');
  }else{
   await render(401);expect(await pixel(85,5)).toEqual(mode==='opacity'?[127,127,255,255]:[0,0,255,255]);expect(await pixel(45,5)).toEqual([255,255,255,255]);expect(await pixel(85,35)).toEqual([255,0,0,255]);
   await render(801);expect(await pixel(165,5)).toEqual(mode==='opacity'?[127,127,255,255]:[0,0,255,255]);await render(1001);expect(await pixel(165,5)).toEqual([255,255,255,255]);await render(1201);expect(await pixel(5,5)).toEqual(mode==='opacity'?[127,127,255,255]:[0,0,255,255]);
  }
  await out.close();
  await expect.poll(()=>page.evaluate(()=>(window as unknown as {htmlURLs():{live:number}}).htmlURLs().live)).toBe(0);
  if(mode==='classic'){await openExportSettings(page);const ordinary=page.waitForEvent('download');await page.getByRole('button',{name:'Export HTML animation…',exact:true}).click();const ordinaryFiles=await readWebDownload(await ordinary);const compiled=webExportData(ordinaryFiles.get('data/animation.js')!.toString());expect(compiled.layers[0].keys.find((k:{frame:number})=>k.frame===4).shapes[0].x).toBe(40);}
 }
 expect(await read()).toEqual(before);expect(errors).toEqual([]);
});

for(const mode of ['frame','sequence','range','sheet','trim','stream','stream-sheet','stream-range','edited','stream-edited','cancel','options','capture-options','stream-options','late-cancel','readiness','stream-cancel','stream-failure','url-cancel','classic']as const)
test('remembered PNG exports preserve replay and atomic publication '+mode,async({page})=>{
 const p=newProject();p.width=200;p.height=100;p.duration=12;p.fps=10;
 const ink:Vector={id:'ink',kind:'rectangle',x:0,y:0,width:12,height:12,rotation:0,fill:'#0000ff',stroke:'#000000',strokeWidth:0,points:[]};
 const root=p.layers[0];root.keys=[{frame:0,shapes:[ink]},{frame:8,shapes:[{...ink,x:80}]},{frame:10,shapes:[]}];createBasicMotionSpan(p,[root.id],0,8,'linear');root.keys[8].shapes[0].x=160;
 const child={id:'child',name:'Child',width:200,height:100,shapes:root.keys[0].shapes,timeline:{duration:12,keys:root.keys.slice(1),motionSpans:root.motionSpans}};
 const q=newProject();q.duration=12;q.layers[0].keys=[{frame:0,shapes:[{...ink,fill:'#ff0000'}]},{frame:8,shapes:[{...ink,x:80,fill:'#ff0000'}]},{frame:10,shapes:[]}];createBasicMotionSpan(q,[q.layers[0].id],0,8,'linear');q.layers[0].keys[8].shapes[0].x=160;
 const red={id:'red',name:'Red',width:200,height:100,shapes:q.layers[0].keys[0].shapes,timeline:{duration:12,keys:q.layers[0].keys.slice(1),motionSpans:q.layers[0].motionSpans}};
 const button={...structuredClone(child),id:'button',name:'Button',buttonStates:{up:2,over:2,down:6,hit:4}};
 p.symbols=[red,button];const movie:Vector={...ink,id:'movie',kind:'symbol',symbolId:red.id,width:200,height:100,y:25,symbolPlayback:{mode:'movie',firstFrame:0}};
 p.layers.push({id:'reentry',name:'Reentry',visible:true,locked:false,keys:[{frame:0,shapes:[movie]},{frame:2,shapes:[]},{frame:4,shapes:[movie]}]},
  {id:'continuous',name:'Continuous',visible:true,locked:false,keys:[{frame:0,shapes:[{...movie,id:'continuous',y:50}]}]},
  {id:'button',name:'Button',visible:true,locked:false,keys:[{frame:0,shapes:[{...movie,id:'button',symbolId:button.id,y:75,symbolPlayback:{mode:'single',firstFrame:0}}]}]});
 if(mode==='edited'||mode==='stream-edited')red.timeline.keys[0].shapes[0].x++;
 setFrameScript(p,4,"throw new Error('PNG export must stay script-free');");
 await page.addInitScript(({project,mode})=>{
  localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null}));
  const state={chunks:[]as number[][],writes:0,closed:false,aborted:false};
  Object.assign(window,{rememberedPNGFile:state,showSaveFilePicker:async()=>({createWritable:async()=>({
   write:async(blob:Blob)=>{
    state.writes++;if(state.writes===3){
     if(mode==='stream-failure')throw Error('remembered disk full');
     if(mode==='stream-cancel'){document.documentElement.dataset.pngWrite='stalled';await new Promise(()=>{});}
     if(mode==='stream-options'){
      (Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='File') as HTMLButtonElement).click();await new Promise(resolve=>setTimeout(resolve,0));
      const input=document.querySelector('input[aria-label="Use remembered PNG motion"]') as HTMLInputElement;input.checked=false;input.dispatchEvent(new Event('change',{bubbles:true}));
     }
    }
    state.chunks.push([...new Uint8Array(await blob.arrayBuffer())]);
   },close:async()=>{state.closed=true;},abort:async()=>{state.aborted=true;state.chunks=[];}
  })})});
  if(mode==='readiness'&&window!==window.top)Object.defineProperty(document.fonts,'ready',{value:new Promise(()=>{})});
  if(mode==='late-cancel'){
   const original=HTMLCanvasElement.prototype.toBlob;let count=0;HTMLCanvasElement.prototype.toBlob=function(callback,...args){if(++count===2){document.documentElement.dataset.pngEncoding='stalled';return;}original.call(this,callback,...args);};
  }
 },{project:p,mode});
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
 const read=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project),before=await read();
 const selected=mode==='range'||mode==='stream-range',sheet=mode==='sheet'||mode==='trim'||mode==='stream-sheet',stream=mode.startsWith('stream'),single=mode==='frame'||mode==='classic';
 const timeline=page.getByLabel('Timeline frames');await timeline.click({position:{x:9+18*4,y:40}});if(selected){await page.keyboard.down('Shift');await timeline.click({position:{x:9+18*6,y:40}});await page.keyboard.up('Shift');}
 await openExportSettings(page);await page.getByLabel('Use remembered PNG motion',{exact:true}).check();
 if(mode==='trim'){await page.getByLabel('Transparent PNG background',{exact:true}).check();await page.getByLabel('PNG export scale',{exact:true}).selectOption('2');await page.getByLabel('PNG sprite sheet padding',{exact:true}).selectOption('2');await page.getByLabel('Trim transparent sprite borders',{exact:true}).check();await page.getByLabel('Extend sprite edges into padding',{exact:true}).check();}
 if(mode==='cancel'||mode==='options')await page.evaluate(()=>{const timer=window.setTimeout;window.setTimeout=((handler:TimerHandler,delay?:number,...args:unknown[])=>timer(handler,delay===0?500:delay,...args)) as typeof window.setTimeout;});
 if(mode==='url-cancel')await page.evaluate(()=>{
  const create=URL.createObjectURL,revoke=URL.revokeObjectURL;let made=0,removed=0;const urls=new Set<string>();URL.createObjectURL=blob=>{const url=create(blob);urls.add(url);made++;(Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Cancel PNG export') as HTMLButtonElement).click();return url;};URL.revokeObjectURL=url=>{if(urls.delete(url))removed++;revoke(url);};Object.assign(window,{rememberedPNGURLs:()=>({made,removed,live:urls.size})});
 });
 if(mode==='capture-options')await page.evaluate(()=>{const original=window.structuredClone;window.structuredClone=((value:unknown,options?:StructuredSerializeOptions)=>{const result=original(value,options);if(Array.isArray((value as {layers?:unknown})?.layers)){window.structuredClone=original;const input=document.querySelector('input[aria-label="Use remembered PNG motion"]') as HTMLInputElement;input.checked=false;input.dispatchEvent(new Event('change',{bubbles:true}));}return result;}) as typeof structuredClone;});
 const failure=['edited','stream-edited','cancel','options','capture-options','stream-options','late-cancel','readiness','stream-cancel','stream-failure','url-cancel'].includes(mode);let downloads=0;page.on('download',()=>downloads++);
 const pending=!stream&&!failure?page.waitForEvent('download'):undefined;
 const command=stream?(sheet?'Save PNG sprite sheet ZIP to file…':selected?'Save selected PNG range ZIP to file…':'Save PNG sequence ZIP to file…'):(single?'Export current frame PNG…':sheet?'Export PNG sprite sheet ZIP…':selected?'Export selected PNG range ZIP…':'Export PNG sequence ZIP…');
 await page.getByRole('button',{name:command,exact:true}).click();
 if(mode==='cancel'||mode==='options'){
  await expect(page.getByText('Preparing remembered PNG artwork…',{exact:true})).toBeVisible();
  if(mode==='options'){await openExportSettings(page);await page.getByLabel('Use remembered PNG motion',{exact:true}).evaluate(el=>{(el as HTMLInputElement).checked=false;el.dispatchEvent(new Event('change',{bubbles:true}));});}
  else await page.getByRole('button',{name:'Cancel PNG export',exact:true}).click();
 }
 if(mode==='readiness'){await expect(page.frameLocator('iframe[title="PNG frame renderer"]').locator('canvas')).toHaveCount(1);await page.getByRole('button',{name:'Cancel PNG export',exact:true}).click();}
 if(mode==='late-cancel'){await expect(page.frameLocator('iframe[title="PNG frame renderer"]').locator('html')).toHaveAttribute('data-png-encoding','stalled');await page.getByRole('button',{name:'Cancel PNG export',exact:true}).click();}
 if(mode==='stream-cancel'){await expect(page.locator('html')).toHaveAttribute('data-png-write','stalled');await page.getByRole('button',{name:'Cancel PNG export',exact:true}).click();}
 let bytes:Buffer|undefined;
 if(failure){
  if(mode==='edited'||mode==='stream-edited')await expect(page.getByRole('alert')).toContainText('Generated keys changed');
  else if(mode==='options'||mode==='capture-options'||mode==='stream-options')await expect(page.getByRole('alert')).toContainText('source or options changed');
  else if(mode==='stream-failure')await expect(page.getByRole('alert')).toContainText('remembered disk full');
  else await expect(page.getByText('PNG export cancelled',{exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Cancel PNG export',exact:true})).toHaveCount(0);expect(downloads).toBe(0);
  if(mode==='url-cancel')expect(await page.evaluate(()=>(window as unknown as {rememberedPNGURLs():unknown}).rememberedPNGURLs())).toEqual({made:1,removed:1,live:0});
 }else if(stream){
  await expect(page.getByText(new RegExp('^Saved remembered '+(selected?3:12)+' PNG frames'))).toBeVisible();
  bytes=Buffer.from(await page.evaluate(()=>(window as unknown as {rememberedPNGFile:{chunks:number[][]}}).rememberedPNGFile.chunks.flat()));expect(downloads).toBe(0);
 }else{const download=await pending!;expect(download.suggestedFilename()).toContain('-remembered-');bytes=await fs.readFile((await download.path())!);}
 if(stream){const state=await page.evaluate(()=>(window as unknown as {rememberedPNGFile:{closed:boolean;aborted:boolean;chunks:number[][];writes:number}}).rememberedPNGFile);expect(state.closed).toBe(!failure);expect(state.aborted).toBe(failure);if(failure)expect(state.chunks).toEqual([]);if(mode==='stream-edited')expect(state.writes).toBe(0);}
 if(bytes){
  const entries=new Map<string,Buffer>();let manifest:{frames:number;firstFrame:number;lastFrame:number;width:number;height:number;buttons:string;trimmed?:boolean;tiles?:{frame:number;sheet:string;x:number;y:number;sourceX:number;sourceY:number}[]}|undefined;
  if(!single){let count=bytes.readUInt16LE(bytes.length-12),cursor=bytes.readUInt32LE(bytes.length-6);if(cursor===0xffffffff){const end=Number(bytes.readBigUInt64LE(bytes.length-34));cursor=Number(bytes.readBigUInt64LE(end+48));count=Number(bytes.readBigUInt64LE(end+32));}
   for(let i=0;i<count;i++){expect(bytes.readUInt32LE(cursor)).toBe(0x02014b50);const n=bytes.readUInt16LE(cursor+28),extra=bytes.readUInt16LE(cursor+30),comment=bytes.readUInt16LE(cursor+32);let size=bytes.readUInt32LE(cursor+24),local=bytes.readUInt32LE(cursor+42);if(local===0xffffffff){size=Number(bytes.readBigUInt64LE(cursor+46+n+4));local=Number(bytes.readBigUInt64LE(cursor+46+n+20));}const start=local+30+bytes.readUInt16LE(local+26)+bytes.readUInt16LE(local+28);entries.set(bytes.subarray(cursor+46,cursor+46+n).toString(),bytes.subarray(start,start+size));cursor+=46+n+extra+comment;}
   manifest=JSON.parse(entries.get('sequence.json')!.toString());expect(manifest).toMatchObject({frames:selected?3:12,firstFrame:selected?5:1,lastFrame:selected?7:12,width:mode==='trim'?400:200,height:mode==='trim'?200:100,buttons:'Up'});if(mode==='trim')expect(manifest!.trimmed).toBe(true);
  }
  const frames=single?[4]:selected?[4,5,6]:mode==='trim'?[4,6,8]:[0,1,2,4,6,8,10,11];
  for(const f of frames){const tile=manifest?.tiles?.find(t=>t.frame===f+1),png=single?bytes:entries.get(sheet?tile!.sheet:`frame-${String(f+1).padStart(6,'0')}.png`)!;
   const scale=mode==='trim'?2:1,blueX=f<=8?f*20+5:165,redX=f<2?f*20+5:f<4?5:(f-4)*20+5;
   const result=await page.evaluate(async input=>{const image=new Image();image.src='data:image/png;base64,'+input.png;await image.decode();const c=document.createElement('canvas');c.width=image.width;c.height=image.height;const ctx=c.getContext('2d')!;ctx.drawImage(image,0,0);const pixel=(x:number,y:number)=>Array.from(ctx.getImageData((input.tile?.x??0)+x*input.scale-(input.tile?.sourceX??0),(input.tile?.y??0)+y*input.scale-(input.tile?.sourceY??0),1,1).data);return {blue:pixel(input.blueX,5),reentry:pixel(input.redX,30),continuous:pixel(input.f<=8?input.f*20+5:165,55),button:pixel(45,80)};},{png:png.toString('base64'),tile,scale,blueX,redX,f});
   expect(result.blue).toEqual(f<10?[0,0,255,255]:[255,255,255,255]);expect(result.reentry).toEqual(f===2||f===3?[255,255,255,255]:[255,0,0,255]);expect(result.continuous).toEqual(f<10?[255,0,0,255]:[255,255,255,255]);expect(result.button).toEqual([0,0,255,255]);
  }
  if(mode==='classic'){await openExportSettings(page);await page.getByLabel('Use remembered PNG motion',{exact:true}).uncheck();const next=page.waitForEvent('download');await page.getByRole('button',{name:'Export current frame PNG…',exact:true}).click();const plain=await fs.readFile((await (await next).path())!);const pixel=await page.evaluate(async data=>{const image=new Image();image.src='data:image/png;base64,'+data;await image.decode();const c=document.createElement('canvas');c.width=image.width;c.height=image.height;const ctx=c.getContext('2d')!;ctx.drawImage(image,0,0);return Array.from(ctx.getImageData(45,5,1,1).data);},plain.toString('base64'));expect(pixel).toEqual([0,0,255,255]);}
 }
 await expect(page.locator('iframe[title="PNG frame renderer"]')).toHaveCount(0);expect(await read()).toEqual(before);expect(errors).toEqual([]);
});

for(const mode of ['full','range','dictionary','edited','capture-options','cancel','stream','stream-failure','stream-options','url-cancel','classic']as const)
test('remembered GIF replay and publication '+mode,async({page})=>{
 const p=newProject();p.width=200;p.height=100;p.duration=12;p.fps=10;
 const ink:Vector={id:'ink',kind:'rectangle',x:0,y:0,width:12,height:12,rotation:0,fill:'#0000ff',stroke:'#000000',strokeWidth:0,points:[]};
 const root=p.layers[0];root.keys=[{frame:0,shapes:[ink]},{frame:8,shapes:[{...ink,x:80}]},{frame:10,shapes:[]}];createBasicMotionSpan(p,[root.id],0,8,'linear');root.keys[8].shapes[0].x=160;
 const child={id:'child',name:'Child',width:200,height:100,shapes:root.keys[0].shapes,timeline:{duration:12,keys:root.keys.slice(1),motionSpans:root.motionSpans}};
 const q=newProject();q.duration=12;q.layers[0].keys=[{frame:0,shapes:[{...ink,fill:'#ff0000'}]},{frame:8,shapes:[{...ink,x:80,fill:'#ff0000'}]},{frame:10,shapes:[]}];createBasicMotionSpan(q,[q.layers[0].id],0,8,'linear');q.layers[0].keys[8].shapes[0].x=160;
 const red={id:'red',name:'Red',width:200,height:100,shapes:q.layers[0].keys[0].shapes,timeline:{duration:12,keys:q.layers[0].keys.slice(1),motionSpans:q.layers[0].motionSpans}};
 const button={...structuredClone(child),id:'button',name:'Button',buttonStates:{up:2,over:2,down:6,hit:4}};
 p.symbols=[red,button];const movie:Vector={...ink,id:'movie',kind:'symbol',symbolId:red.id,width:200,height:100,y:25,symbolPlayback:{mode:'movie',firstFrame:0}};
 p.layers.push({id:'reentry',name:'Reentry',visible:true,locked:false,keys:[{frame:0,shapes:[movie]},{frame:2,shapes:[]},{frame:4,shapes:[movie]}]},
  {id:'continuous',name:'Continuous',visible:true,locked:false,keys:[{frame:0,shapes:[{...movie,id:'continuous',y:50}]}]},
  {id:'button',name:'Button',visible:true,locked:false,keys:[{frame:0,shapes:[{...movie,id:'button',symbolId:button.id,y:75,symbolPlayback:{mode:'single',firstFrame:0}}]}]});
 if(mode==='edited')red.timeline.keys[0].shapes[0].x++;
 setFrameScript(p,4,"throw new Error('GIF export must stay script-free');");

 await page.addInitScript(project=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null})),p);
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
 const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
 const selected=mode==='range',stream=mode.startsWith('stream');
 if(selected){const t=page.getByLabel('Timeline frames');await t.click({position:{x:81,y:40}});await page.keyboard.down('Shift');await t.click({position:{x:117,y:40}});await page.keyboard.up('Shift');}
 if(stream){await page.addInitScript(()=>{Object.defineProperty(window,'showSaveFilePicker',{value:async()=>{const state={name:'remembered-gif-'+crypto.randomUUID(),aborts:0,closed:false};Object.assign(window,{gifRememberedFile:state});const dir=await navigator.storage.getDirectory(),file=await dir.getFileHandle(state.name,{create:true});const first=await file.createWritable();await first.write('original');await first.close();return {createWritable:async()=>{const raw=await file.createWritable(),w=raw.getWriter();return {getWriter:()=>({write:async(bytes:Uint8Array)=>{if(document.documentElement.dataset.gifFail)throw Error('remembered disk full');await w.write(bytes);if(document.documentElement.dataset.gifOptions){(Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='File') as HTMLButtonElement).click();await new Promise(resolve=>setTimeout(resolve,0));const input=document.querySelector('input[aria-label="Use remembered GIF motion"]')as HTMLInputElement;input.checked=false;input.dispatchEvent(new Event('change',{bubbles:true}));}},close:async()=>{await w.close();state.closed=true;},abort:async(reason:unknown)=>{state.aborts++;await w.abort(reason);},releaseLock:()=>w.releaseLock()})};}};},configurable:true});});await page.reload();await page.getByRole('button',{name:'Recover changes',exact:true}).click();if(mode==='stream-failure')await page.locator('html').evaluate(el=>(el as HTMLElement).dataset.gifFail='yes');if(mode==='stream-options')await page.locator('html').evaluate(el=>(el as HTMLElement).dataset.gifOptions='yes');}
 await openExportSettings(page);if(mode!=='classic')await page.getByLabel('Use remembered GIF motion',{exact:true}).check();
 if(mode==='dictionary'||stream)await page.getByLabel('Compress GIF with LZW dictionary').check();
 if(mode==='capture-options')await page.evaluate(()=>{const original=structuredClone;window.structuredClone=((value:unknown,options?:StructuredSerializeOptions)=>{const result=original(value,options);if(Array.isArray((value as {layers?:unknown})?.layers)){window.structuredClone=original;const input=document.querySelector('input[aria-label="Use remembered GIF motion"]')as HTMLInputElement;input.checked=false;input.dispatchEvent(new Event('change',{bubbles:true}));}return result;})as typeof structuredClone;});
 if(mode==='cancel'){await page.evaluate(()=>{const timer=setTimeout;window.setTimeout=((fn:TimerHandler,delay?:number,...args:unknown[])=>timer(fn,delay===0?500:delay,...args))as typeof setTimeout;});}
 if(mode==='url-cancel')await page.evaluate(()=>{const create=URL.createObjectURL,revoke=URL.revokeObjectURL;const urls=new Set<string>();URL.createObjectURL=blob=>{const url=create(blob);urls.add(url);(Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Cancel GIF export')as HTMLButtonElement).click();return url;};URL.revokeObjectURL=url=>{urls.delete(url);revoke(url);};Object.assign(window,{gifLiveURLs:()=>urls.size});});
 const failed=['edited','capture-options','cancel','stream-failure','stream-options','url-cancel'].includes(mode);let downloads=0;page.on('download',()=>downloads++);const pending=!stream&&!failed?page.waitForEvent('download'):undefined;
 await page.getByRole('button',{name:stream?'Save GIF animation to file...':selected?/^Export selected GIF range/:/^Export GIF animation/,exact:true}).click();
 if(mode==='url-cancel')await expect(page.getByText('GIF export cancelled',{exact:true})).toBeVisible();
 else if(mode==='cancel'){await expect(page.getByText(/^Preparing remembered GIF artwork/)).toBeVisible();await page.getByRole('button',{name:'Cancel GIF export',exact:true}).click();await expect(page.getByText('GIF export cancelled',{exact:true})).toBeVisible();}
 else if(failed)await expect(page.getByRole('alert')).toContainText(mode==='edited'?'Generated keys changed':mode==='capture-options'||mode==='stream-options'?'source or options changed':'remembered disk full');
 let bytes: number[]|undefined;
 if(stream){if(!failed)await expect(page.getByText(/^Saved remembered 12 GIF frames/)).toBeVisible();const result=await page.evaluate(async()=>{const state=(window as unknown as {gifRememberedFile:{name:string;aborts:number;closed:boolean}}).gifRememberedFile,dir=await navigator.storage.getDirectory(),file=await (await dir.getFileHandle(state.name)).getFile(),bytes=[...new Uint8Array(await file.arrayBuffer())];await dir.removeEntry(state.name);return {...state,bytes};});expect(result.closed).toBe(!failed);expect(result.aborts).toBe(failed?1:0);if(failed)expect(new TextDecoder().decode(new Uint8Array(result.bytes))).toBe('original');else bytes=result.bytes;}
 else if(pending){const download=await pending;expect(download.suggestedFilename().includes('-remembered.gif')).toBe(mode!=='classic');bytes=[...await fs.readFile((await download.path())!)];}
 if(bytes){const pixels=await page.evaluate(async({bytes,selected,classic})=>{const Decoder=(window as unknown as {ImageDecoder:new(o:{data:Uint8Array;type:string})=>{tracks:{ready:Promise<void>};decode(o:{frameIndex:number}):Promise<{image:VideoFrame}>;close():void}}).ImageDecoder,decoder=new Decoder({data:new Uint8Array(bytes),type:'image/gif'});await decoder.tracks.ready;const output=[];for(const f of selected?[4,5,6]:[0,2,4,8,10]){const {image}=await decoder.decode({frameIndex:selected?f-4:f});const c=document.createElement('canvas');c.width=200;c.height=100;const ctx=c.getContext('2d')!;ctx.drawImage(image,0,0);const pixel=(x:number,y:number)=>[...ctx.getImageData(x,y,1,1).data];output.push({f,root:pixel(f<=8?f*(classic&&f<8?10:20)+5:165,5),movie:pixel(f<4?5:(f-4)*(classic?10:20)+5,30),button:pixel(classic?25:45,80)});image.close();}decoder.close();return output;},{bytes,selected,classic:mode==='classic'});for(const item of pixels){expect(item.root).toEqual(item.f<10?[0,0,255,255]:[255,255,255,255]);expect(item.movie).toEqual(item.f===2?[255,255,255,255]:[255,0,0,255]);expect(item.button).toEqual([0,0,255,255]);}}
 if(mode==='url-cancel')expect(await page.evaluate(()=>(window as unknown as {gifLiveURLs():number}).gifLiveURLs())).toBe(0);
 await expect(page.locator('iframe[title="GIF frame renderer"]')).toHaveCount(0);if(failed)expect(downloads).toBe(0);expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);expect(errors).toEqual([]);
});

for(const mode of ['webm','ivf','range-webm','range-ivf','stream-webm','stream-ivf','stream-range-webm','stream-range-ivf','edited','stream-edited','cancel','options','capture-options','codec-cancel','stream-failure','stream-options','url-cancel','classic']as const)
test('remembered video delivery preserves timing and publication '+mode,async({page})=>{
 const p=newProject();p.width=200;p.height=100;p.duration=12;p.fps=10;
 const ink:Vector={id:'ink',kind:'rectangle',x:0,y:0,width:12,height:12,rotation:0,fill:'#0000ff',stroke:'#000000',strokeWidth:0,points:[]};
 const root=p.layers[0];root.keys=[{frame:0,shapes:[ink]},{frame:8,shapes:[{...ink,x:80}]},{frame:10,shapes:[]}];createBasicMotionSpan(p,[root.id],0,8,'linear');root.keys[8].shapes[0].x=160;
 const child={id:'child',name:'Child',width:200,height:100,shapes:root.keys[0].shapes,timeline:{duration:12,keys:root.keys.slice(1),motionSpans:root.motionSpans}};
 const q=newProject();q.duration=12;q.layers[0].keys=[{frame:0,shapes:[{...ink,fill:'#ff0000'}]},{frame:8,shapes:[{...ink,x:80,fill:'#ff0000'}]},{frame:10,shapes:[]}];createBasicMotionSpan(q,[q.layers[0].id],0,8,'linear');q.layers[0].keys[8].shapes[0].x=160;
 const red={id:'red',name:'Red',width:200,height:100,shapes:q.layers[0].keys[0].shapes,timeline:{duration:12,keys:q.layers[0].keys.slice(1),motionSpans:q.layers[0].motionSpans}};
 const button={...structuredClone(child),id:'button',name:'Button',buttonStates:{up:2,over:2,down:6,hit:4}};
 p.symbols=[red,button];const movie:Vector={...ink,id:'movie',kind:'symbol',symbolId:red.id,width:200,height:100,y:25,symbolPlayback:{mode:'movie',firstFrame:0}};
 p.layers.push({id:'reentry',name:'Reentry',visible:true,locked:false,keys:[{frame:0,shapes:[movie]},{frame:2,shapes:[]},{frame:4,shapes:[movie]}]},
  {id:'continuous',name:'Continuous',visible:true,locked:false,keys:[{frame:0,shapes:[{...movie,id:'continuous',y:50}]}]},
  {id:'button',name:'Button',visible:true,locked:false,keys:[{frame:0,shapes:[{...movie,id:'button',symbolId:button.id,y:75,symbolPlayback:{mode:'single',firstFrame:0}}]}]});
 if(mode==='edited'||mode==='stream-edited')red.timeline.keys[0].shapes[0].x++;
 setFrameScript(p,4,"throw new Error('video export must stay script-free');");


 await page.addInitScript(({project,mode})=>{
  localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null}));
  const state={name:'remembered-video-'+crypto.randomUUID(),aborts:0,closed:false,opened:false};Object.assign(window,{rememberedVideoFile:state,showSaveFilePicker:async()=>{const dir=await navigator.storage.getDirectory(),file=await dir.getFileHandle(state.name,{create:true}),first=await file.createWritable();await first.write('original');await first.close();return {createWritable:async()=>{state.opened=true;const raw=await file.createWritable(),w=raw.getWriter();return {getWriter:()=>({write:async(bytes:Uint8Array)=>{if(mode==='stream-failure')throw Error('remembered disk full');await w.write(bytes);if(mode==='stream-options'){(Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='File')as HTMLButtonElement).click();await new Promise(resolve=>setTimeout(resolve,0));const input=document.querySelector('input[aria-label="Use remembered video motion"]')as HTMLInputElement;input.checked=false;input.dispatchEvent(new Event('change',{bubbles:true}));}},close:async()=>{await w.close();state.closed=true;},abort:async(reason:unknown)=>{state.aborts++;await w.abort(reason);},releaseLock:()=>w.releaseLock()})};}};}});
  if(mode==='codec-cancel'){const flush=VideoEncoder.prototype.flush;VideoEncoder.prototype.flush=function(){document.documentElement.dataset.videoEncoding='stalled';return new Promise<void>(()=>{});};Object.assign(window,{restoreVideoFlush:()=>VideoEncoder.prototype.flush=flush});}
 },{project:p,mode});
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
 const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1')),selected=mode.includes('range'),stream=mode.startsWith('stream'),container=mode.includes('ivf')?'ivf':'webm',label=container==='ivf'?'IVF':'WebM';
 if(selected){const t=page.getByLabel('Timeline frames');await t.click({position:{x:81,y:40}});await page.keyboard.down('Shift');await t.click({position:{x:117,y:40}});await page.keyboard.up('Shift');}
 await openExportSettings(page);if(mode!=='classic')await page.getByLabel('Use remembered video motion',{exact:true}).check();await page.getByLabel('Video keyframe interval',{exact:true}).fill('3');await page.getByLabel('Video target bitrate',{exact:true}).selectOption('1000000');
 if(mode==='cancel'||mode==='options')await page.evaluate(()=>{const timer=setTimeout;window.setTimeout=((fn:TimerHandler,delay?:number,...args:unknown[])=>timer(fn,delay===0?500:delay,...args))as typeof setTimeout;});
 if(mode==='capture-options')await page.evaluate(()=>{const original=structuredClone;window.structuredClone=((value:unknown,options?:StructuredSerializeOptions)=>{const result=original(value,options);if(Array.isArray((value as {layers?:unknown})?.layers)){window.structuredClone=original;const input=document.querySelector('input[aria-label="Use remembered video motion"]')as HTMLInputElement;input.checked=false;input.dispatchEvent(new Event('change',{bubbles:true}));}return result;})as typeof structuredClone;});
 if(mode==='url-cancel')await page.evaluate(()=>{const create=URL.createObjectURL,revoke=URL.revokeObjectURL,live=new Set<string>();URL.createObjectURL=blob=>{const url=create(blob);live.add(url);(Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Cancel WebM export')as HTMLButtonElement).click();return url;};URL.revokeObjectURL=url=>{live.delete(url);revoke(url);};Object.assign(window,{videoURLs:()=>live.size});});
 const failure=['edited','stream-edited','cancel','options','capture-options','codec-cancel','stream-failure','stream-options','url-cancel'].includes(mode);let downloads=0;page.on('download',()=>downloads++);const pending=!stream&&!failure?page.waitForEvent('download'):undefined;
 const command=stream?new RegExp('^Save '+(selected?'selected '+label+' range':label+' video')+' to file'):new RegExp('^Export '+(selected?'selected '+label+' range':label+' video'));
 await page.getByRole('button',{name:command}).click();
 if(mode==='cancel'||mode==='options'){await expect(page.getByText(/^Preparing remembered video artwork/)).toBeVisible();if(mode==='cancel')await page.getByRole('button',{name:'Cancel WebM export',exact:true}).click();else{await openExportSettings(page);await page.getByLabel('Use remembered video motion',{exact:true}).evaluate(el=>{(el as HTMLInputElement).checked=false;el.dispatchEvent(new Event('change',{bubbles:true}));});}}
 if(mode==='codec-cancel'){await expect(page.locator('html')).toHaveAttribute('data-video-encoding','stalled');await page.getByRole('button',{name:'Cancel WebM export',exact:true}).click();}
 if(failure){if(mode==='cancel'||mode==='codec-cancel'||mode==='url-cancel')await expect(page.getByText('WebM export cancelled',{exact:true})).toBeVisible();else await expect(page.getByRole('alert')).toContainText(mode==='edited'||mode==='stream-edited'?'Generated keys changed':mode==='stream-failure'?'remembered disk full':'source or options changed');}
 let bytes:number[]|undefined;
 if(stream){if(!failure)await expect(page.getByText(new RegExp('^Saved remembered '+(selected?3:12)+' '+label+' frames'))).toBeVisible();const result=await page.evaluate(async()=>{const state=(window as unknown as {rememberedVideoFile:{name:string;aborts:number;closed:boolean;opened:boolean}}).rememberedVideoFile,dir=await navigator.storage.getDirectory(),file=await (await dir.getFileHandle(state.name)).getFile(),bytes=[...new Uint8Array(await file.arrayBuffer())];await dir.removeEntry(state.name);return {...state,bytes};});expect(result.closed).toBe(!failure);expect(result.aborts).toBe(failure&&mode!=='stream-edited'?1:0);if(failure){expect(new TextDecoder().decode(new Uint8Array(result.bytes))).toBe('original');if(mode==='stream-edited')expect(result.opened).toBe(false);}else bytes=result.bytes;}
 else if(pending){const download=await pending;expect(download.suggestedFilename().includes('-remembered.')).toBe(mode!=='classic');expect(download.suggestedFilename()).toMatch(new RegExp('\.'+container+'$'));bytes=[...await fs.readFile((await download.path())!)];}
 if(bytes){const result=await page.evaluate(async({bytes,container,selected,classic})=>{
  const frames=selected?[4,5,6]:[0,2,4,8,10],samples:{f:number;root:number[];movie:number[];button:number[]}[]=[],canvas=document.createElement('canvas');canvas.width=200;canvas.height=100;const ctx=canvas.getContext('2d')!;
  const sample=(f:number)=>{const pixel=(x:number,y:number)=>[...ctx.getImageData(x,y,1,1).data].slice(0,3);samples.push({f,root:pixel(f<=8?f*(classic&&f<8?10:20)+5:165,5),movie:pixel(f<4?5:(f-4)*(classic?10:20)+5,30),button:pixel(classic?25:45,80)});};
  let count=0,duration=0;
  if(container==='ivf'){const data=new Uint8Array(bytes),view=new DataView(data.buffer);count=view.getUint32(24,true);const rate=view.getUint32(16,true),scale=view.getUint32(20,true);duration=count*scale/rate;let failure:unknown;const decoder=new VideoDecoder({error:e=>failure=e,output:image=>{try{const f=Math.round(image.timestamp/100000)+(selected?4:0);if(frames.includes(f)){ctx.drawImage(image,0,0);sample(f);}}finally{image.close();}}});try{decoder.configure({codec:'vp8',codedWidth:200,codedHeight:100});let offset=32;for(let i=0;i<count;i++){const n=view.getUint32(offset,true);offset+=12;const data=dataPacket(offset,n);decoder.decode(new EncodedVideoChunk({type:(data[0]&1)?'delta':'key',timestamp:Math.round(i*100000),data}));offset+=n;}await decoder.flush();if(failure)throw failure;function dataPacket(offset:number,n:number){return new Uint8Array(bytes.slice(offset,offset+n));}}finally{decoder.close();}}
  else{const video=document.createElement('video');video.muted=true;document.body.append(video);const url=URL.createObjectURL(new Blob([new Uint8Array(bytes)],{type:'video/webm'}));const wait=(name:string)=>new Promise<void>((resolve,reject)=>{const timer=setTimeout(()=>{cleanup();reject(Error(name+' timeout'));},5000),done=()=>{cleanup();resolve();},bad=()=>{cleanup();reject(Error('decode failed'));},cleanup=()=>{clearTimeout(timer);video.removeEventListener(name,done);video.removeEventListener('error',bad);};video.addEventListener(name,done);video.addEventListener('error',bad);});try{const ready=wait('loadeddata');video.src=url;await ready;duration=video.duration;count=Math.round(duration*10);for(const f of frames){const seek=wait('seeked');video.currentTime=((selected?f-4:f)+.5)/10;await seek;ctx.drawImage(video,0,0);sample(f);}}finally{video.pause();video.removeAttribute('src');video.load();video.remove();URL.revokeObjectURL(url);}}
  return {samples,count,duration};
 },{bytes,container,selected,classic:mode==='classic'});
 expect(result.count).toBe(selected?3:12);expect(result.duration).toBeCloseTo(selected?.3:1.2,5);expect(result.samples).toHaveLength(selected?3:5);for(const item of result.samples){const color=(actual:number[],channel:number|undefined)=>{if(channel===undefined)for(const n of actual)expect(n).toBeGreaterThan(220);else for(let i=0;i<3;i++)if(i===channel)expect(actual[i]).toBeGreaterThan(220);else expect(actual[i]).toBeLessThan(40);};color(item.root,item.f<10?2:undefined);color(item.movie,item.f===2?undefined:0);color(item.button,2);}}
 if(mode==='url-cancel')expect(await page.evaluate(()=>(window as unknown as {videoURLs():number}).videoURLs())).toBe(0);await expect(page.locator('iframe[title="Detached frame replay"]')).toHaveCount(0);if(failure)expect(downloads).toBe(0);expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);expect(errors).toEqual([]);
});

for(const kind of ['direct','static nested','animated nested','multilayer nested','fixed-frame nested','scripted animated nested'] as const)test(`scene ${kind} button visibility survives replay and requires a fresh press after reveal`,async({page})=>{
  const nested=kind!=='direct', fixed=kind==='fixed-frame nested';
  const scripted=kind==='scripted animated nested';
  const multilayer=fixed||kind==='multilayer nested'||scripted, animated=kind==='animated nested'||kind==='multilayer nested'||scripted;
  const project=newProject();
  project.width=80;project.height=40;project.duration=animated?4:2;
  const art:Vector={id:'art',kind:'rectangle',x:0,y:0,width:20,height:20,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};
  project.symbols=[{id:'button',name:'Button',width:20,height:20,shapes:[art],
    timeline:{duration:2,keys:[{frame:1,shapes:[{...art,fill:'#0000ff'}]}],
      ...(scripted?{frameScripts:[0,1].map(frame=>({frame,
        source:'state.visits=(typeof state.visits==="string"?state.visits:"")+timeline.currentFrame; if(input.buttonActivation)state.activated=true;',
      }))}:{})},buttonStates:{up:0,over:0,down:1,hit:0}}];
  const root:Vector={...art,id:'action</script>',kind:'symbol',symbolId:'button',instanceName:'Action'};
  project.layers[0].keys=[{frame:0,shapes:[root,{...root,id:'other',x:30,instanceName:'Companion'}]}];
  if(nested){
    const child={...root,id:'child'};
    const childKeys=[{frame:0,shapes:fixed?[]:[child]},{frame:1,shapes:fixed?[child]:[]},{frame:2,shapes:[child]}];
    project.symbols.push({id:'panel',name:'Panel',width:20,height:20,shapes:multilayer?[]:[child],
      ...(multilayer?{timeline:{duration:3,keys:[],layers:[{
        id:'controls',name:'Controls',visible:true,locked:false,keys:childKeys,
      }]}}:animated?{timeline:{duration:3,keys:childKeys.slice(1)}}:{})});
    project.layers[0].keys[0].shapes=[
      {...root,id:'first',symbolId:'panel',instanceName:'First'},
      {...root,id:'second',symbolId:'panel',instanceName:'Second',x:30},
    ];
    if(fixed) for(const shape of project.layers[0].keys[0].shapes) shape.symbolPlayback={mode:'single',firstFrame:1};
    if(scripted)project.layers[0].keys[0].shapes[1].symbolPlayback={mode:'loop',firstFrame:2};
  }
  const setter=nested?'setChildVisible("First","Action",':'setVisible("Action",';
  project.frameScripts=[{frame:0,source:`
    ${nested?'state.owned=stage!.getChildInstance("First","Action")?.id??null; state.root=!!stage!.getInstance("Action");':''}
    if(input.hide===true)stage!.${setter}false);
    if(input.reveal===true)stage!.${setter}true);
    if(input.type==="pointerup"){state.hit=!!input.buttonTarget;state.activated=!!input.buttonActivation;}
    timeline.stop();
  `}];
  if(animated){const source=project.frameScripts[0].source;project.frameScripts=[0,1,2,3].map(frame=>({frame,source}));}
  await page.addInitScript(project=>{if(window===parent)localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null}));},project);
  await page.goto('/');
  await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  const recovery=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
  await page.getByRole('button',{name:'Control',exact:true}).click();
  await page.getByRole('button',{name:'Preview saved scripts…',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Preview saved scripts',exact:true});
  const button=(name:string)=>dialog.getByRole('button',{name,exact:true});
  const status=dialog.getByRole('status');
  const state=dialog.getByLabel('Script preview state');
  const placedState=async()=>JSON.parse((await dialog.getByLabel('Placed symbol script states').textContent())!);
  const press=dialog.getByLabel('Script button press');
  const enable=async()=>{
    await dialog.getByLabel('Capture pointers on artwork').check();
    await dialog.getByLabel('Include button target for new pointers').check();
  };
  const pointer=async(type:string)=>{
    await dialog.getByRole('application',{name:'Script pointer target'}).evaluate((host,type)=>{
      const img=host.querySelector('img')!,rect=img.getBoundingClientRect();
      host.dispatchEvent(new PointerEvent(type,{pointerId:19,button:0,bubbles:true,
        clientX:rect.left+rect.width*10/img.naturalWidth,clientY:rect.top+rect.height*10/img.naturalHeight}));
    },type);
    await button('Deliver next pointer and step').click();
    await expect(status).toHaveText('Completed 1 script tick.');
  };
  const send=async(data:object)=>{
    await dialog.getByLabel('Script input JSON').fill(JSON.stringify(data));
    await button('Send input and step').click();
    await expect(status).toHaveText('Completed 1 script tick.');
  };
  const pixels=()=>dialog.getByAltText('Script preview artwork').evaluate(async node=>{
    const img=node as HTMLImageElement;await img.decode();const canvas=document.createElement('canvas');
    canvas.width=img.naturalWidth;canvas.height=img.naturalHeight;
    const ctx=canvas.getContext('2d')!;ctx.drawImage(img,0,0);
    return [10,40].map(x=>Array.from(ctx.getImageData(x,10,1,1).data));
  });
  await dialog.getByLabel('Render detached artwork').check();
  if(scripted)await dialog.getByLabel('Run placed symbol frame scripts').check();
  await button('Prepare script preview').click();
  await expect(status).toHaveText('Ready. No scripts have run.');
  const red=[255,0,0,255],white=[255,255,255,255];
  await expect.poll(pixels).toEqual([red,red]);
  await enable();
  await pointer('pointerdown');
  await expect(press).toContainText('Pressed: Button');
  const authoredButton=(side:string,mode:string,visits:string,activated=false)=>({
    layerId:project.layers[0].id,shapeId:side+'/controls/child',symbolId:'button',frame:mode==='down'?1:0,
    state:{visits,...(activated?{activated}: {})},mode:'button',buttonVisual:mode,
  });
  if(scripted)expect(await placedState()).toEqual([
    authoredButton('first','down','1'),authoredButton('second','up','0'),
  ]);
  await send({hide:true});
  await expect(press).toHaveText('No button press active.');
  if(nested){await expect(state).toContainText(`"owned": "${multilayer?"first/controls/child":"first/child"}"`);await expect(state).toContainText('"root": false');}
  await expect.poll(pixels).toEqual([white,red]);
  await button('Capture script checkpoint').click();
  if(animated){
    const seek=async(frame:number)=>{
      await dialog.getByLabel('Seek target frame').fill(String(frame));
      await button('Seek stopped and step').click();
      await expect(status).toHaveText('Completed 1 script tick.');
    };
    await seek(2);
    await expect(state).toContainText('"owned": null');
    await expect.poll(pixels).toEqual([white,scripted?red:white]);
    if(scripted)expect(await placedState()).toEqual([authoredButton('second','up','0')]);
    await seek(3);
    await expect(state).toContainText(`"owned": "${multilayer?"first/controls/child":"first/child"}"`);
    if(scripted)expect(await placedState()).toEqual([authoredButton('first','up','0')]);
  }else await send({reveal:true});
  await expect.poll(pixels).toEqual([red,scripted?white:red]);
  await pointer('pointerup');
  await expect(state).toContainText('"hit": true');
  await expect(state).toContainText('"activated": false');
  if(scripted)expect(await placedState()).toEqual([authoredButton('first','over','00')]);
  await pointer('pointerdown');
  await pointer('pointerup');
  await expect(state).toContainText('"activated": true');
  if(scripted)expect(await placedState()).toEqual([authoredButton('first','over','0010',true)]);
  await button('Replay retained script history').click();
  await expect(status).toContainText('Replay matched');
  await expect.poll(pixels).toEqual([red,scripted?white:red]);
  if(scripted)expect(await placedState()).toEqual([authoredButton('first','over','0010',true)]);
  await button('Restore script checkpoint').click();
  await expect(status).toContainText('Checkpoint restored');
  await expect.poll(pixels).toEqual([white,red]);
  if(scripted)expect(await placedState()).toEqual([authoredButton('second','up','0')]);
  await enable();
  await pointer('pointerup');
  await expect(state).toContainText('"hit": false');
  await expect(state).toContainText('"activated": false');
  expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(recovery);
});

test('scene scripted placement transforms update detached pixels and replay', async ({page}) => {
  const project=newProject();
  project.width=80;project.height=40;
  const art:Vector={id:'art',kind:'rectangle',x:0,y:0,width:20,height:20,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};
  const actor:Vector={...art,id:'actor',kind:'symbol',symbolId:'graphic',instanceName:'Actor'};
  project.symbols=[{id:'graphic',name:'Graphic',width:20,height:20,shapes:[art]}];
  project.layers[0].keys[0].shapes=[actor,{...actor,id:'peer',instanceName:'Peer',x:50}];
  project.frameScripts=[{frame:0,source:`
    if (input.forge) state.$splashPlacementTransforms=[["forged",40,0,90,[-1.5,0,0.5,0.5]]];
    else if (input.affine) {
      state.basisBefore=[...stage!.getBasis("Actor")!];
      stage!.setBasis("Actor",[-1.5,0,0.5,0.5]);
      stage!.setTransform("Actor",{x:40,y:0,rotation:0});
      state.basisAfter=[...stage!.getBasis("Actor")!];
    }
    else {
      state.before={...stage!.getTransform("Actor")!};
      stage!.setTransform("Actor",{x:40,y:0,rotation:90});
      state.after={...stage!.getTransform("Actor")!};
    }
    timeline.stop();
  `}];
  await page.addInitScript(project=>{if(window===parent)localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null}));},project);
  await page.goto('/');
  await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  const recovery=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
  await page.getByRole('button',{name:'Control',exact:true}).click();
  await page.getByRole('button',{name:'Preview saved scripts…',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Preview saved scripts',exact:true});
  const button=(name:string)=>dialog.getByRole('button',{name,exact:true});
  const status=dialog.getByRole('status');
  const pixels=()=>dialog.getByAltText('Script preview artwork').evaluate(async node=>{
    const img=node as HTMLImageElement;await img.decode();const canvas=document.createElement('canvas');
    canvas.width=img.naturalWidth;canvas.height=img.naturalHeight;
    const ctx=canvas.getContext('2d')!;ctx.drawImage(img,0,0);
    return [[5,5],[25,5],[55,5],[42,5],[25,14]].map(([x,y])=>Array.from(ctx.getImageData(x,y,1,1).data));
  });
  const red=[255,0,0,255],white=[255,255,255,255];
  await dialog.getByLabel('Render detached artwork').check();
  await button('Prepare script preview').click();
  await expect(status).toHaveText('Ready. No scripts have run.');
  await expect.poll(pixels).toEqual([red,white,red,white,white]);
  await button('Capture script checkpoint').click();
  await button('Step script tick').click();
  await expect(status).toHaveText('Completed 1 script tick.');
  await expect.poll(pixels).toEqual([white,red,red,white,red]);
  await expect(dialog.getByLabel('Script preview state')).toContainText('"rotation": 90');
  await dialog.getByLabel('Script input JSON').fill('{"affine":true}');
  await button('Send input and step').click();
  await expect(status).toHaveText('Completed 1 script tick.');
  const affinePixels=[white,red,red,red,white];
  await expect.poll(pixels).toEqual(affinePixels);
  await expect(dialog.getByLabel('Script preview state')).toContainText('"basisAfter"');
  await button('Replay retained script history').click();
  await expect(status).toContainText('Replay matched');
  await expect.poll(pixels).toEqual(affinePixels);
  await dialog.getByLabel('Script input JSON').fill('{"forge":true}');
  await button('Send input and step').click();
  await expect(status).toContainText('Unknown script placement transform target');
  await expect.poll(pixels).toEqual(affinePixels);
  await button('Restore script checkpoint').click();
  await expect(status).toContainText('Checkpoint restored');
  await expect.poll(pixels).toEqual([red,white,red,white,white]);
  expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(recovery);
});

test('scene scripts create and remove preview-owned graphics through library links', async ({page})=>{
  const project=newProject();
  project.width=80;project.height=40;
  const art:Vector={id:'art',kind:'rectangle',x:0,y:0,width:20,height:20,rotation:0,
    fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};
  project.symbols=[
    {id:'asset',name:'Asset',width:20,height:20,shapes:[art]},
    {id:'button',name:'Button',width:20,height:20,shapes:[art],buttonStates:{up:0,over:0,down:0,hit:0}},
  ];
  project.libraryLinks=[
    {kind:'symbol',id:'asset',name:'graphics.Badge'},
    {kind:'symbol',id:'button',name:'graphics.Button'},
    {kind:'audio',id:'sound',name:'effects.Chime'},
  ];
  project.assets=[{id:'sound',path:'assets/audio/sound.wav',
    audio:{name:'Chime',format:'pcm16-wav',sampleRate:48000,channels:1,frames:48}}];
  project.layers[0].keys[0].shapes=[{...art,id:'authored',kind:'symbol',symbolId:'asset',instanceName:'Original'}];
  project.frameScripts=[{frame:0,source:`
    if (input.remove) stage!.removeSpawned("Preview");
    else if (input.authored) stage!.removeSpawned("Original");
    else if (input.invalid) state.$splashSpawnedGraphics=[["Other","button",25,0,0]];
    else if (input.nonGraphic) stage!.library.spawnGraphic("graphics.Button","Preview",{x:25,y:0,rotation:0});
    else stage!.library.spawnGraphic("graphics.Badge","Preview",{x:25,y:0,rotation:0});
    const linked=stage!.library.get("graphics.Badge");
    if (linked?.kind==="symbol") state.linked={id:linked.id,settings:linked.defaultPlayback,width:linked.width};
    const sound=stage!.library.get("effects.Chime");
    if (sound?.kind==="audio") state.audioFormat=sound.format;
    state.spawned=stage!.getSpawned("Preview")?.symbolId ?? null;
    timeline.stop();
  `}];
  await page.addInitScript(project=>{if(window===parent)localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null}));},project);
  await page.goto('/');
  await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  const recovery=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
  await page.getByRole('button',{name:'Control',exact:true}).click();
  await page.getByRole('button',{name:'Preview saved scripts…',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Preview saved scripts',exact:true});
  const button=(name:string)=>dialog.getByRole('button',{name,exact:true});
  const status=dialog.getByRole('status');
  const send=async (input:object)=>{
    await dialog.getByLabel('Script input JSON').fill(JSON.stringify(input));
    await button('Send input and step').click();
  };
  const pixels=()=>dialog.getByAltText('Script preview artwork').evaluate(async node=>{
    const img=node as HTMLImageElement;await img.decode();
    const canvas=document.createElement('canvas');canvas.width=img.naturalWidth;canvas.height=img.naturalHeight;
    const ctx=canvas.getContext('2d')!;ctx.drawImage(img,0,0);
    return [5,30].map(x=>Array.from(ctx.getImageData(x,5,1,1).data));
  });
  const red=[255,0,0,255],white=[255,255,255,255];
  await dialog.getByLabel('Render detached artwork').check();
  await button('Prepare script preview').click();
  await expect(status).toHaveText('Ready. No scripts have run.');
  await expect.poll(pixels).toEqual([red,white]);
  await button('Step script tick').click();
  await expect(status).toHaveText('Completed 1 script tick.');
  await expect.poll(pixels).toEqual([red,red]);
  await expect(dialog.getByLabel('Script preview state')).toContainText('"settings": "loop"');
  await expect(dialog.getByLabel('Script preview state')).toContainText('"audioFormat": "pcm16-wav"');
  await button('Capture script checkpoint').click();
  await send({remove:true});
  await expect(status).toHaveText('Completed 1 script tick.');
  await expect.poll(pixels).toEqual([red,white]);
  await button('Replay retained script history').click();
  await expect(status).toContainText('Replay matched');
  await expect.poll(pixels).toEqual([red,white]);
  await send({authored:true});
  await expect(status).toContainText('Removal requires a script-owned graphic');
  await send({invalid:true});
  await expect(status).toContainText('unavailable for scripted creation');
  await send({nonGraphic:true});
  await expect(status).toContainText('This library link cannot create a preview graphic');
  await expect.poll(pixels).toEqual([red,white]);
  await button('Restore script checkpoint').click();
  await expect(status).toContainText('Checkpoint restored');
  await expect.poll(pixels).toEqual([red,red]);
  expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(recovery);
});

test('scene scripts resolve named graphic children at each parent clock',async({page})=>{
  const project=newProject();
  project.duration=3;
  const art:Vector={id:'art',kind:'rectangle',x:0,y:0,width:10,height:10,rotation:0,
    fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};
  const child:Vector={...art,id:'child',kind:'symbol',symbolId:'asset',instanceName:'Leaf'};
  const parent:Vector={...child,id:'first',symbolId:'panel',instanceName:'First'};
  project.symbols=[
    {id:'asset',name:'Asset',width:10,height:10,shapes:[art]},
    {id:'panel',name:'Panel',width:10,height:10,shapes:[],timeline:{duration:3,keys:[],layers:[
      {id:'details',name:'Details',visible:true,locked:false,keys:[
        {frame:0,shapes:[]},{frame:1,shapes:[child]},{frame:2,shapes:[]},
      ]},
    ]}},
  ];
  project.layers[0].keys[0].shapes=[parent,{...parent,id:'second',instanceName:'Second',x:15,
    symbolPlayback:{mode:'single',firstFrame:1}}];
  const source=`
    if (input.tryWrite) stage!.setChildVisible("Second","Leaf",false);
    state.first=stage!.getChildInstance("First","Leaf")?.id??null;
    state.second=stage!.getChildInstance("Second","Leaf")?.id??null;
    state.root=!!stage!.getInstance("Leaf");
    timeline.play();
  `;
  project.frameScripts=[0,1,2].map(frame=>({frame,source}));
  await page.addInitScript(project=>{if(window===window.parent)localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null}));},project);
  await page.goto('/');
  await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  const recovery=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
  await page.getByRole('button',{name:'Control',exact:true}).click();
  await page.getByRole('button',{name:'Preview saved scripts…',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Preview saved scripts',exact:true});
  const button=(name:string)=>dialog.getByRole('button',{name,exact:true});
  const status=dialog.getByRole('status'),state=dialog.getByLabel('Script preview state');
  await button('Prepare script preview').click();
  await expect(status).toHaveText('Ready. No scripts have run.');
  const step=async()=>{
    await button('Step script tick').click();
    await expect(status).toHaveText('Completed 1 script tick.');
  };
  await step();
  await expect(state).toContainText('"first": null');
  await expect(state).toContainText('"second": "second/details/child"');
  await step();
  await expect(state).toContainText('"first": "first/details/child"');
  await expect(state).toContainText('"root": false');
  await button('Capture script checkpoint').click();
  await step();
  await expect(state).toContainText('"first": null');
  await dialog.getByLabel('Script input JSON').fill('{"tryWrite":true}');
  await button('Send input and step').click();
  await expect(status).toContainText('Visibility requires a named noninteractive graphic');
  await expect(state).toContainText('"second": "second/details/child"');
  await button('Restore script checkpoint').click();
  await expect(state).toContainText('"first": "first/details/child"');
  expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(recovery);
});

test('scene linked bitmap preview waits for decode and rolls back a damaged image',async({page})=>{
  const image=await page.evaluate(()=>{
    const canvas=document.createElement('canvas');canvas.width=12;canvas.height=8;
    const ctx=canvas.getContext('2d')!;ctx.fillStyle='#00ff00';ctx.fillRect(0,0,12,8);
    return canvas.toDataURL('image/png');
  });
  const project=newProject();
  project.width=60;project.height=24;
  project.assets=[
    {id:'picture',path:'assets/bitmaps/picture.json',bitmap:{name:'Picture',width:12,height:8,dataUrl:image}},
    {id:'damaged',path:'assets/bitmaps/damaged.json',bitmap:{name:'Damaged',width:12,height:8,dataUrl:image.slice(0,66)}},
    {id:'missing',path:'assets/bitmaps/missing.json',bitmap:{name:'Missing',width:12,height:8}},
  ];
  project.libraryLinks=[
    {kind:'bitmap',id:'picture',name:'art.Picture'},
    {kind:'bitmap',id:'damaged',name:'art.Damaged'},
    {kind:'bitmap',id:'missing',name:'art.Missing'},
  ];
  project.frameScripts=[{frame:0,source:`
    if (!stage) throw Error("Stage is unavailable.");
    if (input.remove) stage.removeSpawned("Print");
    else if (input.damage) {
      stage.removeSpawned("Print");
      stage.library.spawnBitmap("art.Damaged","Broken",{x:25,y:0,rotation:0});
    } else if (input.missing) stage.library.spawnBitmap("art.Missing","Missing",{x:25,y:0,rotation:0});
    else stage.library.spawnBitmap("art.Picture","Print",{x:20,y:0,rotation:0});
    state.art=stage.getSpawned("Print")?.assetId??null;
    const entry=stage.library.get("art.Picture");
    if (entry?.kind==="bitmap") state.size=[entry.width,entry.height];
    timeline.stop();
  `}];
  await page.addInitScript(project=>{if(window===window.parent)localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null}));},project);
  await page.goto('/');
  await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  const original=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
  await page.getByRole('button',{name:'Control',exact:true}).click();
  await page.getByRole('button',{name:'Preview saved scripts…',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Preview saved scripts',exact:true});
  const button=(name:string)=>dialog.getByRole('button',{name,exact:true});
  const status=dialog.getByRole('status'),state=dialog.getByLabel('Script preview state');
  const send=async (input:object)=>{
    await dialog.getByLabel('Script input JSON').fill(JSON.stringify(input));
    await button('Send input and step').click();
  };
  const pixels=()=>dialog.getByAltText('Script preview artwork').evaluate(async node=>{
    const img=node as HTMLImageElement;await img.decode();
    const canvas=document.createElement('canvas');canvas.width=img.naturalWidth;canvas.height=img.naturalHeight;
    const ctx=canvas.getContext('2d')!;ctx.drawImage(img,0,0);
    return [[19,4],[20,4],[31,7],[32,4],[21,8]].map(([x,y])=>Array.from(ctx.getImageData(x,y,1,1).data));
  });
  const white=[255,255,255,255],green=[0,255,0,255];
  const blank=[white,white,white,white,white],placed=[white,green,green,white,white];
  await dialog.getByLabel('Render detached artwork').check();
  await button('Prepare script preview').click();
  await expect(status).toHaveText('Ready. No scripts have run.');
  await expect.poll(pixels).toEqual(blank);
  await button('Step script tick').click();
  await expect(status).toHaveText('Completed 1 script tick.');
  await expect.poll(pixels).toEqual(placed);
  await expect(state).toContainText('"art": "picture"');
  await button('Capture script checkpoint').click();
  await send({damage:true});
  await expect(status).toContainText('Script artwork rendering failed');
  await expect.poll(pixels).toEqual(placed);
  await expect(state).toContainText('"art": "picture"');
  await send({missing:true});
  await expect(status).toContainText('cannot create a preview bitmap');
  await send({remove:true});
  await expect(status).toHaveText('Completed 1 script tick.');
  await expect.poll(pixels).toEqual(blank);
  await button('Replay retained script history').click();
  await expect(status).toContainText('Replay matched');
  await expect.poll(pixels).toEqual(blank);
  await button('Restore script checkpoint').click();
  await expect(status).toContainText('Checkpoint restored');
  await expect.poll(pixels).toEqual(placed);
  expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(original);
});

test('linked timeline symbols retain independent creation clocks in scene script previews',async({page})=>{
  const project=newProject();
  project.width=60;project.height=24;project.duration=4;
  const art:Vector={id:'art',kind:'rectangle',x:0,y:0,width:12,height:12,rotation:0,
    fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};
  project.symbols=[{id:'graphic',name:'Graphic',width:12,height:12,shapes:[art],timeline:{duration:3,keys:[
    {frame:1,shapes:[{...art,fill:'#00ff00'}]},{frame:2,shapes:[{...art,fill:'#0000ff'}]},
  ]}}];
  project.symbols.push({...structuredClone(project.symbols[0]),id:'movie',name:'Movie',defaultPlayback:'movie'});
  project.symbols[1].timeline!.frameScripts=[{frame:0,source:'throw new Error("Linked descendant scripts must stay idle.");'}];
  project.libraryLinks=[{id:'graphic',kind:'symbol',name:'art.Graphic'},{id:'movie',kind:'symbol',name:'art.Movie'}];
  project.frameScripts=[{frame:0,source:`
    if (!stage) throw Error("Stage is unavailable.");
    if (input.forge) state.$splashSpawnedGraphics=[["Wrong","movie",0,0,0,"timeline",0,0]];
    if (input.create) {
      stage.library.spawnGraphic("art.Graphic","Graphic",{x:0,y:0,rotation:0});
      stage.library.spawnGraphic("art.Movie","Movie",{x:25,y:0,rotation:0});
    }
    if (input.advance) timeline.play(); else timeline.stop();
  `}];
  await page.addInitScript(project=>{if(window===window.parent)localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null}));},project);
  await page.goto('/');
  await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  const original=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
  await page.getByRole('button',{name:'Control',exact:true}).click();
  await page.getByRole('button',{name:'Preview saved scripts…',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Preview saved scripts',exact:true});
  const button=(name:string)=>dialog.getByRole('button',{name,exact:true}),status=dialog.getByRole('status');
  const send=async(data:object)=>{
    await dialog.getByLabel('Script input JSON').fill(JSON.stringify(data));
    await button('Send input and step').click();
  };
  const step=async()=>{await button('Step script tick').click();await expect(status).toHaveText('Completed 1 script tick.');};
  const pixels=()=>dialog.getByAltText('Script preview artwork').evaluate(async node=>{
    const img=node as HTMLImageElement;await img.decode();const canvas=document.createElement('canvas');
    canvas.width=img.naturalWidth;canvas.height=img.naturalHeight;
    const ctx=canvas.getContext('2d')!;ctx.drawImage(img,0,0);
    return [5,30].map(x=>Array.from(ctx.getImageData(x,5,1,1).data));
  });
  const red=[255,0,0,255],green=[0,255,0,255],blue=[0,0,255,255];
  await dialog.getByLabel('Render detached artwork').check();
  await button('Prepare script preview').click();
  await expect(status).toHaveText('Ready. No scripts have run.');
  await step();await step();
  await send({create:true});
  await expect(status).toHaveText('Completed 1 script tick.');
  await expect.poll(pixels).toEqual([red,red]);
  await step();
  await expect.poll(pixels).toEqual([red,green]);
  await button('Capture script checkpoint').click();
  await send({forge:true});
  await expect(status).toContainText('Invalid spawned symbol origin');
  await expect.poll(pixels).toEqual([red,green]);
  await send({advance:true});
  await expect(status).toHaveText('Completed 1 script tick.');
  await expect.poll(pixels).toEqual([green,blue]);
  await button('Replay retained script history').click();
  await expect(status).toContainText('Replay matched');
  await expect.poll(pixels).toEqual([green,blue]);
  await button('Restore script checkpoint').click();
  await expect(status).toContainText('Checkpoint restored');
  await expect.poll(pixels).toEqual([red,green]);
  expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(original);
});

test('scene script sound is opt-in and pauses, resumes and seeks decoded audio',async({page})=>{
  const project=newProject();
  project.fps=20;
  project.assets=['tone','wrong'].map(id=>({id,path:'assets/audio/'+id+'.wav',
    audio:{name:id,format:'pcm16-wav' as const,sampleRate:8000,channels:1 as const,frames:16000}}));
  project.libraryLinks=['tone','wrong'].map(id=>({id,kind:'audio' as const,name:'fx.'+id}));
  project.frameScripts=[{frame:0,source:`
    const sound=stage?.sound;
    state.permission=!!sound;
    if (input.play) sound?.play("fx.tone",200,0.5);
    if (input.fail) sound?.play("fx.wrong");
    if (input.pause) sound?.pause();
    if (input.resume) sound?.resume();
    if (typeof input.seek==="number") sound?.seekSamples(input.seek);
    if (input.stop) sound?.stop();
    state.sample=sound?.positionSamples()??null;
    timeline.stop();
  `}];
  await page.addInitScript(project=>{
    if(window!==window.parent)return;
    localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null}));
    const Native=window.AudioContext,contexts:AudioContext[]=[],starts:number[]=[],stops:number[]=[];
    const probes:AnalyserNode[]=[];
    Object.assign(window,{soundTest:{contexts,starts,stops,probes},AudioContext:class extends Native{
      constructor(){super();contexts.push(this);}
      createBufferSource(){
        const node=super.createBufferSource(),start=node.start.bind(node),stop=node.stop.bind(node),probe=this.createAnalyser();
        probes.push(probe);node.connect(probe);
        node.start=(when=0,offset=0,duration?:number)=>{starts.push(offset);start(when,offset,duration);};
        node.stop=(when=0)=>{stops.push(when);stop(when);};
        return node;
      }
    }});
  },project);
  await page.goto('/');
  await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  const original=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
  const open=async()=>{
    await page.getByRole('button',{name:'Control',exact:true}).click();
    await page.getByRole('button',{name:'Preview saved scripts…',exact:true}).click();
  };
  await open();
  const d=page.getByRole('dialog',{name:'Preview saved scripts',exact:true});
  const status=d.getByRole('status'),state=d.getByLabel('Script preview state');
  const button=(name:string)=>d.getByRole('button',{name,exact:true});
  const prep=async()=>{await button('Prepare script preview').click();await expect(status).toHaveText('Ready. No scripts have run.');};
  const send=async(data:object)=>{
    await d.getByLabel('Script input JSON').fill(JSON.stringify(data));
    await button('Send input and step').click();
  };
  const diagnostics=()=>page.evaluate(()=>{
    const t=Reflect.get(window,'soundTest') as {contexts:AudioContext[];starts:number[];stops:number[]};
    return {states:t.contexts.map(ctx=>ctx.state),starts:t.starts,stops:t.stops.length};
  });
  await prep();
  await send({play:true});
  await expect(state).toContainText('"permission": false');
  expect(await diagnostics()).toEqual({states:[],starts:[],stops:0});
  await button('Close dialog').click();
  await open();
  await d.getByLabel('Enable scripted sound').check();
  const samples=Float32Array.from({length:16000},(_,i)=>0.4*Math.sin(i*2*Math.PI*440/8000));
  await d.getByLabel('WAV for fx.tone').setInputFiles({name:'tone.wav',mimeType:'audio/wav',buffer:Buffer.from(encodePcm16Wav([samples],8000))});
  await d.getByLabel('WAV for fx.wrong').setInputFiles({name:'wrong.wav',mimeType:'audio/wav',buffer:Buffer.from(encodePcm16Wav([samples.slice(0,100)],8000))});
  await prep();
  expect(await diagnostics()).toEqual({states:['running'],starts:[],stops:0});
  await send({play:true});
  await expect(status).toHaveText('Completed 1 script tick.');
  await expect(state).toContainText('"sample": 200');
  await expect.poll(async()=>page.evaluate(()=>{
    const {probes}=Reflect.get(window,'soundTest') as {probes:AnalyserNode[]};
    const samples=new Float32Array(probes[0].fftSize);
    probes[0].getFloatTimeDomainData(samples);
    return Math.max(...samples);
  })).toBeGreaterThan(0.2);
  expect(await diagnostics()).toEqual({states:['running'],starts:[0.025],stops:0});
  await send({});
  await expect(state).toContainText('"sample": 200');
  await send({});
  await expect(state).toContainText('"sample": 600');
  await send({fail:true});
  await expect(status).toContainText('Script WAV does not match its captured metadata');
  expect(await diagnostics()).toEqual({states:['running'],starts:[0.025],stops:0});
  await send({pause:true});
  await expect(state).toContainText('"sample": 1000');
  expect(await diagnostics()).toEqual({states:['running'],starts:[0.025],stops:1});
  await send({});
  await expect(state).toContainText('"sample": 1000');
  await send({seek:16001});
  await expect(status).toContainText('valid sample offset');
  await expect(state).toContainText('"sample": 1000');
  await send({seek:4000});
  await expect(state).toContainText('"sample": 4000');
  expect(await diagnostics()).toEqual({states:['running'],starts:[0.025],stops:1});
  await send({resume:true});
  await expect(status).toHaveText('Completed 1 script tick.');
  expect(await diagnostics()).toEqual({states:['running'],starts:[0.025,0.5],stops:1});
  await send({seek:6000});
  await expect(state).toContainText('"sample": 6000');
  expect(await diagnostics()).toEqual({states:['running'],starts:[0.025,0.5,0.75],stops:2});
  await send({stop:true});
  await expect(state).toContainText('"sample": null');
  expect(await diagnostics()).toEqual({states:['running'],starts:[0.025,0.5,0.75],stops:3});
  await button('Replay retained script history').click();
  await expect(status).toContainText('Replay matched');
  expect((await diagnostics()).starts).toEqual([0.025,0.5,0.75]);
  await button('Close dialog').click();
  await expect.poll(async()=>(await diagnostics()).states).toEqual(['closed']);
  expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(original);
});

for(const damage of [false,true])test(`multi-tick script sound ${damage?'rejects a later invalid cue atomically':'plays intermediate cues in order'}`,async({page})=>{
  const project=newProject();
  project.fps=10;project.duration=10;
  project.assets=['first','second'].map(id=>({id,path:'assets/audio/'+id+'.wav',
    audio:{name:id,format:'pcm16-wav' as const,sampleRate:8000,channels:1 as const,frames:8000}}));
  project.libraryLinks=['first','second'].map(id=>({id,kind:'audio' as const,name:'fx.'+id}));
  project.frameScripts=[
    {frame:0,source:'stage!.sound!.play("fx.first",800); timeline.play();'},
    {frame:2,source:'stage!.sound!.stop();'},
    {frame:4,source:'stage!.sound!.play("fx.second",1600);'},
    {frame:6,source:'stage!.sound!.stop(); state.completed=true;'},
  ];
  await page.addInitScript(project=>{
    if(window!==window.top)return;
    localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null}));
    const Native=window.AudioContext,starts:number[][]=[],stops:number[]=[];
    Reflect.set(window,'soundBatch',{starts,stops});
    Object.assign(window,{AudioContext:class extends Native{
      createBufferSource(){
        const node=super.createBufferSource(),start=node.start.bind(node),stop=node.stop.bind(node);
        node.start=(when=0,offset=0,duration?:number)=>{starts.push([when,offset]);start(when,offset,duration);};
        node.stop=(when=0)=>{stops.push(when);stop(when);};
        return node;
      }
    }});
  },project);
  await page.goto('/');
  await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  await page.getByRole('button',{name:'Control',exact:true}).click();
  await page.getByRole('button',{name:'Preview saved scripts…',exact:true}).click();
  const d=page.getByRole('dialog',{name:'Preview saved scripts',exact:true}),status=d.getByRole('status');
  const button=(name:string)=>d.getByRole('button',{name,exact:true});
  const calls=()=>page.evaluate(()=>Reflect.get(window,'soundBatch') as {starts:number[][];stops:number[]});
  await d.getByLabel('Enable scripted sound').check();
  const pcm=Float32Array.from({length:8000},(_,i)=>0.4*Math.sin(i*2*Math.PI*440/8000));
  for(const [name,frames] of [['first',8000],['second',damage?800:8000]] as const)
    await d.getByLabel('WAV for fx.'+name).setInputFiles({name:name+'.wav',mimeType:'audio/wav',
      buffer:Buffer.from(encodePcm16Wav([pcm.slice(0,frames)],8000))});
  await button('Prepare script preview').click();
  await expect(status).toHaveText('Ready. No scripts have run.');
  await button('Run 10 script ticks').click();
  if(damage){
    await expect(status).toContainText('Script WAV does not match its captured metadata');
    expect(await calls()).toEqual({starts:[],stops:[]});
    await expect(d.getByLabel('Script preview state')).toHaveText('{}');
    return;
  }
  await expect(status).toHaveText('Completed 10 script ticks.');
  await expect(d.getByLabel('Script preview state')).toContainText('"completed": true');
  const {starts,stops}=await calls();
  expect(starts.map(([,offset])=>offset)).toEqual([0.1,0.2]);
  expect(starts[1][0]-starts[0][0]).toBeCloseTo(0.4,6);
  expect(stops[0]-starts[0][0]).toBeCloseTo(0.2,6);
  expect(stops[1]-starts[1][0]).toBeCloseTo(0.2,6);
  await button('Replay retained script history').click();
  await expect(status).toContainText('Replay matched');
  expect((await calls()).starts).toHaveLength(2);
});

test('explicit scene preview dispatches saved graphic bodies per authored exposure',async({page})=>{
  const project=newProject();
  project.duration=5;
  const layer=project.layers[0];
  const leaf:Vector={kind:'rectangle',id:'leaf',x:0,y:0,width:12,height:12,rotation:0,
    fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};
  const first:Vector={...leaf,kind:'symbol',id:'first',symbolId:'graphic'};
  const source='state.count=(typeof state.count==="number"?state.count:0)+1; state.frame=timeline.currentFrame; timeline.stop();';
  project.symbols=[{id:'graphic',name:'Graphic',width:12,height:12,shapes:[leaf],
    timeline:{duration:3,keys:[],frameScripts:[
      {frame:0,source},{frame:1,source},{frame:2,source:'throw new Error("child rejected");'},
    ]}}];
  layer.keys=[
    {frame:0,shapes:[first,{...first,id:'fixed',x:20,symbolPlayback:{mode:'single',firstFrame:1}}]},
    {frame:2,shapes:[{...first}]},
    {frame:3,shapes:[]},
    {frame:4,shapes:[{...first,symbolPlayback:{mode:'single',firstFrame:2}}]},
  ];
  project.frameScripts=[{frame:0,source:'state.scene=1; timeline.play();'}];
  await page.addInitScript(project=>{if(window===window.top)localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null}));},project);
  await page.goto('/');
  await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  const original=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
  const open=async()=>{
    await page.getByRole('button',{name:'Control',exact:true}).click();
    await page.getByRole('button',{name:'Preview saved scripts…',exact:true}).click();
  };
  await open();
  const d=page.getByRole('dialog',{name:'Preview saved scripts',exact:true}),status=d.getByRole('status');
  const button=(name:string)=>d.getByRole('button',{name,exact:true});
  const nested=d.getByLabel('Placed symbol script states',{exact:true});
  const states=async()=>JSON.parse((await nested.textContent())!);
  const prepare=async()=>{await button('Prepare script preview').click();await expect(status).toHaveText('Ready. No scripts have run.');};
  const step=async()=>{await button('Step script tick').click();await expect(status).toHaveText('Completed 1 script tick.');};
  await prepare();await step();
  await expect(nested).toHaveCount(0);
  await button('Close dialog').click();await open();
  await d.getByLabel('Run placed symbol frame scripts').check();
  await prepare();
  expect(await states()).toEqual([]);
  const expected=(shapeId:string,frame:number,count:number)=>({layerId:layer.id,shapeId,symbolId:'graphic',frame,state:{count,frame}});
  await step();
  expect(await states()).toEqual([expected('first',0,1),expected('fixed',1,1)]);
  await step();
  expect(await states()).toEqual([expected('first',1,2),expected('fixed',1,1)]);
  await button('Capture script checkpoint').click();
  await step();
  expect(await states()).toEqual([expected('first',0,1)]);
  await step();
  expect(await states()).toEqual([]);
  await button('Step script tick').click();
  await expect(status).toContainText('Graphic first, local frame 3: Error: child rejected');
  expect(await states()).toEqual([]);
  await expect(d.getByLabel('Script preview state')).toContainText('"scene": 1');
  await button('Replay retained script history').click();
  await expect(status).toContainText('Replay matched');
  await button('Restore script checkpoint').click();
  await expect(status).toContainText('Checkpoint restored');
  expect(await states()).toEqual([expected('first',1,2),expected('fixed',1,1)]);
  expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(original);
});

for(const mode of ['graphic','movie','nested movie'] as const)test(`Graphic child scripts follow sampled parent frames and authored child keys (${mode} parent)`,async({page})=>{
  const project=newProject();
  const movieParent=mode!=='graphic',nestedParent=mode==='nested movie';
  project.width=80;project.height=movieParent?50:40;project.duration=5;
  const layer=project.layers[0];
  const art:Vector={id:'art',kind:'rectangle',x:0,y:0,width:20,height:20,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};
  const child:Vector={...art,kind:'symbol',id:'child',symbolId:'child-definition',instanceName:'Child'};
  const source='state.count=(typeof state.count==="number"?state.count:0)+1; state.frame=timeline.currentFrame;';
  project.symbols=[
    {id:'child-definition',name:'Child',width:20,height:20,shapes:[art],timeline:{duration:3,keys:[
      {frame:1,shapes:[{...art,fill:'#00ff00'}]},{frame:2,shapes:[{...art,fill:'#0000ff'}]},
    ],frameScripts:[0,1,2].map(frame=>({frame,source}))}},
    {id:'parent',name:'Parent',width:20,height:20,shapes:[],timeline:{duration:4,keys:[],layers:[{
      id:'children',name:'Children',visible:true,locked:false,keys:[
        {frame:0,shapes:[child]},{frame:2,shapes:[]},{frame:3,shapes:[{...child,symbolPlayback:{mode:'single',firstFrame:2}}]},
      ],
    }]}},
  ];
  if(movieParent)project.symbols[1].timeline!.layers!.push({
    id:'movies',name:'Movies',visible:true,locked:false,
    keys:[{frame:0,shapes:[{...child,id:'independent',y:23,symbolPlayback:{mode:'movie',firstFrame:1}}]}],
  });
  const parentShape:Vector={...art,kind:'symbol',id:'first',symbolId:'parent',instanceName:'First'};
  if(movieParent)parentShape.symbolPlayback={mode:'movie',firstFrame:0};
  layer.keys=[{frame:0,shapes:[parentShape,{...parentShape,id:'second',instanceName:'Second',x:30,symbolPlayback:{mode:movieParent?'movie':'loop',firstFrame:1}}]}];
  if(nestedParent)layer.keys[0].shapes=layer.keys[0].shapes.map(placement=>{
    const id='outer-'+placement.id;
    project.symbols!.push({id,name:'Outer '+placement.id,width:20,height:20,
      shapes:[{...placement,id:'middle',instanceName:'Middle',x:0}]});
    return {...placement,symbolId:id,symbolPlayback:undefined};
  });
  if(movieParent)layer.keys.push({frame:1,shapes:[]},{frame:2,shapes:structuredClone(layer.keys[0].shapes)});
  project.frameScripts=[0,1,2,3,4].map(frame=>({frame,source:'if(input.fail)throw new Error("root rejected"); if(typeof input.jump==="number")timeline.gotoAndStop(input.jump);else timeline.stop();'}));
  await page.addInitScript(project=>{if(window===parent)localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null}));},project);
  await page.goto('/');
  await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  const original=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
  await page.getByRole('button',{name:'Control',exact:true}).click();
  await page.getByRole('button',{name:'Preview saved scripts…',exact:true}).click();
  const d=page.getByRole('dialog',{name:'Preview saved scripts',exact:true}),status=d.getByRole('status');
  const button=(name:string)=>d.getByRole('button',{name,exact:true});
  const nested=async()=>JSON.parse((await d.getByLabel('Placed symbol script states').textContent())!);
  const complete=async()=>expect(status).toHaveText('Completed 1 script tick.');
  const seek=async(frame:number)=>{
    await d.getByLabel('Seek target frame').fill(String(frame));
    await button('Seek stopped and step').click();await complete();
  };
  const send=async(data:object)=>{
    await d.getByLabel('Script input JSON').fill(JSON.stringify(data));
    await button('Send input and step').click();
  };
  const pixels=(y=10)=>d.getByAltText('Script preview artwork').evaluate(async (node,y)=>{
    const img=node as HTMLImageElement;await img.decode();
    const context=document.createElement('canvas').getContext('2d')!;
    context.drawImage(img,0,0);
    return [10,40].map(x=>Array.from(context.getImageData(x,y,1,1).data));
  },y);
  await d.getByLabel('Run placed symbol frame scripts').check();
  await d.getByLabel('Render detached artwork').check();
  await button('Prepare script preview').click();await expect(status).toHaveText('Ready. No scripts have run.');
  const path=(id:string)=>id+(nestedParent?'/middle':'');
  const expected=(id:string,frame:number,count:number)=>({layerId:layer.id,shapeId:path(id)+'/children/child',symbolId:'child-definition',frame,state:{count,frame}});
  const red=[255,0,0,255],green=[0,255,0,255],blue=[0,0,255,255],white=[255,255,255,255];
  if(movieParent){
    const group=async()=> (await nested() as {shapeId:string;mode?:string}[]);
    const graphic=async()=> (await group()).filter(item=>item.mode!=='movie');
    const movies=async()=> (await group()).filter(item=>item.mode==='movie');
    const expectedMovies=(frame:number,count:number)=>['first','second'].map(id=>({
      ...expected(id,frame,count),shapeId:path(id)+'/movies/independent',mode:'movie',
    }));
    await button('Step script tick').click();await complete();
    expect(await graphic()).toEqual([expected('first',0,1)]);
    expect(await movies()).toEqual(expectedMovies(1,1));
    await expect.poll(pixels).toEqual([green,white]);
    await expect.poll(()=>pixels(33)).toEqual([blue,blue]);
    await button('Capture script checkpoint').click();
    await send({fail:true});await expect(status).toContainText('root rejected');
    expect(await movies()).toEqual(expectedMovies(1,1));
    await button('Step script tick').click();await complete();
    expect(await graphic()).toEqual([]);
    expect(await movies()).toEqual(expectedMovies(2,2));
    await expect.poll(pixels).toEqual([white,blue]);
    await expect.poll(()=>pixels(33)).toEqual([red,red]);
    await button('Step script tick').click();await complete();
    await button('Step script tick').click();await complete();
    expect(await graphic()).toEqual([expected('second',0,1)]);
    expect(await movies()).toEqual(expectedMovies(1,4));
    await expect.poll(pixels).toEqual([red,green]);
    await button('Replay retained script history').click();await expect(status).toContainText('Replay matched');
    expect(await movies()).toEqual(expectedMovies(1,4));
    await button('Restore script checkpoint').click();await expect(status).toContainText('Checkpoint restored');
    expect(await movies()).toEqual(expectedMovies(1,1));
    await seek(2);
    expect(await group()).toEqual([]);
    await expect.poll(pixels).toEqual([white,white]);
    await seek(3);
    expect(await graphic()).toEqual([expected('first',0,1),expected('second',1,1)]);
    expect(await movies()).toEqual(expectedMovies(1,1));
    await expect.poll(pixels).toEqual([red,green]);
    await expect.poll(()=>pixels(33)).toEqual([green,green]);
    expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(original);
    return;
  }
  await button('Step script tick').click();await complete();
  expect(await nested()).toEqual([expected('first',0,1),expected('second',1,1)]);
  await expect.poll(pixels).toEqual([red,green]);
  await seek(2);
  expect(await nested()).toEqual([expected('first',1,2)]);
  await expect.poll(pixels).toEqual([green,white]);
  await button('Capture script checkpoint').click();
  await send({fail:true});await expect(status).toContainText('root rejected');
  expect(await nested()).toEqual([expected('first',1,2)]);
  await send({jump:2});await complete();
  expect(await nested()).toEqual([]);
  await expect.poll(pixels).toEqual([white,blue]);
  await button('Step script tick').click();await complete();
  expect(await nested()).toEqual([expected('second',2,1)]);
  await seek(4);
  expect(await nested()).toEqual([expected('first',2,1),expected('second',0,1)]);
  await expect.poll(pixels).toEqual([blue,red]);
  await button('Replay retained script history').click();await expect(status).toContainText('Replay matched');
  expect(await nested()).toEqual([expected('first',2,1),expected('second',0,1)]);
  await button('Restore script checkpoint').click();await expect(status).toContainText('Checkpoint restored');
  expect(await nested()).toEqual([expected('first',1,2)]);
  expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(original);
});

for(const route of ['Movie','deep Movie','deep Graphic','mixed Graphic and Movie','nested scene Movie','fixed Graphic and nested Movie'] as const)test(`Button scripts under ${route} parents follow resolved frame poses and release lifetimes`,async({page})=>{
  const project=newProject();
  const fixed=route==='fixed Graphic and nested Movie';
  const deep=route!=='Movie',graphic=route==='deep Graphic',mixed=route==='mixed Graphic and Movie'||fixed;
  const twoMovies=route==='nested scene Movie'||fixed;
  project.width=80;project.height=40;
  if(graphic)project.duration=10;
  if(twoMovies)project.duration=2;
  const layer=project.layers[0];
  const art:Vector={id:'art',kind:'rectangle',x:0,y:0,width:20,height:20,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};
  const child:Vector={...art,kind:'symbol',id:'child',instanceName:'Child',symbolId:'button'};
  const stateSource='state.seen=timeline.currentFrame; if(input.buttonActivation)state.activated=true;';
  project.symbols=[
    {id:'button',name:'Button',width:20,height:20,shapes:[art],buttonStates:{up:0,over:1,down:2,hit:3},timeline:{duration:4,
      keys:[{frame:1,shapes:[{...art,fill:'#00ff00'}]},{frame:2,shapes:[{...art,fill:'#0000ff'}]},{frame:3,shapes:[art]}],
      frameScripts:[0,1,2].map(frame=>({frame,source:stateSource})).concat({frame:3,source:'throw new Error("Hit must stay idle");'}),
    }},
    {id:'movie-wrapper',name:'Movie wrapper',width:20,height:20,shapes:[],timeline:{duration:5,keys:[],layers:[{
      id:'controls',name:'Controls',visible:true,locked:false,
      keys:[{frame:0,shapes:[child]},{frame:3,shapes:[]},{frame:4,shapes:[child]}],
    }]}},
  ];
  if(deep){
    project.symbols.push({id:'button-bridge',name:'Button bridge',width:20,height:20,shapes:[child]});
    for(const key of project.symbols[1].timeline!.layers![0].keys)
      if(key.shapes.length)key.shapes=[{...child,id:'bridge',instanceName:'Bridge',symbolId:'button-bridge'}];
  }
  if(twoMovies){
    const control=project.symbols[1].timeline!.layers![0];
    for(const key of control.keys)for(const shape of key.shapes)shape.symbolPlayback={mode:'movie',firstFrame:1};
    control.keys.splice(1,0,{frame:1,shapes:[{...control.keys[0].shapes[0],x:3}]});
    const marker={...art,id:'phase',width:5,height:5,y:25};
    project.symbols.at(-1)!.timeline={duration:2,keys:[],layers:[{id:'phase',name:'Phase',visible:true,locked:false,
      keys:[{frame:0,shapes:[marker]},{frame:1,shapes:[{...marker,fill:'#0000ff'}]}]}]};
  }
  const mode=graphic?'loop':'movie';
  const wrapper:Vector={...art,kind:'symbol',id:'first',instanceName:'First',symbolId:'movie-wrapper',symbolPlayback:{mode,firstFrame:0}};
  layer.keys=[{frame:0,shapes:[wrapper,{...wrapper,id:'second',instanceName:'Second',x:30,symbolPlayback:{mode,firstFrame:1}}]}];
  if(mixed)layer.keys[0].shapes=layer.keys[0].shapes.map(movie=>{
    const id='graphic-'+movie.id;
    const placement={...movie,id:'movie',instanceName:'Movie',x:0};
    project.symbols!.push({id,name:'Graphic '+movie.id,width:20,height:20,
      shapes:fixed?[]:[placement],timeline:{duration:2,keys:fixed?[{frame:1,shapes:[placement]}]:[]}});
    return {...movie,symbolId:id,symbolPlayback:fixed?{mode:'single',firstFrame:1}:{mode:'loop',firstFrame:0}};
  });
  if(twoMovies)layer.keys.push({frame:1,shapes:structuredClone(layer.keys[0].shapes)});
  project.frameScripts=twoMovies?[0,1].map(frame=>({frame,source:'timeline.stop();'})):
    [{frame:0,source:graphic?'timeline.play();':'timeline.stop();'}];
  await page.addInitScript(project=>{if(window===window.top)localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null}));},project);
  await page.goto('/');
  await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  const original=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
  await page.getByRole('button',{name:'Control',exact:true}).click();
  await page.getByRole('button',{name:'Preview saved scripts…',exact:true}).click();
  const d=page.getByRole('dialog',{name:'Preview saved scripts',exact:true}),status=d.getByRole('status');
  const button=(name:string)=>d.getByRole('button',{name,exact:true});
  const press=d.getByLabel('Script button press');
  const nested=async()=>JSON.parse((await d.getByLabel('Placed symbol script states').textContent())!);
  const done=async()=>expect(status).toHaveText('Completed 1 script tick.');
  const step=async()=>{await button('Step script tick').click();await done();};
  const capture=async(type:string)=>{
    await d.getByRole('application',{name:'Script pointer target'}).evaluate((host,type)=>{
      const img=host.querySelector('img')!,rect=img.getBoundingClientRect();
      host.dispatchEvent(new PointerEvent(type,{pointerId:19,button:0,bubbles:true,
        clientX:rect.left+rect.width*10/img.naturalWidth,clientY:rect.top+rect.height*10/img.naturalHeight}));
    },type);
  };
  const pointer=async(type:string)=>{
    await capture(type);
    await button('Deliver next pointer and step').click();await done();
  };
  const pixels=()=>d.getByAltText('Script preview artwork').evaluate(async node=>{
    const img=node as HTMLImageElement;await img.decode();const ctx=document.createElement('canvas').getContext('2d')!;
    ctx.drawImage(img,0,0);return [10,40].map(x=>Array.from(ctx.getImageData(x,10,1,1).data));
  });
  const expected=(id:string,buttonVisual:string,frame:number,activated=false)=>({
    layerId:layer.id,shapeId:id+(mixed?'/movie':'')+'/controls/'+(deep?'bridge/':'')+'child',symbolId:'button',frame,mode:'button',buttonVisual,
    state:{seen:frame,...(activated?{activated:true}:{})},
  });
  const red=[255,0,0,255],green=[0,255,0,255],blue=[0,0,255,255],white=[255,255,255,255];
  await d.getByLabel('Run placed symbol frame scripts').check();
  await d.getByLabel('Render detached artwork').check();
  await button('Prepare script preview').click();await expect(status).toHaveText('Ready. No scripts have run.');
  await d.getByLabel('Capture pointers on artwork').check();
  await d.getByLabel('Include button target for new pointers').check();
  await pointer('pointerdown');
  expect(await nested()).toEqual([expected('first','down',2),expected('second','up',0)]);
  await expect.poll(pixels).toEqual([blue,red]);
  if(twoMovies)await expect.poll(()=>d.getByAltText('Script preview artwork').evaluate(async node=>{
    const image=node as HTMLImageElement;await image.decode();
    const ctx=document.createElement('canvas').getContext('2d')!;ctx.drawImage(image,0,0);
    return [[1,10],[4,27]].map(([x,y])=>Array.from(ctx.getImageData(x,y,1,1).data));
  })).toEqual([white,red]);
  await pointer('pointerup');
  expect(await nested()).toEqual([expected('first','over',1,true)]);
  await expect.poll(pixels).toEqual([green,white]);
  await button('Capture script checkpoint').click();
  if(twoMovies&&!fixed){
    // Keep the next nested frame pending until the user cancels the host step.
    await capture('pointerdown');
    await withPendingScriptEngine(page,()=>button('Deliver next pointer and step').click(),()=>button('Cancel script preview').click());
    await expect(status).toContainText(/cancel|abort/i);
    expect(await nested()).toEqual([expected('first','over',1,true)]);
    await expect.poll(pixels).toEqual([green,white]);
    await expect(d.getByLabel('Captured input order')).toContainText('1 captured');
    await button('Deliver next pointer and step').click();await done();
  }else await pointer('pointerdown');
  expect(await nested()).toEqual([]);
  await expect(press).toHaveText('No button press active.');
  await expect.poll(pixels).toEqual([white,red]);
  await step();await step();
  await expect.poll(pixels).toEqual([red,red]);
  await pointer('pointerup');
  expect(await nested()).toEqual([expected('first','over',1),expected('second','up',0)]);
  await expect.poll(pixels).toEqual([green,red]);
  await button('Replay retained script history').click();await expect(status).toContainText('Replay matched');
  await button('Restore script checkpoint').click();await expect(status).toContainText('Checkpoint restored');
  expect(await nested()).toEqual([expected('first','over',1,true)]);
  if(twoMovies){
    await d.getByLabel('Seek target frame').fill('2');
    await button('Seek stopped and step').click();await done();
    await expect.poll(pixels).toEqual([white,red]);
  }
  expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(original);
});

for(const route of ['direct','fixed Graphic','advancing Graphic','Movie'] as const)test(`Button state artwork schedules saved Graphic and Movie bodies at displayed frames (${route})`,async({page})=>{
  const project=newProject();
  project.width=80;project.height=40;
  const layer=project.layers[0];
  const art:Vector={id:'art',kind:'rectangle',x:0,y:0,width:20,height:20,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};
  const child=(id:string,symbolId:string):Vector=>({...art,kind:'symbol',id,instanceName:id,symbolId});
  const source='state.count=(typeof state.count==="number"?state.count:0)+1; state.frame=timeline.currentFrame;';
  project.symbols=[
    {id:'graphic',name:'Graphic',width:20,height:20,shapes:[art],timeline:{duration:1,keys:[],frameScripts:[{frame:0,source}]}},
    {id:'movie',name:'Movie',width:20,height:20,shapes:[{...art,fill:'#00ff00'}],timeline:{duration:2,
      keys:[{frame:1,shapes:[{...art,fill:'#0000ff'}]}],frameScripts:[0,1].map(frame=>({frame,source}))}},
    {id:'hit',name:'Hit artwork',width:20,height:20,shapes:[art],timeline:{duration:1,keys:[],
      frameScripts:[{frame:0,source:'throw new Error("Hit artwork cannot execute");'}]}},
    {id:'button',name:'Button',width:20,height:20,shapes:[child('graphic','graphic')],
      buttonStates:{up:0,over:1,down:1,hit:2},timeline:{duration:3,keys:[
        {frame:1,shapes:[{...child('movie','movie'),symbolPlayback:{mode:'movie',firstFrame:0}}]},
        {frame:2,shapes:[child('hit','hit')]},
      ]}},
  ];
  if(route!=='direct'){
    const nested=child('nested','button');
    project.symbols.push({id:'wrapper',name:'Wrapper',width:20,height:20,
      shapes:route==='fixed Graphic'?[]:[nested],timeline:{duration:2,
      keys:route==='fixed Graphic'?[{frame:1,shapes:[nested]}]:[]}});
  }
  const first=child('first',route==='direct'?'button':'wrapper');
  if(route!=='direct')first.symbolPlayback=route==='fixed Graphic'?{mode:'single',firstFrame:1}:
    {mode:route==='Movie'?'movie':'loop',firstFrame:0};
  layer.keys=[{frame:0,shapes:[first,{...first,id:'second',instanceName:'Second',x:30}]}];
  project.frameScripts=[{frame:0,source:'if(input.fail)throw new Error("root rejected"); timeline.stop();'}];
  await page.addInitScript(project=>{if(window===window.top)localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null}));},project);
  await page.goto('/');
  await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  const original=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
  await page.getByRole('button',{name:'Control',exact:true}).click();
  await page.getByRole('button',{name:'Preview saved scripts…',exact:true}).click();
  const d=page.getByRole('dialog',{name:'Preview saved scripts',exact:true}),status=d.getByRole('status');
  const button=(name:string)=>d.getByRole('button',{name,exact:true});
  const nested=async()=>JSON.parse((await d.getByLabel('Placed symbol script states').textContent())!);
  const done=async()=>expect(status).toHaveText('Completed 1 script tick.');
  const step=async()=>{await button('Step script tick').click();await done();};
  const pointer=async(type:string,x=10)=>{
    await d.getByRole('application',{name:'Script pointer target'}).evaluate((host,{type,x})=>{
      const img=host.querySelector('img')!,rect=img.getBoundingClientRect();
      host.dispatchEvent(new PointerEvent(type,{pointerId:19,button:0,bubbles:true,
        clientX:rect.left+rect.width*x/img.naturalWidth,clientY:rect.top+rect.height*10/img.naturalHeight}));
    },{type,x});
    await button('Deliver next pointer and step').click();await done();
  };
  const pixels=()=>d.getByAltText('Script preview artwork').evaluate(async node=>{
    const img=node as HTMLImageElement;await img.decode();const ctx=document.createElement('canvas').getContext('2d')!;
    ctx.drawImage(img,0,0);return [10,40].map(x=>Array.from(ctx.getImageData(x,10,1,1).data));
  });
  const expected=(id:string,symbolId:string,frame:number,count:number)=>({
    layerId:layer.id,shapeId:id+(route==='direct'?'':'/nested')+'/'+symbolId,symbolId,frame,state:{count,frame},...(symbolId==='movie'?{mode:'movie'}:{}),
  });
  const peer=expected('second','graphic',0,1),red=[255,0,0,255],green=[0,255,0,255],blue=[0,0,255,255];
  await d.getByLabel('Run placed symbol frame scripts').check();
  await d.getByLabel('Render detached artwork').check();
  await button('Prepare script preview').click();await expect(status).toHaveText('Ready. No scripts have run.');
  await d.getByLabel('Capture pointers on artwork').check();
  await d.getByLabel('Include button target for new pointers').check();
  await d.getByLabel('Capture hover movement for new pointers').check();
  await step();
  expect(await nested()).toEqual([expected('first','graphic',0,1),peer]);
  await pointer('pointerdown');
  expect(await nested()).toEqual([expected('first','movie',0,1),peer]);
  await expect.poll(pixels).toEqual([green,red]);
  await step();
  expect(await nested()).toEqual([expected('first','movie',0,1),peer]);
  await expect.poll(pixels).toEqual([blue,red]);
  await pointer('pointerup');
  expect(await nested()).toEqual([expected('first','movie',1,2),peer]);
  await expect.poll(pixels).toEqual([green,red]);
  await button('Capture script checkpoint').click();
  await d.getByLabel('Script input JSON').fill('{"fail":true}');
  await button('Send input and step').click();await expect(status).toContainText('root rejected');
  expect(await nested()).toEqual([expected('first','movie',1,2),peer]);
  await pointer('pointermove',70);
  expect(await nested()).toEqual([expected('first','graphic',0,1),peer]);
  await expect.poll(pixels).toEqual([red,red]);
  await pointer('pointermove');
  expect(await nested()).toEqual([expected('first','movie',0,1),peer]);
  await expect.poll(pixels).toEqual([green,red]);
  await button('Replay retained script history').click();await expect(status).toContainText('Replay matched');
  await button('Restore script checkpoint').click();await expect(status).toContainText('Checkpoint restored');
  expect(await nested()).toEqual([expected('first','movie',1,2),peer]);
  expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(original);
});

for(const route of ['direct','Graphic','Movie','nested Movie'] as const)test(`Button children in displayed Button artwork receive qualified input (${route})`,async({page})=>{
  const project=newProject();
  project.width=100;project.height=40;project.duration=2;
  const layer=project.layers[0];
  const red='#ff0000',green='#00ff00',blue='#0000ff';
  const art=(id:string,fill:string,width=20):Vector=>({id,kind:'rectangle',x:0,y:0,width,height:20,
    rotation:0,fill,stroke:'#000000',strokeWidth:0,points:[]});
  const place=(id:string,symbolId:string,width=20):Vector=>({...art(id,red,width),kind:'symbol',instanceName:id,symbolId});
  const body='state.visits=(typeof state.visits==="string"?state.visits:"")+timeline.currentFrame; if(input.buttonActivation)state.releases=(typeof state.releases==="number"?state.releases:0)+1;';
  const inner=place('inner','child');
  const middle=place('middle','bridge',35);
  if(route==='Movie'||route==='nested Movie')middle.symbolPlayback={mode:'movie',firstFrame:0};
  if(route==='Graphic')middle.symbolPlayback={mode:'single',firstFrame:1};
  project.symbols=[
    {id:'child',name:'Child',width:20,height:20,buttonStates:{up:0,over:1,down:2,hit:3},shapes:[art('red',red)],
      timeline:{duration:4,keys:[{frame:1,shapes:[art('green',green)]},{frame:2,shapes:[art('blue',blue)]},{frame:3,shapes:[art('hit',red)]}],
        frameScripts:[{frame:0,source:body},{frame:1,source:body},{frame:2,source:body},
          {frame:3,source:'throw new Error("Hit body must stay idle");'}]}},
    {id:'parent',name:'Parent',width:35,height:20,buttonStates:{up:0,over:1,down:1,hit:2},shapes:[route==='direct'?inner:middle],
      timeline:{duration:3,keys:[{frame:1,shapes:[art('over',green,35)]},
        {frame:2,shapes:[art('hit',red,35),place('hit-only','child')]}]}},
  ];
  if(route==='Graphic')project.symbols.push({id:'bridge',name:'Graphic bridge',width:35,height:20,shapes:[],
    timeline:{duration:2,keys:[{frame:1,shapes:[inner]}]}});
  if(route==='Movie')project.symbols.push({id:'bridge',name:'Movie bridge',width:35,height:20,shapes:[inner],
    timeline:{duration:2,keys:[],layers:[{id:'clock',name:'Clock probe',visible:true,locked:false,keys:[
      {frame:0,shapes:[{...art('clock',red,3),x:22}]},{frame:1,shapes:[{...art('clock',blue,3),x:22}]},
    ]}]}});
  if(route==='nested Movie'){
    const deep={...place('deep','clocked',35),symbolPlayback:{mode:'movie' as const,firstFrame:1}};
    project.symbols.push(
      {id:'bridge',name:'Outer Movie',width:35,height:20,shapes:[deep],
        timeline:{duration:30,keys:[{frame:2,shapes:[{...deep,x:4}]}]}},
      {id:'clocked',name:'Inner Movie',width:35,height:20,shapes:[inner],
        timeline:{duration:18,keys:[{frame:16,shapes:[]}],layers:[
          {id:'clock',name:'Clock probe',visible:true,locked:false,keys:[
            {frame:0,shapes:[{...art('clock',red,3),x:22}]},{frame:2,shapes:[{...art('clock',blue,3),x:22}]},
          ]},
        ]}},
    );
  }
  const parent=place('first','parent',35);
  const two=[parent,{...parent,id:'second',instanceName:'second',x:45}];
  layer.keys=[{frame:0,shapes:two},{frame:1,shapes:two.map(shape=>({...shape}))}];
  project.frameScripts=[0,1].map(frame=>({frame,source:'if(input.fail)throw new Error("root rejected"); timeline.stop();'}));
  await page.addInitScript(project=>{if(window===window.top)localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null}));},project);
  await page.goto('/');
  await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  const recovery=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
  await page.getByRole('button',{name:'Control',exact:true}).click();
  await page.getByRole('button',{name:'Preview saved scripts…',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Preview saved scripts',exact:true}),status=dialog.getByRole('status');
  const button=(name:string)=>dialog.getByRole('button',{name,exact:true});
  const states=async()=>JSON.parse((await dialog.getByLabel('Placed symbol script states').textContent())!);
  const delivered=()=>expect(status).toHaveText('Completed 1 script tick.');
  const pointer=async(type:string,x=10)=>{
    await dialog.getByRole('application',{name:'Script pointer target'}).evaluate((host,{type,x})=>{
      const img=host.querySelector('img')!,rect=img.getBoundingClientRect();
      host.dispatchEvent(new PointerEvent(type,{pointerId:23,button:0,bubbles:true,
        clientX:rect.left+rect.width*x/img.naturalWidth,clientY:rect.top+rect.height*10/img.naturalHeight}));
    },{type,x});
    await button('Deliver next pointer and step').click();
    await delivered();
  };
  const pixels=()=>dialog.getByAltText('Script preview artwork').evaluate(async node=>{
    const image=node as HTMLImageElement;await image.decode();
    const ctx=document.createElement('canvas').getContext('2d')!;ctx.drawImage(image,0,0);
    return [10,55].map(x=>Array.from(ctx.getImageData(x,10,1,1).data));
  });
  const child=(id:string,frame:number,visits:string,releases?:number)=>({
    layerId:layer.id,shapeId:id+(route==='direct'?'':route==='nested Movie'?'/middle/deep':'/middle')+'/inner',
    symbolId:'child',frame,state:{visits,...(releases?{releases}:{})},
    mode:'button',buttonVisual:['up','over','down'][frame],
  });
  const first=child('first',0,'0'),peer=child('second',0,'0');
  await dialog.getByLabel('Run placed symbol frame scripts').check();
  await dialog.getByLabel('Render detached artwork').check();
  await button('Prepare script preview').click();await expect(status).toHaveText('Ready. No scripts have run.');
  await dialog.getByLabel('Capture pointers on artwork').check();
  await dialog.getByLabel('Include button target for new pointers').check();
  await dialog.getByLabel('Capture hover movement for new pointers').check();
  await button('Step script tick').click();await delivered();
  expect(await states()).toEqual([first,peer]);
  const pixel=(x:number)=>dialog.getByAltText('Script preview artwork').evaluate(async (node,x)=>{
    const image=node as HTMLImageElement;await image.decode();
    const ctx=document.createElement('canvas').getContext('2d')!;ctx.drawImage(image,0,0);
    return Array.from(ctx.getImageData(x,10,1,1).data);
  },x);
  if(route==='Movie'||route==='nested Movie')await expect.poll(()=>pixel(23)).toEqual([0,0,255,255]);
  await pointer('pointerdown');
  await expect(dialog.getByLabel('Script button press')).toContainText('Pressed: Child');
  expect(await states()).toEqual([child('first',2,'02'),peer]);
  await expect.poll(pixels).toEqual([[0,0,255,255],[255,0,0,255]]);
  if(route==='nested Movie')await expect.poll(()=>pixel(1)).toEqual([255,255,255,255]);
  await dialog.getByLabel('Seek target frame').fill('2');
  await button('Seek stopped and step').click();await delivered();
  await expect(dialog.getByLabel('Script button press')).toContainText('Pressed: Child');
  expect(await states()).toEqual([child('first',2,'02'),peer]);
  await expect.poll(pixels).toEqual([[0,0,255,255],[255,0,0,255]]);
  await pointer('pointerup');
  const released=child('first',1,'021',1);
  expect(await states()).toEqual([released,peer]);
  await expect.poll(pixels).toEqual([[0,255,0,255],[255,0,0,255]]);
  await button('Capture script checkpoint').click();
  await dialog.getByLabel('Script input JSON').fill('{"fail":true}');
  await button('Send input and step').click();await expect(status).toContainText('root rejected');
  expect(await states()).toEqual([released,peer]);
  await pointer('pointerdown');
  await pointer('pointermove',27);
  expect(await states()).toEqual([peer]);
  await expect(dialog.getByLabel('Script button press')).toHaveText('No button press active.');
  await pointer('pointerup');
  expect(await states()).toEqual([peer]);
  await pointer('pointermove',96);
  expect(await states()).toEqual([first,peer]);
  await pointer('pointerdown');
  await pointer('pointercancel');
  expect(await states()).toEqual([child('first',0,'020'),peer]);
  await button('Replay retained script history').click();await expect(status).toContainText('Replay matched');
  await button('Restore script checkpoint').click();await expect(status).toContainText('Checkpoint restored');
  expect(await states()).toEqual([released,peer]);
  if(route==='nested Movie'){
    await dialog.getByLabel('Capture pointers on artwork').check();
    await dialog.getByLabel('Include button target for new pointers').check();
    await dialog.getByLabel('Capture hover movement for new pointers').check();
    await pointer('pointerdown');
    await button('Run 10 script ticks').click();await expect(status).toHaveText('Completed 10 script ticks.');
    expect(await states()).toEqual([]);
    await expect(dialog.getByLabel('Script button press')).toHaveText('No button press active.');
    await pointer('pointerup');
    expect(await states()).toEqual([]);
    await pointer('pointermove',96);
    await button('Step script tick').click();await delivered();
    expect(await states()).toEqual([first,peer]);
    await button('Replay retained script history').click();await expect(status).toContainText('Replay matched');
  }
  expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(recovery);
});

for(const route of ['direct','nested fixed-frame','deep fixed-frame'] as const)test(`placed Button scripts follow qualified state entries and primary activation (${route})`,async({page})=>{
  const project=newProject();
  project.width=80;project.height=40;project.duration=4;
  const nestedRoute=route!=='direct',deep=route==='deep fixed-frame';
  const layer=project.layers[0];
  const art:Vector={id:'art',kind:'rectangle',x:0,y:0,width:20,height:20,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};
  const states={up:0,over:1,down:2,hit:3};
  const source='state.visits=(typeof state.visits==="string"?state.visits:"")+timeline.currentFrame; if(input.buttonActivation)state.activated=(typeof state.activated==="number"?state.activated:0)+1;';
  project.symbols=[{id:'button',name:'Button',width:20,height:20,shapes:[art],buttonStates:states,
    timeline:{duration:4,keys:[
      {frame:1,shapes:[{...art,fill:'#00ff00'}]},{frame:2,shapes:[{...art,fill:'#0000ff'}]},{frame:3,shapes:[art]},
    ],frameScripts:[0,1,2].map(frame=>({frame,source})).concat({frame:3,source:'throw new Error("Hit body must stay idle");'})}}];
  const first:Vector={...art,id:'first',kind:'symbol',symbolId:nestedRoute?'panel':'button',instanceName:'Action',
    ...(nestedRoute?{symbolPlayback:{mode:'single',firstFrame:1}}:{})};
  const buttonId=(id:string)=>nestedRoute?id+'/controls/'+(deep?'middle/':'')+'child':id;
  const child:Vector={...art,kind:'symbol',id:'child',symbolId:'button',instanceName:'Child'};
  const placed=deep?{...child,id:'middle',instanceName:'Middle',symbolId:'fixed-middle',
    symbolPlayback:{mode:'single' as const,firstFrame:1}}:child;
  if(deep)project.symbols.push({id:'fixed-middle',name:'Fixed middle',width:20,height:20,shapes:[],
    timeline:{duration:2,keys:[{frame:1,shapes:[child]}]}});
  if(nestedRoute)project.symbols.push({id:'panel',name:'Panel',width:20,height:20,shapes:[],
    timeline:{duration:2,keys:[],layers:[{
      id:'controls',name:'Controls',visible:true,locked:false,keys:[{frame:0,shapes:[]},
        {frame:1,shapes:[placed]}],
    }]},
  });
  const second={...first,id:'second',x:30,instanceName:'Peer'};
  layer.keys=[
    {frame:0,shapes:[first,second]},
    {frame:1,shapes:[{...first,x:4},second]},
    {frame:2,shapes:[second]},
    {frame:3,shapes:[{...first,x:4},second]},
  ];
  project.frameScripts=[0,1,2,3].map(frame=>({frame,source:'if(input.fail)throw new Error("root rejected"); if(typeof input.jump==="number")timeline.gotoAndStop(input.jump);else timeline.stop();'}));
  await page.addInitScript(project=>{if(window===parent)localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null}));},project);
  await page.goto('/');
  await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  const original=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
  await page.getByRole('button',{name:'Control',exact:true}).click();
  await page.getByRole('button',{name:'Preview saved scripts…',exact:true}).click();
  const d=page.getByRole('dialog',{name:'Preview saved scripts',exact:true}),status=d.getByRole('status');
  const button=(name:string)=>d.getByRole('button',{name,exact:true});
  const press=d.getByLabel('Script button press');
  const nested=async()=>JSON.parse((await d.getByLabel('Placed symbol script states').textContent())!);
  const completed=async()=>expect(status).toHaveText('Completed 1 script tick.');
  const seek=async(frame:number)=>{
    await d.getByLabel('Seek target frame').fill(String(frame));
    await button('Seek stopped and step').click();await completed();
  };
  const send=async(data:object)=>{
    await d.getByLabel('Script input JSON').fill(JSON.stringify(data));
    await button('Send input and step').click();
  };
  const pointer=async(type:string,x=10,id=19)=>{
    await d.getByRole('application',{name:'Script pointer target'}).evaluate((host,{type,x,id})=>{
      const img=host.querySelector('img')!,rect=img.getBoundingClientRect();
      host.dispatchEvent(new PointerEvent(type,{pointerId:id,button:0,bubbles:true,
        clientX:rect.left+rect.width*x/img.naturalWidth,clientY:rect.top+rect.height*10/img.naturalHeight}));
    },{type,x,id});
    await button('Deliver next pointer and step').click();await completed();
  };
  const pixel=()=>d.getByAltText('Script preview artwork').evaluate(async node=>{
    const img=node as HTMLImageElement;await img.decode();const context=document.createElement('canvas').getContext('2d')!;
    context.drawImage(img,0,0);return Array.from(context.getImageData(10,10,1,1).data);
  });
  await d.getByLabel('Run placed symbol frame scripts').check();
  await d.getByLabel('Render detached artwork').check();
  await button('Prepare script preview').click();await expect(status).toHaveText('Ready. No scripts have run.');
  const capture=async()=>{
    await d.getByLabel('Capture pointers on artwork').check();
    await d.getByLabel('Include button target for new pointers').check();
  };
  await capture();
  await button('Step script tick').click();await completed();
  const expected=(shapeId:string,frame:number,buttonVisual:string,visits:string,activated?:number)=>({
    layerId:layer.id,shapeId:buttonId(shapeId),symbolId:'button',frame,state:{visits,...(activated===undefined?{}:{activated})},mode:'button',buttonVisual,
  });
  const peer=expected('second',0,'up','0');
  expect(await nested()).toEqual([expected('first',0,'up','0'),peer]);
  const fake={token:JSON.stringify([layer.id+'/0',buttonId('first'),'button']),instanceId:buttonId('first'),symbolId:'button',name:'Button',lifetime:1};
  await send({type:'pointerup',pointerId:19,button:0,buttonTarget:fake,buttonActivation:fake});await completed();
  expect(await nested()).toEqual([expected('first',0,'up','0'),peer]);
  await pointer('pointerdown');
  await expect.poll(pixel).toEqual([0,0,255,255]);
  expect(await nested()).toEqual([expected('first',2,'down','02'),peer]);
  await button('Capture script checkpoint').click();
  await send({fail:true});
  await expect(status).toContainText('root rejected');
  expect(await nested()).toEqual([expected('first',2,'down','02'),peer]);
  await pointer('pointerup',70);
  expect(await nested()).toEqual([expected('first',0,'up','020'),peer]);
  await pointer('pointerdown');
  await pointer('pointerup');
  await expect.poll(pixel).toEqual([0,255,0,255]);
  expect(await nested()).toEqual([expected('first',1,'over','02021',1),peer]);
  await button('Replay retained script history').click();await expect(status).toContainText('Replay matched');
  expect(await nested()).toEqual([expected('first',1,'over','02021',1),peer]);
  await button('Restore script checkpoint').click();await expect(status).toContainText('Checkpoint restored');
  expect(await nested()).toEqual([expected('first',2,'down','02'),peer]);
  await capture();
  await seek(2);
  await expect(press).toContainText('Pressed: Button');
  await expect.poll(pixel).toEqual([0,0,255,255]);
  expect(await nested()).toEqual([expected('first',2,'down','02'),peer]);
  await pointer('pointerup');
  expect(await nested()).toEqual([expected('first',1,'over','021',1),peer]);
  await pointer('pointerdown');
  await send({jump:2});await completed();
  await expect(press).toHaveText('No button press active.');
  await expect.poll(pixel).toEqual([255,255,255,255]);
  expect(await nested()).toEqual([peer]);
  await seek(4);
  await expect.poll(pixel).toEqual([255,0,0,255]);
  expect(await nested()).toEqual([expected('first',0,'up','0'),peer]);
  await pointer('pointerup');
  expect(await nested()).toEqual([expected('first',1,'over','01'),peer]);
  await pointer('pointerdown',10,20);
  await pointer('pointerup',10,20);
  expect(await nested()).toEqual([expected('first',1,'over','0121',1),peer]);
  await button('Replay retained script history').click();await expect(status).toContainText('Replay matched');
  expect(await nested()).toEqual([expected('first',1,'over','0121',1),peer]);
  expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(original);
});

for(const scope of ['direct','Graphic child'] as const)test(`placed Movie script clocks advance while the scene is stopped and restart on reentry (${scope})`,async({page})=>{
  const project=newProject();project.width=55;project.height=25;project.duration=4;
  const layer=project.layers[0];
  const art:Vector={kind:'rectangle',id:'art',x:0,y:0,width:12,height:12,rotation:0,
    fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};
  const first:Vector={...art,kind:'symbol',id:'first',symbolId:'movie',symbolPlayback:{mode:'movie',firstFrame:0}};
  const second:Vector={...first,id:'second',x:20,symbolPlayback:{mode:'movie',firstFrame:1}};
  const body='state.count=(typeof state.count==="number"?state.count:0)+1; state.frame=timeline.currentFrame;';
  project.symbols=[{id:'movie',name:'Movie',width:12,height:12,shapes:[art],
    timeline:{duration:3,keys:[{frame:1,shapes:[{...art,fill:'#00ff00'}]},{frame:2,shapes:[{...art,fill:'#0000ff'}]}],
      frameScripts:[0,1,2].map(frame=>({frame,source:body}))}}];
  const nested=scope==='Graphic child';
  const placements=[first,second].map(movie=>{
    if(!nested)return movie;
    const child={...movie,id:'child',x:0,instanceName:'Child'};
    const symbolId='container-'+movie.id;
    project.symbols!.push({id:symbolId,name:'Container '+movie.id,width:12,height:12,shapes:[],
      timeline:{duration:3,keys:[],layers:[{id:'children',name:'Children',visible:true,locked:false,
        keys:[{frame:0,shapes:[child]},{frame:1,shapes:[]},{frame:2,shapes:[child]}],
      }]}});
    return {...movie,symbolId,instanceName:movie.id,symbolPlayback:undefined};
  });
  const moved=placements.map(movie=>({...movie,x:movie.x+1}));
  layer.keys=nested?[{frame:0,shapes:placements},{frame:1,shapes:moved}]:[
    {frame:0,shapes:[first,second]},
    {frame:1,shapes:[{...first,x:1},{...second,x:21}]},
    {frame:2,shapes:[]},
    {frame:3,shapes:[first,second]},
  ];
  const source='if(input.fail) throw new Error("scene rejected after movies"); if(typeof input.frame==="number")timeline.gotoAndStop(input.frame);else timeline.stop();';
  project.frameScripts=[0,1,2,3].map(frame=>({frame,source}));
  await page.addInitScript(project=>{if(window===window.top)localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null}));},project);
  await page.goto('/');
  await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  const original=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
  await page.getByRole('button',{name:'Control',exact:true}).click();
  await page.getByRole('button',{name:'Preview saved scripts…',exact:true}).click();
  const d=page.getByRole('dialog',{name:'Preview saved scripts',exact:true}),status=d.getByRole('status');
  const button=(name:string)=>d.getByRole('button',{name,exact:true});
  const states=async()=>JSON.parse((await d.getByLabel('Placed symbol script states').textContent())!);
  const pixels=()=>d.getByAltText('Script preview artwork').evaluate(async node=>{
    const img=node as HTMLImageElement;await img.decode();const canvas=document.createElement('canvas');
    canvas.width=img.naturalWidth;canvas.height=img.naturalHeight;
    const ctx=canvas.getContext('2d')!;ctx.drawImage(img,0,0);
    return [5,25].map(x=>Array.from(ctx.getImageData(x,5,1,1).data));
  });
  const step=async()=>{await button('Step script tick').click();await expect(status).toHaveText('Completed 1 script tick.');};
  const send=async(data:object)=>{
    await d.getByLabel('Script input JSON').fill(JSON.stringify(data));
    await button('Send input and step').click();
  };
  const seek=async(frame:number)=>{await send({frame});await expect(status).toHaveText('Completed 1 script tick.');};
  const expected=(shapeId:string,frame:number,count:number)=>({layerId:layer.id,shapeId:nested?shapeId+'/children/child':shapeId,symbolId:'movie',frame,state:{count,frame},mode:'movie'});
  const pair=(a:number,b:number,count:number)=>[expected('first',a,count),expected('second',b,count)];
  const red=[255,0,0,255],green=[0,255,0,255],blue=[0,0,255,255];
  await d.getByLabel('Run placed symbol frame scripts').check();
  await d.getByLabel('Render detached artwork').check();
  await button('Prepare script preview').click();
  await expect(status).toHaveText('Ready. No scripts have run.');
  await step();
  expect(await states()).toEqual(pair(0,1,1));
  await expect.poll(pixels).toEqual([green,blue]);
  await step();
  expect(await states()).toEqual(pair(1,2,2));
  await expect.poll(pixels).toEqual([blue,red]);
  await seek(1);await step();
  expect(await states()).toEqual(pair(0,1,4));
  await button('Capture script checkpoint').click();
  await send({fail:true});
  await expect(status).toContainText('scene rejected after movies');
  expect(await states()).toEqual(pair(0,1,4));
  await seek(2);await step();
  expect(await states()).toEqual([]);
  if(nested)await expect.poll(pixels).toEqual([[255,255,255,255],[255,255,255,255]]);
  await seek(3);await step();
  expect(await states()).toEqual(pair(0,1,1));
  await step();
  expect(await states()).toEqual(pair(1,2,2));
  await button('Replay retained script history').click();
  await expect(status).toContainText('Replay matched');
  await button('Restore script checkpoint').click();
  await expect(status).toContainText('Checkpoint restored');
  expect(await states()).toEqual(pair(0,1,4));
  if(nested){
    const seekFromHost=async(frame:number)=>{
      await d.getByLabel('Seek target frame').fill(String(frame));
      await button('Seek stopped and step').click();
      await expect(status).toHaveText('Completed 1 script tick.');
    };
    await seekFromHost(3);
    expect(await states()).toEqual([]);
    await seekFromHost(4);
    expect(await states()).toEqual(pair(0,1,1));
    await expect.poll(pixels).toEqual([red,green]);
    await step();
    expect(await states()).toEqual(pair(0,1,1));
    await expect.poll(pixels).toEqual([green,blue]);
    await step();
    expect(await states()).toEqual(pair(1,2,2));
    await button('Replay retained script history').click();
    await expect(status).toContainText('Replay matched');
  }
  expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(original);
});
