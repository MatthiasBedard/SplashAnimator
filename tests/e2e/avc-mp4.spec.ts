import { test, expect } from '@playwright/test';

async function openCodecFixture(page: import('@playwright/test').Page) {
  const fixture = 'http://localhost/';
  await page.route(fixture, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<title>MP4 codec fixture</title>' }),
  );
  await page.goto(fixture);
}

for (const channelCount of [1, 2] as const) {
  test(`native AVC and AAC produce a playable MP4 with aligned ${channelCount}-channel audio`, async ({
    page,
  }) => {
    const { build } = await import('vite');
    const bundle = await build({
      configFile: false,
      logLevel: 'silent',
      build: {
        write: false,
        lib: {
          entry: {
            'test-aac': 'packages/export-video/src/aac.ts',
            'test-avc': 'packages/export-video/src/avc-mp4.ts',
          },
          formats: ['es'],
          fileName: (_format, name) => name + '.js',
        },
      },
    });
    for (const artifact of Array.isArray(bundle) ? bundle : [bundle])
      if ('output' in artifact)
        for (const item of artifact.output)
          if (item.type === 'chunk')
            await page.route('**/' + item.fileName, (route) =>
              route.fulfill({ contentType: 'text/javascript', body: item.code }),
            );
    await openCodecFixture(page);
    const result = await page.evaluate(async (channelCount) => {
      const aacPath = '/test-aac.js',
        avcPath = '/test-avc.js';
      const { encodeAac } = (await import(
        aacPath
      )) as typeof import('../../packages/export-video/src/aac');
      const { encodeAvcMp4 } = (await import(
        avcPath
      )) as typeof import('../../packages/export-video/src/avc-mp4');
      const frameCount = 3,
        frames = 4805;
      const pcm = [440, 880]
        .slice(0, channelCount)
        .map((frequency) =>
          Float32Array.from({ length: frames }, (_, i) =>
            i >= 1800 && i < 3900 ? 0.3 * Math.sin((2 * Math.PI * frequency * i) / 48000) : 0,
          ),
        );
      const source = pcm.map((plane) => plane.slice());
      const controller = new AbortController();
      const interrupted = encodeAac(source, 128000, { signal: controller.signal });
      controller.abort(Error('cancel AAC test'));
      const cancelled = await interrupted.then(
        () => false,
        (error) => String(error).includes('cancel AAC test'),
      );
      const limited = await encodeAac(source, 128000, { maxBytes: 6 }).then(
        () => false,
        (error) => String(error).includes('AAC output exceeds byte budget'),
      );
      const pending = encodeAac(source, 128000);
      source.forEach((plane) => plane.fill(0));
      const audio = await pending;
      const { bytes } = await encodeAvcMp4(
        {
          width: 32,
          height: 32,
          frameCount,
          rate: 30000,
          scale: 1001,
          bitrate: 1000000,
          keyFrameInterval: 2,
        },
        (index) => {
          const rgba = new Uint8Array(32 * 32 * 4);
          for (let offset = 0; offset < rgba.length; offset += 4) {
            rgba[offset + (index ? 2 : 0)] = 255;
            rgba[offset + 3] = 255;
          }
          return rgba;
        },
        { audio },
      );
      const file = Uint8Array.from(bytes).buffer;
      const decoded = await new OfflineAudioContext(channelCount, frames, 48000).decodeAudioData(
        file.slice(0),
      );
      let silencePeak = 0;
      const correlations = pcm.map((expected, channel) => {
        const samples = decoded.getChannelData(channel);
        for (let i = 0; i < 900; i++) silencePeak = Math.max(silencePeak, Math.abs(samples[i]));
        for (let i = 4500; i < frames; i++)
          silencePeak = Math.max(silencePeak, Math.abs(samples[i]));
        let cross = 0,
          energy = 0,
          reference = 0;
        for (let i = 2000; i < 3600; i++) {
          cross += samples[i] * expected[i];
          energy += samples[i] ** 2;
          reference += expected[i] ** 2;
        }
        return cross / Math.sqrt(energy * reference);
      });
      const url = URL.createObjectURL(new Blob([file], { type: 'video/mp4' }));
      const video = document.createElement('video');
      video.muted = true;
      const wait = (event: string) =>
        new Promise<void>((resolve, reject) => {
          video.addEventListener(event, () => resolve(), { once: true });
          video.addEventListener('error', () => reject(Error(video.error?.message)), {
            once: true,
          });
        });
      try {
        const ready = wait('loadeddata');
        video.src = url;
        await ready;
        const seeked = wait('seeked');
        video.currentTime = 0.075;
        await seeked;
        const canvas = new OffscreenCanvas(32, 32).getContext('2d')!;
        canvas.drawImage(video, 0, 0);
        return {
          cancelled,
          limited,
          correlations,
          silencePeak,
          samples: decoded.length,
          channels: decoded.numberOfChannels,
          inputSamples: audio.inputSampleCount,
          packets: audio.packetCount,
          duration: video.duration,
          blue: canvas.getImageData(16, 16, 1, 1).data[2],
        };
      } finally {
        video.removeAttribute('src');
        video.load();
        URL.revokeObjectURL(url);
      }
    }, channelCount);
    expect(result.cancelled).toBe(true);
    expect(result.limited).toBe(true);
    expect(result.inputSamples).toBe(4805);
    expect(result.packets).toBe(6);
    expect(result.channels).toBe(channelCount);
    expect(result.samples).toBe(4805);
    expect(result.silencePeak).toBeLessThan(0.025);
    expect(result.duration).toBeCloseTo(0.1001, 5);
    expect(result.blue).toBeGreaterThan(240);
    for (const correlation of result.correlations) expect(correlation).toBeGreaterThan(0.95);
  });
}
test('complete AVC MP4 provider preserves native pixels and cancels held source delivery with a fresh retry', async ({
  page,
}) => {
  const { build } = await import('vite');
  const bundle = await build({
    configFile: false,
    logLevel: 'silent',
    build: {
      write: false,
      minify: false,
      lib: {
        entry: 'packages/export-video/src/avc-mp4.ts',
        formats: ['es'],
        fileName: () => 'complete-avc.js',
      },
    },
  });
  for (const b of Array.isArray(bundle) ? bundle : [bundle])
    if ('output' in b)
      for (const o of b.output)
        if (o.type === 'chunk')
          await page.route('**/' + o.fileName, (r) =>
            r.fulfill({ contentType: 'text/javascript', body: o.code }),
          );
  await openCodecFixture(page);
  const actual = await page.evaluate(async () => {
    const path = '/complete-avc.js',
      { encodeAvcMp4 } = (await import(
        path
      )) as typeof import('../../packages/export-video/src/avc-mp4');
    const settings = {
      width: 32,
      height: 32,
      frameCount: 3,
      rate: 30000,
      scale: 1001,
      bitrate: 1000000,
      keyFrameInterval: 2,
    };
    const pixels = (index: number) => {
      const result = new Uint8Array(32 * 32 * 4);
      for (let i = 0; i < result.length; i += 4) {
        result[i + (index ? 2 : 0)] = 255;
        result[i + 3] = 255;
      }
      return result;
    };
    let reached!: () => void, release!: () => void;
    const held = new Promise<void>((r) => {
        reached = r;
      }),
      c = new AbortController(),
      calls: number[] = [];
    const pending = encodeAvcMp4(
      settings,
      async (index, signal) => {
        calls.push(index);
        signal.throwIfAborted();
        reached();
        await new Promise<void>((r) => {
          release = r;
        });
        return pixels(index);
      },
      { signal: c.signal },
    );
    await held;
    c.abort(Error('held source cancelled'));
    let cancelled = false;
    try {
      await pending;
    } catch (error) {
      cancelled = String(error).includes('held source cancelled');
    }
    release();
    let sourceChanged = false,
      sourceRejected = false;
    const sourceCalls: number[] = [];
    try {
      await encodeAvcMp4(
        settings,
        (index) => {
          sourceCalls.push(index);
          sourceChanged = true;
          return pixels(index);
        },
        {
          validate() {
            if (sourceChanged) throw Error('source changed');
          },
        },
      );
    } catch (error) {
      sourceRejected = String(error).includes('source changed');
    }
    const order: number[] = [],
      result = await encodeAvcMp4(settings, (index, signal) => {
        signal.throwIfAborted();
        order.push(index);
        const rgba = pixels(index);
        if (index === 1) return Promise.resolve(rgba);
        queueMicrotask(() => rgba.fill(0));
        return rgba;
      });
    const video = document.createElement('video');
    video.muted = true;
    document.body.append(video);
    const url = URL.createObjectURL(
      new Blob([Uint8Array.from(result.bytes).buffer], { type: 'video/mp4' }),
    );
    const wait = (name: string) =>
      new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
            clean();
            reject(Error('provider MP4 ' + name + ' timeout'));
          }, 5000),
          ok = () => {
            clean();
            resolve();
          },
          bad = () => {
            clean();
            reject(Error(video.error?.message ?? 'provider MP4 error'));
          },
          clean = () => {
            clearTimeout(timer);
            video.removeEventListener(name, ok);
            video.removeEventListener('error', bad);
          };
        video.addEventListener(name, ok);
        video.addEventListener('error', bad);
      });
    const colors: number[][] = [];
    let duration = 0;
    try {
      const ready = wait('loadeddata');
      video.src = url;
      await ready;
      duration = video.duration;
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 32;
      const context = canvas.getContext('2d')!;
      for (const time of [0.01, 0.045, 0.08, 0.01]) {
        const seek = wait('seeked');
        video.currentTime = time;
        await seek;
        // Seek completion can precede presentation of the new frame in headless Chromium.
        const channel = time === 0.01 ? 0 : 2;
        let pixel: number[] = [];
        const deadline = performance.now() + 1000;
        do {
          context.drawImage(video, 0, 0);
          pixel = Array.from(context.getImageData(16, 16, 1, 1).data);
          if (pixel[channel] > 230) break;
          await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        } while (performance.now() < deadline);
        colors.push(pixel);
      }
    } finally {
      video.removeAttribute('src');
      video.load();
      video.remove();
      URL.revokeObjectURL(url);
    }
    return {
      cancelled,
      calls,
      sourceRejected,
      sourceCalls,
      order,
      colors,
      duration,
      frameCount: result.frameCount,
      durationTicks: result.durationTicks,
      codec: result.codec,
    };
  });
  expect(actual.cancelled).toBe(true);
  expect(actual.calls).toEqual([0]);
  expect(actual.sourceRejected).toBe(true);
  expect(actual.sourceCalls).toEqual([0]);
  expect(actual.order).toEqual([0, 1, 2]);
  expect(actual.frameCount).toBe(3);
  expect(actual.durationTicks).toBe(3003);
  expect(actual.duration).toBeCloseTo(0.1001, 5);
  expect(actual.codec).toMatch(/^avc1\.42/);
  for (let i = 0; i < actual.colors.length; i++) {
    const red = i === 0 || i === 3;
    expect(actual.colors[i][red ? 0 : 2]).toBeGreaterThan(230);
    expect(actual.colors[i][red ? 2 : 0]).toBeLessThan(25);
  }
});
