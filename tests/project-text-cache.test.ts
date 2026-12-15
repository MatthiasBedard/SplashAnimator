import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { build } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';

// The cache is made of Svelte derived values, so the fixture is compiled the way the editor is.
type Fixture = typeof import('./fixtures/project-text-cache.svelte');
let fixture: Fixture, out: string;
beforeAll(async () => {
  // Inside the checkout, where the test runner can load the built module from.
  mkdirSync('node_modules/.cache', { recursive: true });
  out = mkdtempSync(path.resolve('node_modules/.cache/splash-project-text-'));
  await build({
    configFile: false, logLevel: 'error', plugins: [svelte()], resolve: { conditions: ['browser'] },
    build: { outDir: out, minify: false, lib: { entry: path.resolve('tests/fixtures/project-text-cache.svelte.ts'), formats: ['es'], fileName: 'fixture' } },
  });
  fixture = await import(pathToFileURL(path.join(out, 'fixture.js')).href) as Fixture;
}, 120_000);
afterAll(() => rmSync(out, { recursive: true, force: true }));

test.each(['plain', 'effect', 'untracked-first effect', 'effect flush'])(
  'the kept project text equals JSON.stringify after every kind of edit (%s)', mode => {
    const results = fixture.exactAfterEveryEdit(mode);
    expect(Object.entries(results).filter(([, ok]) => !ok).map(([label]) => label)).toEqual([]);
    expect(Object.keys(results).length).toBeGreaterThan(10);
  });

test('one edit turns only the shapes it changed into text again, however long the animation', () => {
  for (const keys of [3, 40]) {
    const counts = fixture.shapesSerializedPerEdit(keys, 50);
    expect(counts.exact).toBe(true);
    expect(counts.first).toBe(keys * 50);
    // A new stroke, the other device's stroke taken through live sync, and a point moved in place.
    expect(counts).toMatchObject({ stroke: 1, adopted: 1, moved: 1 });
  }
});

test('sealed point lists are read as plain data inside the reactive project and cannot change in place', () => {
  const results = fixture.sealedGeometryInState();
  expect(Object.entries(results).filter(([, ok]) => !ok).map(([label]) => label)).toEqual([]);
  expect(Object.keys(results).length).toBeGreaterThan(8);
});
