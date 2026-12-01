import type { Asset, ButtonSounds, ButtonSoundState } from '../../../packages/document/src';
import { decodePcm16WavAsync } from '../../../packages/audio/src/wav-async';

export async function prepareButtonSoundPreview(
  context: AudioContext,
  sounds: ButtonSounds,
  assets: readonly Asset[],
  load: (path: string, signal: AbortSignal) => Promise<Uint8Array>,
  signal: AbortSignal,
) {
  const buffers = new Map<string, AudioBuffer>();
  for (const assetId of new Set(Object.values(sounds))) {
    signal.throwIfAborted();
    const asset = assets.find(asset => asset.id === assetId);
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
    play(state: ButtonSoundState) {
      const assetId = sounds[state], buffer = assetId && buffers.get(assetId);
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
