import { authoredProjectAudioChannels, prepareProjectAudio } from '../../../packages/audio/src/project-preview';
import { encodePcm16WavAsync } from '../../../packages/audio/src/wav-encode-async';
import type { Project } from '../../../packages/document/src';
import { encodeOggOpus } from '../../../packages/export-video/src/ogg-opus';
import { defaultOggOpusBitrate, oggOpusBitratePresets } from '../../../packages/export-video/src/ogg-opus-presets';
import { replayWaveByteLimit } from '../../../packages/export-web/src/replay-wave';
import type { HTMLSoundtrack } from '../../../packages/export-web/src/html-soundtrack';

export type HTMLAudioChannels = 'preserve' | 'mono' | 'stereo';

export async function prepareHTMLSoundtrack(
  project: Project,
  format: HTMLSoundtrack['format'],
  load: (path: string, signal: AbortSignal) => Promise<Blob>,
  { signal, opusBitrate = defaultOggOpusBitrate, rejectClipping = false, channels = 'preserve', independentEvents = false, wavSampleRate = 48_000 }: {
    signal: AbortSignal; opusBitrate?: number; rejectClipping?: boolean; channels?: HTMLAudioChannels;
    independentEvents?: boolean; wavSampleRate?: number;
  },
): Promise<HTMLSoundtrack> {
  if (format !== 'wav' && format !== 'opus') throw Error('Invalid HTML audio format.');
  if (format === 'opus' && !oggOpusBitratePresets.includes(opusBitrate)) throw Error('Choose a supported Opus bitrate.');
  if (channels !== 'preserve' && channels !== 'mono' && channels !== 'stereo') throw Error('Choose a supported HTML audio channel layout.');
  if (independentEvents && (format !== 'wav' || rejectClipping)) throw Error('Independent Event playback requires the WAV Event export.');
  const channelCount = channels === 'mono' ? 1 : channels === 'stereo' ? 2 : authoredProjectAudioChannels(project);
  const deadline = Date.now() + 60_000;
  const mixed = await prepareProjectAudio(project, load, {
    signal, timeoutMs: 60_000, sampleRate: format === 'wav' ? wavSampleRate : 48_000, channelCount, separateEvents: independentEvents,
  });
  signal.throwIfAborted();
  if (rejectClipping && mixed.clippedSamples > 0)
    throw Error(`${mixed.clippedSamples} channel samples would clip (peak ${mixed.peak.toFixed(3)}). Lower clip or scene master volume, or clear Stop export if the mix clips.`);
  const remaining = () => {
    signal.throwIfAborted();
    const timeoutMs = deadline - Date.now();
    if (timeoutMs < 1) throw Error('HTML audio export timed out.');
    return { signal, timeoutMs, maxBytes: replayWaveByteLimit };
  };
  const encodedBytes = (length: number) => 44 + length * channelCount * 2;
  if (mixed.eventSounds.length && mixed.eventSounds.reduce((sum, event) => sum + encodedBytes(event.channels[0].length),
    encodedBytes(mixed.channels[0].length)) > replayWaveByteLimit) throw Error('HTML Event audio exceeds the WAV export size limit.');
  const bytes = format === 'wav'
    ? await encodePcm16WavAsync(mixed.channels, mixed.sampleRate, remaining())
    : await encodeOggOpus(mixed.channels, { ...remaining(), bitrate: opusBitrate });
  const cues = [];
  for (const event of mixed.eventSounds) {
    cues.push({ startSample: event.startSample, frames: event.channels[0].length,
      bytes: await encodePcm16WavAsync(event.channels, mixed.sampleRate, remaining()) });
  }
  signal.throwIfAborted();
  return { format, bytes, ...(cues.length ? { events: { gain: mixed.playbackGain, cues } } : {}) };
}
