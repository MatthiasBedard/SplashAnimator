import {
  clone, hasAudioPlaybackWindow, newProject, schemaVersionForSymbols, symbolLayers, type Layer, type Project, type SymbolDefinition, type Vector,
} from '../../../packages/document/src';

/** An isolated mix for audition and visualizing symbol-local time. */
export function symbolAudioProject(
  definition: SymbolDefinition,
  fps: number,
  assets: Project['assets'],
  library: readonly SymbolDefinition[],
): Project | undefined {
  const timeline = definition.timeline;
  if (!timeline) return;
  const clips = timeline.audioClips ?? [];
  const mayHaveNestedAudio = library.some(symbol =>
    symbol.id !== definition.id && !symbol.buttonStates && symbol.timeline?.audioClips?.length,
  );
  if (!clips.length && !mayHaveNestedAudio) return;

  const sources = new Map(library.map(source => [source.id, source]));
  const children = new Map<string, SymbolDefinition | undefined>([[definition.id, undefined]]);

  function audioSymbol(id: string): SymbolDefinition | undefined {
    if (children.has(id)) return children.get(id);
    children.set(id, undefined);
    const source = sources.get(id);
    if (!source?.timeline || source.buttonStates) return;
    const [base, ...layers] = symbolLayers(source).map(audioLayer);
    const audioClips = source.timeline.audioClips;
    const hasPlacements = [base, ...layers].some(layer => layer.keys.some(key => key.shapes.length));
    if (!audioClips?.length && !hasPlacements) return;
    const { name, width, height, baseLayer } = source;
    // Keep clip-only sources valid without bringing artwork and its assets into this mix.
    const shapes: Vector[] = hasPlacements ? base.keys[0].shapes : [{
      id: 'audio-placeholder', kind: 'rectangle', x: 0, y: 0, width: 1, height: 1,
      rotation: 0, fill: '#000000', stroke: '#000000', strokeWidth: 0, points: [],
    }];
    const result = { id, name, width, height, baseLayer, shapes,
      timeline: { duration: source.timeline.duration, audioClips, keys: base.keys.slice(1), layers } };
    children.set(id, result);
    return result;
  }

  function audioLayer({ id, name, visible, locked, guideLayer, keys }: Layer): Layer {
    return { id, name, visible, locked, guideLayer, keys: keys.map(({ frame, shapes, endOfLayer }) => ({
      frame, endOfLayer,
      shapes: mayHaveNestedAudio && visible && !guideLayer ? shapes.flatMap((shape): Vector[] => {
        const { id, symbolId, symbolPlayback } = shape;
        if (shape.kind !== 'symbol' || !symbolId || symbolPlayback?.mode === 'movie' ||
            symbolPlayback?.mode === 'single' || !audioSymbol(symbolId)) return [];
        return [{ id, kind: 'symbol', symbolId, symbolPlayback, x: 0, y: 0, width: 1, height: 1,
          rotation: 0, fill: '#000000', stroke: '#000000', strokeWidth: 0, points: [] }];
      }) : [],
    })) };
  }

  const layers = symbolLayers(definition).map(audioLayer);
  const symbols = [...children.values()].filter(child => child !== undefined);
  if (!clips.length && !symbols.length) return;

  const project = newProject(definition.name);
  project.id = definition.id;
  project.schemaVersion = schemaVersionForSymbols(symbols, clips.some(hasAudioPlaybackWindow) ? 78 : 77);
  project.fps = fps;
  project.duration = timeline.duration;
  project.layers = layers;
  project.audioClips = clips;
  if (symbols.length) project.symbols = symbols;
  const ids = new Set([...clips, ...symbols.flatMap(symbol => symbol.timeline?.audioClips ?? [])].map(clip => clip.assetId));
  project.assets = assets.filter(asset => ids.has(asset.id));
  return clone(project);
}
