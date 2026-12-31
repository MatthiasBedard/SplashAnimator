import { afterEach, expect, it } from 'vitest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { id, newProject } from '../packages/document/src';
import { createDirectory, NodeDirectoryStore } from '../packages/document/src/node-store';
import { cleanupProject } from '../packages/document/src/node-cleanup';
import { loadProject, saveProject } from '../packages/document/src/storage';

const roots: string[] = [];
async function fixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'splash-cleanup-'));
  roots.push(root);
  const store = new NodeDirectoryStore(path.join(root, 'Art.spl'));
  await createDirectory(store.root);
  const p = newProject('Original');
  const first = await saveProject(store, p, null);
  p.name = 'Saved';
  const saved = await saveProject(store, p, first);
  const revision = JSON.parse(saved).revision;
  p.name = 'Draft';
  const draft = await saveProject(store, p, null, true);
  p.name = 'Latest';
  await saveProject(store, p, draft, true);
  return { store, revision, first, saved, draft };
}
afterEach(async () => {
  for (const root of roots.splice(0)) await fs.rm(root, { recursive: true, force: true });
});

it('counts shared files once and preserves saved, autosaved and retained revision data', async () => {
  const { store, revision, first, saved, draft } = await fixture();
  const extra = '.splash/autosaves/previous-' + id() + '.json';
  await store.writeNew(extra, saved);
  const preview = (await cleanupProject(store, revision))!;
  expect(preview.history).toHaveLength(3);
  expect(preview.history[1].files).toBe(1);
  expect(preview.history[1].bytes).toBe(Buffer.byteLength(saved));
  expect(preview.unused.files).toBe(0);
  expect(await store.exists(extra)).toBe(true);
  await cleanupProject(store, revision, { stamp: preview.stamp, keep: 1, unused: false });
  expect(await store.exists(extra)).toBe(false);
  for (const name of ['scene', 'timeline', 'vectors']) {
    expect(await store.exists(JSON.parse(first)[name])).toBe(false);
    expect(await store.exists(JSON.parse(draft)[name])).toBe(true);
  }
  expect((await loadProject(store)).project.name).toBe('Saved');
  expect((await loadProject(store, true)).project.name).toBe('Latest');
  expect((await cleanupProject(store, revision))!.history).toHaveLength(1);
});

it('only removes old unreferenced generated files when selected', async () => {
  const { store, revision } = await fixture();
  const old = 'vectors/' + id() + '.json';
  const fresh = 'scenes/main-' + id() + '.json';
  const custom = ['assets/image.png', 'scripts/drawing.ts', 'vectors/notes.json'];
  const earlier = new Date(Date.now() - 7200000);
  for (const name of [old, ...custom]) {
    await store.writeNew(name, '{}');
    await fs.utimes(await store.resolve(name), earlier, earlier);
  }
  await store.writeNew(fresh, '{}');
  const preview = (await cleanupProject(store, revision))!;
  expect(preview.unused).toEqual({ files: 1, bytes: 2 });
  expect(preview.deferred).toBe(1);
  await cleanupProject(store, revision, { stamp: preview.stamp, keep: preview.history.length, unused: true });
  expect(await store.exists(old)).toBe(false);
  for (const name of [...custom, fresh]) expect(await store.exists(name)).toBe(true);
  const next = (await cleanupProject(store, revision))!;
  expect(next.history).toEqual(preview.history);
  await cleanupProject(store, revision, { stamp: next.stamp, keep: 0, unused: false });
  expect((await cleanupProject(store, revision))!.history).toEqual([]);
  expect((await loadProject(store, true)).project.name).toBe('Latest');
});

it('refuses stale previews, locked projects and unreadable recovery manifests', async () => {
  const { store, revision, first } = await fixture();
  const preview = (await cleanupProject(store, revision))!;
  const apply = () => cleanupProject(store, revision, { stamp: preview.stamp, keep: 0, unused: true });
  const lock = '.splash/autosaves/latest.json.lock';
  await store.writeNew(lock, 'busy');
  await expect(apply()).rejects.toThrow(/busy/);
  expect(await store.read(lock)).toBe('busy');
  await fs.unlink(await store.resolve(lock));
  const backup = 'splash-' + id() + '.bak';
  await store.writeNew(backup, first);
  await expect(apply()).rejects.toThrow(/backup/);
  await fs.unlink(await store.resolve(backup));
  await store.writeNew('vectors/' + id() + '.json', '{}');
  await expect(apply()).rejects.toThrow(/changed/);
  await expect(cleanupProject(store, id())).rejects.toThrow(/Reopen/);
  await store.writeNew('.splash/autosaves/previous-' + id() + '.json', '{}');
  await expect(apply()).rejects.toThrow(/verify/);
  expect(await store.exists(JSON.parse(first).vectors)).toBe(true);
  expect(await store.exists('project.json.lock')).toBe(false);
});
