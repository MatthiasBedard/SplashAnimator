import { useSceneAudioWorkspace } from '../scene-audio-workspace';
import { test, expect, type Page } from './editor-test';
import { pcm16WavFixture } from '../wav-fixture';
import { expectAudioImportComplete } from '../audio-file-drop';

function draftDirectories(page: Page) {
  return page.evaluate(async () => {
    try {
      const root = await navigator.storage.getDirectory();
      const drafts = await root.getDirectoryHandle('splash-draft-audio') as FileSystemDirectoryHandle & AsyncIterable<unknown>;
      let count = 0;
      for await (const entry of drafts) if (entry) count++;
      return count;
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === 'NotFoundError') return 0;
      throw cause;
    }
  });
}

test.beforeEach(async ({ context }) => { await useSceneAudioWorkspace(context); });

test('first save promotes imported and pasted audio after cancellation and a failed save', async ({ page }) => {
  const license = process.env.SPLASH_TEST_LICENSE;
  test.skip(!license, 'Run with the isolated licensing test fixture.');
  await page.addInitScript(token => localStorage.setItem('splash-license-v1', token!), license);
  const files = new Map<string, Buffer>();
  let createAttempts = 0;
  let commitAttempts = 0;
  await page.route('**/api/projects', async route => {
    const { op, path, content } = route.request().postDataJSON();
    if (op === 'create') {
      await route.fulfill({ json: { result: ++createAttempts === 1 ? null : 'Draft Audio.spl' } });
    } else if (op === 'write') {
      files.set(path, Buffer.from(content));
      await route.fulfill({ json: { result: true } });
    } else if (op === 'exists') {
      await route.fulfill({ json: { result: files.has(path) } });
    } else if (op === 'commit' && ++commitAttempts === 1) {
      await route.fulfill({ json: { error: 'Test interrupted project publication.' } });
    } else if (op === 'commit') {
      files.set(path, Buffer.from(content));
      await route.fulfill({ json: { result: true } });
    } else {
      throw Error(`Unexpected project operation ${op}`);
    }
  });
  await page.route('**/api/audio-assets', async route => {
    const headers = route.request().headers();
    const path = headers['x-splash-path'];
    if (headers['x-splash-operation'] === 'read') {
      const body = files.get(path)!;
      await route.fulfill({ body, contentType: 'audio/wav', headers: { 'Content-Length': String(body.length) } });
    } else {
      expect(files.has(path)).toBe(false);
      files.set(path, route.request().postDataBuffer()!);
      await route.fulfill({ json: { result: true } });
    }
  });
  await page.goto('/');
  const file = page.getByRole('button', { name: 'File', exact: true });
  const stage = page.getByLabel('Drawing stage', { exact: true });
  const audio = page.getByRole('dialog', { name: 'Import audio', exact: true });
  const original = Buffer.from(pcm16WavFixture([Array(800).fill(8192)]));
  const pasted = Buffer.from(pcm16WavFixture([Array(800).fill(-4096)]));
  await file.click();
  await page.getByRole('button', { name: 'Import audio to timeline…', exact: true }).click();
  await audio.getByLabel('Audio file').setInputFiles({ name: 'imported.wav', mimeType: 'audio/wav', buffer: original });
  await audio.getByRole('button', { name: 'Import audio asset', exact: true }).click();
  await expectAudioImportComplete(page, 'Placed on the timeline');

  await stage.evaluate((element, bytes) => {
    const clipboard = new DataTransfer();
    clipboard.items.add(new File([Uint8Array.from(bytes)], 'pasted.wav', { type: 'audio/wav' }));
    element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: clipboard, bubbles: true, cancelable: true }));
  }, [...pasted]);
  await audio.getByRole('button', { name: 'Import audio asset', exact: true }).click();
  await expectAudioImportComplete(page, 'Placed on the timeline');
  expect(files.size).toBe(0);
  await expect.poll(() => draftDirectories(page)).toBe(1);

  await page.reload();
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await expect(page.locator('[data-waveform-state]')).toHaveAttribute('data-waveform-state', 'ready');
  await expect(page.locator('[data-waveform-samples]')).not.toHaveAttribute('d', '');
  await stage.press('Control+s');
  const save = page.getByRole('dialog', { name: 'Save project', exact: true });
  await save.getByLabel('Project name').fill('Draft Audio');
  const submit = save.getByRole('button', { name: 'Save project folder', exact: true });
  await submit.click();
  await expect.poll(() => createAttempts).toBe(1);
  await expect(submit).toBeEnabled();
  expect(files.size).toBe(0);
  await expect.poll(() => draftDirectories(page)).toBe(1);
  await submit.click();
  await expect(save.getByRole('alert')).toContainText('Test interrupted project publication');
  expect(files.has('project.json')).toBe(false);
  await expect.poll(() => draftDirectories(page)).toBe(1);
  await submit.click();
  await expect(save).toHaveCount(0);
  expect(createAttempts).toBe(2);
  expect(commitAttempts).toBe(2);
  const saved = JSON.parse(files.get('project.json')!.toString()).document;
  expect(saved.audioClips).toHaveLength(2);
  expect(saved.assets.map((asset: { path: string }) => files.get(asset.path))).toEqual([original, pasted]);
  await expect.poll(() => draftDirectories(page)).toBe(0);
});
