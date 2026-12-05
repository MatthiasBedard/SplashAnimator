import { clone, symbolLayers, symbolArtworks, validateProject, type Project, type Layer, type Vector } from './index';
import type { LibraryItemKind } from './library';
import { projectSceneData } from './scenes';

export function prepareLibraryDeletion(source: Project, items: {kind: LibraryItemKind; id: string}[]) {
  const project = clone(source);
  const symbols = new Set(items.filter(item => item.kind === 'symbol').map(item => item.id));
  const assets = new Set(items.filter(item => item.kind !== 'symbol').map(item => item.id));
  const removedSymbol = (shape: Vector) => shape.kind === 'symbol' && symbols.has(shape.symbolId!);
  const emptied: string[] = [];
  // A definition must contain artwork. Include enclosing definitions only if their last artwork disappears.
  let previousSize;
  do {
    previousSize = symbols.size;
    for (const symbol of project.symbols ?? []) {
      if (!symbols.has(symbol.id) && symbolArtworks(symbol).every(art => art.every(removedSymbol))) {
        symbols.add(symbol.id);
        emptied.push(symbol.name);
      }
    }
  } while (symbols.size !== previousSize);

  function cleanLayer(layer: Layer, liveOwner: { liveMotionSpans?: Layer['liveMotionSpans'] } = layer) {
    const removed = new Map<number, string[]>();
    const changed = new Set<number>();
    for (const key of layer.keys) {
      const ids = key.shapes.filter(removedSymbol).map(shape => shape.id);
      if (ids.length) {
        removed.set(key.frame, ids);
        changed.add(key.frame);
        key.shapes = key.shapes.filter(shape => !removedSymbol(shape));
        if (!key.shapes.length) delete key.openMotionTween;
      }
      for (const shape of key.shapes) if (shape.bitmap && assets.has(shape.bitmap.assetId)) {
        delete shape.bitmap;
        changed.add(key.frame);
      }
    }
    const unaffected = (span: {start:number; end:number}) =>
      !Array.from(changed).some(frame => span.start <= frame && frame <= span.end);
    if (layer.motionSpans) layer.motionSpans = layer.motionSpans.filter(unaffected);
    // A symbol timeline keeps a removed tween's saved frames as ordinary keys.
    if (liveOwner.liveMotionSpans) liveOwner.liveMotionSpans = liveOwner.liveMotionSpans.filter(unaffected);
    return removed;
  }
  for (const scene of projectSceneData(project)) {
    for (const layer of scene.layers) {
      const removed = cleanLayer(layer);
      if (removed.size && scene.opacityBindings) scene.opacityBindings = scene.opacityBindings.filter(binding =>
        binding.layerId !== layer.id || !layer.keys.some((key,index) =>
          key.frame <= binding.end && (layer.keys[index+1]?.frame ?? Infinity) > binding.start &&
          removed.get(key.frame)?.includes(binding.shapeId)));
    }
    if (scene.audioClips) scene.audioClips = scene.audioClips.filter(clip => !assets.has(clip.assetId));
  }
  if (project.symbols) project.symbols = project.symbols.filter(symbol => !symbols.has(symbol.id));
  for (const symbol of project.symbols ?? []) {
    const layers = symbolLayers(symbol);
    const stored = [symbol.timeline, ...(symbol.timeline?.layers ?? [])];
    layers.forEach((layer, index) => cleanLayer(layer, stored[index] ?? layer));
    if (symbol.timeline?.liveMotionSpans?.length === 0) delete symbol.timeline.liveMotionSpans;
    for (const layer of symbol.timeline?.layers ?? []) if (layer.liveMotionSpans?.length === 0) delete layer.liveMotionSpans;
    // The base layer and its frame zero are projections of the definition.
    symbol.shapes = layers[0].keys[0].shapes;
    if (!layers[0].keys[0].openMotionTween) delete symbol.openMotionTween;
    if (symbol.timeline?.motionSpans) symbol.timeline.motionSpans = layers[0].motionSpans;
    if (symbol.timeline?.audioClips) symbol.timeline.audioClips = symbol.timeline.audioClips.filter(clip => !assets.has(clip.assetId));
    if (symbol.buttonSounds) {
      for (const state of ['up','over','down'] as const) if (assets.has(symbol.buttonSounds[state]!)) delete symbol.buttonSounds[state];
      if (!Object.keys(symbol.buttonSounds).length) delete symbol.buttonSounds;
    }
  }
  project.assets = project.assets.filter(asset => !assets.has(asset.id));
  const kept = (item: {kind:LibraryItemKind; id:string}) => !(item.kind === 'symbol' ? symbols : assets).has(item.id);
  if (project.libraryItems) project.libraryItems = project.libraryItems.filter(kept);
  if (project.libraryLinks) project.libraryLinks = project.libraryLinks.filter(kept);
  validateProject(project);
  return {project, emptied};
}
