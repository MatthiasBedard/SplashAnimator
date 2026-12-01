import { expect, type Page } from '@playwright/test';
import type { Project } from '../packages/document/src';
import { audioFadeFixture } from './audio-fade-preset';

export function keyframeAudioFixture(withOverlap = false) {
  const { project, bytes } = audioFadeFixture();
  if (withOverlap) project.audioClips = [{ id: 'earlier', assetId: 'tone', startFrame: 0, offsetSamples: 0, gain: .5 }];
  else delete project.audioClips;
  const layer = project.layers[0];
  layer.name = 'Sound layer';
  layer.keys.push({ frame: 3, shapes: [] });
  project.layers.push({ ...layer, id: 'locked-layer', name: 'Locked layer', locked: true, keys: [{ frame: 0, shapes: [] }] });
  return { project, bytes };
}

export async function placeSoundAtSelectedKeyframe(page: Page, source: Project, idle = false) {
  const timeline = page.getByLabel('Timeline frames', { exact: true });
  const panel = page.locator('[data-keyframe-properties]');
  const sound = panel.getByLabel('Library sound', { exact: true });
  const place = panel.getByRole('button', { name: 'Add sound', exact: true });
  const sync = panel.getByRole('combobox', { name: 'Sound sync mode', exact: true });
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  const cell = (frame: number, y = 68) => timeline.click({ position: { x: 18 * frame + 8, y } });

  await cell(0, 40);
  await expect(panel).toContainText('1 · Locked layer');
  await expect(sound).toBeDisabled();
  await expect(place).toBeDisabled();
  if (idle) await expect(sync).toBeDisabled();

  await cell(0);
  await sound.selectOption('tone');
  if (idle) {
    await expect(sync).toHaveValue('overlap');
    await sync.selectOption('if-idle');
  }
  await cell(3);
  await expect(panel).toContainText('4 · Sound layer');
  await expect(sound).toHaveValue('');
  await expect(place).toBeDisabled();
  await sound.selectOption('tone');
  if (idle) {
    await expect(sync).toHaveValue('overlap');
    await sync.selectOption('if-idle');
  }
  await place.press('Enter');
  await expect(sound).toBeFocused();
  await expect(sound).toHaveValue('');
  if (idle) await expect(sync).toHaveValue('overlap');
  const expected = await read();
  expect(expected).toEqual({ ...source, schemaVersion: idle ? 74 : source.schemaVersion, audioClips: [...(source.audioClips ?? []), {
    id: expect.any(String), assetId: 'tone', layerId: source.layers[0].id,
    startFrame: 3, offsetSamples: 0, gain: 1,
    ...(idle ? { startMode: 'if-idle' } : {}),
  }] });

  const edit = panel.getByRole('button', { name: 'Edit audio clip: Tone', exact: true });
  await expect(edit).toBeVisible();
  await timeline.press('Control+z');
  expect(await read()).toEqual(source);
  await expect(edit).toHaveCount(0);
  await timeline.press('Control+Shift+z');
  expect(await read()).toEqual(expected);
  if (idle) {
    await expect(page.getByLabel('Visible audio clips at current frame')).toHaveAttribute('title', /sound already playing/);
  }
  await edit.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Edit audio clips', exact: true });
  const number = expected.audioClips!.length;
  await expect(dialog.getByLabel(`Clip ${number} start frame`, { exact: true })).toHaveValue('4');
  await expect(dialog.getByRole('combobox', { name: `Clip ${number} timeline layer`, exact: true })).toHaveValue(source.layers[0].id);
  if (idle) await expect(dialog.getByRole('checkbox', { name: `Start clip ${number} only if this sound is idle`, exact: true })).toBeChecked();
  await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect(edit).toBeFocused();
  expect(await read()).toEqual(expected);
  if (idle) {
    const clipSync = panel.getByRole('combobox', { name: 'Sound sync for Tone', exact: true });
    await expect(clipSync).toHaveValue('if-idle');
    await clipSync.focus();
    await clipSync.selectOption('overlap');
    await expect(clipSync).toBeFocused();
    const overlapping = { ...expected, audioClips: expected.audioClips!.map(clip => {
      if (clip.id !== expected.audioClips!.at(-1)!.id) return clip;
      const updated = { ...clip };
      delete updated.startMode;
      return updated;
    }) };
    await expect.poll(read).toEqual(overlapping);
    const currentAudio = page.getByLabel('Visible audio clips at current frame');
    await expect(currentAudio).not.toHaveAttribute('title', /sound already playing/);
    await clipSync.selectOption('if-idle');
    await expect.poll(read).toEqual(expected);
    await expect(currentAudio).toHaveAttribute('title', /sound already playing/);
    await timeline.press('Control+z');
    await expect(clipSync).toHaveValue('overlap');
    await expect.poll(read).toEqual(overlapping);
    await timeline.press('Control+Shift+z');
    await expect(clipSync).toHaveValue('if-idle');
    await expect.poll(read).toEqual(expected);
  }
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
export function keyframeVolumeFixture() {
  const { project, bytes } = keyframeAudioFixture(true);
  const cue = { assetId: 'tone', startFrame: 3, offsetSamples: 0, gain: .5 };
  const layerId = project.layers[0].id;
  project.audioClips = [
    { ...cue, id: 'keep', layerId },
    { ...cue, id: 'chosen', layerId, gain: -.25, offsetSamples: 400, endSamples: 2400, repeatCount: 2 },
    { ...cue, id: 'locked', layerId: project.layers[1].id, startFrame: 0, gain: 0 },
  ];
  return { project, bytes };
}

export async function changeKeyframeClipVolume(page: Page, source: Project) {
  const timeline = page.getByLabel('Timeline frames', { exact: true });
  const panel = page.locator('[data-keyframe-properties]');
  const input = (name: string) => panel.getByRole('spinbutton', { name: `Volume (%) for ${name}`, exact: true });
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1') ?? 'null')?.project as Project | undefined);
  await timeline.click({ position: { x: 8, y: 40 } });
  await expect(input('Tone')).toBeDisabled();
  await expect(panel.getByRole('combobox', { name: 'Sound sync for Tone', exact: true })).toBeDisabled();
  await timeline.click({ position: { x: 62, y: 68 } });
  const target = input('Tone (clip 2)');
  await expect(target).toHaveValue('25', { timeout: 4000 });

  const recoveryBefore = await read();
  await target.fill('1601');
  await target.press('Enter');
  await expect(panel.getByRole('alert')).toHaveText('Enter a volume from 0% to 1600%.');
  await expect(target).toHaveValue('25');
  expect(await read()).toEqual(recoveryBefore);
  await target.fill('85');
  await target.press('Escape');
  await expect(target).toHaveValue('25');
  expect(await read()).toEqual(recoveryBefore);

  await target.fill('75');
  await target.press('Enter');
  await expect(target).toBeFocused();
  const expected = { ...source, audioClips: source.audioClips!.map(clip => clip.id === 'chosen' ? { ...clip, gain: -.75 } : clip) };
  await expect.poll(read).toEqual(expected);
  await expect(input('Tone (clip 1)')).toHaveValue('50');
  await target.press('Tab');
  await timeline.press('Control+z');
  await expect.poll(read).toEqual(source);
  await expect(target).toHaveValue('25');
  await timeline.press('Control+Shift+z');
  await expect.poll(read).toEqual(expected);
  await expect(target).toHaveValue('75');
  await target.fill('68.75');
  await target.press('Tab');
  await expect.poll(read).toEqual({
    ...expected, audioClips: expected.audioClips.map(clip => clip.id === 'chosen' ? { ...clip, gain: -.6875 } : clip),
  });
  await timeline.press('Control+z');
  await expect.poll(read).toEqual(expected);
  await expect(target).toHaveValue('75');
  return expected;
}
