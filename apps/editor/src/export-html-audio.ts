import { authoredProjectAudioChannels, prepareProjectAudio } from '../../../packages/audio/src/project-preview';
import { encodePcm16WavAsync } from '../../../packages/audio/src/wav-encode-async';
import type { Project } from '../../../packages/document/src';
import { encodeOggOpus } from '../../../packages/export-video/src/ogg-opus';
import { defaultOggOpusBitrate, oggOpusBitratePresets } from '../../../packages/export-video/src/ogg-opus-presets';
import { replayWaveByteLimit } from '../../../packages/export-web/src/replay-wave';
import type { HTMLSoundtrack } from '../../../packages/export-web/src/html-soundtrack';

export async function prepareHTMLSoundtrack(
  project: Project,
  format: HTMLSoundtrack['format'],
  load: (path: string, signal: AbortSignal) => Promise<Blob>,
  { signal, opusBitrate = defaultOggOpusBitrate }: { signal: AbortSignal; opusBitrate?: number },
): Promise<HTMLSoundtrack> {
  if (format !== 'wav' && format !== 'opus') throw Error('Invalid HTML audio format.');
  if (format === 'opus' && !oggOpusBitratePresets.includes(opusBitrate)) throw Error('Choose a supported Opus bitrate.');
  const deadline = Date.now() + 60_000;
  const mixed = await prepareProjectAudio(project, load, {
    signal, timeoutMs: 60_000, sampleRate: 48_000, channelCount: authoredProjectAudioChannels(project),
  });
  signal.throwIfAborted();
  const timeoutMs = deadline - Date.now();
  if (timeoutMs < 1) throw Error('HTML audio export timed out.');
  const options = { signal, timeoutMs, maxBytes: replayWaveByteLimit };
  const bytes = format === 'wav'
    ? await encodePcm16WavAsync(mixed.channels, mixed.sampleRate, options)
    : await encodeOggOpus(mixed.channels, { ...options, bitrate: opusBitrate });
  signal.throwIfAborted();
  return { format, bytes };
}
