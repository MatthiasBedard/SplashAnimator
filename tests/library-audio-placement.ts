import { openTimelineAudioMenu } from './timeline-audio-menu';
import { expect, type Page } from '@playwright/test';
import { newLayer, newProject, setAudioClips, type Project } from '../packages/document/src';
import { moveLibraryItem, setLibraryFolder } from '../packages/document/src/library';
import { decodePcm16Wav } from '../packages/audio/src/wav';
import { pcm16WavFixture } from './wav-fixture';

export function libraryAudioPlacementFixture(name?: string, drumRate = 8000) {
  const project = newProject(name);
  project.layers[0].name = 'Sound placement';
  project.layers[0].keys.push({ frame: 6, shapes: [] });
  project.layers.push({ ...newLayer('Locked sounds'), locked: true });
  project.assets = [
    { id: 'bell', path: 'assets/audio/bell.wav', audio: { name: 'Bell', format: 'pcm16-wav', sampleRate: 8000, channels: 1, frames: 800 } },
    { id: 'drum', path: 'assets/audio/drum.wav', audio: { name: 'Drum', format: 'pcm16-wav', sampleRate: drumRate, channels: 2, frames: drumRate / 10 } },
  ];
  const constant = (value: number, frames: number) => Array<number>(frames).fill(value);
  const files = [
    pcm16WavFixture([constant(4096, 800)]),
    pcm16WavFixture([constant(8192, drumRate / 10), constant(-8192, drumRate / 10)], drumRate),
  ];
  return { project, files };
}

export function librarySoundUsesFixture(name?: string) {
  const fixture = libraryAudioPlacementFixture(name);
  const { project } = fixture;
  project.duration = 160;
  project.folders = [{ id: 'effects', name: 'Effects folder' }];
  project.layers.push({ ...newLayer('Distant sounds'), folderId: 'effects' });
  setLibraryFolder(project, { id: 'sounds', name: 'Sounds' });
  setLibraryFolder(project, { id: 'effects-audio', name: 'Effects', parentId: 'sounds' });
  moveLibraryItem(project, 'audio', 'bell', 'effects-audio');
  const base = { assetId: 'bell', gain: 1, offsetSamples: 0 };
  setAudioClips(project, [
    { ...base, id: 'distant', layerId: project.layers[2].id, startFrame: 84 },
    { ...base, id: 'lower', layerId: project.layers[0].id, startFrame: 6 },
    { ...base, id: 'upper', layerId: project.layers[1].id, startFrame: 6 },
    { ...base, id: 'scene', startFrame: 110 },
  ]);
  return fixture;
}

export async function findLibrarySoundUses(page: Page, project: Project) {
  const timeline = page.getByLabel('Timeline frames', { exact: true });
  const region = page.getByRole('region', { name: 'Timeline', exact: true });
  const waves = page.getByRole('img', { name: 'Timeline layer audio waveforms', exact: true });
  const bell = page.getByRole('option', { name: 'Library item Bell', exact: true });
  const drum = page.getByRole('option', { name: 'Library item Drum', exact: true });
  const find = page.getByRole('menuitem', { name: 'Find next use on timeline', exact: true });
  const read = () => page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
  const before = await read();

  await page.getByRole('button', { name: 'Toggle folder Effects folder', exact: true }).click();
  await page.getByRole('button', { name: 'Collapse timeline dock', exact: true }).click();
  await drum.click();
  await drum.press('Shift+F10');
  await expect(find).toBeDisabled();
  await page.keyboard.press('Escape');

  const folder = page.getByLabel('Library folder', { exact: true });
  await folder.selectOption('effects-audio');
  for (const [index, frame] of [[1, 7], [0, 7], [2, 85], [2, 111], [1, 7]] as const) {
    await bell.click();
    await bell.press('Shift+F10');
    await find.press('Enter');
    const layer = project.layers[index];
    await expect(timeline).toBeFocused();
    await expect(region.getByRole('status')).toContainText(`Frame ${frame} of 160. Layer ${layer.name}.`);
    if (frame === 111) {
      await expect(page.getByText('Bell · Scene audio · Frame 111', { exact: true })).toBeVisible();
    } else {
      const row = waves.locator(`[data-layer-audio="${layer.id}"]`);
      await expect(row.locator('[data-layer-audio-active]')).toHaveAttribute('d', /^M/);
      await expect(row.locator('[data-layer-audio-samples]')).toHaveAttribute('d', /^M/);
    }
  }
  const reveal = page.getByRole('menuitem', { name: 'Reveal Bell in Library', exact: true });
  const search = page.getByRole('searchbox', { name: 'Search library', exact: true });
  await folder.selectOption('');
  await search.fill('Drum');
  await expect(bell).toHaveCount(0);
  await page.getByRole('button', { name: 'Window', exact: true }).click();
  await page.getByRole('button', { name: 'Library', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(search).toBeHidden();

  // Locked layers still identify their sound without granting edit actions.
  await openTimelineAudioMenu(timeline);
  await expect(reveal).toBeVisible({ timeout: 3000 });
  await expect(page.getByRole('menuitem', { name: 'Remove audio clip: Bell', exact: true })).toHaveCount(0);
  await reveal.press('Enter');
  await expect(folder).toHaveValue('effects-audio');
  await expect(search).toHaveValue('');
  await expect(bell).toHaveAttribute('aria-selected', 'true');
  await expect(bell).toBeFocused();
  await expect(region.getByRole('status')).toContainText('Frame 7 of 160. Layer Locked sounds.');

  await bell.press('Shift+F10');
  await find.press('Enter');
  await bell.press('Shift+F10');
  await find.press('Enter');
  await bell.press('Shift+F10');
  await find.press('Enter');
  const sceneWave = page.getByRole('slider', { name: 'Audio waveform timeline position', exact: true });
  await expect(sceneWave).toHaveAttribute('aria-valuenow', '111');
  await folder.selectOption('');
  await openTimelineAudioMenu(sceneWave);
  await reveal.press('Enter');
  await expect(bell).toBeFocused();
  await expect(sceneWave).toHaveAttribute('aria-valuenow', '111');
  expect(await read()).toBe(before);
}

export function verifyLibraryAudioMix(bytes: Uint8Array, sampleRate: number, selected: boolean) {
  const mix = decodePcm16Wav(bytes);
  const offset = selected ? Math.round(5 * sampleRate / 24) : 0;
  const frames = selected ? Math.round(9 * sampleRate / 24) - offset : 2 * sampleRate;
  expect(mix).toMatchObject({ sampleRate, frames });
  expect(mix.channels).toHaveLength(2);
  const start = sampleRate / 4, end = start + sampleRate / 10;
  for (const [index, level] of [.375, -.125].entries()) {
    const channel = mix.channels[index];
    let error = 0;
    for (let i = 0; i < frames; i++) {
      const sample = offset + i;
      const active = sample >= start && sample < end;
      // The platform resampler can produce edge transients at the source boundaries.
      if (sampleRate === 48000 && active && (sample < start + 256 || sample >= end - 256)) continue;
      error = Math.max(error, Math.abs(channel[i] - (active ? level : 0)));
    }
    expect(error).toBeLessThanOrEqual(sampleRate === 48000 ? .0002 : 0);
  }
  return mix;
}

export async function placeLibraryAudioAtCell(page: Page, original: Project) {
  const timeline = page.getByLabel('Timeline frames', { exact: true });
  const menuItem = page.getByRole('menuitem', { name: 'Place Library sound here…', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Place Library sound', exact: true });
  const sound = dialog.getByRole('combobox', { name: 'Library sound', exact: true });
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1') ?? 'null')?.project as Project | undefined);
  const rightClick = (y: number) => openTimelineAudioMenu(timeline, { x: 6 * 18 + 8, y });
  const before = await read();

  await openTimelineAudioMenu(timeline, { x: 5 * 18 + 8, y: 68 });
  await expect(menuItem).toBeDisabled();
  await page.keyboard.press('Escape');
  await rightClick(40);
  await expect(menuItem).toBeDisabled();
  await page.keyboard.press('Escape');
  await rightClick(68);
  await menuItem.click();
  await expect(sound).toBeFocused();
  await expect(dialog.getByText('Sound placement · Frame 7', { exact: true })).toBeVisible();
  const submit = dialog.getByRole('button', { name: 'Place sound', exact: true });
  await expect(submit).toBeDisabled();
  await sound.selectOption('drum');
  await page.keyboard.press('Escape');
  await expect(timeline).toBeFocused();
  await expect.poll(read).toEqual(before);

  await openTimelineAudioMenu(timeline);
  await menuItem.press('Enter');
  await sound.selectOption('bell');
  await submit.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(timeline).toBeFocused();
  await expect.poll(read).toEqual({ ...original, schemaVersion: Math.max(63, original.schemaVersion), audioClips: [{
    id: expect.any(String), assetId: 'bell', startFrame: 6, layerId: original.layers[0].id,
    offsetSamples: 0, gain: 1,
  }] });
  const placed = (await read())!;
  const wave = page.locator(`[data-layer-audio="${original.layers[0].id}"] [data-layer-audio-samples]`);
  await expect(wave).toHaveAttribute('d', /^M108\.5,/);
  await timeline.press('Control+z');
  await expect.poll(read).toEqual(original);
  await timeline.press('Control+Shift+z');
  await expect.poll(read).toEqual(placed);
  await expect(wave).toHaveAttribute('d', /^M108\.5,/);
  return placed;
}

export async function placeLibraryAudioSelection(page: Page, original: Project, separateLayers = false) {
  const timeline = page.getByLabel('Timeline frames', { exact: true });
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1') ?? 'null')?.project as Project | undefined);
  const bell = page.getByRole('option', { name: 'Library item Bell', exact: true });
  const drum = page.getByRole('option', { name: 'Library item Drum', exact: true });
  const place = page.getByRole('menuitem', { name: separateLayers ? 'Place selected audio on separate layers' : 'Place selected audio on timeline', exact: true });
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
  const extra = original.assets.slice(separateLayers ? 0 : 1);
  await expect.poll(async () => (await read())?.layers.length).toBe(original.layers.length + extra.length);
  const newLayers = (await read())!.layers.slice(original.layers.length).reverse();
  expect(newLayers).toEqual(extra.map(asset => ({
    id: expect.any(String), name: asset.audio!.name, visible: true, locked: false, keys: [{ frame: 0, shapes: [] }, { frame: 6, shapes: [] }],
    // New layers get their own outline color (Dec 3).
    outlineColor: expect.stringMatching(/^#[0-9a-f]{6}$/),
  })));
  const audioClips = original.assets.map((asset, i) => ({
    id: expect.any(String), assetId: asset.id, startFrame: 6, layerId: newLayers[separateLayers ? i : i - 1]?.id ?? original.layers[0].id,
    offsetSamples: 0, gain: 1,
  }));
  const expected = { ...original, layers: [...original.layers, ...[...newLayers].reverse()], schemaVersion: Math.max(63, original.schemaVersion), audioClips };
  await expect.poll(read).toEqual(expected);
  const placed = await read();
  if (!placed) throw Error('Missing project recovery after audio placement.');
  await timeline.press('Control+z');
  await expect.poll(read).toEqual(original);
  await timeline.press('Control+Shift+z');
  await expect.poll(read).toEqual(placed);
  return placed;
}
