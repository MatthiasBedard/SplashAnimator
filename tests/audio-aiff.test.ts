import {readFileSync} from 'node:fs';
import {expect,it} from 'vitest';
import {decodePcmAiff} from '../packages/audio/src/aiff';
import {encodePcm16Wav} from '../packages/audio/src/wav-encode';
import {decodePcm16Wav,decodePcmWav} from '../packages/audio/src/wav';
import {extensibleWavFixture,surroundPcm16WavFixture} from './wav-fixture';
import {audioImportFormat} from '../packages/audio/src/import-formats';
import {appleSurroundLayouts,g711AifcFixture,float32AifcFixture,float64AifcFixture,leftAlignedAiffFixture,pcm32AiffFixture,pcmAifcFixture,pcm8AiffFixture,pcm16AiffFixture,pcm24AiffFixture,dpcmAifcFixture,taggedPcmAifcFixture,twosPcmAifcFixture,unsignedPcmAifcFixture,withAiffChannelTag,blockAlignedAiffFixture,adp4AifcFixture} from './aiff-fixture';

it.each([
  ['ulaw', [0, 126, 255, 128], [-32124, -8, 0, 32124]],
  ['alaw', [0, 85, 213, 128], [-5504, -8, 8, 5504]],
] as const)('imports tagged surround G.711 %s using the decoded speaker samples', (codec, codes, pcm) => {
  const planes = (values: readonly number[]) => Array.from({ length: 6 }, (_, channel) =>
    Array.from({ length: 8 }, (_, frame) => values[(channel + frame) % values.length]));
  const encoded = g711AifcFixture(planes(codes), 3, codec);
  for (const [tag, mask] of [[(123 << 16) | 6, 0], [1 << 16, 0x3f]]) {
    const tagged = withAiffChannelTag(encoded, tag, mask);
    const reference = withAiffChannelTag(pcm16AiffFixture(planes(pcm)), tag, mask);
    expect(decodePcmAiff(tagged)).toEqual(decodePcmAiff(reference));
    expect(() => decodePcmAiff(tagged, { maxPcmBytes: 191 })).toThrow(/budget/);
  }
  expect(() => decodePcmAiff(encoded)).toThrow(/supported channel layout/);
});

it('imports unsigned 8-bit AIFF-C surround with midpoint silence and signed extremes', () => {
  const codes = [0, 127, 128, 129, 255];
  const planes = Array.from({ length: 6 }, (_, speaker) =>
    Array.from({ length: 7 }, (_, frame) => frame ? codes[(speaker + frame) % codes.length] : 128));
  const source = unsignedPcmAifcFixture(planes, 3);
  const pcm = pcm16AiffFixture(planes.map(plane => plane.map(value => (value - 128) * 256)));
  for (const [tag, bitmap] of [[(123 << 16) | 6, 0], [1 << 16, 0x3f]]) {
    const tagged = withAiffChannelTag(source, tag, bitmap);
    expect(decodePcmAiff(tagged)).toEqual(decodePcmAiff(withAiffChannelTag(pcm, tag, bitmap)));
    expect(() => decodePcmAiff(tagged, { maxPcmBytes: 167 })).toThrow(/budget/);
  }
  expect(() => decodePcmAiff(source)).toThrow(/supported channel layout/);
});

it.each([0x137, 0x707, 0x6c3])('imports a 6.0 AIFF-C speaker bitmap in WAVE channel order (%i)', mask => {
  const samples = Array.from({ length: 6 }, (_, speaker) => [1024 * speaker, -2048 * speaker, 32767]);
  const source = float64AifcFixture(samples.map(channel => channel.map(sample => sample / 32768)));
  const expected = decodePcmWav(extensibleWavFixture(samples, 44100, 16, false, 16, mask));
  expect(decodePcmAiff(withAiffChannelTag(source, 1 << 16, mask)).channels).toEqual(expected.channels);
  expect(() => decodePcmAiff(withAiffChannelTag(source, 1 << 16, mask | 8))).toThrow(/channel layout/);
});

it('maps explicitly described AIFF-C speakers in file order before mixing', () => {
  const labels = [6, 4, 1, 3, 2, 5];
  const planes = labels.map(label => [1200 * label, -51 * label, label * label * 257]);
  const pcm = pcmAifcFixture(planes);
  const expected = withAiffChannelTag(pcmAifcFixture([1, 2, 3, 4, 5, 6].map(label => planes[labels.indexOf(label)])), 1 << 16, 0x3f);
  const described = withAiffChannelTag(pcm, 0, 0, labels);
  expect(decodePcmAiff(described)).toEqual(decodePcmAiff(expected));
  const truncatedTable = described.slice();
  const chunk = Buffer.from(truncatedTable).indexOf('CHAN');
  new DataView(truncatedTable.buffer).setUint32(chunk + 16, labels.length + 1);
  expect(() => decodePcmAiff(truncatedTable)).toThrow(/channel layout/);
  expect(() => decodePcmAiff(described, { maxPcmBytes: 71 })).toThrow(/budget/);
  for (const invalid of [[6, 4, 1, 3, 2, 6], [6, 4, 1, 3, 2], [6, 4, 1, 3, 2, 100]]) {
    expect(() => decodePcmAiff(withAiffChannelTag(pcm, 0, 0, invalid))).toThrow(/channel layout/);
  }
  expect(() => decodePcmAiff(withAiffChannelTag(described, 1 << 16, 0x3f))).toThrow(/channel layout/);
  const float = float32AifcFixture(labels.map(label => [label === 4 ? Infinity : 0]));
  expect(() => decodePcmAiff(withAiffChannelTag(float, 0, 0, labels))).toThrow(/finite/);
});

it('imports block-aligned AIFF and AIFF-C without treating alignment bytes as samples', () => {
  const samples = [[-32768, 1, 32767], [1234, -1234, 0]];
  for (const [source, offsetAt, framesAt] of [
    [pcm16AiffFixture(samples), 46, 22],
    [leftAlignedAiffFixture(samples, 16, true, 0, true), 78, 34],
  ] as const) {
    for (const padTail of [true, false]) {
      const aligned = blockAlignedAiffFixture(source, 512, padTail);
      const before = aligned.slice();
      expect(decodePcmAiff(aligned)).toEqual(decodePcmAiff(source));
      expect(aligned).toEqual(before);
      const displaced = aligned.slice();
      const view = new DataView(displaced.buffer);
      view.setUint32(offsetAt, view.getUint32(offsetAt) - 1);
      expect(() => decodePcmAiff(displaced)).toThrow(/block alignment/);
      const truncated = aligned.slice();
      new DataView(truncated.buffer).setUint32(framesAt, padTail ? 129 : 4);
      expect(() => decodePcmAiff(truncated)).toThrow(/inconsistent AIFF audio data/);
    }
  }
});

it.each([[3, 0x007], [10, 0x2d60f], [12, 0x2d63f]] as const)(
  'imports %i-channel AIFF and AIFF-C from its CHAN bitmap', (count, bitmap) => {
    const pulses = Array.from({ length: count }, (_, speaker) =>
      Array.from({ length: count }, (_, frame) => frame === speaker ? 0.5 : 0));
    const expected = decodePcmWav(extensibleWavFixture(pulses, 44100, 32, true, 32, bitmap));
    const files = [pcm16AiffFixture(pulses.map(channel => channel.map(sample => sample * 32768))), float64AifcFixture(pulses)];
    for (const source of files) {
      const mapped = withAiffChannelTag(source, 1 << 16, bitmap);
      const original = mapped.slice();
      expect(decodePcmAiff(mapped)).toEqual({ frames: count, sampleRate: 44100, channels: expected.channels });
      expect(mapped).toEqual(original);
      expect(() => decodePcmAiff(withAiffChannelTag(source, 1 << 16, bitmap ^ 1))).toThrow(/channel layout/);
      expect(() => decodePcmAiff(withAiffChannelTag(mapped, 1 << 16, bitmap))).toThrow(/channel layout/);
    }
  },
);

it('validates floating-point samples on an omitted bitmap LFE channel', () => {
  const source = float64AifcFixture([[0], [0], [0], [Infinity], [0], [0]]);
  expect(() => decodePcmAiff(withAiffChannelTag(source, 1 << 16, 0x60f))).toThrow(/samples must be finite/);
});

it.each([
  [194, 8, 0x560f],
  [195, 10, 0x2d60f],
  [196, 10, 0x563f],
  [192, 12, 0x2d63f],
  [132, 4, 0x603], // WAVE 4.0 A / ITU 2.2
  [185, 4, 0x033], // WAVE 4.0 B
  [186, 5, 0x037], // WAVE 5.0 B
  [187, 6, 0x03f], // WAVE 5.1 B
  [188, 7, 0x70f], // WAVE 6.1
  [189, 8, 0x63f], // WAVE 7.1
] as const)('imports PCM AIFF and float AIFF-C with speaker tag %i in bitmap downmix order', (tag, count, bitmap) => {
  const pulses = Array.from({ length: count }, (_, speaker) =>
    Array.from({ length: 2 * count }, (_, frame) => frame === speaker ? 0.5 : frame === speaker + count ? -0.5 : 0));
  // Atmos 7.1 stores the side pair before the rear pair. WAV bitmaps store the rear pair first.
  const wavOrder = tag === 192 || tag === 196
    ? [...pulses.slice(0, 4), pulses[6], pulses[7], pulses[4], pulses[5], ...pulses.slice(8)] : pulses;
  const expected = decodePcmWav(extensibleWavFixture(wavOrder, 44100, 32, true, 32, bitmap)).channels;
  const layout = (tag << 16) | count;
  for (const source of [
    pcm16AiffFixture(pulses.map(channel => channel.map(sample => sample * 32768))), float64AifcFixture(pulses),
  ]) {
    const mapped = withAiffChannelTag(source, layout);
    expect(decodePcmAiff(mapped)).toEqual({ frames: 2 * count, sampleRate: 44100, channels: expected });
    expect(() => decodePcmAiff(withAiffChannelTag(source, layout - 1))).toThrow(/channel layout/);
    expect(() => decodePcmAiff(withAiffChannelTag(mapped, layout))).toThrow(/channel layout/);
  }
});

it.each([[194, 8], [188, 7]] as const)('validates float samples on the omitted LFE channel of speaker tag %i',
  (tag, count) => {
    const source = float64AifcFixture(Array.from({ length: count }, (_, speaker) => [speaker === 3 ? 1.25 : 0]));
    expect(() => decodePcmAiff(withAiffChannelTag(source, (tag << 16) | count))).toThrow(/outside the -1 to 1 range/);
  },
);

it.each([
  [113, [0, 1, 2], 0x007],        // MPEG 3.0 A
  [114, [2, 0, 1], 0x007],        // MPEG 3.0 B
  [115, [0, 1, 2, 3], 0x107],     // MPEG 4.0 A
  [116, [2, 0, 1, 3], 0x107],     // MPEG 4.0 B
  [131, [0, 1, 2], 0x103],        // ITU back center
  [133, [0, 1, 2], 0x00b],        // DVD 2.1
  [136, [0, 1, 2, 3], 0x00f],     // DVD 3.1
  [137, [0, 1, 2, 3, 4], 0x10f],  // DVD 4.1
] as const)('imports AIFF and AIFF-C with named center and LFE layout %i', (tag, speakerOrder, bitmap) => {
  const pulses = speakerOrder.map((_, index) => speakerOrder.map((_, frame) => frame === index ? .5 : 0));
  const expected = decodePcmWav(extensibleWavFixture(pulses, 44100, 32, true, 32, bitmap));
  const ordered = speakerOrder.map(index => pulses[index]);
  const sources = [pcm16AiffFixture(ordered.map(channel => channel.map(sample => sample * 32768))), float64AifcFixture(ordered)];
  for (const source of sources) {
    const decoded = decodePcmAiff(withAiffChannelTag(source, (tag << 16) | speakerOrder.length));
    expect(decoded).toEqual({ frames: speakerOrder.length, sampleRate: 44100, channels: expected.channels });
  }
});

it('validates floating-point samples on an omitted DVD LFE channel', () => {
  const source = float64AifcFixture([[0], [0], [0], [Infinity], [0]]);
  expect(() => decodePcmAiff(withAiffChannelTag(source, (137 << 16) | 5))).toThrow(/samples must be finite/);
});

it.each([
  [141, [2, 0, 1, 5, 6, 4], 0x70f],       // AAC 6.0, compared against 6.1 with silent LFE
  [143, [2, 0, 1, 5, 6, 3, 4], 0x637],    // AAC 7.0
  [183, [2, 0, 1, 6, 7, 4, 5, 3], 0x63f], // AAC 7.1 B
  [184, [2, 0, 1, 4, 5, 3, 6, 7], 0x560f],// AAC 7.1 C
] as const)('imports PCM AIFF and float AIFF-C with AAC speaker tag %i', (tag, order, bitmap) => {
  const pulses = Array.from({ length: tag === 141 ? 7 : order.length }, (_, speaker) =>
    order.map(index => speaker === index ? 0.5 : 0));
  const expected = decodePcmWav(extensibleWavFixture(pulses, 44100, 32, true, 32, bitmap)).channels;
  const ordered = order.map(index => pulses[index]);
  const layout = (tag << 16) | order.length;
  for (const source of [
    pcm16AiffFixture(ordered.map(channel => channel.map(sample => sample * 32768))), float64AifcFixture(ordered),
  ]) {
    const mapped = withAiffChannelTag(source, layout);
    expect(decodePcmAiff(mapped)).toEqual({ frames: order.length, sampleRate: 44100, channels: expected });
    expect(() => decodePcmAiff(withAiffChannelTag(source, layout + 1))).toThrow(/channel layout/);
  }
});

it.each(appleSurroundLayouts)('imports the Apple $name speaker order in AIFF and AIFF-C', ({ tag, stereo }) => {
  const pulses = stereo[0].map((_, channel) => stereo[0].map((_, frame) => frame === channel ? 32767 : 0));
  for (const source of [pcm16AiffFixture(pulses), pcmAifcFixture(pulses, 16, 0, true)]) {
    const decoded = decodePcmAiff(withAiffChannelTag(source, tag));
    expect(decoded.channels.map(channel => Array.from(channel, sample => sample * 32768))).toEqual(stereo);
    expect(() => decodePcmAiff(withAiffChannelTag(source, tag + 1))).toThrow(/channel layout/);
  }
});

it('downmixes both AAC octagonal center channels and both side pairs', () => {
  const pulses = Array.from({ length: 8 }, (_, speaker) =>
    Array.from({ length: 8 }, (_, frame) => frame === speaker ? 32767 : 0));
  const source = withAiffChannelTag(pcm16AiffFixture(pulses), (144 << 16) | 8);
  const front = Math.round(32767 / (2 + Math.SQRT2));
  const center = Math.round(32767 * Math.SQRT1_2 / (2 + Math.SQRT2));
  const surround = Math.round(32767 * 0.5 / (2 + Math.SQRT2));
  expect(decodePcmAiff(source).channels.map(channel => Array.from(channel, sample => sample * 32768))).toEqual([
    [center, front, 0, surround, 0, surround, 0, center],
    [center, 0, front, 0, surround, 0, surround, center],
  ]);
});

it('validates an omitted AAC 7.1 C LFE channel', () => {
  const source = float64AifcFixture([[0], [0], [0], [0], [0], [Infinity], [0], [0]]);
  expect(() => decodePcmAiff(withAiffChannelTag(source, (184 << 16) | 8))).toThrow(/samples must be finite/);
});

it.each([
  [121, [0, 1, 2, 3, 4, 5]],
  [122, [0, 1, 4, 5, 2, 3]],
  [123, [0, 2, 1, 4, 5, 3]],
  [124, [2, 0, 1, 4, 5, 3]],
] as const)('imports explicitly ordered MPEG 5.1 AIFF/AIFF-C layout %i', (tag, order) => {
  const pulses = order.map(speaker => Array.from({ length: 6 }, (_, frame) => frame === speaker ? 32767 : 0));
  const untagged = pcm16AiffFixture(pulses);
  const layouts = [untagged, leftAlignedAiffFixture(pulses, 16, true, 3, true)];
  for (const source of layouts) {
    const tagged = withAiffChannelTag(source, (tag << 16) | 6);
    const original = tagged.slice();
    const decoded = decodePcmAiff(tagged);
    expect(decoded.channels.map(channel => Array.from(channel, sample => sample * 32768))).toEqual([
      [13573, 0, 9597, 0, 9597, 0],
      [0, 13573, 9597, 0, 0, 9597],
    ]);
    expect(tagged).toEqual(original);
    expect(() => decodePcmAiff(tagged, { maxPcmBytes: 143 })).toThrow(/budget/);
    expect(() => decodePcmAiff(source)).toThrow(/channel layout/);
  }
});

it.each([
  [117, [0, 1, 2, 3, 4]],
  [118, [0, 1, 3, 4, 2]],
  [119, [0, 2, 1, 3, 4]],
  [120, [2, 0, 1, 3, 4]],
] as const)('imports explicitly ordered MPEG 5.0 AIFF/AIFF-C layout %i', (tag, order) => {
  const pulses = order.map(speaker => Array.from({ length: 5 }, (_, frame) => frame === speaker ? 32767 : 0));
  for (const source of [pcm16AiffFixture(pulses), leftAlignedAiffFixture(pulses, 16, true, 3, true)]) {
    const tagged = withAiffChannelTag(source, (tag << 16) | 5);
    const original = tagged.slice();
    const decoded = decodePcmAiff(tagged);
    expect(decoded).toMatchObject({ frames: 5, sampleRate: 44100 });
    expect(decoded.channels.map(channel => Array.from(channel, sample => sample * 32768))).toEqual([
      [13573, 0, 9597, 9597, 0],
      [0, 13573, 9597, 0, 9597],
    ]);
    expect(tagged).toEqual(original);
    expect(() => decodePcmAiff(tagged, { maxPcmBytes: 99 })).toThrow(/budget/);
    expect(() => decodePcmAiff(source)).toThrow(/requires a supported channel layout/);
    expect(() => decodePcmAiff(withAiffChannelTag(source, (121 << 16) | 6))).toThrow(/requires a supported channel layout/);
  }
});

it.each([
  [125, [0, 1, 2, 3, 4, 5, 6]],
  [142, [2, 0, 1, 4, 5, 6, 3]],
] as const)('imports explicitly ordered 6.1 AIFF and AIFF-C layout %i', (tag, order) => {
  const pulses = Array.from({ length: 7 }, (_, speaker) =>
    Array.from({ length: 7 }, (_, frame) => speaker === frame ? 32767 : 0));
  const source = order.map(speaker => pulses[speaker]);
  const reference = decodePcmWav(surroundPcm16WavFixture([0, 1, 2, 3, 6, 4, 5].map(speaker => pulses[speaker]), 44100, 0x70f));
  const layout = (tag << 16) | 7;
  for (const fixture of [
    pcm16AiffFixture(source), leftAlignedAiffFixture(source, 16, true, 3, true),
    float64AifcFixture(source.map(channel => channel.map(sample => sample / 32768)), 3),
  ]) {
    const tagged = withAiffChannelTag(fixture, layout);
    const decoded = decodePcmAiff(tagged);
    expect(decoded).toMatchObject({ frames: 7, sampleRate: 44100, channels: reference.channels });
    expect(decoded.channels.map(channel => Array.from(channel, sample => sample * 32768))).toEqual([
      [10498, 0, 7423, 0, 7423, 0, 7423],
      [0, 10498, 7423, 0, 0, 7423, 7423],
    ]);
    expect(() => decodePcmAiff(fixture)).toThrow(/requires a supported channel layout/);
    expect(() => decodePcmAiff(tagged, { maxPcmBytes: 195 })).toThrow(/budget/);
  }
});

it.each([
  [126, [0, 1, 2, 3, 4, 5, 6, 7]],
  [127, [2, 6, 7, 0, 1, 4, 5, 3]],
  [128, [0, 1, 2, 3, 4, 5, 6, 7]],
] as const)('imports explicitly ordered MPEG 7.1 AIFF/AIFF-C layout %i', (tag, order) => {
  const pulses = order.map(speaker => Array.from({ length: 8 }, (_, frame) => frame === speaker ? 32767 : 0));
  const wavChannels: number[][] = [];
  for (const [index, speaker] of order.entries()) wavChannels[speaker] = pulses[index];
  const wave = surroundPcm16WavFixture(wavChannels, 44100);
  for (const source of [pcm16AiffFixture(pulses), leftAlignedAiffFixture(pulses, 16, true, 3, true)]) {
    const layout = (tag << 16) | 8;
    const tagged = withAiffChannelTag(source, layout);
    const original = tagged.slice();
    const decoded = decodePcmAiff(tagged);
    expect(decoded).toMatchObject({ frames: 8, sampleRate: 44100 });
    expect(decoded.channels.map(channel => Array.from(channel, sample => sample * 32768))).toEqual([
      [12104, 0, 8559, 0, 6052, 0, 6052, 0],
      [0, 12104, 8559, 0, 0, 6052, 0, 6052],
    ]);
    expect(decoded.channels).toEqual(decodePcmWav(wave).channels);
    expect(tagged).toEqual(original);
    expect(() => decodePcmAiff(tagged, { maxPcmBytes: 255 })).toThrow(/budget/);
    expect(() => decodePcmAiff(source)).toThrow(/requires a supported channel layout/);
    expect(() => decodePcmAiff(withAiffChannelTag(tagged, layout))).toThrow(/channel layout/);
  }
});

it.each([
  [32, float32AifcFixture],
  [64, float64AifcFixture],
] as const)('downmixes tagged %i-bit float AIFF-C at source precision and validates every speaker', (bits, create) => {
  const tag = (127 << 16) | 8; // MPEG 7.1 B uses center and wide speakers before the fronts.
  const order = [2, 6, 7, 0, 1, 4, 5, 3];
  const boundary = (2 + Math.SQRT1_2) / 65536;
  const wavChannels = Array.from({ length: 8 }, (_, speaker) => [
    ...Array.from({ length: 8 }, (_, frame) => frame === speaker ? .5 : 0),
    1, -1, speaker === 0 ? boundary - 2 ** -55 : 0, speaker === 0 ? boundary + 2 ** -55 : 0,
  ]);
  const source = create(order.map(speaker => wavChannels[speaker]), 3);
  const tagged = withAiffChannelTag(source, tag), original = tagged.slice();
  const result = decodePcmAiff(tagged);
  const reference = decodePcmWav(extensibleWavFixture(wavChannels, 44100, bits, true, bits, 0x6cf));
  expect(result).toMatchObject({ frames: 12, sampleRate: 44100, channels: reference.channels });
  if (bits === 64) expect(Array.from(result.channels[0].slice(-2))).toEqual([0, 1 / 32768]);
  expect(tagged).toEqual(original);
  expect(() => decodePcmAiff(source)).toThrow(/requires a supported channel layout/);
  expect(() => decodePcmAiff(tagged, { maxPcmBytes: 383 })).toThrow(/budget/);

  for (const invalid of [NaN, Infinity, 1.125, -1.125]) {
    const malformed = wavChannels.map(channel => [...channel]);
    malformed[3][0] = invalid; // LFE is omitted from output, but still validated.
    const badFile = withAiffChannelTag(create(order.map(speaker => malformed[speaker])), tag);
    expect(() => decodePcmAiff(badFile)).toThrow(/finite|outside/);
  }
});

it('imports a tagged quadraphonic layout with each surround feeding its front channel', () => {
  const channels = Array.from({ length: 4 }, (_, speaker) =>
    Array.from({ length: 6 }, (_, frame) => frame === speaker || frame === 4 ? 32767 : frame === 5 ? -32768 : 0));
  for (const source of [pcm16AiffFixture(channels), leftAlignedAiffFixture(channels, 16, true, 3, true)]) {
    const tag = (108 << 16) | 4;
    const tagged = withAiffChannelTag(source, tag);
    const original = tagged.slice();
    const decoded = decodePcmAiff(tagged);
    expect(decoded).toMatchObject({ frames: 6, sampleRate: 44100 });
    expect(decoded.channels.map(channel => Array.from(channel, value => value * 32768))).toEqual([
      [19194, 0, 13573, 0, 32767, -32768],
      [0, 19194, 0, 13573, 32767, -32768],
    ]);
    expect(tagged).toEqual(original);
    expect(() => decodePcmAiff(tagged, { maxPcmBytes: 95 })).toThrow(/budget/);
    expect(() => decodePcmAiff(source)).toThrow(/channel layout/);
    expect(() => decodePcmAiff(withAiffChannelTag(source, (108 << 16) | 6))).toThrow(/channel layout/);
    expect(() => decodePcmAiff(withAiffChannelTag(tagged, tag))).toThrow(/channel layout/);
  }
});

it('validates padding in the omitted LFE channel and rejects ambiguous AIFF layout chunks', () => {
  const source = leftAlignedAiffFixture(Array.from({ length: 6 }, () => [0]), 20, true, 0, true);
  const tag = (121 << 16) | 6;
  const tagged = withAiffChannelTag(source, tag);
  expect(() => decodePcmAiff(withAiffChannelTag(tagged, tag))).toThrow(/channel layout/);
  expect(() => decodePcmAiff(withAiffChannelTag(source, (121 << 16) | 5))).toThrow(/channel layout/);
  tagged[106 + 3 * 3] = 1; // First byte of the little-endian LFE sample.
  expect(() => decodePcmAiff(tagged)).toThrow(/zero padding bits/);
});

it.each([7, 12, 20, 28])('imports left-aligned %i-bit PCM with zero padding in AIFF and AIFF-C', bits => {
  const peak = 2 ** (bits - 1);
  const channels = [[-peak, -1, 0, 1, peak - 1], [0, 1, -1, peak - 1, -peak]];
  for (const [aifc, little] of [[false, false], [true, false], [true, true]]) {
    const source = leftAlignedAiffFixture(channels, bits, aifc, 3, little), original = source.slice();
    const decoded = decodePcmAiff(source);
    expect(decoded).toMatchObject({ sampleRate: 44100, frames: 5 });
    const pcm = decodePcm16Wav(encodePcm16Wav(decoded.channels, decoded.sampleRate));
    expect(pcm.channels.map(channel => Array.from(channel, value => value * 32768))).toEqual(channels.map(channel =>
      channel.map(value => Math.min(32767, Math.floor(value * 32768 / peak + .5)))));
    expect(source).toEqual(original);
    expect(() => decodePcmAiff(source, { maxPcmBytes: 39 })).toThrow(/budget/);
    const malformed = source.slice();
    malformed[(aifc ? 86 : 54) + 3 + (little ? 0 : Math.ceil(bits / 8) - 1)] |= 1;
    expect(() => decodePcmAiff(malformed)).toThrow(/padding bits/);
  }
});

it('decodes headerless ADP4 in low-nibble-first order with independent channel history', () => {
  const left = [0x17, 0x42, 0xf9, 0x76, 0x77, 0x77, 0xe5, 0x31];
  const right = [0x9f, 0xca, 0x71, 0xfe, 0xff, 0xff, 0x6d, 0xb9];
  const reference = [13, 19, 27, 41, 35, 9, 59, 162, 383, 857, 1877, 4063, 7499, 1552, 3983, 9140];
  for (const [input, pcm] of [
    [adp4AifcFixture([left], 1, 4), [reference]],
    [adp4AifcFixture([left, right], 3), [reference, reference.map(sample => -sample)]],
  ] as const) {
    const before = input.slice();
    const decoded = decodePcmAiff(input);
    expect(decoded).toEqual({ frames: 16, sampleRate: 44100,
      channels: pcm.map(channel => Float32Array.from(channel, sample => sample / 32768)) });
    expect(input).toEqual(before);
    expect(() => decodePcmAiff(input, { maxPcmBytes: 16 * pcm.length * 4 - 1 })).toThrow(/budget/);
    const wrongFrames = input.slice();
    new DataView(wrongFrames.buffer).setUint32(34, 7);
    expect(() => decodePcmAiff(wrongFrames)).toThrow(/inconsistent AIFF audio data/);
  }
});

it.each(['SDX2', 'CBD2'] as const)('decodes AIFF-C %s with independent history and sample saturation', encoding => {
  const left = [10, 3, 5, 4, -3, 127, 127, 2, -128, -1];
  const right = [-10, -3, -5, -4, 3, -127, -127, -2, 126, 1];
  const pcm = encoding === 'CBD2' ? [
    [15, 15, 16, 1, 1, 32006, 32767, 0, -32768, -32768],
    [-15, -15, -16, -1, -1, -32006, -32768, 0, 31255, 31255],
  ] : [
    [200, 218, 268, 32, 14, 32272, 32767, 8, -32768, -32768],
    [-200, -218, -268, -32, -14, -32272, -32768, -8, 31752, 31754],
  ];
  for (const channels of [[left], [left, right]]) {
    const bytes = dpcmAifcFixture(encoding, channels, 3), original = bytes.slice();
    const decoded = decodePcmAiff(bytes);
    expect(decoded).toEqual({ frames: left.length, sampleRate: 44100,
      channels: pcm.slice(0, channels.length).map(channel => Float32Array.from(channel, sample => sample / 32768)) });
    expect(bytes).toEqual(original);
    const encodedWidth = bytes.slice();
    new DataView(encodedWidth.buffer).setUint16(38, 8);
    expect(decodePcmAiff(encodedWidth)).toEqual(decoded);
    expect(() => decodePcmAiff(bytes, { maxPcmBytes: left.length * channels.length * 4 - 1 })).toThrow(/budget/);
    expect(() => decodePcmAiff(bytes.subarray(0, bytes.length - 1))).toThrow();
    const badSize = bytes.slice();
    new DataView(badSize.buffer).setUint32(34, left.length + 1);
    expect(() => decodePcmAiff(badSize)).toThrow(/inconsistent AIFF audio data/);
    const wrongWidth = bytes.slice();
    new DataView(wrongWidth.buffer).setUint16(38, 24);
    expect(() => decodePcmAiff(wrongWidth)).toThrow(new RegExp(encoding + '.*sample size'));
  }
});

it('decodes every unsigned 8-bit AIFF-C raw code with exact PCM16 conversion', () => {
  const ascending = Array.from({ length: 256 }, (_, code) => code);
  const descending = [...ascending].reverse();
  for (const samples of [[ascending], [ascending, descending]]) {
    const bytes = unsignedPcmAifcFixture(samples, 3);
    const original = bytes.slice();
    const decoded = decodePcmAiff(bytes);
    const wav = decodePcm16Wav(encodePcm16Wav(decoded.channels, decoded.sampleRate));
    expect(wav).toEqual({ frames: 256, sampleRate: 44100,
      channels: samples.map(channel => Float32Array.from(channel, code => (code - 128) / 128)) });
    expect(bytes).toEqual(original);
    expect(() => decodePcmAiff(bytes, { maxPcmBytes: samples.length * 1024 - 1 })).toThrow(/budget/);
    const wrongWidth = bytes.slice();
    new DataView(wrongWidth.buffer).setUint16(38, 16);
    expect(() => decodePcmAiff(wrongWidth)).toThrow(/raw requires 8-bit/);
  }
});
it.each([
  { bits: 24, little: false, encoding: 'in24' },
  { bits: 32, little: false, encoding: 'in32' },
  { bits: 24, little: true, encoding: '42n1' },
  { bits: 32, little: true, encoding: '23ni' },
] as const)('imports signed AIFF-C $encoding with a matching sample width', ({ bits, little, encoding }) => {
  const half = 2 ** (bits - 17);
  const peak = 2 ** (bits - 1);
  const left = [-peak, -half - 1, -half, half - 1, half, peak - 1];
  const right = [...left].reverse();
  for (const channels of [[left], [left, right]]) {
    const bytes = taggedPcmAifcFixture(channels, bits, 3, little);
    const before = bytes.slice();
    const decoded = decodePcmAiff(bytes);
    const wav = decodePcm16Wav(encodePcm16Wav(decoded.channels, decoded.sampleRate));
    const expected = [-32768, -1, 0, 0, 1, 32767];
    expect(wav.channels.map(channel => Array.from(channel, value => value * 32768))).toEqual(
      channels.length === 1 ? [expected] : [expected, [...expected].reverse()],
    );
    expect(bytes).toEqual(before);
    expect(() => decodePcmAiff(bytes, { maxPcmBytes: channels.length * left.length * 4 - 1 })).toThrow(/budget/);
    expect(() => decodePcmAiff(bytes.subarray(0, bytes.length - 1))).toThrow();
    new DataView(bytes.buffer).setUint16(38, bits === 24 ? 32 : 24);
    expect(() => decodePcmAiff(bytes)).toThrow(new RegExp(`${encoding} requires ${bits}-bit`));
  }
});

it.each([8, 16, 24, 32] as const)('imports signed %i-bit AIFF-C twos without swapping the sample bytes', bits => {
  const peak = 2 ** (bits - 1);
  const left = [-peak, -Math.floor(peak / 3), -1, 0, 1, peak - 1];
  for (const channels of [[left], [left, [...left].reverse()]]) {
    const source = twosPcmAifcFixture(channels, bits, 3);
    const original = source.slice();
    expect(decodePcmAiff(source)).toEqual(decodePcmAiff(pcmAifcFixture(channels, bits, 3)));
    expect(source).toEqual(original);
    expect(() => decodePcmAiff(source, { maxPcmBytes: channels.length * left.length * 4 - 1 })).toThrow(/budget/);
    const wrongWidth = source.slice();
    new DataView(wrongWidth.buffer).setUint16(38, 12);
    expect(() => decodePcmAiff(wrongWidth)).toThrow(/supported mono, stereo, or tagged surround samples/);
  }
});

it('decodes AIFF-C sowt PCM with little-endian samples and unchanged big-endian headers',()=>{
 for(const bits of [8,16] as const)for(const count of [1,2]){
  const values=[-(2**(bits-1)),-1,0,1,Math.min(0x123456,2**(bits-1)-1)],samples=Array.from({length:count},()=>values);
  const bytes=pcmAifcFixture(samples,bits,3,true),before=bytes.slice(),decoded=decodePcmAiff(bytes);
  expect(decoded.channels.map(c=>[...c])).toEqual(samples.map(c=>c.map(v=>v/2**(bits-1))));expect(bytes).toEqual(before);
  expect(()=>decodePcmAiff(bytes,{maxPcmBytes:count*values.length*4-1})).toThrow(/budget/);
  for(let n=0;n<bytes.length;n++)expect(()=>decodePcmAiff(bytes.slice(0,n))).toThrow();
 }
 const swapped=pcmAifcFixture([[0x1234]],16,0,true);swapped.set(new TextEncoder().encode('NONE'),38);expect(decodePcmAiff(swapped).channels[0][0]).toBe(0x3412/32768);
});
it.each([24, 32] as const)('imports %i-bit little-endian PCM labeled sowt', bits => {
  const peak = 2 ** (bits - 1), half = 2 ** (bits - 17);
  const left = [-peak, -half - 1, -half, half - 1, half, peak - 1];
  for (const channels of [[left], [left, [...left].reverse()]]) {
    const source = pcmAifcFixture(channels, bits, 3, true), original = source.slice();
    expect(decodePcmAiff(source)).toEqual(decodePcmAiff(pcmAifcFixture(channels, bits, 3)));
    expect(source).toEqual(original);
    expect(() => decodePcmAiff(source, { maxPcmBytes: channels.length * left.length * 4 - 1 })).toThrow(/budget/);
    const invalid = source.slice();
    new DataView(invalid.buffer).setUint16(26, 16);
    expect(() => decodePcmAiff(invalid)).toThrow(/inconsistent AIFF audio data/);
  }
});
it('accepts uncompressed AIFF-C with bounded version and compression metadata',()=>{
 for(const bits of [8,16,24] as const)for(const count of [1,2]){
  const samples=Array.from({length:count},()=>[-(2**(bits-1)),-1,0,1,2**(bits-1)-1]),bytes=pcmAifcFixture(samples,bits,3),before=bytes.slice();
  expect(decodePcmAiff(bytes).channels.map(c=>[...c])).toEqual(samples.map(c=>c.map(n=>n/2**(bits-1))));expect(bytes).toEqual(before);
  expect(()=>decodePcmAiff(bytes,{maxPcmBytes:count*20-1})).toThrow(/budget/);
  for(let n=0;n<bytes.length;n++)expect(()=>decodePcmAiff(bytes.slice(0,n))).toThrow();
 }
 const bytes=pcmAifcFixture([[0,1,-1]]);
 for(const mutate of [(v:DataView)=>v.setUint8(38,77),(v:DataView)=>v.setUint8(42,255),(v:DataView)=>v.setUint8(57,1),(v:DataView)=>v.setUint32(bytes.length-4,0)]){
  const invalid=bytes.slice();mutate(new DataView(invalid.buffer));expect(()=>decodePcmAiff(invalid)).toThrow(/AIFF-C/);
 }
 const missing=bytes.slice(0,-12);new DataView(missing.buffer).setUint32(4,missing.length-8);expect(()=>decodePcmAiff(missing)).toThrow(/version/);
 const duplicate=new Uint8Array(bytes.length+12);duplicate.set(bytes);duplicate.set(bytes.subarray(-12),bytes.length);new DataView(duplicate.buffer).setUint32(4,duplicate.length-8);expect(()=>decodePcmAiff(duplicate)).toThrow(/version/);
});
it('decodes signed PCM24 including low bits and rounds explicitly to project PCM16',()=>{
 const left=[-8388608,-8388607,-257,-129,-128,-1,0,1,127,128,129,8388607],right=[1,-1,128,-128,0,8388607,-8388608,257,-257,129,-129,456789];
 for(const channels of [[left],[left,right]])for(const offset of [0,3]){
  const source=pcm24AiffFixture(channels,offset),before=source.slice(),decoded=decodePcmAiff(source);
  expect(decoded.channels.map(c=>Array.from(c))).toEqual(channels.map(c=>c.map(v=>v/8388608)));
  const wav=decodePcm16Wav(encodePcm16Wav(decoded.channels,decoded.sampleRate));
  expect(wav.channels.map(c=>Array.from(c))).toEqual(channels.map(c=>c.map(v=>{const n=Math.min(32767,Math.max(-32768,Math.floor(v/256+.5)));return n===0?0:n/32768;})));
  expect(source).toEqual(before);
 }
 const odd=pcm24AiffFixture([[1,-1,8388607]]);expect(decodePcmAiff(odd).frames).toBe(3);
 expect(()=>decodePcmAiff(odd,{maxPcmBytes:11})).toThrow(/budget/);
 const noPadding=odd.slice(0,-1);new DataView(noPadding.buffer).setUint32(4,noPadding.length-8);expect(()=>decodePcmAiff(noPadding)).toThrow(/padding/);
});
it('preserves every mono/stereo signed PCM sample through WAV normalization, offsets and owned output',()=>{
 for(const source of [[[-32768,0,32767]],[[-32768,1,32767],[123,-1,-123]]])for(const offset of [0,3]){
  const original=pcm16AiffFixture(source,offset),backing=new Uint8Array(original.length+20);backing.set(original,10);
  const decoded=decodePcmAiff(backing.subarray(10,10+original.length));
  expect(decoded.sampleRate).toBe(44100);expect(decoded.frames).toBe(3);
  expect(decoded.channels.map(c=>Array.from(c))).toEqual(source.map(c=>c.map(n=>n/32768)));
  expect(decodePcm16Wav(encodePcm16Wav(decoded.channels,decoded.sampleRate))).toEqual(decoded);
  backing.fill(0);expect(decoded.channels[0][0]).toBe(-1);
 }
 expect(['sound.AIF','sound.AIFF','sound.aifc'].map(audioImportFormat)).toEqual(['aiff','aiff','aiff']);
});
it('rejects unsupported encodings, fractional rates, inconsistent lengths and original budgets',()=>{
 const mutations=[(v:DataView)=>v.setUint16(26,32),(v:DataView)=>v.setUint16(26,24),(v:DataView)=>v.setUint16(20,3),(v:DataView)=>v.setUint32(22,4),
  (v:DataView)=>v.setUint16(28,0xc00e),(v:DataView)=>v.setUint32(34,1),(v:DataView)=>v.setUint32(46,100),
  (v:DataView)=>v.setUint32(50,64),(v:DataView)=>v.setUint32(42,0xffffffff),(v:DataView)=>v.setUint32(4,10),
  (v:DataView)=>v.setUint8(11,67)];
 for(const mutate of mutations){const bytes=pcm16AiffFixture([[0,1,2]]);mutate(new DataView(bytes.buffer));expect(()=>decodePcmAiff(bytes)).toThrow();}
 for(const options of [{maxPcmBytes:11},{maxChunks:1},{maxInputBytes:12},{maxPcmBytes:NaN}])expect(()=>decodePcmAiff(pcm16AiffFixture([[0,1,2]]),options)).toThrow();
});
it('accepts exact supported sample-rate boundaries and rejects out-of-range rates',()=>{
 for(const rate of [7999,8000,48000,192000,192001]){
  const bytes=pcm16AiffFixture([[0]]),v=new DataView(bytes.buffer),power=Math.floor(Math.log2(rate));
  v.setUint16(28,16383+power);v.setBigUint64(30,BigInt(rate)<<BigInt(63-power));
  if(rate<8000||rate>192000)expect(()=>decodePcmAiff(bytes)).toThrow();else expect(decodePcmAiff(bytes).sampleRate).toBe(rate);
 }
});
it('skips padded metadata and accepts sound before common while rejecting duplicate chunks',()=>{
 const original=pcm16AiffFixture([[0,1,2]]),bytes=new Uint8Array(original.length+10);
 bytes.set(original.subarray(0,12));bytes.set(new TextEncoder().encode('NAME'),12);new DataView(bytes.buffer).setUint32(16,1);bytes[20]=65;
 bytes.set(original.subarray(38),22);bytes.set(original.subarray(12,38),22+original.length-38);new DataView(bytes.buffer).setUint32(4,bytes.length-8);
 expect(decodePcmAiff(bytes).frames).toBe(3);
 for(const chunk of [original.subarray(12,38),original.subarray(38)]){
  const duplicate=new Uint8Array(original.length+chunk.length);duplicate.set(original);duplicate.set(chunk,original.length);new DataView(duplicate.buffer).setUint32(4,duplicate.length-8);
  expect(()=>decodePcmAiff(duplicate)).toThrow(/duplicate/);
 }
});

it('imports signed PCM8 AIFF with offsets padding and exact normalized sample values',()=>{
 for(const channels of [[[-128,-1,0,1,127]],[[-128,0,127],[127,0,-128]]])for(const offset of [0,3]){
  const bytes=pcm8AiffFixture(channels,offset),before=bytes.slice(),decoded=decodePcmAiff(bytes);
  expect(decoded.channels.map(c=>Array.from(c))).toEqual(channels.map(c=>c.map(v=>v/128)));
  expect(decodePcm16Wav(encodePcm16Wav(decoded.channels,decoded.sampleRate))).toEqual(decoded);expect(bytes).toEqual(before);
  expect(()=>decodePcmAiff(bytes,{maxPcmBytes:channels.length*channels[0].length*4-1})).toThrow(/budget/);
  for(let n=0;n<bytes.length;n++)expect(()=>decodePcmAiff(bytes.slice(0,n))).toThrow();
 }
});

it('imports signed PCM32 AIFF and AIFF-C NONE without double rounding',()=>{
 const values=[-2147483648,2147483647,1073774591,1073774592,1073774593,-1073774593,-1073774592,-1073774591,32768,-32769,0];
 const expected=[-32768,32767,16384,16385,16385,-16385,-16384,-16384,1,-1,0].map(v=>v/32768);
 for(const count of [1,2])for(const aifc of [false,true]){
  const channels=Array.from({length:count},()=>values),bytes=aifc?pcmAifcFixture(channels,32,3):pcm32AiffFixture(channels,3),before=bytes.slice();
  const decoded=decodePcmAiff(bytes),normalized=decodePcm16Wav(encodePcm16Wav(decoded.channels,decoded.sampleRate));
  expect(normalized.channels.map(c=>[...c])).toEqual(Array.from({length:count},()=>expected));expect(bytes).toEqual(before);
  expect(()=>decodePcmAiff(bytes,{maxPcmBytes:values.length*count*4-1})).toThrow(/budget/);
  for(let n=0;n<bytes.length;n++)expect(()=>decodePcmAiff(bytes.slice(0,n))).toThrow();
 }
});

it.each([[32, float32AifcFixture], [64, float64AifcFixture]] as const)(
  'accepts uppercase FL%d with the same PCM and width checks as the lowercase tag',
  (bits, fixture) => {
    const source = fixture([[-1, -.25, 0, .5, 1], [.5, .25, -.5, 0, -1]], 3);
    const lowercase = decodePcmAiff(source);
    source.set(new TextEncoder().encode(`FL${bits}`), 38);
    expect(decodePcmAiff(source)).toEqual(lowercase);
    new DataView(source.buffer).setUint16(26, 16);
    expect(() => decodePcmAiff(source)).toThrow(`FL${bits} requires ${bits}-bit floating-point samples`);
  },
);

it('rounds float64 AIFF-C directly to PCM16 and validates the original double precision samples', () => {
  const delta = 2 ** -45, half = 1 / 65536;
  const left = [-1, 1, half - delta, half, half + delta, -half - delta, -half, -half + delta];
  const ints = [-32768, 32767, 0, 1, 1, -1, 0, 0];
  for (const source of [[left], [left, [...left].reverse()]]) {
    const bytes = float64AifcFixture(source, 3);
    const before = bytes.slice();
    const decoded = decodePcmAiff(bytes);
    const normalized = decodePcm16Wav(encodePcm16Wav(decoded.channels, decoded.sampleRate));
    expect(normalized.channels.map(channel => Array.from(channel, value => value * 32768))).toEqual(
      source.length === 1 ? [ints] : [ints, [...ints].reverse()],
    );
    expect(bytes).toEqual(before);
    expect(() => decodePcmAiff(bytes, { maxPcmBytes: 32 * source.length - 1 })).toThrow(/budget/);
    expect(() => decodePcmAiff(bytes.subarray(0, bytes.length - 1))).toThrow();
  }
  for (const value of [NaN, Infinity, -Infinity])
    expect(() => decodePcmAiff(float64AifcFixture([[value]]))).toThrow(/finite/);
  for (const value of [1 + Number.EPSILON, -1 - Number.EPSILON])
    expect(() => decodePcmAiff(float64AifcFixture([[value]]))).toThrow(/Lower the source level/);
  const wrongDepth = float64AifcFixture([[0]]);
  new DataView(wrongDepth.buffer).setUint16(26, 32);
  expect(() => decodePcmAiff(wrongDepth)).toThrow(/64-bit/);
});

it('imports normalized big-endian float32 AIFF-C and rejects non-finite and over-range samples', () => {
  const left = [-1, 1, -1 / 65536, 1 / 65536, .125, 0];
  const right = [0, .5, -.25, .25, -.5, -1];
  for (const channels of [[left], [left, right]]) {
    const bytes = float32AifcFixture(channels, 3), before = bytes.slice();
    const decoded = decodePcmAiff(bytes);
    expect(decoded.channels.map(channel => [...channel])).toEqual(channels);
    const normalized = decodePcm16Wav(encodePcm16Wav(decoded.channels, decoded.sampleRate));
    expect([...normalized.channels[0]].map(value => value * 32768)).toEqual([-32768, 32767, 0, 1, 4096, 0]);
    expect(bytes).toEqual(before);
    expect(() => decodePcmAiff(bytes, { maxPcmBytes: channels.length * 24 - 1 })).toThrow(/budget/);
    for (let n = 0; n < bytes.length; n++) expect(() => decodePcmAiff(bytes.slice(0, n))).toThrow();
  }
  for (const value of [NaN, Infinity, -Infinity]) {
    expect(() => decodePcmAiff(float32AifcFixture([[value]]))).toThrow(/finite/);
  }
  for (const value of [1.5, -1.5]) {
    expect(() => decodePcmAiff(float32AifcFixture([[value]]))).toThrow(/Lower the source level/);
  }
  const wrongDepth = float32AifcFixture([[0]]);
  new DataView(wrongDepth.buffer).setUint16(26, 16);
  expect(() => decodePcmAiff(wrongDepth)).toThrow(/32-bit/);
});

for (const [codec, codes, expected] of [
  ['ulaw', [0, 15, 126, 127, 128, 143, 254, 255], [-32124, -16764, -8, 0, 32124, 16764, 8, 0]],
  ['alaw', [0, 15, 85, 127, 128, 143, 213, 255], [-5504, -6784, -8, -848, 5504, 6784, 8, 848]],
] satisfies ['ulaw' | 'alaw', number[], number[]][]) it(`decodes AIFF-C ${codec} to exact PCM16 and validates the encoded sound extent`, () => {
  for (const channels of [[codes.slice(0, -1)], [codes, [...codes].reverse()]]) {
    const input = g711AifcFixture(channels, 2, codec);
    const original = input.slice();
    for (const [encoding, bits] of [[codec, 8], [codec.toUpperCase(), 16]] as const) {
      const variant = input.slice();
      variant.set(new TextEncoder().encode(encoding), 38);
      new DataView(variant.buffer).setUint16(26, bits);
      const decoded = decodePcmAiff(variant);
      expect(decoded.channels.map(channel => [...channel].map(value => value * 32768))).toEqual(
        channels.map(channel => channel.map(code => expected[codes.indexOf(code)])),
      );
    }
    expect(input).toEqual(original);
    expect(() => decodePcmAiff(input, { maxPcmBytes: channels.length * channels[0].length * 4 - 1 })).toThrow(/budget/);
    for (let length = 0; length < input.length; length++) {
      expect(() => decodePcmAiff(input.slice(0, length))).toThrow();
    }
    new DataView(input.buffer).setUint32(22, channels[0].length + 1);
    expect(() => decodePcmAiff(input)).toThrow(/inconsistent/);
  }
  const wrongDepth = g711AifcFixture([[0]], 0, codec);
  new DataView(wrongDepth.buffer).setUint16(26, 24);
  expect(() => decodePcmAiff(wrongDepth)).toThrow(/sample size/);
});

it('decodes all stereo AIFF-C ima4 packets to the independent PCM reference', () => {
  const source = new Uint8Array(readFileSync(new URL('./fixtures/import-tone-ima4.aifc', import.meta.url)));
  const reference = readFileSync(new URL('./fixtures/import-tone-ima4.pcm', import.meta.url));
  const before = source.slice();
  const decoded = decodePcmAiff(source);
  expect(decoded.sampleRate).toBe(48000);
  expect(decoded.frames).toBe(11520);
  expect(decoded.channels).toHaveLength(2);
  const actual = Buffer.alloc(reference.length);
  for (let frame = 0; frame < decoded.frames; frame++) {
    for (let channel = 0; channel < 2; channel++)
      actual.writeInt16LE(decoded.channels[channel][frame] * 32768, (frame * 2 + channel) * 2);
  }
  expect(actual).toEqual(reference);
  expect(source).toEqual(before);
  expect(() => decodePcmAiff(source, { maxPcmBytes: 11520 * 8 - 1 })).toThrow(/budget/);
  for (const [offset, byte, error] of [[73, 127, /step index/], [37, 179, /inconsistent/], [39, 8, /sample size/]] as const) {
    const invalid = source.slice();
    invalid[offset] = byte;
    expect(() => decodePcmAiff(invalid)).toThrow(error);
  }
});

it('decodes mono AIFF-C ima4 with a 16-bit decoded width and a sound offset', () => {
  const stereo = readFileSync(new URL('./fixtures/import-tone-ima4.aifc', import.meta.url));
  const reference = readFileSync(new URL('./fixtures/import-tone-ima4.pcm', import.meta.url));
  const source = new Uint8Array(110);
  source.set(stereo.subarray(0, 72));
  source.set(stereo.subarray(72, 106), 75);
  const view = new DataView(source.buffer);
  view.setUint32(4, source.length - 8);
  view.setUint16(32, 1);
  view.setUint32(34, 1);
  view.setUint16(38, 16);
  view.setUint32(60, 8 + 3 + 34);
  view.setUint32(64, 3);
  const decoded = decodePcmAiff(source);
  expect(decoded.channels).toHaveLength(1);
  expect(decoded.frames).toBe(64);
  expect(Array.from(decoded.channels[0], sample => sample * 32768)).toEqual(
    Array.from({ length: 64 }, (_, frame) => reference.readInt16LE(frame * 4)),
  );
});
