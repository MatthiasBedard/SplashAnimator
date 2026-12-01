import { expect, type Page } from '@playwright/test';
import { buttonSoundFixture, openButtonSoundTools } from './button-sound';
import { installMovieAudioClock } from './test-movie-audio';

export function symbolTimelineAudioFixture(name?: string) {
  const fixture = buttonSoundFixture(name);
  fixture.project.fps = 20;
  delete fixture.project.symbols![0].buttonStates;
  return fixture;
}

export async function verifySymbolTimelineAudio(page: Page) {
  const timeline = await openButtonSoundTools(page);
  const frame = timeline.getByLabel('Symbol frame', { exact: true });
  await frame.fill('2');
  await frame.press('Tab');
  const selection = timeline.getByLabel('Library sound for symbol frame', { exact: true });
  await expect(selection).toBeEnabled({ timeout: 4500 });
  await selection.selectOption('beep');
  await timeline.getByRole('button', { name: 'Place sound on symbol frame', exact: true }).click();
  const volume = timeline.getByLabel('Beep volume (%)', { exact: true });
  await expect(volume).toHaveValue('100');
  await volume.fill('50');
  await volume.press('Tab');
  await timeline.getByRole('button', { name: 'Undo symbol timeline change', exact: true }).click();
  await expect(volume).toHaveValue('100');
  await timeline.getByRole('button', { name: 'Redo symbol timeline change', exact: true }).click();
  await expect(volume).toHaveValue('50');

  const clock = await installMovieAudioClock(page, 8000);
  await timeline.getByRole('button', { name: 'Preview symbol audio…', exact: true }).click();
  const preview = page.getByRole('dialog', { name: 'Preview symbol audio', exact: true });
  await preview.getByRole('button', { name: 'Prepare audio', exact: true }).click();
  await preview.getByRole('button', { name: 'Play audio', exact: true }).click();
  await expect.poll(async () => (await clock()).records.length).toBe(1);
  const [{ samples, rate }] = (await clock()).records;
  expect(rate).toBe(8000);
  expect(samples).toHaveLength(1600);
  expect(samples.slice(398, 407)).toEqual([0, 0, 0, .0625, -.125, .125, 0, 0, 0]);
  expect(samples.filter(sample => sample !== 0)).toEqual([.0625, -.125, .125]);
  await preview.getByRole('button', { name: 'Close symbol audio preview', exact: true }).click();
  expect(await clock()).toMatchObject({ stopped: 1, closed: 1 });

  await timeline.getByRole('button', { name: 'Apply symbol timeline', exact: true }).click();
  await page.getByRole('button', { name: 'Save and return to scene', exact: true }).click();
}
