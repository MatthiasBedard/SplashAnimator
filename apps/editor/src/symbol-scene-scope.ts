import { clone, newProject, schemaVersionForSymbols, symbolArtworks, symbolAuthoredLayers, symbolHasLiveMotion, validateButtonSounds, validateProject, type ButtonSounds, type ButtonSoundState, type ButtonStates, type Project, type SymbolDefinition } from '../../../packages/document/src';
import { validateLiveGraphicData } from '../../../packages/document/src/live-motion';
import { selectionTrajectoryStamp as stamp } from '../../../packages/animation/src/selection-trajectory';
import { inversePoint, transformVectors, type Matrix } from '../../../packages/geometry/src/affine';
import type { SymbolEditContext } from '../../../packages/geometry/src/symbol-context';
import { updateSymbolTimelines } from '../../../packages/geometry/src/symbols';
import { bakeLiveTweenFrames, rebakeSymbolLiveTweens } from '../../../packages/animation/src/symbol-live-motion';
import { createLiveMotionSpanSampler, prepareCreateLiveMotionSpans } from '../../../packages/animation/src/live-motion';
import { requireOwnedMotionInterior, sameMotionArtwork } from '../../../packages/animation/src/motion-ownership';
import type { LiveMotionSpan } from '../../../packages/document/src/live-motion';
import { authoringLayerMasks } from './layer-outline';
import { applyScopedLibraryChanges, assetLibraryHeader, hasLibraryChanges, libraryOps, libraryOrganizationFields, replayLibraryOps, scopedLibraryChanges, sceneScriptsField, symbolLibraryFields, withoutLibraryEntry, type ScopedLibraryChanges } from './symbol-library-draft';
import { extractEditedSymbolMask, prepareSymbolReferencePass } from './symbol-reference-masks';

type SymbolSceneProject = Project & { symbolSceneButtonStates?: ButtonStates; symbolSceneButtonSounds?: ButtonSounds; symbolSceneNestedIds?: string[]; symbolSceneAssetIds?: string[]; symbolSceneLibraryOps?: unknown[] };
export const buttonStateRoles = ['up', 'over', 'down', 'hit'] as const;

export function symbolSceneButtonStates(project: Project) {
  return (project as SymbolSceneProject).symbolSceneButtonStates;
}

export function setSymbolSceneButtonFrame(project: Project, role: keyof ButtonStates, frame: number) {
  const states = symbolSceneButtonStates(project);
  if (!states || !buttonStateRoles.includes(role) || !Number.isInteger(frame) || frame < 0 || frame >= project.duration)
    throw Error('Choose a Button state frame within the timeline.');
  states[role] = frame;
}

export function symbolSceneButtonSounds(project: Project) {
  return (project as SymbolSceneProject).symbolSceneButtonSounds;
}

export function setSymbolSceneButtonSound(project: SymbolSceneProject, role: ButtonSoundState, assetId: string) {
  const sounds = { ...symbolSceneButtonSounds(project) };
  if (assetId) sounds[role] = assetId;
  else delete sounds[role];
  const next = Object.keys(sounds).length ? sounds : undefined;
  validateButtonSounds(next, symbolSceneButtonStates(project),
    new Set(project.assets.filter(asset => asset.audio).map(asset => asset.id)), 76);
  if (next) project.symbolSceneButtonSounds = next;
  else delete project.symbolSceneButtonSounds;
}

export function scopedAssets(original: Project, edited: SymbolSceneProject): Project['assets'] {
  const ids = edited.symbolSceneAssetIds;
  if (ids === undefined) return [];
  // Library commands in the draft may delete, rename or replace original assets.
  const base = libraryOps(edited).length ? replayLibraryOps(original, libraryOps(edited)).assets : original.assets;
  const added = edited.assets.slice(base.length);
  if (!Array.isArray(ids) || !added.length || ids.length !== added.length ||
      stamp(edited.assets.slice(0, base.length).map(assetLibraryHeader)) !== stamp(base.map(assetLibraryHeader)) ||
      added.some((asset, i) => asset.id !== ids[i] ||
        (asset.font ? asset.bitmap !== undefined || asset.audio !== undefined
          : asset.audio ? asset.bitmap !== undefined : !asset.bitmap?.dataUrl)))
    throw Error('The symbol draft changes unowned library assets.');
  return added;
}

function ownScopedAssets(draft: SymbolSceneProject, assets: Project['assets']) {
  if (assets.length)
    draft.symbolSceneAssetIds = [...draft.symbolSceneAssetIds ?? [], ...assets.map(asset => asset.id)];
}

export function addScopedAssets(draft: SymbolSceneProject, assets: Project['assets']) {
  draft.assets.push(...clone(assets));
  ownScopedAssets(draft, assets);
}

export function scopedNestedDefinitions(original: Project, edited: Project): SymbolDefinition[] {
  const ids = (edited as SymbolSceneProject).symbolSceneNestedIds;
  if (ids === undefined) return [];
  if (!Array.isArray(ids) || !ids.length) throw Error('Invalid nested symbol draft ownership.');
  const owned = new Set(ids);
  if (owned.size !== ids.length ||
      ids.some(id => typeof id !== 'string' || !edited.symbols?.some(definition => definition.id === id)))
    throw Error('Invalid nested symbol draft ownership.');
  // Library commands in the draft may delete symbols or move their artwork.
  const base = libraryOps(edited).length ? replayLibraryOps(original, libraryOps(edited)) : original;
  const originalIds = new Set(base.symbols?.map(definition => definition.id));
  const artworkFields = new Set(['shapes', 'timeline', 'buttonStates', 'buttonSounds', 'baseLayer', 'multiFramePivot', 'openMotionTween']);
  // Renaming or retyping any symbol in the Library, or editing its frame scripts,
  // is allowed, as on the main timeline.
  const libraryHeader = (p: Project) => (p.symbols ?? []).filter(definition => originalIds.has(definition.id) || !owned.has(definition.id)).map(definition =>
    Object.fromEntries(Object.entries(withoutLibraryEntry(definition)).filter(([key]) => !owned.has(definition.id) || !artworkFields.has(key))));
  if (stamp(libraryHeader(base)) !== stamp(libraryHeader(edited)))
    throw Error('This edit changes unowned library data.');
  return edited.symbols!.filter(definition => owned.has(definition.id));
}

export function stageScopedNestedDefinitions(original: Project, edited: Project, definitions: readonly SymbolDefinition[], assets: Project['assets'] = [],
    library?: ScopedLibraryChanges): Project {
  validateLiveGraphicData(edited);
  const previous = scopedNestedDefinitions(original, edited);
  const candidate: SymbolSceneProject = composeScopedSymbolProject(edited, definitions, assets, library ? [library] : [], true);
  // The enclosing draft publishes the child's Library commands after its own.
  if (library?.ops.length) candidate.symbolSceneLibraryOps = [...libraryOps(edited), ...library.ops];
  ownScopedAssets(candidate, assets);
  candidate.symbolSceneNestedIds = [...new Set([...previous, ...definitions].map(definition => definition.id))];
  scopedNestedDefinitions(original, candidate);
  return candidate;
}

export function ownScopedSymbolCreation(original: Project, before: Project, candidate: SymbolSceneProject, id: string) {
  if (before.symbols?.some(definition => definition.id === id) || !candidate.symbols?.some(definition => definition.id === id))
    throw Error('The new nested symbol identity changed.');
  const previous = scopedNestedDefinitions(original, before);
  candidate.symbolSceneNestedIds = [...previous.map(definition => definition.id), id];
  scopedNestedDefinitions(original, candidate);
}

/** Symbols and assets a Library command added to a symbol draft belong to that draft
 * until the symbol is saved, like artwork placed or converted inside it. */
export function ownScopedLibraryAdditions(original: Project, before: Project, candidate: SymbolSceneProject) {
  const symbolIds = new Set(before.symbols?.map(definition => definition.id));
  const added = (candidate.symbols ?? []).filter(definition => !symbolIds.has(definition.id)).map(definition => definition.id);
  if (added.length)
    candidate.symbolSceneNestedIds = [...scopedNestedDefinitions(original, before).map(definition => definition.id), ...added];
  const assetIds = new Set(before.assets.map(asset => asset.id));
  const assets = candidate.assets.filter(asset => !assetIds.has(asset.id));
  if (assets.length) {
    // New assets follow the draft's own assets, where publication expects them.
    candidate.assets = [...candidate.assets.filter(asset => assetIds.has(asset.id)), ...assets];
    ownScopedAssets(candidate, assets);
  }
  scopedNestedDefinitions(original, candidate);
  scopedAssets(original, candidate);
}

/** Compose the full graph before replacing any definition or publishing new library entries. */
export function composeScopedSymbolProject(enclosing: Project, definitions: readonly SymbolDefinition[], assets: Project['assets'] = [],
    library: readonly ScopedLibraryChanges[] = [], enclosingDraft = false): Project {
  validateLiveGraphicData(enclosing);
  // Library commands from the drafts run first, outermost draft first, then their artwork replaces the definitions.
  let source = enclosing;
  for (const changes of library) source = applyScopedLibraryChanges(source, changes, enclosingDraft);
  validateLiveGraphicData(assets);
  validateLiveGraphicData(definitions);
  const replacements = new Map(definitions.map(definition => [definition.id, definition]));
  if (replacements.size !== definitions.length) throw Error('Duplicate scoped symbol draft.');
  const existing = source.symbols ?? [];
  const existingIds = new Set(existing.map(definition => definition.id));
  const additions = definitions.filter(definition => !existingIds.has(definition.id));
  const symbols = [...existing.map(definition => replacements.get(definition.id) ?? definition), ...additions];
  const schemaVersion = schemaVersionForSymbols(symbols, source.schemaVersion);
  validateProject({ ...source, schemaVersion, assets: [...source.assets, ...assets], symbols });
  const candidate = clone(source);
  candidate.schemaVersion = schemaVersion;
  candidate.assets.push(...clone(assets));
  candidate.symbols = [...(candidate.symbols ?? []), ...clone(additions)];
  updateSymbolTimelines(candidate, definitions.filter(definition => existingIds.has(definition.id)).map(definition => [definition.id, definition]));
  rebakeDependentLiveTweens(candidate, replacements);
  return candidate;
}

/** A live tween in a symbol that places an edited symbol can draw differently
 * now, so its saved in-between frames are redrawn. */
function rebakeDependentLiveTweens(project: Project, edited: ReadonlyMap<string, SymbolDefinition>) {
  const changed = new Set(edited.keys());
  const symbols = project.symbols ?? [];
  let grew = true;
  while (grew) {
    grew = false;
    for (const definition of symbols)
      if (!changed.has(definition.id) && symbolArtworks(definition).some(shapes =>
        shapes.some(shape => shape.kind === 'symbol' && changed.has(shape.symbolId!)))) {
        changed.add(definition.id);
        grew = true;
      }
  }
  project.symbols = symbols.map(definition => !edited.has(definition.id) && changed.has(definition.id) &&
    symbolHasLiveMotion(definition) ? rebakeSymbolLiveTweens(symbols, definition) : definition);
  if (symbols.some((definition, i) => definition !== project.symbols![i])) validateProject(project);
}

const continuityModes = [undefined, 'graphics', 'graphic-with-movies', 'movies', 'movie-trees'] as const;
/** Older symbols saved each tween as generated keys. Turn each one into a live tween
 * when the live tween draws exactly the same frames; otherwise leave it as it was. */
export function upgradeSymbolTweens(project: Project): Project {
  let result = project;
  for (const layer of project.layers) {
    for (const span of layer.motionSpans ?? []) {
      if (!span.autoRefresh) continue;
      const track = result.layers.find(item => item.id === layer.id)!;
      const recipe = track.motionSpans?.find(item => item.id === span.id);
      if (!recipe) continue;
      let generated: ReturnType<typeof requireOwnedMotionInterior>;
      try { generated = requireOwnedMotionInterior(track, recipe); } catch { continue; }
      const owned = new Set(generated);
      const base = clone(result), next = base.layers.find(item => item.id === layer.id)!;
      next.keys = next.keys.filter(key => !owned.has(key) && !generated.some(item => item.frame === key.frame));
      next.motionSpans = next.motionSpans!.filter(item => item.id !== span.id);
      if (!next.motionSpans.length) delete next.motionSpans;
      const shared: Partial<typeof recipe> = clone(recipe);
      delete shared.baseline;
      delete shared.autoRefresh;
      const startShapes = next.keys.find(key => key.frame === recipe.start)?.shapes ?? [];
      for (const mode of continuityModes) {
        if (mode !== undefined && !startShapes.some(shape => shape.kind === 'symbol')) continue;
        if (mode === 'graphic-with-movies' && (startShapes.length !== 1 || shared.rotation?.rigidGroups)) continue;
        const playback = mode === 'graphic-with-movies'
          ? { symbolContinuity: 'graphics', nestedGraphicMovies: 'single-graphic' } as const
          : mode ? { symbolContinuity: mode } : {};
        try {
          const candidate = prepareCreateLiveMotionSpans(base, [{ layerId: layer.id, span: { ...shared, ...playback } as LiveMotionSpan }]);
          const live = candidate.layers.find(item => item.id === layer.id)!.liveMotionSpans!.find(item => item.id === span.id)!;
          const sampler = createLiveMotionSpanSampler(candidate, layer.id, live);
          try {
            if (!generated.every(key => sameMotionArtwork(sampler.sample(key.frame), key.shapes))) continue;
          } finally { sampler.dispose(); }
          result = candidate;
          break;
        } catch { /* This mode does not reproduce the saved frames. */ }
      }
    }
  }
  return result;
}

function localSymbolLayers(definition: SymbolDefinition) {
  // Live tweens own their in-between frames here, exactly as on the main timeline.
  return clone(symbolAuthoredLayers(definition)).map(layer => ({
    ...layer,
    drawingMode: layer.drawingMode ?? (layer.keys.some(key => key.shapes.some(shape =>
      shape.kind === 'text' || shape.kind === 'symbol' || shape.groups?.length)) ? 'object' as const : 'merge' as const),
  }));
}

export function prepareSymbolScene(project: Project, definition: SymbolDefinition, context?: SymbolEditContext) {
  const m = context?.matrix, owners = context?.referenceLayers;
  const masks = project.layerMasks ?? [];
  validateLiveGraphicData(definition);
  const extent = { width: Math.max(1, Math.ceil(definition.width)), height: Math.max(1, Math.ceil(definition.height)) };
  if (![definition.width, definition.height].every(n => Number.isFinite(n) && n >= 0) ||
      !Object.values(extent).every(Number.isSafeInteger) ||
      (m && (!m.every(Number.isFinite) || (masks.length && !owners))))
    return null;
  let stage;
  if (context && m) {
    const [a, b, c, d] = m;
    const scale = Math.hypot(a, b), det = a * d - b * c;
    if (!Number.isFinite(scale) || !Number.isFinite(det) || det === 0) return null;
    // The perpendicular component stays signed to preserve reflections.
    const uniform = a === d && b === -c;
    const aspect = uniform ? 1 : (a / scale * d - b / scale * c) / scale;
    const shear = uniform ? 0 : (a / scale * c + b / scale * d) / scale;
    const origin = inversePoint(m, { x: 0, y: 0 });
    const inverse: Matrix = [d / det, -b / det, -c / det, a / det, origin.x, origin.y];
    if (aspect === 0 || ![aspect, shear, ...inverse].every(Number.isFinite)) return null;
    const reference = clone(context);
    transformVectors(reference.under, inverse);
    transformVectors(reference.over, inverse);
    const activeMasks = authoringLayerMasks(project.layers, masks);
    const root = reference.referenceLayers?.root;
    const editedMask = root && activeMasks.find(mask => mask.maskLayerId === root || mask.layerIds.includes(root));
    const enclosingMask = editedMask ? extractEditedSymbolMask(reference, editedMask) : undefined;
    const otherMasks = editedMask ? activeMasks.filter(mask => mask !== editedMask) : activeMasks;
    stage = {
      ...reference, inverse, scale, aspect, shear, rotation: Math.atan2(b, a) * 180 / Math.PI,
      enclosingMask,
      underPass: reference.referenceLayers && prepareSymbolReferencePass(reference.under, reference.underOutline, reference.referenceLayers.under, otherMasks),
      overPass: reference.referenceLayers && prepareSymbolReferencePass(reference.over, reference.overOutline, reference.referenceLayers.over, otherMasks),
    };
  }
  const local: SymbolSceneProject = newProject(definition.name);
  local.schemaVersion = project.schemaVersion;
  if (definition.timeline?.layerMasks) local.layerMasks = clone(definition.timeline.layerMasks);
  // The shared workspace draws at definition coordinates. Its temporary document still obeys scene limits.
  local.width = Math.min(extent.width, 8192);
  local.height = Math.min(extent.height, 8192);
  local.fps = project.fps;
  local.background = project.background;
  local.duration = definition.timeline?.duration ?? 1;
  if (definition.buttonStates) local.symbolSceneButtonStates = clone(definition.buttonStates);
  if (definition.buttonSounds) local.symbolSceneButtonSounds = clone(definition.buttonSounds);
  local.assets = clone(project.assets);
  if (project.symbols) local.symbols = clone(project.symbols);
  if (project.libraryFolders) local.libraryFolders = clone(project.libraryFolders);
  if (project.libraryLinks) local.libraryLinks = clone(project.libraryLinks);
  if (project.libraryItems) local.libraryItems = clone(project.libraryItems);
  if (definition.timeline?.folders) local.folders = clone(definition.timeline.folders);
  if (definition.timeline?.frameScripts) local.frameScripts = clone(definition.timeline.frameScripts);
  if (definition.timeline?.frameLabels) local.frameLabels = clone(definition.timeline.frameLabels);
  if (definition.timeline?.frameComments) local.frameComments = clone(definition.timeline.frameComments);
  if (definition.timeline?.audioClips) local.audioClips = clone(definition.timeline.audioClips);
  if (definition.multiFramePivot) local.multiFramePivot = clone(definition.multiFramePivot);
  local.layers = localSymbolLayers(definition);
  validateProject(local);
  const upgraded = upgradeSymbolTweens(local);
  return { project: upgraded, extent, stage, original: clone(upgraded) };
}

export function finishSymbolScene(definition: SymbolDefinition, original: Project, edited: Project): SymbolDefinition {
  validateLiveGraphicData(edited);
  validateProject(edited);
  const { layers, duration, frameScripts, frameLabels, frameComments, audioClips, multiFramePivot } = edited;
  const buttonStates = symbolSceneButtonStates(edited);
  if (buttonStates !== undefined && (!buttonStates || Array.isArray(buttonStates) || Object.keys(buttonStates).length !== buttonStateRoles.length ||
      !buttonStateRoles.every(role => Object.hasOwn(buttonStates, role) && Number.isInteger(buttonStates[role]) &&
        buttonStates[role] >= 0 && buttonStates[role] < duration)))
    throw Error('Keep all mapped Button state frames within the timeline.');
  const buttonSounds = (edited as SymbolSceneProject).symbolSceneButtonSounds;
  validateButtonSounds(buttonSounds, buttonStates, new Set(edited.assets.filter(asset => asset.audio).map(asset => asset.id)), 76);
  const localFields = new Set(['layers', 'layerMasks', 'folders', 'duration', 'frameScripts', 'frameLabels', 'frameComments', 'audioClips', 'multiFramePivot', 'symbolSceneButtonSounds']);
  if (edited.schemaVersion === 72 && original.schemaVersion < 72 && layers.some(layer => layer.keys.some(key => key.endOfLayer)))
    localFields.add('schemaVersion');
  const children = scopedNestedDefinitions(original, edited);
  if (original.schemaVersion < edited.schemaVersion && edited.schemaVersion >= 77) localFields.add('schemaVersion');
  if (children.length) {
    if (original.schemaVersion === 59 && edited.schemaVersion === 60 &&
        children.some(d => d.timeline?.layerMasks)) localFields.add('schemaVersion');
    if (original.schemaVersion < 76 && edited.schemaVersion === 76 && children.some(d => d.buttonSounds)) localFields.add('schemaVersion');
    localFields.add('symbols');
    localFields.add('symbolSceneNestedIds');
  }
  if (scopedAssets(original, edited).length) {
    localFields.add('assets');
    localFields.add('symbolSceneAssetIds');
  }
  localFields.add('symbolSceneButtonStates');
  // Library management in the draft is published with the symbol, as on the main timeline.
  const library = scopedLibraryChanges(original, edited);
  if (hasLibraryChanges(original, library)) {
    for (const field of [...libraryOrganizationFields, 'symbols', 'assets', 'symbolSceneLibraryOps', 'symbolSceneNestedIds', 'symbolSceneAssetIds', sceneScriptsField])
      localFields.add(field);
  }
  const header = (p: Project) => Object.fromEntries(Object.entries(p).filter(([key]) => !localFields.has(key)));
  if (stamp(header(edited)) !== stamp(header(original)))
    throw Error('This edit changes scene-level data. Undo it before saving the symbol.');
  if (layers[0]?.id !== '@base' || layers[0].guideLayer || duration > 10000)
    throw Error('The symbol needs its Artwork base layer, supported layer settings and at most 10,000 frames.');
  // Save every in-between frame of a live tween with its keys, so the symbol plays
  // everywhere without its recipe.
  // The live draft can be a reactive proxy; sample a plain copy.
  const sampled = layers.some(layer => layer.liveMotionSpans?.length) ? clone(edited) : edited;
  const [base, ...additional] = sampled.layers.map(layer => layer.liveMotionSpans?.length
    ? { ...layer, keys: bakeLiveTweenFrames(sampled, layer) } : layer);
  const next = clone(definition);
  // The edited symbol keeps any Library rename or type change made while it was open.
  const entry = edited.symbols?.find(symbol => symbol.id === definition.id);
  if (entry) for (const field of symbolLibraryFields) {
    if (entry[field] === undefined) delete next[field];
    else (next as Record<string, unknown>)[field] = entry[field];
  }
  if (buttonStates) next.buttonStates = clone(buttonStates);
  else delete next.buttonStates;
  if (buttonSounds) next.buttonSounds = clone(buttonSounds);
  else delete next.buttonSounds;
  next.shapes = clone(base.keys[0].shapes);
  if (base.keys[0].openMotionTween) next.openMotionTween = clone(base.keys[0].openMotionTween);
  else delete next.openMotionTween;
  const { name, visible, locked, outline, outlineColor, folderId } = base;
  const endOfLayer = base.keys[0].endOfLayer;
  const metadata = { name, visible, locked, ...(endOfLayer ? { endOfLayer } : {}), ...(outline !== undefined ? { outline } : {}), ...(outlineColor !== undefined ? { outlineColor } : {}), ...(folderId !== undefined ? { folderId } : {}) };
  if (definition.baseLayer || endOfLayer || name !== 'Artwork' || !visible || locked || outline !== undefined || outlineColor !== undefined || folderId !== undefined)
    next.baseLayer = metadata;
  if (definition.timeline || duration > 1 || additional.length || base.motionSpans || base.liveMotionSpans?.length || edited.folders?.length || frameScripts || frameLabels || frameComments || audioClips?.length) {
    next.timeline = {
      duration, keys: clone(base.keys.slice(1)),
      ...(edited.layerMasks ? { layerMasks: clone(edited.layerMasks) } : {}),
      ...(edited.folders?.length ? { folders: clone(edited.folders) } : {}),
      ...(additional.length || definition.timeline?.layers ? { layers: additional.map(layer => {
        const local = clone(layer);
        if (local.drawingMode === original.layers.find(l => l.id === local.id)?.drawingMode &&
            definition.timeline?.layers?.find(l => l.id === local.id)?.drawingMode === undefined)
          delete local.drawingMode;
        if (local.liveMotionSpans?.length === 0) delete local.liveMotionSpans;
        return local;
      }) } : {}),
      ...(base.motionSpans ? { motionSpans: clone(base.motionSpans) } : {}),
      ...(base.liveMotionSpans?.length ? { liveMotionSpans: clone(base.liveMotionSpans) } : {}),
      ...(frameScripts ? { frameScripts: clone(frameScripts) } : {}),
      ...(frameLabels ? { frameLabels: clone(frameLabels) } : {}),
      ...(frameComments ? { frameComments: clone(frameComments) } : {}),
      ...(audioClips?.length ? { audioClips: clone(audioClips) as NonNullable<SymbolDefinition['timeline']>['audioClips'] } : {}),
    };
  }
  if (multiFramePivot) next.multiFramePivot = clone(multiFramePivot);
  else delete next.multiFramePivot;
  return next;
}
