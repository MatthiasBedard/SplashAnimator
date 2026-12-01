import { expect, type Page } from '@playwright/test';
import { newProject, type Vector } from '../packages/document/src';
import { pcm16WavFixture } from './wav-fixture';
import { installMovieAudioClock } from './test-movie-audio';
import { symbolInstance } from '../packages/geometry/src/symbols';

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

export function movieButtonSoundFixture(name?: string) {
  const fixture = buttonSoundFixture(name), project = fixture.project;
  const symbol = project.symbols![0];
  symbol.buttonSounds = { up: 'beep', over: 'beep', down: 'beep' };
  project.layers[0].keys[0].shapes = [symbolInstance(symbol, 100, 100)];
  project.schemaVersion = 76;
  return fixture;
}

export async function verifyMovieButtonSounds(page: Page) {
  const clock = await installMovieAudioClock(page, 48000);
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: /^Test movie\b/i }).click();
  const dialog = page.getByRole('dialog', { name: 'Test movie', exact: true });
  const stage = dialog.getByRole('button', { name: 'Test movie interaction', exact: true });
  const enable = dialog.getByRole('button', { name: 'Enable button sounds', exact: true });
  const mute = dialog.getByRole('button', { name: 'Mute button sounds', exact: true });
  await expect(enable).toBeEnabled({ timeout: 4500 });
  const bounds = (await stage.boundingBox())!;
  const move = (x: number, y: number) => page.mouse.move(bounds.x + x * bounds.width / 960, bounds.y + y * bounds.height / 540);
  await move(135, 135);
  await page.mouse.down();
  await page.mouse.up();
  expect((await clock()).records).toHaveLength(0);
  await enable.click();
  await expect(mute).toBeEnabled();
  expect((await clock()).records).toHaveLength(0);
  await move(135, 135);
  await expect.poll(async () => (await clock()).records.length).toBe(1); // Over
  await move(140, 140);
  expect((await clock()).records).toHaveLength(1);
  await page.mouse.down();
  await expect.poll(async () => (await clock()).records.length).toBe(2); // Down
  await page.mouse.up();
  await expect.poll(async () => (await clock()).records.length).toBe(3); // Over
  await move(240, 140);
  await expect.poll(async () => (await clock()).records.length).toBe(4); // Up
  await stage.press('Enter');
  await expect.poll(async () => (await clock()).records.length).toBe(6); // Down and Up
  for (const record of (await clock()).records) {
    expect(record.samples).toEqual([0, 0.125, -0.25, 0.25, 0]);
    expect(record.rate).toBe(8000);
  }
  await mute.click();
  expect(await clock()).toMatchObject({ closed: 1, stopped: 6 });
  await stage.press('Space');
  expect((await clock()).records).toHaveLength(6);
  await enable.click();
  await expect(mute).toBeEnabled();
  await stage.press('Space');
  await expect.poll(async () => (await clock()).records.length).toBe(8);
  await dialog.getByRole('button', { name: 'Close ×', exact: true }).click();
  expect(await clock()).toMatchObject({ closed: 2, stopped: 8 });
}

export async function verifyPublishedButtonSounds(page: Page, project: ReturnType<typeof newProject>,
  { frames = 5, shutdownEvent = 'pagehide' }: { frames?: number; shutdownEvent?: string } = {}) {
  const clock = await installMovieAudioClock(page, 48000);
  const stage = page.locator('canvas');
  await expect(stage).toHaveAttribute('role', 'button');
  const play = page.getByRole('button', { name: 'Enable button sounds', exact: true });
  await stage.press('Enter');
  expect((await clock()).records).toHaveLength(0);
  await play.click();
  await expect(page.getByRole('button', { name: 'Mute button sounds', exact: true })).toBeVisible();
  const bounds = (await stage.boundingBox())!;
  const x = bounds.x + 135 * bounds.width / project.width, y = bounds.y + 135 * bounds.height / project.height;
  await page.mouse.click(x, y);
  await page.mouse.move(bounds.x + 240 * bounds.width / project.width, y);
  await stage.press('Enter');
  await expect.poll(async () => (await clock()).records.length).toBe(6);
  for (const entry of (await clock()).records) {
    expect(entry.rate).toBe(8000);
    expect(entry.samples).toHaveLength(frames);
    expect(entry.samples.slice(0, 5)).toEqual([0, .125, -.25, .25, 0]);
  }
  await page.evaluate(event => window.dispatchEvent(new Event(event)), shutdownEvent);
  expect(await clock()).toMatchObject({ stopped: 6, closed: 1 });
  await expect(play).toBeEnabled();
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
