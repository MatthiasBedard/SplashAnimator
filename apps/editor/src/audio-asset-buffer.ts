import type { Asset } from '../../../packages/document/src';
import type { AudioAssetStore } from '../../../packages/document/src/storage';
import { decodePcm16WavAsync } from '../../../packages/audio/src/wav-async';

export async function readValidatedLibraryWav(
  asset: Asset,
  load: AudioAssetStore['readAudio'],
  signal: AbortSignal,
) {
  const audio = asset.audio;
  if (!audio) throw Error('This Library asset has no audio.');
  const bytes = await load(asset.path, signal);
  const pcm = await decodePcm16WavAsync(bytes, { signal, maxPcmBytes: audio.frames * audio.channels * 4 });
  signal.throwIfAborted();
  if (pcm.sampleRate !== audio.sampleRate || pcm.channels.length !== audio.channels || pcm.frames !== audio.frames)
    throw Error(`Stored WAV metadata does not match ${audio.name}.`);
  return { bytes, pcm };
}

export async function loadAudioAssetBuffer(
  context: AudioContext,
  asset: Asset,
  load: AudioAssetStore['readAudio'],
  signal: AbortSignal,
) {
  const { pcm } = await readValidatedLibraryWav(asset, load, signal);
  const buffer = context.createBuffer(pcm.channels.length, pcm.frames, pcm.sampleRate);
  pcm.channels.forEach((channel, index) => buffer.copyToChannel(channel as Float32Array<ArrayBuffer>, index));
  return buffer;
}
