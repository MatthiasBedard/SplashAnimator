import { id, validateProject, safePath, type Project, type Layer, type Vector } from './index';
import { EMBEDDED_FONT_PAYLOAD_LIMIT } from './embedded-font';
import { MAX_BITMAP_DATA_URL_LENGTH } from './bitmap-limits';
import { projectScenes } from './scenes';
import { inlineBitmapUrl, inlineBitmapUrls, internBitmapDataUrl } from './bitmap-format';
export type CommitReceipt = { warning: string | null };

/** Repository adapters write immutable parts first and publish a revision through commit. */
export interface DirectoryStore {
  read(path: string): Promise<string>;
  writeNew(path: string, content: string): Promise<void>;
  commit(path: string, content: string, expected: string | null): Promise<void | CommitReceipt>;
  exists(path: string): Promise<boolean>;
}
/** Binary WAV persistence is separate from JSON transport. Implementations must never
 * replace an existing destination, including on cancellation or failed writes. */
export interface AudioAssetStore {
  readAudio(path: string, signal?: AbortSignal): Promise<Uint8Array>;
  writeNewAudio(path: string, bytes: Uint8Array, signal?: AbortSignal): Promise<void>;
}
export type Manifest = {
  format: 'splash-directory';
  schemaVersion: Project['schemaVersion'];
  revision: string;
  savedAt: string;
  document: Omit<Project, 'layers' | 'scenes'>;
  scene: string;
  sceneCatalog?: string;
  timeline: string;
  vectors: string;
};
export type Loaded = { project: Project; manifest: string; missingAssets: string[] };

function manifestPath(autosave: boolean) {
  return autosave ? '.splash/autosaves/latest.json' : 'project.json';
}

/** One saved revision as plain files, ready to write. Building it reads nothing from disk,
 * so it can run in a worker; writing it is the only part that needs the store. */
export type EncodedRevision = {
  assets: { path: string; payload: string; font: boolean }[];
  files: { path: string; content: string }[];
  manifestPath: string;
  manifest: string;
};

async function writeVisualAssets(store: DirectoryStore, assets: EncodedRevision['assets']) {
  for (const { path, payload: encoded, font } of assets) {
    // A revision encoded in a worker names session images; the editor's thread holds them.
    const payload = inlineBitmapUrls(encoded);
    if (payload.includes('"blob:')) throw new Error('Bitmap asset data is unavailable; original asset preserved.');
    if (!(await store.exists(path))) {
      await store.writeNew(path, payload);
      continue;
    }
    // Asset paths can be shared by more than one saved revision.
    if ((await store.read(path)) !== payload) {
      const kind = font ? 'Font' : 'Bitmap';
      throw new Error(`${kind} asset conflict; original asset preserved.`);
    }
  }
}

function visualAssetMetadata(asset: Project['assets'][number]) {
  if (asset.bitmap) {
    const { name, width, height } = asset.bitmap;
    return { ...asset, bitmap: { name, width, height } };
  }
  if (asset.font) {
    const { name, family, bytes } = asset.font;
    return { ...asset, font: { name, family, bytes } };
  }
  return asset;
}

export async function saveProject(
  store: DirectoryStore,
  project: Project,
  expected: string | null,
  autosave = false,
): Promise<string> {
  return (await saveProjectWithReceipt(store, project, expected, autosave)).manifest;
}

export async function saveProjectWithReceipt(
  store: DirectoryStore,
  project: Project,
  expected: string | null,
  autosave = false,
): Promise<{ manifest: string; warning: string | null }> {
  return writeProjectRevision(store, encodeProjectRevision(project, autosave), expected);
}

export async function writeProjectRevision(
  store: DirectoryStore,
  encoded: EncodedRevision,
  expected: string | null,
): Promise<{ manifest: string; warning: string | null }> {
  await writeVisualAssets(store, encoded.assets);
  for (const file of encoded.files) await store.writeNew(file.path, file.content);
  // A failed publication leaves the previous manifest pointing at its complete revision.
  const receipt = await store.commit(encoded.manifestPath, encoded.manifest, expected);
  return { manifest: encoded.manifest, warning: receipt?.warning ?? null };
}

export function encodeProjectRevision(project: Project, autosave = false): EncodedRevision {
  const valid = validateProject(project);
  const revision = id();
  const assets: EncodedRevision['assets'] = [];
  for (const asset of valid.assets) {
    const dataUrl = asset.bitmap?.dataUrl ?? asset.font?.dataUrl;
    if (dataUrl) assets.push({ path: asset.path, payload: JSON.stringify({ dataUrl: inlineBitmapUrl(dataUrl) }), font: !!asset.font });
  }

  const { layers, scenes, ...document } = valid;
  document.assets = document.assets.map(visualAssetMetadata);
  const manifest: Manifest = {
    format: 'splash-directory',
    schemaVersion: valid.schemaVersion,
    revision,
    savedAt: new Date().toISOString(),
    document,
    scene: `scenes/main-${revision}.json`,
    ...(scenes ? { sceneCatalog: `scenes/catalog-${revision}.json` } : {}),
    timeline: `timelines/main-${revision}.json`,
    vectors: `vectors/${revision}.json`,
  };
  // The timeline owns timing and the vector table owns artwork for each exposure.
  const vectors: Record<string, Vector[]> = {};
  const timeline = layers.map((layer) => ({
    ...layer,
    keys: layer.keys.map((key) => {
      const ref = `${layer.id}:${key.frame}`;
      vectors[ref] = key.shapes;
      return {
        frame: key.frame,
        ref,
        ...(key.openMotionTween ? { openMotionTween: key.openMotionTween } : {}),
        ...(key.endOfLayer ? { endOfLayer: true as const } : {}),
      };
    }),
  }));
  const json = (v: unknown) => JSON.stringify(v, null, 2) + '\n';
  const { activeId, entries } = projectScenes(valid);
  const files = [{
    path: manifest.scene,
    content: json({
      id: activeId,
      name: entries.find((entry) => entry.id === activeId)!.name,
      timeline: manifest.timeline,
    }),
  }];
  if (manifest.sceneCatalog) files.push({ path: manifest.sceneCatalog, content: json(scenes) });
  files.push({ path: manifest.timeline, content: json(timeline) }, { path: manifest.vectors, content: json(vectors) });
  return { assets, files, manifestPath: manifestPath(autosave), manifest: json(manifest) };
}
function validateManifest(raw: string): Manifest {
  const m = JSON.parse(raw) as Manifest;
  // Only the current format opens. Files from earlier development builds are not converted.
  if (m.format !== 'splash-directory' || !m.document || m.schemaVersion !== 82 || m.document.schemaVersion !== 82)
    throw new Error('Unsupported .spl manifest');
  if ('scenes' in m.document || ('sceneCatalog' in m && typeof m.sceneCatalog !== 'string'))
    throw Error('Invalid scene catalog reference.');
  return m;
}

export async function loadProject(store: DirectoryStore, autosave = false): Promise<Loaded> {
  const raw = await store.read(manifestPath(autosave));
  const m = validateManifest(raw);
  const scene = JSON.parse(await store.read(safePath(m.scene))) as {
    id: string;
    name: string;
    timeline: string;
  };
  if (scene.timeline !== m.timeline) throw new Error('Scene/timeline reference mismatch');
  const timeline = JSON.parse(await store.read(safePath(m.timeline))) as (Omit<Layer, 'keys'> & {
    keys: (Omit<Layer['keys'][number], 'shapes'> & { ref: string })[];
  })[];
  const vectors = JSON.parse(await store.read(safePath(m.vectors))) as Record<string, Vector[]>;
  const layers = timeline.map((l) => ({
    ...l,
    keys: l.keys.map((k) => ({
      frame: k.frame,
      shapes: vectors[k.ref],
      ...('openMotionTween' in k ? { openMotionTween: k.openMotionTween } : {}),
      ...('endOfLayer' in k ? { endOfLayer: k.endOfLayer } : {}),
    })),
  }));
  const sceneCatalog =
    m.sceneCatalog === undefined
      ? {}
      : {
          scenes: JSON.parse(await store.read(safePath(m.sceneCatalog))),
        };
  const project = validateProject({ ...m.document, layers, ...sceneCatalog });
  if (
    project.scenes &&
    (project.scenes.activeId !== scene.id ||
      project.scenes.entries.find((entry) => entry.id === scene.id)?.name !== scene.name)
  )
    throw Error('Open scene does not match its catalog.');
  const missingAssets: string[] = [];
  for (const asset of project.assets) {
    if (!(await store.exists(asset.path))) missingAssets.push(asset.path);
    else if (asset.bitmap || asset.font) {
      const visual = asset.bitmap ?? asset.font!;
      const type = asset.font ? 'Font' : 'Bitmap';
      const content = await store.read(asset.path);
      const payloadLimit = asset.font ? EMBEDDED_FONT_PAYLOAD_LIMIT : MAX_BITMAP_DATA_URL_LENGTH;
      if (content.length > payloadLimit + 100)
        throw new Error(`${type} asset exceeds size limit.`);
      const payload = JSON.parse(content) as { dataUrl?: string };
      if (typeof payload.dataUrl !== 'string')
        throw new Error(`Invalid ${type.toLowerCase()} asset payload.`);
      visual.dataUrl = asset.bitmap ? internBitmapDataUrl(payload.dataUrl) : payload.dataUrl;
    }
  }
  return { project: validateProject(project), manifest: raw, missingAssets };
}
