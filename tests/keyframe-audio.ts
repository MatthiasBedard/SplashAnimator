import { expect, type Page } from '@playwright/test';
import type { Project } from '../packages/document/src';
import { audioFadeFixture } from './audio-fade-preset';

export function keyframeAudioFixture() {
  const { project, bytes } = audioFadeFixture();
  delete project.audioClips;
  const layer = project.layers[0];
  layer.name = 'Sound layer';
  layer.keys.push({ frame: 3, shapes: [] });
  project.layers.push({ ...layer, id: 'locked-layer', name: 'Locked layer', locked: true, keys: [{ frame: 0, shapes: [] }] });
  return { project, bytes };
}

export async function placeSoundAtSelectedKeyframe(page: Page, source: Project) {
  const timeline = page.getByLabel('Timeline frames', { exact: true });
  const panel = page.locator('[data-keyframe-properties]');
  const sound = panel.getByLabel('Library sound', { exact: true });
  const place = panel.getByRole('button', { name: 'Add sound', exact: true });
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  const cell = (frame: number, y = 68) => timeline.click({ position: { x: 18 * frame + 8, y } });

  await cell(0, 40);
  await expect(panel).toContainText('1 · Locked layer');
  await expect(sound).toBeDisabled();
  await expect(place).toBeDisabled();

  await cell(0);
  await sound.selectOption('tone');
  await cell(3);
  await expect(panel).toContainText('4 · Sound layer');
  await expect(sound).toHaveValue('');
  await expect(place).toBeDisabled();
  await sound.selectOption('tone');
  await place.press('Enter');
  await expect(sound).toBeFocused();
  await expect(sound).toHaveValue('');
  const expected = await read();
  expect(expected).toEqual({ ...source, audioClips: [{
    id: expect.any(String), assetId: 'tone', layerId: source.layers[0].id,
    startFrame: 3, offsetSamples: 0, gain: 1,
  }] });

  const edit = panel.getByRole('button', { name: 'Edit audio clip: Tone', exact: true });
  await expect(edit).toBeVisible();
  await timeline.press('Control+z');
  expect(await read()).toEqual(source);
  await expect(edit).toHaveCount(0);
  await timeline.press('Control+Shift+z');
  expect(await read()).toEqual(expected);
  await edit.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Edit audio clips', exact: true });
  await expect(dialog.getByLabel('Clip 1 start frame', { exact: true })).toHaveValue('4');
  await expect(dialog.getByRole('combobox', { name: 'Clip 1 timeline layer', exact: true })).toHaveValue(source.layers[0].id);
  await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect(edit).toBeFocused();
  expect(await read()).toEqual(expected);
  return expected;
}

export async function removeSoundAtSelectedKeyframe(page: Page, source: Project, clipId: string, name: string) {
  const panel = page.locator('[data-keyframe-properties]');
  const sound = panel.getByLabel('Library sound', { exact: true });
  const remove = panel.getByRole('button', { name: `Remove audio clip: ${name}`, exact: true });
  const timeline = page.getByLabel('Timeline frames', { exact: true });
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  const expected = { ...source };
  const retained = source.audioClips!.filter(clip => clip.id !== clipId);
  if (retained.length) expected.audioClips = retained;
  else delete expected.audioClips;

  await expect(remove).toBeVisible();
  await sound.selectOption('tone');
  await remove.press('Enter');
  await expect(sound).toBeFocused();
  await expect(sound).toHaveValue('tone');
  expect(await read()).toEqual(expected);
  await expect(remove).toHaveCount(0);
  await timeline.press('Control+z');
  expect(await read()).toEqual(source);
  await expect(remove).toBeVisible();
  await timeline.press('Control+Shift+z');
  expect(await read()).toEqual(expected);
  await expect(remove).toHaveCount(0);
  return expected;
}
