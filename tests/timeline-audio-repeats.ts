import { expect, type Page } from '@playwright/test';
import { newProject, type Project } from '../packages/document/src';
import { pcm16WavFixture } from './wav-fixture';

export function repeatWaveformFixture() {
  const project = newProject();
  project.duration = 84;
  project.fps = 29.97;
  project.schemaVersion = 70;
  const bytes = pcm16WavFixture([Array.from({ length: 5600 }, (_, i) => i === 800 ? 16384 : -8192)], 48000);
  project.assets = [{ id: 'tone', path: 'assets/audio/tone.wav',
    audio: { name: 'Tone', format: 'pcm16-wav', frames: 5600, channels: 1, sampleRate: 48000 } }];
  project.audioClips = [{ id: 'loop', assetId: 'tone', layerId: project.layers[0].id,
    startFrame: 2, offsetSamples: 800, endSamples: 4800, repeatCount: 3, gain: 1 }];
  return { project, bytes };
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
  await page.mouse.move(box.x + 1, box.y + 10);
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
