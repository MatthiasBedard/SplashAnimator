export const aacSampleRate = 48000;
export const aacPacketFrames = 1024;
// Give the decoder one complete overlap window ahead of the authored audio.
export const aacPrerollFrames = aacPacketFrames;
const maxBudget = 128 * 1024 * 1024;
const codec = 'mp4a.40.2';

export interface AacCapture {
  readonly channels: 1 | 2;
  readonly inputSampleCount: number;
  readonly packetCount: number;
  readonly byteLength: number;
  readonly bitrate: number;
}

type AacData = { description: Uint8Array; packets: Uint8Array[] };
const captures = new WeakMap<AacCapture, AacData>();

export function readAacDescription(audio: AacCapture) {
  const data = captures.get(audio);
  if (!data) throw Error('Invalid prepared AAC capture.');
  return data.description.slice();
}

export function readAacPacket(audio: AacCapture, index: number) {
  const packet = captures.get(audio)?.packets[index];
  if (!packet) throw Error('Invalid prepared AAC packet.');
  return packet.slice();
}

export function readAacPacketSizes(audio: AacCapture) {
  const data = captures.get(audio);
  if (!data) throw Error('Invalid prepared AAC capture.');
  return Uint32Array.from(data.packets, packet => packet.length);
}

/** Capture a complete, timestamped AAC-LC track at 48 kHz. Preserve the unpadded
 * PCM length for the container, which controls presentation of the final packet. */
export async function encodeAac(
  sources: readonly Float32Array[],
  bitrate: number,
  options: { signal?: AbortSignal; timeoutMs?: number; maxBytes?: number } = {},
): Promise<AacCapture> {
  const started = performance.now();
  const { signal, timeoutMs = 10000, maxBytes = maxBudget } = options;
  const { AudioEncoder: Encoder, AudioData: Data } = globalThis;
  if (typeof Encoder !== 'function' || typeof Data !== 'function')
    throw Error('Browser AAC encoding is unavailable.');
  if (
    !Number.isInteger(bitrate) ||
    bitrate < 64000 ||
    bitrate > 256000 ||
    !Number.isInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > 60000 ||
    !Number.isInteger(maxBytes) ||
    maxBytes < 1 ||
    maxBytes > maxBudget ||
    (signal !== undefined && !(signal instanceof AbortSignal))
  )
    throw Error('Invalid AAC encoding options.');
  const check = () => {
    signal?.throwIfAborted();
    if (performance.now() - started >= timeoutMs) throw Error('AAC encoding timed out.');
  };
  check();
  if (!Array.isArray(sources)) throw Error('Expected an array of AAC PCM planes.');
  const channels = sources.length;
  if (channels !== 1 && channels !== 2) throw Error('AAC capture needs mono or stereo PCM.');
  const typed = Object.getPrototypeOf(Float32Array.prototype) as object;
  const length = Object.getOwnPropertyDescriptor(typed, 'length')!.get!;
  const buffer = Object.getOwnPropertyDescriptor(typed, 'buffer')!.get!;
  const tag = Object.getOwnPropertyDescriptor(typed, Symbol.toStringTag)!.get!;
  const planes = channels === 1 ? [sources[0]] : [sources[0], sources[1]];
  if (
    planes.some(
      (plane) => tag.call(plane) !== 'Float32Array' || !(buffer.call(plane) instanceof ArrayBuffer),
    )
  )
    throw Error('Expected unshared Float32 PCM for AAC.');
  const inputSampleCount = length.call(planes[0]) as number;
  const packetCount = Math.ceil((aacPrerollFrames + inputSampleCount) / aacPacketFrames);
  const paddedFrames = packetCount * aacPacketFrames;
  if (
    inputSampleCount < 1 ||
    planes.some((plane) => length.call(plane) !== inputSampleCount) ||
    paddedFrames * channels * 4 > maxBudget ||
    packetCount > maxBytes
  )
    throw Error('Invalid AAC PCM dimensions or work budget.');
  const pcm = new Float32Array(paddedFrames * channels);
  for (let channel = 0; channel < channels; channel++) {
    for (let frame = 0; frame < inputSampleCount; frame++) {
      if (frame % 16384 === 0) check();
      const value = planes[channel][frame];
      if (!Number.isFinite(value) || value < -1 || value > 1)
        throw Error('AAC PCM must be finite and normalized.');
      pcm[channel * paddedFrames + aacPrerollFrames + frame] = value;
    }
  }
  const config: AudioEncoderConfig & { aac: { format: 'aac' } } = {
    codec,
    sampleRate: aacSampleRate,
    numberOfChannels: channels,
    bitrate,
    aac: { format: 'aac' },
  };
  let encoder: AudioEncoder | undefined;
  let description: Uint8Array | undefined;
  let byteLength = 0;
  const packets: Uint8Array[] = [];
  let stop!: (error: unknown) => void;
  const stopped = new Promise<never>((_, reject) => {
    stop = reject;
  });
  void stopped.catch(() => {});
  let failed = false;
  let failure: unknown;
  const fail = (error: unknown) => {
    if (failed) return;
    failed = true;
    failure = error;
    stop(error);
  };
  const abort = () => fail(signal?.reason);
  const timer = setTimeout(
    () => fail(Error('AAC encoding timed out.')),
    Math.max(1, timeoutMs - (performance.now() - started)),
  );
  try {
    signal?.addEventListener('abort', abort, { once: true });
    check();
    const support = await Promise.race([Encoder.isConfigSupported(config), stopped]);
    check();
    if (
      !support.supported ||
      support.config?.codec !== codec ||
      support.config.sampleRate !== aacSampleRate ||
      support.config.numberOfChannels !== channels ||
      support.config.bitrate !== bitrate
    )
      throw Error(
        `This browser does not support 48 kHz AAC-LC encoding at ${bitrate / 1000} kbps in ${channels === 1 ? 'mono' : 'stereo'}.`,
      );
    encoder = new Encoder({
      error: fail,
      output(chunk, metadata) {
        if (failed) return;
        try {
          check();
          const decoder = metadata?.decoderConfig;
          if (decoder) {
            if (
              decoder.codec !== codec ||
              decoder.sampleRate !== aacSampleRate ||
              decoder.numberOfChannels !== channels ||
              !decoder.description
            )
              throw Error('Unexpected AAC decoder configuration.');
            const source = decoder.description;
            const bytes = ArrayBuffer.isView(source)
              ? new Uint8Array(source.buffer, source.byteOffset, source.byteLength)
              : new Uint8Array(source);
            // AAC-LC, 48 kHz, mono or stereo, 1024 samples, no extensions.
            if (bytes.length !== 2 || bytes[0] !== 0x11 || bytes[1] !== 0x80 + channels * 8)
              throw Error('Unsupported AAC AudioSpecificConfig.');
            description = new Uint8Array(bytes);
          }
          const interval = (aacPacketFrames * 1e6) / aacSampleRate;
          const timestamp = packets.length * interval;
          if (
            !description ||
            packets.length >= packetCount ||
            chunk.type !== 'key' ||
            Math.abs(chunk.timestamp - timestamp) > 1 ||
            chunk.duration === null ||
            Math.abs(chunk.duration - interval) > 1
          )
            throw Error('Unexpected AAC packet timing.');
          if (!chunk.byteLength || byteLength + chunk.byteLength > maxBytes)
            throw Error('AAC output exceeds byte budget.');
          const bytes = new Uint8Array(chunk.byteLength);
          chunk.copyTo(bytes);
          packets.push(bytes);
          byteLength += bytes.length;
        } catch (error) {
          fail(error);
        }
      },
    });
    encoder.configure(config);
    const data = new Data({
      format: 'f32-planar',
      sampleRate: aacSampleRate,
      numberOfChannels: channels,
      numberOfFrames: paddedFrames,
      timestamp: 0,
      data: pcm,
    });
    try {
      check();
      encoder.encode(data);
    } finally {
      data.close();
    }
    await Promise.race([encoder.flush(), stopped]);
    check();
    if (failed) throw failure;
    if (!description || packets.length !== packetCount) throw Error('Incomplete AAC output.');
    const capture = Object.freeze({ channels, inputSampleCount, packetCount, byteLength, bitrate });
    captures.set(capture, { description, packets });
    return capture;
  } finally {
    signal?.removeEventListener('abort', abort);
    clearTimeout(timer);
    if (encoder && encoder.state !== 'closed') encoder.close();
  }
}
