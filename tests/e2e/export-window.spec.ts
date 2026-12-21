import { test, expect, type Download, type Page } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { newLayer, newProject, setAudioClips, validateProject } from '../../packages/document/src';
import { prepareCreateLiveMotionSpans } from '../../packages/animation/src/live-motion';
import { encodePcm16Wav } from '../../packages/audio/src/wav-encode';
import { exportHTML } from '../../packages/export-web/src';
import { symbolInstance } from '../../packages/geometry/src/symbols';
import { encodeEmbeddedFont } from '../../packages/document/src/embedded-font';
import { pathToFileURL } from 'node:url';
import { extractWebDownload, openWebExport, readWebDownload, readWebExport } from './web-export-files';
import { exportHtmlFromShortcut, openHtmlShortcut, previousHtmlPlayer } from './export-settings';
import { audioClippingFixture } from '../audio-reduce-clipping';
import { testMovieEventFixture } from '../test-movie-audio';

for (const mode of ['silent', 'wav', 'events'] as const) test(`published HTML holds a scripted keyframe during ${mode} playback`, async ({ page, browser }) => {
  test.skip(!process.env.SPLASH_TEST_LICENSE, 'Requires the signed export fixture.');
  const project = newProject('Frame stop');
  project.fps = 12;
  project.duration = 12;
  const layer = project.layers[0];
  const shape = { id: 'pose', kind: 'rectangle' as const, x: 0, y: 0, width: 32, height: 32,
    fill: '#ff0000', stroke: '#000000', strokeWidth: 0, rotation: 0, points: [] };
  layer.keys.push({ frame: 3, shapes: [shape] }, { frame: 7, shapes: [{ ...shape, fill: '#0000ff' }] });
  project.frameScripts = [
    { layerId: layer.id, frame: 3, source: '// On entry\ntimeline.stop();' },
    { layerId: layer.id, frame: 7, source: 'timeline.stop()' },
  ];
  const path = 'assets/audio/tone.wav';
  if (mode !== 'silent') {
    project.assets = [{ id: 'tone', path, audio: { name: 'Tone', format: 'pcm16-wav', sampleRate: 48000, channels: 1, frames: 48000 } }];
    setAudioClips(project, [{ id: 'sound', assetId: 'tone', layerId: layer.id, startFrame: 0, offsetSamples: 0, gain: 1, startMode: mode === 'events' ? 'event' : 'stream' }]);
  }
  await page.addInitScript(project => {
    if (window === window.top) localStorage.setItem('splash-recovery-v1', JSON.stringify({project, folder:null, manifest:null}));
  }, project);
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const dialog = await openHtmlShortcut(page);
  if (mode !== 'silent') {
    if (mode === 'events') {
      await dialog.getByLabel('HTML canvas size').selectOption('device');
      await dialog.getByLabel('HTML audio format').selectOption('wav-events');
    }
    await dialog.getByLabel(`WAV for ${path}`, {exact:true}).setInputFiles({name:'tone.wav',mimeType:'audio/wav',
      buffer: Buffer.from(encodePcm16Wav([new Float32Array(48000).fill(.15)],48000))});
  }
  const [download] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', {name:'Export HTML animation…',exact:true}).click()]);
  const viewer = await browser.newPage();
  try {
    await openWebExport(viewer, await readWebDownload(download), true);
    const canvas = viewer.locator('canvas');
    const play = viewer.getByRole('button', {name:'Play animation',exact:true});
    if (mode === 'events') {
      await expect(canvas).toHaveAttribute('data-frame', '0');
      await viewer.setViewportSize({ width: 320, height: 480 });
      await expect.poll(() => canvas.evaluate(node => {
        const stage = node as HTMLCanvasElement;
        return [stage.width, stage.getContext('2d')!.getImageData(0, 0, 1, 1).data[3], stage.dataset.frame];
      })).toEqual([320, 255, '0']);
    }
    if (mode !== 'silent') await play.click();
    for (const frame of [3,7,3]) {
      await expect(canvas).toHaveAttribute('data-frame', String(frame));
      await expect(play).toBeEnabled();
      const pixel = await canvas.evaluate((node, { width, height }) => {
        const stage = node as HTMLCanvasElement;
        return [...stage.getContext('2d')!.getImageData(16 * stage.width / width, 16 * stage.height / height, 1, 1).data];
      }, { width: project.width, height: project.height });
      expect(pixel).toEqual(frame === 3 ? [255,0,0,255] : [0,0,255,255]);
      await viewer.waitForTimeout(230);
      await expect(canvas).toHaveAttribute('data-frame', String(frame));
      await play.click();
    }
  } finally { await viewer.close(); }
});

for (const format of ['wav', 'opus'] as const) test(`exports a playable ${format} directly from the audio export page`, async ({ page }) => {
  test.skip(!process.env.SPLASH_TEST_LICENSE, 'Requires the signed export fixture.');
  const { graphicVideoAudioFixture } = await import('../symbol-timeline-audio');
  const { project, path, bytes } = graphicVideoAudioFixture('Audio mix', 'movie');
  await page.addInitScript(project => {
    if (window === window.top) localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
  }, project);
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('button', { name: 'Export…', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Export', exact: true });
  await dialog.getByLabel('Export format', { exact: true }).selectOption(format);
  const action = dialog.getByRole('button', { name: format === 'wav' ? 'Export WAV audio…' : 'Export Opus audio…', exact: true });
  await expect(action).toBeVisible();
  await expect(action).toBeDisabled();
  await dialog.getByLabel(`WAV for ${path}`, { exact: true }).setInputFiles({
    name: 'tone.wav', mimeType: 'audio/wav', buffer: Buffer.from(bytes),
  });
  const first = format === 'wav' ? 1 : 4, last = format === 'wav' ? project.duration : 9;
  await dialog.getByLabel('Export start frame').fill(String(first));
  await dialog.getByLabel('Export end frame').fill(String(last));
  const [download] = await Promise.all([page.waitForEvent('download'), action.click()]);
  expect(download.suggestedFilename()).toBe(`Audio mix.${format}`);
  await expect(dialog).toHaveCount(0);
  const file = await readFile((await download.path())!);
  const decoded = await page.evaluate(async raw => {
    const ctx = new AudioContext({ sampleRate: 48000 });
    try {
      const sound = await ctx.decodeAudioData(Uint8Array.from(raw).buffer);
      return { frames: sound.length, audible: sound.getChannelData(0).some(value => Math.abs(value) > 0.01) };
    } finally { await ctx.close(); }
  }, [...file]);
  expect(decoded.audible).toBe(true);
  expect(Math.abs(decoded.frames - (Math.round(last * 48000 / project.fps) - Math.round((first - 1) * 48000 / project.fps)))).toBeLessThanOrEqual(1);
});

for (const target of ['desktop images', 'browser without an audio encoder', 'browser without the audio codec'] as const) {
  test(`a project with audio can export silent artwork on ${target}`, async ({ page }) => {
    const license = process.env.SPLASH_TEST_LICENSE;
    test.skip(!license, 'Requires the signed export fixture.');
    const project = newProject('Silent artwork');
    Object.assign(project, { width: 32, height: 32, duration: 2 });
    project.assets = [{ id: 'sound', path: 'assets/audio/sound.wav',
      audio: { name: 'Sound', format: 'pcm16-wav', channels: 1, sampleRate: 48000, frames: 4800 } }];
    setAudioClips(project, [{ id: 'cue', assetId: 'sound', startFrame: 0, offsetSamples: 0, gain: 1 }]);
    await page.addInitScript(({ project, target, license }) => {
      if (window !== window.top) return;
      localStorage.setItem('splash-license-v1', license!);
      localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
      if (target === 'desktop images') {
        Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
          invoke: async (command: string, body: unknown) => {
            if (command === 'read_license') return license;
            if (command === 'save_image_export') {
              Reflect.set(window, 'savedImagePrefix', [...new Uint8Array(body as ArrayBuffer).slice(0, 4)]);
              return true;
            }
            return null;
          } });
      } else if (target === 'browser without an audio encoder') Reflect.set(window, 'AudioEncoder', undefined);
      else AudioEncoder.isConfigSupported = async config => ({ supported: false, config });
    }, { project, target, license });
    await page.goto('/');
    await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
    const cases = target === 'desktop images'
      ? [['png','Export current frame PNG…','89504e47'],['png','Export PNG sequence ZIP…','504b0304'],
         ['png','Export PNG sprite sheet ZIP…','504b0304'],['gif','Export GIF animation…','47494638']]
      : [['still','Export frame…','89504e47'],['webm','Export WebM video…','1a45dfa3'],['ivf','Export IVF video…','444b4946'],['mp4','Export MP4 video…','66747970']];
    for (const [format, command, prefix] of cases) {
      await page.getByRole('button', { name: 'File', exact: true }).click();
      await page.getByRole('button', { name: 'Export…', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Export', exact: true });
      await dialog.getByLabel('Export format').selectOption(format);
      const action = dialog.getByRole('button', { name: command, exact: true });
      await expect(action).toBeEnabled();
      await expect(dialog.getByText(/audio will not be included/i)).toBeVisible();
      await expect(dialog.locator('input[type=file]:visible')).toHaveCount(0);
      if (target === 'browser without the audio codec' && ['mp4', 'webm'].includes(format)) {
        await expect(dialog.getByLabel('Include project audio', { exact: true })).not.toBeChecked();
      }
      const download = target === 'desktop images' ? undefined : page.waitForEvent('download');
      await action.click();
      await expect(dialog).toHaveCount(0);
      const bytes = download ? await readFile((await (await download).path())!)
        : Buffer.from(await page.evaluate(() => Reflect.get(window, 'savedImagePrefix')));
      const offset = format === 'mp4' ? 4 : 0;
      expect(bytes.subarray(offset, offset + 4).toString('hex')).toBe(prefix);
    }
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project.audioClips)).toEqual(project.audioClips);
  });
}

for (const mode of ['standard-event', 'stream-event', 'high-rate-event', 'high-rate-mix'] as const) test(mode === 'standard-event'
  ? 'HTML WAV Event option publishes independent cues for an offline viewer'
  : mode === 'stream-event'
  ? 'HTML WAV Events stay independent of the stereo Stream soundtrack'
  : mode === 'high-rate-event' ? 'HTML Event WAV preserves adjacent 96 kHz envelope points'
    : 'HTML mixed WAV preserves adjacent 96 kHz envelope points', async ({ page }, testInfo) => {
  const token = process.env.SPLASH_TEST_LICENSE;
  test.skip(!token, 'Run with the isolated licensing test fixture.');
  const { project, event } = testMovieEventFixture(undefined, true);
  const stream = mode === 'stream-event';
  const rate = mode === 'standard-event' || stream ? 48000 : 96000, expectedFrames = rate * .8;
  const sourceFrames = rate === 48000 ? 46000 : 92000;
  Object.assign(project.assets[0].audio!, { sampleRate: rate, frames: sourceFrames });
  const hasEvents = mode !== 'high-rate-mix';
  const clip = rate === 48000 ? event : { ...event, offsetSamples: 1, volumeEnvelope: [{ sample: 0, gain: .25 }, { sample: 1, gain: 1 }] };
  const timelineClip = { ...project.audioClips![0] };
  if (stream) {
    const layer = newLayer('Stream');
    layer.keys = [0, 6, 7].map(frame => ({ frame, shapes: [] }));
    project.layers.push(layer);
    Object.assign(timelineClip, { layerId: layer.id, startMode: 'stream',
      leftVolumeEnvelope: [{ sample: 0, gain: 1 }], rightVolumeEnvelope: [{ sample: 0, gain: .5 }] });
  }
  setAudioClips(project, [timelineClip, clip]);
  await page.addInitScript(({ project, token }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-license-v1', token!);
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
  }, { project, token });
  await page.goto('/');
  const splash = page.getByRole('button', { name: 'Open editor', exact: true });
  if (await splash.isVisible()) await splash.click();
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('button', { name: 'Export…', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Export', exact: true });
  await dialog.getByLabel('Export format', { exact: true }).selectOption('html');
  await previousHtmlPlayer(page);
  await dialog.getByLabel('HTML audio format').selectOption(hasEvents ? 'wav-events' : 'wav', { timeout: 4000 });
  await dialog.getByLabel('WAV for assets/audio/tone.wav').setInputFiles({ name: 'tone.wav', mimeType: 'audio/wav',
    buffer: Buffer.from(encodePcm16Wav([new Float32Array(sourceFrames).fill(.5)], rate)) });
  const exportAction = dialog.getByRole('button', { name: 'Export HTML animation…', exact: true });
  await expect(exportAction).toBeEnabled();
  const pending = page.waitForEvent('download', { timeout: 10000 });
  await exportAction.click();
  const download = await pending, files = await readWebDownload(download);
  const main = files.get('assets/audio/soundtrack.wav')!;
  expect(main.length).toBe(44 + expectedFrames * (stream ? 4 : 2));
  expect(main.readUInt32LE(24)).toBe(rate);
  if (stream) {
    expect(main.readUInt16LE(22)).toBe(2);
    const expected = Buffer.alloc(expectedFrames * 4);
    for (let frame = 28800; frame < 33600; frame++) {
      expected.writeInt16LE(8192, frame * 4);
      expected.writeInt16LE(4096, frame * 4 + 2);
    }
    expect(main.subarray(44)).toEqual(expected);
  }
  await writeFile(testInfo.outputPath('published-main.wav'), main);
  if (!hasEvents) {
    const pair = 44 + Math.round(.6 * rate) * 2;
    expect([main.readInt16LE(pair - 2), main.readInt16LE(pair), main.readInt16LE(pair + 2)]).toEqual([0, 10240, 16384]);
    const viewer = await page.context().newPage();
    await openWebExport(viewer, files);
    const play = viewer.getByRole('button', { name: 'Play animation', exact: true });
    await expect(play).toBeEnabled();
    await play.click();
    await expect(viewer.locator('canvas')).toHaveAttribute('data-audio', 'playing');
    const wave = viewer.locator('audio');
    await expect.poll(() => wave.evaluate(audio => (audio as HTMLAudioElement).currentTime > 0)).toBe(true);
    expect(await wave.evaluate(audio => (audio as HTMLAudioElement).duration)).toBeCloseTo(.8, 5);
    await viewer.close();
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project)).toEqual(project);
    return;
  }
  const cue = files.get('assets/audio/event-1.wav')!;
  expect(cue.length).toBe(44 + (sourceFrames - (rate === 48000 ? 0 : 1)) * (stream ? 4 : 2));
  expect(cue.readUInt32LE(24)).toBe(rate);
  if (stream) {
    expect(cue.readUInt16LE(22)).toBe(2);
    expect(cue.subarray(44)).toEqual(Buffer.alloc(sourceFrames * 4, Buffer.from([0, 32])));
  }
  if (rate > 48000) expect([cue.readInt16LE(44), cue.readInt16LE(46)]).toEqual([2048, 8192]);
  await writeFile(testInfo.outputPath('published-event.wav'), cue);
  const local = await extractWebDownload(download, testInfo.outputPath('event folder'));
  const viewer = await page.context().newPage();
  await viewer.addInitScript(rate => {
    const clock = { time: 0, started: [] as { when: number; offset: number; loop: boolean; stopped: boolean }[], closed: 0 };
    Reflect.set(window, 'eventClock', clock);
    window.AudioContext = class {
      state = 'running'; destination = {}; sampleRate: number;
      constructor(options?: AudioContextOptions) { this.sampleRate = options?.sampleRate ?? rate; }
      get currentTime() { return clock.time; }
      async resume() {}
      async close() { this.state = 'closed'; clock.closed++; }
      decodeAudioData(bytes: ArrayBuffer) { return new OfflineAudioContext(1, 1, this.sampleRate).decodeAudioData(bytes); }
      createBuffer(channels: number, length: number, sampleRate: number) { return new AudioBuffer({ numberOfChannels: channels, length, sampleRate }); }
      createBufferSource() {
        let record: (typeof clock.started)[number];
        return { loop: false, connect() {}, disconnect() {},
          start(when: number, offset: number) { record = { when, offset, loop: this.loop, stopped: false }; clock.started.push(record); },
          stop() { if (record) record.stopped = true; } };
      }
    } as unknown as typeof AudioContext;
  }, rate);
  await viewer.goto(pathToFileURL(local).href);
  const canvas = viewer.locator('canvas'), play = viewer.getByRole('button', { name: 'Play animation', exact: true });
  const starts = () => viewer.evaluate(() => Reflect.get(window, 'eventClock').started);
  const time = (value: number) => viewer.evaluate(value => { Reflect.get(window, 'eventClock').time = value; }, value);
  await expect(play).toBeEnabled();
  expect(await starts()).toEqual([]);
  await play.click();
  await expect(viewer.getByRole('button', { name: 'Pause animation', exact: true })).toBeEnabled();
  await time(.5);
  await expect.poll(async () => (await starts()).length).toBe(2);
  expect((await starts())[1]).toMatchObject({ when: .6, offset: 0, loop: false });
  await time(.65);
  await expect(canvas).toHaveAttribute('data-frame', '6');
  await viewer.getByRole('button', { name: 'Pause animation', exact: true }).click();
  await time(.75);
  await expect(canvas).toHaveAttribute('data-frame', '6');
  expect((await starts()).map((source: {stopped:boolean}) => source.stopped)).toEqual([true, false]);
  await play.click();
  await time(1.36);
  await expect.poll(async () => (await starts()).length).toBe(4);
  if (stream) expect((await starts())[2].offset).toBeCloseTo(.65, 10);
  expect((await starts())[3].when).toBeCloseTo(1.5, 10);
  const stopEvents = viewer.getByRole('button', { name: 'Stop Event sounds', exact: true });
  await time(1.52);
  await stopEvents.click();
  expect((await starts()).map((source: {stopped:boolean}) => source.stopped)).toEqual([true, true, false, true]);
  await expect(stopEvents).toBeDisabled();
  await expect(canvas).toHaveAttribute('data-audio', 'playing');
  await time(1.65);
  await expect(canvas).toHaveAttribute('data-frame', '7');
  await viewer.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')));
  expect(await viewer.evaluate(() => Reflect.get(window, 'eventClock').closed)).toBe(1);
  await openWebExport(viewer, files, true);
  await expect(play).toBeEnabled();
  await play.click();
  await expect(viewer.getByRole('button', { name: 'Pause animation', exact: true })).toBeEnabled();
  await time(.5);
  await expect.poll(async () => (await starts()).length).toBe(2);
  await viewer.close();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project)).toEqual(project);
});

test('HTML Opus mixes close 96 kHz edits before converting the exact scene range', async ({ page }, testInfo) => {
  const token = process.env.SPLASH_TEST_LICENSE;
  test.skip(!token, 'Run with the isolated licensing test fixture.');
  const project = newProject(), path = 'assets/audio/tone.wav', rate = 96000, frames = 16000;
  project.fps = 29.97;
  project.duration = 9;
  project.assets = [{ id: 'tone', path, audio: { name: 'Tone', format: 'pcm16-wav', sampleRate: rate, channels: 1, frames } }];
  setAudioClips(project, [{ id: 'cue', assetId: 'tone', startFrame: 2, offsetSamples: 1, gain: 2,
    volumeEnvelope: [{ sample: 0, gain: .25 }, { sample: 1, gain: 1 }] }]);
  await page.addInitScript(({ project, token }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-license-v1', token!);
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
  }, { project, token });
  await page.goto('/');
  const splash = page.getByRole('button', { name: 'Open editor', exact: true });
  if (await splash.isVisible()) await splash.click();
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('button', { name: 'Export…', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Export', exact: true });
  await dialog.getByLabel('Export format').selectOption('html');
  await previousHtmlPlayer(page);
  const codec = dialog.getByLabel('HTML audio format');
  test.skip(await codec.locator('option[value="opus"]').isDisabled(), 'Requires native Opus encoding.');
  await codec.selectOption('opus');
  const guard = dialog.getByRole('checkbox', { name: 'Stop export if the mix clips', exact: true });
  await guard.check();
  const file = dialog.getByLabel(`WAV for ${path}`), publish = dialog.getByRole('button', { name: 'Export HTML animation…', exact: true });
  const select = async (samples: Float32Array) => file.setInputFiles({ name: 'tone.wav', mimeType: 'audio/wav',
    buffer: Buffer.from(encodePcm16Wav([samples], rate)) });
  await select(new Float32Array(frames).fill(.75));
  const downloads: Download[] = [];
  const collect = (download: Download) => downloads.push(download);
  page.on('download', collect);
  await publish.click();
  await expect(dialog.getByRole('alert')).toContainText('channel samples would clip (peak 1.500)');
  expect(downloads).toHaveLength(0);

  const tone = Float32Array.from({ length: frames }, (_, i) => Math.round(.125 * 32768 * Math.cos(2 * Math.PI * 523 * i / rate)) / 32768);
  await select(tone);
  await page.evaluate(() => {
    const NativeEncoder = window.AudioEncoder;
    window.AudioEncoder = class extends NativeEncoder {
      override encode(data: AudioData) {
        const samples = new Float32Array(data.numberOfFrames);
        data.copyTo(samples, { planeIndex: 0, format: 'f32-planar' });
        Reflect.set(window, 'htmlOpus96kInput', Array.from(samples));
        super.encode(data);
      }
    };
  });
  const pending = page.waitForEvent('download', { timeout: 10000 });
  await publish.click();
  const download = await pending;
  expect(downloads).toEqual([download]);
  page.off('download', collect);
  const files = await readWebDownload(download), encoded = files.get('assets/audio/soundtrack.ogg')!;
  const comparison = await page.evaluate(async ({ encoded, tone }) => {
    const context = new OfflineAudioContext(1, 14414, 48000);
    const buffer = context.createBuffer(1, 28829, 96000), samples = buffer.getChannelData(0);
    samples.set(tone.slice(1).map(value => value * 2), 6406);
    samples[6406] *= .25;
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    source.start();
    const reference = (await context.startRendering()).getChannelData(0);
    const input = Reflect.get(window, 'htmlOpus96kInput') as number[];
    const decoded = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(Uint8Array.from(encoded).buffer);
    const samplesOut = decoded.getChannelData(0);
    let error = 0, energy = 0;
    for (let i=0; i<samplesOut.length; i++) {
      error += (samplesOut[i] - reference[i]) ** 2;
      energy += reference[i] ** 2;
    }
    return { frames: decoded.length, rate: decoded.sampleRate, exactInput: input.length === reference.length && input.every((sample, i) => sample === reference[i]),
      relative: Math.sqrt(error / energy) };
  }, { encoded: [...encoded], tone: [...tone] });
  expect(comparison).toMatchObject({ frames: 14414, rate: 48000, exactInput: true });
  expect(comparison.relative).toBeLessThan(.12);
  await writeFile(testInfo.outputPath('high-rate-html.ogg'), encoded);
  const viewer = await page.context().newPage();
  await openWebExport(viewer, files);
  await viewer.getByRole('button', { name: 'Play animation', exact: true }).click();
  await expect(viewer.locator('canvas')).toHaveAttribute('data-audio', 'playing');
  await viewer.close();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project)).toEqual(project);
});

test('single-frame export publishes all seven file formats and keeps supported backgrounds transparent', async ({ page }) => {
  const f = await setup(page, true);
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('button', { name: 'Export single frame…', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Export', exact: true });
  await expect(dialog.getByLabel('Export format')).toHaveValue('still');
  await expect(dialog.getByLabel('Single frame number')).toHaveValue('1');

  for (const format of ['png', 'gif', 'jpg', 'bmp', 'tiff', 'svg', 'eps'] as const) {
    if (!(await dialog.isVisible())) await f.open();
    const transparency = dialog.getByRole('checkbox', { name: 'Transparent background', exact: true });
    await dialog.getByLabel('Single frame number').fill('3');
    await dialog.getByLabel('Single frame file type').selectOption(format);
    const clear = format !== 'jpg' && format !== 'bmp';
    if (clear) await transparency.check();
    else await expect(transparency).toHaveCount(0);
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      dialog.getByRole('button', { name: 'Export frame…', exact: true }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(new RegExp(`-frame-3\\.${format}$`));
    const bytes = await readFile((await download.path())!);
    if (format === 'tiff') {
      expect(bytes.readUInt32LE(0)).toBe(0x002a4949);
      const ifd = bytes.readUInt32LE(4), fields = new Map<number, number>();
      for (let index = 0; index < bytes.readUInt16LE(ifd); index++) {
        const entry = ifd + 2 + index * 12;
        fields.set(bytes.readUInt16LE(entry), bytes.readUInt32LE(entry + 8));
      }
      expect(fields.get(338)).toBe(2);
      expect(bytes[fields.get(273)! + 3]).toBe(0);
    } else if (format === 'eps') {
      expect(bytes.toString()).toContain('%%BoundingBox: 0 0 100 80');
      expect(bytes.toString()).toContain('[1 0 0 1 35 10] concat');
      expect(bytes.toString()).not.toContain('rectfill');
    } else {
      if (format === 'svg') expect(bytes.toString()).toContain('<path');
      const mime = { gif: 'image/gif', png: 'image/png', jpg: 'image/jpeg', bmp: 'image/bmp', svg: 'image/svg+xml' }[format]!;
      const result = await page.evaluate(async ({ encoded, mime }) => {
        const image = new Image();
        image.src = `data:${mime};base64,${encoded}`;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.width;
        canvas.height = image.height;
        const context = canvas.getContext('2d')!;
        context.drawImage(image, 0, 0);
        return {
          size: [image.width, image.height],
          background: context.getImageData(5, 5, 1, 1).data[3],
          foreground: Array.from(context.getImageData(45, 20, 1, 1).data),
        };
      }, { encoded: bytes.toString('base64'), mime });
      expect(result.size).toEqual([100, 80]);
      expect(result.background).toBe(clear ? 0 : 255);
      expect(result.foreground[0]).toBeGreaterThan(245);
      expect(result.foreground[1]).toBeLessThan(10);
    }
  }
  expect(await page.evaluate(() => localStorage.getItem('splash-recovery-v1'))).toBe(f.original);
});

test('desktop single-frame export hands encoded output to its save chooser and can retry cancellation', async ({ page }) => {
  const token = process.env.SPLASH_TEST_LICENSE;
  test.skip(!token, 'Run with the isolated licensing test fixture.');
  await page.addInitScript(license => {
    const output: Record<string, string>[] = [];
    Reflect.set(window, 'stillOutput', output);
    Reflect.set(window, '__TAURI_INTERNALS__', {
      metadata: { currentWindow: { label: 'main' } },
      invoke(command: string, args?: { request: Record<string, string> }) {
        if (command === 'read_license') return Promise.resolve(license);
        if (command === 'project_operation' && args?.request.op === 'export-still') {
          output.push(args.request);
          return Promise.resolve(output.length === 1 ? null : '/export/Untitled-frame-1.png');
        }
        return Promise.resolve(null);
      },
    });
  }, token);
  const f = await setup(page);
  const dialog = await f.open();
  await dialog.getByLabel('Export format').selectOption('still');
  const action = dialog.getByRole('button', { name: 'Export frame…', exact: true });
  await action.click();
  await expect(dialog.getByRole('status')).toHaveText('Single-frame export cancelled.');
  await expect(action).toBeFocused();
  await action.press('Enter');
  await expect(dialog).toHaveCount(0);
  const requests = await page.evaluate(() => Reflect.get(window, 'stillOutput') as Record<string, string>[]);
  expect(requests).toHaveLength(2);
  expect(requests[0]).toEqual(requests[1]);
  expect(requests[1]).toMatchObject({ project: 'Untitled-frame-1.png', path: 'png' });
  expect(Buffer.from(requests[1].content, 'base64').subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
});

test('busy Export keeps its disabled Close button visible during scrolling', async ({ page }) => {
  const license = process.env.SPLASH_TEST_LICENSE;
  test.skip(!license, 'Run with the isolated licensing test fixture.');
  await page.addInitScript(license => {
    Reflect.set(window, '__TAURI_INTERNALS__', {
      metadata: { currentWindow: { label: 'main' } },
      invoke(command: string, args?: { request: { op: string } }) {
        if (command === 'read_license') return Promise.resolve(license);
        if (command === 'project_operation' && args?.request.op === 'export-still')
          return new Promise(resolve => Reflect.set(window, 'finishStillExport', () => resolve(null)));
        return Promise.resolve(null);
      },
    });
  }, license);
  const f = await setup(page);
  const dialog = await f.open();
  await page.setViewportSize({ width: 640, height: 300 });
  await dialog.getByLabel('Export format').selectOption('still');
  await dialog.getByRole('button', { name: 'Export frame…', exact: true }).click();
  await expect.poll(() => page.evaluate(() => typeof Reflect.get(window, 'finishStillExport'))).toBe('function');
  // Since Dec 4 the settings scroll inside the dialog body, above its fixed status footer.
  const body = dialog.locator('.export-layout');
  await expect.poll(() => body.evaluate(element => element.scrollHeight - element.clientHeight)).toBeGreaterThan(0);
  await body.evaluate(element => { element.scrollTop = element.scrollHeight; });
  expect(await body.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  await expect(dialog).toHaveJSProperty('scrollTop', 0);
  expect(await dialog.evaluate(element => {
    const header = element.querySelector('header')!.getBoundingClientRect();
    const body = element.querySelector('.popup-body')!.getBoundingClientRect();
    return Math.abs(header.bottom - body.top);
  })).toBeLessThan(1);
  const close = dialog.getByRole('button', { name: 'Close dialog', exact: true });
  await expect(close).toBeDisabled();
  await expect(close).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByRole('heading', { name: 'Export', exact: true })).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await page.evaluate(() => Reflect.get(window, 'finishStillExport')());
  await expect(close).toBeEnabled();
  await close.click();
  await expect(dialog).toBeHidden();
});

test('HTML shortcuts open settings and the exported canvas follows the selected sizing', async ({ page }) => {
  const f = await setup(page);
  const file = page.getByRole('button', { name: 'File', exact: true });
  const toolbar = page.getByRole('button', { name: 'Export', exact: true });
  const downloads: unknown[] = [];
  page.on('download', download => downloads.push(download));

  const initial = await f.open();
  await initial.getByLabel('Export format').selectOption('png');
  await expect(initial.getByLabel('Export end frame')).toHaveValue('3');
  await initial.getByLabel('Export end frame').fill('2');
  await page.keyboard.press('Escape');

  const fromToolbar = await openHtmlShortcut(page);
  await expect(fromToolbar.getByLabel('Export end frame')).toHaveValue('3');
  await expect(fromToolbar.getByLabel('HTML canvas size')).toHaveValue('fit');
  expect(downloads).toHaveLength(0);
  await page.keyboard.press('Escape');
  await expect(toolbar).toBeFocused();

  for (const [sizing, large, small] of [
    ['fit', { width: 375, height: 300 }, { width: 75, height: 60 }],
    ['shrink', { width: 100, height: 80 }, { width: 75, height: 60 }],
    ['actual', { width: 100, height: 80 }, { width: 100, height: 80 }],
  ] as const) {
    await file.click();
    const dialog = await openHtmlShortcut(page, page.getByRole('button', { name: 'Export HTML animation…', exact: true }));
    await dialog.getByLabel('HTML canvas size').selectOption(sizing);
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      dialog.getByRole('button', {
        name: 'Export HTML animation…',
        exact: true,
      }).click(),
    ]);
    await expect(dialog).toHaveCount(0);
    await expect(file).toBeFocused();
    const viewer = await page.context().newPage();
    await viewer.setViewportSize({ width: 500, height: 300 });
    await openWebExport(viewer, await readWebDownload(download));
    const canvas = viewer.locator('canvas');
    const bounds = () => canvas.evaluate(node => {
      const { width, height } = node.getBoundingClientRect();
      return { width, height };
    });
    await expect.poll(bounds).toEqual(large);
    await viewer.setViewportSize({ width: 80, height: 60 });
    await expect.poll(bounds).toEqual(small);
    await expect(canvas).toHaveAttribute('width', '100');
    await expect(canvas).toHaveAttribute('height', '80');
    await viewer.close();
  }
  expect(downloads).toHaveLength(3);
});

test('HTML export renders at the browser window resolution on high-density screens', async ({ page, browser }) => {
  await setup(page);
  const dialog = await openHtmlShortcut(page);
  const sizing = dialog.getByLabel('HTML canvas size');
  await expect(sizing.locator('option[value="device"]')).toHaveCount(1);
  await sizing.selectOption('device');
  const action = 'Export HTML animation…';
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    dialog.getByRole('button', { name: action, exact: true }).click(),
  ]);
  const viewer = await browser.newPage({ viewport: { width: 500, height: 300 }, deviceScaleFactor: 2 });
  try {
    await openWebExport(viewer, await readWebDownload(download));
    const canvas = viewer.locator('canvas');
    const raster = () => canvas.evaluate(node => {
      const { width, height } = node.getBoundingClientRect();
      const stage = node as HTMLCanvasElement;
      const pixel = stage.getContext('2d')!.getImageData(stage.width / 4, stage.height / 4, 1, 1).data;
      return [width, height, stage.width, stage.height, ...pixel];
    });
    await expect.poll(raster).toEqual([375, 300, 750, 600, 255, 0, 0, 255]);
    // The rectangle starts exactly on output pixel 75. Sampling a stretched
    // project-size bitmap would blend white and red across this edge.
    const edge = await canvas.evaluate(node => Array.from(
      (node as HTMLCanvasElement).getContext('2d')!.getImageData(74, 100, 2, 1).data,
    ));
    expect(edge).toEqual([255, 255, 255, 255, 255, 0, 0, 255]);
    await viewer.setViewportSize({ width: 75, height: 160 });
    await expect.poll(raster).toEqual([75, 60, 150, 120, 255, 0, 0, 255]);
  } finally {
    await viewer.close();
  }
});

test('Web folder download plays locally and over HTTP with separate media', async ({ page }, testInfo) => {
  const token = process.env.SPLASH_TEST_LICENSE;
  test.skip(!token, 'Run with the isolated licensing test fixture.');
  const project = newProject('Folder demo');
  project.width = 64;
  project.height = 48;
  project.duration = 4;
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX9sAAAAASUVORK5CYII=';
  const font = await readFile('node_modules/monaco-editor/esm/vs/base/browser/ui/codicons/codicon/codicon.ttf');
  const audioPath = 'assets/audio/cue.wav';
  const frames = 4800;
  project.assets = [
    { id: 'pixel', path: 'assets/bitmaps/pixel.png', bitmap: { name: 'Pixel', width: 1, height: 1, dataUrl: 'data:image/png;base64,' + png } },
    { id: 'font', path: 'assets/fonts/codicon.json', font: { name: 'codicon.ttf', family: 'Splash Font Folder Icons', bytes: font.length, dataUrl: encodeEmbeddedFont(font) } },
    { id: 'cue', path: audioPath, audio: { name: 'cue.wav', format: 'pcm16-wav', sampleRate: 48000, frames, channels: 1 } },
  ];
  project.audioClips = [{ id: 'cue-clip', assetId: 'cue', startFrame: 0, offsetSamples: 0, gain: 1 }];
  const rect = { id: 'red', kind: 'rectangle' as const, x: 4, y: 4, width: 25, height: 20,
    rotation: 0, fill: '#ff0000', stroke: '#000000', strokeWidth: 0, points: [] };
  project.layers[0].keys[0].shapes = [
    rect,
    { ...rect, id: 'image', x: 34, bitmap: { assetId: 'pixel', x: 0, y: 0, width: 20, height: 20 } },
    { ...rect, id: 'label', kind: 'text', y: 25, text: { content: '\ueabc', font: 'Splash Font Folder Icons', size: 12, align: 'left', bold: false, italic: false } },
  ];
  project.frameScripts = [{ frame: 0, source: 'throw new Error("Guest code must not be packaged");' }];
  validateProject(project);
  await page.addInitScript(({ project, token }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-license-v1', token!);
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
  }, { project, token });
  await page.goto('/');
  const splash = page.getByRole('button', { name: 'Open editor', exact: true });
  const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
  await expect(splash.or(recover).first()).toBeVisible({ timeout: 30000 });
  if (await splash.isVisible()) await splash.click();
  await recover.click();
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('button', { name: 'Export…', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Export', exact: true });
  await dialog.getByLabel('Export format', { exact: true }).selectOption('html');
  await previousHtmlPlayer(page);
  await expect(dialog.getByLabel('HTML output')).toHaveCount(0);
  await dialog.getByLabel('HTML audio format').selectOption('wav');
  await dialog.getByLabel(`WAV for ${audioPath}`).setInputFiles({
    name: 'cue.wav', mimeType: 'audio/wav',
    buffer: Buffer.from(encodePcm16Wav([new Float32Array(frames)], 48000)),
  });
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    dialog.getByRole('button', { name: 'Export HTML animation…', exact: true }).click(),
  ]);
  // Folder names keep spaces since Dec 10 (HTML export folder naming).
  expect(download.suggestedFilename()).toBe('Folder demo-web.zip');
  const files = await readWebDownload(download);
  expect(Array.from(files.keys()).sort()).toEqual([
    'assets/audio/soundtrack.wav', 'assets/fonts/font-1.ttf', 'assets/images/image-1.png',
    'data/animation.js', 'data/local-media.js', 'index.html', 'scripts/player.js',
  ]);
  expect(files.get('assets/images/image-1.png')).toEqual(Buffer.from(png, 'base64'));
  expect(files.get('assets/fonts/font-1.ttf')).toEqual(font);
  expect(files.get('assets/audio/soundtrack.wav')?.toString('utf8', 0, 4)).toBe('RIFF');
  expect(files.get('data/animation.js')?.toString()).not.toMatch(/data:|Guest code/);
  const local = await extractWebDownload(download, testInfo.outputPath('web folder'));
  for (const mode of ['local', 'hosted']) {
    const viewer = await page.context().newPage();
    const requests: string[] = [];
    viewer.on('request', request => requests.push(request.url()));
    if (mode === 'local') await viewer.goto(pathToFileURL(local).href);
    else await openWebExport(viewer, files);
    const play = viewer.getByRole('button', { name: 'Play animation' });
    await expect(play).toBeEnabled();
    await play.click();
    // Opened from disk, the page draws plain images straight from their files (Dec 10), which
    // bars reading the canvas, so read the picture from a screenshot.
    const canvas = viewer.locator('canvas');
    const pixel = async () => {
      const scale = await canvas.evaluate(element => element.getBoundingClientRect().width / (element as HTMLCanvasElement).width);
      const shot = (await canvas.screenshot()).toString('base64');
      return page.evaluate(async ({ shot, scale }) => {
        const image = await createImageBitmap(new Blob([Uint8Array.from(atob(shot), c => c.charCodeAt(0))], { type: 'image/png' }));
        const context = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
        context.drawImage(image, 0, 0);
        return Array.from(context.getImageData(Math.floor(8.5 * scale), Math.floor(8.5 * scale), 1, 1).data);
      }, { shot, scale });
    };
    await expect.poll(pixel).toEqual([255, 0, 0, 255]);
    await expect(viewer.getByRole('alert')).toHaveCount(0);
    expect(requests.some(url => url.endsWith('/data/local-media.js'))).toBe(mode === 'local');
    await viewer.close();
  }
});

test('standalone tween moves shared movie artwork while its local clock keeps running', async ({ page }) => {
  const project = newProject();
  project.width = 150;
  project.height = 50;
  project.duration = 5;
  const red = {
    id: 'art', kind: 'rectangle' as const, x: 0, y: 0, width: 12, height: 12, rotation: 0,
    fill: '#ff0000', stroke: '#000000', strokeWidth: 0, points: [],
  };
  const definition = {
    id: 'clip', name: 'Clip', width: 12, height: 12, shapes: [red],
    timeline: { duration: 2, keys: [{ frame: 1, shapes: [{ ...red, fill: '#0000ff' }] }] },
  };
  project.symbols = [definition];
  const instance = {
    ...symbolInstance(definition, 0, 10),
    symbolPlayback: { mode: 'movie' as const, firstFrame: 1 },
  };
  const layer = project.layers[0];
  layer.keys = [{ frame: 0, shapes: [instance] }, { frame: 4, shapes: [{ ...instance, x: 80 }] }];
  const tween = prepareCreateLiveMotionSpans(project, [{
    layerId: layer.id, span: { id: 'tween', start: 0, end: 4, ease: 'linear', symbolContinuity: 'movies' },
  }]);
  await page.evaluate(() => {
    const queue: FrameRequestCallback[] = [];
    window.requestAnimationFrame = callback => queue.push(callback);
    Reflect.set(window, 'movieFrames', queue);
  });
  await page.setContent(exportHTML(tween));
  await page.waitForFunction(() => Reflect.get(window, 'movieFrames').length > 0);
  for (let frame = 0; frame < 5; frame++) {
    const pixels = await page.evaluate(({ frame, fps }) => {
      const queue = Reflect.get(window, 'movieFrames') as FrameRequestCallback[];
      queue.shift()!(frame ? (frame + 0.01) * 1000 / fps : 0);
      const canvas = document.querySelector('canvas')!;
      return Array.from(canvas.getContext('2d')!.getImageData(5 + frame * 20, 15, 1, 1).data);
    }, { frame, fps: project.fps });
    expect(pixels).toEqual(frame % 2 ? [255, 0, 0, 255] : [0, 0, 255, 255]);
  }
});

for (const { mix, layout } of [
  { mix: 'mono', layout: 'preserve' },
  { mix: 'stereo', layout: 'preserve' },
  { mix: 'panned mono', layout: 'preserve' },
  { mix: 'stereo', layout: 'mono' },
  { mix: 'mono', layout: 'stereo' },
] as const)
test(`HTML export embeds the selected ${mix} soundtrack format and follows the audio clock${layout === 'preserve' ? '' : ` with forced ${layout}`}`, async ({ page }) => {
  const token = process.env.SPLASH_TEST_LICENSE;
  test.skip(!token, 'Run with the isolated licensing test fixture.');
  const project = newProject();
  const inputChannels = mix === 'stereo' ? 2 : 1;
  const authoredChannels = mix === 'mono' ? 1 : 2;
  const channels = layout === 'mono' ? 1 : layout === 'stereo' ? 2 : authoredChannels;
  project.width = 64;
  project.height = 48;
  project.duration = 12;
  project.fps = 10;
  const red = { id: 'art', kind: 'rectangle' as const, x: 8, y: 8, width: 32, height: 30,
    rotation: 0, fill: '#ff0000', stroke: '#000000', strokeWidth: 0, points: [] };
  project.layers[0].keys = [{ frame: 0, shapes: [red] }, { frame: 3, shapes: [{ ...red, fill: '#00ff00' }] }];
  project.frameScripts = [{ frame: 3, source: 'globalThis.unexpectedFrameScript = true' }];
  const rate = 48000, frames = rate / 2, path = 'assets/audio/voice.wav';
  project.assets = [{ id: 'voice', path, audio: { name: 'voice.wav', format: 'pcm16-wav', sampleRate: rate, frames, channels: inputChannels } }];
  project.audioClips = [
    { id: 'cue', assetId: 'voice', startFrame: 2, offsetSamples: 4800, endSamples: 19200, gain: .5, fadeInSamples: 2400, fadeOutSamples: 4800 },
    { id: 'overlap', assetId: 'voice', startFrame: 4, offsetSamples: 9600, endSamples: 14400, gain: .25, fadeInSamples: 1200, fadeOutSamples: 1200 },
  ];
  if (authoredChannels === 2) for (const clip of project.audioClips) clip.layerId = project.layers[0].id;
  if (authoredChannels === 2) project.audioClips.push({...project.audioClips[0],id:'muted',gain:16,muted:true});
  if (authoredChannels === 2) project.audioClips[0].repeatCount=2;
  if (authoredChannels === 2) project.audioClips[0].volumeEnvelope=[{sample:0,gain:.25},{sample:7200,gain:1}];
  if (mix === 'stereo') {project.audioClips[0].balance=-.5;project.audioClips[1].balance=.5;}
  if (mix === 'panned mono') project.audioClips[0].balanceEnvelope = [{ sample: 0, balance: -1 }, { sample: 7200, balance: 1 }];
  const wav = Buffer.from(encodePcm16Wav(Array.from({ length: inputChannels }, (_, channel) =>
    Float32Array.from({ length: frames }, (_, i) =>
      (channel ? 0.35 : 0.45) * Math.sin(2 * Math.PI * (channel ? 733 : 440) * i / rate))), rate));
  await page.addInitScript(({ project, token }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-license-v1', token!);
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
  }, { project, token });
  await page.goto('/');
  const splash = page.getByRole('button', { name: 'Open editor', exact: true });
  const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
  await expect(splash.or(recover).first()).toBeVisible();
  if (await splash.isVisible()) await splash.click();
  await recover.click();
  const original = await page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
  await page.evaluate(() => {
    const Native = AudioEncoder;
    const bitrates: number[] = [];
    Reflect.set(window, 'htmlOpusBitrates', bitrates);
    globalThis.AudioEncoder = class extends Native {
      override configure(config: AudioEncoderConfig) {
        if (config.codec === 'opus') bitrates.push(config.bitrate!);
        super.configure(config);
      }
    };
  });
  const lengths = new Map<string, number>();
  for (const format of ['none', 'wav', 'opus']) {
    await page.getByRole('button', { name: 'File', exact: true }).click();
    await page.getByRole('button', { name: 'Export…', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Export', exact: true });
    await dialog.getByLabel('Export format', { exact: true }).selectOption('html');
    await previousHtmlPlayer(page);
    const codec = dialog.getByLabel('HTML audio format');
    await expect(codec).toHaveValue('wav');
    if (format !== 'wav') await codec.selectOption(format);
    const outputChannels = dialog.getByLabel('HTML audio channels', { exact: true });
    if (format === 'none') await expect(outputChannels).toHaveCount(0);
    else {
      await expect(outputChannels).toHaveValue('preserve');
      await outputChannels.selectOption(layout);
    }
    const bitrate = dialog.getByLabel('HTML Opus target bitrate', { exact: true });
    const customBitrate = mix === 'stereo' && layout === 'preserve';
    const target = customBitrate ? 256000 : 128000;
    if (format === 'opus') {
      await expect(bitrate).toHaveValue('128000');
      await bitrate.selectOption(String(target));
    } else {
      await expect(bitrate).toHaveCount(0);
    }
    const save = dialog.getByRole('button', { name: 'Export HTML animation…', exact: true });
    if (format !== 'none') {
      await dialog.getByRole('checkbox', { name: 'Stop export if the mix clips', exact: true }).check();
      await expect(save).toBeDisabled();
      const input = dialog.getByLabel(`WAV for ${path}`);
      if (format === 'wav') {
        await input.setInputFiles({ name: 'voice.wav', mimeType: 'audio/wav', buffer: Buffer.alloc(48) });
        await save.click();
        await expect(dialog.getByRole('alert')).toContainText(/WAV|RIFF/i);
      }
      await input.setInputFiles({ name: 'voice.wav', mimeType: 'audio/wav', buffer: wav });
      if (format === 'wav') {
        await page.evaluate(() => {
          const normal = File.prototype.arrayBuffer;
          File.prototype.arrayBuffer = function () {
            if (this.name !== 'voice.wav') return normal.call(this);
            File.prototype.arrayBuffer = normal;
            return new Promise<ArrayBuffer>(resolve => Object.assign(window, {
              resumeTestAudioRead: () => { void normal.call(this).then(resolve); },
            }));
          };
        });
        await save.click();
        await expect.poll(() => page.evaluate(() => typeof Reflect.get(window, 'resumeTestAudioRead'))).toBe('function');
        await dialog.getByRole('button', { name: 'Cancel web folder export' }).click();
        await expect(save).toBeEnabled();
        await page.evaluate(() => Reflect.get(window, 'resumeTestAudioRead')());
        await expect(dialog).toBeVisible();
      }
    }
    if (format === 'opus' && customBitrate) {
      await page.evaluate(() => {
        const native = AudioEncoder.isConfigSupported;
        AudioEncoder.isConfigSupported = async config => {
          AudioEncoder.isConfigSupported = native;
          return native.call(AudioEncoder, { ...config, bitrate: 128000 });
        };
      });
      const downloads: Download[] = [];
      const track = (download: Download) => downloads.push(download);
      page.on('download', track);
      await save.click();
      await expect(dialog.getByRole('alert')).toContainText('Requested Opus configuration is unsupported.');
      await expect(bitrate).toHaveValue(String(target));
      expect(downloads).toHaveLength(0);
      page.off('download', track);
    }
    const [download] = await Promise.all([page.waitForEvent('download'), save.click()]);
    if (format === 'opus')
      expect(await page.evaluate(() => Reflect.get(window, 'htmlOpusBitrates'))).toEqual([target]);
    const files = await readWebDownload(download);
    const html = files.get('index.html')!.toString();
    expect(files.get('data/animation.js')!.toString()).not.toContain('unexpectedFrameScript');
    if (format === 'none') {
      expect(html).not.toContain('<audio ');
      continue;
    }
    expect(html).toContain(`assets/audio/soundtrack.${format === 'opus' ? 'ogg' : 'wav'}`);
    const viewer = await page.context().newPage();
    await openWebExport(viewer, files);
    const play = viewer.getByRole('button', { name: 'Play animation' });
    await expect(play).toBeEnabled();
    const decoded = await viewer.locator('audio').evaluate(async (media: HTMLAudioElement, { sourceBytes, clips }) => {
      const audio = new OfflineAudioContext(1, 1, 48000);
      const bytes = await (await fetch(media.src)).arrayBuffer();
      const buffer = await audio.decodeAudioData(bytes.slice(0));
      const sourceBuffer = await audio.decodeAudioData(new Uint8Array(sourceBytes).buffer);
      const metrics = Array.from({ length: buffer.numberOfChannels }, (_, channel) => {
      const samples = buffer.getChannelData(channel);
      const sourceLeft = sourceBuffer.getChannelData(0);
      const sourceRight = sourceBuffer.getChannelData(sourceBuffer.numberOfChannels - 1);
      let maxError=0,squaredError=0,energy=0;
      for(let i=0;i<samples.length;i++){
        let expected=0;
        for(const clip of clips){
          if(clip.muted)continue;
          const elapsed=i-clip.startFrame*4800,end=clip.endSamples!,span=end-clip.offsetSamples;
          if(elapsed<0||elapsed>=span*(clip.repeatCount??1))continue;
          const age=elapsed%span,index=age+clip.offsetSamples;
          const balance=clip.balanceEnvelope?Math.min(1,-1+2*age/7200):clip.balance??0;
          const left = sourceLeft[index] * (balance > 0 ? 1 - balance : 1);
          const right = sourceRight[index] * (balance < 0 ? 1 + balance : 1);
          const value = buffer.numberOfChannels === 1 ? (left + right) / 2 : channel === 0 ? left : right;
          expected+=value*(clip.volumeEnvelope?Math.min(1,.25+.75*age/7200):1)*clip.gain*Math.min(1,age/(clip.fadeInSamples!-1))*Math.min(1,(end-index-1)/(clip.fadeOutSamples!-1));
        }
        maxError=Math.max(maxError,Math.abs(samples[i]-expected));
        squaredError+=(samples[i]-expected)**2;energy+=expected**2;
      }
      const peak = (lo: number, hi: number) => samples.subarray(lo, hi).reduce((n, v) => Math.max(n, Math.abs(v)), 0);
      return { silence: peak(0, 4800), tone: peak(12000, 24000), tail:peak(40800,samples.length),maxError,relativeError:Math.sqrt(squaredError/energy) };
      });
      return { bytes: bytes.byteLength, frames: buffer.length, channels: buffer.numberOfChannels, metrics, duration: media.duration };
    }, {sourceBytes:Array.from(wav),clips:project.audioClips});
    lengths.set(format, decoded.bytes);
    expect(decoded.frames).toBe(57600);
    expect(Math.abs(decoded.duration - 1.2)).toBeLessThanOrEqual(format === 'opus' ? 0.02 : 1 / rate);
    expect(decoded.channels).toBe(channels);
    for (const metric of decoded.metrics) {
      expect(metric.silence).toBeLessThan(0.005);
      expect(metric.tone).toBeGreaterThan(mix === 'mono' ? 0.1 : 0.05);
      expect(metric.tail).toBeLessThan(0.003);
      expect(metric.maxError).toBeLessThan(format==='wav'?0.00004:0.05);
      expect(metric.relativeError).toBeLessThan(0.12);
    }
    const canvas = viewer.locator('canvas');
    await expect(canvas).toHaveAttribute('data-frame', '0');
    await play.click();
    await expect(canvas).toHaveAttribute('data-frame', /^[4-9]$/);
    await viewer.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
    await expect(canvas).toHaveAttribute('data-audio', 'paused');
    const pose = await viewer.locator('canvas').evaluate((stage: HTMLCanvasElement) => ({
      frame: Number(stage.dataset.frame),
      time: document.querySelector('audio')!.currentTime,
      pixel: Array.from(stage.getContext('2d')!.getImageData(10, 10, 1, 1).data),
    }));
    expect(Math.abs(pose.frame - Math.floor(pose.time * 10))).toBeLessThanOrEqual(1);
    expect(pose.pixel).toEqual([0, 255, 0, 255]);
    await viewer.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
    await expect(play).toBeEnabled();
    const media = viewer.locator('audio');
    expect(await media.evaluate((audio: HTMLAudioElement) => audio.currentTime)).toBe(pose.time);
    await play.click();
    await expect(canvas).toHaveAttribute('data-audio', 'playing');
    await expect.poll(() => media.evaluate((audio: HTMLAudioElement) => audio.currentTime)).toBeGreaterThan(pose.time);
    await viewer.getByRole('button', { name: 'Pause animation', exact: true }).click();
    await expect(canvas).toHaveAttribute('data-audio', 'paused');
    await viewer.close();
  }
  expect(lengths.get('opus')!).toBeLessThan(lengths.get('wav')! / 2);
  expect(await page.evaluate(() => localStorage.getItem('splash-recovery-v1'))).toBe(original);
});

test('HTML clipping protection stops WAV and Opus before publishing and allows retry', async ({ page }) => {
  const token = process.env.SPLASH_TEST_LICENSE;
  test.skip(!token, 'Run with the isolated licensing test fixture.');
  const { project, bytes } = audioClippingFixture();
  await page.addInitScript(({ project, token }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-license-v1', token!);
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
  }, { project, token });
  await page.goto('/');
  const splash = page.getByRole('button', { name: 'Open editor', exact: true });
  const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
  await expect(splash.or(recover).first()).toBeVisible();
  if (await splash.isVisible()) await splash.click();
  await recover.click();
  const recovery = () => page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
  const original = await recovery();
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('button', { name: 'Export…', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Export', exact: true });
  await dialog.getByLabel('Export format', { exact: true }).selectOption('html');
  await previousHtmlPlayer(page);
  const format = dialog.getByLabel('HTML audio format', { exact: true });
  const guard = dialog.getByRole('checkbox', { name: 'Stop export if the mix clips', exact: true });
  const normal = dialog.getByRole('button', { name: 'Export HTML animation…', exact: true });
  await expect(format).toHaveValue('wav');
  await format.selectOption('none');
  await expect(guard).toHaveCount(0);
  await format.selectOption('wav');
  await expect(guard).toBeVisible();
  await expect(guard).not.toBeChecked();
  await guard.check();
  await dialog.getByLabel(`WAV for ${project.assets[0].path}`).setInputFiles({
    name: 'tone.wav', mimeType: 'audio/wav', buffer: Buffer.from(bytes),
  });
  const rejectedDownloads: Download[] = [];
  const track = (download: Download) => rejectedDownloads.push(download);
  page.on('download', track);
  await normal.click();
  await expect(dialog.getByRole('alert')).toContainText('24000 channel samples would clip (peak 1.125)');
  await format.selectOption('opus');
  await expect(guard).toBeChecked();
  await normal.click();
  await expect(dialog.getByRole('alert')).toContainText('24000 channel samples would clip (peak 1.125)');
  await expect(guard).toBeEnabled();
  expect(rejectedDownloads).toHaveLength(0);
  page.off('download', track);
  expect(await recovery()).toBe(original);

  await format.selectOption('wav');
  await guard.uncheck();
  const [download] = await Promise.all([page.waitForEvent('download'), normal.click()]);
  const files = await readWebDownload(download);
  const wav = files.get('assets/audio/soundtrack.wav')!;
  expect(wav.readUInt32LE(24)).toBe(48000);
  expect(wav.readUInt32LE(40)).toBe(48000 * 2);
  expect([5999, 6000, 17999, 18000, 29999, 30000].map(sample => wav.readInt16LE(44 + sample * 2)))
    .toEqual([0, 32767, 32767, 32767, 32767, 0]);
  expect(await recovery()).toBe(original);
});

async function setup(page: Page, live = false) {
  const p = newProject();
  p.width = 100;
  p.height = 80;
  p.duration = 3;
  p.fps = 10;
  p.layers[0].keys[0].shapes = [
    {
      id: 'red',
      kind: 'rectangle',
      x: 10,
      y: 10,
      width: 30,
      height: 20,
      rotation: 0,
      fill: '#ff0000',
      stroke: '#000000',
      strokeWidth: 0,
      points: [],
    },
  ];
  if (live) {
    p.duration = 6;
    p.layers[0].keys.push({ frame: 4, shapes: [{ ...p.layers[0].keys[0].shapes[0], x: 60 }] });
    p.layers = prepareCreateLiveMotionSpans(p, [
      { layerId: p.layers[0].id, span: { id: 'move', start: 0, end: 4, ease: 'linear' } },
    ]).layers;
    p.frameScripts = [{ frame: 2, source: 'globalThis.unexpectedFrameScript = true' }];
  }
  await page.addInitScript(
    (p) =>
      localStorage.setItem(
        'splash-recovery-v1',
        JSON.stringify({ project: p, folder: null, manifest: null }),
      ),
    p,
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const original = await page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
  const open = async () => {
    await page.getByRole('button', { name: 'File', exact: true }).click();
    await page.getByRole('button', { name: 'Export…', exact: true }).click();
    return page.getByRole('dialog', { name: 'Export', exact: true });
  };
  return { p, original, open };
}

test('Export keeps keyboard focus inside and returns it to the invoking command', async ({ page }) => {
  const license = process.env.SPLASH_TEST_LICENSE;
  test.skip(!license, 'Run with the isolated licensing test fixture.');
  await page.addInitScript(token => {
    if (window === window.top) localStorage.setItem('splash-license-v1', token!);
  }, license);
  const f = await setup(page);
  const file = page.getByRole('button', { name: 'File', exact: true });
  const exportCommand = page.getByRole('button', { name: 'Export…', exact: true });
  await page.getByLabel('Drawing stage', { exact: true }).focus();
  await page.keyboard.press('F10');
  const open = async () => {
    await expect(file).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(exportCommand).toBeVisible();
    const enabledCommands = await page.locator('#application-menu-File button:enabled').count();
    for (let i = 0; i < enabledCommands; i++) {
      if (await exportCommand.evaluate(element => element === document.activeElement)) break;
      await page.keyboard.press('ArrowDown');
    }
    await expect(exportCommand).toBeFocused();
    await page.keyboard.press('Enter');
  };
  await open();
  const dialog = page.getByRole('dialog', { name: 'Export', exact: true });
  const format = dialog.getByLabel('Export format', { exact: true });
  const close = dialog.getByRole('button', { name: 'Close dialog', exact: true });
  await expect(format).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(close).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(dialog.getByRole('button', { name: 'Close export', exact: true })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();

  await format.selectOption('ffmpeg');
  const bundle = dialog.getByRole('button', { name: 'Export FFmpeg input bundle…', exact: true });
  await bundle.press('Enter');
  const details = page.getByRole('dialog', { name: 'Export FFmpeg input bundle', exact: true });
  await expect(details).toBeVisible();
  await expect(dialog).toHaveCount(0);
  const closeBundle = details.getByRole('button', { name: 'Close FFmpeg bundle', exact: true });
  const exportBundle = details.getByRole('button', { name: 'Export FFmpeg input ZIP', exact: true });
  await expect(closeBundle).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(exportBundle).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(closeBundle).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(exportBundle).toBeFocused();
  const [zip] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Enter')]);
  expect((await readFile((await zip.path())!)).readUInt32LE(0)).toBe(0x04034b50);
  await expect(exportBundle).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(bundle).toBeFocused();
  await expect(format).toHaveValue('ffmpeg');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(file).toBeFocused();
  await open();
  await expect(format).toBeFocused();
  await format.selectOption('html');
  await previousHtmlPlayer(page);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    dialog.getByRole('button', { name: 'Export HTML animation…', exact: true }).press('Enter'),
  ]);
  expect(await download.failure()).toBeNull();
  await expect(dialog).toHaveCount(0);
  await expect(file).toBeFocused();
  expect(await page.evaluate(() => localStorage.getItem('splash-recovery-v1'))).toBe(f.original);
});

test('desktop HTML chooser cancellation keeps keyboard focus and permits an exact retry', async ({ page }) => {
  const token = process.env.SPLASH_TEST_LICENSE;
  test.skip(!token, 'Run with the isolated licensing test fixture.');
  await page.addInitScript((license) => {
    const exports: { project: string; files: { path: string; text: string }[] }[] = [];
    const pending: ((path: string | null) => void)[] = [];
    Object.assign(window, { htmlExports: exports, completeHtmlExport: (path: string | null) => pending.shift()?.(path) });
    Reflect.set(window, '__TAURI_INTERNALS__', {
      metadata: { currentWindow: { label: 'main' } },
      invoke: (command: string, args?: { request: { op: string; project: string; files: typeof exports[number]['files'] } }) => {
        if (command === 'read_license') return Promise.resolve(license);
        if (command !== 'project_operation' || args?.request.op !== 'export-web-folder') return Promise.resolve(null);
        const { project, files } = args.request;
        exports.push({ project, files });
        return new Promise<string | null>(resolve => pending.push(resolve));
      },
    });
  }, token);
  const f = await setup(page, true);
  const file = page.getByRole('button', { name: 'File', exact: true });
  const action = (scope: Page | ReturnType<Page['getByRole']>) =>
    scope.getByRole('button', { name: 'Export HTML animation…', exact: true });
  const requests = () => page.evaluate(() => Reflect.get(window, 'htmlExports') as { project: string; files: { path: string; text: string }[] }[]);
  const complete = (path: string | null) => page.evaluate(path => Reflect.get(window, 'completeHtmlExport')(path), path);
  await expect(page.getByRole('button', { name: 'Export', exact: true })).toBeEnabled();
  await page.getByLabel('Drawing stage', { exact: true }).focus();
  await page.keyboard.press('F10');
  async function quickExport() {
    await expect(file).toBeFocused();
    await page.keyboard.press('ArrowDown');
    // Down past the commands above the HTML export, however many the File menu has.
    for (let i = 0; i < 16 && !await action(page).evaluate(element => element === document.activeElement); i++) await page.keyboard.press('ArrowDown');
    await expect(action(page)).toBeFocused();
    await page.keyboard.press('Enter');
    const settings = page.getByRole('dialog', { name: 'Export', exact: true });
    await expect(settings.getByLabel('Export format')).toHaveValue('html');
    // The web folder chooser tested here belongs to the previous player; the Splash player is the default.
    await previousHtmlPlayer(page);
    return settings;
  }
  const quick = await quickExport();
  expect(await requests()).toHaveLength(0);
  await action(quick).press('Enter');
  await expect.poll(async () => (await requests()).length).toBe(1);
  await complete(null);
  await expect(action(quick)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(file).toBeFocused();
  await action(await quickExport()).press('Enter');
  await expect.poll(async () => (await requests()).length).toBe(2);
  await complete('/export/Untitled-web');
  await expect(page.locator('.status-message')).toContainText('Exported web folder');
  await expect(file).toBeFocused();

  const dialog = await f.open();
  await dialog.getByLabel('Export format').selectOption('html');
  await previousHtmlPlayer(page);
  await action(dialog).press('Enter');
  await expect.poll(async () => (await requests()).length).toBe(3);
  await complete(null);
  await expect(action(dialog)).toBeFocused();
  await expect(dialog.getByLabel('Export format')).toHaveValue('html');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await requests()).length).toBe(4);
  await complete('/export/Untitled-web');
  await expect(dialog).toHaveCount(0);
  await expect(file).toBeFocused();

  const [first, ...retries] = await requests();
  expect(first.project).toBe('Untitled-web');
  const data = first.files.find(file => file.path === 'data/animation.js')?.text;
  expect(data).toContain('#ff0000');
  expect(data).not.toContain('unexpectedFrameScript');
  for (const request of retries) expect(request).toEqual(first);
  expect(await page.evaluate(() => localStorage.getItem('splash-recovery-v1'))).toBe(f.original);
});

for (const entry of ['shortcut', 'dialog'] as const) {
  test(`live tween plays in HTML downloaded from the ${entry}`, async ({ page, context }) => {
    const f = await setup(page, true);
    const dialog = entry === 'dialog' ? await f.open() : await openHtmlShortcut(page);
    await dialog.getByLabel('Export format', { exact: true }).selectOption('html');
    await previousHtmlPlayer(page);
    const downloading = page.waitForEvent('download');
    await dialog.getByRole('button', { name: 'Export HTML animation…', exact: true }).click();
    const files = await readWebDownload(await downloading);
    expect(await page.evaluate(() => localStorage.getItem('splash-recovery-v1'))).toBe(f.original);

    const player = await context.newPage();
    const errors: string[] = [];
    player.on('pageerror', cause => errors.push(String(cause)));
    await player.addInitScript(() => {
      const frames: FrameRequestCallback[] = [];
      window.requestAnimationFrame = callback => frames.push(callback);
      Object.assign(window, { exportFrames: frames });
    });
    await openWebExport(player, files, true);
    await player.waitForFunction(() =>
      (window as unknown as {exportFrames: FrameRequestCallback[]}).exportFrames.length > 0);
    const pixel = (ms: number, x: number) => player.evaluate(({ ms, x }) => {
      const host = window as unknown as {exportFrames: FrameRequestCallback[]; unexpectedFrameScript?: boolean};
      host.exportFrames.shift()!(ms);
      return {
        rgba: Array.from(document.querySelector('canvas')!.getContext('2d')!.getImageData(x, 15, 1, 1).data),
        scriptRan: host.unexpectedFrameScript ?? false,
      };
    }, { ms, x });
    expect(await pixel(0, 15)).toEqual({ rgba: [255, 0, 0, 255], scriptRan: false });
    expect(await pixel(200, 50)).toEqual({ rgba: [255, 0, 0, 255], scriptRan: false });
    expect(await pixel(400, 70)).toEqual({ rgba: [255, 0, 0, 255], scriptRan: false });
    expect(await pixel(600, 15)).toEqual({ rgba: [255, 0, 0, 255], scriptRan: false });
    expect(errors).toEqual([]);
  });
}

test('HTML data options choose coordinate precision and whether repeated artwork is stored once', async ({ page, context }) => {
  await setup(page, true);
  const exported = async (precision: string, share: boolean) => {
    const dialog = await openHtmlShortcut(page);
    await expect(dialog.getByLabel('HTML coordinate precision')).toHaveValue('3');
    await expect(dialog.getByLabel('Store repeated artwork once')).toBeChecked();
    await dialog.getByLabel('HTML coordinate precision').selectOption(precision);
    await dialog.getByLabel('Store repeated artwork once').setChecked(share);
    const downloading = page.waitForEvent('download');
    await dialog.getByRole('button', { name: 'Export HTML animation…', exact: true }).click();
    return readWebDownload(await downloading);
  };
  const shared = String((await exported('3', true)).get('data/animation.js'));
  expect(shared).toContain('"$ref"');
  const files = await exported('exact', false);
  const full = String(files.get('data/animation.js'));
  expect(full).not.toContain('"$ref"');
  expect(full.length).toBeGreaterThan(shared.length);

  // The unshared export plays its tween too.
  const player = await context.newPage();
  const errors: string[] = [];
  player.on('pageerror', cause => errors.push(String(cause)));
  await player.addInitScript(() => {
    const frames: FrameRequestCallback[] = [];
    window.requestAnimationFrame = callback => frames.push(callback);
    Object.assign(window, { exportFrames: frames });
  });
  await openWebExport(player, files, true);
  await player.waitForFunction(() =>
    (window as unknown as {exportFrames: FrameRequestCallback[]}).exportFrames.length > 0);
  const pixel = (ms: number, x: number) => player.evaluate(({ ms, x }) => {
    (window as unknown as {exportFrames: FrameRequestCallback[]}).exportFrames.shift()!(ms);
    return Array.from(document.querySelector('canvas')!.getContext('2d')!.getImageData(x, 15, 1, 1).data);
  }, { ms, x });
  expect(await pixel(0, 15)).toEqual([255, 0, 0, 255]);
  expect(await pixel(200, 50)).toEqual([255, 0, 0, 255]);
  expect(errors).toEqual([]);
});

test('File is compact and Export groups every existing format with retained settings and no document changes', async ({
  page,
}) => {
  const f = await setup(page);
  // The compact header must leave all menus and the shortcut usable at the
  // smallest supported app width, without consuming a separate branding row.
  for (const width of [960, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    const nav = page.getByRole('navigation', { name: 'Application menu', exact: true });
    const bar = (await nav.boundingBox())!;
    const brand = (await nav
      .getByRole('img', { name: 'Splash Animator', exact: true })
      .boundingBox())!;
    const file = (await nav.getByRole('button', { name: 'File', exact: true }).boundingBox())!;
    const help = (await nav.getByRole('button', { name: 'Help', exact: true }).boundingBox())!;
    const shortcut = nav.getByRole('button', { name: 'Export', exact: true });
    const publish = (await shortcut.boundingBox())!;
    expect(bar.y).toBe(0);
    expect(bar.height).toBe(30);
    expect(brand.x + brand.width).toBeLessThanOrEqual(file.x);
    expect(brand.height).toBeLessThanOrEqual(24);
    expect(help.x + help.width).toBeLessThan(publish.x);
    expect(publish.x + publish.width).toBeCloseTo(width - 10, 0);
    expect(publish.height).toBeLessThanOrEqual(24);
    expect((await page.locator('.document-tabs').boundingBox())!.y).toBe(30);
    await expect(shortcut).toBeInViewport();
    await nav.screenshot({ path: test.info().outputPath(`compact-header-${width}.png`) });
  }
  const downloading = page.waitForEvent('download');
  await exportHtmlFromShortcut(page);
  const silentFiles = await readWebDownload(await downloading);
  expect(silentFiles.get('index.html')?.toString()).toContain('<canvas');
  expect(silentFiles.has('assets/audio/soundtrack.wav')).toBe(false);
  // Choose PNG before reopening the general export window.
  await (await f.open()).getByLabel('Export format').selectOption('png');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Export…', exact: true })).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Export HTML animation…', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Export current frame PNG…', exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel('PNG export scale', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Export…', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Export', exact: true }),
    format = dialog.getByLabel('Export format', { exact: true });
  await expect(format).toHaveValue('png');
  await dialog.getByLabel('PNG export scale', { exact: true }).selectOption('2');
  const formats = [
    ['gif', 'Export GIF animation…'],
    ['html', 'Export HTML animation…'],
    ['webm', 'Export WebM video…'],
    ['mp4', 'Export MP4 video…'],
    ['ivf', 'Export IVF video…'],
    ['ffmpeg', 'Export FFmpeg input bundle…'],
    ['png', 'Export PNG sprite sheet ZIP…'],
  ] as const;
  for (const [value, command] of formats) {
    await format.selectOption(value);
    await expect(dialog.getByRole('button', { name: command, exact: true })).toBeVisible();
  }
  await expect(dialog.getByLabel('PNG export scale', { exact: true })).toHaveValue('2');
  await format.selectOption('gif');
  await dialog.getByLabel('Loop GIF forever', { exact: true }).uncheck();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  const reopened = await f.open();
  await expect(reopened.getByLabel('Export format', { exact: true })).toHaveValue('gif');
  await expect(reopened.getByLabel('Loop GIF forever', { exact: true })).not.toBeChecked();
  await reopened.getByLabel('Export format', { exact: true }).selectOption('all');
  for (const [value, command] of formats) {
    if (['webm','mp4','ivf'].includes(value)) await reopened.getByRole('combobox', { name: 'Video format', exact: true }).selectOption(value);
    await expect(reopened.getByRole('button', { name: command, exact: true })).toBeVisible();
  }
  await reopened.getByRole('button', { name: 'Close export', exact: true }).click();
  expect(await page.evaluate(() => localStorage.getItem('splash-recovery-v1'))).toBe(f.original);
});

for (const kind of ['png', 'gif', 'html'] as const)
  test(`configured ${kind} export downloads actual output and closes after success`, async ({
    page,
  }) => {
    const f = await setup(page),
      dialog = await f.open();
    await dialog.getByLabel('Export format', { exact: true }).selectOption(kind);
    if (kind === 'html') await previousHtmlPlayer(page);
    if (kind === 'png') {
      await dialog.getByLabel('PNG export scale', { exact: true }).selectOption('2');
      await dialog.getByLabel('Transparent PNG background', { exact: true }).check();
    }
    const pending = page.waitForEvent('download');
    await dialog
      .getByRole('button', {
        name:
          kind === 'png'
            ? 'Export current frame PNG…'
            : kind === 'gif'
              ? 'Export GIF animation…'
              : 'Export HTML animation…',
        exact: true,
      })
      .click();
    const download = await pending,
      bytes = await readFile((await download.path())!);
    await expect(dialog).toHaveCount(0);
    if (kind === 'png') {
      expect(bytes.readUInt32BE(16)).toBe(200);
      expect(bytes.readUInt32BE(20)).toBe(160);
      const pixels = await page.evaluate(async (data) => {
        const image = await createImageBitmap(
            await (await fetch('data:image/png;base64,' + data)).blob(),
          ),
          c = document.createElement('canvas');
        c.width = image.width;
        c.height = image.height;
        const ctx = c.getContext('2d')!;
        ctx.drawImage(image, 0, 0);
        image.close();
        return [
          Array.from(ctx.getImageData(30, 30, 1, 1).data),
          Array.from(ctx.getImageData(190, 150, 1, 1).data),
        ];
      }, bytes.toString('base64'));
      expect(pixels).toEqual([
        [255, 0, 0, 255],
        [0, 0, 0, 0],
      ]);
    } else if (kind === 'gif') {
      expect(bytes.subarray(0, 6).toString()).toBe('GIF89a');
      expect(bytes.readUInt16LE(6)).toBe(100);
      expect(bytes.readUInt16LE(8)).toBe(80);
    } else expect(readWebExport(bytes).get('index.html')?.toString()).toContain('<canvas');
    expect(await page.evaluate(() => localStorage.getItem('splash-recovery-v1'))).toBe(f.original);
  });

test('FFmpeg details return to the central export window without losing options', async ({
  page,
}) => {
  const license = process.env.SPLASH_TEST_LICENSE;
  test.skip(!license, 'Run with the isolated licensing test fixture.');
  await page.addInitScript(token => localStorage.setItem('splash-license-v1', token), license!);
  const f = await setup(page),
    dialog = await f.open();
  await dialog.getByLabel('Export format', { exact: true }).selectOption('ffmpeg');
  await dialog.getByLabel('PNG export scale', { exact: true }).selectOption('2');
  await dialog.getByRole('button', { name: 'Export FFmpeg input bundle…', exact: true }).click();
  const details = page.getByRole('dialog', { name: 'Export FFmpeg input bundle', exact: true });
  await expect(details).toBeVisible();
  await expect(dialog).not.toBeVisible();
  await details.getByRole('button', { name: 'Close FFmpeg bundle', exact: true }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Export format', { exact: true })).toHaveValue('ffmpeg');
  await expect(dialog.getByLabel('PNG export scale', { exact: true })).toHaveValue('2');
  await dialog.getByRole('button', { name: 'Close export', exact: true }).click();
  expect(await page.evaluate(() => localStorage.getItem('splash-recovery-v1'))).toBe(f.original);
});

test('export frame controls validate bounds and drive the selected PNG range', async ({ page }) => {
  const f = await setup(page);
  await page.getByLabel('Timeline frames', { exact: true }).click({ position: { x: 27, y: 40 } });
  const dialog = await f.open();
  await expect(dialog.getByLabel('Export start frame', { exact: true })).toHaveValue('1');
  await expect(dialog.getByLabel('Export end frame', { exact: true })).toHaveValue('3');
  await dialog.getByLabel('Export start frame', { exact: true }).fill('0');
  await dialog.getByRole('button', { name: 'Use frame range', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('whole-number frame range');
  await dialog.getByRole('button', { name: 'Dismiss', exact: true }).click();
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await dialog.getByLabel('Export start frame', { exact: true }).fill('2');
  await dialog.getByLabel('Export end frame', { exact: true }).fill('3');
  await dialog.getByRole('button', { name: 'Use frame range', exact: true }).click();
  const pending = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Export selected PNG range ZIP…', exact: true }).click();
  const bytes = await readFile((await (await pending).path())!);
  expect(bytes.readUInt16LE(bytes.length - 12)).toBe(3);
  expect(bytes.includes(Buffer.from('frame-000002.png'))).toBe(true);
  expect(bytes.includes(Buffer.from('frame-000003.png'))).toBe(true);
  expect(bytes.includes(Buffer.from('frame-000001.png'))).toBe(false);
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('splash-recovery-v1'))).toBe(f.original);
});

test('export window remains usable on a smaller viewport', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 640 });
  const f = await setup(page),
    dialog = await f.open();
  const box = (await dialog.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(900);
  expect(box.y + box.height).toBeLessThanOrEqual(640);
  await page.screenshot({ path: 'test-results/export-window.png' });
  await dialog.getByRole('button', { name: 'Close export', exact: true }).scrollIntoViewIfNeeded();
  await dialog.getByRole('button', { name: 'Close export', exact: true }).click();
  await expect(dialog).toHaveCount(0);
});
