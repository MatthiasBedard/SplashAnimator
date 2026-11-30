export type CompressedAudioFormat = 'mp3' | 'opus' | 'ogg' | 'flac';
export const audioImportAccept = '.flac,audio/flac,.wav,.aif,.aiff,.aifc,.mp3,.opus,.ogg,.oga,audio/wav,audio/aiff,audio/x-aiff,audio/mpeg,audio/opus,audio/ogg';

export function audioImportFormat(name: string): 'wav' | 'aiff' | CompressedAudioFormat | undefined {
  if (/\.wav$/i.test(name)) return 'wav';
  if (/\.(?:aif|aiff|aifc)$/i.test(name)) return 'aiff';
  if (/\.flac$/i.test(name)) return 'flac';
  if (/\.mp3$/i.test(name)) return 'mp3';
  if (/\.opus$/i.test(name)) return 'opus';
  if (/\.(?:ogg|oga)$/i.test(name)) return 'ogg';
  return undefined;
}
