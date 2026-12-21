import { expect, test } from 'vitest';
import { checkFieldValues, fieldDefaults, grantSignature, isPackagePath, packageFiles, parseFields, parseManifest } from '../apps/editor/src/plugins/manifest';

const base = { id: 'example.tools', name: 'Tools', version: '1.0.0', apiVersion: 1 };
const problem = (input: unknown) => {
  try {
    parseManifest(input);
    return '';
  } catch (cause) {
    return (cause as Error).message;
  }
};

test('reads a full plugin.json', () => {
  const manifest = parseManifest({
    ...base, description: 'Does things.', main: 'lib/main.js', permissions: ['document.write', 'scripts.write'],
    network: ['https://api.example.com', 'https://api.example.com'], author: 'Someone', homepage: 'https://example.com/tools',
    contributes: {
      commands: [{ id: 'make-grid', title: 'Make grid…', description: 'A grid.' }],
      exporters: [{ id: 'sheet', title: 'Sheet', options: [{ id: 'scale', type: 'number', label: 'Scale', min: 0.1, max: 4, default: 1 }] }],
      panels: [{ id: 'stats', title: 'Stats', html: 'panels/stats.html', width: 300 }],
      scriptLibraries: [{ id: 'kit', title: 'Kit', files: [{ from: 'library/Input.ts', to: 'kit/Input.ts' }] }],
    },
  });
  expect(manifest.network).toEqual(['https://api.example.com']);
  expect(manifest.contributes.panels[0]).toEqual({ id: 'stats', title: 'Stats', html: 'panels/stats.html', width: 300 });
  expect(packageFiles(manifest)).toEqual([
    { path: 'lib/main.js', limit: 4 * 1024 * 1024 },
    { path: 'panels/stats.html', limit: 1024 * 1024 },
    { path: 'library/Input.ts', limit: 1024 * 1024 },
  ]);
  // A plugin with nothing to run needs no code.
  expect(parseManifest(base)).toMatchObject({ permissions: [], network: [], contributes: { commands: [], exporters: [], panels: [], scriptLibraries: [] } });
});

test('names the first problem of a wrong plugin.json', () => {
  expect(problem({ ...base, run: true })).toContain('unknown field "run"');
  expect(problem({ ...base, id: 'Tools' })).toContain('namespaced plugin ID');
  expect(problem({ ...base, apiVersion: 2 })).toContain('Unsupported plugin API version 2');
  expect(problem({ ...base, permissions: ['files.write'] })).toContain('Unknown permission');
  expect(problem({ ...base, permissions: ['document.write', 'document.write'] })).toContain('twice');
  expect(problem({ ...base, network: ['http://example.com'] })).toContain('network entry');
  expect(problem({ ...base, network: ['https://ipc.localhost'] })).toContain('network entry');
  expect(problem({ ...base, homepage: 'http://example.com' })).toContain('https');
  expect(problem({ ...base, main: '../main.js' })).toContain('main must be a relative path');
  expect(problem({ ...base, main: 'main.ts' })).toContain('.js');
  expect(problem({ ...base, contributes: { commands: [{ id: 'go', title: 'Go' }] } })).toContain('needs "main"');
  expect(problem({ ...base, main: 'm.js', contributes: { commands: [{ id: 'go', title: 'Go' }, { id: 'go', title: 'Again' }] } })).toContain('"go" twice');
  expect(problem({ ...base, main: 'm.js', contributes: { commands: [{ id: 'Go!', title: 'Go' }] } })).toContain('short lowercase name');
  expect(problem({ ...base, contributes: { panels: [{ id: 'p', title: 'P', html: 'p.js' }] } })).toContain('.html');
  expect(problem({ ...base, contributes: { panels: [{ id: 'p', title: 'P', html: 'p.html', width: 100 }] } })).toContain('160 to 1600');
  expect(problem({ ...base, contributes: { scriptLibraries: [{ id: 'k', title: 'K', files: [{ from: 'a.ts', to: '../a.ts' }] }] } })).toContain('below the scripts folder');
  expect(problem({ ...base, contributes: { scriptLibraries: [{ id: 'k', title: 'K', files: [{ from: 'a.ts', to: 'A.ts' }, { from: 'b.ts', to: 'a.ts' }] }] } })).toContain('twice');
  expect(problem({ ...base, contributes: { scriptLibraries: [{ id: 'k', title: 'K', files: [] }] } })).toContain('at least one file');
  expect(problem({ ...base, contributes: { menus: [] } })).toContain('unknown field "menus"');
  expect(problem({ ...base, name: 'Bad\u0007name' })).toContain('control characters');
  expect(problem([])).toContain('object');
});

test('package paths stay inside the package', () => {
  // The same cases as package_paths_stay_inside_the_package in src-tauri/src/desktop_plugins.rs.
  for (const good of ['main.js', 'lib/Input.ts', 'panels/stats panel.html', '_x/y-z.js']) expect([good, isPackagePath(good)]).toEqual([good, true]);
  for (const bad of ['', '../main.js', './main.js', 'lib/../../x.js', '/main.js', 'lib\\main.js', 'C:/main.js', 'main.js.', 'lib//main.js', 'con.js', 'lpt1', '.hidden.js', 'a/b/c/d/e/f/g/h/i.js'])
    expect([bad, isPackagePath(bad)]).toEqual([bad, false]);
});

test('a new version that asks for more is a new grant', () => {
  const first = parseManifest({ ...base, permissions: ['document.write'], network: ['https://b.example.com', 'https://a.example.com'] });
  const same = parseManifest({ ...base, version: '1.1.0', network: ['https://a.example.com', 'https://b.example.com'], permissions: ['document.write'] });
  const more = parseManifest({ ...base, permissions: ['document.write', 'scripts.write'], network: ['https://a.example.com', 'https://b.example.com'] });
  expect(grantSignature(same)).toBe(grantSignature(first));
  expect(grantSignature(more)).not.toBe(grantSignature(first));
});

test('form fields have defaults and their values are checked', () => {
  const fields = parseFields([
    { id: 'name', type: 'text', label: 'Name', maxLength: 5 },
    { id: 'count', type: 'number', label: 'Count', min: 1, max: 10 },
    { id: 'on', type: 'checkbox', label: 'On' },
    { id: 'mode', type: 'select', label: 'Mode', options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }], default: 'b' },
    { id: 'tint', type: 'color', label: 'Tint' },
  ], 'fields');
  expect(fieldDefaults(fields)).toEqual({ name: '', count: 1, on: false, mode: 'b', tint: '#000000' });
  expect(checkFieldValues(fields, { name: 'abc', count: 3, on: true, mode: 'a', tint: '#ff8800', extra: 'dropped' }))
    .toEqual({ name: 'abc', count: 3, on: true, mode: 'a', tint: '#ff8800' });
  const valid = { name: 'abc', count: 3, on: true, mode: 'a', tint: '#ff8800' };
  for (const wrong of [{ name: 'abcdef' }, { count: 11 }, { count: '3' }, { on: 'yes' }, { mode: 'c' }, { tint: 'red' }])
    expect(() => checkFieldValues(fields, { ...valid, ...wrong })).toThrow();
  expect(() => parseFields([{ id: 'n', type: 'number', label: 'N', min: 5, max: 1 }], 'fields')).toThrow('min must not be above max');
  expect(() => parseFields([{ id: 's', type: 'select', label: 'S', options: [] }], 'fields')).toThrow('at least one choice');
  expect(() => parseFields([{ id: 'c', type: 'color', label: 'C', default: 'red' }], 'fields')).toThrow('color');
  expect(() => parseFields([{ id: 'x', type: 'file', label: 'X' }], 'fields')).toThrow('type must be one of');
});
