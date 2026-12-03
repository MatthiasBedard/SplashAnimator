import {expect,it} from 'vitest';
import {decodePcm16Wav,decodePcmWav} from '../packages/audio/src/wav';
import {pcm32WavFixture,float32WavFixture,float64WavFixture,pcm8WavFixture,pcm16WavFixture,pcm24WavFixture,extensibleWavFixture,g711WavFixture,rifxWavFixture,rf64WavFixture,bw64WavFixture,surroundPcm16WavFixture} from './wav-fixture';

const surroundMasks = [[3, 0xb], [3, 0x7], [3, 0x103], [4, 0xf], [4, 0x33], [4, 0x603], [4, 0x107], [5, 0x10f], [5, 0x37], [5, 0x607],
  [6, 0x3f], [6, 0x60f], [7, 0x13f], [7, 0x70f], [8, 0x63f], [8, 0xff], [8, 0x6cf],
  [6, 0x137], [6, 0x707], [6, 0x6c3],
  [8, 0x2d033], [8, 0x503f], [8, 0x560f], [10, 0x2d03f], [10, 0x2d60f], [10, 0x563f], [12, 0x2d63f]];
it.each(([24, 32] as const).flatMap(bits => surroundMasks.map(([count, mask]) => [bits, count, mask] as const)))(
  'imports PCM%i WAV with %i channels and mask %i at full precision', (bits, count, mask) => {
    const pcm16 = Array.from({ length: count }, (_, channel) =>
      [...Array.from({ length: count }, (_, frame) => frame === channel ? 32767 : 0), 32767, -32768]);
    const scale = 2 ** (bits - 16), halfStep = scale / 2;
    const pcm = pcm16.map((samples, channel) => [
      ...samples.map(sample => sample * scale), 32768 * scale - 1, channel === 0 ? halfStep + 1 : 0,
      halfStep + 1, halfStep - 1,
    ]);
    const source = extensibleWavFixture(pcm, 48000, bits, false, bits, mask), original = source.slice();
    const result = decodePcmWav(source);
    const reference = decodePcmWav(surroundPcm16WavFixture(pcm16, 48000, mask));
    expect(result).toMatchObject({ frames: count + 6, sampleRate: 48000, bitsPerSample: bits });
    expect(result.channels).toEqual(reference.channels.map((channel, side) =>
      Float32Array.from([...channel, 32767 / 32768, mask === 0xb && side === 0 ? 1 / 32768 : 0, 1 / 32768, 0])));
    expect(source).toEqual(original);
    expect(() => decodePcmWav(source, { maxPcmBytes: (count + 6) * count * 4 - 1 })).toThrow(/budget/);
    expect(() => decodePcmWav(extensibleWavFixture(pcm, 48000, bits, false, bits - 4, mask))).toThrow(/padding bits/);
    expect(() => decodePcmWav(extensibleWavFixture(pcm, 48000, bits, false, bits, 0))).toThrow(/speaker mask/);
  },
);

it.each([16, 24, 32] as const)('downmixes left-aligned 5.1 PCM in %i-bit containers', bits => {
  const channels = Array.from({ length: 6 }, (_, speaker) =>
    Array.from({ length: 6 }, (_, frame) => frame === speaker ? 16384 : -128));
  const scaled = channels.map(channel => channel.map(sample => sample * 2 ** (bits - 16)));
  const source = extensibleWavFixture(scaled, 48000, bits, false, bits - 4, 0x60f);
  const reference = decodePcmWav(surroundPcm16WavFixture(channels));
  expect(decodePcmWav(source).channels).toEqual(reference.channels);

  const invalidLfe = source.slice();
  invalidLfe[68 + 3 * (bits / 8)] |= 1;
  expect(() => decodePcmWav(invalidLfe)).toThrow(/padding bits/);
});

it.each([
  [0x137, [10498, 0, 7423, 7423, 0, 7423], [0, 10498, 7423, 0, 7423, 7423]],
  [0x707, [10498, 0, 7423, 7423, 7423, 0], [0, 10498, 7423, 7423, 0, 7423]],
  [0x6c3, [16384, 0, 8192, 0, 8192, 0], [0, 16384, 0, 8192, 0, 8192]],
] as const)('downmixes each speaker in a 6.0 WAV with mask %i', (mask, left, right) => {
  const impulses = Array.from({ length: 6 }, (_, speaker) =>
    Array.from({ length: 6 }, (_, frame) => frame === speaker ? 32767 : 0));
  const result = decodePcmWav(surroundPcm16WavFixture(impulses, 44100, mask));
  expect(result.channels.map(channel => Array.from(channel, sample => sample * 32768))).toEqual([left, right]);
});

it.each([0x637, 0x6c7])('imports 7.0 WAV with explicit speaker mask %i', mask => {
  const pulses = Array.from({ length: 7 }, (_, channel) =>
    Array.from({ length: 7 }, (_, frame) => frame === channel ? 32767 : 0));
  const source = surroundPcm16WavFixture(pulses, 44100, mask);
  expect(decodePcmWav(source).channels.map(channel => Array.from(channel, value => value * 32768))).toEqual([
    [12104, 0, 8559, 6052, 0, 6052, 0],
    [0, 12104, 8559, 0, 6052, 0, 6052],
  ]);
});

it.each([0x33, 0x603])('downmixes quadraphonic PCM16 WAV mask %i into its stereo sides', mask => {
  const pulses = Array.from({ length: 4 }, (_, channel) =>
    [...Array.from({ length: 4 }, (_, frame) => frame === channel ? 32767 : 0), 32767, -32768]);
  const source = surroundPcm16WavFixture(pulses, 44100, mask);
  const original = source.slice();
  const result = decodePcmWav(source);
  expect(result).toMatchObject({ frames: 6, sampleRate: 44100, bitsPerSample: 16, extensible: true });
  expect(result.channels.map(channel => Array.from(channel, value => value * 32768))).toEqual([
    [19194, 0, 13573, 0, 32767, -32768], [0, 19194, 0, 13573, 32767, -32768],
  ]);
  expect(source).toEqual(original);
  expect(() => decodePcm16Wav(source)).toThrow();
  expect(() => decodePcmWav(source, { maxPcmBytes: 95 })).toThrow(/budget/);
  for (const invalid of [0, 0x303, 0x3f]) {
    expect(() => decodePcmWav(surroundPcm16WavFixture(pulses, 44100, invalid))).toThrow(/speaker mask/);
  }
});

it('downmixes 3.0 PCM16 WAV with an explicit front-center speaker to stereo', () => {
  const speakers = [[32767, 0, 0, 32767, -32768], [0, 32767, 0, 32767, -32768], [0, 0, 32767, 32767, -32768]];
  const source = surroundPcm16WavFixture(speakers, 44100, 0x7);
  const original = source.slice();
  const result = decodePcmWav(source);
  expect(result).toMatchObject({ frames: 5, sampleRate: 44100, bitsPerSample: 16, extensible: true });
  expect(result.channels.map(channel => Array.from(channel, value => value * 32768))).toEqual([
    [19194, 0, 13573, 32767, -32768],
    [0, 19194, 13573, 32767, -32768],
  ]);
  expect(source).toEqual(original);
  expect(() => decodePcm16Wav(source)).toThrow();
  expect(() => decodePcmWav(source, { maxPcmBytes: 59 })).toThrow(/budget/);
  for (const mask of [0, 0xd, 0x3f]) {
    expect(() => decodePcmWav(surroundPcm16WavFixture(speakers, 44100, mask))).toThrow(/speaker mask/);
  }
});

it('retains front channels and ignores the LFE in 2.1 PCM16 WAV', () => {
  const front = [[32767, 0, 0, -32768], [0, 32767, 0, 16384]];
  const source = surroundPcm16WavFixture([...front, [0, 0, 32767, -32768]], 48000, 0xb);
  const original = source.slice();
  const result = decodePcmWav(source);
  expect(result).toMatchObject({ frames: 4, sampleRate: 48000, bitsPerSample: 16, extensible: true });
  expect(result.channels).toEqual(front.map(channel => Float32Array.from(channel, value => value / 32768)));
  expect(source).toEqual(original);
  expect(() => decodePcm16Wav(source)).toThrow();
  expect(() => decodePcmWav(source, { maxPcmBytes: 47 })).toThrow(/budget/);
});

it.each([
  [3, 0x103, [19194, 0, 13573], [0, 19194, 13573]],
  [4, 0xf, [19194, 0, 13573, 0], [0, 19194, 13573, 0]],
  [4, 0x107, [13573, 0, 9597, 9597], [0, 13573, 9597, 9597]],
  [5, 0x10f, [13573, 0, 9597, 0, 9597], [0, 13573, 9597, 0, 9597]],
] as const)('downmixes %i-channel PCM16 WAV mask %i with center speakers and no surround pair', (count, mask, left, right) => {
  const pulses = Array.from({ length: count }, (_, channel) =>
    [...Array.from({ length: count }, (_, frame) => frame === channel ? 32767 : 0), 32767, -32768]);
  const source = surroundPcm16WavFixture(pulses, 44100, mask), original = source.slice();
  const result = decodePcmWav(source);
  expect(result).toMatchObject({ frames: count + 2, sampleRate: 44100, bitsPerSample: 16, extensible: true });
  expect(result.channels.map(channel => Array.from(channel, value => value * 32768))).toEqual(
    [left, right].map(channel => [...channel, 32767, -32768]));
  expect(source).toEqual(original);
  expect(() => decodePcm16Wav(source)).toThrow();
  expect(() => decodePcmWav(source, { maxPcmBytes: (count + 2) * count * 4 - 1 })).toThrow(/budget/);
});

it.each([0x37, 0x607])('downmixes explicitly mapped 5.0 PCM16 WAV mask %i to stereo', mask => {
  const pulses = Array.from({ length: 5 }, (_, channel) =>
    [...Array.from({ length: 5 }, (_, frame) => frame === channel ? 32767 : 0), 32767, -32768]);
  const source = surroundPcm16WavFixture(pulses, 44100, mask), original = source.slice();
  const result = decodePcmWav(source);
  expect(result).toMatchObject({ frames: 7, sampleRate: 44100, bitsPerSample: 16, extensible: true });
  expect(result.channels.map(channel => Array.from(channel, value => value * 32768))).toEqual([
    [13573, 0, 9597, 9597, 0, 32767, -32768],
    [0, 13573, 9597, 0, 9597, 32767, -32768],
  ]);
  expect(source).toEqual(original);
  expect(() => decodePcm16Wav(source)).toThrow();
  expect(() => decodePcmWav(source, { maxPcmBytes: 7 * 5 * 4 - 1 })).toThrow(/budget/);
  for (const badMask of [0, 0x3f, 0x11b]) {
    expect(() => decodePcmWav(surroundPcm16WavFixture(pulses, 44100, badMask))).toThrow(/speaker mask/);
  }
});

it.each([0x3f, 0x60f])('downmixes explicitly mapped 5.1 PCM16 wav mask %i to stereo', mask => {
  const pulses = Array.from({ length: 6 }, (_, channel) =>
    [...Array.from({ length: 6 }, (_, frame) => frame === channel ? 32767 : 0), 32767, -32768]);
  const source = surroundPcm16WavFixture(pulses, 48000, mask), original = source.slice();
  const result = decodePcmWav(source);
  expect({ frames: result.frames, sampleRate: result.sampleRate }).toEqual({ frames: 8, sampleRate: 48000 });
  expect(result.channels.map(channel => Array.from(channel, value => value * 32768))).toEqual([
    [13573, 0, 9597, 0, 9597, 0, 32767, -32768],
    [0, 13573, 9597, 0, 0, 9597, 32767, -32768],
  ]);
  expect(source).toEqual(original);
  expect(() => decodePcmWav(source, { maxPcmBytes: 8 * 6 * 4 - 1 })).toThrow(/budget/);
  expect(() => decodePcm16Wav(source)).toThrow();
  for (const badMask of [0, 0x63f]) {
    const bad = surroundPcm16WavFixture(pulses, 48000, badMask);
    expect(() => decodePcmWav(bad)).toThrow(/speaker mask/);
  }
});

it.each([
  [0x13f, [10498, 0, 7423, 0, 7423, 0, 7423], [0, 10498, 7423, 0, 0, 7423, 7423]],
  [0x70f, [10498, 0, 7423, 0, 7423, 7423, 0], [0, 10498, 7423, 0, 7423, 0, 7423]],
] as const)('downmixes 6.1 PCM16 WAV mask %i with the declared back-center position', (mask, left, right) => {
  const pulses = Array.from({ length: 7 }, (_, channel) =>
    [...Array.from({ length: 7 }, (_, frame) => frame === channel ? 32767 : 0), 32767, -32768]);
  const source = surroundPcm16WavFixture(pulses, 48000, mask), original = source.slice();
  const result = decodePcmWav(source);
  expect(result).toMatchObject({ frames: 9, sampleRate: 48000, bitsPerSample: 16, extensible: true });
  expect(result.channels.map(channel => Array.from(channel, value => value * 32768))).toEqual(
    [left, right].map(channel => [...channel, 32767, -32768]));
  expect(source).toEqual(original);
  expect(() => decodePcmWav(source, { maxPcmBytes: 9 * 7 * 4 - 1 })).toThrow(/budget/);
  expect(() => decodePcmWav(surroundPcm16WavFixture(pulses, 48000, 0x60f))).toThrow(/speaker mask/);
});

it.each([32, 64] as const)('downmixes normalized %i-bit float 5.1 before rounding to PCM16', bits => {
  const pulses = Array.from({ length: 6 }, (_, channel) =>
    [...Array.from({ length: 6 }, (_, frame) => frame === channel ? 1 : 0), 1, -1]);
  const source = extensibleWavFixture(pulses, 48000, bits, true, bits, 0x60f);
  const original = source.slice();
  const result = decodePcmWav(source);
  expect(result).toMatchObject({ frames: 8, sampleRate: 48000, bitsPerSample: bits, extensible: true });
  expect(result.channels.map(channel => Array.from(channel, value => value * 32768))).toEqual([
    [13573, 0, 9598, 0, 9598, 0, 32767, -32768],
    [0, 13573, 9598, 0, 0, 9598, 32767, -32768],
  ]);
  expect(source).toEqual(original);
  expect(() => decodePcm16Wav(source)).toThrow();
  expect(() => decodePcmWav(source, { maxPcmBytes: 191 })).toThrow(/budget/);
  expect(() => decodePcmWav(extensibleWavFixture(pulses, 48000, bits, true, bits, 0))).toThrow(/speaker mask/);
  for (const [channel, value, message] of [[3, NaN, /finite/], [3, 1.25, /outside/], [4, -1.25, /outside/]] as const) {
    const invalid = pulses.map(samples => [...samples]);
    invalid[channel][0] = value;
    expect(() => decodePcmWav(extensibleWavFixture(invalid, 48000, bits, true, bits, 0x60f))).toThrow(message);
  }
});

it('rounds multichannel Float64 after the mix without converting the input to Float32 first', () => {
  const boundary = 1 / 65536;
  const source = extensibleWavFixture([[boundary - 2 ** -45, boundary + 2 ** -45], [0, 0], [1, -1]],
    48000, 64, true, 64, 0xb);
  expect(decodePcmWav(source).channels).toEqual([Float32Array.of(0, 1 / 32768), Float32Array.of(0, 0)]);
});

it.each([0x63f, 0xff, 0x6cf, 0x503f, 0x560f])('downmixes eight-channel PCM16 WAV mask %i and retains headroom', mask => {
  const pulses = Array.from({ length: 8 }, (_, channel) =>
    [...Array.from({ length: 8 }, (_, frame) => frame === channel ? 32767 : 0), 32767, -32768]);
  const source = surroundPcm16WavFixture(pulses, 96000, mask), original = source.slice();
  const result = decodePcmWav(source);
  expect({ frames: result.frames, sampleRate: result.sampleRate }).toEqual({ frames: 10, sampleRate: 96000 });
  expect(result.channels.map(channel => Array.from(channel, value => value * 32768))).toEqual([
    [12104, 0, 8559, 0, 6052, 0, 6052, 0, 32767, -32768],
    [0, 12104, 8559, 0, 0, 6052, 0, 6052, 32767, -32768],
  ]);
  expect(source).toEqual(original);
  expect(() => decodePcmWav(source, { maxPcmBytes: 10 * 8 * 4 - 1 })).toThrow(/budget/);
  expect(() => decodePcm16Wav(source)).toThrow();
  for (const unsupportedMask of [0, 0x1bf, 0x60f]) {
    expect(() => decodePcmWav(surroundPcm16WavFixture(pulses, 96000, unsupportedMask))).toThrow(/speaker mask/);
  }
  const reducedPrecision = source.slice();
  new DataView(reducedPrecision.buffer).setUint16(38, 12, true);
  expect(() => decodePcmWav(reducedPrecision)).toThrow(/padding bits/);
});

it('imports BW64 PCM with ADM chunks and ignores its reserved ds64 word', () => {
 const left = [-8388608, -257, 0, 0x123400, 8388607];
 const right = [...left].reverse();
 const riff = extensibleWavFixture([left, right], 48000, 24, false);
 const source = bw64WavFixture(riff, true);
 new DataView(source.buffer).setBigUint64(36, 0xffffffffffffffffn, true);
 const before = source.slice();
 const result = decodePcmWav(source);
 expect(result).toMatchObject({ container: 'BW64', bitsPerSample: 24, sampleRate: 48000, frames: 5 });
 expect(result.channels).toEqual(decodePcmWav(riff).channels);
 expect(source).toEqual(before);
 expect(() => decodePcm16Wav(source)).toThrow(/header/);
 expect(() => decodePcmWav(source, { maxPcmBytes: 39 })).toThrow(/budget/);
});

it('rejects malformed BW64 sizes and unsupported encodings and layouts', () => {
 const pcm = bw64WavFixture(pcm16WavFixture([[0, 100, -100]]));
 const badHeader = pcm.slice();
 new DataView(badHeader.buffer).setUint32(4, badHeader.length - 8, true);
 expect(() => decodePcmWav(badHeader)).toThrow(/BW64.*size/);
 const oversized = pcm.slice();
 new DataView(oversized.buffer).setBigUint64(28, 1n << 50n, true);
 expect(() => decodePcmWav(oversized)).toThrow(/BW64.*length/);
 for (let n = 0; n < pcm.length; n++) expect(() => decodePcmWav(pcm.subarray(0, n))).toThrow();
 expect(() => decodePcmWav(bw64WavFixture(float32WavFixture([[.25]])))).toThrow(/BW64.*integer PCM/);
 expect(() => decodePcmWav(bw64WavFixture(pcm16WavFixture([[0], [0], [0]])))).toThrow(/channels/);
});

it('imports bounded RF64 PCM using its 64-bit sizes and optional chunk table', () => {
 const values = [-32768, -257, 0, 0x1234, 32767];
 for (const stereo of [false, true]) for (const extendedChunk of [false, true]) {
  const samples = stereo ? [values, [...values].reverse()] : [values];
  const riff = pcm16WavFixture(samples, 48000, true, true);
  const bytes = rf64WavFixture(riff, values.length, extendedChunk);
  const original = bytes.slice();
  const decoded = decodePcmWav(bytes);
  expect(decoded).toMatchObject({ container: 'RF64', bitsPerSample: 16, sampleRate: 48000, frames: values.length });
  expect(decoded.channels).toEqual(decodePcm16Wav(riff).channels);
  expect(bytes).toEqual(original);
  expect(() => decodePcm16Wav(bytes)).toThrow(/header/);
  expect(() => decodePcmWav(bytes, { maxPcmBytes: values.length * samples.length * 4 - 1 })).toThrow(/budget/);
 }
});

it('uses RF64 frame counts for extended fact entries and keeps RIFF decoding rules', () => {
 const g711 = g711WavFixture([[0, 128, 255]], 'ulaw');
 const source = decodePcmWav(g711);
 new DataView(g711.buffer).setUint32(46, 0xffffffff, true);
 const expanded = decodePcmWav(rf64WavFixture(g711, 3));
 expect(expanded.channels).toEqual(source.channels);
 const floats = extensibleWavFixture([[-1, -.125, .5, 1], [0, .25, -.5, .125]], 44100, 32);
 const wav = rf64WavFixture(floats, 4);
 const view = new DataView(wav.buffer);
 view.setUint32(4, wav.length - 8, true);
 view.setBigUint64(28, 0n, true);
 view.setUint32(100, 32, true);
 expect(decodePcmWav(wav).channels).toEqual(decodePcmWav(floats).channels);
});

it('rejects RF64 truncation, missing or inconsistent size entries, and oversized declarations', () => {
 const bytes = rf64WavFixture(pcm16WavFixture([[0, 100, -100]]), 3, true);
 for (let length = 0; length < bytes.length; length++) expect(() => decodePcmWav(bytes.slice(0, length))).toThrow();
 for (const [offset, value] of [[20, 1n], [28, 2n ** 54n], [36, 2n], [52, 2n ** 64n - 1n]] as const) {
  const broken = bytes.slice();
  new DataView(broken.buffer).setBigUint64(offset, value, true);
  expect(() => decodePcmWav(broken)).toThrow(/RF64/);
 }
 const missing = bytes.slice();
 missing[48] = 88;
 expect(() => decodePcmWav(missing)).toThrow(/RF64.*size/);
 expect(() => decodePcmWav(bytes, { maxChunks: 3 })).toThrow(/chunk budget/);
});

it('imports big-endian RIFX integer PCM with the original channel order and rate', () => {
 for (const bits of [8,16,24,32] as const) for (const stereo of [false, true]) {
  const peak = 2 ** (bits - 1);
  const values = [-peak, -257, -1, 0, 1, 257, peak - 1].filter(sample => sample >= -peak && sample < peak);
  const samples = stereo ? [values, [...values].reverse()] : [values];
  const bytes = rifxWavFixture(bits === 8 ? samples.map(channel => channel.map(sample => sample + 128)) : samples,
   44100, bits, true, true);
  const original = bytes.slice();
  const decoded = decodePcmWav(bytes);
  expect(decoded).toMatchObject({ container: 'RIFX', bitsPerSample: bits, sampleRate: 44100, frames: values.length });
  expect(decoded.channels.map(channel => Array.from(channel, value => value || 0))).toEqual(samples.map(channel =>
   channel.map(sample => bits === 32 ? Math.min(32767, Math.max(-32768, Math.round(sample / 65536))) / 32768 || 0 : sample / peak)));
  expect(bytes).toEqual(original);
  expect(() => decodePcm16Wav(bytes)).toThrow(/header/);
  expect(() => decodePcmWav(bytes, { maxPcmBytes: values.length * samples.length * 4 - 1 })).toThrow(/budget/);
 }
});

it('rejects malformed or unsupported RIFX files before allocating the PCM', () => {
 const bytes = rifxWavFixture([[1]], 8000, 24);
 for (let length = 0; length < bytes.length; length++) expect(() => decodePcmWav(bytes.slice(0, length))).toThrow();
 const wrongTag = bytes.slice();
 new DataView(wrongTag.buffer).setUint16(20, 3);
 expect(() => decodePcmWav(wrongTag)).toThrow(/RIFX.*integer PCM/);
 const badSize = bytes.slice();
 new DataView(badSize.buffer).setUint32(40, 3, true);
 expect(() => decodePcmWav(badSize)).toThrow(/Truncated WAV/);
});

for (const encoding of ['alaw', 'ulaw'] as const) {
 it(`decodes ${encoding} WAV in mono and stereo without accepting it as stored PCM16`, () => {
  const codes = [0, 15, 85, 126, 127, 128, 143, 213, 255];
  const values = encoding === 'alaw'
   ? [-5504, -6784, -8, -880, -848, 5504, 6784, 8, 848]
   : [-32124, -16764, -716, -8, 0, 32124, 16764, 716, 0];
  for (const stereo of [false, true]) {
   const input = g711WavFixture(stereo ? [codes, [...codes].reverse()] : [codes], encoding);
   const original = input.slice();
   const result = decodePcmWav(input);
   expect(result).toMatchObject({ bitsPerSample: 8, sampleRate: 8000, frames: codes.length });
   expect(result.channels.map(channel => Array.from(channel, sample => sample * 32768)))
    .toEqual(stereo ? [values, [...values].reverse()] : [values]);
   expect(input).toEqual(original);
   expect(() => decodePcm16Wav(input)).toThrow(/PCM16/);
   expect(() => decodePcmWav(input, { maxPcmBytes: result.channels.length * codes.length * 4 - 1 })).toThrow(/budget/);
  }
 });
}

it('rejects incorrect G.711 WAV widths, alignment, frame counts and fact chunks', () => {
 const input = g711WavFixture([[0, 128, 255]], 'ulaw');
 for (const [at, value] of [[32, 2], [34, 16], [36, 2], [46, 2]]) {
  const bad = input.slice();
  bad[at] = value;
  expect(() => decodePcmWav(bad)).toThrow();
 }
 const missingFact = input.slice();
 missingFact.set(new TextEncoder().encode('JUNK'), 38);
 expect(() => decodePcmWav(missingFact)).toThrow(/fact/);
 const duplicate = new Uint8Array(input.length + 12);
 duplicate.set(input);
 duplicate.set(input.subarray(38, 50), input.length);
 new DataView(duplicate.buffer).setUint32(4, duplicate.length - 8, true);
 expect(() => decodePcmWav(duplicate)).toThrow(/fact/);
 for (let length = 0; length < input.length; length++) expect(() => decodePcmWav(input.slice(0, length))).toThrow();
});
it('imports extensible PCM16 and PCM24 with standard or unspecified channel layouts',()=>{
 for(const bits of [16,24] as const)for(const channels of [1,2])for(const unspecified of [false,true]){
  const samples=Array.from({length:channels},(_,c)=>[-(2**(bits-1)),c,2**(bits-1)-1]),bytes=extensibleWavFixture(samples,48000,bits);
  if(unspecified)new DataView(bytes.buffer).setUint32(40,0,true);
  const before=bytes.slice(),result=decodePcmWav(bytes);
  expect(result.channels.map(c=>Array.from(c))).toEqual(samples.map(c=>c.map(n=>n/2**(bits-1))));
  expect(bytes).toEqual(before);expect(()=>decodePcm16Wav(bytes)).toThrow(/extension/);
 }
});
it('imports left-aligned extensible integer PCM and rejects nonzero padding', () => {
 for (const [bits, valid] of [[16, 12], [24, 20], [32, 24]] as const) {
  const scale = 2 ** (valid - 1);
  const values = [-scale, -129, -1, 0, 1, 127, 128, scale - 1];
  const leftAligned = values.map(sample => sample * 2 ** (bits - valid));
  const bytes = extensibleWavFixture([leftAligned, [...leftAligned].reverse()], 48000, bits, false, valid);
  const original = bytes.slice();
  const expected = values.map(sample => bits === 32
   ? Math.min(32767, Math.max(-32768, Math.round(sample * 32768 / scale))) / 32768 : sample / scale);
  const decoded = decodePcmWav(bytes);
  expect(decoded.bitsPerSample).toBe(bits);
  expect(decoded.channels.map(channel => Array.from(channel, value => value || 0)))
   .toEqual([expected.map(value => value || 0), [...expected].reverse().map(value => value || 0)]);
  expect(bytes).toEqual(original);
  expect(() => decodePcm16Wav(bytes)).toThrow();
  const invalid = bytes.slice();
  invalid[68] |= 1;
  expect(() => decodePcmWav(invalid)).toThrow(/padding bits/);
 }
});

it('rejects malformed or unsupported extensible layouts, precision and GUIDs',()=>{
 const bytes=extensibleWavFixture([[0,1],[1,0]]);
 for(const [at,value] of [[36,21],[36,23],[38,0],[38,25],[40,4],[40,12],[44,3],[48,1],[59,0],[34,32]]){
  const bad=bytes.slice();bad[at]=value;expect(()=>decodePcmWav(bad)).toThrow();
 }
 for(let n=0;n<bytes.length;n++)expect(()=>decodePcmWav(bytes.slice(0,n))).toThrow();
 expect(()=>decodePcmWav(bytes,{maxPcmBytes:15})).toThrow(/budget/);
});
it('imports packed PCM24 with exact signed endpoints, odd padding and data-first chunks while stored PCM16 stays strict',()=>{
 for(const samples of [[[-8388608,-129,0,128,8388607]],[[-8388608,1,8388607],[8388607,-1,-8388608]]]){
  const bytes=pcm24WavFixture(samples,192000,true,true),before=bytes.slice();
  expect(()=>decodePcm16Wav(bytes)).toThrow(/PCM16/);
  const decoded=decodePcmWav(bytes,{maxPcmBytes:samples.length*samples[0].length*4});
  expect(decoded.bitsPerSample).toBe(24);expect(decoded.sampleRate).toBe(192000);
  expect(decoded.channels.map(c=>Array.from(c))).toEqual(samples.map(c=>c.map(n=>n/8388608)));
  expect(bytes).toEqual(before);
  expect(()=>decodePcmWav(bytes,{maxPcmBytes:samples.length*samples[0].length*4-1})).toThrow(/budget/);
 }
});
it('rejects truncated PCM24, inconsistent width/rate and unsupported float/extensible data',()=>{
 const bytes=pcm24WavFixture([[1]]);
 for(let n=0;n<bytes.length;n++)expect(()=>decodePcmWav(bytes.slice(0,n))).toThrow();
 for(const [at,value] of [[20,3],[20,254],[32,2],[34,32],[28,0],[40,2]]){
  const bad=bytes.slice();bad[at]=value;expect(()=>decodePcmWav(bad)).toThrow();
 }
 const missingPad=bytes.slice(0,-1);new DataView(missingPad.buffer).setUint32(4,missingPad.length-8,true);
 expect(()=>decodePcmWav(missingPad)).toThrow(/padding/);
});
it('decodes mono and stereo signed endpoints into detached normalized planar PCM',()=>{
 for(const samples of [[[-32768,-1,0,1,32767]],[[-32768,0,32767],[32767,1,-32768]]]){
  const bytes=pcm16WavFixture(samples),before=bytes.slice(),result=decodePcm16Wav(bytes);
  expect(result.sampleRate).toBe(8000);expect(result.frames).toBe(samples[0].length);expect(result.channels.map(c=>Array.from(c))).toEqual(samples.map(c=>c.map(n=>n/32768)));expect(bytes).toEqual(before);
  bytes.fill(0);expect(result.channels[0][0]).toBe(-1);
 }
});
it('walks padded unknown chunks and reversed chunk ordering, and respects input subviews',()=>{
 const bytes=pcm16WavFixture([[100,-100]],44100,true,true),padded=new Uint8Array(bytes.length+12);padded.set(bytes,7);
 expect(decodePcm16Wav(padded.subarray(7,7+bytes.length)).channels[0]).toEqual(new Float32Array([100/32768,-100/32768]));
 expect(()=>decodePcm16Wav(bytes,{maxChunks:2})).toThrow(/chunk budget/);
});
it('rejects truncation, trailing bytes, invalid formats and inconsistent alignment',()=>{
 const valid=pcm16WavFixture([[0,1]]);
 for(let n=0;n<valid.length;n++)expect(()=>decodePcm16Wav(valid.slice(0,n))).toThrow();
 for(const [at,value] of [[20,3],[22,3],[32,1],[34,8],[40,3],[16,15],[28,0]]){const bad=valid.slice();bad[at]=value;expect(()=>decodePcm16Wav(bad)).toThrow();}
 const trailing=new Uint8Array(valid.length+1);trailing.set(valid);expect(()=>decodePcm16Wav(trailing)).toThrow(/file length/);
});
it('rejects duplicate and missing chunks and enforces exact decode budgets',()=>{
 const valid=pcm16WavFixture([[0,1]]),duplicate=new Uint8Array(valid.length+12);duplicate.set(valid);duplicate.set(valid.slice(36),valid.length);new DataView(duplicate.buffer).setUint32(4,duplicate.length-8,true);
 expect(()=>decodePcm16Wav(duplicate)).toThrow(/Duplicate/);
 const missing=valid.slice();missing.set(new TextEncoder().encode('JUNK'),36);expect(()=>decodePcm16Wav(missing)).toThrow(/Missing/);
 expect(decodePcm16Wav(valid,{maxInputBytes:valid.length,maxPcmBytes:8,maxChunks:2}).frames).toBe(2);
 expect(()=>decodePcm16Wav(valid,{maxPcmBytes:7})).toThrow(/PCM/);expect(()=>decodePcm16Wav(valid,{maxInputBytes:valid.length-1})).toThrow(/oversized/);
 for(const budget of [0,NaN,Infinity,1.5])expect(()=>decodePcm16Wav(valid,{maxChunks:budget})).toThrow(/budget/);
});

it('accepts an empty format extension but rejects nonempty extensions and missing odd padding',()=>{
 const valid=pcm16WavFixture([[1]]),extended=new Uint8Array(valid.length+2);extended.set(valid.slice(0,36));extended.set(valid.slice(36),38);
 const view=new DataView(extended.buffer);view.setUint32(4,extended.length-8,true);view.setUint32(16,18,true);
 expect(decodePcm16Wav(extended).channels[0][0]).toBe(1/32768);view.setUint16(36,1,true);expect(()=>decodePcm16Wav(extended)).toThrow(/PCM16/);
 const unpadded=new Uint8Array(valid.length+9);unpadded.set(valid);unpadded.set(new TextEncoder().encode('JUNK'),valid.length);new DataView(unpadded.buffer).setUint32(valid.length+4,1,true);new DataView(unpadded.buffer).setUint32(4,unpadded.length-8,true);
 expect(()=>decodePcm16Wav(unpadded)).toThrow(/padding/);
});

it('imports unsigned PCM8 exactly without weakening stored PCM16 admission',()=>{
 for(const samples of [[[0,127,128,129,255]],[[0,128,255],[255,128,0]]]){
  const bytes=pcm8WavFixture(samples,22050,true,true),before=bytes.slice(),decoded=decodePcmWav(bytes);
  expect(decoded.bitsPerSample).toBe(8);expect(decoded.channels.map(c=>Array.from(c))).toEqual(samples.map(c=>c.map(v=>(v-128)/128)));
  expect(bytes).toEqual(before);expect(()=>decodePcm16Wav(bytes)).toThrow(/PCM16/);
  expect(()=>decodePcmWav(bytes,{maxPcmBytes:samples.length*samples[0].length*4-1})).toThrow(/budget/);
  for(let n=0;n<bytes.length;n++)expect(()=>decodePcmWav(bytes.slice(0,n))).toThrow();
 }
});

it('imports normalized float32 WAV without weakening stored PCM16 or unsupported-width admission',()=>{
 for(const channels of [[[-1,-.5,0,.5,1]],[[-1,0,1],[.125,-.25,.75]]]){
  const bytes=float32WavFixture(channels,48000,true,true),before=bytes.slice(),decoded=decodePcmWav(bytes);
  expect(decoded.bitsPerSample).toBe(32);expect(decoded.channels.map(c=>Array.from(c))).toEqual(channels);expect(bytes).toEqual(before);
  expect(()=>decodePcm16Wav(bytes)).toThrow(/PCM16/);expect(()=>decodePcmWav(bytes,{maxPcmBytes:channels.length*channels[0].length*4-1})).toThrow(/budget/);
  for(let n=0;n<bytes.length;n++)expect(()=>decodePcmWav(bytes.slice(0,n))).toThrow();
 }
 for(const value of [NaN,Infinity,-Infinity,1.01,-1.01])expect(()=>decodePcmWav(float32WavFixture([[value]]))).toThrow(/finite|range/);
 const integer=float32WavFixture([[0]]);integer[20]=1;integer[34]=64;expect(()=>decodePcmWav(integer)).toThrow();
});

it('imports float64 WAV with exact PCM16 rounding in both header forms', () => {
  const half = 1 / 65536, delta = 2 ** -45;
  const values = [-1, 1, half - delta, half, half + delta, -half - delta, -half, -half + delta];
  const expected = [-32768, 32767, 0, 1, 1, -1, 0, 0];
  for (const extensible of [false, true]) {
    const fixture = (channels: number[][]) => extensible
      ? extensibleWavFixture(channels, 48000, 64)
      : float64WavFixture(channels, 48000, true, true);
    for (const channels of [[values], [values, [...values].reverse()]]) {
      const bytes = fixture(channels);
      const original = bytes.slice();
      const audio = decodePcmWav(bytes);
      expect(audio).toMatchObject({ bitsPerSample: 64, extensible, sampleRate: 48000, frames: 8 });
      expect(audio.channels.map(channel => Array.from(channel, value => value * 32768 || 0))).toEqual(
        channels.length === 1 ? [expected] : [expected, [...expected].reverse()],
      );
      expect(bytes).toEqual(original);
      expect(() => decodePcm16Wav(bytes)).toThrow();
      expect(() => decodePcmWav(bytes, { maxPcmBytes: channels.length * 32 - 1 })).toThrow(/budget/);
      expect(() => decodePcmWav(bytes.subarray(0, bytes.length - 1))).toThrow();
    }
    for (const value of [NaN, Infinity, 1 + Number.EPSILON, -1 - Number.EPSILON])
      expect(() => decodePcmWav(fixture([[value]]))).toThrow(/finite|Lower the source level/);
  }
  expect(() => decodePcmWav(extensibleWavFixture([[0]], 48000, 64, false))).toThrow(/encoding/);
  const wrongPrecision = extensibleWavFixture([[0]], 48000, 64);
  new DataView(wrongPrecision.buffer).setUint16(38, 32, true);
  expect(() => decodePcmWav(wrongPrecision)).toThrow(/fill the sample container/);
});

it('imports extensible IEEE float with full GUID precision and speaker-mask admission',()=>{
 for(const channels of [[[-1,0,.5,1]],[[-1,0,.5,1],[1,.25,0,-1]]])for(const unspecified of [false,true]){
  const bytes=extensibleWavFixture(channels,48000,32);if(unspecified)new DataView(bytes.buffer).setUint32(40,0,true);
  const before=bytes.slice(),decoded=decodePcmWav(bytes);expect(decoded.bitsPerSample).toBe(32);expect(decoded.extensible).toBe(true);
  expect(decoded.channels.map(c=>Array.from(c))).toEqual(channels);expect(bytes).toEqual(before);expect(()=>decodePcm16Wav(bytes)).toThrow();
 }
 for(const [at,value] of [[36,21],[38,24],[40,12],[48,1],[59,0]]){
  const bytes=extensibleWavFixture([[0],[0]],48000,32);bytes[at]=value;expect(()=>decodePcmWav(bytes)).toThrow();
 }
 for(const value of [NaN,Infinity,1.01])expect(()=>decodePcmWav(extensibleWavFixture([[value]],48000,32))).toThrow(/finite|range/);
});

it('rounds PCM32 to project precision before float storage, including half-step boundaries',()=>{
 const samples=[-2147483648,2147483647,-32769,-32768,-32767,32767,32768,32769,1073774591,1073774592,1073774593,-1073774593,-1073774592,-1073774591];
 for(const extensible of [false,true]){
  const bytes=extensible?extensibleWavFixture([samples,samples],48000,32,false):pcm32WavFixture([samples,samples],48000,true,true),before=bytes.slice(),decoded=decodePcmWav(bytes);
  const expected=samples.map(n=>{const q=Math.min(32767,Math.max(-32768,Math.floor(n/65536+.5)));return q===0?0:q/32768;});
  expect(decoded.channels.map(c=>Array.from(c))).toEqual([expected,expected]);expect(bytes).toEqual(before);expect(()=>decodePcm16Wav(bytes)).toThrow();
  expect(()=>decodePcmWav(bytes,{maxPcmBytes:samples.length*8-1})).toThrow(/budget/);
  for(let n=0;n<bytes.length;n++)expect(()=>decodePcmWav(bytes.slice(0,n))).toThrow();
 }
});
