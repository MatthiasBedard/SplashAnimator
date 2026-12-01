import { expect, type Page } from '@playwright/test';
import { buttonSoundFixture, openButtonSoundTools } from './button-sound';
import { installMovieAudioClock } from './test-movie-audio';
import { pcm16WavFixture } from './wav-fixture';

export function symbolTimelineAudioFixture(name?: string) {
  const fixture = buttonSoundFixture(name);
  fixture.project.fps = 20;
  delete fixture.project.symbols![0].buttonStates;
  return fixture;
}

export function symbolWaveformFixture(name?: string) {
  const { project, path } = symbolTimelineAudioFixture(name);
  project.schemaVersion = 77;
  Object.assign(project.assets[0].audio!, { frames: 19200, sampleRate: 48000 });
  const source = Array.from({ length: 19200 }, (_, i) => i < 4800 || i >= 14400 ? 28672 : i < 9600 ? 8192 : -16384);
  const clip = { id: 'near', assetId: 'beep', layerId: '@base', startFrame: 5, offsetSamples: 4800, endSamples: 14400, gain: .5 };
  const timeline = project.symbols![0].timeline!;
  timeline.duration = 140;
  timeline.audioClips = [clip, { ...clip, id: 'far', startFrame: 118 }];
  return { project, path, bytes: pcm16WavFixture([source], 48000) };
}

function waveformFor(start: number, first: number, cell: number) {
  return Array.from({ length: 4 * cell }, (_, i) => `M${(start - first) * cell + i + .5},${i < 2 * cell ? '20.50V23.00' : '23.00V28.00'}`).join('');
}

export async function verifySymbolWaveforms(page: Page) {
  await page.getByRole('option', { name: 'Library item Sound button', exact: true }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Edit timeline', exact: true }).click();
  const panel = page.locator('#symbol-timeline-panel');
  const rows = panel.getByRole('img', { name: 'Symbol timeline layer audio waveforms', exact: true });
  const wave = rows.locator('[data-layer-audio="@base"] [data-layer-audio-samples]');
  const active = rows.locator('[data-layer-audio="@base"] [data-layer-audio-active]');
  const track = panel.getByLabel('Timeline frames', { exact: true });
  const rail = panel.getByRole('scrollbar', { name: 'Timeline scroll', exact: true });
  await expect(rows).toHaveAttribute('data-layer-audio-state', 'ready', { timeout: 4500 });
  await expect(wave).toHaveAttribute('d', waveformFor(5, 0, 18));
  await expect(active).toHaveAttribute('d', '');
  const bounds = (await track.boundingBox())!;
  await page.mouse.click(bounds.x + 5 * 18 + 1, bounds.y + 34);
  await expect(active).toHaveAttribute('d', 'M90,2H162V26H90Z');
  await page.mouse.move(bounds.x + 1, bounds.y + 10);
  await page.mouse.wheel(0, -100);
  await expect(wave).toHaveAttribute('d', waveformFor(5, 0, 24));
  await expect(active).toHaveAttribute('d', 'M120,2H216V26H120Z');
  const offset = 110;
  await rail.evaluate((element, left) => { element.scrollLeft = left; }, offset * 24);
  await expect(rows).toHaveAttribute('data-start-frame', String(offset));
  await expect(wave).toHaveAttribute('d', waveformFor(118, offset, 24));
  await expect(active).toHaveAttribute('d', '');
  await panel.getByRole('button', { name: 'Refresh symbol audio waveforms', exact: true }).click();
  await expect(wave).toHaveAttribute('d', waveformFor(118, offset, 24));
  await rail.press('Home');

  await page.getByRole('button', { name: 'Timeline tools…', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Symbol timeline', exact: true });
  const grid = dialog.getByRole('img', { name: 'Symbol frame grid audio waveforms', exact: true });
  await expect(grid.locator('[data-layer-audio-samples]')).toHaveAttribute('d', waveformFor(5, 0, 28));
  await dialog.getByRole('button', { name: 'Later symbol frames', exact: true }).click();
  await expect(grid).toHaveAttribute('data-start-frame', '64');
  await expect(grid.locator('[data-layer-audio]')).toHaveCount(0);
  const gridScroller = dialog.getByRole('region', { name: 'Symbol frame grid', exact: true }).locator('.scroll');
  const gridStart = await gridScroller.evaluate(element => {
    element.scrollLeft = element.scrollWidth;
    return 64 + Math.floor(element.scrollLeft / 28);
  });
  await expect(grid).toHaveAttribute('data-start-frame', String(gridStart));
  await expect(grid.locator('[data-layer-audio-samples]')).toHaveAttribute('d', waveformFor(118, gridStart, 28));
  await dialog.getByRole('button', { name: 'Later symbol frames', exact: true }).click();
  await expect(grid).toHaveAttribute('data-start-frame', '128');
  await expect(grid.locator('[data-layer-audio]')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Cancel symbol timeline', exact: true }).click();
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
