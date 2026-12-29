import { beforeEach, expect, test, vi } from 'vitest';
import { newProject, type Project } from '../packages/document/src';
import { dispatch, exportedFiles, pluginStorage, type PluginEditor, type PluginSession } from '../apps/editor/src/plugins/api';
import { parseManifest } from '../apps/editor/src/plugins/manifest';

const manifest = (extra: Record<string, unknown> = {}) => parseManifest({
  id: 'example.test', name: 'Test', version: '1.0.0', apiVersion: 1, main: 'main.js',
  contributes: { commands: [{ id: 'go', title: 'Go' }], panels: [{ id: 'stats', title: 'Stats', html: 'stats.html' }] }, ...extra,
});

/** An editor that keeps a document and records what plugins asked of it. */
function fakeEditor() {
  let project = newProject('Plugin test'), revision = 1;
  const written: Record<string, string> = {};
  const editor: PluginEditor & { applied: string[]; bump(): void } = {
    applied: [],
    bump: () => { revision++; },
    document: () => ({ project: structuredClone(project), revision, editingSymbol: false, hasFolder: true }),
    applyDocument(_plugin, candidate, label, at) {
      if (at !== revision) throw Error('The document changed since the plugin read it.');
      project = candidate as Project;
      revision++;
      editor.applied.push(label);
    },
    selection: () => ({ layerId: project.layers[0].id, frame: 0, shapeIds: [] }),
    select: vi.fn(),
    notify: vi.fn(),
    form: vi.fn(async () => ({ name: 'value' })),
    renderFrame: vi.fn(async () => new Uint8Array([137, 80, 78, 71])),
    exportPlayer: vi.fn(async () => [{ path: 'index.html', data: '<!doctype html>' }]),
    openPanel: vi.fn(),
    postToPanel: vi.fn(() => true),
    scripts: {
      list: async () => Object.keys(written),
      read: async (path: string) => written[path] ?? null,
      write: async (path: string, text: string) => { written[path] = text; },
    },
  };
  return editor;
}

beforeEach(() => {
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  });
});

test('a plugin changes the document only with the permission, from what it read, as one labeled step', async () => {
  const editor = fakeEditor(), reader: PluginSession = { manifest: manifest() };
  const project = await dispatch(editor, reader, 'document.get', []) as Project;
  await expect(dispatch(editor, reader, 'document.update', [project, 'Change'])).rejects.toThrow('"document.write" permission');

  const writer: PluginSession = { manifest: manifest({ permissions: ['document.write'] }) };
  await expect(dispatch(editor, writer, 'document.update', [project])).rejects.toThrow('Read the document');
  const read = await dispatch(editor, writer, 'document.get', []) as Project;
  read.name = 'Renamed';
  await dispatch(editor, writer, 'document.update', [read, 'Rename']);
  expect(editor.applied).toEqual(['Rename']);
  // Its own change does not make the next one stale; a change by the user does.
  await dispatch(editor, writer, 'document.update', [read]);
  expect(editor.applied).toEqual(['Rename', 'Plugin change']);
  editor.bump();
  await expect(dispatch(editor, writer, 'document.update', [read])).rejects.toThrow('changed since');
  await expect(dispatch(editor, writer, 'document.update', ['not a document'])).rejects.toThrow('Pass the changed document');
  await expect(dispatch(editor, writer, 'document.update', [read, 'x'.repeat(81)])).rejects.toThrow('80 characters');
});

test('script files need their permission and a path below the scripts folder', async () => {
  const editor = fakeEditor();
  const reader: PluginSession = { manifest: manifest() }, writer: PluginSession = { manifest: manifest({ permissions: ['scripts.write'] }) };
  await expect(dispatch(editor, reader, 'scripts.write', ['kit/Input.ts', 'export {}'])).rejects.toThrow('"scripts.write" permission');
  for (const path of ['../secrets.ts', 'kit/Input.js', '/abs.ts', 'kit\\Input.ts', 42])
    await expect(dispatch(editor, writer, 'scripts.write', [path, 'export {}'])).rejects.toThrow('below the scripts folder');
  await expect(dispatch(editor, writer, 'scripts.write', ['big.ts', 'x'.repeat(1024 * 1024 + 1)])).rejects.toThrow('1 MiB');
  await dispatch(editor, writer, 'scripts.write', ['kit/Input.ts', 'export class Input {}']);
  expect(await dispatch(editor, reader, 'scripts.read', ['kit/Input.ts'])).toBe('export class Input {}');
  expect(await dispatch(editor, reader, 'scripts.list', [])).toEqual(['kit/Input.ts']);
});

test('arguments are checked before they reach the editor', async () => {
  const editor = fakeEditor(), session: PluginSession = { manifest: manifest() };
  await expect(dispatch(editor, session, 'render.frame', [{ frame: 99 }])).rejects.toThrow('frame must be a frame');
  await expect(dispatch(editor, session, 'render.frame', [{ scale: 20 }])).rejects.toThrow('scale');
  await expect(dispatch(editor, session, 'render.frame', [{ transparent: 'yes' }])).rejects.toThrow('true or false');
  expect(await dispatch(editor, session, 'render.frame', [{}])).toEqual(new Uint8Array([137, 80, 78, 71]));
  expect(editor.renderFrame).toHaveBeenCalledWith({ frame: 0, scale: 1, transparent: false });
  await expect(dispatch(editor, session, 'export.player', [{ format: 'swf' }])).rejects.toThrow('format');
  await expect(dispatch(editor, session, 'export.player', [{ scaleMode: 'stretch' }])).rejects.toThrow('scaleMode');
  await expect(dispatch(editor, session, 'selection.set', [{ frame: -1 }])).rejects.toThrow('whole number');
  await expect(dispatch(editor, session, 'selection.set', [{ shapeIds: [1] }])).rejects.toThrow('list of shape ids');
  await dispatch(editor, session, 'selection.set', [{ shapeIds: ['a', 'a', 'b'] }]);
  expect(editor.select).toHaveBeenCalledWith({ shapeIds: ['a', 'b'] });
  await expect(dispatch(editor, session, 'ui.form', [{ title: 'T', fields: [], onSubmit: 'x' }])).rejects.toThrow('unknown field "onSubmit"');
  await expect(dispatch(editor, session, 'ui.form', [{ title: 'T', fields: [{ id: 'x', type: 'file', label: 'X' }] }])).rejects.toThrow('type must be one of');
  await expect(dispatch(editor, session, 'ui.openPanel', ['other'])).rejects.toThrow('no panel "other"');
  await dispatch(editor, session, 'ui.openPanel', ['stats']);
  expect(editor.openPanel).toHaveBeenCalledWith(session.manifest, 'stats');
  await expect(dispatch(editor, session, 'ui.postMessage', ['stats', 'x'.repeat(4 * 1024 * 1024 + 1)])).rejects.toThrow('4 MiB');
  await expect(dispatch(editor, session, 'ui.notify', ['Bad\u0000text'])).rejects.toThrow();
  await expect(dispatch(editor, session, 'files.delete', [])).rejects.toThrow('Unknown plugin API call');
  await expect(dispatch(editor, session, '__proto__', [])).rejects.toThrow('Unknown plugin API call');
});

test('each plugin has its own storage, with a limit', async () => {
  const editor = fakeEditor(), one: PluginSession = { manifest: manifest() };
  const other: PluginSession = { manifest: parseManifest({ id: 'example.other', name: 'Other', version: '1', apiVersion: 1 }) };
  await dispatch(editor, one, 'storage.set', ['grid', { gap: 4 }]);
  expect(await dispatch(editor, one, 'storage.get', ['grid'])).toEqual({ gap: 4 });
  expect(await dispatch(editor, other, 'storage.get', ['grid'])).toBeNull();
  expect(await dispatch(editor, one, 'storage.keys', [])).toEqual(['grid']);
  await expect(dispatch(editor, one, 'storage.set', ['big', 'x'.repeat(1024 * 1024)])).rejects.toThrow('1 MiB');
  expect(pluginStorage('example.test')).toEqual({ grid: { gap: 4 } });
  await expect(dispatch(editor, one, 'storage.set', ['', 1])).rejects.toThrow('Storage keys');
  await dispatch(editor, one, 'storage.delete', ['grid']);
  expect(await dispatch(editor, one, 'storage.keys', [])).toEqual([]);
});

test('an exporter gives back plain files', () => {
  expect(exportedFiles({ path: 'sheet.png', data: new ArrayBuffer(3) })).toEqual([{ path: 'sheet.png', data: new Uint8Array(3) }]);
  expect(exportedFiles({ files: [{ path: 'a/b.json', data: '{}' }, { path: 'a/c.png', data: new Uint8Array(2) }] })).toHaveLength(2);
  for (const wrong of [
    undefined, {}, { files: [] }, { files: [{ path: '../x.txt', data: '' }] }, { files: [{ path: 'a//b.txt', data: '' }] },
    { files: [{ path: '.hidden', data: '' }] }, { files: [{ path: 'x.txt.', data: '' }] }, { files: [{ path: 'x.txt', data: 5 }] },
    { files: [{ path: 'A.txt', data: '' }, { path: 'a.txt', data: '' }] }, { files: Array.from({ length: 4097 }, (_, i) => ({ path: `${i}.txt`, data: '' })) },
  ]) expect(() => exportedFiles(wrong)).toThrow();
});
