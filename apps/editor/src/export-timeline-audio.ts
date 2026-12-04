import type { Project } from '../../../packages/document/src';
import { prepareProjectAudio } from '../../../packages/audio/src/project-preview';
import { encodePcmWavAsync } from '../../../packages/audio/src/wav-encode-async';
import type { WavPcmBits } from '../../../packages/audio/src/wav-encode';
import { prepareFixedRateVideoAudio } from './export-video-audio';

export async function encodeTimelineAudio(
  project: Project, format: 'wav' | 'opus', range: { start: number; end: number },
  load: (path: string, signal: AbortSignal) => Promise<Blob>, signal: AbortSignal,
  precision: WavPcmBits | 'float32', bitrate: number,
) {
  const deadline = performance.now() + 60_000;
  const remaining = () => {
    signal.throwIfAborted();
    const ms = Math.ceil(deadline - performance.now());
    if (ms <= 0) throw Error('Audio export timed out.');
    return ms;
  };
  const frames = { startFrame: range.start, endFrame: range.end + 1 };
  if (format === 'wav') {
    const mix = await prepareProjectAudio(project, load, {
      ...frames, sceneAudioBaseRate: 48_000, includeMovieAudio: true, signal, timeoutMs: remaining(),
    });
    return encodePcmWavAsync(mix.channels, mix.sampleRate, {
      bitDepth: precision === 'float32' ? 32 : precision, floating: precision === 'float32', signal, timeoutMs: remaining(),
    });
  }
  const mix = await prepareFixedRateVideoAudio(project, load, { ...frames, sampleRate: 48000, signal, remaining });
  const { encodeOggOpus } = await import('../../../packages/export-video/src/ogg-opus');
  return encodeOggOpus(mix.channels, { signal, timeoutMs: remaining(), maxBytes: 64 * 1024 * 1024, bitrate });
}
