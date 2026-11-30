import { expect, type Page } from '@playwright/test';
import type { Project } from '../packages/document/src';
import { audioFadeFixture } from './audio-fade-preset';

export function audioClipStopFixture() {
  const { project, bytes } = audioFadeFixture();
  Object.assign(project.audioClips![0], { layerId: project.layers[0].id, fadeInSamples: 800, fadeOutSamples: 200 });
  return { project, bytes };
}

export async function stopClipDuringRepeat(page: Page, project: Project) {
  const timeline = page.getByLabel('Timeline frames', { exact: true });
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  await timeline.click({ button: 'right', position: { x: 11 * 18 + 8, y: 40 } });
  await page.getByRole('menuitem', { name: 'Stop audio clip here: Tone', exact: true }).click({ timeout: 5000 });
  const expected = { ...project, schemaVersion: 73 as const, audioClips: [{ ...project.audioClips![0], playbackFrames: 8 }] };
  expect(await read()).toEqual(expected);
  await timeline.press('Control+z');
  expect(await read()).toEqual(project);
  await timeline.press('Control+Shift+z');
  expect(await read()).toEqual(expected);
  return expected;
}
