import { expect, type Page } from '@playwright/test';
import { newProject, type Vector } from '../packages/document/src';
import { pcm16WavFixture } from './wav-fixture';
import { installMovieAudioClock } from './test-movie-audio';

export function buttonSoundFixture(name = 'Button sound test') {
  const project = newProject(name);
  const shape: Vector = { id: 'button-art', kind: 'rectangle', x: 10, y: 10, width: 60, height: 60,
    fill: '#6622cc', stroke: '#000000', strokeWidth: 0, rotation: 0, points: [] };
  const path = 'assets/audio/beep.wav';
  project.assets = [{ id: 'beep', path, audio: { name: 'Beep', format: 'pcm16-wav', sampleRate: 8000, channels: 1, frames: 5 } }];
  project.symbols = [{ id: 'button', name: 'Sound button', width: 80, height: 80, shapes: [shape],
    buttonStates: { up: 0, over: 1, down: 2, hit: 3 }, timeline: { duration: 4, keys: [] } }];
  const bytes = pcm16WavFixture([[0, 4096, -8192, 8192, 0]]);
  return { project, path, bytes };
}

export async function openButtonSoundTools(page: Page) {
  await page.getByRole('option', { name: 'Library item Sound button', exact: true }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Edit timeline', exact: true }).click();
  await page.getByRole('button', { name: 'Timeline tools…', exact: true }).click();
  return page.getByRole('dialog', { name: 'Symbol timeline', exact: true });
}

export async function verifyButtonSoundAuthoring(page: Page, timeline: ReturnType<Page['getByRole']>) {
  const sound = timeline.getByLabel('Button down sound', { exact: true });
  await expect(sound).toHaveValue('', { timeout: 3000 });
  await sound.selectOption('beep');
  await timeline.getByRole('button', { name: 'Undo symbol timeline change', exact: true }).click();
  await expect(sound).toHaveValue('');
  await timeline.getByRole('button', { name: 'Redo symbol timeline change', exact: true }).click();
  await expect(sound).toHaveValue('beep');

  const clock = await installMovieAudioClock(page, 48000);
  await timeline.getByRole('button', { name: 'Test button states', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Button state test', exact: true });
  const button = dialog.getByRole('button', { name: 'Test symbol button', exact: true });
  await dialog.getByRole('button', { name: 'Enable button sounds', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Mute button sounds', exact: true })).toBeEnabled();
  expect((await clock()).records).toHaveLength(0);
  await button.press('Enter');
  await expect.poll(async () => (await clock()).records.map(record => ({ samples: record.samples, rate: record.rate })))
    .toEqual([{ samples: [0, 0.125, -0.25, 0.25, 0], rate: 8000 }]);
  const box = (await button.boundingBox())!;
  await page.mouse.click(box.x + box.width * .4, box.y + box.height * .45);
  await expect.poll(async () => (await clock()).records.length).toBe(2);
  await dialog.getByRole('button', { name: 'Close button test', exact: true }).click();
  expect(await clock()).toMatchObject({ closed: 1, stopped: 2 });
  await timeline.getByRole('button', { name: 'Apply symbol timeline', exact: true }).click();
  await page.getByRole('button', { name: 'Save and return to scene', exact: true }).click();
}
