import type { Project } from '../../../packages/document/src';
import { audioSampleRange } from '../../../packages/audio/src/pcm';
import { timelinePlaybackSampleRate } from '../../../packages/audio/src/clip-timing';
import { authoredProjectAudioChannels, prepareProjectAudio } from '../../../packages/audio/src/project-preview';
import { sceneSoundtrackClips } from '../../../packages/audio/src/graphic-symbol-audio';

interface VideoAudioPreparation {
  startFrame: number;
  endFrame: number;
  sampleRate: number;
  channelCount?: 1 | 2;
  rejectClipping?: boolean;
  signal: AbortSignal;
  remaining: () => number;
}

/** Resolve authored edits before converting the finished mix to the encoder's rate. */
export async function prepareFixedRateVideoAudio(
  project: Project,
  load: (path: string, signal: AbortSignal) => Promise<Blob>,
  { startFrame, endFrame, sampleRate, channelCount: requestedChannels,
    rejectClipping = false, signal, remaining }: VideoAudioPreparation,
) {
  const audioClips = sceneSoundtrackClips(project);
  if (!audioClips.length) throw Error('Project has no audio clips.');
  const metadata = { assets: project.assets, audioClips };
  const channelCount = requestedChannels === undefined ? authoredProjectAudioChannels(metadata) : requestedChannels;
  const mixRate = timelinePlaybackSampleRate(metadata, sampleRate);
  const mixed = await prepareProjectAudio(project, load, {
    startFrame, endFrame, sampleRate: mixRate, sceneAudioBaseRate: sampleRate, channelCount, signal, timeoutMs: remaining(),
  });
  remaining();
  const checkClipping = ({ clippedSamples, peak }: { clippedSamples: number; peak: number }, stage = '') => {
    if (rejectClipping && clippedSamples > 0)
      throw Error(`${clippedSamples} channel samples would clip (peak ${peak.toFixed(3)})${stage}. Lower clip or scene master volume, or clear Stop export if the mix clips.`);
  };
  checkClipping(mixed);
  const authored = audioSampleRange(startFrame, endFrame, project.fps, mixRate);
  if (mixed.sampleRate !== mixRate || mixed.startSample !== authored.start || mixed.endSample !== authored.end ||
      mixed.channels.length !== channelCount ||
      mixed.channels.some(channel => channel.length !== authored.end - authored.start))
    throw Error('Prepared video audio timing changed.');
  if (mixRate === sampleRate) return mixed;

  const output = audioSampleRange(startFrame, endFrame, project.fps, sampleRate);
  const { resamplePcm } = await import('../../../packages/audio/src/resample');
  const converted = await resamplePcm(mixed.channels, mixRate, sampleRate, {
    signal, timeoutMs: remaining(), waitForRenderer: true, outputFrames: output.end - output.start,
  });
  remaining();
  checkClipping(converted, ` during ${sampleRate / 1000} kHz conversion`);
  return {
    channels: converted.channels, sampleRate, startSample: output.start, endSample: output.end,
    peak: Math.max(mixed.peak, converted.peak),
    clippedSamples: mixed.clippedSamples + converted.clippedSamples,
    resampling: mixed.resampling,
  };
}
