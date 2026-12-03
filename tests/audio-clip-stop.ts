import { openTimelineAudioMenu } from './timeline-audio-menu';
import { expect, type Page } from '@playwright/test';
import { newLayer } from '../packages/document/src';
import type { Project } from '../packages/document/src';
import { audioFadeFixture } from './audio-fade-preset';

export function audioClipStopFixture() {
  const { project, bytes } = audioFadeFixture();
  Object.assign(project.audioClips![0], { layerId: project.layers[0].id, fadeInSamples: 800, fadeOutSamples: 200 });
  return { project, bytes };
}

export function savedAudioStopFixture() {
  const { project, bytes } = audioClipStopFixture();
  project.schemaVersion = 73;
  project.duration = 84;
  project.fps = 29.97;
  project.audioClips![0].playbackFrames = 8;
  return { project, bytes };
}

export async function verifyStoppedWaveform(page: Page, project: Project, x: number) {
  const layer = page.locator(`[data-layer-audio="${project.layers[0].id}"]`);
  await expect(layer.locator('[data-layer-audio-stop-frame="12"]')).toHaveAttribute('x', String(x));
  await expect(page.locator('[data-waveform-stop-frame="12"]')).toHaveAttribute('x', String(x));
}

export function audioAssetStopFixture(locked = false, keyframe = false) {
  const { project, bytes } = audioClipStopFixture();
  if (keyframe) project.layers[0].keys.push({ frame: 11, shapes: [] });
  const other = newLayer('Other sound layer');
  other.locked = locked;
  project.layers.push(other);
  project.assets.push({ ...project.assets[0], id: 'different', path: 'assets/audio/different.wav', audio: { ...project.assets[0].audio! } });
  project.audioClips!.push(
    { id: 'other', layerId: other.id, assetId: 'tone', startFrame: 5, offsetSamples: 0, repeatCount: 3, gain: .25 },
    { id: 'scene', assetId: 'tone', startFrame: 6, offsetSamples: 0, loopToEnd: true, gain: .25 },
    { id: 'restart', layerId: other.id, assetId: 'tone', startFrame: 11, offsetSamples: 0, gain: .5 },
    { id: 'different', layerId: other.id, assetId: 'different', startFrame: 9, offsetSamples: 0, gain: .125 },
  );
  return { project, bytes };
}

export async function stopSoundAcrossLayers(page: Page, project: Project, locked = false, keyframe = false) {
  const timeline = page.getByLabel('Timeline frames', { exact: true });
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  if (keyframe) {
    await timeline.click({ position: { x: 11 * 18 + 8, y: 68 } });
    const panel = page.locator('[data-keyframe-properties]');
    const sync = panel.getByLabel('Sound sync mode', { exact: true });
    const sound = panel.getByLabel('Library sound', { exact: true });
    await sync.selectOption('stop', { timeout: 5000 });
    const stop = panel.getByRole('button', { name: 'Stop sound', exact: true });
    await expect(stop).toBeDisabled();
    await sound.selectOption('tone');
    await stop.press('Enter');
    if (!locked) {
      await expect(sound).toBeFocused();
      await expect(sound).toHaveValue('');
      await expect(sync).toHaveValue('overlap');
    }
  } else {
    await openTimelineAudioMenu(timeline, { x: 11 * 18 + 8, y: 68 });
    await page.getByRole('menuitem', { name: 'Stop all clips for Tone here', exact: true }).click({ timeout: 5000 });
  }
  if (locked) {
    await expect(page.getByText(/Unlock the affected layers before stopping this sound/)).toBeVisible();
    expect(await read()).toEqual(project);
    return project;
  }
  const expected: Project = { ...project, schemaVersion: 73, audioClips: project.audioClips!.map((clip, index) =>
    index < 3 ? { ...clip, playbackFrames: 11 - clip.startFrame } : clip) };
  expect(await read()).toEqual(expected);
  await timeline.press('Control+z');
  expect(await read()).toEqual(project);
  await timeline.press('Control+Shift+z');
  expect(await read()).toEqual(expected);
  return expected;
}

export async function stopClipDuringRepeat(page: Page, project: Project) {
  const timeline = page.getByLabel('Timeline frames', { exact: true });
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  await openTimelineAudioMenu(timeline, { x: 11 * 18 + 8, y: 40 });
  await page.getByRole('menuitem', { name: 'Stop audio clip here: Tone', exact: true }).click({ timeout: 5000 });
  const expected = { ...project, schemaVersion: 73 as const, audioClips: [{ ...project.audioClips![0], playbackFrames: 8 }] };
  expect(await read()).toEqual(expected);
  await timeline.press('Control+z');
  expect(await read()).toEqual(project);
  await timeline.press('Control+Shift+z');
  expect(await read()).toEqual(expected);
  return expected;
}
