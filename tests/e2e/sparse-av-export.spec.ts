import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { livePresentationFixture } from '../live-motion-presentation-fixture';
import { pcm16WavFixture } from '../wav-fixture';
import { openExportSettings } from './export-settings';

const path = 'assets/audio/tone.wav';
const stereoPath = 'assets/audio/stereo.wav';
const frequency = 443;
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
