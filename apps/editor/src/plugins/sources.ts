import { MAX_MANIFEST_BYTES, MAX_PACKAGE_BYTES, manifestProblem, packageFiles, parseManifest, type PluginManifest } from './manifest';

/** A plugin with the files it needs: its code, its panels and its script libraries, by path. */
export interface PluginPackage { manifest: PluginManifest; files: Record<string, string> }

/** The files of a package as text. Plugins are text: code, pages and TypeScript. */
const decoder = new TextDecoder('utf-8', { fatal: true });

/** What the desktop scanner reports: plugin.json files by folder, each still to be checked here. */
export interface DesktopCatalog { folder: string; plugins: unknown[]; issues: string[] }

export async function discoverDesktopPlugins(folder: string | null) {
  const { invoke } = await import('@tauri-apps/api/core');
  const catalog = await invoke<DesktopCatalog | null>('desktop_plugins_discover', { folder });
  if (!catalog || typeof catalog.folder !== 'string' || !Array.isArray(catalog.plugins)) throw Error('Could not scan the plugin folders.');
  const manifests: PluginManifest[] = [], issues = Array.isArray(catalog.issues) ? catalog.issues.filter(issue => typeof issue === 'string') : [];
  for (const raw of catalog.plugins) {
    try {
      manifests.push(parseManifest(raw));
    } catch (cause) {
      const id = raw && typeof raw === 'object' && 'id' in raw ? String((raw as { id: unknown }).id) : 'A plugin';
      issues.push(`${id}: ${manifestProblem(cause)}`);
    }
  }
  return { folder: catalog.folder, manifests, issues };
}

const encoder = new TextEncoder();
/** Reads a package from the plugin folder again, with its files, when it is first used. */
export async function loadDesktopPackage(folder: string | null, known: PluginManifest): Promise<PluginPackage> {
  const { invoke } = await import('@tauri-apps/api/core');
  let paths = packageFiles(known).map(file => file.path);
  // The plugin.json read now may name other files than the one found by the scan: ask once more.
  for (let attempt = 0; attempt < 2; attempt++) {
    const loaded = await invoke<{ manifest: unknown; files: Record<string, unknown> } | null>('desktop_plugins_load', { folder, id: known.id, paths });
    if (!loaded || typeof loaded !== 'object' || !loaded.files || typeof loaded.files !== 'object') throw Error('Could not read the plugin.');
    let manifest: PluginManifest;
    try {
      manifest = parseManifest(loaded.manifest);
    } catch (cause) {
      throw Error(manifestProblem(cause));
    }
    if (manifest.id !== known.id) throw Error('The plugin folder changed. Scan again in Window > Plugins.');
    const needed = packageFiles(manifest);
    if (needed.some(file => typeof loaded.files[file.path] !== 'string')) {
      paths = needed.map(file => file.path);
      continue;
    }
    const files: Record<string, string> = {};
    for (const { path, limit } of needed) {
      const text = loaded.files[path] as string;
      if (encoder.encode(text).byteLength > limit) throw Error(`${path} exceeds ${Math.round(limit / 1024)} KiB.`);
      files[path] = text;
    }
    return { manifest, files };
  }
  throw Error('The plugin changed while it was read. Try again.');
}

// Browsers keep installed packages in IndexedDB, one record per plugin ID.
const DATABASE = 'splash-plugins-v1', STORE = 'packages';
function openDatabase() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const database = await openDatabase();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction(STORE, mode);
      const request = run(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error ?? Error('The plugin storage refused the change.'));
    });
  } finally {
    database.close();
  }
}

/** Packages installed in this browser. One that no longer checks out is reported, not loaded. */
export async function browserPackages(): Promise<{ packages: PluginPackage[]; issues: string[] }> {
  const records = await withStore<unknown[]>('readonly', store => store.getAll());
  const packages: PluginPackage[] = [], issues: string[] = [];
  for (const record of records) {
    try {
      const { manifest, files } = record as { manifest: unknown; files: Record<string, string> };
      const checked = parseManifest(manifest);
      for (const { path } of packageFiles(checked))
        if (typeof files?.[path] !== 'string') throw Error(`The package is missing ${path}.`);
      packages.push({ manifest: checked, files });
    } catch (cause) {
      issues.push(manifestProblem(cause));
    }
  }
  packages.sort((a, b) => a.manifest.name.localeCompare(b.manifest.name));
  return { packages, issues };
}

export function removeBrowserPackage(id: string) {
  return withStore('readwrite', store => store.delete(id));
}

/**
 * Reads a plugin folder the user chose (an <input webkitdirectory> list) into a package and keeps
 * it in this browser. The folder holds plugin.json at its top and the files it names.
 */
export async function installBrowserPackage(chosen: readonly File[]): Promise<PluginPackage> {
  const byPath = new Map<string, File>();
  for (const file of chosen) {
    const relative = (file.webkitRelativePath || file.name).replace(/\\/g, '/');
    // The chosen folder's own name comes first.
    const inside = relative.includes('/') ? relative.slice(relative.indexOf('/') + 1) : relative;
    byPath.set(inside, file);
  }
  const manifestFile = byPath.get('plugin.json');
  if (!manifestFile) throw Error('Choose the plugin\'s folder: the one with plugin.json in it.');
  if (manifestFile.size > MAX_MANIFEST_BYTES) throw Error('plugin.json exceeds 16 KiB.');
  let raw: unknown;
  try {
    raw = JSON.parse(decoder.decode(await manifestFile.arrayBuffer()));
  } catch (cause) {
    throw Error(`Invalid plugin.json: ${cause instanceof Error ? cause.message : String(cause)}`);
  }
  let manifest: PluginManifest;
  try {
    manifest = parseManifest(raw);
  } catch (cause) {
    throw Error(manifestProblem(cause));
  }
  const files: Record<string, string> = {};
  let total = 0;
  for (const { path, limit } of packageFiles(manifest)) {
    const file = byPath.get(path);
    if (!file) throw Error(`The folder is missing ${path}, which plugin.json names.`);
    if (file.size > limit) throw Error(`${path} exceeds ${Math.round(limit / 1024)} KiB.`);
    total += file.size;
    if (total > MAX_PACKAGE_BYTES) throw Error('A plugin package is limited to 16 MiB.');
    try {
      files[path] = decoder.decode(await file.arrayBuffer());
    } catch {
      throw Error(`${path} is not UTF-8 text.`);
    }
  }
  const installed: PluginPackage = { manifest, files };
  await withStore('readwrite', store => store.put({ manifest: raw, files }, manifest.id));
  return installed;
}
