import { readFile, writeFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { livePresentationFixture } from '../live-motion-presentation-fixture';
import { newProject, setAudioClips, type Vector } from '../../packages/document/src';
import { pcm16WavFixture } from '../wav-fixture';
import { selectedHighRateOpusFixture } from '../timeline-audio-repeats';
import { openExportSettings } from './export-settings';
import { graphicVideoAudioFixture } from '../symbol-timeline-audio';

const path = 'assets/audio/tone.wav';
const stereoPath = 'assets/audio/stereo.wav';
const frequency = 443;

async function selectTimelineFrames(page: Page, first: number, last: number) {
  await page.getByLabel('Selection layers', { exact: true }).selectOption('visible');
  const timeline = page.getByLabel('Timeline frames', { exact: true });
  await timeline.click({ position: { x: (first - 1) * 18 + 9, y: 40 } });
  await timeline.click({ position: { x: (last - 1) * 18 + 9, y: 40 }, modifiers: ['Shift'] });
}

for (const [format, saved] of [['MP4', true], ['MP4', false], ['WebM', true]] as const)
test(`desktop ${format} ${saved ? 'offers project audio from Export' : 'requires a saved soundtrack'}`, async ({ page }) => {
  const license = process.env.SPLASH_TEST_LICENSE;
  test.skip(!license, 'Requires the signed export fixture.');
  const { project } = graphicVideoAudioFixture(`Desktop ${format} shortcut`, 'movie');
  const folder = saved ? `C:/SplashTests/Desktop${format}.spl` : null;
  await page.addInitScript(({ project, folder, license }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: unknown) => {
        if (command === 'read_license') return license;
        if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
        if (command === 'ffmpeg_choose_capture') Reflect.set(window, 'nativeMp4CaptureRequest', args);
        return null;
      },
    });
  }, { project, folder, license });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await selectTimelineFrames(page, 4, 9);
  const settings = await openExportSettings(page);
  await settings.getByLabel('Export format', { exact: true }).selectOption(format.toLowerCase());
  const start = settings.getByLabel('Export start frame', { exact: true });
  const end = settings.getByLabel('Export end frame', { exact: true });
  await expect(start).toHaveValue('1');
  await expect(end).toHaveValue(String(project.duration));
  await start.fill('4');
  await end.fill('9');
  const launch = settings.getByRole('button', { name: `Save selected ${format} with project audio…`, exact: true });
  await expect(launch).toBeEnabled({ timeout: 4500 });
  await launch.click();
  const dialog = page.getByRole('dialog', { name: `Save ${format} with project audio`, exact: true });
  await expect(dialog.getByText(/Frames 4–9/)).toBeVisible();
  const encode = dialog.getByRole('button', { name: 'Choose files and encode…', exact: true });
  if (format === 'WebM') {
    await expect(dialog.getByText(/VP8 video and 48 kHz Opus audio/)).toBeVisible();
    const bitrate = dialog.getByRole('combobox', { name: 'Opus target bitrate', exact: true });
    await expect(bitrate).toHaveValue('128000');
    await bitrate.selectOption('256000');
    await dialog.getByRole('combobox', { name: 'Audio channels', exact: true }).selectOption('mono');
    await dialog.getByLabel('Stop export if the mix clips').check();
    await encode.click();
    await expect(dialog.getByRole('status')).toHaveText('FFmpeg export cancelled.');
    expect(await page.evaluate(() => Reflect.get(window, 'nativeMp4CaptureRequest'))).toMatchObject({
      format: 'webm', audioBitrate: 256000, video: { sourceStartFrame: 3, sourceEndFrameExclusive: 9, frameCount: 6 },
      audio: { sampleRate: 48000, channels: 1, frames: 14400 },
    });
    await expect(bitrate).toHaveValue('256000');
  } else if (saved) {
    await expect(dialog.getByLabel('Desktop video format')).toHaveValue('avc');
    await expect(dialog.getByText(/H.264 video and 48 kHz AAC audio/)).toBeVisible();
    const bitrate = dialog.getByRole('combobox', { name: 'AAC target bitrate', exact: true });
    await expect(bitrate).toHaveValue('128000', { timeout: 4500 });
    await bitrate.selectOption('192000');
    await dialog.getByRole('combobox', { name: 'Audio channels', exact: true }).selectOption('mono');
    await encode.click();
    await expect(dialog.getByRole('status')).toHaveText('FFmpeg export cancelled.');
    expect(await page.evaluate(() => Reflect.get(window, 'nativeMp4CaptureRequest'))).toMatchObject({
      format: 'avc', audioBitrate: 192000, video: { sourceStartFrame: 3, sourceEndFrameExclusive: 9, frameCount: 6 },
      audio: { sampleRate: 48000, channels: 1, start: 7200, end: 21600, frames: 14400 },
    });
    await dialog.getByLabel('Desktop video format').selectOption('hevc');
    await expect(bitrate).toHaveCount(0);
    await encode.click();
    await expect(dialog.getByRole('status')).toHaveText('FFmpeg export cancelled.');
    await expect.poll(() => page.evaluate(() => Reflect.get(window, 'nativeMp4CaptureRequest')?.format)).toBe('hevc');
    expect(await page.evaluate(() => Reflect.get(window, 'nativeMp4CaptureRequest')?.audioBitrate)).toBeUndefined();
    await dialog.getByLabel('Desktop video format').selectOption('avc');
    await expect(bitrate).toHaveValue('192000');
  } else {
    await expect(dialog.getByText('Save the project before including its audio.', { exact: true })).toBeVisible();
    await expect(encode).toBeDisabled();
    expect(await page.evaluate(() => Reflect.get(window, 'nativeMp4CaptureRequest'))).toBeUndefined();
  }
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(settings.getByLabel('Export format', { exact: true })).toHaveValue(format.toLowerCase());
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project)).toEqual(project);
});

for (const source of ['placed', 'nested', 'movie'] as const)
for (const [format, label, selected] of [['webm', 'WebM', false], ['mp4', 'MP4', true]] as const) {
  test(`browser ${label} video includes the ${source === 'movie' ? 'Movie Clip' : `${source} graphic`} soundtrack`, async ({ page }, testInfo) => {
    const license = process.env.SPLASH_TEST_LICENSE;
    test.skip(!license, 'Requires a signed export fixture.');
    const { project, path, bytes } = graphicVideoAudioFixture('Graphic video', source);
    if (format === 'webm' && source !== 'movie') project.symbols![0].timeline!.audioClips![0].gain = 1;
    await page.addInitScript(({ project, license }) => {
      if (window !== window.top) return;
      localStorage.setItem('splash-license-v1', license!);
      localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
    }, { project, license });
    await page.goto('/');
    await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
    const settings = await openExportSettings(page);
    await settings.getByLabel('Export format', { exact: true }).selectOption(format);
    if (selected) {
      await settings.getByLabel('Export start frame').fill('4');
      await settings.getByLabel('Export end frame').fill('9');
      await settings.getByRole('button', { name: 'Use frame range', exact: true }).click();
    }
    const action = settings.getByRole('button', {
      name: `Export${selected ? ' selected' : ''} ${label} with project audio…`, exact: true,
    });
    await expect(action).toBeEnabled({ timeout: 4500 });
    await action.click();
    const dialog = page.getByRole('dialog', { name: `Export ${label} with project audio`, exact: true });
    const publish = dialog.getByRole('button', { name: `Export ${label} with audio`, exact: true });
    await expect(publish).toBeDisabled();
    const pickSound = (data: Uint8Array) => dialog.getByLabel(`WAV for ${path}`, { exact: true }).setInputFiles({
      name: 'beep.wav', mimeType: 'audio/wav', buffer: Buffer.from(data),
    });
    await dialog.getByLabel('Stop export if the mix clips', { exact: true }).check();
    if (format === 'webm' && source !== 'movie') {
      const loud = pcm16WavFixture([Array<number>(project.assets[0].audio!.frames).fill(32767)], 48000);
      await pickSound(loud);
      await publish.click();
      await expect(dialog.getByRole('alert')).toContainText('4800 channel samples would clip');
    }
    await pickSound(bytes);
    const pending = page.waitForEvent('download');
    await publish.click();
    const download = await pending;
    expect(download.suggestedFilename()).toMatch(new RegExp(`-audio\\.${format}$`));
    await download.saveAs(testInfo.outputPath(`${source === 'placed' ? '' : `${source}-`}graphic-video.${format}`));
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project)).toEqual(project);
  });
}

for (const { selected, save } of [false, true].flatMap((selected) =>
  [false, true].map((save) => ({ selected, save })),
)) {
  test(`browser MP4 ${save ? 'saves' : 'downloads'} ${selected ? 'selected range' : 'full timeline'} with synchronized project audio`, async ({
    page,
  }, testInfo) => {
    const license = process.env.SPLASH_TEST_LICENSE;
    test.skip(!license, 'Run with the isolated licensing fixture.');
    const customAudio =
      selected && save
        ? { bitrate: 96000, layout: 'mono' }
        : !selected && !save
          ? { bitrate: 192000, layout: 'stereo' }
          : undefined;
    const channels = customAudio?.layout === 'mono' ? 1 : 2;
    const project = newProject();
    Object.assign(project, { width: 32, height: 32, duration: 8, fps: 24, schemaVersion: 70 });
    const square: Vector = {
      id: 'square',
      kind: 'rectangle',
      x: 0,
      y: 0,
      width: 32,
      height: 32,
      rotation: 0,
      fill: '#ff0000',
      stroke: '#000000',
      strokeWidth: 0,
      points: [],
    };
    project.layers[0].keys = [
      { frame: 0, shapes: [square] },
      { frame: 4, shapes: [{ ...square, fill: '#00ff00' }] },
    ];
    const source = [360, 720].map((frequency) =>
      Array.from({ length: 5600 }, (_, i) =>
        Math.round(10000 * Math.sin((i * 2 * Math.PI * frequency) / 48000)),
      ),
    );
    const input = pcm16WavFixture(source, 48000);
    project.assets = [
      {
        id: 'tone',
        path,
        audio: {
          name: 'Tone',
          format: 'pcm16-wav',
          sampleRate: 48000,
          channels: 2,
          frames: source[0].length,
        },
      },
    ];
    const cue = {
      id: 'loop',
      assetId: 'tone',
      startFrame: 2,
      offsetSamples: 400,
      endSamples: 5200,
      gain: 0.6,
    };
    project.audioClips = [
      { ...cue, loopToEnd: true },
      { ...cue, id: 'overlap', gain: 0.4 },
    ];
    await page.addInitScript(
      ({ project, license, save }) => {
        if (window !== window.top) return;
        localStorage.setItem('splash-license-v1', license!);
        localStorage.setItem(
          'splash-recovery-v1',
          JSON.stringify({ project, folder: null, manifest: null }),
        );
        const Native = AudioEncoder;
        const configs: AudioEncoderConfig[] = [];
        Reflect.set(window, 'mp4AudioConfigs', configs);
        globalThis.AudioEncoder = class extends Native {
          override configure(config: AudioEncoderConfig) {
            if (config.codec === 'mp4a.40.2') configs.push(config);
            super.configure(config);
          }
        };
        if (!save) return;
        const state = {
          handle: undefined as FileSystemFileHandle | undefined,
          hold: false,
          release: undefined as (() => void) | undefined,
          activePicker: false,
          filename: '',
          types: undefined as unknown,
          opens: 0,
          aborts: 0,
          closes: 0,
        };
        Reflect.set(window, 'mp4AudioSave', state);
        Reflect.set(
          window,
          'showSaveFilePicker',
          async (options: { suggestedName: string; types: unknown }) => {
            state.activePicker = navigator.userActivation.isActive;
            state.filename = options.suggestedName;
            state.types = options.types;
            if (!state.handle) {
              state.handle = await (
                await navigator.storage.getDirectory()
              ).getFileHandle('project-audio.mp4', { create: true });
              const seed = await state.handle.createWritable();
              await seed.write('previous MP4');
              await seed.close();
            }
            return {
              async createWritable() {
                state.opens++;
                const writer = await state.handle!.createWritable();
                return new WritableStream({
                  async write(bytes: Uint8Array<ArrayBuffer>) {
                    await writer.write(bytes);
                    if (state.hold)
                      await new Promise<void>((resolve) => {
                        state.release = resolve;
                      });
                  },
                  async abort(reason) {
                    state.aborts++;
                    await writer.abort(reason);
                  },
                  async close() {
                    await writer.close();
                    state.closes++;
                  },
                });
              },
            };
          },
        );
      },
      { project, license, save },
    );
    await page.goto('/');
    await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
    const recovery = await page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
    if (selected) await selectTimelineFrames(page, 2, 6);
    const settings = await openExportSettings(page);
    const format = settings.getByLabel('Export format');
    await format.selectOption('mp4');
    if (customAudio) {
      const bitrate = settings.getByLabel('MP4 audio target bitrate');
      const layout = settings.getByLabel('MP4 audio channels');
      await expect(bitrate).toHaveValue('128000', { timeout: 4000 });
      await expect(layout).toHaveValue('preserve');
      await bitrate.selectOption(String(customAudio.bitrate));
      await layout.selectOption(customAudio.layout);
      await format.selectOption('webm');
      await expect(settings.getByLabel('WebM audio bitrate')).toHaveValue('128000');
      await expect(settings.getByLabel('WebM audio channels')).toHaveValue('preserve');
      await format.selectOption('mp4');
      await expect(bitrate).toHaveValue(String(customAudio.bitrate));
      await expect(layout).toHaveValue(customAudio.layout);
    }
    await settings
      .getByRole('button', {
        name: `${save ? 'Save' : 'Export'}${selected ? ' selected' : ''} MP4 with project audio${save ? ' to file' : ''}…`,
        exact: true,
      })
      .click({ timeout: 3500 });
    const action = save ? 'Save' : 'Export';
    const dialog = page.getByRole('dialog', {
      name: `${action} MP4 with project audio`,
      exact: true,
    });
    if (customAudio)
      await expect(
        dialog.getByText(`${customAudio.bitrate / 1000} kbps target · ${customAudio.layout}`, {
          exact: false,
        }),
      ).toBeVisible();
    await dialog.getByLabel('WAV for ' + path).setInputFiles({
      name: 'tone.wav',
      mimeType: 'audio/wav',
      buffer: Buffer.from(input),
    });
    const exportMp4 = dialog.getByRole('button', { name: `${action} MP4 with audio`, exact: true });
    if (selected) {
      let unintendedDownloads = 0;
      const countDownload = () => {
        unintendedDownloads++;
      };
      page.on('download', countDownload);
      await page.evaluate((save) => {
        const original = AudioEncoder.isConfigSupported;
        Reflect.set(window, 'restoreAacSupport', () => {
          AudioEncoder.isConfigSupported = original;
        });
        AudioEncoder.isConfigSupported = (config) => {
          if (config.codec !== 'mp4a.40.2') return original.call(AudioEncoder, config);
          return Promise.resolve(
            save
              ? { supported: true, config: { ...config, bitrate: 128000 } }
              : { supported: false, config },
          );
        };
      }, save);
      await exportMp4.click();
      await expect(dialog.getByRole('alert')).toContainText(
        'does not support 48 kHz AAC-LC encoding',
      );
      expect(unintendedDownloads).toBe(0);
      if (save)
        expect(
          await page.evaluate(async () => {
            const state = Reflect.get(window, 'mp4AudioSave');
            return { opens: state.opens, contents: await (await state.handle.getFile()).text() };
          }),
        ).toEqual({ opens: 0, contents: 'previous MP4' });
      page.off('download', countDownload);
      await page.evaluate(() => Reflect.get(window, 'restoreAacSupport')());
    }
    if (save && selected) {
      await page.evaluate(() => {
        Reflect.get(window, 'mp4AudioSave').hold = true;
      });
      await exportMp4.click();
      await expect
        .poll(() => page.evaluate(() => typeof Reflect.get(window, 'mp4AudioSave').release))
        .toBe('function');
      await dialog.getByRole('button', { name: 'Cancel audio-video save', exact: true }).click();
      await page.evaluate(() => {
        const state = Reflect.get(window, 'mp4AudioSave');
        state.hold = false;
        state.release();
      });
      await expect(dialog.getByRole('status')).toContainText('MP4 audio export cancelled');
      expect(
        await page.evaluate(async () => {
          const state = Reflect.get(window, 'mp4AudioSave');
          return {
            aborts: state.aborts,
            closes: state.closes,
            contents: await (await state.handle.getFile()).text(),
          };
        }),
      ).toEqual({ aborts: 1, closes: 0, contents: 'previous MP4' });
    }
    const frameCount = selected ? 5 : 8;
    const artifact = testInfo.outputPath('project-audio.mp4');
    if (save) {
      let downloads = 0;
      page.on('download', () => {
        downloads++;
      });
      await exportMp4.click();
      await expect(dialog.getByRole('status')).toContainText(`Saved ${frameCount} MP4 frames`);
      const result = await page.evaluate(async () => {
        const { handle, activePicker, filename, types, opens, closes, aborts } = Reflect.get(
          window,
          'mp4AudioSave',
        );
        const file = await handle.getFile();
        return {
          bytes: [...new Uint8Array(await file.arrayBuffer())],
          activePicker,
          filename,
          types,
          opens,
          closes,
          aborts,
        };
      });
      expect(result).toMatchObject({
        activePicker: true,
        opens: selected ? 2 : 1,
        closes: 1,
        aborts: selected ? 1 : 0,
        types: [{ description: 'MP4 video with AAC audio', accept: { 'video/mp4': ['.mp4'] } }],
      });
      expect(result.filename).toMatch(/-audio\.mp4$/);
      expect(downloads).toBe(0);
      await writeFile(artifact, Buffer.from(result.bytes));
    } else {
      const ready = page.waitForEvent('download');
      await exportMp4.click();
      await expect(dialog.getByRole('status')).toContainText(`Exported ${frameCount} MP4 frames`);
      const download = await ready;
      expect(download.suggestedFilename()).toMatch(/-audio\.mp4$/);
      await download.saveAs(artifact);
    }
    const file = (await readFile(artifact)).toString('base64');
    await expect(dialog.getByRole('status')).toContainText(
      `48 kHz AAC ${channels === 1 ? 'mono' : 'stereo'} at target ${(customAudio?.bitrate ?? 128000) / 1000} kbps`,
    );
    expect(await page.evaluate(() => Reflect.get(window, 'mp4AudioConfigs').at(-1))).toMatchObject({
      codec: 'mp4a.40.2',
      sampleRate: 48000,
      numberOfChannels: channels,
      bitrate: customAudio?.bitrate ?? 128000,
    });
    const expectedStart = selected ? 2000 : 4000;
    const decoded = await page.evaluate(
      async ({ file, source, expectedStart, channels }) => {
        const bytes = Uint8Array.from(atob(file), (character) => character.charCodeAt(0));
        const audio = await new OfflineAudioContext(channels, 1, 48000).decodeAudioData(
          bytes.buffer.slice(0),
        );
        let leadingPeak = 0;
        const expectedPlanes =
          channels === 2
            ? source
            : [source[0].map((value, index) => (value + source[1][index]) / 2)];
        const channelErrors = expectedPlanes.map((expected, channel) => {
          const actual = audio.getChannelData(channel);
          let error = 0,
            energy = 0;
          for (let i = 0; i < expectedStart - 400; i++)
            leadingPeak = Math.max(leadingPeak, Math.abs(actual[i]));
          for (let i = expectedStart + 600; i < actual.length - 500; i++) {
            const relative = i - expectedStart;
            if (relative % 4800 < 240 || relative % 4800 > 4560) continue;
            const sample =
              (expected[400 + (relative % 4800)] / 32768) * (relative < 4800 ? 1 : 0.6);
            error += (sample - actual[i]) ** 2;
            energy += sample ** 2;
          }
          return Math.sqrt(error / energy);
        });
        const video = document.createElement('video');
        video.muted = true;
        document.body.append(video);
        const url = URL.createObjectURL(new Blob([bytes], { type: 'video/mp4' }));
        const once = (name: string) =>
          new Promise<void>((resolve, reject) => {
            video.addEventListener(name, () => resolve(), { once: true });
            video.addEventListener(
              'error',
              () => reject(Error(video.error?.message ?? 'MP4 playback failed.')),
              { once: true },
            );
          });
        try {
          const ready = once('loadeddata');
          video.src = url;
          await ready;
          const canvas = new OffscreenCanvas(32, 32).getContext('2d')!;
          const frame = async (time: number, channel: number) => {
            const seeked = once('seeked');
            video.currentTime = time;
            await seeked;
            const deadline = performance.now() + 1000;
            let color: number[] = [];
            do {
              canvas.drawImage(video, 0, 0);
              color = [...canvas.getImageData(16, 16, 1, 1).data];
              if (color[channel] > 240) break;
              await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
            } while (performance.now() < deadline);
            return color;
          };
          const green = await frame(0.19, 1);
          const red = await frame(0.03, 0);
          return {
            channelErrors,
            leadingPeak,
            length: audio.length,
            channels: audio.numberOfChannels,
            rate: audio.sampleRate,
            duration: video.duration,
            green,
            red,
          };
        } finally {
          video.removeAttribute('src');
          video.load();
          video.remove();
          URL.revokeObjectURL(url);
        }
      },
      { file, source, expectedStart, channels },
    );
    expect(decoded).toMatchObject({ channels, rate: 48000 });
    // Chromium converts the exact presentation duration through microseconds before PCM trimming.
    expect(decoded.length).toBeGreaterThanOrEqual(frameCount * 2000 - 1);
    expect(decoded.length).toBeLessThanOrEqual(frameCount * 2000);
    expect(decoded.leadingPeak).toBeLessThan(0.02);
    for (const error of decoded.channelErrors) expect(error).toBeLessThan(0.2);
    expect(decoded.duration).toBeCloseTo(frameCount / 24, 4);
    expect(decoded.green[1]).toBeGreaterThan(240);
    expect(decoded.green[0]).toBeLessThan(15);
    expect(decoded.red[0]).toBeGreaterThan(240);
    expect(decoded.red[1]).toBeLessThan(15);
    expect(await page.evaluate(() => localStorage.getItem('splash-recovery-v1'))).toBe(recovery);
  });
}
const streamVideoCases = ([['webm', 'WebM'], ['mp4', 'MP4']] as const).flatMap(([format, label]) =>
  [0, 3].flatMap(sourceFrame => [false, true].map(save => ({ format, label, sourceFrame, save }))),
);
streamVideoCases.push({ format: 'mp4', label: 'MP4', sourceFrame: 1, save: true });

for (const { format, label, sourceFrame, save } of streamVideoCases) {
  const selected = sourceFrame > 0;
  const range = sourceFrame === 3 ? 'mid-Stream selected' : selected ? 'selected' : 'full';
  test(`browser ${label} ${range} ${save ? 'save' : 'download'} preserves Stream cutoff and independent channel curves`, async ({ page }, testInfo) => {
    const license = process.env.SPLASH_TEST_LICENSE;
    test.skip(!license, 'Run with the isolated licensing fixture.');
    const project = newProject();
    Object.assign(project, { width: 32, height: 32, duration: 12, fps: 24 });
    const square: Vector = {
      id: 'art', kind: 'rectangle', x: 0, y: 0, width: 32, height: 32,
      rotation: 0, stroke: '#000000', strokeWidth: 0, points: [], fill: '#ff0000',
    };
    const layer = project.layers[0];
    layer.keys = [
      { frame: 0, shapes: [square] }, { frame: 2, shapes: [square] },
      { frame: 5, shapes: [{ ...square, fill: '#00ff00' }] },
      { frame: 9, shapes: [{ ...square, fill: '#0000ff' }] },
    ];
    const source = Array.from({ length: 2880 }, (_, i) => Math.round(14746 * Math.sin(i * Math.PI / 20)));
    project.assets = [{ id: 'tone', path, audio: {
      name: 'Tone', format: 'pcm16-wav', sampleRate: 48000, channels: 1, frames: source.length,
    } }];
    setAudioClips(project, [{ id: 'stream', assetId: 'tone', layerId: layer.id, startFrame: 2, startMode: 'stream',
      offsetSamples: 240, endSamples: 2640, gain: .8, loopToEnd: true,
      leftVolumeEnvelope: [{ sample: 0, gain: 1 }, { sample: 2399, gain: 0 }],
      rightVolumeEnvelope: [{ sample: 0, gain: .25 }, { sample: 2399, gain: .75 }],
    }]);
    await page.addInitScript(({ project, license, format, save }) => {
      if (window !== window.top || !license) return;
      localStorage.setItem('splash-license-v1', license);
      localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
      if (!save) return;
      Reflect.set(window, 'showSaveFilePicker', async (options: { suggestedName: string }) => {
        const active = navigator.userActivation.isActive;
        const handle = await (await navigator.storage.getDirectory()).getFileHandle(`stream-curves.${format}`, { create: true });
        Reflect.set(window, 'streamCurveFile', { handle, active, name: options.suggestedName });
        return handle;
      });
    }, { project, license, format, save });
    await page.goto('/');
    await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
    const settings = await openExportSettings(page);
    await settings.getByLabel('Export format').selectOption(format);
    const verb = save ? 'Save' : 'Export';
    const frameCount = selected ? 6 : project.duration;
    if (selected) {
      await settings.getByLabel('Export start frame').fill(String(sourceFrame + 1));
      await settings.getByLabel('Export end frame').fill(String(sourceFrame + frameCount));
      await settings.getByRole('button', { name: 'Use frame range', exact: true }).click();
    }
    await settings.getByRole('button', {
      name: `${verb}${selected ? ' selected' : ''} ${label} with project audio${save ? ' to file' : ''}…`, exact: true,
    }).click();
    const dialog = page.getByRole('dialog', { name: `${verb} ${label} with project audio`, exact: true });
    await dialog.getByLabel('WAV for ' + path, { exact: true }).setInputFiles({
      name: 'tone.wav', mimeType: 'audio/wav', buffer: Buffer.from(pcm16WavFixture([source], 48000)),
    });
    const output = testInfo.outputPath(`stream-channel-curves.${format}`);
    const publish = dialog.getByRole('button', { name: `${verb} ${label} with audio`, exact: true });
    if (save) {
      await publish.click();
      await expect(dialog.getByRole('status')).toContainText(`Saved ${frameCount} ${label} frames`);
      const saved = await page.evaluate(async () => {
        const { handle, active, name } = Reflect.get(window, 'streamCurveFile');
        return { active, name, bytes: [...new Uint8Array(await (await (handle as FileSystemFileHandle).getFile()).arrayBuffer())] };
      });
      expect(saved.active).toBe(true);
      expect(saved.name.endsWith(`-audio.${format}`)).toBe(true);
      await writeFile(output, Buffer.from(saved.bytes));
    } else {
      const [download] = await Promise.all([page.waitForEvent('download'), publish.click()]);
      await expect(dialog.getByRole('status')).toContainText(`Exported ${frameCount} ${label} frames`);
      await download.saveAs(output);
    }
    await writeFile(testInfo.outputPath('stream-range.json'), JSON.stringify({ format, sourceFrame, frameCount, save }));
    const file = (await readFile(output)).toString('base64');
    const decoded = await page.evaluate(async ({ file, sourceFrame, source }) => {
      const bytes = Uint8Array.from(atob(file), character => character.charCodeAt(0));
      const audio = await new OfflineAudioContext(2, 1, 48000).decodeAudioData(bytes.buffer);
      const errors = [], headErrors = [], silentPeaks = [];
      for (let channel = 0; channel < audio.numberOfChannels; channel++) {
        const actual = audio.getChannelData(channel);
        let error = 0, energy = 0, headError = 0, headEnergy = 0, peak = 0;
        for (let i = 0; i < actual.length; i++) {
          const age = sourceFrame * 2000 + i - 4000;
          if (age < -512 || age >= 6512) peak = Math.max(peak, Math.abs(actual[i]));
          if (age < 0 || age >= 6000) continue;
          const phase = age % 2400;
          const fraction = phase / 2399;
          const gain = channel === 0 ? 1 - fraction : .25 + .5 * fraction;
          const expected = source[240 + phase] * .8 * gain / 32768;
          if (sourceFrame === 3 && i < 400) {
            headError += (actual[i] - expected) ** 2;
            headEnergy += expected ** 2;
          }
          if (age < 256 || age >= 5744 || phase < 192 || phase >= 2208) continue;
          error += (actual[i] - expected) ** 2;
          energy += expected ** 2;
        }
        errors.push(Math.sqrt(error / energy));
        if (headEnergy) headErrors.push(Math.sqrt(headError / headEnergy));
        silentPeaks.push(peak);
      }
      return { frames: audio.length, rate: audio.sampleRate, channels: audio.numberOfChannels, errors, headErrors, silentPeaks };
    }, { file, sourceFrame, source });
    expect(decoded).toMatchObject({ rate: 48000, channels: 2 });
    expect(Math.abs(decoded.frames - frameCount * 2000)).toBeLessThanOrEqual(1);
    for (const error of decoded.errors) expect(error, JSON.stringify(decoded.errors)).toBeLessThan(.2);
    if (sourceFrame === 3) expect(decoded.headErrors).toHaveLength(2);
    for (const error of decoded.headErrors) expect(error).toBeLessThan(.2);
    for (const peak of decoded.silentPeaks) expect(peak).toBeLessThan(.025);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project)).toEqual(project);
  });
}

const sampleCount = 3200;
const wav = pcm16WavFixture(
  [
    Array.from({ length: sampleCount }, (_, i) =>
      Math.round(8192 * Math.sin((2 * Math.PI * frequency * i) / 8000)),
    ),
  ],
  8000,
);

for (const { fullStereo, save } of [false, true].flatMap((fullStereo) =>
  [false, true].map((save) => ({ fullStereo, save })),
)) {
  test(`${fullStereo ? 'full mixed mono and stereo' : 'selected mono'} sparse WebM with audio ${save ? 'saves transactionally' : 'downloads'} with decoded picture and sound`, async ({
    page,
  }) => {
    const license = process.env.SPLASH_TEST_LICENSE;
    test.skip(!license, 'Run with the isolated licensing fixture.');
    const project = livePresentationFixture('button');
    const stereoWav = fullStereo
      ? pcm16WavFixture(
          [
            Array.from({ length: sampleCount }, (_, i) =>
              Math.round(8192 * Math.sin((2 * Math.PI * frequency * i) / 8000)),
            ),
            Array.from({ length: sampleCount }, (_, i) =>
              Math.round(4096 * Math.sin((2 * Math.PI * 733 * i) / 8000)),
            ),
          ],
          8000,
        )
      : undefined;
    const frameCount = fullStereo ? project.duration : 3;
    project.schemaVersion = fullStereo ? 67 : 62;
    project.assets = [
      {
        id: 'tone',
        path,
        audio: {
          name: 'Tone',
          format: 'pcm16-wav',
          sampleRate: 8000,
          channels: 1,
          frames: sampleCount,
        },
      },
    ];
    project.audioClips = [
      {
        id: 'clip',
        assetId: 'tone',
        startFrame: 0,
        offsetSamples: 400,
        endSamples: 1400,
        gain: 0.5,
        fadeInSamples: 800,
        fadeOutSamples: 400,
      },
      {
        id: 'overlap',
        assetId: 'tone',
        startFrame: 2,
        offsetSamples: 2400,
        endSamples: 3000,
        gain: 0.75,
        fadeInSamples: 400,
        fadeOutSamples: 400,
      },
    ];
    if (fullStereo) {
      project.assets.push({ id: 'stereo', path: stereoPath,
        audio: { name: 'Stereo', format: 'pcm16-wav', sampleRate: 8000, channels: 2, frames: sampleCount } });
      for (const clip of project.audioClips) clip.layerId = project.layers[0].id;
      project.audioClips.push({...project.audioClips[0],id:'muted',gain:16,muted:true});
      project.audioClips[1].assetId = 'stereo';
      project.audioClips[1].repeatCount=2;
      project.audioClips[1].volumeEnvelope=[{sample:0,gain:.25},{sample:300,gain:1}];
      if (save) project.audioClips.unshift(project.audioClips.splice(1, 1)[0]);
    }
    await page.addInitScript(
      ({ project, license }) => {
        if (window !== window.top) return;
        localStorage.setItem('splash-license-v1', license!);
        localStorage.setItem(
          'splash-recovery-v1',
          JSON.stringify({ project, folder: null, manifest: null }),
        );
      },
      { project, license },
    );
    await page.addInitScript((save) => {
      if (window !== window.top) return;
      const state = {
        hold: true,
        held: false,
        aborts: 0,
        closes: 0,
        handle: undefined as FileSystemFileHandle | undefined,
      };
      Reflect.set(window, 'sparseAvFixture', state);
      if (!save) {
        const flush = VideoEncoder.prototype.flush;
        VideoEncoder.prototype.flush = function () {
          if (!state.hold) return flush.call(this);
          state.held = true;
          return new Promise<void>(() => {});
        };
        return;
      }
      Reflect.set(window, 'showSaveFilePicker', async () => {
        const directory = await navigator.storage.getDirectory();
        const handle = await directory.getFileHandle('sparse-av-fixture.webm', { create: true });
        if (!state.handle) {
          const seed = await handle.createWritable();
          await seed.write('previous file');
          await seed.close();
          state.handle = handle;
        }
        return {
          async createWritable() {
            const writer = (await handle.createWritable()).getWriter();
            let release: (() => void) | undefined;
            return {
              getWriter: () => ({
                async write(bytes: Uint8Array) {
                  await writer.write(bytes);
                  if (state.hold) {
                    state.held = true;
                    await new Promise<void>((resolve) => {
                      release = resolve;
                    });
                  }
                },
                async abort(reason: unknown) {
                  state.aborts++;
                  await writer.abort(reason);
                  release?.();
                },
                async close() {
                  state.closes++;
                  await writer.close();
                },
                releaseLock: () => writer.releaseLock(),
              }),
            };
          },
        };
      });
    }, save);
    await page.goto('/');
    await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
    const recovery = await page.evaluate(() => localStorage.getItem('splash-recovery-v1'));

    const settings = await openExportSettings(page);
    await settings.getByLabel('Export format').selectOption('webm');
    await expect(settings.getByLabel('WebM audio channels')).toHaveValue('preserve');
    await settings.getByLabel('Export start frame').fill('2');
    await settings.getByLabel('Export end frame').fill('4');
    await settings.getByRole('button', { name: 'Use frame range', exact: true }).click();
    const verb = save ? 'Save' : 'Export';
    await settings
      .getByRole('button', {
        name: `${verb}${fullStereo ? '' : ' selected'} WebM with project audio${save ? ' to file' : ''}…`,
        exact: true,
      })
      .click();
    const dialog = page.getByRole('dialog', {
      name: `${verb} WebM with project audio`,
      exact: true,
    });
    await dialog
      .getByLabel('WAV for ' + path)
      .setInputFiles({ name: 'tone.wav', mimeType: 'audio/wav', buffer: Buffer.from(wav) });
    if (stereoWav) await dialog.getByLabel('WAV for ' + stereoPath)
      .setInputFiles({ name: 'stereo.wav', mimeType: 'audio/wav', buffer: Buffer.from(stereoWav) });
    const run = dialog.getByRole('button', { name: `${verb} WebM with audio`, exact: true });
    let downloads = 0;
    page.on('download', () => {
      downloads++;
    });
    await run.click();
    await expect.poll(async () => {
      const [failure] = await dialog.getByRole('alert').allTextContents();
      if (failure) return failure;
      return await page.evaluate(() => Reflect.get(window, 'sparseAvFixture').held) ? 'ready to cancel' : 'preparing';
    }).toBe('ready to cancel');
    await dialog
      .getByRole('button', {
        name: `Cancel audio-video ${save ? 'save' : 'encoding'}`,
        exact: true,
      })
      .click();
    await expect(dialog.getByRole('status')).toHaveText('WebM audio export cancelled');
    expect(downloads).toBe(0);
    if (save) {
      expect(
        await page.evaluate(async () => {
          const { handle, aborts, closes } = Reflect.get(window, 'sparseAvFixture');
          return { contents: await (await handle.getFile()).text(), aborts, closes };
        }),
      ).toEqual({ contents: 'previous file', aborts: 1, closes: 0 });
    }
    await page.evaluate(() => {
      Reflect.get(window, 'sparseAvFixture').hold = false;
    });
    const download = save ? undefined : page.waitForEvent('download');
    await run.click();
    await expect(dialog.getByRole('status')).toContainText(
      `${save ? 'Saved' : 'Exported'} ${frameCount} WebM frames`,
    );
    const bytes = download
      ? Array.from(await readFile((await (await download).path())!))
      : undefined;
    const result = await page.evaluate(
      async ({ bytes, monoBytes, stereoBytes, clips, fullStereo, frameCount }) => {
        const { handle, aborts, closes } = Reflect.get(window, 'sparseAvFixture');
        const blob: Blob = bytes
          ? new Blob([new Uint8Array(bytes)], { type: 'video/webm' })
          : await handle.getFile();
        const audio = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(
          await blob.arrayBuffer(),
        );
        // Decode the source separately: the oracle never calls the application's mixer.
        const decoder = new OfflineAudioContext(2, 1, 48000);
        const mono = await decoder.decodeAudioData(Uint8Array.from(monoBytes).buffer);
        const stereo = stereoBytes ? await decoder.decodeAudioData(Uint8Array.from(stereoBytes).buffer) : undefined;
        const metrics = [];
        for (let channel = 0; channel < audio.numberOfChannels; channel++) {
          const monoData = mono.getChannelData(0), stereoData = stereo?.getChannelData(channel);
          let xy = 0,
            xx = 0,
            yy = 0,
            squaredError = 0;
          const data = audio.getChannelData(channel);
          const windows = Array.from({ length: frameCount }, () => ({ actual: 0, expected: 0 }));
          for (let i = 600; i < data.length - 400; i++) {
            const absoluteSample = i + (fullStereo ? 0 : 2000); // Selection starts at frame 2 (24 fps).
            let reference = 0;
            for (const clip of clips) {
              if (clip.muted) continue;
              const elapsed = absoluteSample - clip.startFrame * 2000;
              const data = clip.assetId === 'stereo' ? stereoData! : monoData;
              const sourceEnd = clip.endSamples === undefined ? data.length : clip.endSamples * 6;
              const span=sourceEnd-clip.offsetSamples*6;
              if (elapsed < 0 || elapsed >= span*(clip.repeatCount??1)) continue;
              const age=elapsed%span,sourceIndex=clip.offsetSamples*6+age;
              const fadeIn = clip.fadeInSamples
                ? Math.min(1, age / (clip.fadeInSamples * 6 - 1))
                : 1;
              const fadeOut = clip.fadeOutSamples
                ? Math.min(1, (sourceEnd - sourceIndex - 1) / (clip.fadeOutSamples * 6 - 1))
                : 1;
              reference += data[sourceIndex] * clip.gain * fadeIn * fadeOut * (clip.volumeEnvelope ? Math.min(1,.25+.75*age/1800) : 1);
            }
            xy += data[i] * reference;
            xx += data[i] ** 2;
            yy += reference ** 2;
            squaredError += (data[i] - reference) ** 2;
            windows[Math.floor(i / 2000)].actual += data[i] ** 2;
            windows[Math.floor(i / 2000)].expected += reference ** 2;
          }
          metrics.push({
            correlation: xy / Math.sqrt(xx * yy),
            relativeError: Math.sqrt(squaredError / yy),
            windowGains: windows
              .filter((window) => window.expected > 1e-8)
              .map(({ actual, expected }) => Math.sqrt(actual / expected)),
            tailPeak: Math.max(...data.slice(-150).map(Math.abs)),
          });
        }
        const video = document.createElement('video');
        const url = URL.createObjectURL(blob);
        const once = (name: string) =>
          new Promise<void>((resolve, reject) => {
            video.addEventListener(name, () => resolve(), { once: true });
            video.addEventListener('error', () => reject(Error('WebM could not be decoded.')), {
              once: true,
            });
          });
        try {
          video.muted = true;
          document.body.append(video);
          const loaded = once('loadeddata');
          video.src = url;
          await loaded;
          const canvas = document.createElement('canvas');
          canvas.width = 160;
          canvas.height = 80;
          const context = canvas.getContext('2d')!;
          const colors = [];
          for (let i = 2; i >= 0; i--) {
            const seeking = once('seeked');
            video.currentTime = (i + 0.5 + (fullStereo ? 1 : 0)) / 24;
            await seeking;
            context.drawImage(video, 0, 0);
            colors[i] = [
              Array.from(context.getImageData(28 + i * 20, 10, 1, 1).data),
              Array.from(context.getImageData([45, 65, 125][i], 45, 1, 1).data),
            ];
          }
          return {
            samples: audio.length,
            channels: audio.numberOfChannels,
            metrics,
            duration: video.duration,
            colors,
            aborts,
            closes,
          };
        } finally {
          video.removeAttribute('src');
          video.load();
          video.remove();
          URL.revokeObjectURL(url);
          if (handle) await (await navigator.storage.getDirectory()).removeEntry(handle.name);
        }
      },
      {
        bytes,
        monoBytes: [...wav],
        stereoBytes: stereoWav ? [...stereoWav] : undefined,
        clips: project.audioClips,
        fullStereo,
        frameCount,
      },
    );
    expect(result.samples).toBe(frameCount * 2000);
    expect(result.channels).toBe(fullStereo ? 2 : 1);
    for (const metric of result.metrics) {
      expect(metric.correlation).toBeGreaterThan(0.94);
      expect(metric.relativeError).toBeLessThan(0.15);
      expect(metric.tailPeak).toBeLessThan(0.003);
      for (const gain of metric.windowGains) {
        expect(gain).toBeGreaterThan(0.9);
        expect(gain).toBeLessThan(1.1);
      }
    }
    // The container can include the final 20 ms Opus packet's padding;
    // decoded PCM above must still have exactly the requested sample count.
    expect(result.duration).toBeGreaterThanOrEqual(frameCount / 24 - 0.001);
    expect(result.duration).toBeLessThan(frameCount / 24 + 0.02);
    for (const [red, blue] of result.colors) {
      for (const [actual, expected] of [
        [red, [255, 0, 0, 255]],
        [blue, [0, 0, 255, 255]],
      ])
        expect(
          Math.max(...actual.map((channel, i) => Math.abs(channel - expected[i]))),
        ).toBeLessThanOrEqual(12);
    }
    expect([result.aborts, result.closes, downloads]).toEqual(save ? [1, 1, 0] : [0, 0, 1]);
    expect(await page.evaluate(() => localStorage.getItem('splash-recovery-v1'))).toBe(recovery);
  });
}

for (const format of ['webm', 'mp4'] as const) for (const save of [true, false]) test(
  `${format === 'webm' ? 'WebM' : 'MP4'} preserves 96 kHz edits in the ${save ? 'selected file save' : 'full download'}`, async ({ page }, testInfo) => {
  const license = process.env.SPLASH_TEST_LICENSE;
  test.skip(!license, 'Run with the isolated licensing fixture.');
  const { project, bytes, tone } = selectedHighRateOpusFixture();
  project.width = project.height = 32;
  const art: Vector = { id: 'square', kind: 'rectangle', x: 0, y: 0, width: 32, height: 32, rotation: 0,
    fill: '#ff0000', stroke: '#000000', strokeWidth: 0, points: [] };
  project.layers[0].keys = [{ frame: 0, shapes: [art] }, { frame: 3, shapes: [{ ...art, fill: '#00ff00' }] }];
  await page.addInitScript(({ project, license, format }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-license-v1', license!);
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
    const state = { opened: 0, input: [] as number[], file: null as Blob | null };
    Reflect.set(window, 'highRateVideoAudio', state);
    Reflect.set(window, 'showSaveFilePicker', async () => ({
      async createWritable() {
        state.opened++;
        const chunks: Uint8Array<ArrayBuffer>[] = [];
        return new WritableStream<Uint8Array>({
          write(chunk) { chunks.push(Uint8Array.from(chunk)); },
          close() { state.file = new Blob(chunks, { type: `video/${format}` }); },
        });
      },
    }));
    const Native = AudioEncoder;
    window.AudioEncoder = class extends Native {
      override encode(data: AudioData) {
        const samples = new Float32Array(data.numberOfFrames);
        data.copyTo(samples, { planeIndex: 0, format: 'f32-planar' });
        state.input = Array.from(samples);
        super.encode(data);
      }
    };
  }, { project, license, format });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const before = await page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
  const settings = await openExportSettings(page);
  const label = format === 'webm' ? 'WebM' : 'MP4';
  await settings.getByLabel('Export format').selectOption(format);
  if (save) {
    await settings.getByLabel('Export start frame').fill('3');
    await settings.getByLabel('Export end frame').fill('9');
    await settings.getByRole('button', { name: 'Use frame range', exact: true }).click();
  }
  if (format === 'webm') await settings.getByLabel('WebM audio bitrate').selectOption('192000');
  else await settings.getByLabel('MP4 audio target bitrate').selectOption('192000');
  await settings.getByRole('button', { name: save ? `Save selected ${label} with project audio to file…` : `Export ${label} with project audio…`, exact: true }).click();
  const action = save ? 'Save' : 'Export';
  const dialog = page.getByRole('dialog', { name: `${action} ${label} with project audio`, exact: true });
  const run = dialog.getByRole('button', { name: `${action} ${label} with audio`, exact: true });
  const select = (wav: Uint8Array) => dialog.getByLabel('WAV for ' + path)
    .setInputFiles({ name: 'tone.wav', mimeType: 'audio/wav', buffer: Buffer.from(wav) });
  const guard = dialog.getByLabel('Stop export if the mix clips');
  await guard.check();
  await select(pcm16WavFixture([Array(tone.length).fill(24576)], 96000));
  await run.click();
  await expect(dialog.getByRole('alert')).toContainText('channel samples would clip (peak 1.500)');
  const counts = () => page.evaluate(() => {
    const state = Reflect.get(window, 'highRateVideoAudio');
    return { opens: state.opened, encoded: state.input.length };
  });
  expect(await counts()).toEqual({ opens: 0, encoded: 0 });
  await select(bytes);
  if (save) {
    await page.evaluate(() => {
      const native = OfflineAudioContext.prototype.startRendering;
      OfflineAudioContext.prototype.startRendering = async function () {
        OfflineAudioContext.prototype.startRendering = native;
        const rendered = await native.call(this);
        rendered.getChannelData(0)[0] = 1.01;
        return rendered;
      };
    });
    await run.click();
    await expect(dialog.getByRole('alert')).toContainText('during 48 kHz conversion');
    expect(await counts()).toEqual({ opens: 0, encoded: 0 });
  }
  const pending = save ? undefined : page.waitForEvent('download');
  await run.click();
  const length = save ? 11211 : 14414;
  await expect(dialog.getByRole('status')).toContainText(`${length} samples`);
  const exported = pending ? [...await readFile((await (await pending).path())!)] : await page.evaluate(async () => {
    const file: Blob = Reflect.get(window, 'highRateVideoAudio').file;
    return [...new Uint8Array(await file.arrayBuffer())];
  });
  const result = await page.evaluate(async ({ save, exported, length, tone }) => {
    const context = new OfflineAudioContext(1, length, 48000);
    const buffer = context.createBuffer(1, save ? 22423 : 28829, 96000);
    const data = buffer.getChannelData(0), start = save ? 3204 : 9610;
    data.set(tone.slice(1).map(sample => sample / 16384), start);
    data[start] *= .25;
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    source.start();
    const reference = (await context.startRendering()).getChannelData(0);
    const input = Reflect.get(window, 'highRateVideoAudio').input as number[];
    const decoded = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(Uint8Array.from(exported).buffer);
    return { exact: input.length >= reference.length && input.every((sample, i) => sample === (reference[i] ?? 0)),
      frames: decoded.length, channels: decoded.numberOfChannels, rate: decoded.sampleRate };
  }, { save, exported, length, tone });
  expect(result).toMatchObject({ exact: true, channels: 1, rate: 48000 });
  // Chromium converts AAC presentation durations through microseconds.
  expect(result.frames).toBeGreaterThanOrEqual(format === 'mp4' ? length - 1 : length);
  expect(result.frames).toBeLessThanOrEqual(length);
  const encoded = format === 'mp4' ? Math.ceil(length / 1024) * 1024 : length;
  expect(await counts()).toEqual({ opens: save ? 1 : 0, encoded });
  await writeFile(testInfo.outputPath(`high-rate.${format}`), Uint8Array.from(exported));
  expect(await page.evaluate(() => localStorage.getItem('splash-recovery-v1'))).toBe(before);
});

for (const saveToFile of [true, false]) test(`WebM clipping preflight protects the ${saveToFile ? 'selected file save' : 'full download'} and reports a looping mix`, async ({ page }, testInfo) => {
  const license = process.env.SPLASH_TEST_LICENSE;
  test.skip(!license, 'Run with the isolated licensing fixture.');
  const project = newProject();
  Object.assign(project, { width: 32, height: 32, duration: 15, fps: 24, schemaVersion: 70 });
  const art: Vector = { id: 'square', kind: 'rectangle', x: 0, y: 0, width: 32, height: 32, rotation: 0,
    fill: '#ff0000', stroke: '#000000', strokeWidth: 0, points: [] };
  project.layers[0].keys = [{ frame: 0, shapes: [art] }, { frame: 5, shapes: [{ ...art, fill: '#00ff00' }] }];
  const source = Array.from({ length: 5600 }, (_, i) => Math.round(16384 * Math.sin(i * 2 * Math.PI / 320)));
  const input = pcm16WavFixture([source], 48000);
  project.assets = [{ id: 'tone', path, audio: { name: 'Tone', format: 'pcm16-wav',
    sampleRate: 48000, channels: 1, frames: source.length } }];
  const cue = { id: 'loop', assetId: 'tone', startFrame: 1, offsetSamples: 400, endSamples: 5200, gain: 1.5 };
  project.audioClips = [{ ...cue, loopToEnd: true }, { ...cue, id: 'overlap' }];
  const frameCount = saveToFile ? 6 : project.duration;
  const trimOffset = saveToFile ? 2000 : -2000;
  const mix = Array.from({ length: frameCount * 2000 }, (_, i) => {
    const elapsed = i + trimOffset;
    return elapsed < 0 ? 0 : source[400 + elapsed % 4800] / 32768 * (elapsed < 4800 ? 3 : 1.5);
  });
  const clipped = mix.filter(sample => Math.abs(sample) > 1).length;
  await page.addInitScript(({ project, license }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-license-v1', license!);
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
    const state = { handle: undefined as FileSystemFileHandle | undefined, writes: 0, compilations: 0, pickers: 0 };
    Reflect.set(window, 'clippingSave', state);
    const stringify = JSON.stringify;
    JSON.stringify = new Proxy(stringify, { apply(target, receiver, args) {
      const value: unknown = args[0];
      if (value && typeof value === 'object' && 'clockPlan' in value && 'movieFrames' in value && 'buttonPlans' in value)
        state.compilations++;
      return Reflect.apply(target, receiver, args);
    } });
    Reflect.set(window, 'showSaveFilePicker', async () => {
      state.pickers++;
      if (!state.handle) {
        state.handle = await (await navigator.storage.getDirectory()).getFileHandle('clipping.webm', { create: true });
        const seed = await state.handle.createWritable();
        await seed.write('previous file');
        await seed.close();
      }
      return { createWritable: () => { state.writes++; return state.handle!.createWritable(); } };
    });
  }, { project, license });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const before = await page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
  const settings = await openExportSettings(page);
  await settings.getByLabel('Export format').selectOption('webm');
  await settings.getByLabel('WebM audio bitrate').selectOption('192000');
  if (saveToFile) {
    await settings.getByLabel('Export start frame').fill('3');
    await settings.getByLabel('Export end frame').fill('8');
    await settings.getByRole('button', { name: 'Use frame range', exact: true }).click();
  }
  await settings.getByRole('button', { name: saveToFile ? 'Save selected WebM with project audio to file…' : 'Export WebM with project audio…', exact: true }).click();
  const action = saveToFile ? 'Save' : 'Export';
  const dialog = page.getByRole('dialog', { name: `${action} WebM with project audio`, exact: true });
  const protect = dialog.getByLabel('Stop export if the mix clips', { exact: true });
  await expect(protect).toBeVisible();
  await expect(protect).not.toBeChecked();
  await dialog.getByLabel('WAV for ' + path).setInputFiles({ name: 'tone.wav', mimeType: 'audio/wav', buffer: Buffer.from(input) });
  const run = dialog.getByRole('button', { name: `${action} WebM with audio`, exact: true });
  let downloads = 0;
  page.on('download', () => downloads++);
  await protect.check();
  await run.click();
  await expect(dialog.getByRole('alert')).toContainText(`${clipped} channel samples would clip (peak 1.500)`);
  expect(await page.evaluate(async () => {
    const { handle, writes, compilations, pickers } = Reflect.get(window, 'clippingSave');
    return { writes, compilations, pickers, contents: handle ? await (await handle.getFile()).text() : undefined };
  })).toEqual({ writes: 0, compilations: 0, pickers: saveToFile ? 1 : 0, contents: saveToFile ? 'previous file' : undefined });
  expect(downloads).toBe(0);
  expect(await page.evaluate(() => localStorage.getItem('splash-recovery-v1'))).toBe(before);
  await expect(protect).toBeChecked();
  await protect.uncheck();
  const download = saveToFile ? undefined : page.waitForEvent('download');
  await run.click();
  await expect(dialog.getByRole('status')).toContainText(`${saveToFile ? 'Saved' : 'Exported'} ${frameCount} WebM frames`);
  await expect(dialog.getByRole('status')).toContainText(`${clipped} clipped samples`);
  const downloaded = download && await download;
  const bytes = downloaded && Array.from(await readFile((await downloaded.path())!));
  const result = await page.evaluate(async ({ mix, trimOffset, frameCount, bytes }) => {
    const { handle, writes, compilations } = Reflect.get(window, 'clippingSave');
    const file: Blob = bytes ? new Blob([Uint8Array.from(bytes)]) : await handle.getFile();
    const audio = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(await file.arrayBuffer());
    const samples = audio.getChannelData(0);
    const errors = [0, 0], energies = [0, 0];
    for (let i = 400 + Math.max(0, -trimOffset); i < samples.length - 400; i++) {
      const block = i + trimOffset < 4800 ? 0 : 1, expected = Math.max(-1, Math.min(1, mix[i]));
      errors[block] += (samples[i] - expected) ** 2;
      energies[block] += expected ** 2;
    }
    const video = document.createElement('video');
    const url = URL.createObjectURL(new Blob([file], { type: 'video/webm' }));
    const once = (name: string) => new Promise<void>((resolve, reject) => {
      video.addEventListener(name, () => resolve(), { once: true });
      video.addEventListener('error', () => reject(Error('Could not decode the saved WebM picture.')), { once: true });
    });
    try {
      video.muted = true;
      document.body.append(video);
      const ready = once('loadeddata');
      video.src = url;
      await ready;
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 32;
      const context = canvas.getContext('2d')!;
      const colors = [];
      for (const time of [(frameCount - .5) / 24, .5 / 24]) {
        const seeking = once('seeked');
        video.currentTime = time;
        await seeking;
        context.drawImage(video, 0, 0);
        colors.unshift([...context.getImageData(16, 16, 1, 1).data]);
      }
      return { writes, compilations, rate: audio.sampleRate, samples: audio.length, channels: audio.numberOfChannels,
        errors: errors.map((error, i) => Math.sqrt(error / energies[i])), colors, duration: video.duration,
        leadingPeak: Math.max(...samples.slice(0, Math.max(0, -trimOffset - 400)).map(Math.abs), 0),
        savedBytes: bytes ? undefined : [...new Uint8Array(await file.arrayBuffer())] };
    } finally {
      video.removeAttribute('src');
      video.load();
      video.remove();
      URL.revokeObjectURL(url);
      if (handle) await (await navigator.storage.getDirectory()).removeEntry(handle.name);
    }
  }, { mix, trimOffset, frameCount, bytes });
  expect(result).toMatchObject({ writes: saveToFile ? 1 : 0, compilations: 1, rate: 48000, samples: frameCount * 2000, channels: 1 });
  expect(result.leadingPeak).toBeLessThan(.01);
  for (const error of result.errors) expect(error).toBeLessThan(.16);
  expect(result.duration).toBeGreaterThanOrEqual(frameCount / 24 - .001);
  expect(result.duration).toBeLessThan(frameCount / 24 + .02);
  for (const [i, color] of result.colors.entries()) {
    expect(color[i], `Decoded colors: ${JSON.stringify(result.colors)}`).toBeGreaterThan(240);
    expect(color[1 - i]).toBeLessThan(15);
  }
  expect(downloads).toBe(saveToFile ? 0 : 1);
  if (downloaded) await downloaded.saveAs(testInfo.outputPath('protected-retry.webm'));
  else {
    expect(result.savedBytes?.length).toBeGreaterThan(0);
    await writeFile(testInfo.outputPath('protected-retry.webm'), Uint8Array.from(result.savedBytes!));
  }
  expect(await page.evaluate(() => localStorage.getItem('splash-recovery-v1'))).toBe(before);
});
