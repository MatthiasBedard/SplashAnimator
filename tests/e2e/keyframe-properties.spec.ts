import { expect, test } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { newProject, type Project } from '../../packages/document/src';
import { decodePcm16Wav } from '../../packages/audio/src/wav';
import { changeKeyframeClipVolume, keyframeAudioFixture, keyframeVolumeFixture, placeSoundAtSelectedKeyframe } from '../keyframe-audio';
import { useSceneAudioWorkspace } from '../scene-audio-workspace';

test('Keyframe properties place and edit Library sound on the selected layer and frame', async ({ page }) => {
  const { project } = keyframeAudioFixture();
  await page.addInitScript(project => {
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
  }, project);
  await page.goto('/');
  const splash = page.getByRole('button', { name: 'Open editor', exact: true });
  const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
  await expect(splash.or(recover).first()).toBeVisible();
  if (await splash.isVisible()) await splash.click();
  await recover.click();
  await placeSoundAtSelectedKeyframe(page, project);
});

test('Keyframe properties assign a Library cue and change its sync to Start only', async ({ page }, testInfo) => {
  const { project, bytes } = keyframeAudioFixture(true);
  const license = process.env.SPLASH_TEST_LICENSE;
  test.skip(!license, 'Run with the isolated licensing test fixture.');
  const folder = 'C:/SplashTests/KeyframeStart.spl';
  // The test reads the Scene Audio panel, which is opt-in since Dec 3.
  await useSceneAudioWorkspace(page);
  await page.addInitScript(({ project, bytes, license, folder }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: unknown) => {
        if (command === 'read_license') return license;
        if (command === 'project_audio_read') return Uint8Array.from(bytes).buffer;
        if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
        return null;
      },
    });
  }, { project, bytes: [...bytes], license, folder });
  await page.goto('/');
  const splash = page.getByRole('button', { name: 'Open editor', exact: true });
  const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
  await expect(splash.or(recover).first()).toBeVisible();
  if (await splash.isVisible()) await splash.click();
  await recover.click();
  await placeSoundAtSelectedKeyframe(page, project, true);
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: 'Preview saved audio...', exact: true }).click();
  const preview = page.getByRole('dialog', { name: 'Preview audio', exact: true });
  await preview.getByLabel('Use project folder WAV files').check();
  await preview.getByRole('button', { name: 'Prepare audio', exact: true }).click();
  await expect(preview.getByText(/Audio prepared. Playback starts/)).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent('download'), preview.getByRole('button', { name: 'Download prepared WAV', exact: true }).click()]);
  const exported = await readFile((await download.path())!);
  await writeFile(testInfo.outputPath('keyframe-start.wav'), exported);
  const expected = Float32Array.from({ length: 8000 }, (_, sample) => sample < 4000 ? .125 : 0);
  expect(decodePcm16Wav(exported)).toMatchObject({ sampleRate: 8000, frames: 8000, channels: [expected] });
});

test('Keyframe properties change one audio clip volume and preserve its polarity', async ({ page }, testInfo) => {
  const { project, bytes } = keyframeVolumeFixture();
  const license = process.env.SPLASH_TEST_LICENSE;
  test.skip(!license, 'Run with the isolated licensing test fixture.');
  const folder = 'C:/SplashTests/KeyframeVolume.spl';
  await page.addInitScript(({ project, bytes, license, folder }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: unknown) => {
        if (command === 'read_license') return license;
        if (command === 'project_audio_read') return Uint8Array.from(bytes).buffer;
        if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
        return null;
      },
    });
  }, { project, bytes: [...bytes], license, folder });

  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await changeKeyframeClipVolume(page, project);
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: 'Preview saved audio...', exact: true }).click();
  const preview = page.getByRole('dialog', { name: 'Preview audio', exact: true });
  await preview.getByLabel('Use project folder WAV files').check();
  await preview.getByRole('button', { name: 'Prepare audio', exact: true }).click();
  const [download] = await Promise.all([page.waitForEvent('download'), preview.getByRole('button', { name: 'Download prepared WAV', exact: true }).click()]);
  const exported = await readFile((await download.path())!);
  await writeFile(testInfo.outputPath('keyframe-volume.wav'), exported);
  const expected = Float32Array.from({ length: 8000 }, (_, sample) => sample >= 1000 && sample < 5000 ? -.0625 : 0);
  expect(decodePcm16Wav(exported)).toMatchObject({ sampleRate: 8000, frames: 8000, channels: [expected] });
});

test('Keyframe properties replace and clear the sound on one keyframe, including older overlapping assignments', async ({ page }) => {
  const { project } = keyframeAudioFixture();
  project.assets.push({ ...project.assets[0], id: 'bell', path: 'assets/audio/bell.wav', audio: { ...project.assets[0].audio!, name: 'Bell' } });
  const cue = { assetId: 'tone', startFrame: 3, offsetSamples: 0, gain: .5 };
  const owned = { ...cue, layerId: project.layers[0].id };
  project.audioClips = [
    { ...owned, id: 'keep' }, { ...owned, id: 'chosen', offsetSamples: 400, endSamples: 2400, repeatCount: 2 },
    { ...owned, id: 'another-frame', startFrame: 0 }, { ...cue, id: 'locked', layerId: project.layers[1].id, startFrame: 0 },
    { ...cue, id: 'scene' },
  ];
  await page.addInitScript(project => {
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
  }, project);
  await page.goto('/');
  const splash = page.getByRole('button', { name: 'Open editor', exact: true });
  const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
  await expect(splash.or(recover).first()).toBeVisible();
  if (await splash.isVisible()) await splash.click();
  await recover.click();

  const timeline = page.getByLabel('Timeline frames', { exact: true });
  const panel = page.locator('[data-keyframe-properties]');
  await timeline.click({ position: { x: 62, y: 68 } });
  const picker = panel.getByLabel('Library sound', { exact: true });
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  await expect(picker.locator('option:checked')).toHaveText('Multiple sounds — choose one');
  await picker.selectOption('tone');
  const retained = project.audioClips.slice(2);
  await expect.poll(async () => (await read()).audioClips).toEqual([...retained, { ...owned, gain: 1, id: expect.any(String) }]);
  await picker.selectOption('bell');
  const replacement = { ...owned, gain: 1, id: expect.any(String), assetId: 'bell' };
  await expect.poll(async () => (await read()).audioClips).toEqual([...retained, replacement]);
  await picker.selectOption('');
  await expect.poll(async () => (await read()).audioClips).toEqual(retained);
  await expect(panel.getByRole('button', { name: /audio clip:/ })).toHaveCount(0);
  await timeline.press('Control+z');
  await expect(picker).toHaveValue('bell');
  await expect.poll(async () => (await read()).audioClips).toEqual([...retained, replacement]);
  await timeline.press('Control+Shift+z');
  await expect(picker).toHaveValue('');
  await timeline.click({ position: { x: 8, y: 40 } });
  await expect(picker).toHaveValue('tone');
  await expect(picker).toBeDisabled();
});

test('Keyframe properties target the selected key and reuse frame history and script authoring', async ({ page }) => {
  const project = newProject();
  const layer = project.layers[0];
  layer.name = 'Artwork';
  layer.drawingMode = 'object';
  project.duration = 10;
  layer.keys.push({ frame: 3, shapes: [{
    id: 'art', kind: 'rectangle', x: 20, y: 20, width: 50, height: 30, rotation: 0,
    fill: '#ff0000', stroke: '#000000', strokeWidth: 0, points: [],
  }] });
  project.frameComments = [{ frame: 3, text: 'Start the movement', layerId: layer.id }];
  project.frameLabels = [{ frame: 0, name: 'Opening' }];
  await page.addInitScript(project => {
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
  }, project);
  await page.goto('/');
  const splash = page.getByRole('button', { name: 'Open editor', exact: true });
  const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
  await expect(splash.or(recover).first()).toBeVisible();
  if (await splash.isVisible()) await splash.click();
  await recover.click();
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  const timeline = page.getByLabel('Timeline frames', { exact: true });
  const panel = page.locator('[data-keyframe-properties]');
  const cell = (at: number) => timeline.click({ position: { x: 18 * at + 8, y: 40 } });
  const tween = panel.locator('.prop-row', { has: page.locator('.prop-label', { hasText: /^Tween type$/ }) })
    .locator('.prop-value');
  const label = panel.getByRole('textbox', { name: 'Frame label name', exact: true });
  const comment = panel.getByRole('textbox', { name: 'Frame comment text', exact: true });

  await cell(0);
  await expect(page.getByRole('heading', { name: 'KEYFRAME', exact: true })).toContainText('KEYFRAME');
  await expect(panel).toContainText('1 · Artwork');
  await expect(panel).toContainText('Blank');
  await expect(label).toHaveValue('Opening');
  await expect(comment).toHaveValue('');
  await timeline.press('ArrowRight');
  await expect(panel).toHaveCount(0);
  await cell(3);
  await expect(panel).toContainText('4 · Artwork');
  await expect(comment).toHaveValue('Start the movement');
  await expect(tween).toHaveText('None');
  await label.fill('  Movement  ');
  await label.press('Enter');
  await expect(label).toHaveValue('Movement');
  await expect(label).toBeFocused();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const labeled = await read();
  expect(labeled.frameLabels).toEqual([...project.frameLabels, { frame: 3, name: 'Movement', layerId: layer.id }]);
  await timeline.press('Control+z');
  expect(await read()).toEqual(project);
  await expect(label).toHaveValue('');
  await timeline.press('Control+Shift+z');
  expect(await read()).toEqual(labeled);
  await expect(label).toHaveValue('Movement');

  await label.fill('Opening');
  await label.press('Enter');
  await expect(panel.getByRole('alert')).toContainText('Frame label names must be unique');
  await expect(label).toHaveValue('Movement');
  expect(await read()).toEqual(labeled);
  await comment.fill('Hold the pose');
  await comment.press('End');
  await comment.press('Enter');
  await page.keyboard.insertText('Then move left');
  expect(await read()).toEqual(labeled);
  await comment.press('Tab');
  const annotated = { ...labeled, frameComments: [{ frame: 3, text: 'Hold the pose\nThen move left', layerId: layer.id }] };
  expect(await read()).toEqual(annotated);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await timeline.press('Control+z');
  await expect(comment).toHaveValue('Start the movement');
  await timeline.press('Control+Shift+z');
  await expect(comment).toHaveValue('Hold the pose\nThen move left');
  await comment.fill('Discard this draft');
  await comment.press('Escape');
  await expect(comment).toHaveValue('Hold the pose\nThen move left');
  await comment.fill('');
  await comment.press('Control+Enter');
  expect((await read()).frameComments).toBeUndefined();
  await timeline.press('Control+z');
  expect(await read()).toEqual(annotated);
  await label.fill('Movement revised');
  await cell(0);
  await expect(label).toHaveValue('Opening');
  expect((await read()).frameLabels).toEqual([...project.frameLabels, { frame: 3, name: 'Movement revised', layerId: layer.id }]);
  await cell(3);
  await expect(label).toHaveValue('Movement revised');

  await panel.getByRole('button', { name: 'Create motion tween', exact: true }).click();
  await expect(tween).toHaveText('Motion tween');
  const editEase = panel.getByRole('button', { name: 'Edit easing…', exact: true });
  const motion = await read();
  expect(motion.layers[0].keys.at(-1)?.openMotionTween).toBeDefined();
  await editEase.press('Enter');
  const timing = page.getByRole('dialog', { name: 'Edit motion tween easing', exact: true });
  const easing = timing.getByLabel('Tween easing', { exact: true });
  await expect(easing).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  const close = timing.getByRole('button', { name: 'Close dialog', exact: true });
  await expect(close).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(timing.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(timing).toHaveCount(0);
  await expect(editEase).toBeFocused();
  expect(await read()).toEqual(motion);
  await editEase.press('Enter');
  await easing.press('ArrowDown');
  await expect(easing).toHaveValue('in');
  await timing.getByRole('button', { name: 'Apply easing', exact: true }).press('Enter');
  await expect(timing).toHaveCount(0);
  await expect(editEase).toBeFocused();
  expect((await read()).layers[0].keys.at(-1)?.openMotionTween?.ease).toBe('in');
  await page.keyboard.press('Control+z');
  expect(await read()).toEqual(motion);
  await page.keyboard.press('Control+Shift+z');
  expect((await read()).layers[0].keys.at(-1)?.openMotionTween?.ease).toBe('in');
  await panel.getByRole('button', { name: 'Remove motion tween', exact: true }).click();
  await expect(tween).toHaveText('None');
  expect((await read()).layers[0].keys.at(-1)?.openMotionTween).toBeUndefined();
  await panel.getByRole('button', { name: 'Open frame script', exact: true }).click();
  const script = page.getByRole('dialog', { name: 'Edit frame source', exact: true });
  await expect(script).toContainText('frame 4');
  expect((await read()).frameScripts).toEqual([{ frame: 3, source: '// Code goes here.\n', layerId: layer.id }]);
  await expect(panel).toContainText('Attached');
  await script.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await cell(0);
  await timeline.press('Shift+ArrowRight');
  await expect(panel).toHaveCount(0);
});
