import { expect, it } from 'vitest';
import { decodePcmAu } from '../packages/audio/src/au';
import { audioImportFormat } from '../packages/audio/src/import-formats';
import { auFixture } from './au-fixture';

it.each([
  [1, [0, 127, 128, 255], [-32124, 0, 32124, 0]],
  [2, [-128, -1, 0, 127], [-32768, -256, 0, 32512]],
  [3, [-32768, -1, 0, 32767], [-32768, -1, 0, 32767]],
  [4, [-8388608, -129, 128, 8388607], [-32768, -1, 1, 32767]],
  [5, [-2147483648, -32769, 32768, 2147483647], [-32768, -1, 1, 32767]],
  [6, [-1, 0, .5, 1], [-32768, 0, 16384, 32767]],
  [7, [-1, 1 / 65536 - Number.EPSILON, .5, 1], [-32768, 0, 16384, 32767]],
  [27, [0, 85, 128, 213], [-5504, -8, 5504, 8]],
] as const)('decodes Sun and DEC AU encoding %i at the source rate in either byte order', (encoding, samples, expected) => {
  for (const dec of [false, true]) for (const little of [false, true]) {
    const input = auFixture([[...samples], [...samples].reverse()], encoding, 44100, true, little, dec);
    const original = input.slice();
    const result = decodePcmAu(input);
    expect(result.frames).toBe(samples.length);
    expect(result.sampleRate).toBe(44100);
    expect(result.channels.map(channel => Array.from(channel, sample => sample * 32768)))
      .toEqual([[...expected], [...expected].reverse()]);
    expect(input).toEqual(original);
  }
});

it('validates DEC AU declarations in their indicated byte order', () => {
  const file = auFixture([[-8388608, 8388607]], 4, 48000, false, true, true);
  expect(decodePcmAu(file).channels[0]).toEqual(new Float32Array([-1, 32767 / 32768]));
  const mismatched = file.slice();
  mismatched.set([0x2e, 0x73, 0x64, 0x00]);
  expect(() => decodePcmAu(mismatched)).toThrow();
  const short = file.subarray(0, file.length - 1);
  expect(() => decodePcmAu(short)).toThrow(/alignment|size/);
});

it('validates the magic, file extent, encoding, rate, channels and memory bounds', () => {
  const correct = auFixture([[1, -2]], 3);
  expect(decodePcmAu(correct).frames).toBe(2);
  for (const [field, value, error] of [
    [0, 0x464f524d, /header/], [4, 23, /offset/], [4, 100, /offset/], [4, 33, /alignment/],
    [8, 0, /size/], [8, 2, /size/], [12, 23, /encoding/], [16, 7999, /8000/], [20, 3, /mono or stereo/],
  ] as const) {
    const broken = correct.slice();
    new DataView(broken.buffer).setUint32(field, value);
    expect(() => decodePcmAu(broken)).toThrow(error);
  }
  expect(() => decodePcmAu(correct.subarray(0, 23))).toThrow(/input/);
  expect(() => decodePcmAu(correct, { maxInputBytes: correct.length - 1 })).toThrow(/oversized/);
  expect(() => decodePcmAu(correct, { maxPcmBytes: 7 })).toThrow(/PCM exceeds/);
});

it('rejects out-of-range and non-finite original floats, and recognizes Sun AU extensions', () => {
  for (const [encoding, invalid] of [[6, NaN], [7, 1 + Number.EPSILON], [7, -Infinity]])
    for (const little of [false, true])
      expect(() => decodePcmAu(auFixture([[.2, invalid]], encoding, 44100, false, little))).toThrow(/finite and within/);
  expect(audioImportFormat('recording.SND')).toBe('au');
  expect(audioImportFormat('recording.au')).toBe('au');
});
