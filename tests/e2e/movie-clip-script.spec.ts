import { readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { extractWebDownload, readWebDownload, openWebExport } from './web-export-files';
import { audioFadeFixture } from '../audio-fade-preset';
import { openExportSettings, previousHtmlPlayer } from './export-settings';
import { expect, test } from './editor-test';
import { newProject, newLayer, type Vector } from '../../packages/document/src';
import { symbolInstance } from '../../packages/geometry/src/symbols';

for (const mode of ['Test Movie', 'HTML export'] as const)
  test(
    mode + ' dispatches clicks on stopped Movie Clip artwork and displays property writes',
    async ({ page }) => {
      const project = newProject();
      project.background = '#ffffff';
      project.width = 200;
      project.height = 100;
      project.duration = 3;
      const art: Vector = {
        id: 'ink',
        kind: 'ellipse',
        x: 0,
        y: 0,
        width: 40,
        height: 40,
        rotation: 0,
        fill: '#ff0000',
        stroke: '#000000',
        strokeWidth: 0,
        points: [],
      };
      const clip = {
        id: 'actor',
        name: 'Actor',
        width: 40,
        height: 40,
        shapes: [art],
        defaultPlayback: 'movie' as const,
      };
      const graphic = { ...clip, id: 'graphic', name: 'Graphic', defaultPlayback: undefined };
      const wall = { ...clip, id: 'wall', name: 'Wall' };
      const collision = newLayer('Hit shape');
      collision.collisionLayer = true;
      collision.keys[0].shapes = [{ ...art, id: 'hit', x: 0, y: -16, width: 12, height: 12 }];
      project.symbols = [
        { ...clip, timeline: { duration: 1, keys: [], layers: [collision] } },
        graphic,
        wall,
      ];
      project.layers[0].keys[0].shapes = [
        {
          ...symbolInstance(clip, 20, 20),
          instanceName: 'actor',
          instanceTint: { color: '#0000ff', amount: 1 },
        },
        { ...symbolInstance(wall, 65, -30), instanceName: 'wall' },
        { ...symbolInstance(graphic, 150, 60), instanceName: 'decal' },
      ];
      project.frameScripts = [
        {
          frame: 0,
          source: `timeline.stop();
if(stage?.getMovieClip("decal")) throw Error("Graphic received Movie Clip API");
const actor=stage?.getMovieClip("actor");
if(!actor) throw Error("Missing actor");
if(actor.effects.blur || 'tintColor' in actor) throw Error("Unexpected effect");
const wall=stage?.getMovieClip("wall");
if(!wall)throw Error("Missing wall");
const bounds=actor.getBounds();
if(bounds.x!==20||bounds.y!==4||bounds.width!==12||bounds.height!==12||
  actor.hitTestPoint(20,4)||!actor.hitTestPoint(26,10)||actor.hitTestObject(wall))throw Error("Incorrect collision geometry");
let presses=0;
actor.addEventListener("click",event=>{
  const effects=event.target.effects;
  presses++;
  event.target.x=20+Math.min(presses,3)*40;
  if(presses===1){
    if(!actor.hitTestObject(wall)||!actor.hitTestObject())throw Error("Collision after moving");
    effects.remove("tint");
  }
  if(presses===2){
    const tint=effects.add("tint");
    tint.color="#00ff00";
    tint.amount=1;
  }
  if(presses===3){
    effects.remove("tint");
    effects.add("opacity").value=0.5;
  }
  if(presses===4)effects.remove("opacity");
});`,
        },
      ];
      await page.addInitScript((project) => {
        if (window === window.top)
          localStorage.setItem(
            'splash-recovery-v1',
            JSON.stringify({ project, folder: null, manifest: null }),
          );
      }, project);
      await page.goto('/');
      await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
      let canvas = page.locator('canvas');
      if (mode === 'Test Movie') {
        await page.getByRole('button', { name: 'Control', exact: true }).click();
        await page.getByRole('button', { name: 'Test movie', exact: false }).first().click();
        canvas = page
          .frameLocator('iframe[title="Interactive Movie Clip playback"]')
          .locator('canvas');
      } else {
        const settings = await openExportSettings(page);
        await settings.getByLabel('Export format', { exact: true }).selectOption('html');
        await previousHtmlPlayer(page);
        const [file] = await Promise.all([
          page.waitForEvent('download'),
          settings.getByRole('button', { name: 'Export HTML animation…', exact: true }).click(),
        ]);
        await openWebExport(page, await readWebDownload(file));
      }
      await expect(canvas).toHaveAttribute('data-script-artwork', 'ready');
      await expect.poll(() => canvas.getAttribute('data-tick')).not.toBe('0');
      const color = (x: number) =>
        canvas.evaluate(
          (node, x) =>
            Array.from(
              (node as HTMLCanvasElement).getContext('2d')!.getImageData(x, 40, 1, 1).data,
            ).slice(0, 3),
          x,
        );
      const click = async (x: number, y: number) => {
        const r = (await canvas.boundingBox())!;
        await page.mouse.click(r.x + (x * r.width) / 200, r.y + (y * r.height) / 100);
      };
      expect(
        await canvas.evaluate((node) =>
          Array.from(
            (node as HTMLCanvasElement).getContext('2d')!.getImageData(26, 10, 1, 1).data,
          ).slice(0, 3),
        ),
      ).toEqual([255, 255, 255]);
      await click(21, 21);
      await expect.poll(() => color(40)).toEqual([0, 0, 255]);
      await click(40, 40);
      await expect.poll(() => color(80)).toEqual([255, 0, 0]);
      await click(80, 40);
      await expect.poll(() => color(120)).toEqual([0, 255, 0]);
      await click(120, 40);
      await expect
        .poll(async () => (await color(160)).map((channel) => Math.round(channel / 16)))
        .toEqual([16, 8, 8]);
      await click(160, 40);
      await expect.poll(() => color(160)).toEqual([255, 0, 0]);
      await expect(canvas).toHaveAttribute('data-frame', '0');
    },
  );

for (const event of [false, true]) test(event ? 'exported Event audio finishes across a scripted stop' : 'a Movie Clip button resumes the exported soundtrack until the next scripted stop', async ({ page }, testInfo) => {
  const { project, bytes } = audioFadeFixture();
  project.duration = 48;
  if (event) {
    project.audioClips![0].startMode = 'event';
    project.audioClips![0].repeatCount = 6;
  }
  const stopFrame = event ? 5 : 36;
  const clip = { id: 'button', name: 'Start', defaultPlayback: 'movie' as const, width: 80, height: 80,
    shapes: [{ id: 'ink', kind: 'ellipse' as const, x: 0, y: 0, width: 80, height: 80, fill: '#ff0000',
      stroke: '#000000', strokeWidth: 0, rotation: 0, points: [] }] };
  project.symbols = [clip];
  project.layers[0].keys[0].shapes = [{ ...symbolInstance(clip, 0, 0), instanceName: 'btn1' }];
  project.frameScripts = [
    { frame: 0, source: 'timeline.stop(); stage?.getMovieClip("btn1")?.addEventListener("click", () => timeline.play());' },
    { frame: stopFrame, source: 'timeline.stop();' },
  ];
  await page.addInitScript(project => localStorage.setItem('splash-recovery-v1',
    JSON.stringify({ project, folder: null, manifest: null })), project);
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const settings = await openExportSettings(page);
  await settings.getByLabel('Export format').selectOption('html');
  await previousHtmlPlayer(page);
  await expect(settings.getByLabel('HTML audio format', { exact: true })).toHaveValue(event ? 'wav-events' : 'wav');
  await settings.getByLabel('WAV for assets/audio/tone.wav').setInputFiles({
    name: 'tone.wav', mimeType: 'audio/wav', buffer: Buffer.from(bytes),
  });
  const [download] = await Promise.all([page.waitForEvent('download'),
    settings.getByRole('button', { name: 'Export HTML animation…', exact: true }).click()]);
  const entry = await extractWebDownload(download, testInfo.outputPath('export'));
  await page.goto(pathToFileURL(entry).href);
  const canvas = page.locator('canvas');
  const audio = page.locator('audio');
  await expect.poll(() => canvas.getAttribute('data-tick')).toMatch(/^[1-9]/);
  if (!event) await expect(audio).toHaveJSProperty('paused', true);
  const box = (await canvas.boundingBox())!;
  await page.mouse.click(box.x + 40 * box.width / project.width, box.y + 40 * box.height / project.height);
  if (event) {
    const track = await readFile(join(dirname(entry), 'assets/audio/soundtrack.wav'));
    expect(track.subarray(44).some(value => value !== 0)).toBe(false);
    const voice = await readFile(join(dirname(entry), 'assets/audio/event-1.wav'));
    expect(voice.subarray(44).some(value => value !== 0)).toBe(true);
    const stopEvents = page.getByRole('button', {name:'Stop Event sounds'});
    await expect(canvas).toHaveAttribute('data-frame', String(stopFrame));
    await expect(stopEvents).toBeEnabled();
    await expect(stopEvents).toBeDisabled();
    await expect(canvas).toHaveAttribute('data-frame', String(stopFrame));
    return;
  }
  await expect(audio).toHaveJSProperty('paused', false);
  await expect.poll(() => audio.evaluate(a => (a as HTMLAudioElement).currentTime)).toBeGreaterThan(0.1);
  await expect(canvas).toHaveAttribute('data-frame', '36');
  await expect(audio).toHaveJSProperty('paused', true);
  expect(await audio.evaluate(a => (a as HTMLAudioElement).currentTime)).toBeCloseTo(36 / project.fps, 1);
});
