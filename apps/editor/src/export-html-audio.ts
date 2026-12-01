import { prepareProjectAudio } from '../../../packages/audio/src/project-preview';
import { audioSampleRange } from '../../../packages/audio/src/pcm';
import { encodePcm16WavAsync } from '../../../packages/audio/src/wav-encode-async';
import type { Project } from '../../../packages/document/src';
import { encodeOggOpus } from '../../../packages/export-video/src/ogg-opus';
import { defaultOggOpusBitrate, oggOpusBitratePresets } from '../../../packages/export-video/src/ogg-opus-presets';
import { replayWaveByteLimit } from '../../../packages/export-web/src/replay-wave';
import type { HTMLSoundtrack } from '../../../packages/export-web/src/html-soundtrack';
import type { HTMLButtonSound, HTMLButtonSounds } from '../../../packages/export-web/src/button-sounds';
import { decodePcm16WavAsync } from '../../../packages/audio/src/wav-async';
import { movieButtonSoundDefinitions } from './button-sound-preview';

export async function prepareHTMLButtonSounds(project: Project, load: (path: string, signal: AbortSignal) => Promise<Blob>, signal: AbortSignal): Promise<HTMLButtonSounds> {
  const ids = new Set([...movieButtonSoundDefinitions(project).values()].flatMap(sounds => Object.values(sounds)));
  const result = new Map<string, HTMLButtonSound>();
  const deadline = Date.now() + 60_000;
  const remaining = () => {
    signal.throwIfAborted();
    const timeoutMs = deadline - Date.now();
    if (timeoutMs < 1) throw Error('Button sound export timed out.');
    return { signal, timeoutMs };
  };
  let total = 0;
  for (const { id, path, audio } of project.assets) {
    if (!audio || !ids.has(id)) continue;
    const { frames, channels, sampleRate } = audio;
    total += 44 + frames * channels * 2;
    if (total > replayWaveByteLimit) throw Error('Button WAV files exceed the 48 MiB export limit.');
    remaining();
    const file = await load(path, signal);
    if (file.size > 64 * 1024 * 1024) throw Error('Button WAV exceeds the input size limit.');
    const raw = new Uint8Array(await file.arrayBuffer());
    const pcm = await decodePcm16WavAsync(raw, { ...remaining(), maxPcmBytes: frames * channels * 4 });
    if (pcm.sampleRate !== sampleRate || pcm.frames !== frames || pcm.channels.length !== channels)
      throw Error(`Button sound metadata does not match ${audio.name}.`);
    const bytes = await encodePcm16WavAsync(pcm.channels, sampleRate, remaining());
    result.set(id, { bytes, frames, channels, sampleRate });
  }
  signal.throwIfAborted();
  return result;
}

export type HTMLAudioChannels = 'preserve' | 'mono' | 'stereo';

export async function prepareHTMLSoundtrack(
  project: Project,
  format: HTMLSoundtrack['format'],
  load: (path: string, signal: AbortSignal) => Promise<Blob>,
  { signal, opusBitrate = defaultOggOpusBitrate, rejectClipping = false, channels = 'preserve', independentEvents = false, includeMovieAudio = false, loopMovieAudio = false }: {
    signal: AbortSignal; opusBitrate?: number; rejectClipping?: boolean; channels?: HTMLAudioChannels;
    independentEvents?: boolean; includeMovieAudio?: boolean; loopMovieAudio?: boolean;
  },
): Promise<HTMLSoundtrack> {
  if (format !== 'wav' && format !== 'opus') throw Error('Invalid HTML audio format.');
  if (format === 'opus' && !oggOpusBitratePresets.includes(opusBitrate)) throw Error('Choose a supported Opus bitrate.');
  if (channels !== 'preserve' && channels !== 'mono' && channels !== 'stereo') throw Error('Choose a supported HTML audio channel layout.');
  if (independentEvents && (format !== 'wav' || rejectClipping)) throw Error('Independent Event playback requires the WAV Event export.');
  if (loopMovieAudio && (!includeMovieAudio || !independentEvents || format !== 'wav'))
    throw Error('Published Movie Clip looping requires the looping WAV export.');
  if (includeMovieAudio && independentEvents && !loopMovieAudio)
    throw Error('Choose mixed WAV or Opus to include Movie Clip audio.');
  const deadline = Date.now() + 60_000;
  const mixed = await prepareProjectAudio(project, load, {
    signal, timeoutMs: 60_000, sceneAudioBaseRate: 48_000,
    channelCount: channels === 'mono' ? 1 : channels === 'stereo' ? 2 : undefined,
    separateEvents: independentEvents, dynamicStarts: independentEvents, includeMovieAudio, loopMovieAudio, loopMovieEvents: loopMovieAudio,
  });
  const channelCount = mixed.channels.length;
  signal.throwIfAborted();
  const checkClipping = ({ clippedSamples, peak }: { clippedSamples: number; peak: number }, stage = '') => {
    if (rejectClipping && clippedSamples > 0)
      throw Error(`${clippedSamples} channel samples would clip${stage} (peak ${peak.toFixed(3)}). Lower clip or scene master volume, or clear Stop export if the mix clips.`);
  };
  checkClipping(mixed);
  const remaining = () => {
    signal.throwIfAborted();
    const timeoutMs = deadline - Date.now();
    if (timeoutMs < 1) throw Error('HTML audio export timed out.');
    return { signal, timeoutMs, maxBytes: replayWaveByteLimit };
  };
  const encodedBytes = (length: number) => 44 + length * channelCount * 2;
  if (mixed.eventSounds.length && mixed.eventSounds.reduce((sum, event) => sum + encodedBytes(event.channels[0].length),
    encodedBytes(mixed.channels[0].length)) > replayWaveByteLimit) throw Error('HTML Event audio exceeds the WAV export size limit.');
  let encoderChannels = mixed.channels;
  if (format === 'opus' && mixed.sampleRate !== 48_000) {
    const { resamplePcm } = await import('../../../packages/audio/src/resample');
    const outputFrames = audioSampleRange(0, project.duration, project.fps, 48_000).end;
    const converted = await resamplePcm(mixed.channels, mixed.sampleRate, 48_000, {
      signal, timeoutMs: remaining().timeoutMs, waitForRenderer: true, outputFrames,
    });
    checkClipping(converted, ' during 48 kHz conversion');
    encoderChannels = converted.channels;
  }
  const bytes = format === 'wav'
    ? await encodePcm16WavAsync(mixed.channels, mixed.sampleRate, remaining())
    : await encodeOggOpus(encoderChannels, { ...remaining(), bitrate: opusBitrate });
  const cues = [];
  const assetGroups = new Map<string, number>();
  for (const event of mixed.eventSounds) {
    let assetGroup: number | undefined;
    if (event.assetId !== undefined) {
      assetGroup = assetGroups.get(event.assetId) ?? assetGroups.size;
      assetGroups.set(event.assetId, assetGroup);
    }
    cues.push({ startSample: event.startSample, frames: event.channels[0].length,
      ...(assetGroup === undefined ? {} : { assetGroup }), ...(event.ifIdle ? { ifIdle: true as const } : {}),
      ...(event.stopSample === undefined ? {} : { stopSample: event.stopSample }),
      ...(event.startFrame === undefined ? {} : { startFrame: event.startFrame }),
      ...(event.stopFrame === undefined ? {} : { stopFrame: event.stopFrame }),
      ...(event.movieCue ? { movieCue: true as const } : {}),
      bytes: await encodePcm16WavAsync(event.channels, mixed.sampleRate, remaining()) });
  }
  signal.throwIfAborted();
  return { format, bytes,
    ...(mixed.movieLoop ? { movieLoop: mixed.movieLoop } : includeMovieAudio ? { onePass: true as const } : {}),
    ...(cues.length ? { events: { gain: mixed.playbackGain, cues } } : {}) };
}
