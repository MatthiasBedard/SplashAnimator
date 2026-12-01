import { symbolLayers, type Asset, type ButtonSounds, type Project } from '../../../packages/document/src';
import { decodePcm16WavAsync } from '../../../packages/audio/src/wav-async';

export function movieButtonSoundDefinitions(project: Project) {
  const definitions = new Map(project.symbols?.map(symbol => [symbol.id, symbol]));
  const sounds = new Map<string, ButtonSounds>();
  const visited = new Set<string>();
  function visit(layers: ReturnType<typeof symbolLayers>) {
    for (const layer of layers) if (layer.visible) {
      for (const key of layer.keys) for (const shape of key.shapes) {
        const id = shape.kind === 'symbol' ? shape.symbolId : undefined;
        if (!id || visited.has(id)) continue;
        visited.add(id);
        const definition = definitions.get(id);
        if (!definition) continue;
        if (definition.buttonSounds) sounds.set(id, definition.buttonSounds);
        visit(symbolLayers(definition));
      }
    }
  }
  visit(project.layers);
  return sounds;
}

export async function prepareButtonSoundPreview(
  context: AudioContext,
  assetIds: Iterable<string>,
  assets: readonly Asset[],
  load: (path: string, signal: AbortSignal) => Promise<Uint8Array>,
  signal: AbortSignal,
) {
  const buffers = new Map<string, AudioBuffer>();
  const assetsById = new Map(assets.map(asset => [asset.id, asset]));
  for (const assetId of new Set(assetIds)) {
    signal.throwIfAborted();
    const asset = assetsById.get(assetId);
    const audio = asset?.audio;
    if (!audio) throw Error('A button sound is missing from the Library.');
    const bytes = await load(asset.path, signal);
    const pcm = await decodePcm16WavAsync(bytes, { signal, maxPcmBytes: audio.frames * audio.channels * 4 });
    if (pcm.sampleRate !== audio.sampleRate || pcm.channels.length !== audio.channels || pcm.frames !== audio.frames)
      throw Error(`Button sound metadata does not match ${audio.name}.`);
    const buffer = context.createBuffer(audio.channels, audio.frames, audio.sampleRate);
    pcm.channels.forEach((channel, index) => buffer.copyToChannel(channel as Float32Array<ArrayBuffer>, index));
    buffers.set(assetId, buffer);
  }

  const voices = new Set<AudioBufferSourceNode>();
  function stop(source: AudioBufferSourceNode) {
    voices.delete(source);
    source.onended = null;
    try { source.stop(); } catch { /* A finished source may already be stopped. */ }
    source.disconnect();
  }
  return {
    play(assetId: string) {
      const buffer = buffers.get(assetId);
      if (!buffer || context.state !== 'running') return;
      if (voices.size >= 8) stop(voices.values().next().value!);
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(context.destination);
      voices.add(source);
      source.onended = () => { voices.delete(source); source.disconnect(); };
      try { source.start(); } catch (error) { stop(source); throw error; }
    },
    dispose() {
      for (const source of voices) stop(source);
      buffers.clear();
    },
  };
}
