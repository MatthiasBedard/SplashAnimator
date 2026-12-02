import { expect, it } from 'vitest';
import { audioImportAccept, audioImportFormat } from '../packages/audio/src/import-formats';
import { decodeSoundDesignerII } from '../packages/audio/src/sound-designer';
import { soundDesignerFixture } from './sound-designer-fixture';

it.each([
  { bits: 8, samples: [-128, -1, 0, 1, 127], expected: [-32768, -256, 0, 256, 32512] },
  { bits: 16, samples: [-32768, -1, 0, 1, 32767], expected: [-32768, -1, 0, 1, 32767] },
  { bits: 24, samples: [-8388608, -129, -128, 128, 8388607], expected: [-32768, -1, 0, 1, 32767] },
  { bits: 32, samples: [-2147483648, -32769, -32768, 32768, 2147483647], expected: [-32768, -1, 0, 1, 32767] },
] as const)('imports AppleSingle Sound Designer II PCM$bits with the fork metadata', ({ bits, samples, expected }) => {
  for (const channels of [[Array.from(samples)], [Array.from(samples), Array.from(samples).reverse()]]) {
    const source = soundDesignerFixture(channels, bits, 48000);
    const owned = new Uint8Array(source.length + 3);
    owned.set(source, 3);
    const decoded = decodeSoundDesignerII(owned.subarray(3));
    expect(decoded).toMatchObject({ frames: 5, sampleRate: 48000 });
    expect(decoded.channels.map(channel => Array.from(channel, value => value * 32768))).toEqual(
      channels.length === 1 ? [expected] : [expected, [...expected].reverse()]);
    expect(owned.subarray(3)).toEqual(source);
  }
});

it('admits only named Sound Designer inputs with intact, bounded forks', () => {
  expect(audioImportFormat('Transfer.SD2')).toBe('sd2');
  expect(audioImportAccept.split(',')).toContain('.sd2');
  const source = soundDesignerFixture([[0, 4], [3, -2]], 16);
  expect(() => decodeSoundDesignerII(source, { maxInputBytes: source.length - 1 })).toThrow(/input/);
  expect(() => decodeSoundDesignerII(source, { maxPcmBytes: 15 })).toThrow(/budget/);
  expect(() => decodeSoundDesignerII(source, { maxChunks: 1 })).toThrow(/directory/);
  expect(() => decodeSoundDesignerII(Uint8Array.of(0, 1, 2, 3))).toThrow(/AppleSingle/);
  for (const [at, value, message] of [
    [38, 2, /entry bounds/], [38, 3, /both the audio data fork/], [42, 51, /Overlapping/],
    [46, 7, /frame-aligned/], [54, 256, /resource map/],
  ] as const) {
    const broken = source.slice();
    new DataView(broken.buffer).setUint32(at, value);
    expect(() => decodeSoundDesignerII(broken)).toThrow(message);
  }
  expect(() => decodeSoundDesignerII(soundDesignerFixture([[0]], 16, 7999))).toThrow(/8000/);
  expect(() => decodeSoundDesignerII(soundDesignerFixture([[0], [0], [0]], 16))).toThrow(/mono or stereo/);
});
