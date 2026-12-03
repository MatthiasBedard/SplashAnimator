import { expect, type Page } from '@playwright/test';
import { newLayer, type Project } from '../packages/document/src';
import { audioFadeFixture } from './audio-fade-preset';
import { pcm16WavFixture } from './wav-fixture';
import { showAudioClipSection } from './audio-clip-section';

export function timelineStartFixture(highRate = false) {
  const { project, bytes } = audioFadeFixture();
  project.schemaVersion = 73;
  const secondLayer = newLayer('Responses');
  project.layers.push(secondLayer);
  Object.assign(project.audioClips![0], { layerId: project.layers[0].id, playbackFrames: 8 });
  project.audioClips!.push(
    { id: 'early', layerId: secondLayer.id, assetId: 'tone', startFrame: 5, offsetSamples: 0, gain: .25 },
    { id: 'after-stop', layerId: secondLayer.id, assetId: 'tone', startFrame: 11, offsetSamples: 0, gain: .5 },
  );
  if (highRate) {
    project.assets[0].audio!.sampleRate = 96000;
    const clip = project.audioClips![0];
    Object.assign(clip, { startFrame: 5, offsetSamples: 1, endSamples: 2 });
    delete clip.playbackFrames;
    delete clip.repeatCount;
    const samples = Array<number>(4000).fill(16384);
    samples[1] = 8192;
    return { project, bytes: pcm16WavFixture([samples], 96000) };
  }
  return { project, bytes };
}

export async function enableTimelineStarts(page: Page, project: Project) {
  const control = page.getByRole('button', { name: 'Control', exact: true });
  await control.click();
  await page.getByRole('button', { name: 'Edit audio clips...', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit audio clips', exact: true });
  for (const number of [2, 3]) {
    await showAudioClipSection(page,'Clip settings',number);
    await dialog.getByLabel(`Clip ${number} sync mode`,{exact:true}).selectOption('if-idle');
  }
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  await dialog.getByRole('button', { name: 'Apply audio clips', exact: true }).click();
  await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
  const expected: Project = { ...project, schemaVersion: 74, audioClips: project.audioClips!.map((clip, index) =>
    index === 0 ? clip : { ...clip, startMode: 'if-idle' }) };
  await expect.poll(read).toEqual(expected);
  const timeline = page.getByLabel('Timeline frames', { exact: true });
  await timeline.press('Control+z');
  expect(await read()).toEqual(project);
  await timeline.press('Control+Shift+z');
  expect(await read()).toEqual(expected);
  const frame = project.audioClips![1].startFrame;
  await timeline.click({ position: { x: frame * 18 + 8, y: 40 } });
  await expect(page.getByLabel('Visible audio clips at current frame')).toHaveAttribute('title', /sound already playing/);
  const responseAudio = page.locator(`[data-layer-audio="${project.layers[1].id}"]`);
  await expect(responseAudio).toHaveAttribute('aria-label', /Tone \[sound already playing\]/);
  await expect(responseAudio.locator('[data-layer-audio-silent]')).toHaveAttribute('d', /^M90,2H/);
  return expected;
}
