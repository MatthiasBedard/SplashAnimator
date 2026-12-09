import { expect, it } from 'vitest';
import { editorPreferenceDefaults, normalizeEditorPreferences } from '../apps/editor/src/editor-preferences';

it('autosave defaults to every 15 seconds and accepts only the offered choices', () => {
  expect(editorPreferenceDefaults.autosaveSeconds).toBe(15);
  expect(normalizeEditorPreferences({}).autosaveSeconds).toBe(15);
  for (const value of [0, 15, 60, 300]) expect(normalizeEditorPreferences({ autosaveSeconds: value }).autosaveSeconds).toBe(value);
  for (const value of [5, -1, '60', null, true]) expect(normalizeEditorPreferences({ autosaveSeconds: value }).autosaveSeconds).toBe(15);
});

it('an autosave encoded apart from the store loads back as the same project', async () => {
  const { mkdtemp } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { newProject } = await import('../packages/document/src');
  const { createDirectory, NodeDirectoryStore } = await import('../packages/document/src/node-store');
  const { encodeProjectRevision, loadProject, writeProjectRevision } = await import('../packages/document/src/storage');
  const path = join(await mkdtemp(join(tmpdir(), 'splash-autosave-')), 'A.spl');
  await createDirectory(path);
  const store = new NodeDirectoryStore(path);
  const project = newProject('A');
  const encoded = encodeProjectRevision(JSON.parse(JSON.stringify(project)), true);
  expect(encoded.manifestPath).toBe('.splash/autosaves/latest.json');
  await writeProjectRevision(store, encoded, null);
  expect((await loadProject(store, true)).project).toEqual(project);
});
