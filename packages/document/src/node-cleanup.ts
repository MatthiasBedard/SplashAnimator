import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import type { NodeDirectoryStore } from './node-store';
import type { Manifest } from './storage';

// Development server counterpart of project_cleanup.rs. Never accept file paths from the client.
const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const generated = new RegExp('^(vectors/|timelines/main-|scenes/(main|catalog)-)' + uuid + '[.]json$');
const previous = new RegExp('^[.]splash/autosaves/previous-' + uuid + '[.]json$');
const current = 'project.json';
const latest = '.splash/autosaves/latest.json';
const invalid = 'Could not verify every project revision. No files were removed.';
const changed = 'The project changed. Scan again before cleaning up.';
export type CleanupChoice = { stamp: string; keep: number; unused: boolean };

async function scan(store: NodeDirectoryStore, revision: string) {
  const hash = createHash('sha256');
  const entries = new Map<string, { size: number; stamp: string; modified: number }>();
  const seen = new Set<string>();
  const history: { name: string; parts: string[]; savedAt: string }[] = [];
  let saved = false;
  for (const dir of ['', '.splash/autosaves/', 'splash-autosaves/', 'vectors/', 'scenes/', 'timelines/']) {
    if (dir && !(await store.exists(dir.slice(0,-1)))) continue;
    const path = dir ? await store.resolve(dir.slice(0,-1)) : store.root;
    for (const leaf of (await fs.readdir(path)).sort()) {
      const name = dir + leaf;
      if (['', '.splash/autosaves/', 'splash-autosaves/'].includes(dir) && /^splash-.*[.]bak$/.test(leaf))
        throw Error('An interrupted save left a backup. Check it before cleanup.');
      const active = [current, latest, 'splash-autosaves/latest.json'].includes(name);
      if (dir === '.splash/autosaves/' && leaf.startsWith('previous-') && leaf.endsWith('.json') && !previous.test(name))
        throw Error(invalid);
      if (!active && !previous.test(name) && !generated.test(name)) continue;
      const stat = await fs.lstat(await store.resolve(name));
      if (!stat.isFile()) throw Error(invalid);
      const stamp = [stat.dev, stat.ino, stat.mtimeMs, stat.size].join('/');
      hash.update(name).update(stamp);
      entries.set(name, { size: stat.size, stamp, modified: stat.mtimeMs });
      if (!active && !previous.test(name)) continue;
      const raw = await store.read(name);
      hash.update(raw);
      const m = JSON.parse(raw) as Manifest;
      const parts = [m.scene, m.timeline, m.vectors, ...(m.sceneCatalog === undefined ? [] : [m.sceneCatalog])];
      if (m.format !== 'splash-directory' || !m.savedAt || typeof m.savedAt !== 'string' ||
          !m.revision || parts.some(part => typeof part !== 'string' || !generated.test(part))) throw Error(invalid);
      if (name === current) saved = m.revision === revision;
      if (active) for (const part of parts) seen.add(part);
      else history.push({ name, parts, savedAt: m.savedAt });
    }
  }
  if (!saved) throw Error('The saved project changed. Reopen it before cleanup.');
  const summarize = (names: string[]) => ({
    files: names.length, bytes: names.reduce((total, name) => total + entries.get(name)!.size, 0),
  });
  history.sort((a,b) => b.savedAt.localeCompare(a.savedAt));
  const groups = history.map(({name, parts}) => {
    const group = [name];
    for (const part of parts) {
      if (!seen.has(part)) group.push(part);
      seen.add(part);
    }
    return group;
  });
  for (const part of seen) if (!entries.has(part)) throw Error(invalid);
  const unused: string[] = [];
  let deferred = 0;
  const cutoff = Date.now() - 3600000;
  for (const [name, entry] of entries) {
    if (!generated.test(name) || seen.has(name)) continue;
    if (entry.modified > 0 && entry.modified < cutoff) unused.push(name);
    else deferred++;
  }
  const report = {
    stamp: hash.update(String(deferred)).digest('hex'),
    history: groups.map((group, i) => ({ ...summarize(group), savedAt: history[i].savedAt })),
    unused: summarize(unused), deferred,
  };
  return { report, groups, unused, entries };
}

export async function cleanupProject(store: NodeDirectoryStore, revision: string, choice?: CleanupChoice) {
  if (!choice) return (await scan(store, revision)).report;
  await fs.mkdir(await store.resolve('.splash/autosaves'), { recursive: true });
  const locks: { path: string; handle: fs.FileHandle }[] = [];
  try {
    for (const name of [current, latest]) {
      const path = await store.resolve(name + '.lock');
      const handle = await fs.open(path, 'wx').catch(() => { throw Error('Project is busy. Retry after saving.'); });
      locks.push({ path, handle });
    }
    const { report, groups, unused, entries } = await scan(store, revision);
    if (choice.stamp !== report.stamp || !Number.isSafeInteger(choice.keep) || choice.keep < 0 ||
        choice.keep > groups.length || typeof choice.unused !== 'boolean') throw Error(changed);
    const remove = groups.slice(choice.keep);
    const files = [...remove.map(group => group[0]), ...remove.flatMap(group => group.slice(1)), ...(choice.unused ? unused : [])];
    for (const name of files) {
      const file = await store.resolve(name);
      const stat = await fs.lstat(file);
      if (!stat.isFile() || [stat.dev, stat.ino, stat.mtimeMs, stat.size].join('/') !== entries.get(name)?.stamp)
        throw Error(changed);
      await fs.unlink(file);
    }
    return null;
  } finally {
    for (const {path, handle} of locks.reverse()) {
      try {
        const original = await handle.stat(), now = await fs.lstat(path);
        if (original.dev === now.dev && original.ino === now.ino) await fs.unlink(path);
      } finally { await handle.close(); }
    }
  }
}
