export type CompressedAudioFormat = 'mp3' | 'opus' | 'ogg' | 'flac';
export const audioImportAccept = '.flac,audio/flac,.wav,.bw64,.aif,.aiff,.aifc,.au,.snd,.sd2,.sd2.bin,.mp3,.opus,.ogg,.oga,audio/wav,audio/aiff,audio/x-aiff,audio/basic,audio/mpeg,audio/opus,audio/ogg';

export function audioImportFormat(name: string): 'wav' | 'aiff' | 'au' | 'sd2' | CompressedAudioFormat | undefined {
  if (/\.(?:wav|bw64)$/i.test(name)) return 'wav';
  if (/\.(?:aif|aiff|aifc)$/i.test(name)) return 'aiff';
  if (/\.(?:au|snd)$/i.test(name)) return 'au';
  if (/\.sd2(?:\.bin)?$/i.test(name)) return 'sd2';
  if (/\.flac$/i.test(name)) return 'flac';
  if (/\.mp3$/i.test(name)) return 'mp3';
  if (/\.opus$/i.test(name)) return 'opus';
  if (/\.(?:ogg|oga)$/i.test(name)) return 'ogg';
  return undefined;
}

/** AppleDouble companion name used when a split Sound Designer II recording is copied off a Mac. */
export function isSoundDesignerSidecar(name: string) {
  return /^\._.+\.sd2$/i.test(name);
}
