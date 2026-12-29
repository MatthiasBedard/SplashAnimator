import { expect, type Page } from '@playwright/test';
import { newProject, setAudioClips, type Project } from '../packages/document/src';
import { pcm16WavFixture } from './wav-fixture';
import { decodePcm16Wav } from '../packages/audio/src/wav';

export function repeatWaveformFixture() {
  const project = newProject();
  project.duration = 84;
  project.fps = 29.97;
  const bytes = pcm16WavFixture([Array.from({ length: 5600 }, (_, i) => i === 800 ? 16384 : -8192)], 48000);
  project.assets = [{ id: 'tone', path: 'assets/audio/tone.wav',
    audio: { name: 'Tone', format: 'pcm16-wav', frames: 5600, channels: 1, sampleRate: 48000 } }];
  project.audioClips = [{ id: 'loop', assetId: 'tone', layerId: project.layers[0].id,
    startFrame: 2, offsetSamples: 800, endSamples: 4800, repeatCount: 3, gain: 1 }];
  return { project, bytes };
}

export function denseEnvelopeWaveformFixture() {
  const project = newProject();
  const bytes = pcm16WavFixture([Array(8100).fill(16384)], 96000);
  project.assets = [{ id: 'tone', path: 'assets/audio/tone.wav',
    audio: { name: '96 kHz tone', format: 'pcm16-wav', frames: 8100, channels: 1, sampleRate: 96000 } }];
  project.audioClips = [{ id: 'dense', assetId: 'tone', layerId: project.layers[0].id,
    startFrame: 6, offsetSamples: 1, endSamples: 8001, gain: .5,
    volumeEnvelope: [{ sample: 0, gain: .25 }, { sample: 1, gain: 1 }] }];
  return { project, bytes };
}

export function mixedRateEnvelopeWaveformFixture() {
  const { project, bytes } = denseEnvelopeWaveformFixture();
  project.assets.push({ id: 'second', path: 'assets/audio/second.wav',
    audio: { name: '48 kHz silence', format: 'pcm16-wav', frames: 4000, channels: 1, sampleRate: 48000 } });
  project.audioClips!.push({ id: 'second', assetId: 'second', layerId: project.layers[0].id,
    startFrame: 6, offsetSamples: 0, gain: 1 });
  return { project, bytes, second: pcm16WavFixture([Array(4000).fill(0)], 48000) };
}

export function selectedHighRateOpusFixture() {
  const project = newProject(), path = 'assets/audio/tone.wav', sampleRate = 96000, frames = 16000;
  project.fps = 29.97;
  project.duration = 9;
  // Frame 4 starts 1,602 output samples after the start of the selected frame 3.
  project.assets = [{ id: 'tone', path, audio: { name: 'Tone', format: 'pcm16-wav', channels: 1, sampleRate, frames } }];
  setAudioClips(project, [{ id: 'tone-cue', assetId: 'tone', startFrame: 3, offsetSamples: 1, gain: 2,
    volumeEnvelope: [{ sample: 0, gain: .25 }, { sample: 1, gain: 1 }] }]);
  const tone = Array.from({ length: frames }, (_, i) => Math.round(4096 * Math.cos(2 * Math.PI * 523 * i / sampleRate)));
  return { project, tone, bytes: pcm16WavFixture([tone], sampleRate) };
}

export function verifyDenseEnvelopeWav(bytes: Uint8Array, selected = false) {
  const output = decodePcm16Wav(bytes);
  const start = selected ? 0 : 24000;
  expect(output).toMatchObject({ frames: selected ? 8000 : 192000, sampleRate: 96000 });
  expect(output.channels).toHaveLength(1);
  expect(output.channels[0].every((sample, i) => sample === (i === start ? .0625 : i > start && i < start + 8000 ? .25 : 0))).toBe(true);
}

export async function verifyDenseEnvelopeWaveforms(page: Page, project: Project) {
  const lane = page.locator('[data-waveform-state]');
  const rows = page.getByRole('img', { name: 'Timeline layer audio waveforms', exact: true });
  const layer = rows.locator(`[data-layer-audio="${project.layers[0].id}"]`);
  await expect(lane).toHaveAttribute('data-waveform-state', 'ready');
  await expect(rows).toHaveAttribute('data-layer-audio-state', 'ready');
  const expected = Array.from({ length: 36 }, (_, i) => `M${108.5 + i},18.00V23.00`).join('');
  await expect(lane.locator('[data-waveform-samples]')).toHaveAttribute('d', expected);
  await expect(layer.locator('[data-layer-audio-samples]')).toHaveAttribute('d', expected);
  await lane.getByRole('button', { name: 'Refresh audio waveform', exact: true }).click();
  await expect(lane.locator('[data-waveform-samples]')).toHaveAttribute('d', expected);
  await expect(layer.locator('[data-layer-audio-samples]')).toHaveAttribute('d', expected);
}

export async function verifyRepeatWaveform(page: Page, project: Project) {
  const lane = page.locator('[data-waveform-state]');
  const layer = page.locator(`[data-layer-audio="${project.layers[0].id}"]`);
  const sceneTicks = lane.locator('[data-waveform-repeat-marks]');
  const layerTicks = layer.locator('[data-layer-audio-repeat-marks]');
  const expectMarks = async (samples: number[], first: number, cellWidth: number) => {
    const path = samples.map(sample => `M${Number(((sample * project.fps / 48000 - first) * cellWidth).toFixed(2))},0v1`).join('');
    await expect(sceneTicks).toHaveAttribute('d', path);
    await expect(layerTicks).toHaveAttribute('d', path);
  };
  await expect(lane).toHaveAttribute('data-waveform-state', 'ready');
  await expectMarks([7203, 11203], 0, 18);
  const rail = page.getByLabel('Timeline scroll', { exact: true });
  await rail.evaluate(element => { element.scrollLeft = 5 * 18; });
  await expect(lane).toHaveAttribute('data-start-frame', '5');
  await expectMarks([11203], 5, 18);
  const timeline = page.getByLabel('Timeline frames', { exact: true });
  const box = (await timeline.boundingBox())!;
  // The layer list divider covers the first pixels of the frames (Dec 3), so point a little further in.
  await page.mouse.move(box.x + 12, box.y + 10);
  await page.mouse.wheel(0, -100);
  await expect.poll(() => rail.evaluate(element => element.scrollLeft)).toBe(5 * 24);
  await expectMarks([11203], 5, 24);

  await lane.getByRole('button', { name: 'Edit timeline audio clips', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit audio clips', exact: true });
  await dialog.getByLabel('Loop clip 1 to scene end', { exact: true }).check();
  await dialog.getByRole('button', { name: 'Apply audio clips', exact: true }).click();
  await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect(sceneTicks).toHaveAttribute('d', /^M47\.88,0v1M107\.82,0v1/);
  await expect.poll(async () => layerTicks.getAttribute('d')).toBe(await sceneTicks.getAttribute('d'));
  await timeline.press('Control+z');
  await expectMarks([11203], 5, 24);
}

export function streamExportFixture() {
  const project = newProject();
  project.fps = 20;
  project.duration = 14;
  const layer = project.layers[0];
  layer.keys = [0, 2, 10].map(frame => ({ frame, shapes: [] }));
  const path = 'assets/audio/stream.wav';
  const source = Array.from({ length: 5280 }, (_, i) => Math.round(16384 * Math.sin(i * 2 * Math.PI * 450 / 48000)));
  project.assets = [{ id: 'tone', path, audio: {
    name: 'Tone', format: 'pcm16-wav', sampleRate: 48000, channels: 1, frames: source.length,
  } }];
  setAudioClips(project, [{ id: 'stream', assetId: 'tone', layerId: layer.id, startFrame: 2, startMode: 'stream',
    offsetSamples: 240, endSamples: 5040, gain: .75, loopToEnd: true,
    leftVolumeEnvelope: [{ sample: 0, gain: .8 }, { sample: 4799, gain: .2 }],
    rightVolumeEnvelope: [{ sample: 0, gain: .2 }, { sample: 4799, gain: .8 }],
  }]);
  return { project, path, source, bytes: pcm16WavFixture([source], 48000) };
}

export function verifyStreamWav(bytes: Uint8Array, source: number[], first: number, frames: number) {
  const wav = decodePcm16Wav(bytes);
  expect(wav).toMatchObject({ frames, sampleRate: 48000 });
  expect(wav.channels).toHaveLength(2);
  for (const [side, samples] of wav.channels.entries()) {
    let maxSampleError = 0, silencePeak = 0;
    for (const [index, sample] of samples.entries()) {
      const age = first + index - 4800;
      if (age < 0 || age >= 19200) {
        silencePeak = Math.max(silencePeak, Math.abs(sample));
        continue;
      }
      const phase = age % 4800;
      const gain = side === 0 ? .8 - .6 * phase / 4799 : .2 + .6 * phase / 4799;
      const expected = Math.round(Math.fround(source[240 + phase] * .75 * gain / 32768) * 32768);
      maxSampleError = Math.max(maxSampleError, Math.abs(sample * 32768 - expected));
    }
    expect(silencePeak).toBe(0);
    expect(maxSampleError).toBeLessThanOrEqual(1);
  }
}

export async function verifyStreamOpus(page: Page, encoded: readonly number[], source: number[], first: number, frames: number) {
  const decoded = await page.evaluate(async ({ encoded, first, source }) => {
    const audio = await new OfflineAudioContext(2, 1, 48000).decodeAudioData(Uint8Array.from(encoded).buffer);
    const errors = [], leadingErrors = [], silentPeaks = [];
    for (let channel = 0; channel < audio.numberOfChannels; channel++) {
      const data = audio.getChannelData(channel);
      let error = 0, energy = 0, leadingError = 0, leadingEnergy = 0, silentPeak = 0;
      for (let i = 0; i < data.length; i++) {
        const age = first + i - 4800;
        if (age < -960 || age >= 20160) silentPeak = Math.max(silentPeak, Math.abs(data[i]));
        if (age < 0 || age >= 19200) continue;
        const phase = age % 4800, fraction = phase / 4799;
        const gain = channel === 0 ? .8 - .6 * fraction : .2 + .6 * fraction;
        const expected = source[240 + phase] * .75 * gain / 32768;
        if (first && i < 480) {
          leadingError += (data[i] - expected) ** 2;
          leadingEnergy += expected ** 2;
        }
        if (phase < 480 || phase >= 4320) continue;
        error += (data[i] - expected) ** 2;
        energy += expected ** 2;
      }
      errors.push(Math.sqrt(error / energy));
      if (leadingEnergy) leadingErrors.push(Math.sqrt(leadingError / leadingEnergy));
      silentPeaks.push(silentPeak);
    }
    return { frames: audio.length, rate: audio.sampleRate, channels: audio.numberOfChannels, errors, leadingErrors, silentPeaks };
  }, { encoded, first, source });
  expect(decoded).toMatchObject({ frames, rate: 48000, channels: 2 });
  for (const error of decoded.errors) expect(error).toBeLessThan(.15);
  if (first) expect(decoded.leadingErrors).toHaveLength(2);
  for (const error of decoded.leadingErrors) expect(error).toBeLessThan(.25);
  for (const peak of decoded.silentPeaks) expect(peak).toBeLessThan(.015);
}
