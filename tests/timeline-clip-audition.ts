import { openTimelineAudioMenu } from './timeline-audio-menu';
import { expect, type Locator, type Page } from '@playwright/test';
import { newProject, type Project } from '../packages/document/src';
import { pcm16WavFixture } from './wav-fixture';

export function timelineClipAuditionFixture(fromKeyframe = false) {
  const project = newProject();
  Object.assign(project, { duration: 24, fps: 24, schemaVersion: 71, audioMasterGain: .5 });
  if (fromKeyframe) {
    project.layers[0].locked = true;
    project.layers[0].keys.push({ frame: 3, shapes: [] });
  }
  const source = Array.from({ length: 5000 }, (_, i) =>
    Math.round(16384 * Math.sin(2 * Math.PI * 441 * i / 48000)),
  );
  const bytes = pcm16WavFixture([source], 48000);
  project.assets = [{ id: 'tone', path: 'assets/audio/tone.wav', audio: {
    name: 'Tone', format: 'pcm16-wav', frames: source.length, sampleRate: 48000, channels: 1,
  } }];
  const clip = { id: 'layer-clip', assetId: 'tone',
    startFrame: 3, offsetSamples: 400, endSamples: 4400, repeatCount: 2, gain: .6,
    solo: true, fadeInSamples: 80, fadeOutSamples: 160, balance: -.5 };
  project.audioClips = [
    { ...clip, layerId: project.layers[0].id },
    { ...clip, id: 'scene-clip', solo: false, gain: .8, balance: .5 },
  ];
  return { project, bytes, source };
}

export function highRateClipAuditionFixture() {
  const project = newProject();
  project.schemaVersion = 63;
  const source = [0, 16384, 0];
  const bytes = pcm16WavFixture([source], 96000);
  project.assets = [{ id: 'impulse', path: 'assets/audio/impulse.wav', audio: {
    name: 'Impulse', format: 'pcm16-wav', frames: source.length, channels: 1, sampleRate: 96000,
  } }];
  project.audioClips = [{ id: 'short', assetId: 'impulse', layerId: project.layers[0].id,
    startFrame: 3, offsetSamples: 1, endSamples: 2, gain: .5 }];
  return { project, bytes, source };
}

export async function prepareHighRateClipAudition(page: Page, project: Project) {
  const wave = page.locator(`[data-layer-audio="${project.layers[0].id}"] [data-layer-audio-samples]`);
  await expect(wave).toHaveAttribute('d', 'M54.5,18.00V23.00');
  const timeline = page.getByLabel('Timeline frames', { exact: true });
  await openTimelineAudioMenu(timeline, { x: 3 * 18 + 8, y: 40 });
  const action = page.getByRole('menuitem', { name: 'Preview audio clip: Impulse…', exact: true });
  await expect(action).toBeVisible();
  await action.click();
  const preview = page.getByRole('dialog', { name: 'Preview audio', exact: true });
  await expect(preview.getByLabel('Audio range first frame')).toHaveValue('4');
  await expect(preview.getByLabel('Audio range last frame')).toHaveValue('4');
  await expect(preview.getByRole('combobox', { name: 'Audio output sample rate' }).locator('option:checked'))
    .toHaveText('Automatic (96000 Hz)');
  await preview.getByRole('button', { name: 'Prepare audio', exact: true }).click();
  await expect(preview.getByText(/Audio prepared. Playback starts/)).toBeVisible();
  return { timeline, preview };
}

export async function playHighRateClipAudition(page: Page, preview: Locator) {
  await page.evaluate(() => {
    const Base = window.AudioContext;
    Reflect.set(window, 'impulseContexts', [] as AudioContext[]);
    window.AudioContext = class extends Base {
      constructor(options?: AudioContextOptions) {
        super(options);
        Reflect.get(window, 'impulseContexts').push(this);
      }
      override createBufferSource() {
        const node = super.createBufferSource();
        Reflect.set(window, 'impulseNode', node);
        return node;
      }
    };
  });
  await preview.getByLabel('Loop prepared range').check();
  await preview.getByRole('button', { name: 'Play audio', exact: true }).click();
  await expect(preview.getByRole('status')).toHaveText('Playing audio.');
  const played = await page.evaluate(() => {
    const buffer = (Reflect.get(window, 'impulseNode') as AudioBufferSourceNode).buffer!;
    const samples = buffer.getChannelData(0);
    return { frames: buffer.length, rate: buffer.sampleRate, channels: buffer.numberOfChannels,
      exact: samples.every((sample, index) => sample === (index === 0 ? .25 : 0)) };
  });
  expect(played).toEqual({ frames: 4000, rate: 96000, channels: 1, exact: true });
  await preview.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (Reflect.get(window, 'impulseContexts') as AudioContext[])
    .map(context => context.state))).toEqual(['closed']);
}

export async function verifyTimelineClipAudition(page: Page, project: Project, source: number[], fromKeyframe = false) {
  const before = await page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
  await page.evaluate(() => {
    const Base = window.AudioContext;
    const contexts: AudioContext[] = [], nodes: AudioBufferSourceNode[] = [];
    Reflect.set(window, 'clipAuditionContexts', contexts);
    Reflect.set(window, 'clipAuditionNodes', nodes);
    window.AudioContext = class extends Base {
      constructor(options?: AudioContextOptions) { super(options); contexts.push(this); }
      override createBufferSource() {
        const node = super.createBufferSource();
        nodes.push(node);
        return node;
      }
    };
  });
  for (const index of fromKeyframe ? [0] : [0, 1]) {
    const clip = project.audioClips![index];
    const surface = index === 0 ? page.getByLabel('Timeline frames', { exact: true }) :
      page.getByRole('slider', { name: 'Audio waveform timeline position' });
    let origin = surface;
    if (fromKeyframe) {
      await surface.click({ position: { x: 3 * 18 + 8, y: 40 } });
      const panel = page.locator('[data-keyframe-properties]');
      await expect(panel.getByRole('button', { name: 'Edit audio clip: Tone', exact: true })).toBeDisabled();
      await expect(panel.getByRole('button', { name: 'Remove audio clip: Tone', exact: true })).toBeDisabled();
      origin = panel.getByRole('button', { name: 'Preview audio clip: Tone', exact: true });
      await origin.press('Enter', { timeout: 4000 });
    } else {
      await openTimelineAudioMenu(surface, { x: 3 * 18 + 8, y: index === 0 ? 40 : 16 });
      await page.getByRole('menuitem', { exact: true,
        name: index === 0 ? 'Preview audio clip: Tone…' : 'Preview audio clip: Tone (clip 2)…',
      }).click({ timeout: 4000 });
    }
    const dialog = page.getByRole('dialog', { name: 'Preview audio', exact: true });
    await expect(dialog.getByRole('heading', { name: /^Preview audio clip/ })).toBeVisible();
    await expect(dialog.getByLabel('Audio range first frame')).toHaveValue('4');
    await expect(dialog.getByLabel('Audio range last frame')).toHaveValue('7');
    await expect(dialog.getByLabel('Audio seek frame', { exact: true })).toHaveValue('4');
    await expect(dialog.getByLabel('Use project folder WAV files')).toBeChecked();
    if (index === 1) {
      await dialog.getByLabel('Use project folder WAV files').uncheck();
      await dialog.getByLabel('WAV for assets/audio/tone.wav', { exact: true }).setInputFiles({
        name: 'tone.wav', mimeType: 'audio/wav', buffer: Buffer.from(pcm16WavFixture([source], 48000)),
      });
    }
    await dialog.getByRole('button', { name: 'Prepare audio', exact: true }).click();
    await expect(dialog.getByText(/Audio prepared. Playback starts/)).toBeVisible();
    expect(await page.evaluate(() => Reflect.get(window, 'clipAuditionContexts').length)).toBe(index);
    await dialog.getByLabel('Loop prepared range', { exact: true }).check();
    await dialog.getByRole('button', { name: 'Play audio', exact: true }).click();
    await expect(dialog.getByRole('status')).toHaveText('Playing audio.');
    const actual = await page.evaluate(({ source, gain, balance }) => {
      const nodes: AudioBufferSourceNode[] = Reflect.get(window, 'clipAuditionNodes');
      const buffer = nodes.at(-1)!.buffer!;
      let error = 0;
      for (const channel of [0, 1]) {
        const samples = buffer.getChannelData(channel);
        const pan = channel === 0 ? 1 - Math.max(balance, 0) : 1 + Math.min(balance, 0);
        for (let index = 0; index < samples.length; index++) {
          const phase = index % 4000;
          const envelope = Math.min(1, phase / 79) * Math.min(1, (3999 - phase) / 159);
          const target = source[400 + phase] / 32768 * .5 * gain * pan * envelope;
          error = Math.max(error, Math.abs(target - samples[index]));
        }
      }
      return { channels: buffer.numberOfChannels, frames: buffer.length, rate: buffer.sampleRate, error };
    }, { source, gain: clip.gain, balance: clip.balance! });
    expect(actual).toMatchObject({ frames: 8000, channels: 2, rate: 48000 });
    expect(actual.error).toBeLessThan(.000001);
    await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
    await expect(origin).toBeFocused();
    await expect.poll(() => page.evaluate(() =>
      (Reflect.get(window, 'clipAuditionContexts') as AudioContext[]).map(context => context.state),
    )).toEqual(Array(index + 1).fill('closed'));
  }
  expect(await page.evaluate(() => localStorage.getItem('splash-recovery-v1'))).toBe(before);
}
