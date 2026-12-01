import { expect, type Page } from '@playwright/test';
import { newLayer, newProject, type Project } from '../packages/document/src';
import { pcm16WavFixture } from './wav-fixture';

export function libraryAudioPlacementFixture(name?: string) {
  const project = newProject(name);
  project.layers[0].name = 'Sound placement';
  project.layers.push({ ...newLayer('Locked sounds'), locked: true });
  project.assets = [
    { id: 'bell', path: 'assets/audio/bell.wav', audio: { name: 'Bell', format: 'pcm16-wav', sampleRate: 8000, channels: 1, frames: 800 } },
    { id: 'drum', path: 'assets/audio/drum.wav', audio: { name: 'Drum', format: 'pcm16-wav', sampleRate: 8000, channels: 2, frames: 800 } },
  ];
  const constant = (value: number) => Array<number>(800).fill(value);
  const files = [pcm16WavFixture([constant(4096)]), pcm16WavFixture([constant(8192), constant(-8192)])];
  return { project, files };
}

export async function placeLibraryAudioSelection(page: Page, original: Project) {
  const timeline = page.getByLabel('Timeline frames', { exact: true });
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1') ?? 'null')?.project as Project | undefined);
  const bell = page.getByRole('option', { name: 'Library item Bell', exact: true });
  const drum = page.getByRole('option', { name: 'Library item Drum', exact: true });
  const place = page.getByRole('menuitem', { name: 'Place selected audio on timeline', exact: true });
  const selectFrame = (y: number) => timeline.click({ position: { x: 6 * 18 + 8, y } });

  const before = await read();
  await selectFrame(40);
  await bell.click();
  await drum.click({ modifiers: ['Control'] });
  await drum.press('Shift+F10');
  await expect(place).toBeDisabled();
  await page.keyboard.press('Escape');
  expect(await read()).toEqual(before);

  await selectFrame(68);
  await drum.press('Shift+F10');
  await expect(place).toBeEnabled();
  await place.press('Enter');
  await expect(drum).toBeFocused();
  await expect(bell).toHaveAttribute('aria-selected', 'true');
  await expect(drum).toHaveAttribute('aria-selected', 'true');
  const audioClips = original.assets.map(asset => ({
    id: expect.any(String), assetId: asset.id, startFrame: 6, layerId: original.layers[0].id,
    offsetSamples: 0, gain: 1,
  }));
  const expected = { ...original, schemaVersion: Math.max(63, original.schemaVersion), audioClips };
  await expect.poll(read).toEqual(expected);
  const placed = await read();
  if (!placed) throw Error('Missing project recovery after audio placement.');
  await timeline.press('Control+z');
  await expect.poll(read).toEqual(original);
  await timeline.press('Control+Shift+z');
  await expect.poll(read).toEqual(placed);
  return placed;
}
